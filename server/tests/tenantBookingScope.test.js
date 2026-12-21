'use strict';

jest.mock('../src/utils/codeGenerator', () => {
  let sequence = 0;
  return {
    generateBookingRef: () => `SE-991201-${(sequence++).toString(16).padStart(4, '0')}`,
    generateConfirmationCode: () => `SCOPE${String(sequence).padStart(5, '0')}`,
  };
});
const request = require('supertest');
const db = require('../src/db/pool');
const app = require('../server');
const bookingService = require('../src/services/bookingService');
const visitorService = require('../src/services/visitorService');
const schoolGroupService = require('../src/services/schoolGroupService');
const registrationService = require('../src/services/registrationService');
const { createBookingManagementToken } = require('../src/utils/bookingManagementToken');

const A = '9007199254740993';
const B = '9007199254740995';
const REF_A = 'SE-991201-AAAA';
const REF_B = 'SE-991201-BBBB';
const priorSecret = process.env.BOOKING_MANAGEMENT_SECRET;
let client;
const profile = email => ({ full_name: 'Fixture', email, mobile: '9876543210', age_group: 'adult', city: 'Test' });
const school = email => ({
  coordinator_name: 'Fixture', school_name: 'Fixture School', school_email: email,
  school_phone: '9876543210', city: 'Test', student_count: 2, staff_count: 1,
});
const token = (id, ref, version = 1) => createBookingManagementToken({
  bookingId: id, bookingRef: ref, version, notificationId: 99,
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
});

beforeAll(async () => {
  process.env.BOOKING_MANAGEMENT_SECRET = 'test-only-booking-management-secret-32-bytes-minimum';
  client = await db.pool.connect();
  // A single dedicated connection with temporary tables; real constraints,
  // sequence values and location mappings remain untouched. Production 005
  // still blocks all operations for draft venues.
  for (const name of ['locations','slots','visitors','school_groups','bookings','notifications']) {
    await client.query(`CREATE TEMP TABLE ${name} (LIKE public.${name} INCLUDING DEFAULTS)`);
  }
  for (const name of ['visitors','school_groups','bookings','notifications']) {
    await client.query(`CREATE TEMP SEQUENCE fixture_${name}_id START WITH 1000`);
    await client.query(`ALTER TABLE ${name} ALTER COLUMN id SET DEFAULT nextval('fixture_${name}_id')`);
  }
  await client.query('CREATE UNIQUE INDEX ON visitors(location_id,email)');
  await client.query('CREATE UNIQUE INDEX ON notifications(notification_key)');
  await client.query("INSERT INTO locations(id,slug,name,status) VALUES ($1,'science-express','Legacy','legacy'),($2,'other-venue','Other','draft')", [A,B]);
  await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,booked_count,location_id) VALUES (101,'2099-12-01','10:00','11:00',20,2,$1),(102,'2099-12-01','11:00','12:00',20,0,$1),(201,'2099-12-01','10:00','11:00',20,3,$2)", [A,B]);
  await client.query("INSERT INTO visitors(id,full_name,email,mobile,city,location_id) VALUES (11,'Legacy Visitor','same@example.invalid','9876543210','Test',$1),(21,'Foreign Visitor','same@example.invalid','9876543210','Test',$2)", [A,B]);
  await client.query("INSERT INTO school_groups(id,coordinator_name,school_name,school_email,school_phone,city,student_count,location_id) VALUES (22,'Foreign Coordinator','Foreign School','foreign-school@example.invalid','9876543210','Test',2,$1)", [B]);
  await client.query("INSERT INTO bookings(id,booking_ref,booking_type,visitor_id,slot_id,visitor_count,confirmation_code,location_id) VALUES (301,$1,'individual',11,101,2,'TICKETA',$3),(302,$2,'individual',21,201,3,'TICKETB',$4)", [REF_A, REF_B, A, B]);
  jest.spyOn(db, 'query').mockImplementation((sql, params) => client.query(sql, params));
  jest.spyOn(db, 'getClient').mockImplementation(async () => ({ query: (sql, params) => client.query(sql, params), release: () => {} }));
});

