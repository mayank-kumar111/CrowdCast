'use strict';

jest.mock('../src/db/pool', () => ({
  query: jest.fn(), getClient: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const db = require('../src/db/pool');
const { requireBookingManagement } = require('../src/middleware/bookingManagementAuth');
const { createBookingManagementToken } = require('../src/utils/bookingManagementToken');

const ORIGINAL_SECRET = process.env.BOOKING_MANAGEMENT_SECRET;
const SECRET = 'test-only-booking-management-secret-32-bytes-minimum';
const BOOKING = { id: 42, booking_ref: 'SE-261017-A1B2', management_version: 3, location_id: '9007199254740993' };

function createApp() {
  const app = express();
  app.get('/api/bookings/:ref', requireBookingManagement, (req, res) => {
    res.json({ success: true, booking: req.bookingManagement });
  });
  return app;
}

beforeEach(() => {
  process.env.BOOKING_MANAGEMENT_SECRET = SECRET;
  db.query.mockReset();
  db.query.mockResolvedValue({ rows: [BOOKING] });
  db.getClient.mockResolvedValue({ release: jest.fn(), query: (sql, params) => {
    if (sql.startsWith('SELECT id::text AS id FROM locations')) return Promise.resolve({rows:[{id:BOOKING.location_id}]});
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql) || sql.startsWith('SELECT set_config')) return Promise.resolve({rows:[]});
    return db.query(sql, params);
  }});
});

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.BOOKING_MANAGEMENT_SECRET;
  else process.env.BOOKING_MANAGEMENT_SECRET = ORIGINAL_SECRET;
});

describe('booking management authorization middleware', () => {
  const makeToken = (overrides = {}) => createBookingManagementToken({
    bookingId: BOOKING.id,
    bookingRef: BOOKING.booking_ref,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    version: BOOKING.management_version,
    notificationId: 123,
    ...overrides,
  });

  test('does not reveal a booking when the management token is missing', async () => {
    const response = await request(createApp()).get('/api/bookings/SE-261017-A1B2');

    expect(response.status).toBe(401);
    expect(response.body.message).toMatch(/secure booking management link/i);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('allows a valid token for the matching booking', async () => {
    const response = await request(createApp())
      .get('/api/bookings/se-261017-a1b2')
      .set('X-Booking-Management-Token', makeToken());

    expect(response.status).toBe(200);
    expect(response.body.booking.bookingId).toBe(42);
    expect(response.body.booking.version).toBe(3);
    expect(response.body.booking.locationId).toBe(BOOKING.location_id);
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('AND location_id = CASE WHEN COALESCE'), ['SE-261017-A1B2', null]);
  });

  test('rejects a token signed for a different booking', async () => {
    const token = makeToken({ bookingId: 99, bookingRef: 'SE-261017-C3D4' });
    const response = await request(createApp())
      .get('/api/bookings/SE-261017-A1B2')
      .set('X-Booking-Management-Token', token);

    expect(response.status).toBe(403);
    expect(response.body.message).toMatch(/invalid or expired/i);
  });

  test('rejects a link issued for an older booking version', async () => {
    const token = makeToken({ version: BOOKING.management_version - 1 });
    const response = await request(createApp())
      .get('/api/bookings/SE-261017-A1B2')
      .set('X-Booking-Management-Token', token);

    expect(response.status).toBe(403);
  });

  test('returns a safe unavailable response when the signing secret is not configured', async () => {
    process.env.BOOKING_MANAGEMENT_SECRET = 'short';

    const response = await request(createApp())
      .get('/api/bookings/SE-261017-A1B2')
      .set('X-Booking-Management-Token', 'anything');

    expect(response.status).toBe(503);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('does not distinguish an unknown reference from an invalid token', async () => {
    db.query.mockResolvedValue({ rows: [] });
    const response = await request(createApp())
      .get('/api/bookings/SE-261017-A1B2')
      .set('X-Booking-Management-Token', makeToken());

    expect(response.status).toBe(403);
    expect(response.body.message).toMatch(/invalid or expired/i);
  });
});
