'use strict';

jest.mock('@clerk/express', () => ({
  getAuth: jest.fn(),
  clerkMiddleware: () => (req, res, next) => next(),
}));

// Explicitly test-only simulated mapping. Real middleware is used by all
// other tests and continues to deny this draft organization in production.
let mockRehearsal = false;
jest.mock('../src/middleware/tenantContext', () => {
  const real = jest.requireActual('../src/middleware/tenantContext');
  return { ...real, requireLegacyTenantWhenEnabled: (req, res, next) => {
    if (mockRehearsal && req.clerkAuth?.orgId === 'org_b') {
      req.tenant = Object.freeze({locationId:'9007199254740995',slug:'venue-b',organizationId:'org_b'});
      return next();
    }
    return real.requireLegacyTenantWhenEnabled(req,res,next);
  }};
});

const request = require('supertest');
const db = require('../src/db/pool');
const { getAuth } = require('@clerk/express');
const app = require('../server');
const slots = require('../src/services/slotService');
const notifications = require('../src/services/notificationService');
const { withTenantTransaction } = require('../src/db/transaction');

const A = '9007199254740993';
const B = '9007199254740995';
const originalFlag = process.env.TENANT_CONTEXT_ENFORCED;
const originalSecret = process.env.CLERK_SECRET_KEY;
let client;
const identity = (orgId, role = 'org:admin') => ({
  isAuthenticated: true, userId: 'fixture-user', orgId,
  has: ({ role: requested }) => requested === role,
});

beforeAll(async () => {
  client = await db.pool.connect();
  // Temporary tables shadow the real tables only on this dedicated connection.
  // Deliberately omit the legacy-only CHECK in these test fixtures, never in
  // the real schema. No existing rows, mappings or constraints are modified.
  for (const name of ['locations', 'slots', 'bookings', 'notifications', 'visitors', 'school_groups']) {
    await client.query(`CREATE TEMP TABLE ${name} (LIKE public.${name} INCLUDING DEFAULTS)`);
  }
  await client.query("ALTER TABLE slots ALTER COLUMN id SET DEFAULT 103");
  await client.query("ALTER TABLE notifications ALTER COLUMN id SET DEFAULT 304");
  await client.query("CREATE UNIQUE INDEX ON notifications(notification_key)");
  await client.query("INSERT INTO locations(id,slug,name,status,clerk_organization_id) VALUES ($1,'science-express','Legacy','legacy','org_a'),($2,'venue-b','Other','draft',NULL)", [A, B]);
  await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (101,'2099-01-01','10:00','11:00',10,$1),(102,'2099-01-01','11:00','12:00',10,$2)", [A, B]);
  await client.query("INSERT INTO bookings(id,booking_ref,booking_type,slot_id,visitor_count,location_id) VALUES (201,'TEST-A','individual',101,1,$1),(202,'TEST-B','individual',102,1,$2)", [A, B]);
  await client.query(`INSERT INTO notifications(id,booking_id,event_type,recipient_email,subject,body_text,status,attempts,notification_key,provider_message_id,location_id)
    VALUES (301,201,'booking_confirmed','a@example.invalid','A','A','failed',3,'key-a','same-provider',$1),
           (302,202,'booking_confirmed','b@example.invalid','B','B','failed',3,'key-b','same-provider',$2),
           (303,202,'booking_confirmed','x@example.invalid','X','X','sent',1,'key-x',NULL,$1)`, [A, B]);
  await client.query("INSERT INTO visitors(id,full_name,email,mobile,city,location_id) VALUES (501,'Fixture A','a@example.invalid','1234567890','Test',$1),(502,'Fixture B','b@example.invalid','1234567890','Test',$2)", [A,B]);
  await client.query("UPDATE bookings SET visitor_id = CASE id WHEN 201 THEN 501 ELSE 502 END");
  jest.spyOn(db, 'query').mockImplementation((sql, params) => client.query(sql, params));
  jest.spyOn(db, 'getClient').mockImplementation(async () => ({
    query: (sql, params) => client.query(sql, params), release: () => {},
  }));
});

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = 'test-only-key';
  process.env.TENANT_CONTEXT_ENFORCED = 'true';
  getAuth.mockReturnValue(identity('org_a'));
});

afterAll(async () => {
  jest.restoreAllMocks();
  if (client) {
    // End the session to discard temp tables even if fixture setup failed.
    client.release(true);
  }
  if (originalFlag === undefined) delete process.env.TENANT_CONTEXT_ENFORCED;
  else process.env.TENANT_CONTEXT_ENFORCED = originalFlag;
  if (originalSecret === undefined) delete process.env.CLERK_SECRET_KEY;
  else process.env.CLERK_SECRET_KEY = originalSecret;
  await db.pool.end();
});

test('public slot reads are legacy-only regardless of location query/header', async () => {
  const res = await request(app).get('/api/slots?date=2099-01-01&locationId=' + B).set('X-Location-Id', B);
  expect(res.status).toBe(200);
  expect(res.body.data.map(row => row.id)).toEqual([101]);
  expect((await request(app).get('/api/slots/102')).status).toBe(404);
  expect((await slots.getSlotById(102, B)).id).toBe(102);
});

