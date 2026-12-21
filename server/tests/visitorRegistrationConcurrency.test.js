'use strict';

// Deterministic unique booking identifiers keep this test focused on the
// database concurrency invariant rather than random booking-reference collisions.
jest.mock('../src/utils/codeGenerator', () => {
  let sequence = 0;
  return {
    generateBookingRef: () => `SE-991229-${(sequence++).toString(16).padStart(4, '0')}`,
    generateConfirmationCode: () => `VRACE${String(sequence).padStart(5, '0')}`,
  };
});

const { randomUUID } = require('crypto');
const db = require('../src/db/pool');
const { registerVisitor } = require('../src/services/registrationService');

const email = randomUUID() + '@example.invalid';
let slotId;
beforeAll(async () => {
  const { rows } = await db.query(
    "INSERT INTO slots(date,start_time,end_time,capacity) VALUES ('2099-12-29','03:00','04:00',10) RETURNING id"
  );
  slotId = rows[0].id;
});
afterAll(async () => {
  try {
    await db.query('DELETE FROM notifications WHERE booking_id IN (SELECT id FROM bookings WHERE slot_id = $1)', [slotId]);
    await db.query('DELETE FROM bookings WHERE slot_id = $1', [slotId]);
    await db.query('DELETE FROM visitors WHERE email = $1', [email]);
    await db.query('DELETE FROM slots WHERE id = $1', [slotId]);
  } finally { await db.pool.end(); }
});

test('simultaneous same-email registrations share one profile and reserve only confirmed capacity', async () => {
  const profile = { full_name: 'Concurrent Visitor', email, mobile: '9876543210', city: 'Test' };
  const results = await Promise.allSettled(Array.from({ length: 5 }, () =>
    registerVisitor(profile, { slot_id: slotId, visitor_count: 3 })
  ));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(3);
  expect(results.filter(r => r.status === 'rejected').map(r => r.reason.statusCode)).toEqual([409,409]);
  expect((await db.query('SELECT count(*)::int AS n FROM visitors WHERE email = $1', [email])).rows[0].n).toBe(1);
  const { rows } = await db.query('SELECT count(*)::int AS n, count(DISTINCT visitor_id)::int AS owners FROM bookings WHERE slot_id = $1', [slotId]);
  expect(rows[0]).toEqual({ n: 3, owners: 1 });
  expect((await db.query('SELECT booked_count FROM slots WHERE id = $1', [slotId])).rows[0].booked_count).toBe(9);
});
