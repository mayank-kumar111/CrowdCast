'use strict';

const { withOperationalTransaction, tenantQuery } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');

const venueName = booking => booking.venue_name || 'Science Express';
// Brand only newly created message bodies; persisted outbox payloads and keys stay immutable.
const brandedMessage = lines => [...lines, '', '— VenueDrishti'].join('\n');

const EVENT_CONFIG = {
  booking_confirmed: {
    subject: (booking) => `${venueName(booking)} booking confirmed — ${booking.booking_ref}`,
    message: (booking) => brandedMessage([
      `Your ${venueName(booking)} visit has been successfully booked.`,
      `Visit date: ${booking.slot_date}`,
      `Time slot: ${String(booking.slot_start_time).slice(0, 5)} – ${String(booking.slot_end_time).slice(0, 5)}`,
      `Visitors: ${booking.visitor_count}`,
      `Booking reference: ${booking.booking_ref}`,
      `Confirmation code: ${booking.confirmation_code}`,
    ]),
  },
  booking_cancelled: {
    subject: (booking) => `${venueName(booking)} booking cancelled — ${booking.booking_ref}`,
    message: (booking) => brandedMessage([
      `Your ${venueName(booking)} booking has been cancelled.`,
      `Booking reference: ${booking.booking_ref}`,
      `Confirmation code: ${booking.confirmation_code}`,
    ]),
  },
  booking_rescheduled: {
    subject: (booking) => `${venueName(booking)} booking rescheduled — ${booking.booking_ref}`,
    message: (booking) => brandedMessage([
      `Your ${venueName(booking)} booking has been moved to a new time slot.`,
      `Visit date: ${booking.slot_date}`,
      `Time slot: ${String(booking.slot_start_time).slice(0, 5)} – ${String(booking.slot_end_time).slice(0, 5)}`,
      `Booking reference: ${booking.booking_ref}`,
      `Confirmation code: ${booking.confirmation_code}`,
    ]),
  },
  booking_management_link: {
    subject: (booking) => `Your secure ${venueName(booking)} booking link — ${booking.booking_ref}`,
    message: (booking) => brandedMessage([
      `You requested a secure link to view or manage your ${venueName(booking)} booking.`,
      `Booking reference: ${booking.booking_ref}`,
      'If you did not request this email, ignore it. Do not forward the secure link.',
    ]),
  },
};

function getRecipientEmail(booking) {
  return booking.visitor_email || booking.school_email || null;
}

async function queueBookingNotification(client, bookingId, eventType, locationId = null) {
  if (process.env.NODE_ENV === 'test') return { skipped: true };

  const config = EVENT_CONFIG[eventType];
  if (!config) throw new Error(`Unsupported notification event type: ${eventType}`);

  const result = await client.query(
    `SELECT b.id, b.location_id, b.booking_ref, b.visitor_count, b.confirmation_code, b.updated_at,
            s.date AS slot_date, s.start_time AS slot_start_time, s.end_time AS slot_end_time,
            v.email AS visitor_email, sg.school_email, l.name AS venue_name
       FROM bookings b
       JOIN locations l ON l.id = b.location_id
       JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
       LEFT JOIN visitors v ON v.id = b.visitor_id AND v.location_id = b.location_id
       LEFT JOIN school_groups sg ON sg.id = b.school_group_id AND sg.location_id = b.location_id
      WHERE b.id = $1 AND b.location_id = ${locationScope(2)}`,
    [bookingId, locationId]
  );

  if (!result.rows.length) throw new Error('Booking not found while creating notification.');

  const booking = result.rows[0];
  const recipientEmail = getRecipientEmail(booking);
  if (!recipientEmail) return { skipped: true, reason: 'No recipient email.' };

  const subject = config.subject(booking);
  const bodyText = config.message(booking);
  const updatedAt = booking.updated_at instanceof Date
    ? booking.updated_at.toISOString()
    : String(booking.updated_at || '');
  // Deduplicate repeated public link requests per booking in a 15-minute window.
  const notificationKey = eventType === 'booking_management_link'
    ? `${booking.id}:${eventType}:${Math.floor(Date.now() / (15 * 60 * 1000))}`
    : `${booking.id}:${eventType}:${updatedAt}`;

  const inserted = await client.query(
    `INSERT INTO notifications
       (booking_id, channel, event_type, recipient_email, subject, body_text, status, attempts, notification_key, location_id)
     VALUES ($1, 'email', $2, $3, $4, $5, 'queued', 0, $6, $7)
     ON CONFLICT (notification_key) DO NOTHING
     RETURNING id, booking_id, event_type, recipient_email, subject, status, attempts, created_at`,
    [booking.id, eventType, recipientEmail, subject, bodyText, notificationKey, booking.location_id]
  );

  return inserted.rows.length ? { queued: true, notification: inserted.rows[0] } : { duplicate: true };
}

async function getNotificationStats(db, locationId = null) {
  const { rows } = await tenantQuery(locationId,
    `SELECT COUNT(*)::INTEGER AS total,
            COUNT(*) FILTER (WHERE status = 'queued')::INTEGER AS queued,
            COUNT(*) FILTER (WHERE status = 'sent')::INTEGER AS sent,
            COUNT(*) FILTER (WHERE status = 'failed')::INTEGER AS failed
       FROM notifications WHERE location_id = ${locationScope(1)}`,
    [locationId], db
  );
  return rows[0];
}

// Keep the candidate predicate identical for inventory count and review list.
const RECONCILIATION_CANDIDATE = "status <> 'sent' AND (delivery_review_required OR delivery_claim_token IS NOT NULL OR attempts > 0)";

