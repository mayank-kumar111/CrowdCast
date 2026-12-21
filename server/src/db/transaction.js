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

module.exports = { withTransaction };
