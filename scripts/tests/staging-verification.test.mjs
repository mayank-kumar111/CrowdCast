import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stagingConfig, verifyStaging } from '../verify-staging.mjs';
import { runtimeConfig, verifyCatalog, verifyRuntimeRoles } from '../verify-runtime-roles.mjs';

const keys=['LEGACY_ADMIN','LEGACY_STAFF','DRAFT_ADMIN','DRAFT_STAFF','PLATFORM'];
const env={CROWDCAST_STAGING_VERIFY:'1',CROWDCAST_STAGING_API_URL:'http://127.0.0.1:5000',
  CROWDCAST_STAGING_DRAFT_SLUG:'test-draft',CROWDCAST_STAGING_FIXTURE_CODE:'ABC123',CROWDCAST_STAGING_FIXTURE_REF:'TEST-REF',
  ...Object.fromEntries(keys.map((key,i)=>['CROWDCAST_STAGING_'+key+'_TOKEN','header.payload.signature'+i]))};
const checks=['tables_present','policies_present','legacy_write_gates_present','rls_disabled','durable_claim_columns_present',
  'legacy_organization_bound','no_nonlegacy_bindings','tenant_context_enforced','nonlegacy_discovery_blocked',
  'provider_writes_disabled','staging_test_clerk_configured','staging_workers_configured_off'];
const ready={ready:false,checks:Object.fromEntries(checks.map(k=>[k,true])),release_evidence:{activation_approval:'not_granted'}};
const response=(status,data)=>({status,json:async()=>status===200?{success:true,data}:{success:false}});
const mockedApi=(config,opts={})=>async (url,init)=>{
  assert.equal(new URL(url).origin,config.origin);
  assert.equal(init.redirect,'error');
  const path=url.slice(config.origin.length+4);
  const name=Object.keys(config.tokens).find(k=>'Bearer '+config.tokens[k]===init.headers.authorization);
  const draft=name==='draftAdmin'||name==='draftStaff';
  assert.ok(init.method==='GET'||(init.method==='POST'&&path==='/visit-events/verify-ticket'));
  if(path==='/platform/readiness') return name==='platform'?response(200,{...ready,...opts.ready}):response(403);
  if(path==='/auth/me') return response(200,{user_id:'user_'+(opts.duplicate?'same':name),organization_id:name==='platform'?null:draft?'org_b':'org_a',
    organization_role:name?.endsWith('Admin')?'org:admin':'org:member'});
  if(path.startsWith('/platform/locations')) return response(200,[{slug:config.slug,status:'draft',organization_candidate_id:'org_b',organization_verified_at:'fixture'}]);
  if(path==='/venues') return response(200,[{slug:'science-express'}]);
  if(path.startsWith('/venues/')) return response(404);
  if(!name) return response(401);
  if(name==='platform') return response(403);
  if(draft) return response(opts.foreignAllowed?200:403,{});
  if(path.startsWith('/notifications/reconciliation/items')) return name==='legacyAdmin'?
    {status:200,json:async()=>({success:true,data:[{id:'1'}],release_clear:false})}:response(403);
  if(path==='/notifications/reconciliation') return name==='legacyAdmin'?response(200,{release_clear:false,provider_evidence_required:true,needs_cutover_review:0}):response(403);
  if(path==='/visit-events/verify-ticket') return JSON.parse(init.body).venue_slug===config.slug?response(404):response(200,{booking_ref:config.ref});
  if(path==='/visit-events/'+config.ref) return response(200,{booking_ref:config.ref,events:[{}]});
  return response(200,{});
};

