'use strict';

const { randomUUID } = require('crypto');
const { pool } = require('../db/pool');
const { tenantQuery, withOperationalTransaction } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');
const {
  createBookingManagementToken,
  getManagementTokenExpiry,
  isBookingManagementSecretConfigured,
} = require('../utils/bookingManagementToken');

let resendClientPromise;
// Scope is an internal registry ID, never an HTTP header or worker input from a client.
// Keep the operational gate until a separate approved activation cutover.
const eligibleLocation = "EXISTS (SELECT 1 FROM locations l WHERE l.id = notifications.location_id AND l.slug = 'science-express' AND l.status = 'legacy')";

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

function rejectedDelivery(message) {
  return Object.assign(new Error(message), { deliveryRejected: true });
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

  const { rows } = await tenantQuery(notification.location_id,
    `SELECT b.id, b.booking_ref, b.management_version, b.status,
            s.date AS slot_date, s.end_time AS slot_end_time
       FROM bookings b
       JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
       JOIN locations l ON l.id = b.location_id AND l.slug = 'science-express' AND l.status = 'legacy'
      WHERE b.id = $1 AND b.location_id = $2`,
    [notification.booking_id, notification.location_id], pool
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
  let resend;
  let bodyText;
  try {
    if (!process.env.RESEND_FROM_EMAIL) throw new Error('Missing sender');
    resend = await getResendClient();
    bodyText = await appendBookingManagementLink(notification);
  } catch {
    throw rejectedDelivery('Notification preflight failed; provider was not called.');
  }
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
    // Only explicit rejection responses are safe to retry. Timeouts, conflicts,
    // network failures and unknown outcomes require operator reconciliation.
    if ([400, 401, 403, 404, 422, 429].includes(error.statusCode)) {
      throw rejectedDelivery('Provider rejected notification (' + error.statusCode + ').');
    }
    throw new Error('Provider delivery outcome is uncertain.');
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
  locationId = null,
} = {}) {
  const token = randomUUID();
  // A single committed update claims the row. No session lock or transaction
  // remains open during the external call, including with transaction pooling.
  const { rows } = await tenantQuery(locationId,
    `UPDATE notifications SET delivery_claim_token = $2, delivery_claimed_at = NOW(),
      attempts = attempts + 1, last_error = NULL
      WHERE id = $1 AND location_id = ${locationScope(3)} AND status = 'queued'
        AND delivery_claim_token IS NULL AND NOT delivery_review_required AND ${eligibleLocation}
      RETURNING id, booking_id, event_type, recipient_email, subject, body_text,
        status, attempts, notification_key, location_id`,
    [notificationId, token, locationId], db
  );
  if (!rows.length) return { status: 'skipped', notificationId };
  const notification = rows[0];
  const attempts = notification.attempts;
  let result;
  try {
    result = await sendFn(notification);
    if (!result?.providerMessageId) throw new Error('Missing provider message ID');
  } catch (error) {
    const safe = error?.deliveryRejected === true;
    const status = safe && attempts < maxAttempts ? 'queued' : 'failed';
    const message = safe ? String(error.message).slice(0, 4000) :
      'Delivery outcome uncertain; reconcile with provider before any retry.';
    const updated = await tenantQuery(notification.location_id,
      `UPDATE notifications SET status = $2, last_error = $3,
        delivery_review_required = NOT $6::boolean,
        delivery_claim_token = CASE WHEN $6 THEN NULL ELSE delivery_claim_token END,
        delivery_claimed_at = CASE WHEN $6 THEN NULL ELSE delivery_claimed_at END
        WHERE id = $1 AND location_id = $4 AND delivery_claim_token = $5
        RETURNING id`,
      [notificationId, status, message, notification.location_id, token, safe], db
    );
    if (!updated.rows.length) throw new Error('Notification claim lost during failure finalization.');
    return { status, notificationId, attempts, error: message };
  }
  // DB finalization failure must not be misclassified as a provider rejection.
  const updated = await tenantQuery(notification.location_id,
    `UPDATE notifications SET status = 'sent', provider_message_id = $2,
      sent_at = NOW(), last_error = NULL, delivery_claim_token = NULL,
      delivery_claimed_at = NULL, delivery_review_required = FALSE
      WHERE id = $1 AND location_id = $3 AND delivery_claim_token = $4 RETURNING id`,
    [notificationId, result.providerMessageId, notification.location_id, token], db
  );
  if (!updated.rows.length) throw new Error('Notification claim lost during success finalization.');
  return { status: 'sent', notificationId, attempts, providerMessageId: result.providerMessageId };
}

async function processQueuedNotifications({
  db = pool,
  batchSize = getNotificationRuntimeConfig().batchSize,
  maxAttempts = getNotificationRuntimeConfig().maxAttempts,
  sendFn = sendNotificationEmail,
  locationId = null,
} = {}) {
  const limit = Math.min(Math.max(Number(batchSize) || 10, 1), 100);

  // Never reclaim an expired claim: the provider may already have accepted it.
  // Keep the token so a delayed original worker can safely finalize its result.
  const batch = await withOperationalTransaction(locationId, async (client, scope) => {
    await client.query(
      `UPDATE notifications SET status = 'failed', delivery_review_required = TRUE,
        last_error = 'Delivery claim expired; reconcile with provider before any retry.'
        WHERE status = 'queued' AND location_id = ${locationScope(1)}
          AND ${eligibleLocation} AND delivery_claimed_at < NOW() - INTERVAL '15 minutes'`,
      [scope]
    );
    const { rows } = await client.query(
      'SELECT id FROM notifications ' +
      `WHERE status = 'queued' AND location_id = ${locationScope(2)} AND ${eligibleLocation}
        AND delivery_claim_token IS NULL AND NOT delivery_review_required ` +
      'ORDER BY created_at ASC, id ASC LIMIT $1',
      [limit, scope]
    );
    return { rows, scope };
  }, db);

  const results = [];
  for (const row of batch.rows) {
    results.push(await processNotification(row.id, { db, sendFn, maxAttempts, locationId: batch.scope }));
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