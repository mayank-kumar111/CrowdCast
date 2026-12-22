'use strict';
// Full Express/DB regression, no live Clerk or email. All provider HTTP is mocked.
jest.mock('@clerk/express',()=>({getAuth:jest.fn(),clerkMiddleware:()=> (req,res,next)=>next()}));
const request=require('supertest');
const {randomUUID}=require('node:crypto');
const {getAuth}=require('@clerk/express');
const app=require('../server');
const {pool}=require('../src/db/pool');
const key=randomUUID(), actor='user_provider_'+key;
const names=['PLATFORM_PROVIDER_WRITES_ENABLED','PLATFORM_PROVIDER_ENVIRONMENT','TENANT_CONTEXT_ENFORCED','CLERK_SECRET_KEY','PLATFORM_INVITATION_DEDUP_KEY'];
const original=Object.fromEntries(names.map(k=>[k,process.env[k]]));
const originalFetch=global.fetch;
let legacy,previousOrg;
const orgs=new Map(), invitations=new Map();
let loseNextPost=false, loseNextRevoke=false;

function mockProvider(url,options) {
  const path=new URL(url).pathname.replace(/^\/v1/,'');
  const method=options.method;
  const body=options.body?JSON.parse(options.body):null;
  if(method==='POST'&&path==='/organizations'){
    const org={id:'org_'+randomUUID(),slug:body.slug,private_metadata:body.private_metadata};
    orgs.set(org.id,org);
    if(loseNextPost){loseNextPost=false;throw new Error('ambiguous provider response');}
    return {ok:true,json:async()=>org};
  }
  let match=path.match(/^\/organizations\/([^/]+)$/);
  if(method==='GET'&&match){
    const org=orgs.get(match[1])||[...orgs.values()].find(o=>o.slug===match[1]);
    return org?{ok:true,json:async()=>org}:{ok:false};
  }
  match=path.match(/^\/organizations\/([^/]+)\/invitations$/);
  if(method==='POST'&&match){
    const row={id:'orginv_'+randomUUID(),organization_id:match[1],email_address:body.email_address,role:body.role,status:'pending',private_metadata:body.private_metadata};
    invitations.set(row.id,row);
    if(loseNextPost){loseNextPost=false;throw new Error('ambiguous provider response');}
    return {ok:true,json:async()=>row};
  }
  match=path.match(/^\/organizations\/([^/]+)\/invitations\/([^/]+)(\/revoke)?$/);
  if(match){
    const row=invitations.get(match[2]);
    if(!row||row.organization_id!==match[1])return {ok:false};
    if(method==='POST'&&match[3]){row.status='revoked';if(loseNextRevoke){loseNextRevoke=false;throw new Error('unknown revoke');}}
    else if(method!=='GET')throw new Error('Unexpected mocked method');
    return {ok:true,json:async()=>({...row})};
  }
  throw new Error('Unexpected mocked provider request');
}

