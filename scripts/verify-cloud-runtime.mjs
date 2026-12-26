// Separate service-role read-only verification; no owner, provider or worker execution.
import { createRequire } from 'node:module';
import { verifyRuntimeRoles } from './verify-runtime-roles.mjs';
import { isMain } from './workflow-git.mjs';
import config from '../server/src/db/cloudStagingConfig.js';

export async function verifyCloudRoles(configs, Pool) {
  const selectedRoles=Object.keys(configs);
  if (!selectedRoles.length || selectedRoles.some(r=>!['api','platform','worker','ml'].includes(r)))
    throw new Error('Invalid hosted runtime role selection.');
  // TLS hostname is verified by pg. inet_server_addr is not the DNS proxy host.
  return verifyRuntimeRoles(configs,Pool,{selectedRoles,directLoopback:false});
}

if (isMain(import.meta.url)) {
  try {
    const args=process.argv.slice(2);
    if (!args.length || (args.length===1 && args[0]==='--plan')) {
      console.log('OFFLINE PLAN | verify a single separately approved cloud runtime login; no connection.');
    } else {
      if (args.length!==2 || args[0]!=='--role' || process.env.CROWDCAST_CLOUD_STAGING_ROLE_VERIFY!=='1')
        throw new Error('Explicit role verification required.');
      const role=args[1], roleConfig=config.roleConfig(role);
      for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
      const {Pool}=createRequire(new URL('../server/package.json',import.meta.url))('pg');
      const results=await verifyCloudRoles({[role]:roleConfig},Pool);
      for (const {name,ok} of results) console.log((ok?'PASS':'FAIL')+' | '+name);
      if (results.length!==2 || results.some(r=>!r.ok)) process.exitCode=1;
    }
  } catch { console.error('Hosted role verification refused or failed.'); process.exitCode=1; }
}
