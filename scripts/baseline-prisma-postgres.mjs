import env from '@next/env';
import {Pool} from 'pg';

env.loadEnvConfig(process.cwd());

const TABLES = [
  'shows','show_seasons','show_episodes','episode_encodes',
  'releases','download_settings','download_domain_history','import_file_cache',
  'movie_metadata_cache','support_issues','rate_limits','audit_events','admin_security',
  'link_health','analytics_daily','app_errors','catalog_backups',
  'newsletter_subscribers','newsletter_releases','newsletter_deliveries'
];
const ID = name => {
  if(!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error('Invalid table name.');
  return '"'+name+'"';
};

const neonUrl=process.env.DATABASE_URL_UNPOOLED||process.env.DATABASE_URL;
const prismaUrl=process.env.PRISMA_DATABASE_URL_DIRECT||process.env.PRISMA_DATABASE_URL;
if(!neonUrl||!prismaUrl) throw new Error('Configure Neon and Prisma direct connection URLs.');

if(process.env.CONFIRM_PRISMA_BASELINE!=='YES'){
  throw new Error('Safety stop: set CONFIRM_PRISMA_BASELINE=YES only after reviewing the target database.');
}

const source=new Pool({connectionString:neonUrl,max:1,connectionTimeoutMillis:15000});
const target=new Pool({connectionString:prismaUrl,max:1,connectionTimeoutMillis:15000});
let sourceClient;
let targetClient;
let sessionLock=false;
let sourceTransaction=false;
let targetTransaction=false;

try{
  sourceClient=await source.connect();
  targetClient=await target.connect();

  // Lock the standby tables and verify emptiness inside one transaction.
  // This prevents a concurrent writer from slipping data in after the check.
  await targetClient.query('BEGIN');
  targetTransaction=true;
  await targetClient.query("SET LOCAL vito.sync_capture='off'");
  await targetClient.query('LOCK TABLE '+TABLES.map(table=>'public.'+ID(table)).join(',')+' IN ACCESS EXCLUSIVE MODE');
  for(const table of TABLES){
    const result=await targetClient.query('SELECT count(*)::bigint AS count FROM public.'+ID(table));
    if(Number(result.rows[0].count)!==0){
      throw new Error('Refusing baseline: Prisma table '+table+' is not empty. No rows were changed.');
    }
  }

  // Wait for any active Neon write transaction to finish, then establish a stable MVCC snapshot.
  await sourceClient.query('SELECT pg_advisory_lock(861428)');
  sessionLock=true;
  await sourceClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  sourceTransaction=true;
  const watermarkResult=await sourceClient.query('SELECT COALESCE(MAX(event_id),0)::bigint AS watermark FROM sync_outbox');
  const watermark=String(watermarkResult.rows[0].watermark);
  await sourceClient.query('SELECT pg_advisory_unlock(861428)');
  sessionLock=false;

  const counts={};
  for(const table of TABLES){
    const result=await sourceClient.query('SELECT to_jsonb(source_row) AS row_data FROM public.'+ID(table)+' AS source_row');
    for(const item of result.rows){
      const columns=Object.keys(item.row_data);
      const columnSql=columns.map(ID).join(',');
      const valuesSql=columns.map((_,index)=>'$'+(index+1)).join(',');
      // Use PostgreSQL's typed record conversion for bigint, timestamps, JSON and nullable fields.
      await targetClient.query(
        'INSERT INTO public.'+ID(table)+' ('+columnSql+') SELECT '+columnSql+
        ' FROM jsonb_populate_record(NULL::public.'+ID(table)+',$1::jsonb)',
        [JSON.stringify(item.row_data)]
      );
    }
    counts[table]=result.rowCount;
  }

  for(const [table,column] of [['releases','sort_order'],['import_file_cache','sort_order'],['support_issues','sort_order']]){
    const result=await targetClient.query(
      'SELECT pg_get_serial_sequence($1,$2) AS sequence,COALESCE(MAX('+ID(column)+'),1) AS maximum,COUNT(*)>0 AS has_rows FROM public.'+ID(table),
      ['public.'+table,column]
    );
    const row=result.rows[0];
    if(row.sequence) await targetClient.query('SELECT setval($1::regclass,$2,$3)',[row.sequence,row.maximum,row.has_rows]);
  }

  // Verify counts before making the baseline visible.
  for(const table of TABLES){
    const sourceCount=counts[table];
    const targetCount=await targetClient.query('SELECT count(*)::bigint AS count FROM public.'+ID(table));
    if(Number(targetCount.rows[0].count)!==sourceCount){
      throw new Error('Baseline row-count mismatch in '+table+'.');
    }
  }

  await targetClient.query('COMMIT');
  targetTransaction=false;
  await sourceClient.query('COMMIT');
  sourceTransaction=false;

  // Publish the watermark only after all target rows have committed.
  await sourceClient.query(
    'UPDATE sync_replication_state SET baseline_event_id=$1,baseline_complete=TRUE,'+
    'baseline_completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE singleton=TRUE',
    [watermark]
  );
  console.log(JSON.stringify({ok:true,baselineEventId:watermark,counts},null,2));
}catch(error){
  if(targetTransaction) await targetClient?.query('ROLLBACK').catch(()=>{});
  if(sourceTransaction) await sourceClient?.query('ROLLBACK').catch(()=>{});
  throw error;
}finally{
  if(sessionLock) await sourceClient?.query('SELECT pg_advisory_unlock(861428)').catch(()=>{});
  sourceClient?.release();
  targetClient?.release();
  await Promise.all([source.end(),target.end()]);
}
