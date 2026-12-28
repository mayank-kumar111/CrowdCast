// 7E.12.10: review only, deliberately NOT a runtime authorization policy.
import {createRequire} from 'node:module';
import {isolationConfig,verifyConnectIsolation} from './verify-cloud-connect-isolation.mjs';
import {isMain} from './workflow-git.mjs';

const prefix='CROWDCAST_CLOUD_STAGING_';
const host='ep-proud-recipe-bnui8zjp.c-10.us-east-2.aws.neon.tech';
const database='crowdcast_staging_cloud_isolated';
const roles=['api','worker','ml','platform'];
const logins=roles.map(r=>'crowdcast_cloud_staging_'+r+'_login');
const token='review-neon-system-databases';
const siblings=['postgres','template1'];

export function reviewConfig(env=process.env) {
  if (env[prefix+'APPROVAL']!==token || env[prefix+'REVIEWED_DIRECT_HOST']!==host ||
      env[prefix+'DATABASE_NAME']!==database || env.NODE_TLS_REJECT_UNAUTHORIZED==='0')
    throw new Error('Explicit isolated Neon review required.');
  return isolationConfig({...env,[prefix+'APPROVAL']:'review-initialized-connect-isolation'});
}

// An exact inventory: no newly added database (even if currently disabled),
// no lookalike provider database, and no unexpected grant path.
export const inventorySql=`SELECT d.datname AS name, pg_get_userbyid(d.datdba) AS owner,
  d.datallowconn AS connectable,d.datistemplate AS template,
  ARRAY(SELECT r.rolname::text FROM pg_roles r WHERE r.rolname::text=ANY($1::text[])
    AND has_database_privilege(r.oid,d.oid,'CONNECT') ORDER BY r.rolname) AS runtime_connect,
  EXISTS(SELECT 1 FROM aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a
    WHERE a.grantee=0 AND a.privilege_type='CONNECT') AS public_connect,
  NOT EXISTS(SELECT 1 FROM aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a
    WHERE a.privilege_type='CONNECT' AND a.grantee<>0 AND a.grantee<>d.datdba) AS owner_public_only
  FROM pg_database d ORDER BY d.datname`;

export function matchesInventory(rows) {
  if (!Array.isArray(rows) || rows.length!==4 || new Set(rows.map(r=>r.name)).size!==4) return false;
  const sorted=[...logins].sort();
  return [
    [database,'crowdcast_staging_migrator',true,false,false],
    ['postgres','cloud_admin',true,false,true],
    ['template0','cloud_admin',false,true,true],
    ['template1','cloud_admin',true,true,true]
  ].every(([name,owner,connectable,template,publicConnect])=>{
    const r=rows.find(x=>x.name===name);
    return r?.owner===owner && r.connectable===connectable && r.template===template &&
      r.public_connect===publicConnect && (name===database || r.owner_public_only===true) &&
      JSON.stringify(r.runtime_connect)===JSON.stringify(sorted);
  });
}

// Catalog-only: do not read relation contents or execute provider functions.
// pg_shdepend provides an additional ownership check beyond tables/functions.
export const siblingSql=`WITH runtime AS (
    SELECT oid FROM pg_roles WHERE rolname::text=ANY($1::text[])
  ), ns AS (
    SELECT oid,nspname,nspowner FROM pg_namespace
    WHERE nspname NOT IN ('pg_catalog','information_schema','pg_toast')
      AND nspname !~ '^pg_(toast_)?temp_[0-9]+$'
  )
  SELECT current_database() AS database,current_user AS reviewer,session_user AS login,
  current_setting('transaction_read_only')='on' AS readonly,
  (SELECT count(*)::int FROM runtime) AS role_count,
  NOT EXISTS(SELECT 1 FROM ns WHERE pg_get_userbyid(nspowner) NOT IN ('cloud_admin','pg_database_owner'))
    AND NOT EXISTS(SELECT 1 FROM pg_shdepend s
      WHERE s.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
        AND s.deptype='o' AND pg_get_userbyid(s.refobjid) NOT IN ('cloud_admin','pg_database_owner'))
    AS provider_owned,
  NOT EXISTS(SELECT 1 FROM runtime r WHERE has_database_privilege(r.oid,current_database(),'CREATE')
    OR EXISTS(SELECT 1 FROM pg_namespace n WHERE has_schema_privilege(r.oid,n.oid,'CREATE')
      AND n.nspname !~ '^pg_(toast_)?temp_[0-9]+$')) AS no_persistent_create,
  NOT EXISTS(SELECT 1 FROM runtime r WHERE has_database_privilege(r.oid,current_database(),'TEMP')) AS no_temp,
  NOT EXISTS(SELECT 1 FROM pg_class c JOIN ns n ON n.oid=c.relnamespace CROSS JOIN runtime r
    WHERE has_schema_privilege(r.oid,n.oid,'USAGE') AND CASE
      WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'SELECT,USAGE,UPDATE')
      WHEN c.relkind IN ('r','p','v','m','f') THEN
        has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      ELSE false END) AS no_relation_access,
  NOT EXISTS(SELECT 1 FROM pg_proc p JOIN ns n ON n.oid=p.pronamespace CROSS JOIN runtime r
    WHERE has_schema_privilege(r.oid,n.oid,'USAGE') AND has_function_privilege(r.oid,p.oid,'EXECUTE'))
    AS no_function_execute,
  NOT EXISTS(SELECT 1 FROM pg_largeobject_metadata) AND NOT EXISTS(SELECT 1 FROM pg_foreign_server)
    AND NOT EXISTS(SELECT 1 FROM pg_event_trigger) AS no_extra_objects`;

