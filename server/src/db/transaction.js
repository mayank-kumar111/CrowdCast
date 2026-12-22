'use strict';

const db = require('./pool');

async function withTransaction(work) {
  const client = await db.getClient();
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
      // Preserve the original error; discard the potentially unsafe client.
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

// RLS cutover primitive; NOT a substitute for the database role/policy gate.
// Uses a transaction-local setting, never a session-wide SET, so a pooled
// connection cannot carry this location into a subsequent transaction.
async function withTenantTransaction(locationId, work) {
  if (typeof locationId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(locationId) ||
      BigInt(locationId) > 9223372036854775807n) {
    throw new TypeError('Trusted location ID must be a positive PostgreSQL bigint string.');
  }
  return withTransaction(async client => {
    await client.query("SELECT set_config('crowdcast.location_id', $1, true)", [locationId]);
    return work(client);
  });
}

module.exports = { withTransaction, withTenantTransaction };