test('HTTP verifier requires distinct session tokens, synthetic ticket and numeric loopback origin',()=>{
  assert.equal(stagingConfig(env).origin,env.CROWDCAST_STAGING_API_URL);
  for (const overrides of [{CROWDCAST_STAGING_VERIFY:'0'},{CROWDCAST_STAGING_API_URL:'https://example.org'},
    {CROWDCAST_STAGING_API_URL:'http://localhost:5000'},{CROWDCAST_STAGING_API_URL:'http://127.0.0.1:5000/other'},
    {CROWDCAST_STAGING_DRAFT_SLUG:'science-express'},{CROWDCAST_STAGING_PLATFORM_TOKEN:env.CROWDCAST_STAGING_LEGACY_ADMIN_TOKEN},
    {CROWDCAST_STAGING_FIXTURE_CODE:''}]) assert.throws(()=>stagingConfig({...env,...overrides}));
});
test('two organization matrix passes only valid legacy and denied draft checks, with no mutating URLs',async()=>{
  const config=stagingConfig(env);
  const results=await verifyStaging(config,mockedApi(config));
  assert.ok(results.length>=25);
  assert.ok(results.every(r=>r.ok));
  assert.ok(!JSON.stringify(results).includes(config.code));
  assert.ok(!JSON.stringify(results).includes(config.tokens.platform));
  const failures=await verifyStaging(config,mockedApi(config,{foreignAllowed:true}));
  assert.ok(failures.some(r=>r.name==='draftStaff foreign QR denied'&&!r.ok));
});
test('unsafe preflight aborts before other sessions, duplicate identities abort before operational probes',async()=>{
  const config=stagingConfig(env);
  let count=0;
  const bad=await verifyStaging(config,async(url,init)=>{count++;return mockedApi(config,{ready:{ready:true}})(url,init);});
  assert.equal(count,1);
  assert.deepEqual(bad,[{name:'Staging safety preflight',ok:false}]);
  const duplicate=await verifyStaging(config,mockedApi(config,{duplicate:true}));
  assert.deepEqual(duplicate.at(-1),{name:'Distinct users and organizations',ok:false});
});
const roles=['api','worker','ml','platform'];
const dbEnv={CROWDCAST_STAGING_ROLE_VERIFY:'1',...Object.fromEntries(roles.map(r=>['CROWDCAST_STAGING_'+r.toUpperCase()+'_DATABASE_URL','postgresql://'+r+':fake@127.0.0.1:5432/crowdcast_staging_fixture']))};
const rowFor=(role,config)=>({database:config.database,address:config.host,login:config.user,effective:config.user,safe_login:true,
  no_privileged_membership:true,no_ddl:true,no_table_owner:true,effective_group:true,no_destructive_privileges:true,
  memberships:['crowdcast_'+role+'_runtime'],forecast_update:false,org_binding:false,location_activation:false,public_activation:false,
  forecast_insert:role==='api',booking_insert:role==='api',visitor_read:role==='api',delivery_claim:role==='worker',
  notification_read:['api','worker'].includes(role),attendance_read:['api','ml'].includes(role),booking_write:role==='api',provider_read:role==='platform'});
test('runtime role configuration refuses nonlocal, non-staging, duplicate or mismatched connections',()=>{
  assert.equal(runtimeConfig(dbEnv).api.database,'crowdcast_staging_fixture');
  for(const bad of ['postgresql://api:fake@remote:5432/crowdcast_staging_fixture','postgresql://api:fake@127.0.0.1:5432/postgres',
    dbEnv.CROWDCAST_STAGING_WORKER_DATABASE_URL,'postgresql://api:fake@127.0.0.1:5432/crowdcast_staging_other',
    'postgresql://api:fake@127.0.0.1:5432/crowdcast_staging_fixture?options=bad'])
    assert.throws(()=>runtimeConfig({...dbEnv,CROWDCAST_STAGING_API_DATABASE_URL:bad}));
});
test('effective catalog privilege matrix rejects owner, cross-group, activation and PII access',()=>{
  const configs=runtimeConfig(dbEnv);
  for(const role of roles) assert.ok(verifyCatalog(rowFor(role,configs[role]),role,configs[role]));
  const worker=rowFor('worker',configs.worker);
  for(const override of [{no_table_owner:false},{memberships:['crowdcast_worker_runtime','crowdcast_api_runtime']},
    {public_activation:true},{visitor_read:true},{forecast_insert:true},{safe_login:false}])
    assert.equal(verifyCatalog({...worker,...override},'worker',configs.worker),false);
});
test('runtime pool checks rollback and reuses the backend with no scope leakage',async()=>{
  const configs=runtimeConfig(dbEnv);
  class FakePool {
    constructor(config){this.config=config;this.scope=null;}
    async connect(){return {query:async(sql)=>{
      if(sql==='BEGIN READ ONLY') return {};
      if(sql.startsWith('SELECT current_database')) return {rows:[rowFor(this.config.user,this.config)]};
      if(sql.startsWith('SELECT pg_backend_pid')) return {rows:[{pid:11,scope:this.scope}]};
      if(sql.startsWith('SELECT set_config')) {this.scope='9007199254740993';return {};}
      if(sql==='ROLLBACK'){if(this.config.user!=='worker') this.scope=null;return {};}
      throw new Error('Unexpected SQL');
    },release(){}};}
    async end(){}
  }
  const results=await verifyRuntimeRoles(configs,FakePool);
  assert.equal(results.length,8);
  assert.deepEqual(results.filter(r=>!r.ok),[{name:'worker pooled scope cleanup',ok:false}]);
});
