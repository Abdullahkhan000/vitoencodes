import {after} from 'next/server';
import {processNewsletter} from '../../../lib/newsletter';
import {revalidateTag} from 'next/cache';
import {publicCatalog} from '../../../lib/public-catalog';
import {createMovieSearch} from '../../../lib/catalog-search';
import {groupMovieReleases} from '../../../lib/library';
import {ReleaseSettingsError,validateReleasePresentation} from '../../../lib/release-settings';
import {encodeSources} from '../../../lib/encode-source';
import {validateMovieDetails} from '../../../lib/movie-details';
import {authorized,denied} from '../../../lib/auth';
import {listReleases,addRelease,updateRelease,deleteRelease} from '../../../lib/store';
export const maxDuration=60;export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request){const params=new URL(request.url).searchParams,admin=params.has('admin'),source=params.get('source');if(admin&&!(await authorized(request)))return denied();if(source&&!encodeSources.some(value=>value===source))return Response.json({error:'Choose Blu-Ray, HDTV or WEB-DL.'},{status:400});let rows=(admin?await listReleases():await publicCatalog()).filter(row=>!source||row.source===source);const query=(params.get('q')||'').slice(0,200);if(query){const score=createMovieSearch(rows,query);rows=rows.filter(row=>score(row)>0).sort((a,b)=>score(b)-score(a));}if(params.get('group')==='1')rows=groupMovieReleases(rows).map(group=>group.movie);const total=rows.length,paged=params.has('page')||params.has('limit'),limit=Math.max(1,Math.min(100,Number(params.get('limit'))||24)),page=Math.max(1,Math.floor(Number(params.get('page'))||1));return Response.json({releases:paged?rows.slice((page-1)*limit,page*limit):rows,...(paged?{total,page,limit,pages:Math.ceil(total/limit)}:{})},{headers:{'Cache-Control':'no-store'}})}
async function handlePOST(request:Request){if(!(await authorized(request)))return denied();try{const r=await request.json();
 if(r.action==='delete'){const deleted=await deleteRelease(String(r.id||''));return Response.json({deleted},{status:deleted?200:404});}
 if(typeof r.title!=='string'||!r.title.trim()||r.title.length>200)return Response.json({error:'A title of 1–200 characters is required.'},{status:400});
 if(r.action==='update'){
  if(!Array.isArray(r.links)||r.links.length>5||!r.links.every((l:{label:string;url:string})=>typeof l.label==='string'&&l.label.length<80&&typeof l.url==='string'&&l.url.length<4096&&/^(https:\/\/|magnet:\?xt=urn:btih:)/i.test(l.url)))return Response.json({error:'Use up to 5 HTTPS download links or BitTorrent magnets.'},{status:400});
  if(!['draft','published'].includes(r.status)||r.status==='published'&&!r.links.length)return Response.json({error:'Published entries need at least one valid download link.'},{status:400});
  const filename=typeof r.filename==='string'?r.filename.trim():undefined;if(filename!==undefined&&(filename.length>500||! /\.(mkv|mp4|m4v|webm)$/i.test(filename)))return Response.json({error:'Use a video filename (MKV, MP4, M4V or WEBM), up to 500 characters.'},{status:400});
  const year=r.year===undefined?undefined:r.year===null||r.year===''?null:Number(r.year);if(year!==undefined&&year!==null&&(!Number.isInteger(year)||year<1900||year>2100))return Response.json({error:'Enter a valid year between 1900 and 2100.'},{status:400});
  const resolution=r.resolution===undefined?undefined:String(r.resolution);if(resolution!==undefined&&!['2160p','1440p','1080p','720p','Unknown'].includes(resolution))return Response.json({error:'Choose a supported resolution.'},{status:400});
  const size=r.size===undefined?undefined:String(r.size);if(size!==undefined&&size.length>60)return Response.json({error:'File size must be 60 characters or fewer.'},{status:400});
  const poster=r.poster===undefined?undefined:String(r.poster);if(poster!==undefined&&poster.length>2000)return Response.json({error:'Poster URL is too long.'},{status:400});
  const metadata_source=r.metadata_source===undefined?undefined:String(r.metadata_source);if(metadata_source!==undefined&&metadata_source.length>300)return Response.json({error:'Metadata source is too long.'},{status:400});
  const updated=await updateRelease(String(r.id),r.title.trim(),r.links,r.status,r.details===undefined?undefined:validateMovieDetails(r.details),validateReleasePresentation({category:r.category,primaryReleaseId:r.primaryReleaseId}),{filename,year,resolution,size,poster,metadata_source});
  return Response.json({updated},{status:updated?200:404});
 }
 if(typeof r.filename!=='string'||r.filename.length>500||! /\.(mkv|mp4|m4v|webm)$/i.test(r.filename))return Response.json({error:'Use a video filename (MKV, MP4, M4V or WEBM), up to 500 characters. Encoder tags are optional.'},{status:400});
 const initialLinks=r.linkUrl?([{label:typeof r.linkLabel==='string'&&r.linkLabel.trim()?r.linkLabel.trim().slice(0,79):'HubDrive',url:String(r.linkUrl).trim()}]):[];
 if(initialLinks.some(link=>link.url.length>4096||! /^(https:\/\/|magnet:\?xt=urn:btih:)/i.test(link.url)))return Response.json({error:'Use a valid HTTPS download link or BitTorrent magnet.'},{status:400});
 const added=await addRelease({id:'manual:'+crypto.randomUUID(),filename:r.filename.slice(0,500),title:r.title.trim(),year:Number.isInteger(r.year)&&r.year>=1900&&r.year<=2100?r.year:null,category:validateReleasePresentation({category:r.category??'Other'}).category!,resolution:['2160p','1440p','1080p','720p'].includes(r.resolution)?r.resolution:'Unknown',size:typeof r.size==='string'?r.size.slice(0,30):'Unknown'},initialLinks);
 return Response.json({added},{status:201});
 }catch(error){return Response.json({error:error instanceof ReleaseSettingsError?error.message:error instanceof Error?error.message:'Invalid request or catalog unavailable.'},{status:400})}}
export async function POST(request:Request){const response=await handlePOST(request);if(response.ok){revalidateTag('public-catalog',{expire:0});after(async()=>{await processNewsletter().catch(()=>console.error('Newsletter processing failed.'));});}return response;}
