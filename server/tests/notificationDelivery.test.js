'use strict';

const {
  processNotification,
  processQueuedNotifications,
} = require('../src/services/notificationDeliveryService');

function createFakeDb(notification, { unlockFails = false } = {}) {
  const state = { location_id: '9007199254740993', ...notification };

  const client = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim().toUpperCase();

      if (normalized.startsWith('SELECT PG_ADVISORY_UNLOCK')) {
        if (unlockFails) throw new Error('Unlock failed');
        return { rows: [{ unlocked: true }] };
      }

      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK' || normalized.startsWith('SELECT PG_ADVISORY_')) {
        return { rows: [] };
      }

      if (normalized.startsWith('SELECT ID, BOOKING_ID, EVENT_TYPE, RECIPIENT_EMAIL')) {
        return { rows: state.status === 'queued' ? [{ ...state }] : [] };
      }

      if (normalized.startsWith('UPDATE NOTIFICATIONS SET ATTEMPTS')) {
        state.attempts = params[1];
        state.last_error = null;
        return { rows: [] };
      }

      if (normalized.startsWith("UPDATE NOTIFICATIONS SET STATUS = 'SENT'")) {
        state.status = 'sent';
        state.provider_message_id = params[1];
        state.sent_at = new Date();
        state.last_error = null;
        return { rows: [] };
      }

      if (normalized.startsWith('UPDATE NOTIFICATIONS SET STATUS = $2')) {
        state.status = params[1];
        state.last_error = params[2];
        return { rows: [] };
      }

      throw new Error('Unexpected SQL in fake DB: ' + normalized);
    },
    release: jest.fn(),
  };

  return {
    state,
    client,
    connect: jest.fn(async () => client),
    query: jest.fn(async () => ({ rows: [{ id: state.id }] })),
  };
}

describe('Notification delivery service', () => {
  test('marks a notification as sent after successful delivery', async () => {
    const db = createFakeDb({
      id: 41, booking_id: 99, recipient_email: 'delivered@resend.dev',
      subject: 'Booking confirmed', body_text: 'Test notification',
      status: 'queued', attempts: 0, notification_key: '99:booking_confirmed:test',
    });

    const sendFn = jest.fn().mockResolvedValue({ providerMessageId: 'email-123' });

    const result = await processNotification(41, { db, sendFn, maxAttempts: 3 });

    expect(result).toMatchObject({
      status: 'sent', notificationId: 41, attempts: 1, providerMessageId: 'email-123',
    });
    expect(db.state.status).toBe('sent');
    expect(db.state.attempts).toBe(1);
    expect(db.state.provider_message_id).toBe('email-123');
    expect(sendFn).toHaveBeenCalledTimes(1);
  });

  test('requeues a failed notification while retry attempts remain', async () => {
    const db = createFakeDb({
      id: 42, booking_id: 100, recipient_email: 'someone@example.com',
      subject: 'Booking confirmed', body_text: 'Test notification',
      status: 'queued', attempts: 1, notification_key: '100:booking_confirmed:test',
    });

    const sendFn = jest.fn().mockRejectedValue(new Error('Temporary provider failure'));
    const result = await processNotification(42, { db, sendFn, maxAttempts: 3 });

    expect(result).toMatchObject({
      status: 'queued', notificationId: 42, attempts: 2, error: 'Temporary provider failure',
    });
    expect(db.state.status).toBe('queued');
    expect(db.state.attempts).toBe(2);
    expect(db.state.last_error).toBe('Temporary provider failure');
  });

  test('marks a notification failed on the final attempt', async () => {
    const db = createFakeDb({
      id: 43, booking_id: 101, recipient_email: 'someone@example.com',
      subject: 'Booking confirmed', body_text: 'Test notification',
      status: 'queued', attempts: 2, notification_key: '101:booking_confirmed:test',
    });

    const sendFn = jest.fn().mockRejectedValue(new Error('Permanent provider failure'));
    const result = await processNotification(43, { db, sendFn, maxAttempts: 3 });

    expect(result).toMatchObject({
      status: 'failed', notificationId: 43, attempts: 3, error: 'Permanent provider failure',
    });
    expect(db.state.status).toBe('failed');
    expect(db.state.attempts).toBe(3);
  });

  test('skips a notification that is no longer queued', async () => {
    const db = createFakeDb({
      id: 44, booking_id: 102, recipient_email: 'someone@example.com',
      subject: 'Already sent', body_text: 'Test notification',
      status: 'sent', attempts: 1, notification_key: '102:booking_confirmed:test',
    });

    const sendFn = jest.fn();
    const result = await processNotification(44, { db, sendFn });

    expect(result).toEqual({ status: 'skipped', notificationId: 44 });
    expect(sendFn).not.toHaveBeenCalled();
  });

  test('batch processor processes queued ids in order', async () => {
    const dbById = {
      1: createFakeDb({
        id: 1, booking_id: 201, recipient_email: 'one@example.com',
        subject: 'One', body_text: 'One', status: 'queued', attempts: 0,
        notification_key: '201:booking_confirmed:1',
      }),
      2: createFakeDb({
        id: 2, booking_id: 202, recipient_email: 'two@example.com',
        subject: 'Two', body_text: 'Two', status: 'queued', attempts: 0,
        notification_key: '202:booking_confirmed:2',
      }),
    };

    const processed = [];
    const db = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 1 }, { id: 2 }] }),
      connect: jest.fn(async () => dbById[processed.length + 1].connect()),
    };

    const sendFn = jest.fn(async (notification) => {
      processed.push(notification.id);
      return { providerMessageId: 'email-' + notification.id };
    });

    const result = await processQueuedNotifications({
      db, batchSize: 10, maxAttempts: 3, sendFn,
    });

    expect(result).toHaveLength(2);
    expect(processed).toEqual([1, 2]);
    expect(result.every((item) => item.status === 'sent')).toBe(true);
    expect(sendFn).toHaveBeenCalledTimes(2);
  });
});
test('discards pooled connection if the advisory lock cannot be released', async () => {
  const db = createFakeDb({ id: 45, status: 'queued', attempts: 0 }, { unlockFails: true });
  const result = await processNotification(45, { db, sendFn: async () => ({ providerMessageId: 'fake-id' }) });
  expect(result.status).toBe('sent');
  expect(db.client.release).toHaveBeenCalledWith(true);
});
