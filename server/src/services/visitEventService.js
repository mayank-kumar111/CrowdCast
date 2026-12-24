'use strict';

const { withOperationalTransaction, tenantQuery } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');

const EVENT_SELECT = `
  SELECT
    e.id,
    e.booking_id,
    e.event_type,
    e.visitor_count,
    e.source,
    e.scanned_at,
    b.booking_ref,
    b.booking_type,
    b.slot_id,
    s.date AS slot_date,
    s.start_time AS slot_start_time,
    s.end_time AS slot_end_time
  FROM visit_events e
  JOIN bookings b ON b.id = e.booking_id AND b.location_id = e.location_id
  JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
`;

async function recordEvent({ booking_ref, confirmation_code = null, event_type, source = 'staff' }, locationId = null) {
  return withOperationalTransaction(locationId, async (client, scope) => {
    locationId = scope;

    const bookingResult = await client.query(
      `SELECT b.id, b.location_id, b.booking_ref, b.slot_id, b.visitor_count, b.status,
              s.date, s.start_time, s.end_time
       FROM bookings b
       JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
       WHERE b.booking_ref = $1 AND b.location_id = ${locationScope(2)}
         AND ($3::text IS NULL OR b.confirmation_code = $3)
       FOR UPDATE OF b`,
      [String(booking_ref).trim().toUpperCase(), locationId, confirmation_code?.trim().toUpperCase() ?? null]
    );

    if (!bookingResult.rows.length) {
      const err = new Error('Booking not found.');
      err.statusCode = 404;
      throw err;
    }

    const booking = bookingResult.rows[0];

    if (['cancelled', 'completed'].includes(booking.status)) {
      const err = new Error(`Cannot record a ${event_type} for a ${booking.status} booking.`);
      err.statusCode = 409;
      throw err;
    }

    const existing = await client.query(
      `SELECT event_type FROM visit_events WHERE booking_id = $1 AND location_id = $2 ORDER BY scanned_at DESC, id DESC LIMIT 1`,
      [booking.id, booking.location_id]
    );
    const lastEvent = existing.rows[0]?.event_type || null;

    if (event_type === 'entry' && lastEvent === 'entry') {
      const err = new Error('This booking is already checked in.');
      err.statusCode = 409;
      throw err;
    }

    if (event_type === 'exit' && lastEvent !== 'entry') {
      const err = new Error('A booking must be checked in before it can be checked out.');
      err.statusCode = 409;
      throw err;
    }

    const result = await client.query(
      `INSERT INTO visit_events (booking_id, event_type, visitor_count, source, location_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, booking_id, event_type, visitor_count, source, scanned_at`,
      [booking.id, event_type, booking.visitor_count, source, booking.location_id]
    );

    // A successful exit completes the visit and invalidates any outstanding
    // booking-management links in the same transaction as the exit event.
    if (event_type === 'exit') {
      await client.query(
        "UPDATE bookings SET status = 'completed', management_version = management_version + 1 WHERE id = $1 AND location_id = $2",
        [booking.id, booking.location_id]
      );
    }

    return { ...result.rows[0], booking_ref: booking.booking_ref };
  });
}

// The public ticket endpoint is not an authorization source for staff QR scans.
async function verifyTicket({ confirmation_code, venue_slug = null }, locationId = null) {
  const { rows } = await tenantQuery(locationId,
    `SELECT b.booking_ref, b.visitor_count, b.status, s.date AS slot_date,
            s.start_time AS slot_start_time, s.end_time AS slot_end_time
       FROM bookings b
       JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
       JOIN locations l ON l.id = b.location_id
      WHERE b.confirmation_code = $1 AND b.location_id = ${locationScope(2)}
        AND ($3::text IS NULL OR l.slug = $3)`,
    [confirmation_code.trim().toUpperCase(), locationId, venue_slug]
  );
  if (rows.length !== 1) throw Object.assign(new Error('Ticket not found.'), { statusCode: 404 });
  if (['cancelled', 'completed'].includes(rows[0].status)) {
    throw Object.assign(new Error('Ticket is no longer valid for scanning.'), { statusCode: 409 });
  }
  return rows[0];
}

