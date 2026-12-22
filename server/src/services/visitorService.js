'use strict';

const { withOperationalTransaction } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');

async function findByEmail(email, locationId = null, client = null) {
  if (!client) return withOperationalTransaction(locationId, (tx, scope) => findByEmail(email, scope, tx));
  const { rows } = await client.query(
    `SELECT * FROM visitors WHERE email = $1 AND location_id = ${locationScope(2)}`,
    [email.toLowerCase(), locationId]
  );
  return rows[0] || null;
}

async function insertVisitor({ full_name, email, mobile, age_group, city }, locationId, client, ignoreDuplicate) {
  const { rows } = await client.query(
    `INSERT INTO visitors (full_name, email, mobile, age_group, city, location_id)
     VALUES ($1, $2, $3, $4, $5, ${locationScope(6)})
     ${ignoreDuplicate ? 'ON CONFLICT (location_id, email) DO NOTHING' : ''}
     RETURNING *`,
    [full_name, email.toLowerCase(), mobile, age_group || 'adult', city, locationId]
  );
  return rows[0] || null;
}

async function createVisitor(data, locationId = null, client = null) {
  if (!client) return withOperationalTransaction(locationId, (tx, scope) => createVisitor(data, scope, tx));
  return insertVisitor(data, locationId, client, false);
}

// The unique index arbitrates concurrent requests; an existing profile is
// never overwritten. The follow-up statement sees the winning committed row.
async function upsertVisitor(data, locationId = null, client = null) {
  if (!client) return withOperationalTransaction(locationId, (tx, scope) => upsertVisitor(data, scope, tx));
  const visitor = await insertVisitor(data, locationId, client, true);
  if (visitor) return { visitor, created: true };

  const existing = await findByEmail(data.email, locationId, client);
  if (!existing) throw new Error('Visitor profile changed during registration. Please retry.');
  return { visitor: existing, created: false };
}

module.exports = { findByEmail, createVisitor, upsertVisitor };
