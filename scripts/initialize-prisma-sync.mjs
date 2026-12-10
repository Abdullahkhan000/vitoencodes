import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';

const TABLES=[
  'releases','download_settings','download_domain_history','import_file_cache',
  'movie_metadata_cache','support_issues','rate_limits','audit_events','admin_security',
  'link_health','analytics_daily','app_errors','catalog_backups',
  'newsletter_subscribers','newsletter_releases','newsletter_deliveries',
  'shows','show_seasons','show_episodes','episode_encodes'
];
const q=(name:string)=>'"'+name.replace(/"/g,'""')+'"';

function run(command:string,args:string[]){
  return new Promise<void>((resolve,reject)=>{
    const child=spawn(command,args,{stdio:'inherit',windowsHide:true});
    child.once('error',reject);
    child.once('exit',code=>code===0?resolve():reject(new Error(command+' exited with code '+code)));
  });
}
function urls(){
  const source=process.env.DATABASE_URL_UNPOOLED||process.env.DATABASE_URL;
  const target=process.env.PRISMA_DATABASE_URL_DIRECT||process.env.PRISMA_DATABASE_URL;
  if(!source||!target)throw new Error('Configure Neon and Prisma direct connection URLs.');
  return {source,target};
}
async function counts(pool:Pool){
  const result:Record<string,string>={};
  for(const table of TABLES){
    const row=await pool.query('SELECT count(*)::text AS count FROM public.'+q(table));
    result[table]=row.rows[0].count;
  }
  return result;
}

export async function initializePrismaSync(){
  if(!process.argv.includes('--confirm-empty-prisma')){
    throw new Error('Safety stop: rerun with --confirm-empty-prisma only after confirming Prisma contains no application data.');
  }
  const {source,target}=urls();
  const neon=new Pool({connectionString:source,max:1,connectionTimeoutMillis:10000});
  const prisma=new Pool({connectionString:target,max:1,connectionTimeoutMillis:10000});
  const directory=await mkdtemp(join(tmpdir(),'vito-prisma-baseline-'));
  const dump=join(directory,'neon-baseline.dump');
  const disabled:string[]=[];
  let sourceClient;
  try{
    const state=await neon.query('SELECT baseline_complete FROM sync_replication_state WHERE singleton=TRUE');
    if(!state.rowCount)throw new Error('Neon outbox migration is missing. Apply migration 005 to Neon first.');
    if(state.rows[0].baseline_complete)throw new Error('A baseline is already marked complete; refusing to overwrite it.');

    const targetCounts=await counts(prisma);
    const occupied=Object.entries(targetCounts).filter(([,count])=>count!=='0');
    if(occupied.length)throw new Error('Prisma is not empty. Refusing to overwrite tables: '+occupied.map(([name,count])=>name+'='+count).join(', '));

    const targetState=await prisma.query('SELECT baseline_complete FROM sync_replication_state WHERE singleton=TRUE');
    if(!targetState.rowCount)throw new Error('Prisma outbox migration is missing. Apply migration 005 to Prisma first.');
    const applied=await prisma.query('SELECT count(*)::int AS count FROM sync_applied_events');
    if(applied.rows[0].count!==0)throw new Error('Prisma already contains applied replication events.');

    sourceClient=await neon.connect();
    await sourceClient.query('SELECT pg_advisory_lock(861428)');
    await sourceClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const watermarkResult=await sourceClient.query('SELECT COALESCE(max(event_id),0)::text AS watermark FROM sync_outbox');
    const watermark=String(watermarkResult.rows[0].watermark);
    const snapshotResult=await sourceClient.query('SELECT pg_export_snapshot() AS snapshot');
    const snapshot=String(snapshotResult.rows[0].snapshot);
    await sourceClient.query('SELECT pg_advisory_unlock(861428)');

    const disabledClient=await prisma.connect();
    try{
      await disabledClient.query('BEGIN');
      for(const table of TABLES){
        await disabledClient.query('ALTER TABLE public.'+q(table)+' DISABLE TRIGGER vito_sync_capture');
        disabled.push(table);
      }
      await disabledClient.query('COMMIT');
    }catch(error){
      await disabledClient.query('ROLLBACK').catch(()=>{});
      throw error;
    }finally{disabledClient.release();}

    const args=[
      '--format=custom','--data-only','--no-owner','--no-privileges',
      '--snapshot='+snapshot,
      '--exclude-table=public.sync_outbox',
      '--exclude-table=public.sync_applied_events',
      '--exclude-table=public.sync_replication_state',
      '--exclude-table=public.vito_schema_migrations',
      '--file='+dump,
      source
    ];
    await run('pg_dump',args);

    await run('pg_restore',[
      '--data-only','--no-owner','--no-privileges','--single-transaction',
      '--dbname='+target,dump
    ]);

    const sourceCounts:Record<string,string>={};
    for(const table of TABLES){
      const row=await sourceClient.query('SELECT count(*)::text AS count FROM public.'+q(table));
      sourceCounts[table]=row.rows[0].count;
    }
    const targetCountsAfter=await counts(prisma);
    const mismatches=TABLES.filter(table=>sourceCounts[table]!==targetCountsAfter[table]);
    if(mismatches.length){
      throw new Error('Snapshot row-count validation failed: '+mismatches.map(table=>table+' Neon='+sourceCounts[table]+' Prisma='+targetCountsAfter[table]).join('; '));
    }

    await sourceClient.query('COMMIT');
    await neon.query(
      'UPDATE sync_replication_state SET baseline_event_id=$1,baseline_complete=TRUE,baseline_completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE singleton=TRUE',
      [watermark]
    );
    return {ok:true,baselineEventId:watermark,tableCount:TABLES.length,counts:targetCountsAfter};
  }finally{
    if(sourceClient){
      await sourceClient.query('ROLLBACK').catch(()=>{});
      sourceClient.release();
    }
    if(disabled.length){
      const client=await prisma.connect().catch(()=>undefined);
      if(client){
        try{
          for(const table of disabled) await client.query('ALTER TABLE public.'+q(table)+' ENABLE TRIGGER vito_sync_capture');
        }finally{client.release();}
      }
    }
    await Promise.all([neon.end(),prisma.end()]);
    await rm(directory,{recursive:true,force:true});
  }
}

if(process.argv[1]&&process.argv[1].endsWith('initialize-prisma-sync.mjs')){
  try{
    const result=await initializePrismaSync();
    console.log(JSON.stringify(result,null,2));
  }catch(error){
    console.error('Initial Prisma sync failed:',error instanceof Error?error.message:String(error));
    process.exitCode=1;
  }
}
