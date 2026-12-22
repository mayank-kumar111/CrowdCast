'use strict';

const db = require('../db/pool');
const { locationScope } = require('../db/locationScope');
const { withTransaction } = require('../db/transaction');
const { generateBookingRef, generateConfirmationCode } = require('../utils/codeGenerator');
const { refreshSlotStatus } = require('./slotService');
const { queueBookingNotification } = require('./notificationService');
const { getManagementTokenExpiry } = require('../utils/bookingManagementToken');

/**
 * Full booking row with slot + visitor/school details joined.
 */
const BOOKING_SELECT = `
  SELECT
    b.id,
    b.booking_ref,
    b.booking_type,
    b.visitor_id,
    b.school_group_id,
    b.slot_id,
    b.visitor_count,
    b.status,
    b.confirmation_code,
    b.booked_at,
    b.updated_at,
    s.date          AS slot_date,
    s.start_time    AS slot_start_time,
    s.end_time      AS slot_end_time,
    s.capacity      AS slot_capacity,
    s.booked_count  AS slot_booked_count,
    v.full_name     AS visitor_name,
    v.email         AS visitor_email,
    sg.coordinator_name AS school_coordinator,
    sg.school_name,
    sg.school_email
  FROM bookings b
  JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
  LEFT JOIN visitors v ON v.id = b.visitor_id AND v.location_id = b.location_id
  LEFT JOIN school_groups sg ON sg.id = b.school_group_id AND sg.location_id = b.location_id
`;

/**
 * Create a booking within a transaction.
 * Uses SELECT FOR UPDATE on the slot row to prevent concurrent overbooking.
 *
 * @param {object} data
 * @param {number} data.slot_id
 * @param {number} data.visitor_count
 * @param {'individual'|'school'} data.booking_type
 * @param {number|null} data.visitor_id
 * @param {number|null} data.school_group_id
 *
 * @throws {Error} with .statusCode = 409 if capacity exceeded
 * @throws {Error} with .statusCode = 404 if slot not found
 * @throws {Error} with .statusCode = 409 if slot is closed
 */
async function createBooking(data, locationId = null, client = null) {
  if (!client) return withTransaction(tx => createBooking(data, locationId, tx));
  const { slot_id, visitor_count, booking_type, visitor_id, school_group_id } = data;

  // Lock the slot row for this transaction
  const slotResult = await client.query(
    `SELECT id, location_id, capacity, booked_count, status FROM slots WHERE id = $1 AND location_id = ${locationScope(2)} FOR UPDATE`,
    [slot_id, locationId]
  );

  if (!slotResult.rows.length) {
    const err = new Error('Slot not found.');
    err.statusCode = 404;
    throw err;
  }

  const slot = slotResult.rows[0];

  if (slot.status === 'closed') {
    const err = new Error('This slot is closed and not accepting bookings.');
    err.statusCode = 409;
    throw err;
  }

  const remaining = slot.capacity - slot.booked_count;
  if (visitor_count > remaining) {
    const err = new Error(
      `This slot only has ${remaining} seat(s) remaining. ` +
      `Your group of ${visitor_count} cannot be accommodated. ` +
      `Please select a different slot or reduce your visitor count.`
    );
    err.statusCode = 409;
    throw err;
  }

  // Never attach an owner from another location, even when an internal
  // caller supplies an existing numeric ID. Lock the owner against changes.
  const isIndividual = booking_type === 'individual' && visitor_id && !school_group_id;
  const isSchool = booking_type === 'school' && school_group_id && !visitor_id;
  if (!isIndividual && !isSchool) {
    throw Object.assign(new Error('A valid booking owner is required.'), { statusCode: 422 });
  }
  const ownerTable = isIndividual ? 'visitors' : 'school_groups';
  const ownerId = isIndividual ? visitor_id : school_group_id;
  const owner = await client.query(
    `SELECT id FROM ${ownerTable} WHERE id = $1 AND location_id = $2 FOR SHARE`,
    [ownerId, slot.location_id]
  );
  if (!owner.rows.length) {
    throw Object.assign(new Error('Booking owner not found.'), { statusCode: 404 });
  }

  const booking_ref = generateBookingRef();
  const confirmation_code = generateConfirmationCode();

  // Insert booking
  const bookingResult = await client.query(
    `INSERT INTO bookings
       (booking_ref, booking_type, visitor_id, school_group_id, slot_id, visitor_count, status, confirmation_code, location_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'confirmed', $7, $8)
     RETURNING *`,
    [booking_ref, booking_type, visitor_id || null, school_group_id || null, slot_id, visitor_count, confirmation_code, slot.location_id]
  );

  // Increment booked_count on slot
  await client.query(
    'UPDATE slots SET booked_count = booked_count + $1 WHERE id = $2 AND location_id = $3',
    [visitor_count, slot_id, slot.location_id]
  );

  // Recompute and persist slot status
  await refreshSlotStatus(client, slot_id, slot.location_id);
  await queueBookingNotification(client, bookingResult.rows[0].id, 'booking_confirmed', slot.location_id);

  return bookingResult.rows[0];
}

