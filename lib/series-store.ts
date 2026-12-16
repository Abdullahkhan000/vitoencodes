import {randomUUID} from 'node:crypto';
import {database} from './database.ts';
import {normalizeProviderLinks} from './provider-domains.ts';

export type SeasonPack={id:string;season_id:string;pack_type:'zip'|'pack';title:string;filename:string;resolution:string;category:string;size:string;status:'draft'|'published';links:{label:string;url:string}[]};
export type EpisodeEncode={id:string;episode_id:string;filename:string;resolution:string;category:string;size:string;status:string;links:{label:string;url:string}[];details:Record<string,unknown>};
export type ShowEpisode={id:string;season_id:string;episode_number:number;title:string;synopsis:string;air_date:string;runtime:string;still:string;status:string;encodes:EpisodeEncode[]};
export type ShowSeason={id:string;show_id:string;season_number:number;title:string;synopsis:string;poster:string;status:string;packs:SeasonPack[];episodes:ShowEpisode[]};
export type Show={id:string;kind:'ott'|'anime';slug:string;title:string;original_title:string;year:number|null;synopsis:string;poster:string;backdrop:string;genres:string;status:string;details:Record<string,unknown>;seasons:ShowSeason[]};

const slugify=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,160);
const text=(value:unknown,max:number,field:string,required=false)=>{if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw new Error('Check '+field+'.');return value.trim();};
const links=(value:unknown)=>{if(!Array.isArray(value)||value.length>5||!value.every(item=>item&&typeof item.label==='string'&&item.label.length<=80&&typeof item.url==='string'&&item.url.length<=4096&&/^(https:\/\/|magnet:\?xt=urn:btih:)/i.test(item.url)))throw new Error('Add up to 5 valid HTTPS or magnet links.');return value as {label:string;url:string}[];};
const status=(value:unknown):'draft'|'published'=>{if(value!=='draft'&&value!=='published')throw new Error('Choose draft or published status.');return value;};
function parse<T>(value:unknown,fallback:T):T{try{return JSON.parse(String(value??'')) as T;}catch{return fallback;}}

export async function listShows(kind?:'ott'|'anime',publishedOnly=true):Promise<Show[]>{
 const db=await database();
 try{
  const where=[kind?'kind=?':null,publishedOnly?"status='published'":null].filter(Boolean).join(' AND ');
  const rows=await db.prepare('SELECT * FROM shows '+(where?'WHERE '+where:'')+' ORDER BY '+(db.postgres?'title':'title COLLATE NOCASE')).all(...(kind?[kind]:[]));
  const showIds=rows.map(row=>String(row.id));if(!showIds.length)return [];
  const marks=showIds.map(()=>'?').join(',');
  const seasons=await db.prepare('SELECT * FROM show_seasons WHERE show_id IN ('+marks+') '+(publishedOnly?"AND status='published'":'')+' ORDER BY season_number').all(...showIds);
  const seasonIds=seasons.map(row=>String(row.id));const seasonMarks=seasonIds.map(()=>'?').join(',');
  const episodes=seasonIds.length?await db.prepare('SELECT * FROM show_episodes WHERE season_id IN ('+seasonMarks+') '+(publishedOnly?"AND status='published'":'')+' ORDER BY episode_number').all(...seasonIds):[];
  const episodeIds=episodes.map(row=>String(row.id));const episodeMarks=episodeIds.map(()=>'?').join(',');
  const encodes=episodeIds.length?await db.prepare('SELECT * FROM episode_encodes WHERE episode_id IN ('+episodeMarks+') '+(publishedOnly?"AND status='published'":'')+' ORDER BY created_at DESC').all(...episodeIds):[];
  return rows.map(row=>{
   const showDetails=parse<Record<string,unknown>>(row.details,{});
   const allPacks=Array.isArray(showDetails.season_packs)?(showDetails.season_packs as SeasonPack[]):[];
   return {...row,year:row.year===null?null:Number(row.year),details:showDetails,seasons:seasons.filter(s=>s.show_id===row.id).map(s=>({...s,season_number:Number(s.season_number),packs:allPacks.filter(p=>p&&p.season_id===s.id&&(!publishedOnly||p.status==='published')),episodes:episodes.filter(e=>e.season_id===s.id).map(e=>({...e,episode_number:Number(e.episode_number),encodes:encodes.filter(en=>en.episode_id===e.id).map(en=>({...en,links:parse(en.links,[]),details:parse(en.details,{})}))}))}))};
  }) as unknown as Show[];
 }finally{await db.close();}
}