const endpoint=(id,path)=>'/api/platform/locations/'+id+'/'+path;
const post=(id,path,body={})=>request(app).post(endpoint(id,path)).send(body);
const list=async id=>(await request(app).get(endpoint(id,'provider-operations'))).body.data;
const provision=id=>post(id,'provision-organization',{confirm:'create-test-organization'});
const invite=(id,role,email)=>post(id,role+'-invitation',{email,confirm:'send-test-invitation'});
const reconcile=(id,op,providerId)=>post(id,'provider-operations/'+op+'/reconcile',providerId?{providerId}:{});
const revoke=(id,op)=>post(id,'provider-operations/'+op+'/revoke',{confirm:'revoke-test-invitation'});
const posts=()=>fetch.mock.calls.filter(c=>c[1].method==='POST').length;
async function draft(){
  const {rows:[row]}=await pool.query("INSERT INTO locations(slug,name,city,country_code,created_by_clerk_user_id) VALUES ($1,'Fixture','City','IN',$2) RETURNING id",['provider-'+randomUUID(),actor]);
  return row.id;
}
beforeAll(async()=>{
  await pool.query('INSERT INTO platform_admins(clerk_user_id) VALUES ($1)',[actor]);
  const {rows:[row]}=await pool.query("SELECT id,clerk_organization_id FROM locations WHERE slug='science-express'");
  legacy=row.id;previousOrg=row.clerk_organization_id;
  await pool.query('UPDATE locations SET clerk_organization_id=$1 WHERE id=$2',['org_legacy_'+key,legacy]);
});
beforeEach(()=>{
  Object.assign(process.env,{PLATFORM_PROVIDER_WRITES_ENABLED:'true',PLATFORM_PROVIDER_ENVIRONMENT:'staging',TENANT_CONTEXT_ENFORCED:'true',
    CLERK_SECRET_KEY:'sk_test_fixture',PLATFORM_INVITATION_DEDUP_KEY:'fixture-only-'.repeat(4)});
  getAuth.mockReturnValue({isAuthenticated:true,userId:actor,orgId:null});
  orgs.clear();invitations.clear();loseNextPost=false;loseNextRevoke=false;
  global.fetch=jest.fn(mockProvider);
});
afterAll(async()=>{
  global.fetch=originalFetch;
  try{
    await pool.query('UPDATE locations SET clerk_organization_id=$1 WHERE id=$2',[previousOrg,legacy]);
    await pool.query('DELETE FROM platform_provider_operations WHERE actor_clerk_user_id=$1',[actor]);
    await pool.query('DELETE FROM platform_audit_events WHERE actor_clerk_user_id=$1',[actor]);
    await pool.query('DELETE FROM locations WHERE created_by_clerk_user_id=$1',[actor]);
    await pool.query('DELETE FROM platform_admins WHERE clerk_user_id=$1',[actor]);
  }finally{
    for(const [k,v] of Object.entries(original)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pool.end();
  }
});

test('default gate, compatibility mode, missing legacy mapping, privilege and validation deny before any provider request',async()=>{
  const id=await draft();
  process.env.PLATFORM_PROVIDER_WRITES_ENABLED='false';
  expect((await provision(id)).status).toBe(503);
  process.env.PLATFORM_PROVIDER_WRITES_ENABLED='true';process.env.TENANT_CONTEXT_ENFORCED='false';
  expect((await provision(id)).status).toBe(503);
  process.env.TENANT_CONTEXT_ENFORCED='true';
  await pool.query('UPDATE locations SET clerk_organization_id=NULL WHERE id=$1',[legacy]);
  try{expect((await provision(id)).status).toBe(503);}
  finally{await pool.query('UPDATE locations SET clerk_organization_id=$1 WHERE id=$2',['org_legacy_'+key,legacy]);}
  expect((await post(id,'provision-organization',{confirm:'wrong'})).status).toBe(422);
  expect((await post(id,'staff-invitation',{email:'fake@example.invalid',role:'org:admin',confirm:'send-test-invitation'})).status).toBe(422);
  expect((await provision(legacy)).status).toBe(409);
  getAuth.mockReturnValue({isAuthenticated:true,userId:'unlisted',orgId:'org_test',has:()=>true});
  expect((await provision(id)).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});
test('concurrent provisioning claims exactly one POST, stays draft and creates no operational binding',async()=>{
  const id=await draft();
  const results=await Promise.all([provision(id),provision(id)]);
  expect(results.map(x=>x.status)).toEqual([200,200]);
  expect(posts()).toBe(1);
  const rows=await list(id);expect(rows).toHaveLength(1);expect(rows[0].status).toBe('succeeded');
  const location=(await pool.query('SELECT status,clerk_organization_id,organization_candidate_id FROM locations WHERE id=$1',[id])).rows[0];
  expect(location).toEqual({status:'draft',clerk_organization_id:null,organization_candidate_id:rows[0].provider_id});
  expect(JSON.stringify(rows)).not.toContain('recipient_digest');
});
test('ambiguous create is never re-sent; exact marker reconciles by deterministic slug',async()=>{
  const id=await draft();loseNextPost=true;
  expect((await provision(id)).status).toBe(409);
  const [op]=await list(id);expect(op.status).toBe('needs_review');
  expect((await provision(id)).body.data.status).toBe('needs_review');
  expect(posts()).toBe(1);
  expect((await post(id,'organization',{organizationId:'org_unrelated'})).status).toBe(409);
  const recovered=await reconcile(id,op.id);
  expect(recovered.status).toBe(200);expect(recovered.body.data.status).toBe('succeeded');
  expect(posts()).toBe(1);
});
test('read-only candidates, suspended drafts, and staff before accepted admin cannot receive invitations',async()=>{
  const id=await draft();
  await pool.query("UPDATE locations SET organization_candidate_id=$1,organization_verified_at=NOW() WHERE id=$2",['org_external_'+key,id]);
  expect((await invite(id,'admin','a@example.invalid')).status).toBe(409);
  const managed=await draft();expect((await provision(managed)).status).toBe(200);
  expect((await invite(managed,'staff','s@example.invalid')).status).toBe(409);
  expect((await post(managed,'suspend')).status).toBe(200);
  expect((await invite(managed,'admin','a@example.invalid')).status).toBe(409);
  expect(posts()).toBe(1);
});
test('fixed roles, one initial admin, recipient dedup and acceptance check; no email in local response',async()=>{
  const id=await draft();await provision(id);
  const attempts=await Promise.all([invite(id,'admin','Admin@example.invalid'),invite(id,'admin','admin@example.invalid')]);
  expect(attempts.map(r=>r.status)).toEqual([200,200]);
  expect(posts()).toBe(2);
  const admin=(await list(id)).find(x=>x.kind==='admin_invitation');
  expect(admin.provider_state).toBe('pending');expect(JSON.stringify(admin)).not.toMatch(/example\.invalid|recipient_digest/);
  expect((await invite(id,'admin','other@example.invalid')).status).toBe(409);
  expect((await invite(id,'staff','staff@example.invalid')).status).toBe(409);
  invitations.get(admin.provider_id).status='accepted';
  expect((await reconcile(id,admin.id)).body.data.provider_state).toBe('accepted');
  expect((await invite(id,'staff','admin@example.invalid')).status).toBe(409);
  const staff=await invite(id,'staff','staff@example.invalid');
  expect(staff.status).toBe(200);expect(invitations.get(staff.body.data.provider_id).role).toBe('org:member');
  expect(posts()).toBe(3);
  process.env.PLATFORM_INVITATION_DEDUP_KEY='changed-fixture-key-'.repeat(4);
  expect((await invite(id,'staff','next@example.invalid')).status).toBe(503);
  expect(posts()).toBe(3);
  expect((await revoke(id,admin.id)).status).toBe(409);
});
test('ambiguous invitation and revocation reconcile GET-only, with cross-location access denied',async()=>{
  const id=await draft();const other=await draft();await provision(id);
  loseNextPost=true;
  expect((await invite(id,'admin','reconcile@example.invalid')).status).toBe(409);
  const op=(await list(id)).find(x=>x.kind==='admin_invitation');
  const providerId=[...invitations.values()][0].id;
  expect((await reconcile(other,op.id,providerId)).status).toBe(404);
  expect((await reconcile(id,op.id,providerId)).status).toBe(200);
  loseNextRevoke=true;
  expect((await revoke(id,op.id)).status).toBe(409);
  const count=posts();
  expect((await revoke(id,op.id)).body.data.revoke_state).toBe('needs_review');
  const recovered=await reconcile(id,op.id);
  expect(recovered.body.data).toMatchObject({provider_state:'revoked',revoke_state:'succeeded'});
  expect(posts()).toBe(count);
});

test('009 upgrade preserves draft and legacy state without enabling RLS or creating provider claims',async()=>{
  const {loadMigrations}=require('../src/db/migrate');
  const client=await pool.connect();
  const schema='provider_upgrade_'+randomUUID().replace(/-/g,'');
  try{
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA '+schema);
    await client.query('SET LOCAL search_path TO '+schema);
    const migrations=loadMigrations();
    for(const migration of migrations.filter(m=>m.version<=8))await client.query(migration.sql);
    const before=(await client.query('SELECT * FROM locations ORDER BY id')).rows;
    await client.query(migrations.find(m=>m.version===9).sql);
    expect((await client.query('SELECT * FROM locations ORDER BY id')).rows).toEqual(before);
    expect((await client.query('SELECT count(*)::int AS n FROM platform_provider_operations')).rows[0].n).toBe(0);
    const rls=(await client.query("SELECT relrowsecurity FROM pg_class WHERE relnamespace=$1::regnamespace AND relname IN ('slots','bookings','notifications')",[schema])).rows;
    expect(rls).toHaveLength(3);expect(rls.every(r=>!r.relrowsecurity)).toBe(true);
  }finally{await client.query('ROLLBACK');client.release();}
});
