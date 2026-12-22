'use strict';

const {
  processNotification,
  processQueuedNotifications,
} = require('../src/services/notificationDeliveryService');

function fakeClient(query) {
  return {release:jest.fn(),query:async (sql,params) => {
    if (sql.startsWith('SELECT id::text AS id FROM locations')) return {rows:[{id:'9007199254740993'}]};
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql) || sql.startsWith('SELECT set_config')) return {rows:[]};
    return query(sql,params);
  }};
}
function createFakeDb(notification, { finalizeFails = false } = {}) {
  const state = { location_id: '9007199254740993', ...notification };
  const query = jest.fn(async (sql, params = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim().toUpperCase();
    if (normalized.startsWith('UPDATE NOTIFICATIONS SET DELIVERY_CLAIM_TOKEN')) {
      if (state.status !== 'queued' || state.delivery_claim_token) return { rows: [] };
      state.delivery_claim_token = params[1];
      state.attempts++;
      return { rows: [{ ...state }] };
    }
    if (normalized.startsWith("UPDATE NOTIFICATIONS SET STATUS = 'SENT'")) {
      if (finalizeFails) throw new Error('Database unavailable');
      expect(params[3]).toBe(state.delivery_claim_token);
      state.status = 'sent'; state.provider_message_id = params[1];
      state.delivery_claim_token = null;
      return { rows: [{ id: state.id }] };
    }
    if (normalized.startsWith('UPDATE NOTIFICATIONS SET STATUS = $2')) {
      expect(params[4]).toBe(state.delivery_claim_token);
      state.status = params[1]; state.last_error = params[2];
      state.delivery_review_required = !params[5];
      if (params[5]) state.delivery_claim_token = null;
      return { rows: [{id: state.id}] };
    }
    throw new Error('Unexpected SQL: ' + normalized);
  });
  return { state, query, connect: async () => fakeClient(query) };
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

    const sendFn = jest.fn().mockRejectedValue(Object.assign(new Error('Temporary provider failure'), {deliveryRejected:true}));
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

    const sendFn = jest.fn().mockRejectedValue(Object.assign(new Error('Permanent provider failure'), {deliveryRejected:true}));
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
      query: jest.fn(async (sql, params) => {
        if (sql.startsWith('SELECT id')) return { rows: [{id:1},{id:2}] };
        if (sql.includes('INTERVAL')) return { rows: [] };
        return dbById[params[0]].query(sql, params);
      }),
    };

    db.connect = async () => fakeClient(db.query);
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
test('database failure after provider success keeps claim and prevents duplicate send', async () => {
  const db = createFakeDb({ id: 45, status: 'queued', attempts: 0 }, { finalizeFails: true });
  const sendFn = jest.fn().mockResolvedValue({providerMessageId:'fixture-id'});
  await expect(processNotification(45, {db,sendFn})).rejects.toThrow('Database unavailable');
  expect(await processNotification(45, {db,sendFn})).toMatchObject({status:'skipped'});
  expect(sendFn).toHaveBeenCalledTimes(1);
});

test('ambiguous failure is quarantined without leaking provider error', async () => {
  const db = createFakeDb({ id: 46, status: 'queued', attempts: 0 });
  const sendFn = jest.fn().mockRejectedValue(new Error('sensitive upstream response'));
  expect(await processNotification(46, {db,sendFn})).toMatchObject({status:'failed'});
  expect(db.state.delivery_review_required).toBe(true);
  expect(db.state.last_error).not.toContain('sensitive');
  expect(await processNotification(46, {db,sendFn})).toMatchObject({status:'skipped'});
  expect(sendFn).toHaveBeenCalledTimes(1);
});
