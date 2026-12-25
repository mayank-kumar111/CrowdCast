// Transactional rehearsal only, never a migration. No lasting RLS or data change.
import { createRequire } from 'node:module';
import { isMain } from './workflow-git.mjs';

const tables = ['slots','visitors','school_groups','bookings','visit_events','notifications','forecast_snapshots'];
const readRoles = ['api','worker','ml'];

export function rlsConfig(env = process.env) {
  if (env.CROWDCAST_STAGING_RLS_REHEARSAL !== '1') throw new Error('Explicit rehearsal confirmation required.');
  let url;
  try { url = new URL(env.CROWDCAST_STAGING_RLS_OWNER_DATABASE_URL); }
  catch { throw new Error('Invalid owner database URL.'); }
  if (!['postgresql:','postgres:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
      !url.port || !url.username || !url.password || url.pathname !== '/crowdcast_staging_roles' ||
      url.search || url.hash) throw new Error('Only the dedicated local roles database is allowed.');
  return { host:url.hostname,port:Number(url.port),database:url.pathname.slice(1),
    user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),
    ssl:false,max:1,connectionTimeoutMillis:5000,statement_timeout:5000 };
}

const catalogSql = `SELECT c.relname AS name,c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced,
  pg_has_role(current_user,c.relowner,'MEMBER') AS owned,
  EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='tenant_location_scope') AS policy,
  EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid=c.oid AND k.conname=c.relname||'_legacy_location_only') AS gate
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND c.relkind='r'`;

export function catalogSafe(rows) {
  return rows.length === tables.length && new Set(rows.map(r => r.name)).size === tables.length &&
    rows.every(r => tables.includes(r.name) && r.owned && r.policy && r.gate && !r.enabled && !r.forced);
}

async function expectDenied(client, sql) {
  await client.query('SAVEPOINT expected_denial');
  let denied = false;
  try { await client.query(sql); }
  catch (err) { if (err.code !== '42501') throw err; denied = true; }
  finally {
    await client.query('ROLLBACK TO SAVEPOINT expected_denial');
    await client.query('RELEASE SAVEPOINT expected_denial');
  }
  return denied;
}

export async function rehearseRls(client, config) {
  if (config.database !== 'crowdcast_staging_roles' || config.host !== '127.0.0.1')
    throw new Error('Only the dedicated local roles database is allowed.');
  const results = [];
  const check = (name, ok) => { results.push({ name, ok: Boolean(ok) }); };
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout='2s'");
    await client.query("SET LOCAL statement_timeout='5s'");
    await client.query('SET LOCAL search_path=pg_catalog,public');
    const { rows:[actual] } = await client.query('SELECT current_database() AS db, host(inet_server_addr()) AS host, session_user AS login');
    if (actual?.db !== config.database || actual.host !== config.host || actual.login !== config.user)
      throw new Error('Connection identity mismatch.');
    // Serialize against concurrent fixture writes and refuse preexisting data.
    await client.query('LOCK TABLE public.locations, '+tables.map(t=>'public.'+t).join(', ')+' IN ACCESS EXCLUSIVE MODE');
    const { rows } = await client.query(catalogSql, [tables]);
    if (!catalogSafe(rows)) throw new Error('Expected owned tables, intact disabled RLS policies and legacy gates.');
    const { rows: locations } = await client.query('SELECT id::text AS id,slug,status,clerk_organization_id,organization_candidate_id FROM public.locations');
    if (locations.length !== 1 || locations[0].slug !== 'science-express' || locations[0].status !== 'legacy' ||
        locations[0].clerk_organization_id !== null || locations[0].organization_candidate_id !== null)
      throw new Error('Expected an empty, unbound role rehearsal registry.');
    for (const table of tables) {
      const { rows:[r] } = await client.query('SELECT EXISTS (SELECT 1 FROM public.'+table+') AS occupied');
      if (r.occupied) throw new Error('Expected empty operational tables.');
    }
    const groups = [...readRoles,'platform'].map(role=>'crowdcast_'+role+'_runtime');
    const { rows: grants } = await client.query(`SELECT r.rolname,
      NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_roles p WHERE (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole OR p.rolcreatedb OR p.rolreplication)
        AND pg_has_role(r.oid,p.oid,'MEMBER'))
      AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p') AND pg_has_role(r.oid,c.relowner,'MEMBER')) AS safe
      FROM pg_roles r WHERE r.rolname=ANY($1::text[])`,[groups]);
    if (grants.length!==groups.length || grants.some(r=>!r.safe)) throw new Error('Unsafe role group.');
    const scope = locations[0].id;
    const wrong = scope === '9007199254740993' ? '9007199254740995' : '9007199254740993';
    // Explicit fixture ID avoids a nontransactional sequence increment.
    await client.query("INSERT INTO public.slots(id,location_id,date,start_time,end_time,capacity) VALUES (1999999999,$1,DATE '2099-12-01','10:00','11:00',10)", [scope]);
    for (const t of tables) {
      await client.query('ALTER TABLE public.'+t+' ENABLE ROW LEVEL SECURITY');
      await client.query('ALTER TABLE public.'+t+' FORCE ROW LEVEL SECURITY');
    }
    for (const role of readRoles) {
      await client.query('SET LOCAL ROLE crowdcast_'+role+'_runtime');
      const { rows:[identity] } = await client.query('SELECT current_user AS role');
      if (identity.role !== 'crowdcast_'+role+'_runtime') throw new Error('Effective role mismatch.');
      for (const [label,value,expected] of [['unscoped','',0],['legacy',scope,1],['foreign',wrong,0]]) {
        await client.query("SELECT set_config('crowdcast.location_id',$1,true)",[value]);
        // All three exact grant groups have slots.id SELECT permission.
        const { rows:visible } = await client.query('SELECT id FROM public.slots');
        check(role+' '+label+' visibility',visible.length===expected &&
          (expected===0 || visible[0].id===1999999999));
      }
      if (role==='api') {
        await client.query("SELECT set_config('crowdcast.location_id','',true)");
        check('api unscoped insert denied',await expectDenied(client,
          "INSERT INTO public.slots(id,date,start_time,end_time,capacity) VALUES (1999999998,DATE '2099-12-01','11:00','12:00',10)"));
      }
      await client.query('RESET ROLE');
    }
    await client.query('SET LOCAL ROLE crowdcast_platform_runtime');
    check('platform operational read denied',await expectDenied(client,'SELECT id FROM public.slots'));
    await client.query('RESET ROLE');
  } finally {
    // All changes, including effective roles, locks and RLS flags, disappear.
    await client.query('ROLLBACK');
  }
  const { rows: after } = await client.query(catalogSql,[tables]);
  const { rows:[slot] } = await client.query('SELECT EXISTS (SELECT 1 FROM public.slots) AS occupied');
  check('rollback restored disabled RLS and empty slots',catalogSafe(after)&&!slot.occupied);
  return results;
}

if (isMain(import.meta.url)) {
  let pool,client;
  try {
    const config=rlsConfig();
    for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
    const {Pool}=createRequire(new URL('../server/package.json',import.meta.url))('pg');
    pool=new Pool(config); client=await pool.connect();
    const results=await rehearseRls(client,config);
    for (const {name,ok} of results) console.log((ok?'PASS':'FAIL')+' | '+name);
    if (results.length!==12 || results.some(r=>!r.ok)) process.exitCode=1;
  } catch { console.error('RLS rehearsal refused or failed; verify the empty local roles database and exact grant groups.'); process.exitCode=1; }
  finally { if(client) client.release(true); if(pool) await pool.end(); }
}
