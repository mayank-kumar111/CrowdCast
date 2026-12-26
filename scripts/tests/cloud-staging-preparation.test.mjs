import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cloudConfig,loadPlan,preflightMatches,initializeCloudStaging,grantsMatch} from '../prepare-cloud-staging.mjs';

const pre='CROWDCAST_CLOUD_STAGING_';
const host='ep-new-fixture-test.c-4.us-east-2.aws.neon.tech';
const database='crowdcast_staging_cloud_fixture';
const user='crowdcast_staging_owner';
const env=Object.fromEntries(Object.entries({REVIEWED_DIRECT_HOST:host,DATABASE_NAME:database,OWNER_NAME:user,
  APPROVAL:'initialize-empty-synthetic-staging',FRESH_NONPRODUCTION_CONFIRMED:'yes',
  OWNER_DATABASE_URL:'postgresql://'+user+':fake%40secret@'+host+'/'+database+'?sslmode=verify-full'}).map(([k,v])=>[pre+k,v]));
const cfg=cloudConfig(env);
const plan=await loadPlan();

test('offline plan loads exactly 12 immutable migration ledger entries and reviewed grants',()=>{
  assert.deepEqual(plan.migrations.map(m=>m.version),Array.from({length:12},(_,i)=>i+1));
  assert.ok(plan.migrations.every(m=>m.checksum===createHash('sha256').update(m.sql,'utf8').digest('hex')));
  assert.match(plan.grants,/CREATE ROLE crowdcast_api_runtime NOLOGIN/);
  assert.match(plan.grants,/GRANT SELECT, INSERT ON public.forecast_snapshots/);
});
test('requires separate explicit authorization, exact reviewed direct host, staging database, owner and verified TLS',()=>{
  assert.equal(cfg.password,'fake@secret'); assert.equal(cfg.ssl.rejectUnauthorized,true);
  for(const patch of [{APPROVAL:'no'},{FRESH_NONPRODUCTION_CONFIRMED:'no'},{DATABASE_NAME:'neondb'},
    {OWNER_NAME:'neondb_owner'},{REVIEWED_DIRECT_HOST:'ep-other.us-east-2.aws.neon.tech'},
    {OWNER_DATABASE_URL:env[pre+'OWNER_DATABASE_URL'].replace('verify-full','require')},
    {OWNER_DATABASE_URL:env[pre+'OWNER_DATABASE_URL']+'&options=bad'},
    {OWNER_DATABASE_URL:env[pre+'OWNER_DATABASE_URL'].replace(host,host+':1234')},
    {OWNER_DATABASE_URL:env[pre+'OWNER_DATABASE_URL'].replace(host,'evil.example.com')},
    {OWNER_DATABASE_URL:env[pre+'OWNER_DATABASE_URL']+'#x'},
    {OWNER_DATABASE_URL:env[pre+'OWNER_DATABASE_URL'].replace('fake%40secret','%00')}])
    assert.throws(()=>cloudConfig({...env,...Object.fromEntries(Object.entries(patch).map(([k,v])=>[pre+k,v]))}));
});
test('audited production and cloned staging endpoints, compute variants and pooled hosts are refused even if approved',()=>{
  for(const endpoint of ['ep-frosty-sound-axbsjoef','ep-frosty-sound-axbsjoef-qwv',
    'ep-solitary-mode-ax285iot','ep-solitary-mode-ax285iot-fmk','ep-new-fixture-test-pooler']){
    const h=endpoint+'.c-4.us-east-2.aws.neon.tech';
    assert.throws(()=>cloudConfig({...env,[pre+'REVIEWED_DIRECT_HOST']:h,[pre+'OWNER_DATABASE_URL']:env[pre+'OWNER_DATABASE_URL'].replace(host,h)}));
  }
});
const before={database,owner:user,login:user,owner_ok:true,empty_schema:true,roles_absent:true,default_acl_clean:true,isolated_database:true,no_other_sessions:true};
const after={migrations:12,legacy_only:true,single_location:true,no_admin:true,no_delivery:true,fixture:true,rls_off:true,disabled_roles:true};
const grantRows=['api','worker','ml','platform'].map(role=>({login:'crowdcast_cloud_staging_'+role+'_login',
  memberships:['crowdcast_'+role+'_runtime'],no_privileged_membership:true,no_ddl:true,no_owner_or_destructive:true,
  no_activation:true,booking_insert:role==='api',visitor_read:role==='api',delivery_claim:role==='worker',
  notification_read:role==='api'||role==='worker',attendance_read:role==='api'||role==='ml',provider_read:role==='platform'}));
