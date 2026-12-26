// Read-only direct login and pooled transaction rehearsal on a dedicated
// local staging database. Never creates roles, grants privileges or enables RLS.
import { createRequire } from 'node:module';
import { isMain } from './workflow-git.mjs';

const roles=['api','worker','ml','platform'];
const tables=['slots','visitors','school_groups','bookings','visit_events','notifications','forecast_snapshots'];
const groups=roles.map(r=>'crowdcast_'+r+'_runtime');

export function runtimeConfig(env=process.env) {
  if (env.CROWDCAST_STAGING_ROLE_VERIFY !== '1') throw new Error('Explicit local staging database confirmation required.');
  const configs={};
  for (const role of roles) {
    let url;
    try { url=new URL(env['CROWDCAST_STAGING_'+role.toUpperCase()+'_DATABASE_URL']); } catch { throw new Error('Invalid dedicated role connection.'); }
    if (!['postgresql:','postgres:'].includes(url.protocol) || !['127.0.0.1','[::1]'].includes(url.hostname) ||
        !url.port || !url.username || !url.password || !/^\/crowdcast_staging_[a-z0-9_]{1,40}$/.test(url.pathname) || url.search || url.hash)
      throw new Error('Only dedicated numeric loopback staging database URLs are allowed.');
    configs[role]={host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port),database:url.pathname.slice(1),
      user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),ssl:false,max:1,
      connectionTimeoutMillis:5000,statement_timeout:5000};
  }
  const list=Object.values(configs);
  if (new Set(list.map(c=>c.user)).size !== roles.length ||
      new Set(list.map(c=>JSON.stringify([c.host,c.port,c.database]))).size !== 1)
    throw new Error('Four distinct logins on the same local staging database required.');
  return configs;
}

// Check effective privileges, not just membership or NOLOGIN grant groups.
const catalogSql=`SELECT current_database() AS database, host(inet_server_addr()) AS address,
  session_user AS login, current_user AS effective,
  r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication) AS safe_login,
  NOT EXISTS (SELECT 1 FROM pg_roles p WHERE (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole OR p.rolcreatedb OR p.rolreplication)
    AND pg_has_role(current_user,p.oid,'MEMBER')) AS no_privileged_membership,
  NOT has_schema_privilege(current_user,'public','CREATE') AND NOT has_database_privilege(current_user,current_database(),'CREATE') AS no_ddl,
  NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND pg_has_role(current_user,c.relowner,'MEMBER')) AS no_table_owner,
  ARRAY(SELECT p.rolname::text FROM pg_roles p WHERE p.rolname::text=ANY($1::text[]) AND pg_has_role(current_user,p.oid,'MEMBER') ORDER BY p.rolname) AS memberships,
  pg_has_role(current_user,$2::name,'USAGE') AS effective_group,
  NOT EXISTS (SELECT 1 FROM unnest($3::text[]) AS t(name)
    WHERE to_regclass('public.'||t.name) IS NULL OR has_table_privilege(current_user,'public.'||t.name,'DELETE,TRUNCATE')) AS no_destructive_privileges,
  has_table_privilege('public.forecast_snapshots','INSERT') AS forecast_insert,
  has_any_column_privilege('public.forecast_snapshots','UPDATE') AS forecast_update,
  has_table_privilege('public.bookings','INSERT') AS booking_insert,
  has_any_column_privilege('public.visitors','SELECT') AS visitor_read,
  has_column_privilege('public.notifications','delivery_claim_token','UPDATE') AS delivery_claim,
  has_any_column_privilege('public.notifications','SELECT') AS notification_read,
  has_column_privilege('public.bookings','visitor_count','SELECT') AS attendance_read,
  has_any_column_privilege('public.bookings','UPDATE') AS booking_write,
  has_any_column_privilege('public.platform_provider_operations','SELECT') AS provider_read,
  has_column_privilege('public.locations','clerk_organization_id','UPDATE') AS org_binding,
  has_column_privilege('public.locations','status','UPDATE') AS location_activation,
  has_column_privilege('public.locations','public_booking_enabled','UPDATE') AS public_activation,
  has_database_privilege(current_user,current_database(),'CONNECT') AND
  NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datallowconn AND d.datname<>current_database()
    AND has_database_privilege(current_user,d.oid,'CONNECT')) AS cloud_connect_isolated,
  NOT has_database_privilege(current_user,current_database(),'TEMPORARY') AND
  NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND (c.relrowsecurity OR c.relforcerowsecurity)) AS cloud_safe
  FROM pg_roles r WHERE r.rolname=current_user`;

