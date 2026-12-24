import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stagingApiConfig } from '../run-staging-api.mjs';
import { rlsConfig, catalogSafe, rehearseRls } from '../rehearse-rls.mjs';
const local = 'postgresql://owner:fixture@127.0.0.1:5432/crowdcast_staging_roles';
const roleEnv = Object.fromEntries(['API','WORKER','ML','PLATFORM'].map(r=>[
  'CROWDCAST_STAGING_'+r+'_DATABASE_URL',local.replace('owner:',r.toLowerCase()+':')
]));
const apiEnv = {...roleEnv,CROWDCAST_STAGING_ROLE_VERIFY:'1',CROWDCAST_STAGING_API_RUN:'1',
  CLERK_SECRET_KEY:'sk_test_fixture',CLERK_PUBLISHABLE_KEY:'pk_test_fixture'};
test('local staging API requires distinct four-role configuration and test credentials',()=>{
  assert.equal(stagingApiConfig(apiEnv).platform.user,'platform');
  for (const override of [{CROWDCAST_STAGING_API_RUN:'0'},{NODE_ENV:'production'},{CLERK_SECRET_KEY:'sk_live_fixture'},
    {CROWDCAST_STAGING_PLATFORM_DATABASE_URL:roleEnv.CROWDCAST_STAGING_API_DATABASE_URL},
    {CROWDCAST_STAGING_ML_DATABASE_URL:local.replace('127.0.0.1','example.invalid')}]) {
    assert.throws(()=>stagingApiConfig({...apiEnv,...override}));
  }
});
test('RLS rehearsal is restricted to the explicitly named empty local roles database',()=>{
  const env={CROWDCAST_STAGING_RLS_REHEARSAL:'1',CROWDCAST_STAGING_RLS_OWNER_DATABASE_URL:local};
  assert.equal(rlsConfig(env).database,'crowdcast_staging_roles');
  for(const override of [{CROWDCAST_STAGING_RLS_REHEARSAL:'0'},
    {CROWDCAST_STAGING_RLS_OWNER_DATABASE_URL:local.replace('127.0.0.1','localhost')},
    {CROWDCAST_STAGING_RLS_OWNER_DATABASE_URL:local.replace('_roles','_local')},
    {CROWDCAST_STAGING_RLS_OWNER_DATABASE_URL:local+'?sslmode=disable'}])
    assert.throws(()=>rlsConfig({...env,...override}));
});
test('catalog fails closed for missing policies, gates or enabled RLS',()=>{
  const rows=['slots','visitors','school_groups','bookings','visit_events','notifications','forecast_snapshots']
    .map(name=>({name,owned:true,policy:true,gate:true,enabled:false,forced:false}));
  assert.equal(catalogSafe(rows),true);
  for (const key of ['owned','policy','gate','enabled','forced']) {
    assert.equal(catalogSafe([{...rows[0],[key]:!rows[0][key]},...rows.slice(1)]),false);
  }
  assert.equal(catalogSafe(rows.slice(1)),false);
});
test('failed rehearsal preflight rolls back without issuing RLS statements',async()=>{
  const calls=[];
  const client={query:async(sql)=>{calls.push(sql);return {rows:[]};}};
  await assert.rejects(rehearseRls(client,{database:'crowdcast_staging_roles',host:'127.0.0.1',user:'owner'}),/identity mismatch/);
  assert.equal(calls.at(-1),'ROLLBACK');
  assert.equal(calls.some(s=>s.includes('ALTER TABLE')),false);
});
