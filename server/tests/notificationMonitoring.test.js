'use strict';

const { randomUUID } = require('crypto');
const { pool } = require('../src/db/pool');
const { listNotifications, requeueFailedNotification } = require('../src/services/notificationService');

const key = 'monitoring-test-' + randomUUID();
const ids = [];
jest.setTimeout(30000);

beforeAll(async () => {
  for (const status of ['failed', 'sent', 'sent', 'queued']) {
    const { rows } = await pool.query(
      `INSERT INTO notifications (event_type, recipient_email, subject, body_text, status,
        attempts, provider_message_id, notification_key, created_at)
       VALUES ('booking_confirmed', 'test@example.invalid', 'test', 'test', $1, 3, $2, $3, '2099-12-31T00:00:00Z')
       RETURNING id`,
      [status, key, key + '-' + ids.length]
    );
    ids.push(rows[0].id);
  }
});

afterAll(async () => {
  await pool.query('DELETE FROM notifications WHERE notification_key LIKE $1', [key + '-%']);
  await pool.end();
});

test('filters by exact provider ID and status; paginates deterministically across timestamp ties', async () => {
  const first = await listNotifications(pool, { providerMessageId: key, status: 'sent', page: 1, limit: 1 });
  const second = await listNotifications(pool, { providerMessageId: key, status: 'sent', page: 2, limit: 1 });
  const empty = await listNotifications(pool, { providerMessageId: key, status: 'sent', page: 3, limit: 1 });
  expect(first.notifications.map(row => row.id)).toEqual([ids[2]]);
  expect(first.pagination).toEqual({ page: 1, limit: 1, hasNext: true });
  expect(second.notifications.map(row => row.id)).toEqual([ids[1]]);
  expect(second.pagination.hasNext).toBe(false);
  expect(empty.notifications).toEqual([]);
  expect((await listNotifications(pool, { providerMessageId: key + "'" })).notifications).toEqual([]);
});

test('concurrent requeue requests transition once and preserve the notification key', async () => {
  const results = await Promise.all([
    requeueFailedNotification(pool, ids[0]),
    requeueFailedNotification(pool, ids[0]),
  ]);
  expect(results.filter(r => r.notification)).toHaveLength(1);
  expect(results.filter(r => r.invalidStatus === 'queued')).toHaveLength(1);
  const { rows } = await pool.query('SELECT status, attempts, notification_key FROM notifications WHERE id = $1', [ids[0]]);
  expect(rows[0]).toEqual({ status: 'queued', attempts: 0, notification_key: key + '-0' });
});
