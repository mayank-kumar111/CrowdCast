// Post-initialization, pre-credential audit. Never connects to sibling DBs.
// No ALTER, GRANT, REVOKE, role enablement, or migration path.
import {createRequire} from 'node:module';
import {cloudConfig} from './prepare-cloud-staging.mjs';
import {isMain} from './workflow-git.mjs';

const prefix='CROWDCAST_CLOUD_STAGING_';
const roles=['api','worker','ml','platform'];
const logins=roles.map(r=>'crowdcast_cloud_staging_'+r+'_login');
const groups=roles.map(r=>'crowdcast_'+r+'_runtime');
const approval='review-initialized-connect-isolation';

export function isolationConfig(env=process.env) {
  if (env[prefix+'APPROVAL']!==approval ||
      env[prefix+'OWNER_NAME']!=='crowdcast_staging_migrator')
    throw new Error('Explicit initialized staging review and restricted owner required.');
  return cloudConfig({...env,[prefix+'APPROVAL']:'review-empty-synthetic-staging'},'check');
}

const identitySql=`SELECT current_database() AS database, current_user AS owner, session_user AS login,
  d.datdba=r.oid AND r.rolcanlogin AND r.rolcreaterole
  AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolreplication OR r.rolcreatedb) AS owner_ok
  FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()`;

export const connectSql=`SELECT r.rolname::text AS login,
  NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
    AS disabled_safe,
  ARRAY(SELECT p.rolname::text FROM pg_roles p WHERE p.rolname::text=ANY($2::text[])
    AND pg_has_role(r.oid,p.oid,'MEMBER') ORDER BY p.rolname) AS memberships,
  NOT EXISTS (SELECT 1 FROM pg_roles p WHERE (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole OR p.rolcreatedb OR p.rolreplication)
    AND pg_has_role(r.oid,p.oid,'MEMBER')) AS no_privileged_membership,
  EXISTS (SELECT 1 FROM pg_roles g WHERE g.rolname::text=($2::text[])[array_position($1::text[],r.rolname::text)]
    AND NOT (g.rolcanlogin OR g.rolsuper OR g.rolbypassrls OR g.rolcreaterole OR g.rolcreatedb OR g.rolreplication)
    AND pg_has_role(r.oid,g.oid,'USAGE')) AS group_safe,
  has_database_privilege(r.oid,current_database(),'CONNECT') AS target_connect,
  NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datallowconn AND d.datname<>current_database()
    AND has_database_privilege(r.oid,d.oid,'CONNECT')) AS other_connect_denied
  FROM pg_roles r WHERE r.rolname::text=ANY($1::text[])`;

export async function verifyConnectIsolation(client,config) {
  await client.query('BEGIN READ ONLY');
  try {
    const {rows}=await client.query(identitySql);
    const row=rows[0];
    if (rows.length!==1 || row.database!==config.database || row.owner!==config.user ||
        row.login!==config.user || row.owner_ok!==true)
      return [{name:'restricted staging identity',ok:false}];
    const {rows:grants}=await client.query(connectSql,[logins,groups]);
    const results=[{name:'restricted staging identity',ok:true},
      {name:'exact runtime login inventory',ok:grants.length===4 && new Set(grants.map(r=>r.login)).size===4}];
    for (let i=0;i<roles.length;i++) {
      const r=grants.find(v=>v.login===logins[i]);
      const safe=r?.disabled_safe===true && r.no_privileged_membership===true && r.group_safe===true &&
        Array.isArray(r.memberships) && r.memberships.length===1 && r.memberships[0]===groups[i];
      results.push({name:roles[i]+' disabled role and membership',ok:safe},
        {name:roles[i]+' target CONNECT only',ok:r?.target_connect===true && r.other_connect_denied===true});
    }
    return results;
  } finally { await client.query('ROLLBACK'); }
}

if (isMain(import.meta.url)) {
  let client;
  try {
    const args=process.argv.slice(2);
    if (!args.length || (args.length===1 && args[0]==='--plan')) {
      console.log('OFFLINE PLAN | restricted owner, four disabled logins, target CONNECT and no CONNECT to other connectable databases; no connection.');
    } else {
      if (args.length!==1 || args[0]!=='--check') throw new Error('Unknown mode.');
      const config=isolationConfig();
      for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
      const {Client}=createRequire(new URL('../server/package.json',import.meta.url))('pg');
      client=new Client(config);
      await client.connect();
      const results=await verifyConnectIsolation(client,config);
      for (const {name,ok} of results) console.log((ok?'PASS':'BLOCKED')+' | '+name);
      console.log('Read-only catalog evidence only; no credentials or provisioning authorized.');
      if (results.some(r=>!r.ok)) process.exitCode=1;
    }
  } catch { console.error('Cloud CONNECT isolation review refused or failed.'); process.exitCode=1; }
  finally { if (client) await client.end().catch(()=>{}); }
}
