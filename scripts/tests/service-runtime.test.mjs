import {test} from 'node:test';
import assert from 'node:assert/strict';
import {serviceConfig, rollbackAdapter, rehearseWorker} from '../verify-service-runtime.mjs';

const env={CROWDCAST_STAGING_SERVICE_VERIFY:'1',CROWDCAST_STAGING_ROLE_VERIFY:'1',
  ...Object.fromEntries(['API','WORKER','ML','PLATFORM'].map(r=>[
    'CROWDCAST_STAGING_'+r+'_DATABASE_URL','postgresql://'+r.toLowerCase()+':fixture@127.0.0.1:5432/crowdcast_staging_roles']))};
test('service rehearsal requires local distinct logins and explicit approval',()=>{
  assert.equal(serviceConfig(env).worker.user,'worker');
  for(const override of [{CROWDCAST_STAGING_SERVICE_VERIFY:'0'},{NODE_ENV:'production'},
    {CROWDCAST_STAGING_WORKER_DATABASE_URL:env.CROWDCAST_STAGING_API_DATABASE_URL},
    {CROWDCAST_STAGING_ML_DATABASE_URL:env.CROWDCAST_STAGING_ML_DATABASE_URL.replace('127.0.0.1','example.invalid')}])
    assert.throws(()=>serviceConfig({...env,...override}));
});
test('service transaction boundaries become savepoints, not physical commits',async()=>{
  const calls=[];
  const db=rollbackAdapter({query:async sql=>calls.push(sql)});
  const c=await db.connect();
  await assert.rejects(db.connect(),/Concurrent/);
  await c.query('BEGIN'); await c.query('COMMIT'); c.release();
  const d=await db.connect();
  await d.query('BEGIN'); await d.query('ROLLBACK'); d.release();
  assert.deepEqual(calls,['SAVEPOINT worker_step','RELEASE SAVEPOINT worker_step',
    'SAVEPOINT worker_step','ROLLBACK TO SAVEPOINT worker_step','RELEASE SAVEPOINT worker_step']);
});
function fixture({unsafe=false,fail=false}={}) {
  const calls=[];
  let rolledBack=false;
  const config=serviceConfig(env).worker;
  const client={release:discard=>calls.push(discard),query:async sql=>{
    calls.push(sql);
    if(sql.includes('current_database()'))return {rows:[{db:config.database,login:config.user,host:config.host}]};
    if(sql.includes('rls_off'))return {rows:[{rls_off:true,legacy_present:true,local_only:true,synthetic_only:!unsafe}]};
    if(sql.includes("notification_key='module7e8-runtime-fixture'"))return {rows:[{id:'1', location_id:'2'}]};
    if(sql.includes("status='draft'"))return {rows:[{id:'3'}]};
    if(sql==='ROLLBACK')rolledBack=true;
    if(sql.includes('SELECT status, attempts'))return {rows:[{status:rolledBack?'queued':'sent',attempts:rolledBack?0:1,delivery_claim_token:null,provider_message_id:rolledBack?null:'module7e8-fake-provider'}]};
    return {rows:[]};
  }};
  const services={
    processNotification:async()=>({status:'skipped'}),
    runOnce:async({sendFn})=>{
      if(fail)throw new Error('fixture failure');
      await sendFn({notification_key:'module7e8-runtime-fixture',recipient_email:'worker-fixture@example.invalid'});
      return [{status:'sent'}];
    },
    metrics:{markWorkerStarted(){},recordRunCompleted(){},getNotificationWorkerMetrics(){}},
    persist:async()=>{calls.push('heartbeat');},
  };
  return {pool:{connect:async()=>client},services,config,calls};
}
test('worker rehearsal checks foreign scope before fake delivery, heartbeat and rollback',async()=>{
  const f=fixture();
  const names=await rehearseWorker(f.pool,f.services,f.config);
  assert.equal(names.length,5);
  assert.ok(f.calls.includes('heartbeat'));
  assert.ok(f.calls.includes('ROLLBACK'));
  assert.equal(f.calls.includes('COMMIT'),false);
});
test('unsafe data or service failure rolls back and discards connection',async()=>{
  for(const override of [{unsafe:true},{fail:true}]){
    const f=fixture(override);
    await assert.rejects(rehearseWorker(f.pool,f.services,f.config));
    assert.deepEqual(f.calls.slice(-2),['ROLLBACK',true]);
    assert.ok(!f.calls.includes('heartbeat'));
  }
});
