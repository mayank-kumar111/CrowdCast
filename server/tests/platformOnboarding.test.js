'use strict';
// Integration: disposable PostgreSQL and mocked read-only Clerk; no live provider calls.
jest.mock('@clerk/express', () => ({
  getAuth: jest.fn(), clerkMiddleware: () => (req,res,next) => next(),
  clerkClient: { organizations: { getOrganization: jest.fn() } },
}));
const { randomUUID } = require('crypto');
const request = require('supertest');
const { getAuth, clerkClient } = require('@clerk/express');
const app = require('../server');
const { pool } = require('../src/db/pool');
const key = randomUUID();
const actor = 'user_onboarding_' + key;
const org = 'org_candidate_' + key;
const getOrganization = clerkClient.organizations.getOrganization;
let a, b, c, d, legacy, previousLegacyOrg;
const original = { CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
  PLATFORM_ORGANIZATION_VERIFICATION_ENABLED: process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED };
const post = (id, action, body = {}) => request(app).post('/api/platform/locations/' + id + '/' + action).send(body);

beforeAll(async () => {
  await pool.query('INSERT INTO platform_admins(clerk_user_id) VALUES ($1)', [actor]);
  const row = (await pool.query("SELECT id, clerk_organization_id FROM locations WHERE slug='science-express'")).rows[0];
  legacy = row.id; previousLegacyOrg = row.clerk_organization_id;
  for (const [suffix, set] of [['a',id=>{a=id;}],['b',id=>{b=id;}],['c',id=>{c=id;}],['d',id=>{d=id;}]]) {
    const res = await pool.query("INSERT INTO locations(slug,name,city,country_code,created_by_clerk_user_id) VALUES ($1,'Fixture','City','IN',$2) RETURNING id", ['onboarding-'+key+'-'+suffix,actor]);
    set(res.rows[0].id);
  }
});
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = 'test-only-key';
  process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED = 'true';
  getAuth.mockReturnValue({isAuthenticated:true,userId:actor,orgId:null});
  getOrganization.mockReset().mockImplementation(async ({organizationId}) => ({id:organizationId}));
});
afterAll(async () => {
  try {
    await pool.query('UPDATE locations SET clerk_organization_id=$1 WHERE id=$2', [previousLegacyOrg,legacy]);
    await pool.query('DELETE FROM platform_audit_events WHERE actor_clerk_user_id=$1', [actor]);
    await pool.query('DELETE FROM locations WHERE created_by_clerk_user_id=$1', [actor]);
    await pool.query('DELETE FROM platform_admins WHERE clerk_user_id=$1', [actor]);
  } finally {
    for (const [name,value] of Object.entries(original)) {if(value===undefined) delete process.env[name]; else process.env[name]=value;}
    await pool.end();
  }
});