export async function mutateSeries(body:Record<string,unknown>){
 const action=text(body.action,40,'action',true),db=await database();
 try{
  await db.exec('BEGIN IMMEDIATE');
  const id=typeof body.id==='string'?body.id:'';
  let result:unknown;
  if(action==='create-show'){
   const kind=body.kind;if(kind!=='ott'&&kind!=='anime')throw new Error('Choose TV & OTT or Anime.');
   const title=text(body.title,200,'show title',true),slug=slugify(text(body.slug,200,'slug')||title);
   if(!slug)throw new Error('Enter a valid show title.');
   const year=Number.isInteger(body.year)&&Number(body.year)>=1900&&Number(body.year)<=2100?Number(body.year):null;
   const newId=randomUUID();
   await db.prepare('INSERT INTO shows(id,kind,slug,title,original_title,year,synopsis,poster,backdrop,genres,status,details) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(newId,kind,slug,title,text(body.original_title,200,'original title'),year,text(body.synopsis,5000,'synopsis'),text(body.poster,2000,'poster'),text(body.backdrop,2000,'backdrop'),text(body.genres,300,'genres'),status(body.status||'draft'),JSON.stringify(body.details&&typeof body.details==='object'?body.details:{}));
   result={id:newId};
  }else if(action==='update-show'){
   const existingShow=await db.prepare('SELECT details FROM shows WHERE id=?').get(id);
   const existingDetails=parse<Record<string,unknown>>(existingShow?.details,{});
   const nextDetails={...existingDetails,...(body.details&&typeof body.details==='object'?body.details:{})};
   await db.prepare('UPDATE shows SET title=?,slug=?,original_title=?,year=?,synopsis=?,poster=?,backdrop=?,genres=?,status=?,details=? WHERE id=?').run(text(body.title,200,'show title',true),slugify(text(body.slug,200,'slug')||String(body.title)),text(body.original_title,200,'original title'),Number.isInteger(body.year)&&Number(body.year)>=1900&&Number(body.year)<=2100?Number(body.year):null,text(body.synopsis,5000,'synopsis'),text(body.poster,2000,'poster'),text(body.backdrop,2000,'backdrop'),text(body.genres,300,'genres'),status(body.status),JSON.stringify(nextDetails),id);
   result={id};
  }else if(action==='delete-show'){
   const seasonIds=(await db.prepare('SELECT id FROM show_seasons WHERE show_id=?').all(id)).map(r=>String(r.id));
   for(const sid of seasonIds){const episodeIds=(await db.prepare('SELECT id FROM show_episodes WHERE season_id=?').all(sid)).map(r=>String(r.id));for(const eid of episodeIds)await db.prepare('DELETE FROM episode_encodes WHERE episode_id=?').run(eid);await db.prepare('DELETE FROM show_episodes WHERE season_id=?').run(sid);}
   await db.prepare('DELETE FROM show_seasons WHERE show_id=?').run(id);result={deleted:(await db.prepare('DELETE FROM shows WHERE id=?').run(id)).changes>0};
  }else if(action==='create-season'){
   const showId=text(body.show_id,100,'show',true),number=Number(body.season_number);if(!Number.isInteger(number)||number<0||number>100)throw new Error('Season number must be between 0 and 100.');
   const newId=randomUUID();await db.prepare('INSERT INTO show_seasons(id,show_id,season_number,title,synopsis,poster,status) VALUES(?,?,?,?,?,?,?)').run(newId,showId,number,text(body.title,200,'season title'),text(body.synopsis,3000,'season synopsis'),text(body.poster,2000,'season poster'),status(body.status||'published'));result={id:newId};
  }else if(action==='update-season'){
   const number=Number(body.season_number);if(!Number.isInteger(number)||number<0||number>100)throw new Error('Invalid season number.');
   await db.prepare('UPDATE show_seasons SET season_number=?,title=?,synopsis=?,poster=?,status=? WHERE id=?').run(number,text(body.title,200,'season title'),text(body.synopsis,3000,'season synopsis'),text(body.poster,2000,'season poster'),status(body.status),id);result={id};
  }else if(action==='delete-season'){
   const seasonRow=await db.prepare('SELECT show_id FROM show_seasons WHERE id=?').get(id);
   if(seasonRow?.show_id){
    const showRow=await db.prepare('SELECT details FROM shows WHERE id=?').get(String(seasonRow.show_id));
    const showDetails=parse<Record<string,unknown>>(showRow?.details,{});
    if(Array.isArray(showDetails.season_packs)){showDetails.season_packs=(showDetails.season_packs as SeasonPack[]).filter(p=>p.season_id!==id);await db.prepare('UPDATE shows SET details=? WHERE id=?').run(JSON.stringify(showDetails),String(seasonRow.show_id));}
   }
   const episodes=(await db.prepare('SELECT id FROM show_episodes WHERE season_id=?').all(id)).map(r=>String(r.id));for(const eid of episodes)await db.prepare('DELETE FROM episode_encodes WHERE episode_id=?').run(eid);await db.prepare('DELETE FROM show_episodes WHERE season_id=?').run(id);result={deleted:(await db.prepare('DELETE FROM show_seasons WHERE id=?').run(id)).changes>0};
  }else if(action==='create-episode'){
   const seasonId=text(body.season_id,100,'season',true),number=Number(body.episode_number);if(!Number.isInteger(number)||number<1||number>10000)throw new Error('Episode number must be between 1 and 10000.');
   const newId=randomUUID();await db.prepare('INSERT INTO show_episodes(id,season_id,episode_number,title,synopsis,air_date,runtime,still,status) VALUES(?,?,?,?,?,?,?,?,?)').run(newId,seasonId,number,text(body.title,200,'episode title',true),text(body.synopsis,3000,'episode synopsis'),text(body.air_date,40,'air date'),text(body.runtime,60,'runtime'),text(body.still,2000,'episode still'),status(body.status||'published'));result={id:newId};
  }else if(action==='update-episode'){
   const number=Number(body.episode_number);if(!Number.isInteger(number)||number<1||number>10000)throw new Error('Invalid episode number.');
   await db.prepare('UPDATE show_episodes SET episode_number=?,title=?,synopsis=?,air_date=?,runtime=?,still=?,status=? WHERE id=?').run(number,text(body.title,200,'episode title',true),text(body.synopsis,3000,'episode synopsis'),text(body.air_date,40,'air date'),text(body.runtime,60,'runtime'),text(body.still,2000,'episode still'),status(body.status),id);result={id};
  }else if(action==='delete-episode'){
   await db.prepare('DELETE FROM episode_encodes WHERE episode_id=?').run(id);result={deleted:(await db.prepare('DELETE FROM show_episodes WHERE id=?').run(id)).changes>0};
  }else if(action==='create-encode'||action==='update-encode'){
   const episodeId=action==='create-encode'?text(body.episode_id,100,'episode',true):String(body.episode_id||'');
   const encodeStatus=status(body.status||'draft'),encodeLinks=links(body.links);if(encodeStatus==='published'&&!encodeLinks.length)throw new Error('Published episode encodes need at least one download link.');
   const values=[text(body.filename,500,'filename'),['2160p','1440p','1080p','720p'].includes(String(body.resolution))?String(body.resolution):'Unknown',text(body.category,80,'format'),text(body.size,60,'file size'),encodeStatus,JSON.stringify(await normalizeProviderLinks(db,encodeLinks)),JSON.stringify(body.details&&typeof body.details==='object'?body.details:{})];
   if(action==='create-encode'){const newId=randomUUID();await db.prepare('INSERT INTO episode_encodes(id,episode_id,filename,resolution,category,size,status,links,details) VALUES(?,?,?,?,?,?,?,?,?)').run(newId,episodeId,...values);result={id:newId};}
   else{await db.prepare('UPDATE episode_encodes SET filename=?,resolution=?,category=?,size=?,status=?,links=?,details=? WHERE id=?').run(...values,id);result={id};}
  }else if(action==='create-season-pack'||action==='update-season-pack'||action==='delete-season-pack'){
   const seasonId=text(body.season_id,100,'season',true);
   const seasonRow=await db.prepare('SELECT show_id FROM show_seasons WHERE id=?').get(seasonId);
   if(!seasonRow?.show_id)throw new Error('Season not found.');
   const showId=String(seasonRow.show_id);
   const showRow=await db.prepare('SELECT details FROM shows WHERE id=?').get(showId);
   const showDetails=parse<Record<string,unknown>>(showRow?.details,{});
   const currentPacks=Array.isArray(showDetails.season_packs)?([...(showDetails.season_packs as SeasonPack[])]):[];
   if(action==='delete-season-pack'){
    const before=currentPacks.length;
    showDetails.season_packs=currentPacks.filter(p=>p.id!==id);
    await db.prepare('UPDATE shows SET details=? WHERE id=?').run(JSON.stringify(showDetails),showId);
    result={deleted:currentPacks.length!==before};
   }else{
    const packType=body.pack_type==='zip'?'zip':body.pack_type==='pack'?'pack':null;
    if(!packType)throw new Error('Choose zip or pack type.');
    const packStatus=status(body.status||'draft');
    const packLinks=links(body.links);
    if(packStatus==='published'&&!packLinks.length)throw new Error('Published zip/pack releases need at least one download link.');
    const packTitle=text(body.title,200,'pack title');
    const packFilename=text(body.filename,500,'filename');
    if(!packTitle&&!packFilename)throw new Error('Enter a pack title or filename.');
    const nextPack:SeasonPack={
     id:action==='create-season-pack'?randomUUID():id,
     season_id:seasonId,
     pack_type:packType,
     title:packTitle,
     filename:packFilename,
     resolution:['2160p','1440p','1080p','720p'].includes(String(body.resolution))?String(body.resolution):'Unknown',
     category:text(body.category,80,'format')||'WEB-DL',
     size:text(body.size,60,'file size'),
     status:packStatus,
     links:await normalizeProviderLinks(db,packLinks),
    };
    if(action==='create-season-pack'){currentPacks.push(nextPack);}
    else{const idx=currentPacks.findIndex(p=>p.id===id);if(idx<0)throw new Error('Pack not found.');currentPacks[idx]=nextPack;}
    showDetails.season_packs=currentPacks;
    await db.prepare('UPDATE shows SET details=? WHERE id=?').run(JSON.stringify(showDetails),showId);
    result={id:nextPack.id};
   }
  }else if(action==='bulk-episodes'){
   const seasonId=text(body.season_id,100,'season',true);
   const seasonRow=await db.prepare('SELECT id FROM show_seasons WHERE id=?').get(seasonId);
   if(!seasonRow)throw new Error('Season not found.');
   if(!Array.isArray(body.entries)||!body.entries.length||body.entries.length>200)throw new Error('Add between 1 and 200 episode entries.');
   let createdEpisodes=0,addedEncodes=0;
   for(const rawEntry of body.entries){
    if(!rawEntry||typeof rawEntry!=='object')throw new Error('Invalid episode entry.');
    const entry=rawEntry as Record<string,unknown>;
    const epNum=Number(entry.episode_number);
    if(!Number.isInteger(epNum)||epNum<1||epNum>10000)throw new Error('Episode number must be between 1 and 10000.');
    const epTitle=text(entry.title||('Episode '+epNum),200,'episode title',true);
    const existingEp=await db.prepare('SELECT id FROM show_episodes WHERE season_id=? AND episode_number=?').get(seasonId,epNum);
    let episodeId:string;
    if(existingEp?.id){episodeId=String(existingEp.id);}
    else{
     episodeId=randomUUID();
     await db.prepare('INSERT INTO show_episodes(id,season_id,episode_number,title,synopsis,air_date,runtime,still,status) VALUES(?,?,?,?,?,?,?,?,?)').run(episodeId,seasonId,epNum,epTitle,'','','','','published');
     createdEpisodes++;
    }
    const encStatus=status(entry.status||'published');
    const encLinks=links(entry.links);
    if(encStatus==='published'&&!encLinks.length)throw new Error('Published episode '+epNum+' needs at least one download link.');
    const encId=randomUUID();
    await db.prepare('INSERT INTO episode_encodes(id,episode_id,filename,resolution,category,size,status,links,details) VALUES(?,?,?,?,?,?,?,?,?)').run(
     encId,
     episodeId,
     text(entry.filename||'',500,'filename'),
     ['2160p','1440p','1080p','720p'].includes(String(entry.resolution))?String(entry.resolution):'1080p',
     text(entry.category||'WEB-DL',80,'format'),
     text(entry.size||'',60,'file size'),
     encStatus,
     JSON.stringify(await normalizeProviderLinks(db,encLinks)),
     '{}'
    );
    addedEncodes++;
   }
   result={createdEpisodes,addedEncodes};
  }else if(action==='delete-encode')result={deleted:(await db.prepare('DELETE FROM episode_encodes WHERE id=?').run(id)).changes>0};
  else throw new Error('Unknown series action.');
  await db.exec('COMMIT');return result;
 }catch(error){if(db.isTransaction)await db.exec('ROLLBACK');throw error;}finally{await db.close();}
}