/**
 * Look up a booking by its booking_ref.
 */
async function getBookingByRef(booking_ref, locationId = null, expectedManagementVersion = null) {
  const { rows } = await db.query(
    BOOKING_SELECT + ` WHERE b.booking_ref = $1 AND b.location_id = ${locationScope(2)} AND ($3::integer IS NULL OR b.management_version = $3)`,
    [booking_ref.toUpperCase(), locationId, expectedManagementVersion]
  );
  return rows[0] || null;
}

/**
 * Look up a booking by its confirmation_code (used by QR scan).
 */
async function getBookingByConfirmationCode(code, locationId = null) {
  const { rows } = await db.query(
    BOOKING_SELECT + ` WHERE b.confirmation_code = $1 AND b.location_id = ${locationScope(2)}`,
    [code.toUpperCase(), locationId]
  );
  return rows[0] || null;
}

/**
 * Cancel a booking.
 * Restores the slot's booked_count and recalculates status.
 */
async function cancelBooking(booking_ref, expectedManagementVersion, locationId = null) {
  const client = await db.getClient();
  let discard = false;
  try {
    await client.query('BEGIN');

    const bookingResult = await client.query(
      `SELECT id, slot_id, visitor_count, status, management_version, location_id FROM bookings WHERE booking_ref = $1 AND location_id = ${locationScope(2)} FOR UPDATE`,
      [booking_ref.toUpperCase(), locationId]
    );

    if (!bookingResult.rows.length) {
      const err = new Error('Booking not found.');
      err.statusCode = 404;
      throw err;
    }

    const booking = bookingResult.rows[0];

    // Revalidate under the row lock so concurrent requests cannot reuse a token
    // that another cancellation/reschedule has already invalidated.
    if (!Number.isInteger(Number(expectedManagementVersion)) ||
        Number(booking.management_version) !== Number(expectedManagementVersion)) {
      const err = new Error('This booking link is invalid or expired. Open the latest management link in your email.');
      err.statusCode = 403;
      throw err;
    }

    if (booking.status === 'cancelled') {
      const err = new Error('This booking is already cancelled.');
      err.statusCode = 409;
      throw err;
    }

    if (booking.status === 'completed') {
      const err = new Error('Completed bookings cannot be cancelled.');
      err.statusCode = 409;
      throw err;
    }

    // The current slot must belong to this booking's location.
    const currentSlot = await client.query(
      'SELECT id FROM slots WHERE id = $1 AND location_id = $2 FOR UPDATE',
      [booking.slot_id, booking.location_id]
    );
    if (!currentSlot.rows.length) throw Object.assign(new Error('Slot not found.'), { statusCode: 404 });

    // Update booking status
    const updated = await client.query(
      `UPDATE bookings SET status = 'cancelled', management_version = management_version + 1 WHERE id = $1 AND location_id = $2 RETURNING *`,
      [booking.id, booking.location_id]
    );

    // Restore slot capacity
    await client.query(
      'UPDATE slots SET booked_count = GREATEST(0, booked_count - $1) WHERE id = $2 AND location_id = $3',
      [booking.visitor_count, booking.slot_id, booking.location_id]
    );

    await refreshSlotStatus(client, booking.slot_id, booking.location_id);
    await queueBookingNotification(client, booking.id, 'booking_cancelled', booking.location_id);
    await client.query('COMMIT');
    return updated.rows[0];
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw err;
  } finally {
    client.release(discard);
  }
}

/**
 * Reschedule a booking to a different slot.
 * Validates capacity on the new slot, updates old slot count.
 */
