'use strict';

jest.mock('@clerk/express', () => ({
  getAuth: jest.fn(),
  clerkMiddleware: () => (req, res, next) => next(),
}));

const request = require('supertest');
const express = require('express');
const { randomUUID } = require('crypto');
const { getAuth } = require('@clerk/express');
const { pool } = require('../src/db/pool');
const { requireStaffAccess } = require('../src/middleware/auth');
const app = require('../server');

const key = randomUUID();
const orgId = 'org_test_' + key;
const visitorEmail = key + '@example.invalid';
let legacyId;
let draftId;
let slotId;
let visitorId;
let schoolId;
let bookingId;
let scanId;
let notificationId;
let priorOrg;
const priorFlag = process.env.TENANT_CONTEXT_ENFORCED;
const priorSecret = process.env.CLERK_SECRET_KEY;
const identity = (org, role = 'org:admin') => ({
  isAuthenticated: true,
  userId: 'user_test_' + key,
  orgId: org,
  has: ({ role: requested }) => requested === role,
});

beforeAll(async () => {
  const prior = (await pool.query("SELECT id, clerk_organization_id FROM locations WHERE slug = 'science-express'")).rows[0];
  legacyId = prior.id;
  priorOrg = prior.clerk_organization_id;
  // Tests must run on a disposable database. Restore the original mapping.
  await pool.query('UPDATE locations SET clerk_organization_id = $1 WHERE id = $2', [orgId, legacyId]);
  draftId = (await pool.query(
    "INSERT INTO locations(slug,name,city,country_code,created_by_clerk_user_id) VALUES ($1,'Fixture','Test','IN','test-only') RETURNING id",
    ['tenant-test-' + key]
  )).rows[0].id;

  slotId = (await pool.query(
    "INSERT INTO slots(date,start_time,end_time,capacity) VALUES ('2099-11-30','04:00','04:30',100) RETURNING id"
  )).rows[0].id;
  visitorId = (await pool.query(
    "INSERT INTO visitors(full_name,email,mobile,city) VALUES ('Fixture',$1,'1234567890','Test') RETURNING id", [visitorEmail]
  )).rows[0].id;
  schoolId = (await pool.query(
    "INSERT INTO school_groups(coordinator_name,school_name,school_email,school_phone,city,student_count) VALUES ('Test','Test',$1,'1234567890','Test',1) RETURNING id", [visitorEmail]
  )).rows[0].id;
  bookingId = (await pool.query(
    "INSERT INTO bookings(booking_ref,booking_type,visitor_id,slot_id,visitor_count) VALUES ($1,'individual',$2,$3,1) RETURNING id",
    ['TN-' + key.slice(0, 12), visitorId, slotId]
  )).rows[0].id;
  scanId = (await pool.query(
    "INSERT INTO visit_events(booking_id,event_type,visitor_count) VALUES ($1,'entry',1) RETURNING id", [bookingId]
  )).rows[0].id;
  notificationId = (await pool.query(
    "INSERT INTO notifications(booking_id,event_type,subject,body_text,notification_key) VALUES ($1,'booking_confirmed','Test','Test',$2) RETURNING id",
    [bookingId, 'tenant-test-' + key]
  )).rows[0].id;
});

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = 'test-only-key';
  process.env.TENANT_CONTEXT_ENFORCED = 'true';
  getAuth.mockReturnValue(identity(orgId));
});

afterAll(async () => {
  try {
    await pool.query('DELETE FROM notifications WHERE id = $1', [notificationId]);
    await pool.query('DELETE FROM visit_events WHERE id = $1', [scanId]);
    await pool.query('DELETE FROM bookings WHERE id = $1', [bookingId]);
    await pool.query('DELETE FROM visitors WHERE id = $1', [visitorId]);
    await pool.query('DELETE FROM school_groups WHERE id = $1', [schoolId]);
    await pool.query('DELETE FROM slots WHERE id = $1', [slotId]);
    await pool.query('DELETE FROM locations WHERE id = $1', [draftId]);
    await pool.query('UPDATE locations SET clerk_organization_id = $1 WHERE id = $2', [priorOrg, legacyId]);
  } finally {
    if (priorFlag === undefined) delete process.env.TENANT_CONTEXT_ENFORCED;
    else process.env.TENANT_CONTEXT_ENFORCED = priorFlag;
    if (priorSecret === undefined) delete process.env.CLERK_SECRET_KEY;
    else process.env.CLERK_SECRET_KEY = priorSecret;
    await pool.end();
  }
});

