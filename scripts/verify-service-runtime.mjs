// One-shot local rehearsal; never starts a worker timer or invokes a provider.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runtimeConfig, verifyRuntimeRoles } from './verify-runtime-roles.mjs';
import { isMain } from './workflow-git.mjs';

export function serviceConfig(env = process.env) {
  if (env.CROWDCAST_STAGING_SERVICE_VERIFY !== '1' || env.NODE_ENV === 'production')
    throw new Error('Explicit local service rehearsal confirmation required.');
  const configs = runtimeConfig(env);
  if (Object.values(configs).some(c => c.host !== '127.0.0.1'))
    throw new Error('Numeric IPv4 loopback required.');
  return configs;
}

// Preserve the service's transaction boundaries as savepoints inside one
// outer transaction. Never expose COMMIT on the physical connection.
export function rollbackAdapter(client) {
  let active = false;
  return {
    query: (sql, params) => client.query(sql, params),
    connect: async () => {
      if (active) throw new Error('Concurrent worker transaction refused.');
      active = true;
      return {
        query: async (sql, params) => {
          if (sql === 'BEGIN') return client.query('SAVEPOINT worker_step');
          if (sql === 'COMMIT') return client.query('RELEASE SAVEPOINT worker_step');
          if (sql === 'ROLLBACK') {
            await client.query('ROLLBACK TO SAVEPOINT worker_step');
            return client.query('RELEASE SAVEPOINT worker_step');
          }
          return client.query(sql, params);
        },
        release: () => { active = false; },
      };
    },
  };
}

export async function rehearseWorker(pool, services, config) {
  const client = await pool.connect();
  let inTx = false;
  try {
    await client.query('BEGIN'); inTx = true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    const {rows:[identity]} = await client.query(
      "SELECT current_database() AS db, current_user AS login, host(inet_server_addr()) AS host");
    if (identity?.db !== config.database || identity.login !== config.user || identity.host !== config.host)
      throw new Error('Worker connection mismatch.');
    const {rows:[safety]} = await client.query(`SELECT
      NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
        WHERE n.nspname='public' AND c.relrowsecurity) AS rls_off,
      (SELECT count(*) FROM locations WHERE slug='science-express' AND status='legacy')=1 AS legacy_present,
      NOT EXISTS (SELECT 1 FROM locations WHERE status NOT IN ('legacy','draft')) AS local_only,
      NOT EXISTS (SELECT 1 FROM notifications WHERE recipient_email IS NULL
        OR recipient_email NOT LIKE '%@example.invalid'
        OR (status='queued' AND notification_key <> 'module7e8-runtime-fixture')) AS synthetic_only`);
    if (!safety || !Object.values(safety).every(v => v === true))
      throw new Error('Expected a disabled-RLS synthetic staging database.');
    const adapter = rollbackAdapter(client);
    const {rows:[fixture]} = await client.query(`SELECT n.id::text AS id, n.location_id::text AS location_id
      FROM notifications n JOIN locations l ON l.id=n.location_id
      WHERE n.notification_key='module7e8-runtime-fixture' AND n.status='queued'
        AND n.attempts=0 AND n.provider_message_id IS NULL AND n.delivery_claim_token IS NULL AND NOT n.delivery_review_required
        AND n.recipient_email='worker-fixture@example.invalid' AND l.slug='science-express' AND l.status='legacy'`);
    if (!fixture) throw new Error('Synthetic queued worker fixture required.');
    let sends = 0;
    const sendFn = async n => {
      if (n.notification_key !== 'module7e8-runtime-fixture' || n.recipient_email !== 'worker-fixture@example.invalid')
        throw new Error('Unexpected synthetic notification.');
      sends++;
      return {providerMessageId:'module7e8-fake-provider'};
    };
    const {rows:[foreign]} = await client.query("SELECT id::text AS id FROM locations WHERE status='draft' ORDER BY id LIMIT 1");
    if (!foreign) throw new Error('Draft fixture required.');
    const wrong = await services.processNotification(fixture.id, {db:adapter, sendFn, locationId:foreign.id});
    if (wrong.status !== 'skipped' || sends !== 0) throw new Error('Foreign scope not denied.');
    // Exercise actual batch selection, claim and finalization with the worker login.
    const batch = await services.runOnce({db:adapter, sendFn, logger:{log:()=>{}}});
    if (batch.length !== 1 || batch[0].status !== 'sent' || sends !== 1) throw new Error('Worker lifecycle failed.');
    const result = batch[0];
    const {rows:[finalized]} = await client.query(
      'SELECT status, attempts, delivery_claim_token, provider_message_id FROM notifications WHERE id=$1',[fixture.id]);
    if (finalized?.status !== 'sent' || finalized.attempts !== 1 || finalized.delivery_claim_token !== null ||
        finalized.provider_message_id !== 'module7e8-fake-provider') throw new Error('Worker persisted state mismatch.');
    const again = await services.processNotification(fixture.id, {db:adapter, sendFn, locationId:fixture.location_id});
    if (again.status !== 'skipped' || sends !== 1) throw new Error('Worker idempotency failed.');
    const metrics = services.metrics;
    metrics.markWorkerStarted(15000);
    metrics.recordRunCompleted([result], 1);
    await services.persist(metrics.getNotificationWorkerMetrics(), adapter);
    await client.query('ROLLBACK'); inTx = false;
    const {rows:[restored]} = await client.query(`SELECT status, attempts, delivery_claim_token, provider_message_id
      FROM notifications WHERE id=$1`,[fixture.id]);
    if (restored?.status !== 'queued' || restored.attempts !== 0 ||
        restored.delivery_claim_token !== null || restored.provider_message_id !== null)
      throw new Error('Worker rollback verification failed.');
    return ['worker actual login', 'worker simulated claim/finalization', 'worker duplicate and foreign scope denied',
      'worker heartbeat SQL', 'worker rollback restored fixture'];
  } finally {
    if (inTx) await client.query('ROLLBACK').catch(()=>{});
    client.release(true);
  }
}

