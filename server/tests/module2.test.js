'use strict';

// Module 4 authentication is covered separately; business-flow tests use a mocked staff identity.
jest.mock('../src/middleware/auth', () => ({
  requireStaffAccess: (req, res, next) => next(),
  requireAdminAccess: (req, res, next) => next(),
  requireClerkAuth: (req, res, next) => next(),
}));

require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const request = require('supertest');
const app = require('../server');
const { pool } = require('../src/db/pool');

jest.setTimeout(30000);

let slotId;
let bookingRef;

beforeAll(async () => {
  const slot = await request(app).post('/api/slots').send({
    date: '2099-12-02', start_time: '10:00', end_time: '11:00', capacity: 20,
  });
  slotId = slot.body.data.id;

  const booking = await request(app).post('/api/visitors').send({
    full_name: 'Module 2 Test',
    email: 'module2@test.scienceexpress',
    mobile: '9876543210',
    age_group: 'adult',
    city: 'Jaipur',
    slot_id: slotId,
    visitor_count: 4,
  });
  bookingRef = booking.body.data.booking.booking_ref;
});

afterAll(async () => {
  await pool.query('DELETE FROM visit_events WHERE booking_id IN (SELECT id FROM bookings WHERE slot_id = $1)', [slotId]);
  await pool.query('DELETE FROM bookings WHERE slot_id = $1', [slotId]);
  await pool.query("DELETE FROM visitors WHERE email = 'module2@test.scienceexpress'");
  await pool.query("DELETE FROM slots WHERE date = '2099-12-02'");
  await pool.end();
});

test('concurrent entry scans check a booking in exactly once', async () => {
  const responses = await Promise.all([1, 2].map(() =>
    request(app).post('/api/visit-events').send({
      booking_ref: bookingRef, event_type: 'entry', source: 'scanner',
    })
  ));
  expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
  const res = responses.find(r => r.status === 201);
  expect(res.body.data.event_type).toBe('entry');
  expect(res.body.data.visitor_count).toBe(4);
});

test('prevents duplicate entry', async () => {
  const res = await request(app).post('/api/visit-events').send({
    booking_ref: bookingRef, event_type: 'entry',
  });
  expect(res.status).toBe(409);
});

test('reports live crowd', async () => {
  const res = await request(app).get('/api/visit-events/crowd?date=2099-12-02');
  expect(res.status).toBe(200);
  expect(res.body.data.current_crowd).toBe(4);
  expect(res.body.data.active_bookings).toBe(1);
  expect(res.body.data.slots[0].live_count).toBe(4);
});

test('does not count visits from non-current slot dates in current crowd', async () => {
  const res = await request(app).get('/api/visit-events/crowd');
  expect(res.status).toBe(200);
  expect(res.body.data.slots.some((slot) => slot.id === slotId)).toBe(false);
});

test('concurrent exit scans complete the booking exactly once', async () => {
  const responses = await Promise.all([1, 2].map(() =>
    request(app).post('/api/visit-events').send({
      booking_ref: bookingRef, event_type: 'exit',
    })
  ));
  expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
  const res = responses.find(r => r.status === 201);
  expect(res.body.data.event_type).toBe('exit');

  const completed = await pool.query(
    'SELECT status, management_version FROM bookings WHERE booking_ref = $1',
    [bookingRef]
  );
  expect(completed.rows[0].status).toBe('completed');
  expect(Number(completed.rows[0].management_version)).toBe(2);
});

test('prevents exit before a new entry', async () => {
  const res = await request(app).post('/api/visit-events').send({
    booking_ref: bookingRef, event_type: 'exit',
  });
  expect(res.status).toBe(409);
});
