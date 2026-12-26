// Explicit hosted staging entrypoint. Does not run migrations or workers.
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyCloudRoles } from './verify-cloud-runtime.mjs';
import config from '../server/src/db/cloudStagingConfig.js';
import { isMain } from './workflow-git.mjs';

export async function runCloudApi() {
  const cfg=config.apiConfig();
  if (process.env.CROWDCAST_CLOUD_STAGING_API_RUN!=='1') throw new Error('Explicit hosted API start required.');
  for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
  const require=createRequire(new URL('../server/package.json',import.meta.url));
  const {Pool}=require('pg');
  const results=await verifyCloudRoles({api:cfg.api,platform:cfg.platform},Pool);
  if (results.length!==4 || results.some(r=>!r.ok)) throw new Error('Hosted role preflight failed.');
  config.registerVerifiedApiPools(cfg);
  const cwd=process.cwd(), isolated=await mkdtemp(join(tmpdir(),'crowdcast-hosted-'));
  let app;
  try {
    process.chdir(isolated);
    app=require('./server.js');
  } finally {
    process.chdir(cwd);
    await rm(isolated,{recursive:true,force:true});
  }
  const {pool}=require('./src/db/pool');
  const {closePlatformPool}=require('./src/db/platformPool');
  const server=app.listen(cfg.port,'0.0.0.0',()=>console.log('Hosted staging API started; migrations and workers disabled.'));
  let closing=false;
  const stop=async(failed=false)=>{
    if(closing)return;
    closing=true;
    try { if(server.listening) await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve())); }
    finally { await Promise.all([pool.end(),closePlatformPool()]); if(failed)process.exitCode=1; }
  };
  server.on('error',()=>{console.error('Hosted staging API could not listen.');void stop(true).catch(()=>{process.exitCode=1;});});
  for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{void stop().catch(()=>{process.exitCode=1;});});
}
if(isMain(import.meta.url)){
  try{ await runCloudApi(); }
  catch{ console.error('Hosted API refused or failed; check approved test configuration and read-only role preflight.');process.exitCode=1; }
}
