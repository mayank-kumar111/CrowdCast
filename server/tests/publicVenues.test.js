'use strict';

const request = require('supertest');
const { randomUUID } = require('crypto');
const db = require('../src/db/pool');
const app = require('../server');
const { loadMigrations } = require('../src/db/migrate');
const { createBookingManagementToken } = require('../src/utils/bookingManagementToken');
const { queueBookingNotification } = require('../src/services/notificationService');
const { withTenantTransaction } = require('../src/db/transaction');

const schema = 'public_venues_' + randomUUID().replace(/-/g, '');
const A = '9007199254740993', B = '9007199254740995';
const path = slug => '/api/venues/' + slug;
const legacy = path('science-express'), other = path('other-venue');
const profile = { full_name:'Fixture', email:'fixture@example.invalid', mobile:'9876543210', city:'Test', visitor_count:1 };
const group = { coordinator_name:'Fixture', school_name:'Test School', school_email:'school@example.invalid', school_phone:'9876543210', city:'Test', student_count:2, staff_count:1 };
const previousSecret = process.env.BOOKING_MANAGEMENT_SECRET;
let client;
let booking;

beforeAll(async () => {
  process.env.BOOKING_MANAGEMENT_SECRET = 'test-only-booking-management-secret-32-bytes-minimum';
  client = await db.pool.connect();
  await client.query('CREATE SCHEMA ' + schema);
  await client.query('SET search_path TO ' + schema);
  for (const migration of loadMigrations()) {
    await client.query(migration.sql);
    if (migration.version === 4) await client.query("UPDATE locations SET id=$1 WHERE slug='science-express'", [A]);
  }
  await client.query("INSERT INTO locations(id,slug,name,city,country_code,created_by_clerk_user_id) VALUES (888,'draft-venue','Private draft','Test','IN','fixture')");
  expect((await client.query("SELECT public_booking_enabled FROM locations WHERE slug='draft-venue'")).rows[0].public_booking_enabled).toBe(false);
  await expect(client.query("UPDATE locations SET public_booking_enabled=TRUE WHERE slug='draft-venue'")).rejects.toMatchObject({code:'23514'});
  expect((await client.query("SELECT slug FROM locations WHERE public_booking_enabled")).rows).toEqual([{slug:'science-express'}]);
  // Rehearse a future activation ONLY in this disposable test schema.
  await client.query('ALTER TABLE locations DROP CONSTRAINT locations_public_booking_legacy_only, DROP CONSTRAINT locations_status_check');
  for (const table of ['slots','visitors','school_groups','bookings','visit_events','notifications']) {
    await client.query(`ALTER TABLE ${table} DROP CONSTRAINT ${table}_legacy_location_only`);
  }
  await client.query("INSERT INTO locations(id,slug,name,status,public_booking_enabled) VALUES ($1,'other-venue','Other Venue','active',TRUE),(999,'disabled-venue','Disabled','active',FALSE)", [B]);
  await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (101,'2099-12-01','10:00','11:00',20,$1),(201,'2099-12-01','10:00','11:00',20,$2),(202,'2099-12-01','11:00','12:00',20,$2),(203,'2099-12-01','12:00','13:00',20,$2)", [A,B]);
  await client.query("UPDATE slots SET status='closed' WHERE id=203");
  jest.spyOn(db,'query').mockImplementation((sql, params) => client.query(sql, params));
  jest.spyOn(db,'getClient').mockImplementation(async () => ({query:(sql, params)=>client.query(sql, params), release:()=>{}}));
});

