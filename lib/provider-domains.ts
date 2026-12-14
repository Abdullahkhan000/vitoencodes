import {randomUUID} from 'node:crypto';
import {database} from './database.ts';
import {readHubDriveSettings} from './download-settings.ts';
import {parseHubDriveDomain} from './hubdrive.ts';
import type {Database} from './database.ts';
export type Provider='hubdrive'|'gdflix'|'hubcloud';
type ProviderSetting={domain:string;knownDomains:string[]};
type Settings=Record<Provider,ProviderSetting>;
const names:Provider[]=['hubdrive','gdflix','hubcloud'];
const empty=(domain='')=>({domain,knownDomains:domain?[domain]:[]});
function safeJson(value:unknown,fallback:unknown){try{return JSON.parse(String(value))??fallback;}catch{return fallback;}}
function parseDomain(provider:Provider,input:string){
 if(typeof input!=='string'||input.length>253)throw new Error('Enter a valid provider domain.');
 let value=input.trim().toLowerCase().replace(/^https?:\/\//,'').split('/')[0].split(':')[0];
 if(value.startsWith('.'))value=provider+value;
 else if(!value.includes('.'))value=provider+'.'+value;
 if(!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value))throw new Error('Enter a full domain or a suffix such as .ghy.');
 return value;
}
async function readSettings(db:Database,infer=false):Promise<Settings>{
 const row=await db.prepare("SELECT value FROM download_settings WHERE setting_key='provider-domains'").get();
 const saved=safeJson(row?.value,{}) as Partial<Settings>,hub=await readHubDriveSettings(db);
 const result:Settings={hubdrive:{domain:hub.domain,knownDomains:[...new Set([...(hub.knownDomains||[]),hub.domain])]},gdflix:saved.gdflix||empty(),hubcloud:saved.hubcloud||empty()};
 if(infer&&(!result.gdflix.domain||!result.hubcloud.domain)){const rows=await db.prepare('SELECT links FROM releases UNION ALL SELECT links FROM episode_encodes').all();for(const row of rows){const list=safeJson(row.links,[]) as {label?:string;url?:string}[];for(const provider of ['gdflix','hubcloud'] as const){if(result[provider].domain)continue;const match=list.find(link=>String(link.label||'').toLowerCase().replace(/[^a-z0-9]/g,'').includes(provider)&&typeof link.url==='string');if(match)try{const domain=new URL(match.url!).hostname;result[provider]={domain,knownDomains:[domain]};}catch{}}}}
 return result;
}
function providerMatch(provider:Provider,label:string,url:string,settings:ProviderSetting){
 let host='';try{host=new URL(url).hostname.toLowerCase();}catch{return false;}
 return label.toLowerCase().replace(/[^a-z0-9]/g,'').includes(provider)||host.includes(provider)||settings.knownDomains.includes(host);
}
function rewrite(url:string,domain:string){try{const parsed=new URL(url);if(parsed.protocol!=='https:')return url;parsed.hostname=domain;return parsed.href;}catch{return url;}}
export async function providerDomainSettings(){
 const db=await database();try{return await readSettings(db,true);}finally{await db.close();}
}
export async function changeProviderDomain(provider:Provider,input:string,apply=false){
 if(!names.includes(provider))throw new Error('Choose HubDrive, GDFlix or HubCloud.');
 const domain=provider==='hubdrive'&&input.toLowerCase().includes('hubdrive.')?parseHubDriveDomain(input):parseDomain(provider,input);
 const db=await database();
 try{
  await db.exec('BEGIN IMMEDIATE');
  if(!db.postgres)await db.exec('CREATE TABLE IF NOT EXISTS download_domain_history(id TEXT PRIMARY KEY,created_at TEXT DEFAULT CURRENT_TIMESTAMP,previous_settings TEXT NOT NULL,new_domain TEXT NOT NULL,previous_links TEXT NOT NULL)');
  const previous=await readSettings(db,true),knownDomains=[...new Set([...previous[provider].knownDomains,previous[provider].domain,domain].filter(Boolean))],next={...previous,[provider]:{domain,knownDomains}};
  const releases=await db.prepare('SELECT id,links FROM releases').all(),episodeEncodes=await db.prepare('SELECT id,links FROM episode_encodes').all();
  const changes:{table:'releases'|'episode_encodes';id:string;before:string;after:string}[]=[],samples:{before:string;after:string}[]=[];let changedLinkCount=0;
  for(const row of releases){const before=String(row.links),list=safeJson(before,[]) as {label:string;url:string}[];let changed=false;const nextLinks=list.map(link=>{if(providerMatch(provider,String(link.label||''),String(link.url||''),next[provider])){const url=rewrite(link.url,domain);if(url!==link.url){changed=true;changedLinkCount++;if(samples.length<6)samples.push({before:link.url,after:url});return {...link,url};}}return link;});if(changed)changes.push({table:'releases',id:String(row.id),before,after:JSON.stringify(nextLinks)});}
  for(const row of episodeEncodes){const before=String(row.links),list=safeJson(before,[]) as {label:string;url:string}[];let changed=false;const nextLinks=list.map(link=>{if(providerMatch(provider,String(link.label||''),String(link.url||''),next[provider])){const url=rewrite(link.url,domain);if(url!==link.url){changed=true;changedLinkCount++;if(samples.length<6)samples.push({before:link.url,after:url});return {...link,url};}}return link;});if(changed)changes.push({table:'episode_encodes',id:String(row.id),before,after:JSON.stringify(nextLinks)});}
  if(apply){
   await db.prepare('INSERT INTO download_domain_history(id,previous_settings,new_domain,previous_links) VALUES(?,?,?,?)').run(randomUUID(),JSON.stringify(previous),domain,JSON.stringify(changes));
   for(const item of changes)await db.prepare('UPDATE '+item.table+' SET links=? WHERE id=?').run(item.after,item.id);
   await db.prepare("INSERT INTO download_settings(setting_key,value) VALUES('provider-domains',?) ON CONFLICT(setting_key) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
   if(provider==='hubdrive')await db.prepare("INSERT INTO download_settings(setting_key,value) VALUES('hubdrive',?) ON CONFLICT(setting_key) DO UPDATE SET value=excluded.value").run(JSON.stringify({domain,knownDomains}));
  }
  await db.exec('COMMIT');
  return {provider,domain,previousDomain:previous[provider].domain,changedLinks:changedLinkCount,changedReleases:changes.filter(c=>c.table==='releases').length,changedEpisodeEncodes:changes.filter(c=>c.table==='episode_encodes').length,samples,applied:apply};
 }catch(error){if(db.isTransaction)await db.exec('ROLLBACK');throw error;}finally{await db.close();}
}
export async function normalizeProviderLinks(db:Database,links:{label:string;url:string}[]){
 const settings=await readSettings(db);
 return links.map(link=>{let url=link.url;for(const provider of names){const item=settings[provider];let host='';try{host=new URL(url).hostname.toLowerCase();}catch{}if(item.domain&&item.knownDomains.includes(host)&&providerMatch(provider,link.label,url,item))url=rewrite(url,item.domain);}return {...link,url};});
}
