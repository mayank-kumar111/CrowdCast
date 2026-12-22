'use strict';

// Real Express middleware and PostgreSQL, with only Clerk's verified identity
// mocked. No live Clerk calls or emails are required.
jest.mock('@clerk/express', () => ({
  getAuth: jest.fn(),
  clerkMiddleware: () => (req, res, next) => next(),
}));

const request = require('supertest');
const { randomUUID } = require('crypto');
const { getAuth } = require('@clerk/express');
const app = require('../server');
const { pool } = require('../src/db/pool');

const key = 'platform-test-' + randomUUID();
const adminId = 'user_' + key;
const originalSecret = process.env.CLERK_SECRET_KEY;
const adminIdentity = { isAuthenticated: true, userId: adminId, orgId: null };
const payload = { name: 'Test museum', slug: key, city: 'Test city', countryCode: 'IN' };

beforeAll(async () => {
  await pool.query('INSERT INTO platform_admins (clerk_user_id) VALUES ($1)', [adminId]);
});
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = 'test-only-key';
  getAuth.mockReturnValue(adminIdentity);
});
afterAll(async () => {
  try {
    await pool.query('DELETE FROM platform_audit_events WHERE actor_clerk_user_id = $1', [adminId]);
    await pool.query('DELETE FROM locations WHERE created_by_clerk_user_id = $1', [adminId]);
    await pool.query('DELETE FROM platform_admins WHERE clerk_user_id = $1', [adminId]);
  } finally {
    if (originalSecret === undefined) delete process.env.CLERK_SECRET_KEY;
    else process.env.CLERK_SECRET_KEY = originalSecret;
    await pool.end();
  }
});

test('unauthenticated requests fail before database authorization', async () => {
  getAuth.mockReturnValue({ isAuthenticated: false });
  expect((await request(app).get('/api/platform/locations')).status).toBe(401);
  expect((await request(app).post('/api/platform/locations').send(payload)).status).toBe(401);
});

test.each(['org:admin', 'org:member'])('organization role %s alone grants no platform access', async (role) => {
  getAuth.mockReturnValue({ isAuthenticated: true, userId: 'unlisted_' + key, orgId: 'org_test', has: ({ role: r }) => r === role });
  expect((await request(app).get('/api/platform/me')).status).toBe(403);
  expect((await request(app).get('/api/platform/locations')).status).toBe(403);
  expect((await request(app).post('/api/platform/locations').send(payload)).status).toBe(403);
});

test('allowlisted platform admin needs no active organization and sees legacy registry entry', async () => {
  const identity = await request(app).get('/api/platform/me');
  expect(identity.status).toBe(200);
  expect(identity.headers['cache-control']).toBe('no-store');
  expect(identity.body.data.role).toBe('platform_admin');
  const result = await request(app).get('/api/platform/locations?limit=1&page=1');
  expect(result.status).toBe(200);
  expect(result.body.data[0]).toMatchObject({ slug: 'science-express', status: 'legacy' });
  expect(result.body.pagination).toMatchObject({ limit: 1, page: 1 });
});

test.each([
  { slug: 'Bad Slug' }, { city: '' }, { name: [] }, { countryCode: 'ind' },
  { status: 'active' }, { clerk_organization_id: 'org_attacker' },
  { created_by_clerk_user_id: 'user_attacker' },
])('rejects invalid or privileged inputs %j', async (extra) => {
  const result = await request(app).post('/api/platform/locations').send({ ...payload, ...extra });
  expect(result.status).toBe(422);
});

test.each(['page=0', 'limit=101', 'page=1&page=2', 'limit=1.2'])('rejects invalid pagination %s', async (query) => {
  expect((await request(app).get('/api/platform/locations?' + query)).status).toBe(422);
});

test('concurrent duplicate creation succeeds once, creates only a draft and records the verified actor', async () => {
  const results = await Promise.all([
    request(app).post('/api/platform/locations').send(payload),
    request(app).post('/api/platform/locations').send(payload),
  ]);
  expect(results.map(r => r.status).sort()).toEqual([201, 409]);
  const response = results.find(r => r.status === 201).body.data;
  expect(response).toMatchObject({ slug: key, status: 'draft', country_code: 'IN' });
  expect(response).not.toHaveProperty('created_by_clerk_user_id');
  const { rows } = await pool.query('SELECT status, clerk_organization_id, created_by_clerk_user_id FROM locations WHERE slug = $1', [key]);
  expect(rows).toEqual([{ status: 'draft', clerk_organization_id: null, created_by_clerk_user_id: adminId }]);
  await expect(pool.query("UPDATE locations SET clerk_organization_id = 'org_test' WHERE slug = $1", [key])).rejects.toMatchObject({ code: '23514' });
  await expect(pool.query("UPDATE locations SET status = 'active' WHERE slug = $1", [key])).rejects.toMatchObject({ code: '23514' });
});

test('revocation takes effect on the next request', async () => {
  await pool.query('DELETE FROM platform_admins WHERE clerk_user_id = $1', [adminId]);
  try {
    expect((await request(app).get('/api/platform/me')).status).toBe(403);
    expect((await request(app).post('/api/platform/locations').send(payload)).status).toBe(403);
  } finally {
    await pool.query('INSERT INTO platform_admins (clerk_user_id) VALUES ($1)', [adminId]);
  }
});

test('readiness is platform-only, non-cacheable, read-only and always blocks activation', async () => {
  getAuth.mockReturnValue({isAuthenticated:false});
  expect((await request(app).get('/api/platform/readiness')).status).toBe(401);
  getAuth.mockReturnValue({isAuthenticated:true,userId:'unlisted',orgId:'org_test',has:()=>true});
  expect((await request(app).get('/api/platform/readiness')).status).toBe(403);
  getAuth.mockReturnValue(adminIdentity);
  const res = await request(app).get('/api/platform/readiness');
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.body.data).toMatchObject({ready:false,checks:{
    tables_present:true,policies_present:true,legacy_write_gates_present:true,
    rls_disabled:true,durable_claim_columns_present:true,no_nonlegacy_bindings:true,nonlegacy_discovery_blocked:true
  }});
  expect(res.body.data.tables).toHaveLength(7);
  expect(res.body.data.release_evidence.activation_approval).toBe('not_granted');
  expect(typeof res.body.data.checks.staging_test_clerk_configured).toBe('boolean');
  expect(typeof res.body.data.checks.staging_workers_configured_off).toBe('boolean');
  expect(res.body.data.blockers.length).toBeGreaterThan(0);
  expect(JSON.stringify(res.body)).not.toContain('clerk_organization_id');
});
