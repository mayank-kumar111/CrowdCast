// Module 7E.12.1: standalone, default offline plan. Never loaded by the API.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { isMain } from './workflow-git.mjs';

const roles = ['api','worker','ml','platform'];
const groups = roles.map(r=>'crowdcast_'+r+'_runtime');
const logins = roles.map(r=>'crowdcast_cloud_staging_'+r+'_login');
const names = [...groups,...logins];
const prefix = 'CROWDCAST_CLOUD_STAGING_';
const approvedMigrations = [
  '001_initial_schema.sql','002_booking_management_version_and_link_requests.sql',
  '003_notification_worker_heartbeat.sql','004_platform_location_foundation.sql',
  '005_legacy_tenant_scope.sql','006_location_scoped_visitor_email.sql',
  '007_tenant_integrity.sql','008_platform_onboarding.sql','009_platform_provider_operations.sql',
  '010_notification_delivery_claims.sql','011_public_venue_directory.sql','012_forecast_snapshots.sql',
];
// Both currently audited endpoints are unsafe for initialization, including
// their pooler and compute-specific host variants.
const forbiddenEndpoints = ['ep-frosty-sound-axbsjoef','ep-solitary-mode-ax285iot'];
const confirmation = 'initialize-empty-synthetic-staging';
const migrator = 'crowdcast_staging_migrator';
const owners = ['crowdcast_staging_owner',migrator];
const reviewConfirmation = 'review-empty-synthetic-staging';

export function cloudConfig(env=process.env,mode='apply') {
  if (!['apply','check'].includes(mode)) throw new Error('Invalid mode.');
  const host=env[prefix+'REVIEWED_DIRECT_HOST'];
  const database=env[prefix+'DATABASE_NAME'];
  const user=env[prefix+'OWNER_NAME'];
  if (env[prefix+'APPROVAL']!==(mode==='check'?reviewConfirmation:confirmation) ||
      env[prefix+'FRESH_NONPRODUCTION_CONFIRMED']!=='yes' ||
      !/^ep-[a-z0-9-]+\.(?:[a-z0-9-]+\.){1,2}aws\.neon\.tech$/.test(host||'') ||
      host.split('.')[0].includes('-pooler') ||
      forbiddenEndpoints.some(e=>host.split('.')[0]===e || host.split('.')[0].startsWith(e+'-')) ||
      !/^crowdcast_staging_cloud_[a-z0-9_]{1,32}$/.test(database||'') ||
      !owners.includes(user))
    throw new Error('Reviewed fresh direct staging endpoint, dedicated database/owner and explicit approval required.');
  let url;
  try { url=new URL(env[prefix+'OWNER_DATABASE_URL']); } catch { throw new Error('Invalid owner connection.'); }
  // Explicit TLS configuration; do not pass arbitrary URL parameters to pg.
  if (!['postgres:','postgresql:'].includes(url.protocol) ||
      url.hostname!==host || (url.port && url.port!=='5432') ||
      url.pathname!=='/'+database || url.username!==user || !url.password ||
      url.hash || url.search!=='?sslmode=verify-full')
    throw new Error('Owner connection must match the reviewed direct endpoint, database, owner and verified TLS.');
  // Explicit fields avoid pg connection-string option overrides.
  let password;
  try { password=decodeURIComponent(url.password); } catch { throw new Error('Invalid owner connection.'); }
  if (!password || /[\x00-\x1f\x7f]/.test(password)) throw new Error('Invalid owner connection.');
  return {host,port:5432,database,user,password,ssl:{rejectUnauthorized:true},
    connectionTimeoutMillis:10000,statement_timeout:30000,application_name:'crowdcast-cloud-staging-init'};
}

export async function loadPlan() {
  const folder=new URL('../database/migrations/',import.meta.url);
  const files=(await readdir(folder)).filter(f=>/^\d+_.+\.sql$/i.test(f)).sort();
  if (JSON.stringify(files)!==JSON.stringify(approvedMigrations))
    throw new Error('Migration inventory changed; review the initializer before updating.');
  const migrations=await Promise.all(files.map(async filename=>{
    const sql=await readFile(new URL(filename,folder),'utf8');
    const [,version,name]=/^(\d+)_(.+)\.sql$/.exec(filename);
    return {filename,version:Number(version),name,sql,
      checksum:createHash('sha256').update(sql,'utf8').digest('hex')};
  }));
  const grants=await readFile(new URL('../database/roles/runtime_grants.sql',import.meta.url),'utf8');
  return {migrations,grants};
}

