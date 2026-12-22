'use strict';

jest.mock('@clerk/express', () => ({
  getAuth: jest.fn(),
  clerkMiddleware: () => (req, res, next) => next(),
}));
jest.mock('../src/services/mlPredictionService', () => ({
  requestPrediction: jest.fn().mockResolvedValue({
    predicted_visitors: 2, predicted_occupancy_percent: 10, crowd_level: 'Available',
    forecast_source: 'random_forest', training_rows: 40, evaluation_status: 'random_forest_beats_baseline',
  }),
  requestPeakPeriods: jest.fn().mockResolvedValue({ available: false, peak_periods: [] }),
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
const visits = require('../src/services/visitEventService');
const analytics = require('../src/services/analyticsService');
const dashboard = require('../src/services/dashboardService');
const predictions = require('../src/services/slotPredictionService');
const ml = require('../src/services/mlPredictionService');

const A = '9007199254740993';
const B = '9007199254740995';
const DATE = '2099-01-01';
const savedFlag = process.env.TENANT_CONTEXT_ENFORCED;
const savedSecret = process.env.CLERK_SECRET_KEY;
let client;
const identity = (orgId, role = 'org:admin') => ({
  isAuthenticated: true, userId: 'fixture-user', orgId,
  has: ({ role: requested }) => role === requested,
});

beforeAll(async () => {
  client = await db.pool.connect();
  for (const name of ['locations','slots','bookings','visit_events']) {
    await client.query(`CREATE TEMP TABLE ${name} (LIKE public.${name} INCLUDING DEFAULTS)`);
    await client.query(`ALTER TABLE ${name} ADD PRIMARY KEY (id)`);
  }
  await client.query('CREATE TEMP TABLE forecast_snapshots (LIKE public.forecast_snapshots INCLUDING ALL)');
  await client.query('ALTER TABLE forecast_snapshots DROP CONSTRAINT forecast_snapshots_legacy_location_only');
  await client.query('CREATE TEMP SEQUENCE fixture_event_ids START WITH 1000');
  await client.query("ALTER TABLE visit_events ALTER COLUMN id SET DEFAULT nextval('fixture_event_ids')");
  await client.query("INSERT INTO locations(id,slug,name,status,clerk_organization_id) VALUES ($1,'science-express','Legacy','legacy','org_a'),($2,'other-venue','Foreign','draft',NULL)", [A,B]);
  await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,booked_count,location_id) VALUES (101,$3,'10:00','11:00',20,2,$1),(201,$3,'10:00','11:00',100,70,$2),(102,$3,'11:00','12:00',20,3,$1)", [A,B,DATE]);
  await client.query("INSERT INTO bookings(id,booking_ref,booking_type,slot_id,visitor_count,location_id) VALUES (301,'LOCAL-A','individual',101,2,$1),(302,'FOREIGN-B','individual',201,70,$2),(303,'LOCAL-SCAN','individual',102,3,$1),(304,'BAD-SLOT','individual',101,90,$2)", [A,B]);
  await client.query("UPDATE bookings SET confirmation_code = CASE id WHEN 301 THEN 'CODEAA01' WHEN 302 THEN 'CODEBB01' WHEN 303 THEN 'CODEAA02' ELSE 'BADCODE1' END");
  // Mismatched event/booking location intentionally exists only in these temp tables.
  await client.query("INSERT INTO visit_events(id,booking_id,event_type,visitor_count,location_id,scanned_at) VALUES (401,301,'entry',2,$1,NOW()),(402,302,'entry',70,$2,NOW()),(403,301,'exit',99,$2,NOW()+INTERVAL '1 second'),(404,304,'entry',90,$2,NOW())", [A,B]);
  // Analytics/dashboard fan out queries in production. Serialize on this one
  // temp-table connection to avoid pg's concurrent-client deprecation.
  let pending = Promise.resolve();
  const query = (sql, params) => {
    const next = pending.then(() => client.query(sql, params));
    pending = next.catch(() => {});
    return next;
  };
  jest.spyOn(db,'query').mockImplementation(query);
  jest.spyOn(db,'getClient').mockImplementation(async () => ({query,release:()=>{}}));
});
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = 'test-only-key';
  process.env.TENANT_CONTEXT_ENFORCED = 'true';
  getAuth.mockReturnValue(identity('org_a'));
  jest.clearAllMocks();
});
afterAll(async () => {
  jest.restoreAllMocks();
  if(client) client.release(true);
  if(savedFlag===undefined) delete process.env.TENANT_CONTEXT_ENFORCED; else process.env.TENANT_CONTEXT_ENFORCED=savedFlag;
  if(savedSecret===undefined) delete process.env.CLERK_SECRET_KEY; else process.env.CLERK_SECRET_KEY=savedSecret;
  await db.pool.end();
});

