'use strict';

const db = require('./pool');

function assertLocationId(locationId) {
  if (typeof locationId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(locationId) ||
      BigInt(locationId) > 9223372036854775807n) {
    throw new TypeError('Trusted location ID must be a positive PostgreSQL bigint string.');
  }
  return locationId;
}

async function withTransaction(work, adapter = db) {
  const acquire = adapter.getClient?.bind(adapter) || adapter.connect?.bind(adapter);
  if (!acquire) throw new TypeError('Database adapter must support transactions.');
  const client = await acquire();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function setTenantContext(client, locationId) {
  await client.query("SELECT set_config('crowdcast.location_id', $1, true)", [assertLocationId(locationId)]);
}

async function withTenantTransaction(locationId, work, adapter = db) {
  assertLocationId(locationId);
  return withTransaction(async client => {
    await setTenantContext(client, locationId);
    return work(client, locationId);
  }, adapter);
}

// The only null-scope fallback is the original public/compatibility venue.
// Resolve on the same connection and fail closed before any operational SQL.
async function withOperationalTransaction(locationId, work, adapter = db) {
  if (locationId != null) return withTenantTransaction(locationId, work, adapter);
  return withTransaction(async client => {
    const { rows } = await client.query(
      "SELECT id::text AS id FROM locations WHERE slug = 'science-express' AND status = 'legacy'"
    );
    if (rows.length !== 1) {
      throw Object.assign(new Error('Legacy location is unavailable.'), { statusCode: 503 });
    }
    const resolved = assertLocationId(rows[0].id);
    await setTenantContext(client, resolved);
    return work(client, resolved);
  }, adapter);
}

// For single-statement work, resolve and bind the scope within a short
// transaction. Never hold this transaction across HTTP/provider calls.
async function tenantQuery(locationId, sql, params, adapter = db) {
  return withOperationalTransaction(locationId, client => client.query(sql, params), adapter);
}

module.exports = { withTransaction, withTenantTransaction, withOperationalTransaction, tenantQuery };