// Reject nonempty/cloned schemas, existing runtime groups, unexpected sibling
// application databases, or mismatched/privileged owner before any DDL.
export const preflightSql=`SELECT current_database() AS database, current_user AS owner, session_user AS login,
  d.datdba = r.oid AND r.rolcanlogin AND r.rolcreaterole
    AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolreplication OR r.rolcreatedb)
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid) AS owner_ok,
  NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema') AND
  NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema') AND
  NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
    WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema') AND
  NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg_%'
    AND n.nspname NOT IN ('public','information_schema')) AS empty_schema,
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname::text=ANY($1::text[])) AS roles_absent,
  (NOT EXISTS (SELECT 1 FROM pg_default_acl) OR (
    current_user='crowdcast_staging_migrator' AND
    (SELECT count(*) FROM pg_default_acl)=2 AND
    (SELECT count(DISTINCT defaclobjtype) FROM pg_default_acl)=2 AND
    NOT EXISTS (
      SELECT 1 FROM pg_default_acl a
      LEFT JOIN pg_namespace n ON n.oid=a.defaclnamespace
      WHERE NOT COALESCE(
        pg_get_userbyid(a.defaclrole)='cloud_admin' AND n.nspname='public' AND
        a.defaclobjtype IN ('r','S') AND
        NOT EXISTS (SELECT 1 FROM aclexplode(a.defaclacl) x
          WHERE pg_get_userbyid(x.grantor)<>'cloud_admin'
            OR pg_get_userbyid(x.grantee)<>'neon_superuser' OR NOT x.is_grantable) AND
        ARRAY(SELECT x.privilege_type FROM aclexplode(a.defaclacl) x ORDER BY x.privilege_type)
          = CASE a.defaclobjtype WHEN 'r' THEN
            ARRAY['DELETE','INSERT','MAINTAIN','SELECT','TRUNCATE','UPDATE']::text[]
          WHEN 'S' THEN ARRAY['SELECT','UPDATE','USAGE']::text[] END,
        false)
    )
  )) AS default_acl_clean,
  NOT EXISTS (SELECT 1 FROM pg_database WHERE NOT datistemplate
    AND datname NOT IN ('postgres',current_database())) AS isolated_database,
  NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()) AS no_other_sessions
  FROM pg_database d JOIN pg_roles r ON r.rolname=current_user
  WHERE d.datname=current_database()`;

// Provider ACL exception is limited to exact cloud_admin defaults, never
// defaults defined for the migration owner, PUBLIC or a runtime role.
export function preflightMatches(row,config) {
  return owners.includes(config.user) && row?.database===config.database && row.owner===config.user && row.login===config.user &&
    ['owner_ok','empty_schema','roles_absent','default_acl_clean','isolated_database','no_other_sessions'].every(k=>row[k]===true);
}

export async function checkCloudStaging(client,config) {
  await client.query('BEGIN READ ONLY');
  try {
    const {rows:[row]}=await client.query(preflightSql,[names]);
    return {ready:preflightMatches(row,config),
      checks:Object.fromEntries(['owner_ok','empty_schema','roles_absent','default_acl_clean','isolated_database','no_other_sessions']
        .map(k=>[k,row?.[k]===true])),
      identity:row?.database===config.database && row?.owner===config.user && row?.login===config.user};
  } finally {
    await client.query('ROLLBACK');
  }
}

const seedSql=`WITH s AS (
  INSERT INTO public.slots(date,start_time,end_time,capacity,booked_count)
  VALUES(CURRENT_DATE,'10:00','11:00',50,1) RETURNING id
), v AS (
  INSERT INTO public.visitors(full_name,email,mobile,city)
  VALUES('Synthetic Staging Visitor','fixture@example.invalid','0000000000','Test City') RETURNING id
), b AS (
  INSERT INTO public.bookings(booking_ref,booking_type,visitor_id,slot_id,visitor_count,confirmation_code)
  SELECT 'STAGING001','individual',v.id,s.id,1,'STAGE001' FROM v CROSS JOIN s RETURNING id
)
INSERT INTO public.visit_events(booking_id,event_type,visitor_count)
SELECT id,'entry',1 FROM b`;

