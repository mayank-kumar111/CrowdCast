'use strict';

const { EVENT_CONFIG, requeueFailedNotification } = require('../src/services/notificationService');

function createFakeDb({ status = 'failed', exists = true, review = false, claim = null } = {}) {
  const state = {
    status,
    attempts: 3,
    last_error: 'Provider failure',
    provider_message_id: 'provider-123',
    sent_at: new Date('2026-10-09T10:00:00.000Z'),
  };

  const client = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim().toUpperCase();

      if (normalized.startsWith('SELECT ID::TEXT AS ID FROM LOCATIONS')) return {rows:[{id:'1'}]};
      if (normalized.startsWith('SELECT SET_CONFIG')) return {rows:[]};
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        return { rows: [] };
      }

      if (normalized.startsWith('SELECT ID, STATUS, DELIVERY_REVIEW_REQUIRED, DELIVERY_CLAIM_TOKEN FROM NOTIFICATIONS')) {
        return {
          rows: exists ? [{ id: params[0], status: state.status, delivery_review_required: review, delivery_claim_token: claim }] : [],
        };
      }

      if (normalized.startsWith('UPDATE NOTIFICATIONS SET STATUS')) {
        state.status = 'queued';
        state.attempts = 0;
        state.last_error = null;
        state.provider_message_id = null;
        state.sent_at = null;

        return {
          rows: [{
            id: params[0],
            booking_id: 55,
            event_type: 'booking_confirmed',
            recipient_email: 'test@example.com',
            subject: 'Booking confirmed',
            status: state.status,
            attempts: state.attempts,
            created_at: new Date('2026-10-09T09:00:00.000Z'),
            updated_at: new Date('2026-10-09T10:05:00.000Z'),
          }],
        };
      }

      throw new Error('Unexpected SQL in fake DB: ' + normalized);
    },
    release: jest.fn(),
  };

  return {
    state,
    connect: jest.fn(async () => client),
  };
}

describe('Notification requeue service', () => {
  test('requeues a failed notification and resets the delivery attempt window', async () => {
    const db = createFakeDb();

    const result = await requeueFailedNotification(db, 55);

    expect(result.notification).toMatchObject({
      id: 55,
      status: 'queued',
      attempts: 0,
    });
    expect(db.state.status).toBe('queued');
    expect(db.state.attempts).toBe(0);
    expect(db.state.last_error).toBeNull();
    expect(db.state.provider_message_id).toBeNull();
    expect(db.state.sent_at).toBeNull();
  });

  test('supports the project database adapter getClient interface', async () => {
    const fakePool = createFakeDb();
    const dbAdapter = { getClient: fakePool.connect };

    const result = await requeueFailedNotification(dbAdapter, 55);

    expect(result.notification).toMatchObject({
      id: 55,
      status: 'queued',
      attempts: 0,
    });
    expect(fakePool.state.status).toBe('queued');
  });

  test('returns notFound for an unknown notification', async () => {
    const db = createFakeDb({ exists: false });

    await expect(requeueFailedNotification(db, 999)).resolves.toEqual({
      notFound: true,
    });
  });

  test('does not requeue a notification that is not failed', async () => {
    const db = createFakeDb({ status: 'sent' });

    await expect(requeueFailedNotification(db, 55)).resolves.toEqual({
      invalidStatus: 'sent',
    });
    expect(db.state.status).toBe('sent');
    expect(db.state.attempts).toBe(3);
  });
});

test.each([{review:true},{claim:'active-claim',status:'queued'}])('blocks requeue of unresolved delivery %j', async options => {
  const db = createFakeDb(options);
  await expect(requeueFailedNotification(db,55)).resolves.toEqual({reviewRequired:true});
  expect(db.state.attempts).toBe(3);
});

// Pure template tests; no provider calls or database mutations.
test.each(Object.keys(EVENT_CONFIG))('new %s messages retain venue and carry product branding', event => {
  const booking = { venue_name: 'Example Museum', booking_ref: 'TEST001',
    confirmation_code: 'CODE001', slot_date: '2026-12-28', slot_start_time: '09:00',
    slot_end_time: '10:00', visitor_count: 2 };
  const config = EVENT_CONFIG[event];
  expect(config.subject(booking)).toContain('Example Museum');
  expect(config.message(booking)).toContain('Example Museum');
  expect(config.message(booking)).toContain('TEST001');
  expect(config.message(booking)).toMatch(/— VenueDrishti$/);
});