afterAll(async () => {
  jest.restoreAllMocks();
  if (client) client.release(true);
  if (priorSecret === undefined) delete process.env.BOOKING_MANAGEMENT_SECRET;
  else process.env.BOOKING_MANAGEMENT_SECRET = priorSecret;
  await db.pool.end();
});

test('visitor identity is local; duplicate registration cannot overwrite the existing profile', async () => {
  expect((await visitorService.findByEmail('same@example.invalid')).id).toBe(11);
  expect((await visitorService.findByEmail('same@example.invalid', B)).id).toBe(21);
  const same = await visitorService.upsertVisitor(profile('same@example.invalid'), B);
  expect(same.created).toBe(false);
  expect(same.visitor.full_name).toBe('Foreign Visitor');
  const created = await visitorService.createVisitor(profile('new@example.invalid'), A);
  const other = await visitorService.createVisitor(profile('new@example.invalid'), B);
  expect(created.id).not.toBe(other.id);
  expect(other.location_id).toBe(B);
  expect(await schoolGroupService.getSchoolGroupById(22)).toBeNull();
  expect((await schoolGroupService.getSchoolGroupById(22, B)).school_name).toBe('Foreign School');
});

test('forged public registration scope and foreign slot IDs fail without leaving a profile or group', async () => {
  const visitor = await request(app).post('/api/visitors').set('X-Location-Id', B)
    .send({ ...profile('rollback@example.invalid'), slot_id: 201, visitor_count: 1, location_id: B });
  expect(visitor.status).toBe(404);
  const group = await request(app).post('/api/school-groups').send({
    ...school('rollback-school@example.invalid'), slot_id: 201, locationId: B,
  });
  expect(group.status).toBe(404);
  expect((await client.query("SELECT count(*)::int AS n FROM visitors WHERE email = 'rollback@example.invalid'")).rows[0].n).toBe(0);
  expect((await client.query("SELECT count(*)::int AS n FROM school_groups WHERE school_email = 'rollback-school@example.invalid'")).rows[0].n).toBe(0);
});

test('a successful legacy registration ignores forged scope and links its own visitor', async () => {
  const response = await request(app).post('/api/visitors').send({
    ...profile('same@example.invalid'), slot_id: 102, visitor_count: 1, location_id: B,
  });
  expect(response.status).toBe(201);
  expect(response.body.data.booking).toMatchObject({ location_id: A, visitor_id: 11, slot_id: 102 });
  expect(response.body.data).not.toHaveProperty('visitor');
});

test('trusted service scope creates a school booking in that scope, with foreign owners rejected', async () => {
  const result = await registrationService.registerSchoolGroup(school('new-school@example.invalid'), { slot_id: 201, visitor_count: 3 }, B);
  expect(result.schoolGroup.location_id).toBe(B);
  expect(result.booking.location_id).toBe(B);
  for (const owner of [
    { booking_type: 'individual', visitor_id: 21, school_group_id: null },
    { booking_type: 'school', visitor_id: null, school_group_id: 22 },
  ]) {
    await expect(bookingService.createBooking({ ...owner, slot_id: 101, visitor_count: 1 }, A))
      .rejects.toMatchObject({ statusCode: 404 });
  }
  expect((await client.query('SELECT booked_count FROM slots WHERE id = 101')).rows[0].booked_count).toBe(2);
});

test('booking/ticket reads and valid foreign management tokens cannot escape public legacy scope', async () => {
  expect(await bookingService.getBookingByRef(REF_B)).toBeNull();
  expect((await bookingService.getBookingByRef(REF_B, B)).visitor_name).toBe('Foreign Visitor');
  expect((await request(app).get('/api/tickets/TICKETB?locationId=' + B)).status).toBe(404);
  expect((await request(app).get('/api/tickets/TICKETA')).status).toBe(200);
  const foreignToken = token(302, REF_B);
  for (const path of ['', '/cancel', '/reschedule']) {
    const method = path ? 'patch' : 'get';
    const response = await request(app)[method]('/api/bookings/' + REF_B + path)
      .set('X-Booking-Management-Token', foreignToken).set('X-Location-Id', B)
      .send({ new_slot_id: 102, location_id: B });
    expect(response.status).toBe(403);
  }
  const own = await request(app).get('/api/bookings/' + REF_A)
    .set('X-Booking-Management-Token', token(301, REF_A));
  expect(own.status).toBe(200);
  expect(own.body.data).not.toHaveProperty('visitor_email');
  expect(own.body.data).not.toHaveProperty('location_id');
});