test('old writers default to the same legacy location in all six operational tables', async () => {
  const records = [['slots', slotId], ['visitors', visitorId], ['school_groups', schoolId],
    ['bookings', bookingId], ['visit_events', scanId], ['notifications', notificationId]];
  for (const [table, id] of records) {
    const { rows } = await pool.query('SELECT location_id FROM ' + table + ' WHERE id = $1', [id]);
    expect(rows[0].location_id).toBe(legacyId);
    await expect(pool.query('UPDATE ' + table + ' SET location_id = $1 WHERE id = $2', [draftId, id]))
      .rejects.toMatchObject({ code: '23514' });
    await expect(pool.query('UPDATE ' + table + ' SET location_id = NULL WHERE id = $1', [id]))
      .rejects.toMatchObject({ code: '23502' });
  }
});

test('cannot create operational records for a draft or bind a draft organization', async () => {
  await expect(pool.query(
    "INSERT INTO slots(date,start_time,end_time,capacity,location_id) VALUES ('2099-11-30','05:00','05:30',100,$1)", [draftId]
  )).rejects.toMatchObject({ code: '23514' });
  await expect(pool.query('UPDATE locations SET clerk_organization_id = $1 WHERE id = $2', ['org_draft_' + key, draftId]))
    .rejects.toMatchObject({ code: '23514' });
});

test('mapped admin can use existing notifications endpoint; unmapped admin cannot', async () => {
  expect((await request(app).get('/api/notifications/stats')).status).toBe(200);
  getAuth.mockReturnValue(identity('org_unmapped_' + key));
  expect((await request(app).get('/api/notifications/stats').set('X-Location-Id', legacyId)).status).toBe(403);
});

test('mapped staff receives immutable trusted request context without client-provided location', async () => {
  getAuth.mockReturnValue(identity(orgId, 'org:member'));
  const probe = express();
  probe.get('/probe', requireStaffAccess, (req,res) => res.json({
    tenant: req.tenant, immutable: Object.isFrozen(req.tenant),
  }));
  const result = await request(probe).get('/probe').set('X-Location-Id', draftId);
  expect(result.status).toBe(200);
  expect(result.body).toEqual({
    tenant: { locationId: legacyId, slug: 'science-express', organizationId: orgId }, immutable: true,
  });
  expect((await request(app).get('/api/notifications/stats')).status).toBe(403);
});

test('missing mapping denies even formerly mapped admin', async () => {
  await pool.query('UPDATE locations SET clerk_organization_id = NULL WHERE id = $1', [legacyId]);
  try {
    expect((await request(app).get('/api/notifications/stats')).status).toBe(403);
  } finally {
    await pool.query('UPDATE locations SET clerk_organization_id = $1 WHERE id = $2', [orgId, legacyId]);
  }
});

test('invalid flag fails closed, while explicit compatibility mode remains legacy-only', async () => {
  process.env.TENANT_CONTEXT_ENFORCED = 'typo';
  expect((await request(app).get('/api/notifications/stats')).status).toBe(503);
  process.env.TENANT_CONTEXT_ENFORCED = 'false';
  getAuth.mockReturnValue(identity('org_unmapped_' + key));
  expect((await request(app).get('/api/notifications/stats')).status).toBe(200);
  // Even compatibility mode cannot populate draft location data.
  await expect(pool.query('UPDATE slots SET location_id = $1 WHERE id = $2', [draftId, slotId]))
    .rejects.toMatchObject({ code: '23514' });
});