async function main() {
  const configs = serviceConfig();
  for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
  const require = createRequire(new URL('../server/package.json', import.meta.url));
  const {Pool} = require('pg');
  const results = await verifyRuntimeRoles(configs, Pool);
  if (results.length !== 8 || results.some(r=>!r.ok)) throw new Error('Role preflight failed.');
  console.log('PASS | four-login preflight');
  Object.assign(process.env,{DATABASE_URL:process.env.CROWDCAST_STAGING_WORKER_DATABASE_URL,NODE_ENV:'development',
    NOTIFICATION_WORKER_ENABLED:'false',FORECAST_SCHEDULER_ENABLED:'false'});
  for (const key of ['RESEND_API_KEY','RESEND_FROM_EMAIL','BOOKING_MANAGEMENT_SECRET']) delete process.env[key];
  const {pool} = require('./src/db/pool');
  try {
    const names = await rehearseWorker(pool,{
      processNotification:require('./src/services/notificationDeliveryService').processNotification,
      runOnce:require('./src/workers/notificationWorker').runNotificationWorkerOnce,
      metrics:require('./src/services/notificationWorkerMetrics'),
      persist:require('./src/services/notificationWorkerHeartbeat').persistNotificationWorkerMetrics,
    },configs.worker);
    for (const name of names) console.log('PASS | '+name);
  } finally { await pool.end(); }
  const python = process.env.CROWDCAST_TEST_PYTHON || 'python';
  // Allow only inherited interpreter/platform essentials, never provider keys.
  const childEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|LANG|LC_ALL|VIRTUAL_ENV)$/i.test(k)));
  Object.assign(childEnv,{DATABASE_URL:process.env.CROWDCAST_STAGING_ML_DATABASE_URL,
    CROWDCAST_STAGING_SERVICE_VERIFY:'1',PGOPTIONS:'-c default_transaction_read_only=on -c statement_timeout=5000'});
  const ml = spawnSync(python,['-m','ml.scripts.verify_runtime'],{cwd:fileURLToPath(new URL('..',import.meta.url)),
    env:childEnv,encoding:'utf8',timeout:60000});
  if (ml.status !== 0 || !ml.stdout?.includes('PASS | ML scoped dataset and draft denial'))
    throw new Error('ML service rehearsal failed.');
  console.log('PASS | ML scoped dataset and draft denial');
  console.log('Local synthetic service-path evidence only; no emails, model publication, RLS switch or activation.');
}
if (isMain(import.meta.url)) {
  try { await main(); }
  catch { console.error('Service rehearsal refused or failed; check role URLs, synthetic fixture, and local Python dependencies.'); process.exitCode=1; }
}