const postflightSql=`SELECT
  (SELECT count(*) FROM public.schema_migrations)::int AS migrations,
  (SELECT count(*) FROM public.locations WHERE status='legacy' AND slug='science-express'
    AND clerk_organization_id IS NULL AND public_booking_enabled)::int = 1 AS legacy_only,
  (SELECT count(*) FROM public.locations)::int = 1 AS single_location,
  (SELECT count(*) FROM public.platform_admins)::int = 0 AS no_admin,
  (SELECT count(*) FROM public.notifications)::int = 0 AS no_delivery,
  (SELECT count(*) FROM public.slots)::int = 1 AND
  (SELECT count(*) FROM public.visitors WHERE email='fixture@example.invalid')::int = 1 AND
  (SELECT count(*) FROM public.bookings WHERE booking_ref='STAGING001')::int = 1 AND
  (SELECT count(*) FROM public.visit_events WHERE event_type='entry')::int = 1 AS fixture,
  NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND (c.relrowsecurity OR c.relforcerowsecurity)) AS rls_off,
  (SELECT count(*) FROM pg_roles WHERE rolname::text=ANY($1::text[])
    AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))::int = 8 AS disabled_roles`;

// Effective catalog grants of the still-disabled identities, rather than
// trusting CREATE ROLE/GRANT success or using a privileged SET ROLE session.
const grantsCheckSql=`SELECT r.rolname::text AS login,
  NOT EXISTS (SELECT 1 FROM pg_roles p WHERE (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole OR p.rolcreatedb OR p.rolreplication)
    AND pg_has_role(r.oid,p.oid,'MEMBER')) AS no_privileged_membership,
  NOT has_schema_privilege(r.oid,'public','CREATE') AND
    NOT has_database_privilege(r.oid,current_database(),'CREATE,TEMPORARY') AS no_ddl,
  NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND
      (pg_has_role(r.oid,c.relowner,'MEMBER') OR has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE'))) AS no_owner_or_destructive,
  ARRAY(SELECT p.rolname::text FROM pg_roles p WHERE p.rolname::text=ANY($2::text[])
    AND pg_has_role(r.oid,p.oid,'MEMBER') ORDER BY p.rolname) AS memberships,
  NOT has_column_privilege(r.oid,'public.locations','clerk_organization_id','UPDATE') AND
  NOT has_column_privilege(r.oid,'public.locations','status','UPDATE') AND
  NOT has_column_privilege(r.oid,'public.locations','public_booking_enabled','UPDATE') AND
  NOT has_any_column_privilege(r.oid,'public.forecast_snapshots','UPDATE') AS no_activation,
  has_table_privilege(r.oid,'public.bookings','INSERT') AS booking_insert,
  has_any_column_privilege(r.oid,'public.visitors','SELECT') AS visitor_read,
  has_column_privilege(r.oid,'public.notifications','delivery_claim_token','UPDATE') AS delivery_claim,
  has_any_column_privilege(r.oid,'public.notifications','SELECT') AS notification_read,
  has_column_privilege(r.oid,'public.bookings','visitor_count','SELECT') AS attendance_read,
  has_any_column_privilege(r.oid,'public.platform_provider_operations','SELECT') AS provider_read
  FROM pg_roles r WHERE r.rolname::text=ANY($1::text[])`;

export function grantsMatch(rows) {
  return rows.length===4 && roles.every((role,i)=>{
    const row=rows.find(r=>r.login===logins[i]);
    if (!row || !['no_privileged_membership','no_ddl','no_owner_or_destructive','no_activation'].every(k=>row[k]===true) ||
      !Array.isArray(row.memberships) || row.memberships.length!==1 || row.memberships[0]!==groups[i]) return false;
    return Object.entries({booking_insert:role==='api',visitor_read:role==='api',delivery_claim:role==='worker',
      notification_read:role==='api'||role==='worker',attendance_read:role==='api'||role==='ml',provider_read:role==='platform'})
      .every(([key,value])=>row[key]===value);
  });
}