test('staff cannot scan or read foreign booking even with a forged location selector', async () => {
  getAuth.mockReturnValue(identity('org_a','org:member'));
  const denied=await request(app).post('/api/visit-events').set('X-Location-Id',B)
    .send({booking_ref:'FOREIGN-B',event_type:'exit',location_id:B});
  expect(denied.status).toBe(404);
  expect((await request(app).get('/api/visit-events/FOREIGN-B')).status).toBe(404);
  const own=await request(app).get('/api/visit-events/LOCAL-A');
  expect(own.status).toBe(200);
  expect(own.body.data.events.map(e=>e.event_type)).toEqual(['entry']);
  expect((await client.query('SELECT status FROM bookings WHERE id=302')).rows[0].status).toBe('confirmed');
});

test('live occupancy and dashboard exclude foreign slots, bookings and mismatched scans', async () => {
  const result=await request(app).get('/api/visit-events/crowd?date='+DATE+'&locationId='+B);
  expect(result.status).toBe(200);
  expect(result.body.data.current_crowd).toBe(2);
  expect(result.body.data.slots.map(s=>s.id)).toEqual([101,102]);
  const summary=await request(app).get('/api/dashboard/summary?date='+DATE).set('X-Location-Id',B);
  expect(summary.status).toBe(200);
  expect(summary.body.data.metrics).toMatchObject({total_bookings:2,booked_visitors:5,current_crowd:2});
  expect((await dashboard.getDashboardSummary(DATE,B)).metrics).toMatchObject({total_bookings:1,booked_visitors:70,current_crowd:70});
});

test('historical analytics isolates capacity, bookings, actuals, peak hours and slot details', async () => {
  const result=await request(app).get('/api/analytics/summary?from='+DATE+'&to='+DATE+'&locationId='+B);
  expect(result.status).toBe(200);
  expect(result.body.data.summary).toMatchObject({capacity:40,total_bookings:2,booked_visitors:5,actual_visitors:2});
  expect(result.body.data.slots.map(s=>s.slot_id)).toEqual([101,102]);
  expect(result.body.data.peak_hours.reduce((total,h)=>total+h.actual_visitors,0)).toBe(2);
  expect((await analytics.getAnalyticsSummary(DATE,DATE,B)).summary).toMatchObject({capacity:100,total_bookings:1,booked_visitors:70,actual_visitors:70});
});

test('ML feature aggregation stays local and foreign venue never calls the model', async () => {
  const denied=await request(app).get('/api/predictions/slots/201?locationId='+B);
  expect(denied.status).toBe(404);
  await expect(predictions.getSlotPrediction(201,B)).rejects.toMatchObject({statusCode:404});
  expect(ml.requestPrediction).not.toHaveBeenCalled();
  const own=await request(app).get('/api/predictions/slots/101');
  expect(own.status).toBe(200);
  expect(ml.requestPrediction).toHaveBeenCalledWith({capacity:20,booking_count:1,booked_visitors:2,day_of_week:3,slot_hour:10,location_id:A});
  await expect(predictions.getPeakPeriods({date:DATE,locationId:B})).rejects.toMatchObject({statusCode:503});
  expect(ml.requestPeakPeriods).not.toHaveBeenCalled();
  expect((await request(app).get('/api/predictions/peak-periods?date='+DATE)).status).toBe(200);
  expect(ml.requestPeakPeriods).toHaveBeenCalledWith({date:DATE,limit:5,locationId:A});
});