// Conservative inventory for an operator cutover: attempted-but-unsent rows
// may be known safe retries or historical unknown outcomes. Never clear flags
// or infer provider acceptance from a count. This query exposes no recipient data.
async function getReconciliationSummary(db, locationId = null) {
  const { rows: [counts] } = await tenantQuery(locationId,
    `SELECT COUNT(*) FILTER (WHERE delivery_review_required)::int AS review_required,
       COUNT(*) FILTER (WHERE delivery_claim_token IS NOT NULL AND NOT delivery_review_required)::int AS in_flight,
       COUNT(*) FILTER (WHERE delivery_claim_token IS NOT NULL AND NOT delivery_review_required
         AND delivery_claimed_at < NOW() - INTERVAL '15 minutes')::int AS expired_in_flight,
       COUNT(*) FILTER (WHERE status IN ('queued','failed') AND attempts > 0
         AND delivery_claim_token IS NULL AND NOT delivery_review_required)::int AS attempted_unclaimed,
       COUNT(*) FILTER (WHERE ${RECONCILIATION_CANDIDATE})::int AS needs_cutover_review
     FROM notifications WHERE location_id = ${locationScope(1)}`, [locationId], db);
  return { ...counts, release_clear: false, provider_evidence_required: true };
}

// Metadata only: no recipients, message contents, raw claim or idempotency token.
async function listReconciliationItems(db, { locationId = null, page = 1, limit = 50 } = {}) {
  const size = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const number = Math.min(Math.max(Number(page) || 1, 1), 100000);
  const { rows } = await tenantQuery(locationId,
    `SELECT id, event_type, status, attempts, provider_message_id, updated_at,
       delivery_review_required,
       delivery_claim_token IS NOT NULL AS has_claim,
       delivery_claimed_at
     FROM notifications WHERE location_id = ${locationScope(1)}
       AND (${RECONCILIATION_CANDIDATE})
     ORDER BY id LIMIT $2 OFFSET $3`, [locationId,size+1,(number-1)*size], db);
  return { items: rows.slice(0,size), pagination: {page:number,limit:size,hasNext:rows.length>size && number<100000} };
}

async function getNotificationOperationalHealth(db, locationId = null) {
  const { rows } = await tenantQuery(locationId,
    `SELECT COUNT(*)::INTEGER AS total,
            COUNT(*) FILTER (WHERE status = 'queued')::INTEGER AS queued,
            COUNT(*) FILTER (WHERE status = 'sent')::INTEGER AS sent,
            COUNT(*) FILTER (WHERE status = 'failed')::INTEGER AS failed,
            MIN(created_at) FILTER (WHERE status = 'queued') AS oldest_queued_at,
            MAX(sent_at) AS latest_sent_at,
            MAX(updated_at) AS latest_updated_at
       FROM notifications WHERE location_id = ${locationScope(1)}`,
    [locationId], db
  );

  const queue = rows[0] || {
    total: 0,
    queued: 0,
    sent: 0,
    failed: 0,
    oldest_queued_at: null,
    latest_sent_at: null,
    latest_updated_at: null,
  };

  return queue;
}

async function listNotifications(db, { status, limit = 50, page = 1, providerMessageId, locationId = null } = {}) {
  const values = [locationId];
  const conditions = [`n.location_id = ${locationScope(1)}`];

  if (status) {
    values.push(status);
    conditions.push(`n.status = $${values.length}`);
  }

  if (providerMessageId) {
    values.push(providerMessageId);
    conditions.push(`n.provider_message_id = $${values.length}`);
  }

  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageNumber = Math.min(Math.max(Number(page) || 1, 1), 100000);
  // Fetch one extra row to detect the next page without a separate count query.
  values.push(pageSize + 1, (pageNumber - 1) * pageSize);

  const { rows } = await tenantQuery(locationId,
    `SELECT n.id, n.booking_id, b.booking_ref, n.channel, n.event_type,
            n.recipient_email, n.subject, n.body_text, n.status, n.attempts,
            n.provider_message_id, n.last_error, n.delivery_review_required, n.created_at, n.sent_at, n.updated_at
       FROM notifications n
       LEFT JOIN bookings b ON b.id = n.booking_id AND b.location_id = n.location_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values, db
  );

  return {
    notifications: rows.slice(0, pageSize),
    pagination: {
      page: pageNumber,
      limit: pageSize,
      hasNext: rows.length > pageSize && pageNumber < 100000,
    },
  };
}

async function requeueFailedNotification(db, notificationId, locationId = null) {
  return withOperationalTransaction(locationId, async (client, scope) => {
    locationId = scope;
    const { rows } = await client.query(
      `SELECT id, status, delivery_review_required, delivery_claim_token FROM notifications WHERE id = $1 AND location_id = ${locationScope(2)} FOR UPDATE`,
      [notificationId, locationId]
    );

    if (!rows.length) {
      return { notFound: true };
    }

    const notification = rows[0];

    if (notification.delivery_review_required || notification.delivery_claim_token) {
      return { reviewRequired: true };
    }

    if (notification.status !== 'failed') {
      return { invalidStatus: notification.status };
    }

    const { rows: updatedRows } = await client.query(
      'UPDATE notifications ' +
      'SET status = \'queued\', attempts = 0, last_error = NULL, ' +
      'provider_message_id = NULL, sent_at = NULL ' +
      `WHERE id = $1 AND location_id = ${locationScope(2)} ` +
      'RETURNING id, booking_id, event_type, recipient_email, subject, status, attempts, created_at, updated_at',
      [notificationId, locationId]
    );

    return { notification: updatedRows[0] };
  }, db);
}

module.exports = {
  EVENT_CONFIG,
  queueBookingNotification,
  getNotificationStats,
  getReconciliationSummary,
  listReconciliationItems,
  getNotificationOperationalHealth,
  listNotifications,
  requeueFailedNotification,
};
