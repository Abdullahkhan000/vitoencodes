import {revalidateTag} from 'next/cache';
import {authorized,denied} from '../../../../lib/auth';
import {changeProviderDomain,providerDomainSettings,type Provider} from '../../../../lib/provider-domains';
export const runtime='nodejs';export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function GET(request:Request){if(!(await authorized(request)))return denied();return Response.json({providers:await providerDomainSettings()},{headers});}
export async function POST(request:Request){if(!(await authorized(request)))return denied();try{const body=await request.json(),provider=body.provider as Provider;if(!['hubdrive','gdflix','hubcloud'].includes(provider)||typeof body.domain!=='string')throw new Error('Choose a provider and enter its new domain.');const result=await changeProviderDomain(provider,body.domain,body.preview!==true);if(result.applied){revalidateTag('public-catalog',{expire:0});revalidateTag('public-series',{expire:0});}return Response.json(result,{headers});}catch(error){return Response.json({error:error instanceof Error?error.message:'Could not update provider domains.'},{status:400,headers});}}
