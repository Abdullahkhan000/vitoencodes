import {defaultHubDrive,type HubDriveSettings} from './hubdrive.ts';
import {detectEncoder,type Encoder} from './encoder.ts';
import {parseFilename} from './parser.ts';

export type BulkEntry={filename:string;title:string;year:number;category:string;resolution:string;size:string;url:string;encoder:Encoder;provider?:'HubDrive'|'GDFlix'|'HubCloud'};

function providerHost(hostname:string,provider:string){
 const escaped=provider.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\\\ const labels=hostname.toLowerCase().split('.');
 return labels.length<=3&&labels.some(label=>label.includes(provider));');
 return new RegExp('^(?:[a-z0-9-]+\\\\.)?'+escaped+'\\\\.').test(hostname.toLowerCase());
}

export function parseBulkLinks(text:string,settings:HubDriveSettings=defaultHubDrive):BulkEntry[]{
 if(typeof text!=='string'||text.length>16000)throw new Error('Paste a batch of up to 5 releases (maximum 16 KB).');
 const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 if(!lines.length||lines.length%2!==0||lines.length>10)throw new Error('Use up to 5 pairs: filename - size, then its HubDrive, HubCloud or GDFlix HTTPS file link on the next line.');
 const entries:BulkEntry[]=[];const filenames=new Set<string>(),urls=new Set<string>();
 for(let i=0;i<lines.length;i+=2){
  const match=lines[i].match(/^(.+\.(?:mkv|mp4|m4v|webm))\s+-\s+(\d+(?:\.\d+)?\s*(?:GiB|GB|MiB|MB))$/i);
  if(!match)throw new Error(`Release ${i/2+1}: use filename.mkv - 9.4 GB.`);
  const filename=match[1].trim();if(filename.length>500)throw new Error(`Release ${i/2+1}: filename must be at most 500 characters.`);
  const parsed=parseFilename(filename.replace(/^(?:copy of\s+)+/i,''),{requireBrand:false});
  if(!parsed?.year||parsed.year<1900||parsed.year>2100)throw new Error(`Release ${i/2+1}: include a valid movie year.`);
  let url:URL;try{url=new URL(lines[i+1]);}catch{throw new Error(`Release ${i/2+1}: invalid link.`);}
  const host=url.hostname.toLowerCase();
  const knownHubDrive=settings.knownDomains.includes(host);
  const hubdrive=(knownHubDrive||providerHost(host,'hubdrive'))&&/^\/file\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname);
  const gdflix=providerHost(host,'gdflix')&&/^\/file\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname);
  const hubcloud=providerHost(host,'hubcloud')&&/^\/file\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname);
  const provider=hubdrive?'HubDrive':gdflix?'GDFlix':hubcloud?'HubCloud':null;
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||!provider)throw new Error(`Release ${i/2+1}: use a valid HTTPS HubDrive, HubCloud or GDFlix /file/ link. Provider domains and TLDs may change.`);
  // Only migrate a previously configured HubDrive domain. Unknown future domains
  // are accepted as-is instead of being rewritten to today's configured domain.
  if(knownHubDrive)url.hostname=settings.domain;
  url.pathname=url.pathname.replace(/\/$/,'');
  if(filenames.has(filename.toLowerCase())||urls.has(url.href))throw new Error('Duplicate filenames or download links in this batch.');
  filenames.add(filename.toLowerCase());urls.add(url.href);
  entries.push({...parsed,year:parsed.year,filename,encoder:detectEncoder(filename),size:match[2].replace(/\s*/g,'').replace(/(GiB|GB|MiB|MB)$/i,' $1'),url:url.href,provider});
 }
 return entries;
}