export function verifyCatalog(row, role, config, { directLoopback = true } = {}) {
  const group='crowdcast_'+role+'_runtime';
  if (!row || row.database!==config.database || (directLoopback && row.address!==config.host) || row.login!==config.user || row.effective!==row.login ||
      !['safe_login','no_privileged_membership','no_ddl','no_table_owner','effective_group','no_destructive_privileges'].every(k=>row[k]===true) ||
      !Array.isArray(row.memberships) || row.memberships.length!==1 || row.memberships[0]!==group ||
      !['forecast_update','org_binding','location_activation','public_activation'].every(k=>row[k]===false)) return false;
  if (!directLoopback && (row.cloud_safe!==true || row.cloud_connect_isolated!==true)) return false;
  const expected={
    forecast_insert:role==='api',booking_insert:role==='api',visitor_read:role==='api',
    delivery_claim:role==='worker',notification_read:role==='api'||role==='worker',
    attendance_read:role==='api'||role==='ml',booking_write:role==='api',provider_read:role==='platform',
  };
  return Object.entries(expected).every(([key,value])=>row[key]===value);
}

const stateSql="SELECT pg_backend_pid() AS pid, NULLIF(current_setting('crowdcast.location_id',true),'') AS scope";

export async function verifyRuntimeRoles(configs, Pool, { selectedRoles = roles, directLoopback = true } = {}) {
  const results=[];
  for (const role of selectedRoles) {
    let pool,client,next,inTx=false;
    try {
      pool=new Pool(configs[role]);
      client=await pool.connect();
      await client.query('BEGIN READ ONLY'); inTx=true;
      const {rows:[catalog]}=await client.query(catalogSql,[groups,'crowdcast_'+role+'_runtime',tables]);
      const catalogOk=verifyCatalog(catalog,role,configs[role],{directLoopback});
      results.push({name:role+' effective login privileges',ok:catalogOk});
      const {rows:[before]}=await client.query(stateSql);
      await client.query("SELECT set_config('crowdcast.location_id',$1,true)",['9007199254740993']);
      const {rows:[during]}=await client.query(stateSql);
      await client.query('ROLLBACK'); inTx=false;
      client.release(); client=null;
      next=await pool.connect();
      const {rows:[after]}=await next.query(stateSql);
      results.push({name:role+' pooled scope cleanup',ok:before.scope===null && during.scope==='9007199254740993' &&
        after.scope===null && before.pid===during.pid && during.pid===after.pid});
    } catch {
      results.push({name:role+' read-only role rehearsal',ok:false});
    } finally {
      if(client) {
        if(inTx) await client.query('ROLLBACK').catch(()=>{});
        client.release(true);
      }
      if(next) next.release();
      if(pool) await pool.end().catch(()=>{});
    }
  }
  return results;
}

if (isMain(import.meta.url)) {
  try {
    const configs=runtimeConfig();
    for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
    const {Pool}=createRequire(new URL('../server/package.json',import.meta.url))('pg');
    const results=await verifyRuntimeRoles(configs,Pool);
    for (const {name,ok} of results) console.log((ok?'PASS':'FAIL')+' | '+name);
    console.log('Direct login and local pool evidence only. Actual service connections and forced RLS still require independent verification.');
    if(results.some(r=>!r.ok)) process.exitCode=1;
  } catch { console.error('Runtime rehearsal refused: check dedicated local staging configuration and reviewed login setup.'); process.exitCode=1; }
}