test('local scanner entry and exit persist trusted bigint scope and invalidate management version', async () => {
  getAuth.mockReturnValue(identity('org_a','org:member'));
  const entry=await request(app).post('/api/visit-events').send({booking_ref:'LOCAL-SCAN',event_type:'entry',location_id:B});
  expect(entry.status).toBe(201);
  const duplicate=await request(app).post('/api/visit-events').send({booking_ref:'LOCAL-SCAN',event_type:'entry'});
  expect(duplicate.status).toBe(409);
  const exit=await request(app).post('/api/visit-events').send({booking_ref:'LOCAL-SCAN',event_type:'exit'});
  expect(exit.status).toBe(201);
  expect((await client.query('SELECT location_id,event_type FROM visit_events WHERE booking_id=303 ORDER BY id')).rows).toEqual([{location_id:A,event_type:'entry'},{location_id:A,event_type:'exit'}]);
  expect((await client.query('SELECT status,management_version FROM bookings WHERE id=303')).rows[0]).toEqual({status:'completed',management_version:2});
  await expect(visits.recordEvent({booking_ref:'BAD-SLOT',event_type:'exit'},B)).rejects.toMatchObject({statusCode:404});
});

test('unmapped organizations are denied and staff cannot read admin analytics', async () => {
  getAuth.mockReturnValue(identity('org_b'));
  for(const url of ['/api/visit-events/crowd','/api/dashboard/summary?date='+DATE,'/api/analytics/summary?from='+DATE+'&to='+DATE,'/api/predictions/peak-periods']) {
    expect((await request(app).get(url)).status).toBe(403);
  }
  getAuth.mockReturnValue(identity('org_a','org:member'));
  expect((await request(app).get('/api/analytics/summary?from='+DATE+'&to='+DATE)).status).toBe(403);
});

test('simulated second tenant receives only its own scans and analytics, never legacy ML', async () => {
  mockRehearsal = true;
  try {
    getAuth.mockReturnValue(identity('org_b'));
    expect((await request(app).get('/api/visit-events/LOCAL-A').set('X-Location-Id', A)).status).toBe(404);
    expect((await request(app).post('/api/visit-events').send({booking_ref:'LOCAL-A',event_type:'exit',location_id:A})).status).toBe(404);
    const own = await request(app).get('/api/visit-events/FOREIGN-B');
    expect(own.status).toBe(200);
    const metrics = await request(app).get('/api/dashboard/summary?date='+DATE);
    expect(metrics.status).toBe(200);
    expect(metrics.body.data.metrics).toMatchObject({total_bookings:1,booked_visitors:70,current_crowd:70});
    const report = await request(app).get('/api/analytics/summary?from='+DATE+'&to='+DATE);
    expect(report.status).toBe(200);
    expect(report.body.data.slots.map(s=>s.slot_id)).toEqual([201]);
    expect((await request(app).get('/api/predictions/slots/101')).status).toBe(404);
    expect((await request(app).get('/api/predictions/slots/201')).status).toBe(404);
    expect((await request(app).get('/api/predictions/peak-periods?date='+DATE)).status).toBe(503);
    expect(ml.requestPrediction).not.toHaveBeenCalled();
    expect(ml.requestPeakPeriods).not.toHaveBeenCalled();
  } finally {
    mockRehearsal = false;
  }
  expect((await request(app).get('/api/dashboard/summary?date='+DATE)).status).toBe(403);
});

test('staff QR lookup verifies tenant and venue before showing any ticket data; write rechecks code', async () => {
  const verify = (code, slug) => request(app).post('/api/visit-events/verify-ticket')
    .set('X-Location-Id', B).send({ confirmation_code: code, ...(slug && { venue_slug: slug }) });
  expect((await verify('CODEBB01')).status).toBe(404);
  expect((await verify('CODEAA01','other-venue')).status).toBe(404);
  const own = await verify('CODEAA01','science-express');
  expect(own.status).toBe(200);
  expect(own.body.data).toMatchObject({ booking_ref: 'LOCAL-A', visitor_count: 2 });
  expect(own.body.data).not.toHaveProperty('confirmation_code');
  expect((await request(app).post('/api/visit-events').send({
    booking_ref: 'LOCAL-A', confirmation_code: 'CODEBB01', event_type: 'exit'
  })).status).toBe(404);
  mockRehearsal = true;
  try {
    getAuth.mockReturnValue(identity('org_b'));
    expect((await verify('CODEAA01')).status).toBe(404);
    expect((await verify('CODEBB01','other-venue')).status).toBe(200);
  } finally { mockRehearsal = false; }
});