export function siblingEvidence(row, name, user) {
  if (!row || row.database!==name || row.reviewer!==user || row.login!==user ||
      row.readonly!==true || row.role_count!==4) return [{name:name+' identity and role inventory',ok:false}];
  return [
    {name:name+' identity and role inventory',ok:true},
    ...[['provider_owned','provider ownership'],['no_persistent_create','persistent CREATE denied'],
      ['no_temp','TEMP denied'],['no_relation_access','non-system relation access denied'],
      ['no_function_execute','non-system function EXECUTE denied'],['no_extra_objects','extra objects absent']]
      .map(([key,label])=>({name:name+' '+label,ok:row[key]===true}))
  ];
}

async function readOnly(client,sql,params) {
  await client.query('BEGIN READ ONLY');
  try {return (await client.query(sql,params)).rows;}
  finally {await client.query('ROLLBACK');}
}

export async function reviewSystemDatabases(config,Client) {
  if (config.host!==host || config.database!==database || config.user!=='crowdcast_staging_migrator' ||
      config.ssl?.rejectUnauthorized!==true || config.port!==5432) throw new Error('Wrong isolated target.');
  async function onDatabase(name, action) {
    const client=new Client({...config,database:name,application_name:'crowdcast-neon-system-review'});
    try {await client.connect();return await action(client);}
    finally {await client.end();}
  }
  const target=await onDatabase(database,async client=>{
    const strict=await verifyConnectIsolation(client,config);
    // Keep strict failures visible, but permit investigation of the exact
    // provider limitation only after every *other* role/identity gate passes.
    const prerequisites=strict.filter(r=>!r.name.endsWith(' target CONNECT only'));
    if (strict.length!==10 || prerequisites.length!==6 || prerequisites.some(r=>!r.ok))
      return {results:strict,proceed:false};
    const inventory=matchesInventory(await readOnly(client,inventorySql,[logins]));
    return {results:[...strict,{name:'exact provider database inventory',ok:inventory}],proceed:inventory};
  });
  const results=target.results;
  if (target.proceed) {
    for (const name of siblings) {
      const rows=await onDatabase(name,client=>readOnly(client,siblingSql,[logins]));
      results.push(...siblingEvidence(rows.length===1?rows[0]:null,name,config.user));
    }
  }
  // Never treat a provider exception as equivalent to hard CONNECT isolation.
  results.push({name:'runtime credential release (separate review required)',ok:false});
  return results;
}

if(isMain(import.meta.url)){
  let args=process.argv.slice(2);
  try {
    if (!args.length || (args.length===1 && args[0]==='--plan')) {
      console.log('OFFLINE PLAN | exact isolated target; read-only postgres/template1 catalog review; no connection. Runtime release blocked.');
    } else {
      if (args.length!==1 || args[0]!=='--check') throw new Error('Unknown mode.');
      const config=reviewConfig();
      for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
      const {Client}=createRequire(new URL('../server/package.json',import.meta.url))('pg');
      const results=await reviewSystemDatabases(config,Client);
      for(const r of results) console.log((r.ok?'PASS':'BLOCKED')+' | '+r.name);
      console.log('Diagnostic evidence only. No provider exception or credential release authorized.');
      process.exitCode=1;
    }
  } catch {console.error('Neon system database review refused or failed.');process.exitCode=1;}
}
