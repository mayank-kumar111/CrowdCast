import {test} from 'node:test';
import assert from 'node:assert/strict';
import cfg from '../../server/src/db/cloudStagingConfig.js';
import {verifyCloudRoles} from '../verify-cloud-runtime.mjs';
import {verifyCatalog} from '../verify-runtime-roles.mjs';
const p='CROWDCAST_CLOUD_STAGING_',host='ep-fresh-staging-abc.c-4.us-east-2.aws.neon.tech',database='crowdcast_staging_cloud_test';
const flags={NODE_ENV:'production',PLATFORM_PROVIDER_ENVIRONMENT:'staging',TENANT_CONTEXT_ENFORCED:'true',
  PLATFORM_PROVIDER_WRITES_ENABLED:'false',NOTIFICATION_WORKER_ENABLED:'false',FORECAST_SCHEDULER_ENABLED:'false',
  [p+'RUNTIME']:'1',[p+'FRESH_NONPRODUCTION_CONFIRMED']:'yes',[p+'REVIEWED_DIRECT_HOST']:host,[p+'DATABASE_NAME']:database};
const url=role=>'postgresql://crowdcast_cloud_staging_'+role+'_login:secret_'+role+'@'+host+'/'+database+'?sslmode=verify-full';
const env={...flags,[p+'API_DATABASE_URL']:url('api'),[p+'PLATFORM_DATABASE_URL']:url('platform'),
  CLERK_SECRET_KEY:'sk_test_fixture',CLERK_PUBLISHABLE_KEY:'pk_test_fixture',CLIENT_URL:'https://crowdcast-staging-client.onrender.com',
  ML_API_URL:'https://crowdcast-staging-ml.onrender.com',ML_API_KEY:'a'.repeat(32),BOOKING_MANAGEMENT_SECRET:'b'.repeat(32),
  ARCJET_ENABLED:'false',PORT:'10000'};
test('exact separate TLS connections, no owner, workers or unrelated credentials',()=>{
  const configs=cfg.apiConfig(env);
  assert.equal(configs.port,10000);assert.equal(configs.api.ssl.rejectUnauthorized,true);
  assert.notEqual(configs.api.user,configs.platform.user);
  for(const patch of [{DATABASE_URL:url('api')},{[p+'OWNER_DATABASE_URL']:url('api')},{[p+'WORKER_DATABASE_URL']:url('worker')},
    {[p+'ML_DATABASE_URL']:url('ml')},{NOTIFICATION_WORKER_ENABLED:'true'},{FORECAST_SCHEDULER_ENABLED:'true'},
    {PLATFORM_PROVIDER_WRITES_ENABLED:'true'},{TENANT_CONTEXT_ENFORCED:'false'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},
    {CLERK_SECRET_KEY:'sk_live_fixture'},{CLIENT_URL:'https://other.example.com'},{ML_API_URL:'https://other.example.com'},
    {ML_API_KEY:'short'},{RESEND_API_KEY:'test'},{PORT:'0'},
    {[p+'PLATFORM_DATABASE_URL']:url('platform').replace('secret_platform','secret_api')}])
    assert.throws(()=>cfg.apiConfig({...env,...patch}));
});
test('every runtime login refuses pooled, audited, mismatched, non-TLS or owner URL',()=>{
  for(const role of ['api','platform','ml','worker']){
    const key=p+role.toUpperCase()+'_DATABASE_URL';
    const e={...flags,[key]:url(role)};
    assert.equal(cfg.roleConfig(role,e).user,'crowdcast_cloud_staging_'+role+'_login');
    for(const patch of [{[key]:url(role).replace('verify-full','require')},
      {[key]:url(role)+'&options=bad'},{[key]:url(role).replace('staging_cloud_test','neondb')},{[key]:url(role).replace('crowdcast_cloud_staging_'+role+'_login','neondb_owner')},
      ...['ep-frosty-sound-axbsjoef','ep-solitary-mode-ax285iot-fmk','ep-fresh-staging-abc-pooler'].map(n=>{
        const h=host.replace('ep-fresh-staging-abc',n);return {[p+'REVIEWED_DIRECT_HOST']:h,[key]:url(role).replace(host,h)};
      })]) assert.throws(()=>cfg.roleConfig(role,{...e,...patch}));
  }
});
test('hosted pool never falls back before approved launcher; default path unchanged',()=>{
  assert.equal(cfg.hostedPoolConfig('api',{}),null);
  assert.throws(()=>cfg.hostedPoolConfig('api',env));
  assert.throws(()=>cfg.hostedPoolConfig('api',{[p+'RUNTIME']:'true'}));
  assert.throws(()=>cfg.hostedPoolConfig('api',{[p+'API_DATABASE_URL']:url('api')}));
  assert.throws(()=>cfg.hostedPoolConfig('platform',env));
});
const role='api',config=cfg.roleConfig(role,env);
const row={database,user:config.user,login:config.user,effective:config.user,address:'10.0.0.1',
  safe_login:true,no_privileged_membership:true,no_ddl:true,no_table_owner:true,effective_group:true,no_destructive_privileges:true,
  memberships:['crowdcast_api_runtime'],forecast_update:false,org_binding:false,location_activation:false,public_activation:false,
  forecast_insert:true,booking_insert:true,visitor_read:true,delivery_claim:false,notification_read:true,attendance_read:true,booking_write:true,provider_read:false,cloud_safe:true,cloud_connect_isolated:true};
test('cloud catalog trusts verified TLS hostname not backend IP; rejects RLS, temp, elevated and mismatched roles',()=>{
  assert.equal(verifyCatalog(row,role,config),false);
  assert.equal(verifyCatalog(row,role,config,{directLoopback:false}),true);
  for(const x of [{cloud_safe:false},{cloud_connect_isolated:false},{cloud_connect_isolated:undefined},{safe_login:false},{effective:'other'},{memberships:['crowdcast_worker_runtime']},{provider_read:true}])
    assert.equal(verifyCatalog({...row,...x},role,config,{directLoopback:false}),false);
});
test('single service preflight does not require other role credentials and rolls back scope',async()=>{
  const queries=[];let scope=null;
  class Pool {
    constructor(c){assert.equal(c.user,config.user);}
    async connect(){return {query:async(sql)=>{
      queries.push(sql);
      if(sql.includes('AS database'))return {rows:[row]};
      if(sql.includes('pg_backend_pid'))return {rows:[{pid:1,scope}]};
      if(sql.includes('set_config'))scope='9007199254740993';
      if(sql==='ROLLBACK')scope=null;
      return {rows:[]};
    },release(){}};}
    async end(){}
  }
  const r=await verifyCloudRoles({api:config},Pool);
  assert.equal(r.length,2);assert.ok(r.every(x=>x.ok));assert.ok(queries.includes('BEGIN READ ONLY'));assert.ok(queries.includes('ROLLBACK'));
});
