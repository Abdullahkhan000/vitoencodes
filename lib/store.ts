import {queueReleaseNewsletter} from './newsletter.ts';
import {readHubDriveSettings} from './download-settings.ts';
import {normalizeHubDriveLink} from './hubdrive.ts';
import {normalizeProviderLinks} from './provider-domains.ts';
import {detectEncoder,type Encoder} from './encoder.ts';
import {classifySource,type EncodeSource} from './encode-source.ts';
import type {MovieDetails} from './movie-details';
import {database} from './database.ts';
import {snapshots,recordHistory} from './history.ts';
import {groupMovieReleases,type LibraryMovie} from './library.ts';
import {validateReleasePresentation,ReleaseSettingsError,type ReleasePresentation} from './release-settings.ts';
export {database} from './database.ts';
export type Release={id:string;filename:string;title:string;year:number|null;category:string;resolution:string;size:string;status:string;links:{label:string;url:string}[];poster?:string;metadata_source?:string;size_bytes?:number|null;created_at?:string;updated_at?:string|null;source?:EncodeSource;encoder?:Encoder;details?:MovieDetails};
const releaseColumns='id,filename,title,year,category,resolution,size,status,links,poster,metadata_source,size_bytes,created_at,updated_at,details';

export async function listReleases(publishedOnly=false,lightweight=false):Promise<Release[]>{
 const db=await database();
 try{
  const order=db.postgres?'created_at DESC, sort_order DESC':'julianday(created_at) DESC, rowid DESC';
  const lightKeys=['genres','genresEdited','officialTitle','tmdbId','collection','primaryReleaseId','backdrop','tmdbRating','synopsis'];
  const columns=lightweight?releaseColumns.replace('details',(db.postgres?"jsonb_strip_nulls(jsonb_build_object("+lightKeys.map(key=>"'"+key+"',"+(key==='synopsis'?"to_jsonb(left(details::jsonb->>'synopsis',280))":"details::jsonb->'"+key+"'")).join(',')+"))::text":"json_object("+lightKeys.map(key=>"'"+key+"',"+(key==='synopsis'?"substr(json_extract(details,'$.synopsis'),1,280)":"json_extract(details,'$."+key+"')")).join(',')+")")+' AS details'):releaseColumns;
  const rows=await db.prepare(`SELECT ${columns} FROM releases ${publishedOnly?"WHERE status='published'":''} ORDER BY ${order}`).all() as unknown as (Omit<Release,'links'|'details'>&{links:string;details:string})[];
  return rows.map(r=>({...r,source:classifySource(r.filename),encoder:detectEncoder(r.filename),links:JSON.parse(r.links),details:JSON.parse(r.details||'{}')}));
 }finally{await db.close();}
}
export async function addRelease(r:Omit<Release,'links'|'status'>,links:Release['links']=[]){
 const db=await database();
 try{links=await normalizeProviderLinks(db,links);return (await db.prepare('INSERT INTO releases(id,filename,title,year,category,resolution,size,links) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').run(r.id,r.filename,r.title,r.year,r.category,r.resolution,r.size,JSON.stringify(links))).changes>0;}
 finally{await db.close();}
}
export async function updateRelease(id:string,title:string,links:Release['links'],status:string,details?:MovieDetails,presentation?:ReleasePresentation,fields?:{filename?:string;year?:number|null;resolution?:string;size?:string;poster?:string;metadata_source?:string}){
 const settingsInput=presentation?validateReleasePresentation(presentation):undefined;
 const db=await database();
 try{
  await db.exec('BEGIN IMMEDIATE');
  let peers:LibraryMovie[]=[];
  if(settingsInput){
   const rows=(await db.prepare('SELECT id,title,year,status,details FROM releases').all()).map(row=>({...row,details:JSON.parse(String(row.details))})) as LibraryMovie[];
   const group=groupMovieReleases(rows).find(group=>group.releases.some(row=>row.id===id));
   if(!group){await db.exec('COMMIT');return false;}
   peers=group.releases;
   if(settingsInput.primaryReleaseId){
    const selected=peers.find(row=>row.id===settingsInput.primaryReleaseId);
    const alreadySelected=peers.some(row=>row.details?.primaryReleaseId===settingsInput.primaryReleaseId);
    if(!selected||selected.status==='draft'&&!(selected.id===id&&status==='published')&&!alreadySelected)throw new ReleaseSettingsError('Choose a published main release from this movie.');
   }
  }
  const affected=settingsInput&&(settingsInput.primaryReleaseId!==undefined||details?.genres!==undefined)?peers.map(row=>row.id):[id];
  const before=await snapshots(db,affected);
  const settings=await readHubDriveSettings(db);
  links=links.map(link=>({...link,url:normalizeHubDriveLink(link.url,settings)}));
  links=await normalizeProviderLinks(db,links);
  links=links.filter((link,index)=>links.findIndex(other=>other.url===link.url)===index);
  const category=settingsInput?.category??null,current=before.find(row=>row.id===id);
  if(!current){await db.exec('COMMIT');return false;}
  const values=[fields?.filename??String(current.filename),title,fields?.year===undefined?current.year:fields.year,fields?.resolution??String(current.resolution),fields?.size??String(current.size),fields?.poster??String(current.poster||''),fields?.metadata_source??String(current.metadata_source||''),JSON.stringify(links),status,category];
  const base='UPDATE releases SET filename=?,title=?,year=?,resolution=?,size=?,poster=?,metadata_source=?,links=?,status=?,category=COALESCE(?,category)';
  const result=details===undefined
   ?await db.prepare(base+' WHERE id=?').run(...values,id)
   :await db.prepare(base+`,details=${db.postgres?'vito_json_patch(details::jsonb,?::jsonb)::text':'json_patch(details,?)'} WHERE id=?`).run(...values,JSON.stringify(details),id);
  if(settingsInput){
   const patch:Record<string,unknown>={};
   if(settingsInput.primaryReleaseId!==undefined)patch.primaryReleaseId=settingsInput.primaryReleaseId;
   if(details?.genres!==undefined){patch.genres=details.genres;patch.genresEdited=true;}
   if(Object.keys(patch).length){
    const update=db.prepare(`UPDATE releases SET details=${db.postgres?'vito_json_patch(details::jsonb,?::jsonb)::text':'json_patch(details,?)'} WHERE id=?`);
    for(const peer of peers)await update.run(JSON.stringify(patch),peer.id);
   }
  }
  await recordHistory(db,'Edit release',before,affected);
  if(status==='published'&&before.some(row=>row.id===id&&row.status!=='published'))await queueReleaseNewsletter(db,id);
  await db.exec('COMMIT');
  return result.changes>0;
 }catch(error){if(db.isTransaction)await db.exec('ROLLBACK');throw error;}
 finally{await db.close();}
}
export async function refreshReleaseSize(id:string,bytes:number,size:string){
 const db=await database();try{return (await db.prepare('UPDATE releases SET size=?,size_bytes=? WHERE id=?').run(size,bytes,id)).changes>0;}finally{await db.close();}
}
export async function setReleaseMetadata(id:string,title:string,year:number,poster:string,source:string){
 const db=await database();try{return (await db.prepare('UPDATE releases SET title=?,year=?,poster=?,metadata_source=? WHERE id=?').run(title,year,poster,source,id)).changes>0;}finally{await db.close();}
}
export async function saveImportedMovieDetails(id:string,details:MovieDetails){
 const db=await database();
 try{
  await db.exec('BEGIN IMMEDIATE');
  const before=await snapshots(db,[id]);
  const row=before[0];
  const saved:MovieDetails=row?JSON.parse(String(row.details)):{};
  details={...details,primaryReleaseId:undefined,...(saved.primaryReleaseId?{primaryReleaseId:saved.primaryReleaseId}:{}),...(saved.genresEdited?{genres:saved.genres||'',genresEdited:true}:{})};
  const poster=details.poster&&(/^https:\/\/image\.tmdb\.org\/t\/p\//.test(details.poster)||(/^\/posters\/[a-zA-Z0-9_./-]+\.(?:jpg|png|webp)$/.test(details.poster)&&!details.poster.includes('..')))?details.poster:null;
  const updated=(await db.prepare('UPDATE releases SET details=?,poster=COALESCE(?,poster),metadata_source=CASE WHEN CAST(? AS TEXT) IS NOT NULL THEN ? ELSE metadata_source END WHERE id=?').run(JSON.stringify(details),poster,poster,details.tmdbId?'https://www.themoviedb.org/movie/'+details.tmdbId:'Linkify Media',id)).changes>0;
  await recordHistory(db,'Refresh movie metadata',before,[id]);
  await db.exec('COMMIT');return updated;
 }catch(error){if(db.isTransaction)await db.exec('ROLLBACK');throw error;}finally{await db.close();}
}
export async function readMovieMetadataCache(key:string,maxAge=7*24*60*60*1000):Promise<MovieDetails|null>{
 const db=await database();
 try{
  if(!db.postgres)await db.exec('CREATE TABLE IF NOT EXISTS movie_metadata_cache(cache_key TEXT PRIMARY KEY,details TEXT NOT NULL,fetched_at INTEGER NOT NULL)');
  const row=await db.prepare('SELECT details,fetched_at FROM movie_metadata_cache WHERE cache_key=?').get(key) as {details:string;fetched_at:number}|undefined;
  return row&&Date.now()-Number(row.fetched_at)<maxAge?JSON.parse(row.details):null;
 }finally{await db.close();}
}
export async function cacheMovieMetadata(key:string,details:MovieDetails){
 const db=await database();
 try{
  if(!db.postgres)await db.exec('CREATE TABLE IF NOT EXISTS movie_metadata_cache(cache_key TEXT PRIMARY KEY,details TEXT NOT NULL,fetched_at INTEGER NOT NULL)');
  await db.prepare('INSERT INTO movie_metadata_cache(cache_key,details,fetched_at) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET details=excluded.details,fetched_at=excluded.fetched_at').run(key,JSON.stringify(details),Date.now());
 }finally{await db.close();}
}

export async function deleteRelease(id:string){
 if(typeof id!=='string'||!id||id.length>500)throw new Error('Choose a valid release.');
 const db=await database();
 try{
  await db.exec('BEGIN IMMEDIATE');
  const before=await snapshots(db,[id]);
  if(!before.length){await db.exec('COMMIT');return false;}
  await db.prepare('DELETE FROM newsletter_deliveries WHERE release_id=?').run(id);
  await db.prepare('DELETE FROM newsletter_releases WHERE release_id=?').run(id);
  const removed=(await db.prepare('DELETE FROM releases WHERE id=?').run(id)).changes>0;
  if(removed)await recordHistory(db,'Permanently delete release',before,[id]);
  await db.exec('COMMIT');return removed;
 }catch(error){if(db.isTransaction)await db.exec('ROLLBACK');throw error;}
 finally{await db.close();}
}