async function getBookingVisitStatus(booking_ref, locationId = null) {
  const { rows } = await tenantQuery(locationId,
    EVENT_SELECT + ` WHERE b.booking_ref = $1 AND b.location_id = ${locationScope(2)} ORDER BY e.scanned_at DESC, e.id DESC`,
    [String(booking_ref).trim().toUpperCase(), locationId]
  );
  return rows;
}

async function getLiveCrowd({ date, locationId = null } = {}, client = null) {
  if (!client) return withOperationalTransaction(locationId, (tx, scope) => getLiveCrowd({ date, locationId: scope }, tx));
  const params = [locationId];
  const dateCondition = date
    ? `AND s.date = $${params.push(date)}`
    : 'AND s.date = CURRENT_DATE AND e.scanned_at::date = CURRENT_DATE';

  const { rows } = await client.query(
    `WITH latest AS (
       SELECT DISTINCT ON (e.booking_id)
         e.booking_id, e.event_type, e.visitor_count, e.scanned_at,
         b.booking_ref, b.booking_type, b.slot_id,
         s.date, s.start_time, s.end_time, s.capacity
       FROM visit_events e
       JOIN bookings b ON b.id = e.booking_id AND b.location_id = e.location_id
       JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
       WHERE b.location_id = ${locationScope(1)} AND b.status NOT IN ('cancelled') ${dateCondition}
       ORDER BY e.booking_id, e.scanned_at DESC, e.id DESC
     )
     SELECT
       COALESCE(SUM(CASE WHEN event_type = 'entry' THEN visitor_count ELSE 0 END), 0)::INTEGER AS current_crowd,
       COUNT(*) FILTER (WHERE event_type = 'entry')::INTEGER AS active_bookings,
       COUNT(*) FILTER (WHERE event_type = 'exit')::INTEGER AS exited_bookings,
       COALESCE(SUM(CASE WHEN event_type = 'entry' THEN visitor_count ELSE 0 END), 0)::INTEGER AS active_visitors
     FROM latest`,
    params
  );

  const summary = rows[0];

  const slotParams = date ? [locationId, date] : [locationId];
  const slotDateCondition = date ? 'AND s.date = $2' : 'AND s.date = CURRENT_DATE';
  const scanDateCondition = date ? '' : 'AND e.scanned_at::date = CURRENT_DATE';
  const slotRows = await client.query(
    `SELECT s.id, s.date, s.start_time, s.end_time, s.capacity,
            COALESCE(SUM(CASE WHEN latest.event_type = 'entry' THEN latest.visitor_count ELSE 0 END), 0)::INTEGER AS live_count
     FROM slots s
     LEFT JOIN (
       SELECT DISTINCT ON (e.booking_id)
         e.booking_id, e.event_type, e.visitor_count, b.slot_id, b.location_id
       FROM visit_events e
       JOIN bookings b ON b.id = e.booking_id AND b.location_id = e.location_id
       WHERE b.location_id = ${locationScope(1)} AND b.status != 'cancelled' ${scanDateCondition}
       ORDER BY e.booking_id, e.scanned_at DESC, e.id DESC
     ) latest ON latest.slot_id = s.id AND latest.location_id = s.location_id
     WHERE s.location_id = ${locationScope(1)} ${slotDateCondition}
     GROUP BY s.id
     ORDER BY s.date, s.start_time`,
    slotParams
  );

  return {
    current_crowd: Number(summary.current_crowd),
    active_bookings: Number(summary.active_bookings),
    exited_bookings: Number(summary.exited_bookings),
    active_visitors: Number(summary.active_visitors),
    slots: slotRows.rows.map((row) => ({
      ...row,
      live_count: Number(row.live_count),
      occupancy_percent: row.capacity ? Math.round((Number(row.live_count) / row.capacity) * 100) : 0,
    })),
  };
}

module.exports = { verifyTicket, recordEvent, getBookingVisitStatus, getLiveCrowd };
