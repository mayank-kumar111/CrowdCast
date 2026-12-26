'use strict';

const { Pool } = require('pg');
const defaultDb = require('./pool');
const { hostedPoolConfig } = require('./cloudStagingConfig');

// Rehearsal-only: no implicit fallback when split pools are requested.
function stagingPoolConfig(env = process.env) {
  if (env.CROWDCAST_STAGING_SPLIT_POOLS !== '1') return null;
  if (env.NODE_ENV !== 'development' || env.PLATFORM_PROVIDER_ENVIRONMENT !== 'staging' ||
      env.PLATFORM_PROVIDER_WRITES_ENABLED !== 'false' || env.TENANT_CONTEXT_ENFORCED !== 'true' ||
      env.NOTIFICATION_WORKER_ENABLED !== 'false' || env.FORECAST_SCHEDULER_ENABLED !== 'false' ||
      !/^sk_test_[A-Za-z0-9_-]+$/.test(env.CLERK_SECRET_KEY || '')) {
    throw new Error('Split pools require the guarded local staging configuration.');
  }
  function parse(value) {
    let url;
    try { url = new URL(value); } catch { throw new Error('Invalid staging database configuration.'); }
    if (!['postgresql:', 'postgres:'].includes(url.protocol) ||
        url.hostname !== '127.0.0.1' || !url.port || !url.username || !url.password ||
        !/^\/crowdcast_staging_[a-z0-9_]{1,40}$/.test(url.pathname) || url.search || url.hash) {
      throw new Error('Split pools require explicit loopback staging database URLs.');
    }
    return url;
  }
  const api = parse(env.DATABASE_URL);
  const platform = parse(env.CROWDCAST_STAGING_PLATFORM_DATABASE_URL);
  if (api.host !== platform.host || api.pathname !== platform.pathname ||
      decodeURIComponent(api.username) === decodeURIComponent(platform.username)) {
    throw new Error('Split pools require distinct logins on one staging database.');
  }
  return { connectionString: platform.toString(), ssl: false, max: 5,
    idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 };
}

const config = hostedPoolConfig('platform') || stagingPoolConfig();
const pool = config ? new Pool(config) : null;
if (pool) pool.on('error', () => console.error('[DB] Staging platform pool error.'));
const db = pool ? {
  pool,
  query: (sql, params) => pool.query(sql, params),
  getClient: () => pool.connect(),
} : defaultDb;

async function closePlatformPool() {
  if (pool) await pool.end();
}

module.exports = { db, closePlatformPool, stagingPoolConfig };