test('platform allowlist protects summary, audit and every mutation regardless of org role', async () => {
  getAuth.mockReturnValue({isAuthenticated:true,userId:'unlisted_'+key,orgId:'org_test',has:()=>true});
  for (const pathname of ['summary','audit','locations?state=draft']) expect((await request(app).get('/api/platform/'+pathname)).status).toBe(403);
  for (const action of ['organization','suspend','resume','invitation-preview']) expect((await post(a,action)).status).toBe(403);
  getAuth.mockReturnValue({isAuthenticated:false});
  expect((await post(a,'organization',{organizationId:org})).status).toBe(401);
  expect(getOrganization).not.toHaveBeenCalled();
});
test('validation rejects bad bigint IDs, privileged inputs, invalid filters and legacy management', async () => {
  for (const id of ['0','9223372036854775808','1.5']) expect((await post(id,'organization',{organizationId:org})).status).toBe(422);
  for (const body of [{organizationId:'invalid'}, {organizationId:org, status:'active'}, {organizationId:org, role:'org:admin'}]) {
    expect((await post(a,'organization',body)).status).toBe(422);
  }
  expect((await post(a,'invitation-preview',{role:'org:admin'})).status).toBe(422);
  expect((await request(app).get('/api/platform/locations?state=active')).status).toBe(422);
  expect((await request(app).get('/api/platform/audit?page=0')).status).toBe(422);
  expect((await post(legacy,'organization',{organizationId:org})).status).toBe(409);
  expect((await post(legacy,'suspend')).status).toBe(409);
  expect(getOrganization).not.toHaveBeenCalled();
});
test('disabled and failed provider verification leave the draft and audit untouched', async () => {
  process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED='false';
  expect((await post(a,'organization',{organizationId:org})).status).toBe(503);
  expect(getOrganization).not.toHaveBeenCalled();
  process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED='true';
  getOrganization.mockRejectedValueOnce({status:404,message:'private details'});
  const res = await post(a,'organization',{organizationId:org});
  expect(res.status).toBe(422);
  expect(JSON.stringify(res.body)).not.toContain('private details');
  expect((await pool.query('SELECT organization_candidate_id FROM locations WHERE id=$1',[a])).rows[0].organization_candidate_id).toBeNull();
  expect((await pool.query('SELECT count(*)::int n FROM platform_audit_events WHERE location_id=$1',[a])).rows[0].n).toBe(0);
});
test('concurrent candidate reservations are unique; same candidate retry is idempotent and operational status unchanged', async () => {
  const attempts = await Promise.all([post(a,'organization',{organizationId:org}),post(b,'organization',{organizationId:org})]);
  expect(attempts.map(r=>r.status).sort()).toEqual([200,409]);
  const winner = attempts.find(r=>r.status===200).body.data.id;
  const loser = winner===a?b:a;
  expect((await post(winner,'organization',{organizationId:org})).status).toBe(200);
  expect((await post(winner,'organization',{organizationId:'org_different_'+key})).status).toBe(409);
  const candidate=(await pool.query('SELECT status,clerk_organization_id,organization_candidate_id FROM locations WHERE id=$1',[winner])).rows[0];
  expect(candidate).toEqual({status:'draft',clerk_organization_id:null,organization_candidate_id:org});
  expect((await pool.query("SELECT count(*)::int n FROM platform_audit_events WHERE location_id=$1 AND action='organization_verified'",[winner])).rows[0].n).toBe(1);
  // The unique reservation also covers the existing legacy mapping.
  await expect(pool.query('UPDATE locations SET clerk_organization_id=$1 WHERE id=$2',[org,legacy])).rejects.toMatchObject({code:'23505'});
  const legacyOrg='org_legacy_'+key;
  await pool.query('UPDATE locations SET clerk_organization_id=$1 WHERE id=$2',[legacyOrg,legacy]);
  try {expect((await post(loser,'organization',{organizationId:legacyOrg})).status).toBe(409);}
  finally {await pool.query('UPDATE locations SET clerk_organization_id=$1 WHERE id=$2',[previousLegacyOrg,legacy]);}
});
test('onboarding suspend/resume are idempotent and staff previews are non-delivering', async () => {
  const winner=c, loser=d;
  const candidate='org_pause_'+key;
  expect((await post(winner,'organization',{organizationId:candidate})).status).toBe(200);
  getOrganization.mockClear();
  expect((await post(loser,'invitation-preview')).status).toBe(409);
  const paused=await Promise.all([post(winner,'suspend'),post(winner,'suspend')]);
  expect(paused.map(r=>r.status)).toEqual([200,200]);
  expect((await post(winner,'invitation-preview')).status).toBe(409);
  expect((await post(winner,'organization',{organizationId:candidate})).status).toBe(409);
  expect((await post(winner,'resume')).status).toBe(200);
  expect((await post(winner,'resume')).status).toBe(200);
  const preview=await post(winner,'invitation-preview');
  expect(preview.body.data).toEqual({role:'org:member',delivery:'disabled'});
  const summary=await request(app).get('/api/platform/summary');
  expect(summary.body.data).toMatchObject({verification_enabled:true});
  const list=await request(app).get('/api/platform/locations?state=verified&limit=100');
  expect(list.body.data.some(row=>row.id===winner&&row.status==='draft')).toBe(true);
  const audit=await request(app).get('/api/platform/audit?limit=100');
  expect(audit.headers['cache-control']).toBe('no-store');
  const actions=audit.body.data.filter(row=>row.actor_clerk_user_id===actor).map(row=>row.action);
  expect(actions).toEqual(expect.arrayContaining(['organization_verified','onboarding_suspended','onboarding_resumed','staff_invitation_previewed']));
  expect(actions.filter(action=>action==='onboarding_suspended')).toHaveLength(1);
  expect(actions.filter(action=>action==='onboarding_resumed')).toHaveLength(1);
  expect(getOrganization).not.toHaveBeenCalled();
});

test('008 is additive; legacy mappings, venue gates and disabled RLS remain intact', async () => {
  const { loadMigrations } = require('../src/db/migrate');
  const client=await pool.connect();
  const schema='platform_upgrade_'+randomUUID().replace(/-/g,'');
  try {
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA '+schema);
    await client.query('SET LOCAL search_path TO '+schema);
    const migrations=loadMigrations();
    for(const m of migrations.filter(m=>m.version<=7)) await client.query(m.sql);
    await client.query("UPDATE locations SET clerk_organization_id='org_fixture' WHERE slug='science-express'");
    const before=(await client.query('SELECT * FROM locations')).rows;
    await client.query(migrations.find(m=>m.version===8).sql);
    const after=(await client.query('SELECT * FROM locations')).rows;
    expect(after.map(({organization_candidate_id,organization_verified_at,onboarding_suspended_at,...row})=>row)).toEqual(before);
    expect(after[0]).toMatchObject({organization_candidate_id:null,organization_verified_at:null,onboarding_suspended_at:null});
    const rls=(await client.query("SELECT relrowsecurity FROM pg_class WHERE relnamespace=$1::regnamespace AND relname IN ('slots','bookings','notifications')",[schema])).rows;
    expect(rls).toHaveLength(3);
    expect(rls.every(r=>!r.relrowsecurity)).toBe(true);
    await client.query('SAVEPOINT bad_legacy');
    await expect(client.query("UPDATE locations SET onboarding_suspended_at=NOW() WHERE slug='science-express'")).rejects.toMatchObject({code:'23514'});
    await client.query('ROLLBACK TO SAVEPOINT bad_legacy');
    const draft=(await client.query("INSERT INTO locations(slug,name,city,country_code,created_by_clerk_user_id) VALUES ('fixture','Draft','City','IN','fixture') RETURNING id")).rows[0].id;
    await client.query('SAVEPOINT bad_binding');
    await expect(client.query("UPDATE locations SET clerk_organization_id='org_other' WHERE id=$1",[draft])).rejects.toMatchObject({code:'23514'});
    await client.query('ROLLBACK TO SAVEPOINT bad_binding');
  } finally {await client.query('ROLLBACK');client.release();}
});
