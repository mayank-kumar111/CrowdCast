// Local-only launcher; the existing production entrypoint is untouched by default.
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtimeConfig, verifyRuntimeRoles } from './verify-runtime-roles.mjs';
import { isMain } from './workflow-git.mjs';

export function stagingApiConfig(env = process.env) {
  if (env.CROWDCAST_STAGING_API_RUN !== '1' || env.NODE_ENV === 'production' ||
      !/^sk_test_[A-Za-z0-9_-]+$/.test(env.CLERK_SECRET_KEY || '') ||
      !/^pk_test_[A-Za-z0-9_-]+$/.test(env.CLERK_PUBLISHABLE_KEY || ''))
    throw new Error('Explicit staging confirmation and test Clerk keys required.');
  const configs = runtimeConfig(env);
  if (Object.values(configs).some(c => c.host !== '127.0.0.1'))
    throw new Error('Numeric IPv4 loopback required.');
  return configs;
}

export async function runStagingApi() {
  const configs = stagingApiConfig();
  const require = createRequire(new URL('../server/package.json', import.meta.url));
  const { Pool } = require('pg');
  // Strip inherited libpq settings and verify the *actual* role logins first.
  for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
  const results = await verifyRuntimeRoles(configs, Pool);
  if (results.length !== 8 || results.some(r => !r.ok)) throw new Error('Runtime role preflight failed.');

  Object.assign(process.env, {
    DATABASE_URL: process.env.CROWDCAST_STAGING_API_DATABASE_URL,
    CROWDCAST_STAGING_SPLIT_POOLS: '1',
    NODE_ENV: 'development', PORT: '5050', CLIENT_URL: 'http://localhost:5173',
    TENANT_CONTEXT_ENFORCED: 'true', PLATFORM_PROVIDER_ENVIRONMENT: 'staging',
    PLATFORM_PROVIDER_WRITES_ENABLED: 'false', PLATFORM_ORGANIZATION_VERIFICATION_ENABLED: 'true',
    NOTIFICATION_WORKER_ENABLED: 'false', FORECAST_SCHEDULER_ENABLED: 'false',
    ARCJET_ENABLED: 'false', ML_API_URL: 'http://127.0.0.1:65535',
    BOOKING_MANAGEMENT_SECRET: randomBytes(48).toString('base64url'),
  });
  for (const key of ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'ML_API_KEY', 'ARCJET_KEY', 'PLATFORM_INVITATION_DEDUP_KEY']) delete process.env[key];
  // dotenv uses cwd; never load the application's existing .env files.
  const cwd = process.cwd();
  const isolated = await mkdtemp(join(tmpdir(), 'crowdcast-staging-'));
  let app;
  try {
    process.chdir(isolated);
    app = require('./server.js');
  } finally {
    process.chdir(cwd);
    await rm(isolated, { recursive: true, force: true });
  }
  const { pool } = require('./src/db/pool');
  const { closePlatformPool } = require('./src/db/platformPool');
  const server = app.listen(5050, '127.0.0.1', () => console.log('Staging API: split pools verified; workers disabled.'));
  let closing = false;
  const stop = async (failed = false) => {
    if (closing) return;
    closing = true;
    try {
      if (server.listening) await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    } finally {
      await Promise.all([pool.end(), closePlatformPool()]);
      if (failed) process.exitCode = 1;
    }
  };
  server.on('error', () => { console.error('Staging API could not listen.'); void stop(true).catch(() => { process.exitCode = 1; }); });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stop().catch(() => { process.exitCode = 1; }); });
}

if (isMain(import.meta.url)) {
  try { await runStagingApi(); }
  catch { console.error('Staging API refused: check local role preflight, test keys and confirmation.'); process.exitCode = 1; }
}