test('first snapshot is idempotent, scope-bound and a foreign fixture cannot capture', async () => {
  await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,booked_count,location_id) VALUES (103,$2,'12:00','13:00',20,2,$1)",[A,DATE]);
  await client.query("INSERT INTO bookings(id,booking_ref,booking_type,slot_id,visitor_count,location_id) VALUES (305,'SNAP-A','individual',103,2,$1)",[A]);
  expect((await request(app).post('/api/predictions/slots/101/snapshot')).status).toBe(409);
  ml.requestPrediction.mockClear();
  const capture = () => request(app).post('/api/predictions/slots/103/snapshot').set('X-Location-Id', B);
  const first = await capture();
  expect(first.status).toBe(200);
  expect(first.body.data).toMatchObject({ location_id: A, slot_id: 103, predicted_visitors: '2.00' });
  const again = await capture();
  expect(again.body.data).toEqual(first.body.data);
  expect(ml.requestPrediction).toHaveBeenCalledTimes(1);
  expect((await request(app).post('/api/predictions/slots/201/snapshot')).status).toBe(404);
  mockRehearsal = true;
  try {
    getAuth.mockReturnValue(identity('org_b'));
    expect((await capture()).status).toBe(404);
  } finally { mockRehearsal = false; }
});

test('accuracy excludes unobserved, future and foreign rows and deduplicates entry scans', async () => {
  await client.query(`INSERT INTO slots(id,date,start_time,end_time,capacity,location_id)
    VALUES (501,'2020-01-01','10:00','11:00',100,$1),(502,'2020-01-01','11:00','12:00',100,$1),
    (601,'2020-01-01','10:00','11:00',100,$2),(503,'2020-01-01','12:00','13:00',100,$1)`,[A,B]);
  await client.query(`INSERT INTO forecast_snapshots(location_id,slot_id,captured_at,slot_date,start_time,end_time,capacity,booking_count,booked_visitors,predicted_visitors,training_rows,evaluation_status)
    VALUES ($1,501,'2019-12-31T10:00Z','2020-01-01','10:00','11:00',100,1,8,3,40,'ready'),
    ($1,502,'2019-12-31T10:00Z','2020-01-01','11:00','12:00',100,0,0,5,40,'ready'),
    ($2,601,'2019-12-31T10:00Z','2020-01-01','10:00','11:00',100,1,90,90,40,'ready')`,[A,B]);
  await client.query(`INSERT INTO bookings(id,booking_ref,booking_type,slot_id,visitor_count,location_id)
    VALUES (701,'HISTORY-A','individual',501,4,$1),(702,'HISTORY-B','individual',601,99,$2)`,[A,B]);
  await client.query(`INSERT INTO visit_events(id,booking_id,event_type,visitor_count,location_id,scanned_at)
    VALUES (801,701,'entry',4,$1,'2020-01-01T10:00Z'),(802,701,'entry',4,$1,'2020-01-01T10:01Z'),
    (803,701,'entry',99,$2,'2020-01-01T10:02Z'),(804,702,'entry',99,$2,'2020-01-01T10:00Z')`,[A,B]);
  const result = await request(app).get('/api/predictions/accuracy?from=2020-01-01&to=2020-01-01&locationId='+B);
  expect(result.status).toBe(200);
  expect(result.body.data).toMatchObject({ completed_snapshots: 2, observed_slots: 1, unobserved_slots: 1,
    model_mae: 1, model_rmse: 1, baseline_mae: 4, model_beats_baseline: true });
  expect((await request(app).post('/api/predictions/slots/503/snapshot')).status).toBe(409);
  expect((await request(app).get('/api/predictions/accuracy?from=2020-01-02&to=2020-01-01')).status).toBe(422);
});
