'use strict';

const { locationScope } = require('../db/locationScope');

const EVENT_CONFIG = {
  booking_confirmed: {
    subject: (booking) => `Science Express booking confirmed — ${booking.booking_ref}`,
    message: (booking) => [
      'Your Science Express visit has been successfully booked.',
      `Visit date: ${booking.slot_date}`,
      `Time slot: ${String(booking.slot_start_time).slice(0, 5)} – ${String(booking.slot_end_time).slice(0, 5)}`,
      `Visitors: ${booking.visitor_count}`,
      `Booking reference: ${booking.booking_ref}`,
      `Confirmation code: ${booking.confirmation_code}`,
    ].join('\n'),
  },
  booking_cancelled: {
    subject: (booking) => `Science Express booking cancelled — ${booking.booking_ref}`,
    message: (booking) => [
      'Your Science Express booking has been cancelled.',
      `Booking reference: ${booking.booking_ref}`,
      `Confirmation code: ${booking.confirmation_code}`,
    ].join('\n'),
  },
  booking_rescheduled: {
    subject: (booking) => `Science Express booking rescheduled — ${booking.booking_ref}`,
    message: (booking) => [
      'Your Science Express booking has been moved to a new time slot.',
      `Visit date: ${booking.slot_date}`,
      `Time slot: ${String(booking.slot_start_time).slice(0, 5)} – ${String(booking.slot_end_time).slice(0, 5)}`,
      `Booking reference: ${booking.booking_ref}`,
      `Confirmation code: ${booking.confirmation_code}`,
    ].join('\n'),
  },
  booking_management_link: {
    subject: (booking) => `Your secure Science Express booking link — ${booking.booking_ref}`,
    message: (booking) => [
      'You requested a secure link to view or manage your Science Express booking.',
      `Booking reference: ${booking.booking_ref}`,
      'If you did not request this email, ignore it. Do not forward the secure link.',
    ].join('\n'),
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
            v.email AS visitor_email, sg.school_email
       FROM bookings b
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
  const { rows } = await db.query(
    `SELECT COUNT(*)::INTEGER AS total,
            COUNT(*) FILTER (WHERE status = 'queued')::INTEGER AS queued,
            COUNT(*) FILTER (WHERE status = 'sent')::INTEGER AS sent,
            COUNT(*) FILTER (WHERE status = 'failed')::INTEGER AS failed
       FROM notifications WHERE location_id = ${locationScope(1)}`,
    [locationId]
  );
  return rows[0];
}

async function getNotificationOperationalHealth(db, locationId = null) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::INTEGER AS total,
            COUNT(*) FILTER (WHERE status = 'queued')::INTEGER AS queued,
            COUNT(*) FILTER (WHERE status = 'sent')::INTEGER AS sent,
            COUNT(*) FILTER (WHERE status = 'failed')::INTEGER AS failed,
            MIN(created_at) FILTER (WHERE status = 'queued') AS oldest_queued_at,
            MAX(sent_at) AS latest_sent_at,
            MAX(updated_at) AS latest_updated_at
       FROM notifications WHERE location_id = ${locationScope(1)}`,
    [locationId]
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

  const { rows } = await db.query(
    `SELECT n.id, n.booking_id, b.booking_ref, n.channel, n.event_type,
            n.recipient_email, n.subject, n.body_text, n.status, n.attempts,
            n.provider_message_id, n.last_error, n.delivery_review_required, n.created_at, n.sent_at, n.updated_at
       FROM notifications n
       LEFT JOIN bookings b ON b.id = n.booking_id AND b.location_id = n.location_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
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
  // The project DB adapter exposes getClient(); also accept a native pg Pool.
  const getClient = typeof db.getClient === 'function'
    ? db.getClient.bind(db)
    : db.connect?.bind(db);
  if (!getClient) {
    throw new TypeError('Database adapter must expose getClient() or connect().');
  }
  const client = await getClient();
  let discard = false;

  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT id, status, delivery_review_required, delivery_claim_token FROM notifications WHERE id = $1 AND location_id = ${locationScope(2)} FOR UPDATE`,
      [notificationId, locationId]
    );

    if (!rows.length) {
      await client.query('COMMIT');
      return { notFound: true };
    }

    const notification = rows[0];

    if (notification.delivery_review_required || notification.delivery_claim_token) {
      await client.query('COMMIT');
      return { reviewRequired: true };
    }

    if (notification.status !== 'failed') {
      await client.query('COMMIT');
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

    await client.query('COMMIT');

    return { notification: updatedRows[0] };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original error; do not reuse an uncertain connection.
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

module.exports = {
  EVENT_CONFIG,
  queueBookingNotification,
  getNotificationStats,
  getNotificationOperationalHealth,
  listNotifications,
  requeueFailedNotification,
};