// Only this explicitly invoked function writes. One transaction makes ledger,
// seed and grants atomic; no destructive reset or retries after ambiguous commit.
export async function initializeCloudStaging(client,config,plan) {
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL search_path = public, pg_catalog");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('crowdcast:schema-migrations'))");
    const {rows:[before]}=await client.query(preflightSql,[names]);
    if (!preflightMatches(before,config)) throw new Error('Empty isolated database preflight failed.');
    // Fixed identifier after config validation, never derived from credentials.
    if (!/^crowdcast_staging_cloud_[a-z0-9_]{1,32}$/.test(config.database)) throw new Error('Invalid database name.');
    await client.query('REVOKE CONNECT, TEMPORARY ON DATABASE '+config.database+' FROM PUBLIC');
    await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await client.query(`CREATE TABLE public.schema_migrations (
      version INTEGER PRIMARY KEY, name VARCHAR(255) NOT NULL,
      checksum CHAR(64) NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    for (const m of plan.migrations) {
      await client.query(m.sql);
      await client.query('INSERT INTO public.schema_migrations(version,name,checksum) VALUES($1,$2,$3)',
        [m.version,m.name,m.checksum]);
    }
    await client.query(seedSql);
    await client.query(plan.grants);
    for (let i=0;i<logins.length;i++) {
      // Deliberately NOLOGIN: separate credential authorization must enable
      // these roles. No passwords are generated, embedded or printed here.
      await client.query('CREATE ROLE '+logins[i]+' NOLOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION');
      await client.query('GRANT '+groups[i]+' TO '+logins[i]);
      await client.query('GRANT CONNECT ON DATABASE '+config.database+' TO '+logins[i]);
    }
    const {rows:[after]}=await client.query(postflightSql,[names]);
    if (after?.migrations!==plan.migrations.length ||
      !['legacy_only','single_location','no_admin','no_delivery','fixture','rls_off','disabled_roles'].every(k=>after[k]===true))
      throw new Error('Synthetic initialization postflight failed.');
    const {rows:effectiveGrants}=await client.query(grantsCheckSql,[logins,groups]);
    if (!grantsMatch(effectiveGrants)) throw new Error('Runtime role grant postflight failed.');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }
}

if (isMain(import.meta.url)) {
  let client;
  try {
    const args=process.argv.slice(2);
    if (args.length>1 || (args.length && !['--plan','--apply','--check'].includes(args[0]))) throw new Error('Unknown mode.');
    const plan=await loadPlan();
    if (!args.length || args[0]==='--plan') {
      console.log('OFFLINE PLAN | '+plan.migrations.length+' migrations, synthetic fixture, 4 grant groups, 4 disabled login roles.');
      console.log('No connection, credentials, tenant binding, provider delivery or deployment.');
    } else {
      const config=cloudConfig(process.env,args[0]==='--check'?'check':'apply');
      // No dotenv or inherited libpq settings; explicit TLS and connection data.
      for (const k of Object.keys(process.env)) if (/^PG/i.test(k)) delete process.env[k];
      const {Client}=createRequire(new URL('../server/package.json',import.meta.url))('pg');
      client=new Client(config);
      await client.connect();
      if (args[0]==='--check') {
        const result=await checkCloudStaging(client,config);
        for (const [key,ok] of Object.entries({identity:result.identity,...result.checks}))
          console.log((ok?'PASS':'BLOCKED')+' | '+key);
        console.log('Read-only preflight; no initialization or authorization.');
        if (!result.ready) process.exitCode=1;
      } else {
        await initializeCloudStaging(client,config,plan);
        console.log('Initialized synthetic staging. Runtime roles remain NOLOGIN; no tenant binding, RLS or delivery change.');
      }
    }
  } catch {
    console.error('Cloud staging preparation refused or failed. Check approved target, empty schema, role inventory and transaction outcome; do not retry blindly.');
    process.exitCode=1;
  } finally {
    if(client) await client.end().catch(()=>{});
  }
}
