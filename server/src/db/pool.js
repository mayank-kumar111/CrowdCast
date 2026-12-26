'use strict';

const { Pool, types } = require('pg');
const { hostedPoolConfig, enabled: cloudEnabled } = require('./cloudStagingConfig');

// Override pg's default DATE parsing (OID 1082) so it returns the raw 'YYYY-MM-DD'
// string instead of converting to a local JavaScript Date object (which causes timezone shifts).
types.setTypeParser(1082, (val) => val);

const rawConnectionString = process.env.DATABASE_URL;
const isNeon = rawConnectionString?.includes('neon.tech');
const useSsl = process.env.NODE_ENV === 'production' || isNeon;

// node-postgres warns when sslmode is present in a connection string alongside an
// explicit `ssl` config. Remove only that parameter so the SSL object below remains
// authoritative and certificate verification is enabled for Neon/production.
function withoutSslMode(connectionString) {
  if (!connectionString) return connectionString;

  try {
    const url = new URL(connectionString);
    url.searchParams.delete('sslmode');
    return url.toString();
  } catch {
    return connectionString
      .replace(/([?&])sslmode=[^&]*/i, '$1')
      .replace(/[?&]$/, '');
  }
}

const connectionString = withoutSslMode(rawConnectionString);

const pool = new Pool(hostedPoolConfig('api') || {
  connectionString,
  // Neon certificates are publicly trusted, so normal TLS verification is
  // appropriate. This also makes hostname/certificate verification explicit.
  ssl: useSsl ? { rejectUnauthorized: true } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected pool error:', cloudEnabled() ? 'Hosted staging connection unavailable.' : err.message);
});

/**
 * Run a query using a connection from the pool.
 * @param {string} text - SQL query string
 * @param {Array}  params - Query parameters
 */
async function query(text, params) {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  if (process.env.NODE_ENV === 'development') {
    console.log('[DB]', { duration: `${duration}ms`, rows: res.rowCount });
  }
  return res;
}

/**
 * Get a dedicated client for transaction blocks.
 * Caller is responsible for calling client.release() in a finally block.
 */
async function getClient() {
  return pool.connect();
}

module.exports = { query, getClient, pool };
