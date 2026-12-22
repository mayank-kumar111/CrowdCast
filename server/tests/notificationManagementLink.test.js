'use strict';

jest.mock('../src/db/pool', () => ({
  pool: { query: jest.fn(), connect: jest.fn() },
}));

const { pool } = require('../src/db/pool');
const {
  appendBookingManagementLink,
} = require('../src/services/notificationDeliveryService');
const {
  verifyBookingManagementToken,
} = require('../src/utils/bookingManagementToken');

const ORIGINAL_SECRET = process.env.BOOKING_MANAGEMENT_SECRET;
const ORIGINAL_CLIENT_URL = process.env.CLIENT_URL;
const SECRET = 'test-only-booking-management-secret-32-bytes-minimum';

beforeEach(() => {
  process.env.BOOKING_MANAGEMENT_SECRET = SECRET;
  process.env.CLIENT_URL = 'https://crowdcast.example';
  pool.query.mockReset();
  pool.connect.mockResolvedValue({release:jest.fn(),query:(sql,params)=>{
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql) || sql.startsWith('SELECT set_config')) return Promise.resolve({rows:[]});
    return pool.query(sql,params);
  }});
});

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.BOOKING_MANAGEMENT_SECRET;
  else process.env.BOOKING_MANAGEMENT_SECRET = ORIGINAL_SECRET;
  if (ORIGINAL_CLIENT_URL === undefined) delete process.env.CLIENT_URL;
  else process.env.CLIENT_URL = ORIGINAL_CLIENT_URL;
});

describe('notification management links', () => {
  const booking = {
    id: 99,
    booking_ref: 'SE-991201-A1B2',
    management_version: 1,
    status: 'confirmed',
    slot_date: '2099-12-01',
    slot_end_time: '11:00:00',
  };

  test('adds a signed token in a URL fragment without changing the outbox body', async () => {
    pool.query.mockResolvedValue({ rows: [booking] });
    const notification = {
      id: '481',
      booking_id: 99, location_id: '9007199254740993',
      event_type: 'booking_confirmed',
      body_text: 'Your booking is confirmed.',
    };

    const body = await appendBookingManagementLink(notification);

    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining("b.location_id = $2"), [99, notification.location_id]);
    expect(body).toContain(notification.body_text);
    expect(body).toContain('Secure booking management link');
    expect(notification.body_text).not.toContain('managementToken');

    const urlText = body.match(/https:\/\/crowdcast\.example\/my-booking#[^\s]+/)?.[0];
    expect(urlText).toBeTruthy();

    const url = new URL(urlText);
    expect(url.search).toBe('');
    const fragment = new URLSearchParams(url.hash.slice(1));
    expect(fragment.get('bookingRef')).toBe(booking.booking_ref);

    const token = fragment.get('managementToken');
    expect(token).toBeTruthy();
    const expiresAt = Number(token.split('.')[0]);
    expect(verifyBookingManagementToken(token, {
      bookingId: booking.id,
      bookingRef: booking.booking_ref,
      version: booking.management_version,
      nowSeconds: Math.floor(Date.now() / 1000),
    })).toBe(true);
    expect(expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  test('does not mint a token for an absent or out-of-scope booking', async () => {
    const notification = { id: '484', booking_id: 99, event_type: 'booking_confirmed', body_text: 'Fixture' };
    await expect(appendBookingManagementLink(notification)).resolves.toBe('Fixture');
    expect(pool.query).not.toHaveBeenCalled();
    pool.query.mockResolvedValue({ rows: [] });
    await expect(appendBookingManagementLink({ ...notification, location_id: '9007199254740993' })).resolves.toBe('Fixture');
  });

  test('does not add a management link for a cancelled or completed booking', async () => {
    pool.query.mockResolvedValue({ rows: [{ ...booking, status: 'cancelled' }] });
    const notification = {
      id: '482',
      booking_id: 99, location_id: '9007199254740993',
      event_type: 'booking_confirmed',
      body_text: 'Your booking was cancelled.',
    };

    await expect(appendBookingManagementLink(notification)).resolves.toBe(notification.body_text);
  });

  test('does not add a management link after the visit link expiry window', async () => {
    pool.query.mockResolvedValue({
      rows: [{ ...booking, slot_date: '2020-01-01', slot_end_time: '11:00:00' }],
    });
    const notification = {
      id: '483',
      booking_id: 99, location_id: '9007199254740993',
      event_type: 'booking_management_link',
      body_text: 'You requested a link.',
    };

    await expect(appendBookingManagementLink(notification)).resolves.toBe(notification.body_text);
  });
});
