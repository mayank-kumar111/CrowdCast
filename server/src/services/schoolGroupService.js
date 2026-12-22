'use strict';

const { withOperationalTransaction } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');

/**
 * Create a school group record.
 * Returns the created school_group row.
 */
async function createSchoolGroup({
  coordinator_name,
  school_name,
  school_email,
  school_phone,
  city,
  student_count,
  staff_count,
  notes,
}, locationId = null, client = null) {
  if (!client) return withOperationalTransaction(locationId, (tx, scope) => createSchoolGroup({ coordinator_name, school_name, school_email, school_phone, city, student_count, staff_count, notes }, scope, tx));
  const { rows } = await client.query(
    `INSERT INTO school_groups
       (coordinator_name, school_name, school_email, school_phone, city, student_count, staff_count, notes, location_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ${locationScope(9)})
     RETURNING *`,
    [coordinator_name, school_name, school_email.toLowerCase(), school_phone, city, student_count, staff_count, notes || null, locationId]
  );
  return rows[0];
}

/**
 * Get a school group by ID.
 */
async function getSchoolGroupById(id, locationId = null, client = null) {
  if (!client) return withOperationalTransaction(locationId, (tx, scope) => getSchoolGroupById(id, scope, tx));
  const { rows } = await client.query(
    `SELECT * FROM school_groups WHERE id = $1 AND location_id = ${locationScope(2)}`,
    [id, locationId]
  );
  return rows[0] || null;
}

module.exports = { createSchoolGroup, getSchoolGroupById };