function fake({preflight=before,postflight=after,grants=grantRows,failAt}={}){
  const calls=[];
  return {calls,client:{query:async(sql,params)=>{
    calls.push({sql,params});
    if(failAt && sql.includes(failAt))throw Error('simulated failure');
    if(sql.includes('AS owner_ok'))return {rows:[preflight]};
    if(sql.includes('AS disabled_roles'))return {rows:[postflight]};
    if(sql.includes('AS no_owner_or_destructive'))return {rows:grants};
    return {rows:[]};
  }}};
}
test('owner, identity, emptiness, sibling database, connection and role collision checks must all pass',async()=>{
  for(const override of [{database:'neondb'},{owner:'owner'},{login:'other'},
    ...['owner_ok','empty_schema','roles_absent','default_acl_clean','isolated_database','no_other_sessions'].map(k=>({[k]:false}))]){
    const f=fake({preflight:{...before,...override}});
    assert.equal(preflightMatches({...before,...override},cfg),false);
    await assert.rejects(initializeCloudStaging(f.client,cfg,plan));
    assert.equal(f.calls.at(-1).sql,'ROLLBACK');
    assert.ok(!f.calls.some(x=>/^CREATE|^REVOKE|^GRANT/.test(x.sql)));
  }
});
test('initializer writes migrations and ledger, synthetic fixture and disabled roles in one transaction',async()=>{
  const f=fake();
  await initializeCloudStaging(f.client,cfg,plan);
  assert.equal(f.calls[0].sql,'BEGIN');assert.equal(f.calls.at(-1).sql,'COMMIT');
  assert.equal(f.calls.filter(x=>x.sql.startsWith('INSERT INTO public.schema_migrations')).length,12);
  assert.ok(f.calls.filter(x=>x.sql.startsWith('INSERT INTO public.schema_migrations')).every((x,i)=>x.params[2]===plan.migrations[i].checksum));
  assert.equal(f.calls.filter(x=>x.sql.startsWith('CREATE ROLE crowdcast_cloud_staging_')&&x.sql.includes(' NOLOGIN ')).length,4);
  assert.equal(f.calls.filter(x=>x.sql.startsWith('GRANT crowdcast_')).length,4);
  assert.ok(f.calls.some(x=>x.sql.includes('fixture@example.invalid')));
  assert.ok(!f.calls.some(x=>x.sql.includes('fake@secret')));
});
test('DDL, migration, grant or postflight failure rolls back and never commits',async()=>{
  for(const failAt of ['CREATE TABLE public.schema_migrations','WITH s AS','CREATE ROLE crowdcast_api_runtime','CREATE ROLE crowdcast_cloud_staging_ml_login']){
    const f=fake({failAt});await assert.rejects(initializeCloudStaging(f.client,cfg,plan));
    assert.equal(f.calls.at(-1).sql,'ROLLBACK');assert.ok(!f.calls.some(x=>x.sql==='COMMIT'));
  }
  for(const key of ['legacy_only','single_location','no_admin','no_delivery','fixture','rls_off','disabled_roles','migrations']){
    const f=fake({postflight:{...after,[key]:false}});await assert.rejects(initializeCloudStaging(f.client,cfg,plan));
    assert.equal(f.calls.at(-1).sql,'ROLLBACK');assert.ok(!f.calls.some(x=>x.sql==='COMMIT'));
  }
});

test('effective grants must deny elevated roles and cross-role access before commit',async()=>{
  assert.ok(grantsMatch(grantRows));
  for(const patch of [{no_ddl:false},{no_activation:false},{no_owner_or_destructive:false},
    {no_privileged_membership:false},{memberships:['crowdcast_api_runtime','crowdcast_platform_runtime']},{provider_read:true}]){
    const grants=[{...grantRows[0],...patch},...grantRows.slice(1)];
    assert.equal(grantsMatch(grants),false);
    const f=fake({grants});await assert.rejects(initializeCloudStaging(f.client,cfg,plan));
    assert.equal(f.calls.at(-1).sql,'ROLLBACK');
  }
});
