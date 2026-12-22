'use strict';

const { pool } = require('../db/pool');
const { locationScope } = require('../db/locationScope');
const {
  createBookingManagementToken,
  getManagementTokenExpiry,
  isBookingManagementSecretConfigured,
} = require('../utils/bookingManagementToken');

let resendClientPromise;

function parsePositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getNotificationRuntimeConfig() {
  return {
    batchSize: parsePositiveInt(process.env.NOTIFICATION_BATCH_SIZE, 10),
    maxAttempts: parsePositiveInt(process.env.NOTIFICATION_MAX_ATTEMPTS, 3),
  };
}

function getErrorMessage(error) {
  if (!error) return 'Unknown notification delivery error.';
  if (typeof error === 'string') return error;
  if (error.message) return error.message;

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

async function getResendClient() {
  if (!process.env.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is not configured.');
  }

  if (!resendClientPromise) {
    resendClientPromise = import('resend').then(({ Resend }) => new Resend(process.env.RESEND_API_KEY));
  }

  return resendClientPromise;
}

async function appendBookingManagementLink(notification) {
  const eligibleEvents = new Set(['booking_confirmed', 'booking_rescheduled', 'booking_management_link']);
  if (!eligibleEvents.has(notification.event_type) || !isBookingManagementSecretConfigured()) {
    return notification.body_text;
  }

  // An orphan or missing scope must never receive a token. The worker is
  // explicitly legacy-only until public management links support other venues.
  if (notification.booking_id == null || notification.location_id == null) return notification.body_text;

  let appUrl;
  try {
    appUrl = new URL(process.env.CLIENT_URL);
  } catch {
    throw new Error('CLIENT_URL must be a valid absolute URL to issue secure booking links.');
  }
  if (!['http:', 'https:'].includes(appUrl.protocol) ||
      (process.env.NODE_ENV === 'production' && appUrl.protocol !== 'https:')) {
    throw new Error('Secure booking links require HTTPS in production.');
  }

  const { rows } = await pool.query(
    `SELECT b.id, b.booking_ref, b.management_version, b.status,
            s.date AS slot_date, s.end_time AS slot_end_time
       FROM bookings b
       JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
       JOIN locations l ON l.id = b.location_id AND l.slug = 'science-express' AND l.status = 'legacy'
      WHERE b.id = $1 AND b.location_id = $2`,
    [notification.booking_id, notification.location_id]
  );
  if (!rows.length) return notification.body_text;

  const booking = rows[0];
  if (['cancelled', 'completed'].includes(booking.status)) return notification.body_text;

  const expiresAt = getManagementTokenExpiry(booking.slot_date, booking.slot_end_time);
  if (expiresAt === null) return notification.body_text;

  const token = createBookingManagementToken({
    bookingId: Number(booking.id),
    bookingRef: booking.booking_ref,
    expiresAt,
    version: Number(booking.management_version),
    notificationId: notification.id,
  });

  const managementUrl = new URL('/my-booking', appUrl.origin);
  // The fragment is not included in HTTP requests or Referer headers. The frontend
  // removes it from browser history as soon as it consumes the token.
  managementUrl.hash = new URLSearchParams({
    bookingRef: booking.booking_ref,
    managementToken: token,
  }).toString();

  return [
    notification.body_text,
    '',
    'Secure booking management link (valid until 30 days after your scheduled visit):',
    managementUrl.toString(),
    'This link grants access to your booking. Do not forward it.',
  ].join('\n');
}

async function sendNotificationEmail(notification) {
  if (!process.env.RESEND_FROM_EMAIL) {
    throw new Error('RESEND_FROM_EMAIL is not configured.');
  }

  const resend = await getResendClient();
  const bodyText = await appendBookingManagementLink(notification);
  const { data, error } = await resend.emails.send(
    {
      from: process.env.RESEND_FROM_EMAIL,
      to: [notification.recipient_email],
      subject: notification.subject,
      text: bodyText,
    },
    {
      idempotencyKey: notification.notification_key,
    }
  );

  if (error) {
    throw new Error(getErrorMessage(error));
  }

  if (!data?.id) {
    throw new Error('Resend returned no provider message id.');
  }

  return { providerMessageId: data.id };
}

async function processNotification(notificationId, {
  db = pool,
  sendFn = sendNotificationEmail,
  maxAttempts = getNotificationRuntimeConfig().maxAttempts,
} = {}) {
  const client = await db.connect();
  let discard = false;
  let locked = false;

  try {
    // Connection-level advisory lock prevents two worker runs from sending the
    // same notification concurrently without holding a PostgreSQL transaction
    // open while waiting on the external email provider.
    await client.query('SELECT pg_advisory_lock($1)', [notificationId]);
    locked = true;

    await client.query('BEGIN');

    const { rows } = await client.query(
      'SELECT id, booking_id, event_type, recipient_email, subject, body_text, ' +
      'status, attempts, notification_key, location_id ' +
      `FROM notifications WHERE id = $1 AND status = 'queued' AND location_id = ${locationScope(2)} FOR UPDATE`,
      [notificationId, null]
    );

    if (!rows.length) {
      await client.query('COMMIT');
      return { status: 'skipped', notificationId };
    }

    const notification = rows[0];
    const attemptNumber = notification.attempts + 1;

    await client.query(
      'UPDATE notifications SET attempts = $2, last_error = NULL WHERE id = $1 AND location_id = $3',
      [notificationId, attemptNumber, notification.location_id]
    );

    await client.query('COMMIT');

    try {
      const result = await sendFn(notification);

      await client.query(
        'UPDATE notifications SET status = \'sent\', provider_message_id = $2, ' +
        'sent_at = NOW(), last_error = NULL WHERE id = $1 AND location_id = $3',
        [notificationId, result.providerMessageId, notification.location_id]
      );

      return {
        status: 'sent',
        notificationId,
        attempts: attemptNumber,
        providerMessageId: result.providerMessageId,
      };
    } catch (error) {
      const errorMessage = getErrorMessage(error).slice(0, 4000);
      const nextStatus = attemptNumber >= maxAttempts ? 'failed' : 'queued';

      await client.query(
        'UPDATE notifications SET status = $2, last_error = $3 WHERE id = $1 AND location_id = $4',
        [notificationId, nextStatus, errorMessage, notification.location_id]
      );

      return {
        status: nextStatus,
        notificationId,
        attempts: attemptNumber,
        error: errorMessage,
      };
    }
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original error and discard a connection with unknown state.
      discard = true;
    }
    throw error;
  } finally {
    if (locked) {
      try {
        const { rows } = await client.query('SELECT pg_advisory_unlock($1) AS unlocked', [notificationId]);
        // Releasing to a pool is not equivalent to ending the PG session.
        // If unlocking is uncertain, destroy rather than reuse the connection.
        if (rows[0]?.unlocked !== true) discard = true;
      } catch {
        discard = true;
      }
    } else {
      // A failed lock query may have been interrupted after obtaining the lock.
      discard = true;
    }
    client.release(discard);
  }
}

async function processQueuedNotifications({
  db = pool,
  batchSize = getNotificationRuntimeConfig().batchSize,
  maxAttempts = getNotificationRuntimeConfig().maxAttempts,
  sendFn = sendNotificationEmail,
} = {}) {
  const limit = Math.min(Math.max(Number(batchSize) || 10, 1), 100);

  const { rows } = await db.query(
    'SELECT id FROM notifications ' +
    `WHERE status = 'queued' AND location_id = ${locationScope(2)} ` +
    'ORDER BY created_at ASC, id ASC LIMIT $1',
    [limit, null]
  );

  const results = [];

  for (const row of rows) {
    results.push(await processNotification(row.id, { db, sendFn, maxAttempts }));
  }

  return results;
}

module.exports = {
  getNotificationRuntimeConfig,
  appendBookingManagementLink,
  sendNotificationEmail,
  processNotification,
  processQueuedNotifications,
};