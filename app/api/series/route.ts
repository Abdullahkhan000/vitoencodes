import {revalidateTag} from 'next/cache';
import {authorized,denied} from '../../../lib/auth';
import {listShows,mutateSeries} from '../../../lib/series-store';
import {publicOttShows,publicAnimeShows} from '../../../lib/public-series';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function GET(request:Request){
 const params=new URL(request.url).searchParams,admin=params.get('admin')==='1',kind=params.get('kind');
 if(admin&&!(await authorized(request)))return denied();
 if(kind&&kind!=='ott'&&kind!=='anime')return Response.json({error:'Unknown show category.'},{status:400,headers});
 const shows=admin?await listShows(kind==='ott'||kind==='anime'?kind:undefined,false):kind==='ott'?await publicOttShows():kind==='anime'?await publicAnimeShows():[...(await publicOttShows()),...(await publicAnimeShows())];
 return Response.json({shows},{headers});
}
export async function POST(request:Request){
 if(!(await authorized(request)))return denied();
 try{const body=await request.json();const result=await mutateSeries(body);revalidateTag('public-series',{expire:0});return Response.json(result,{headers});}
 catch(error){return Response.json({error:error instanceof Error?error.message:'Series update failed.'},{status:400,headers});}
}