async function rescheduleBooking(booking_ref, new_slot_id, expectedManagementVersion, locationId = null) {
  const client = await db.getClient();
  let discard = false;
  try {
    await client.query('BEGIN');

    // Lock the booking
    const bookingResult = await client.query(
      `SELECT id, slot_id, visitor_count, status, management_version, location_id FROM bookings WHERE booking_ref = $1 AND location_id = ${locationScope(2)} FOR UPDATE`,
      [booking_ref.toUpperCase(), locationId]
    );

    if (!bookingResult.rows.length) {
      const err = new Error('Booking not found.');
      err.statusCode = 404;
      throw err;
    }

    const booking = bookingResult.rows[0];

    // A concurrent mutation increments the version. Do not let a request that
    // passed middleware just before that mutation reuse its stale token.
    if (!Number.isInteger(Number(expectedManagementVersion)) ||
        Number(booking.management_version) !== Number(expectedManagementVersion)) {
      const err = new Error('This booking link is invalid or expired. Open the latest management link in your email.');
      err.statusCode = 403;
      throw err;
    }

    if (['cancelled', 'completed'].includes(booking.status)) {
      const err = new Error(`Cannot reschedule a booking with status: ${booking.status}.`);
      err.statusCode = 409;
      throw err;
    }

    if (booking.slot_id === parseInt(new_slot_id, 10)) {
      const err = new Error('The new slot must be different from the current slot.');
      err.statusCode = 400;
      throw err;
    }

    // Lock both slots in ID order to prevent opposite-direction reschedules
    // from deadlocking. Never lock a slot outside the booking's location.
    const slotResult = await client.query(
      'SELECT id, capacity, booked_count, status FROM slots WHERE id IN ($1, $2) AND location_id = $3 ORDER BY id FOR UPDATE',
      [booking.slot_id, new_slot_id, booking.location_id]
    );
    const newSlot = slotResult.rows.find(row => row.id === Number(new_slot_id));
    const oldSlot = slotResult.rows.find(row => row.id === booking.slot_id);
    if (!newSlot || !oldSlot) {
      const err = new Error('Target slot not found.');
      err.statusCode = 404;
      throw err;
    }

    if (newSlot.status === 'closed') {
      const err = new Error('The target slot is closed.');
      err.statusCode = 409;
      throw err;
    }

    const remaining = newSlot.capacity - newSlot.booked_count;
    if (booking.visitor_count > remaining) {
      const err = new Error(
        `The target slot only has ${remaining} seat(s) remaining, ` +
        `but your booking requires ${booking.visitor_count}. ` +
        `Please choose a different slot.`
      );
      err.statusCode = 409;
      throw err;
    }

    const oldSlotId = booking.slot_id;

    // Update booking
    const updated = await client.query(
      `UPDATE bookings SET slot_id = $1, status = 'rescheduled', management_version = management_version + 1 WHERE id = $2 AND location_id = $3 RETURNING *`,
      [new_slot_id, booking.id, booking.location_id]
    );

    // Restore old slot capacity
    await client.query(
      'UPDATE slots SET booked_count = GREATEST(0, booked_count - $1) WHERE id = $2 AND location_id = $3',
      [booking.visitor_count, oldSlotId, booking.location_id]
    );

    // Increase new slot count
    await client.query(
      'UPDATE slots SET booked_count = booked_count + $1 WHERE id = $2 AND location_id = $3',
      [booking.visitor_count, new_slot_id, booking.location_id]
    );

    // Refresh statuses for both slots
    await refreshSlotStatus(client, oldSlotId, booking.location_id);
    await refreshSlotStatus(client, new_slot_id, booking.location_id);
    await queueBookingNotification(client, booking.id, 'booking_rescheduled', booking.location_id);

    await client.query('COMMIT');
    return updated.rows[0];
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw err;
  } finally {
    client.release(discard);
  }
}

/**
 * Queue a secure management link for an eligible booking. The API intentionally
 * returns the same response whether or not the reference exists.
 */
async function requestManagementLink(booking_ref, locationId = null) {
  const client = await db.getClient();
  let discard = false;

  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT b.id, b.location_id, b.status, s.date AS slot_date, s.end_time AS slot_end_time
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
        WHERE b.booking_ref = $1 AND b.location_id = ${locationScope(2)}
        FOR UPDATE OF b`,
      [String(booking_ref).trim().toUpperCase(), locationId]
    );

    if (!rows.length) {
      await client.query('COMMIT');
      return { queued: false };
    }

    const booking = rows[0];
    const expiresAt = getManagementTokenExpiry(booking.slot_date, booking.slot_end_time);

    if (['cancelled', 'completed'].includes(booking.status) || expiresAt === null) {
      await client.query('COMMIT');
      return { queued: false };
    }

    const queued = await queueBookingNotification(client, rows[0].id, 'booking_management_link', booking.location_id);
    await client.query('COMMIT');
    return { queued: Boolean(queued.queued), duplicate: Boolean(queued.duplicate) };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw err;
  } finally {
    client.release(discard);
  }
}

module.exports = {
  createBooking,
  getBookingByRef,
  getBookingByConfirmationCode,
  cancelBooking,
  rescheduleBooking,

  requestManagementLink,
};