test('admin slot mutations derive scope from mapped Clerk organization, not body', async () => {
  const denied = await request(app).patch('/api/slots/102/status').send({ status: 'closed', location_id: B });
  expect(denied.status).toBe(404);
  const created = await request(app).post('/api/slots').send({
    date: '2099-01-02', start_time: '10:00', end_time: '11:00', capacity: 12, location_id: B,
  });
  expect(created.status).toBe(201);
  expect(created.body.data.location_id).toBe(A);
  expect((await slots.getSlotById(102, B)).status).toBe('available');
  expect((await slots.updateSlotStatus(101, 'closed', B))).toBeNull();
});

test('notification stats, provider filtering, pagination and booking join stay scoped', async () => {
  const res = await request(app).get('/api/notifications?providerMessageId=same-provider&locationId=' + B);
  expect(res.status).toBe(200);
  expect(res.body.data.map(row => row.id)).toEqual(['301']);
  const full = await request(app).get('/api/notifications');
  expect(full.body.data.find(row => row.id === '303').booking_ref).toBeNull();
  const stats = await request(app).get('/api/notifications/stats');
  expect(stats.body.data).toEqual({ total: 2, queued: 0, sent: 1, failed: 1 });
  expect(await notifications.getNotificationStats(db, B)).toEqual({ total: 1, queued: 0, sent: 0, failed: 1 });
  expect((await notifications.getNotificationOperationalHealth(db, B)).total).toBe(1);
});

test('a cross-location failed notification returns 404 and cannot be changed', async () => {
  const res = await request(app).post('/api/notifications/302/requeue').send({ locationId: B });
  expect(res.status).toBe(404);
  const own = await request(app).post('/api/notifications/301/requeue');
  expect(own.status).toBe(200);
  const rows = (await client.query('SELECT id,status,attempts,notification_key FROM notifications WHERE id IN (301,302) ORDER BY id')).rows;
  expect(rows).toEqual([
    { id: '301', status: 'queued', attempts: 0, notification_key: 'key-a' },
    { id: '302', status: 'failed', attempts: 3, notification_key: 'key-b' },
  ]);
});

test('unmapped org or staff cannot use admin routes even with forged scope', async () => {
  getAuth.mockReturnValue(identity('org_b'));
  expect((await request(app).get('/api/notifications').set('X-Location-Id', A)).status).toBe(403);
  expect((await request(app).patch('/api/slots/101/status').send({ status: 'closed' })).status).toBe(403);
  getAuth.mockReturnValue(identity('org_a', 'org:member'));
  expect((await request(app).post('/api/notifications/301/requeue')).status).toBe(403);
});

test('compatibility mode selects legacy rather than all locations', async () => {
  process.env.TENANT_CONTEXT_ENFORCED = 'false';
  getAuth.mockReturnValue(identity('org_unmapped'));
  const res = await request(app).get('/api/notifications?locationId=' + B);
  expect(res.status).toBe(200);
  expect(res.body.data.map(row => row.id).sort()).toEqual(['301', '303']);
});

test('enqueue derives location from booking and never joins a foreign recipient', async () => {
  const previous = process.env.NODE_ENV;
  // Bypass the test-only enqueue skip; this invokes SQL only, not the worker
  // or provider. Recipients are reserved .invalid addresses.
  process.env.NODE_ENV = 'development';
  const enqueue = (id,event,scope) => withTenantTransaction(scope, tx => notifications.queueBookingNotification(tx,id,event,scope));
  try {
    await expect(enqueue(202, 'booking_confirmed', A))
      .rejects.toThrow('Booking not found');
    await client.query('UPDATE bookings SET visitor_id = 502 WHERE id = 201');
    await expect(enqueue(201, 'booking_confirmed', A))
      .resolves.toMatchObject({ skipped: true });
    await client.query('UPDATE bookings SET visitor_id = 501 WHERE id = 201');
    const queued = await enqueue(201, 'booking_confirmed', A);
    expect(queued.queued).toBe(true);
    const { rows } = await client.query('SELECT location_id,recipient_email FROM notifications WHERE id = $1', [queued.notification.id]);
    expect(rows[0]).toEqual({ location_id: A, recipient_email: 'a@example.invalid' });
    await expect(enqueue(201, 'booking_confirmed', A))
      .resolves.toEqual({ duplicate: true });
  } finally {
    process.env.NODE_ENV = previous;
  }
});

test('simulated second tenant cannot list or mutate first tenant records; review blocks own retry', async () => {
  mockRehearsal = true;
  try {
    getAuth.mockReturnValue(identity('org_b'));
    const res = await request(app).get('/api/notifications?providerMessageId=same-provider').set('X-Location-Id', A);
    expect(res.status).toBe(200);
    expect(res.body.data.map(row=>row.id)).toEqual(['302']);
    expect((await request(app).post('/api/notifications/301/requeue')).status).toBe(404);
    expect((await request(app).patch('/api/slots/101/status').send({status:'closed'})).status).toBe(404);
    await client.query('UPDATE notifications SET delivery_review_required=TRUE WHERE id=302');
    const blocked = await request(app).post('/api/notifications/302/requeue');
    expect(blocked.status).toBe(409);
    expect((await client.query('SELECT status,notification_key FROM notifications WHERE id=302')).rows[0]).toEqual({status:'failed',notification_key:'key-b'});
    const own = await request(app).patch('/api/slots/102/status').send({status:'closed'});
    expect(own.status).toBe(200);
    getAuth.mockReturnValue(identity('org_a'));
    expect((await request(app).post('/api/notifications/302/requeue')).status).toBe(404);
  } finally {
    mockRehearsal = false;
  }
  getAuth.mockReturnValue(identity('org_b'));
  expect((await request(app).get('/api/notifications')).status).toBe(403);
});
