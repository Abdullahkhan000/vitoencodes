import env from '@next/env';
import {runPrismaSync} from '../lib/prisma-sync.ts';

env.loadEnvConfig(process.cwd());

try{
  const result=await runPrismaSync(20);
  console.log(JSON.stringify(result,null,2));
  if(!result.ok) process.exitCode=1;
}catch(error){
  console.error('Prisma sync failed:',error instanceof Error?error.message:'unknown error');
  process.exitCode=1;
}