afterAll(async () => {
  jest.restoreAllMocks();
  if (client) {
    try { await client.query('RESET search_path'); await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { client.release(true); }
  }
  if (previousSecret === undefined) delete process.env.BOOKING_MANAGEMENT_SECRET;
  else process.env.BOOKING_MANAGEMENT_SECRET = previousSecret;
  await db.pool.end();
});

test('directory exposes only eligible venues and public metadata', async () => {
  const result = await request(app).get('/api/venues');
  expect(result.status).toBe(200);
  expect(result.body.data.map(v=>v.slug)).toEqual(['other-venue','science-express']);
  expect(Object.keys(result.body.data[0]).sort()).toEqual(['city','country_code','name','slug']);
  for (const slug of ['draft-venue','disabled-venue','unknown','BAD']) {
    expect((await request(app).get(path(slug))).status).toBe(404);
    expect((await request(app).get(path(slug)+'/slots')).status).toBe(404);
  }
});
test('slot reads use slug, reject malformed dates, and never expose admin mutations', async () => {
  const result = await request(app).get(other+'/slots?date=2099-12-01&all=true&locationId='+A).set('X-Location-Id', A);
  expect(result.status).toBe(200);
  expect(result.body.data.map(s=>s.id)).toEqual([201,202]);
  expect((await request(app).get(legacy+'/slots/201')).status).toBe(404);
  expect((await request(app).get(other+'/slots/101')).status).toBe(404);
  expect((await request(app).get(other+'/slots/203')).status).toBe(404);
  expect((await request(app).get(other+'/slots/201')).body.data).not.toHaveProperty('location_id');
  expect((await request(app).get(other+'/slots?date=not-a-date')).status).toBe(422);
  expect((await request(app).post(other+'/slots').send({})).status).toBe(404);
  expect((await request(app).patch(other+'/slots/201/status').send({status:'closed'})).status).toBe(404);
  expect((await request(app).get('/api/slots?date=2099-12-01')).body.data.map(s=>s.id)).toEqual([101]);
});
test('cross-venue registration rolls back; successful bookings use the resolved scope and safe response', async () => {
  expect((await request(app).post(other+'/visitors').send({...profile,slot_id:101, location_id:A})).status).toBe(404);
  expect((await client.query('SELECT count(*)::int n FROM visitors')).rows[0].n).toBe(0);
  const result = await request(app).post(other+'/visitors').send({...profile,slot_id:201,location_id:A});
  expect(result.status).toBe(201);
  expect(result.body.data.venue.slug).toBe('other-venue');
  expect(result.body.data.booking).not.toHaveProperty('location_id');
  expect(result.body.data.booking).not.toHaveProperty('visitor_id');
  booking = (await client.query('SELECT * FROM bookings WHERE booking_ref=$1',[result.body.data.booking.booking_ref])).rows[0];
  expect(booking.location_id).toBe(B);
  const school = await request(app).post(other+'/school-groups').send({...group,slot_id:202,locationId:A});
  expect(school.status).toBe(201);
  expect(school.body.data).not.toHaveProperty('school_group');
  expect((await client.query('SELECT location_id FROM school_groups')).rows[0].location_id).toBe(B);
});
test('tickets, secure token lookup and mutations cannot cross venues', async () => {
  const ticket = '/tickets/'+booking.confirmation_code;
  expect((await request(app).get(other+ticket)).body.data.venue.slug).toBe('other-venue');
  expect((await request(app).get(legacy+ticket)).status).toBe(404);
  expect((await request(app).get('/api'+ticket)).status).toBe(404);
  const ref = '/bookings/'+booking.booking_ref;
  const token = createBookingManagementToken({bookingId:booking.id, bookingRef:booking.booking_ref, version:1, notificationId:99, expiresAt:Math.floor(Date.now()/1000)+3600});
  const auth = req => req.set('X-Booking-Management-Token', token);
  expect((await request(app).get(other+ref)).status).toBe(401);
  expect((await auth(request(app).get(legacy+ref))).status).toBe(403);
  expect((await auth(request(app).get(other+ref))).status).toBe(200);
  expect((await auth(request(app).patch(legacy+ref+'/cancel'))).status).toBe(403);
  expect((await auth(request(app).patch(other+ref+'/reschedule')).send({new_slot_id:101})).status).toBe(404);
  expect((await auth(request(app).patch(other+ref+'/reschedule')).send({new_slot_id:202})).status).toBe(200);
  expect((await auth(request(app).patch(other+ref+'/cancel'))).status).toBe(403);
  const missing = await request(app).post(legacy+'/bookings/SE-991201-FFFF/management-link');
  const foreign = await request(app).post(legacy+ref+'/management-link');
  expect(foreign.status).toBe(202);
  expect(foreign.body).toEqual(missing.body);
});
test('notification outbox uses the correct venue name without sending email', async () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'development';
    await withTenantTransaction(B, tx => queueBookingNotification(tx, booking.id, 'booking_confirmed', B));
    const rows = (await client.query('SELECT location_id,subject,body_text FROM notifications')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({location_id:B,subject:expect.stringContaining('Other Venue'),body_text:expect.stringContaining('Other Venue')});
  } finally { process.env.NODE_ENV = previous; }
});
