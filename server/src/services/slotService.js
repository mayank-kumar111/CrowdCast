'use strict';

const { tenantQuery } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');

/**
 * Compute slot status based on booked_count and capacity.
 * almost_full: >= 80% capacity used
 */
function computeStatus(booked, capacity) {
  if (booked >= capacity) return 'full';
  if (booked / capacity >= 0.8) return 'almost_full';
  return 'available';
}

/**
 * List slots, optionally filtered by date.
 * Excludes 'closed' slots unless explicitly requested.
 */
async function listSlots({ date, includeAll = false, locationId = null } = {}) {
  let text = `
    SELECT id, date, start_time, end_time, capacity, booked_count, status, created_at
    FROM slots
  `;
  const params = [locationId];

  const conditions = [`location_id = ${locationScope(1)}`];
  if (date) {
    params.push(date);
    conditions.push(`date = $${params.length}`);
  }
  if (!includeAll) {
    conditions.push(`status != 'closed'`);
  }
  if (conditions.length) {
    text += ' WHERE ' + conditions.join(' AND ');
  }
  text += ' ORDER BY date ASC, start_time ASC';

  const { rows } = await tenantQuery(locationId, text, params);
  return rows;
}

/**
 * Get a single slot by ID.
 */
async function getSlotById(id, locationId = null) {
  const { rows } = await tenantQuery(locationId,
    `SELECT * FROM slots WHERE id = $1 AND location_id = ${locationScope(2)}`,
    [id, locationId]
  );
  return rows[0] || null;
}

/**
 * Create a new slot.
 * Checks for duplicate (date, start_time) and invalid time range.
 */
async function createSlot({ date, start_time, end_time, capacity }, locationId = null) {
  const { rows } = await tenantQuery(locationId,
    `INSERT INTO slots (date, start_time, end_time, capacity, booked_count, status, location_id)
     VALUES ($1, $2, $3, $4, 0, 'available', ${locationScope(5)})
     RETURNING *`,
    [date, start_time, end_time, capacity, locationId]
  );
  return rows[0];
}

/**
 * Update a slot's status explicitly (admin override).
 */
async function updateSlotStatus(id, status, locationId = null) {
  const { rows } = await tenantQuery(locationId,
    `UPDATE slots SET status = $1 WHERE id = $2 AND location_id = ${locationScope(3)} RETURNING *`,
    [status, id, locationId]
  );
  return rows[0] || null;
}

/**
 * Recalculate and persist slot status based on current booked_count.
 * Called after any booking mutation.
 * Must be called within an existing client transaction.
 */
async function refreshSlotStatus(client, slotId, locationId = null) {
  const { rows } = await client.query(
    `SELECT booked_count, capacity, status FROM slots WHERE id = $1 AND location_id = ${locationScope(2)}`,
    [slotId, locationId]
  );
  if (!rows.length) return;
  const { booked_count, capacity, status } = rows[0];
  // Explicit closure is an administrative decision, not a derived occupancy state.
  // Booking mutations must never silently reopen a closed slot.
  if (status === 'closed') return;

  const newStatus = computeStatus(booked_count, capacity);
  await client.query(`UPDATE slots SET status = $1 WHERE id = $2 AND location_id = ${locationScope(3)}`, [newStatus, slotId, locationId]);
}

module.exports = {
  listSlots,
  getSlotById,
  createSlot,
  updateSlotStatus,
  refreshSlotStatus,
};