test('foreign management link requests remain indistinguishable from unknown references and do not enqueue', async () => {
  const priorNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // exercise actual database enqueue, never run worker
  try {
    const foreign = await request(app).post('/api/bookings/' + REF_B + '/management-link').send({ locationId: B });
    const unknown = await request(app).post('/api/bookings/SE-991201-CCCC/management-link');
    expect(foreign.status).toBe(202);
    expect(foreign.body).toEqual(unknown.body);
    expect((await client.query('SELECT count(*)::int AS n FROM notifications')).rows[0].n).toBe(0);
    const own = await request(app).post('/api/bookings/' + REF_A + '/management-link');
    expect(own.status).toBe(202);
    expect((await client.query('SELECT booking_id,location_id FROM notifications')).rows).toEqual([{ booking_id: 301, location_id: A }]);
  } finally {
    process.env.NODE_ENV = priorNodeEnv;
  }
});

test('reschedule to foreign slot fails atomically; own reschedule and cancel update only local capacity', async () => {
  const before = (await client.query('SELECT id,booked_count FROM slots ORDER BY id')).rows;
  const denied = await request(app).patch('/api/bookings/' + REF_A + '/reschedule')
    .set('X-Booking-Management-Token', token(301, REF_A)).send({ new_slot_id: 201, location_id: B });
  expect(denied.status).toBe(404);
  expect((await client.query('SELECT id,booked_count FROM slots ORDER BY id')).rows).toEqual(before);
  const moved = await request(app).patch('/api/bookings/' + REF_A + '/reschedule')
    .set('X-Booking-Management-Token', token(301, REF_A)).send({ new_slot_id: 102 });
  expect(moved.status).toBe(200);
  expect((await client.query('SELECT management_version FROM bookings WHERE id=301')).rows[0].management_version).toBe(2);
  const stale = await request(app).patch('/api/bookings/' + REF_A + '/cancel').set('X-Booking-Management-Token', token(301, REF_A));
  expect(stale.status).toBe(403);
  const cancelled = await request(app).patch('/api/bookings/' + REF_A + '/cancel').set('X-Booking-Management-Token', token(301, REF_A, 2));
  expect(cancelled.status).toBe(200);
  expect((await client.query('SELECT id,booked_count FROM slots ORDER BY id')).rows).toEqual([
    {id: 101, booked_count: before[0].booked_count - 2},
    {id: 102, booked_count: before[1].booked_count},
    before[2],
  ]);
});

test('same-location joins never return foreign profile details or foreign slot information', async () => {
  // Deliberately corrupt only the temporary fixtures to exercise join guards.
  await client.query("INSERT INTO bookings(id,booking_ref,booking_type,visitor_id,slot_id,visitor_count,confirmation_code,location_id) VALUES (401,'SE-991201-DDDD','individual',21,101,1,'CORRUPT1',$1),(402,'SE-991201-EEEE','individual',11,201,1,'CORRUPT2',$1)", [A]);
  const badOwner = await bookingService.getBookingByRef('SE-991201-DDDD');
  expect(badOwner.visitor_name).toBeNull();
  expect(badOwner.visitor_email).toBeNull();
  expect(await bookingService.getBookingByRef('SE-991201-EEEE')).toBeNull();
  await expect(bookingService.cancelBooking('SE-991201-EEEE', 1, A)).rejects.toMatchObject({ statusCode: 404 });
  expect((await client.query('SELECT status,management_version FROM bookings WHERE id=402')).rows[0]).toEqual({ status: 'confirmed', management_version: 1 });
});
