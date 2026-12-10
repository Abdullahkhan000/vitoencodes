import {timingSafeEqual} from 'node:crypto';
import {runPrismaSync} from '../../../../lib/prisma-sync';

export const runtime='nodejs';
export const maxDuration=60;

function authorized(request:Request){
  const expected=process.env.PRISMA_SYNC_SECRET||'';
  const actual=request.headers.get('authorization')?.replace(/^Bearer /,'')||'';
  return expected.length>=32&&Buffer.byteLength(actual)===Buffer.byteLength(expected)&&
    timingSafeEqual(Buffer.from(actual),Buffer.from(expected));
}

export async function GET(request:Request){
  if(!authorized(request)) return Response.json({error:'Unauthorized'},{status:401});
  try{
    const result=await runPrismaSync(20);
    return Response.json(result,{status:result.ok?200:503,headers:{'Cache-Control':'no-store'}});
  }catch(error){
    console.error('Prisma replication worker failed:',error instanceof Error?error.message:'unknown error');
    return Response.json({error:'Prisma replication failed. Check server logs and the sync outbox.'},{status:503,headers:{'Cache-Control':'no-store'}});
  }
}
