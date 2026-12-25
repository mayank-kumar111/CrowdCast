import {test} from 'node:test';
import assert from 'node:assert/strict';
import {liveConfig,accuracyMatches,rehearseForecast} from '../verify-live-ml.mjs';

const env={CROWDCAST_STAGING_LIVE_ML_VERIFY:'1',CROWDCAST_STAGING_ROLE_VERIFY:'1',
  ...Object.fromEntries(['API','WORKER','ML','PLATFORM'].map(r=>[
    'CROWDCAST_STAGING_'+r+'_DATABASE_URL','postgresql://'+r.toLowerCase()+':fixture@127.0.0.1:5432/crowdcast_staging_roles']))};
const accuracy={completed_snapshots:1,observed_slots:1,unobserved_slots:0,model_mae:1,model_rmse:1,
  baseline_mae:0,model_beats_baseline:false,status:'observed_attendance_only'};
test('explicit live rehearsal only accepts existing distinct loopback roles database',()=>{
  assert.equal(liveConfig(env).ml.user,'ml');
  for(const override of [{CROWDCAST_STAGING_LIVE_ML_VERIFY:'0'},{NODE_ENV:'production'},
    {CROWDCAST_STAGING_ML_DATABASE_URL:env.CROWDCAST_STAGING_API_DATABASE_URL},
    Object.fromEntries(Object.entries(env).filter(([k])=>k.endsWith('_DATABASE_URL')).map(([k,v])=>[k,v.replace('_roles','_other')]))])
    assert.throws(()=>liveConfig({...env,...override}));
});
test('prospective metrics must match observed values, including baseline loss',()=>{
  assert.ok(accuracyMatches(accuracy));
  for(const override of [{observed_slots:0},{model_mae:0},{model_beats_baseline:true},{baseline_mae:null}])
    assert.equal(accuracyMatches({...accuracy,...override}),false);
});
function fixture({unsafe=false,badAccuracy=false,insertError=false}={}){
  const config=liveConfig(env).api;
  const calls=[];
  const client={release:x=>calls.push(x),query:async(sql,params)=>{
    calls.push(sql);
    if(sql.includes('current_database()'))return {rows:[{db:config.database,login:config.user,host:config.host,
      exact_fixture:true,historical_fixture:!unsafe,rls_off:true,draft_safe:true}]};
    if(sql.includes('AS legacy,d.id'))return {rows:[{legacy:'1',draft:'2',visitor_id:3}]};
    if(sql.includes('INSERT INTO slots'))return {rows:[{id:params[0],date:'2026-01-01'}]};
    if(sql.includes('INSERT INTO visit_events')){
      assert.match(sql,/VALUES\(\$1,\$2,\$3,/);
      assert.equal(params[0],params[2]);
      if(insertError)throw Object.assign(new Error('secret database message'),{code:'42P08'});
    }
    if(sql.includes('AS ok'))return {rows:[{ok:true}]};
    return {rows:[]};
  }};
  let evaluations=0;
  const services={captureSnapshot:async(id,scope,{db})=>{
    assert.equal(scope,'1');assert.equal(typeof db.connect,'function');calls.push('capture');
    return {location_id:scope,slot_id:id,training_rows:1,evaluation_status:'insufficient_observed_rows',
      predicted_visitors:'1.00',booked_visitors:2,captured_at:'fixture'};
  },evaluateSnapshots:async({db})=>{
    assert.equal(typeof db.connect,'function');calls.push('evaluate');
    return ++evaluations===1?{completed_snapshots:0,observed_slots:0,model_mae:null,model_rmse:null,baseline_mae:null,model_beats_baseline:null}:
      {...accuracy,model_mae:badAccuracy?99:1};
  }};
  const wait=async(_client,_id,stage)=>calls.push(stage);
  return {pool:{connect:async()=>client},config,services,calls,wait};
}
test('snapshot precedes synthetic entry and evaluation follows real-clock wait abstraction; rollback verified',async()=>{
  const f=fixture(),messages=[];
  assert.deepEqual(await rehearseForecast(f.pool,f.services,f.config,{wait:f.wait,announce:x=>messages.push(x)}),accuracy);
  const entry=f.calls.findIndex(sql=>typeof sql==='string'&&sql.includes('INSERT INTO visit_events'));
  assert.ok(f.calls.indexOf('capture')<f.calls.indexOf('start')&&f.calls.indexOf('start')<entry&&entry<f.calls.indexOf('end'));
  assert.ok(f.calls.lastIndexOf('evaluate')>f.calls.indexOf('end'));
  assert.equal(messages.length,4);assert.ok(!f.calls.includes('COMMIT'));
});
test('unsafe fixture and failed evaluation roll back and discard without publication',async()=>{
  for(const override of [{unsafe:true},{badAccuracy:true}]){
    const f=fixture(override);
    await assert.rejects(rehearseForecast(f.pool,f.services,f.config,{wait:f.wait}));
    assert.deepEqual(f.calls.slice(-2),['ROLLBACK',true]);
    if(override.unsafe)assert.ok(!f.calls.includes('capture'));
  }
});

test('synthetic evaluation failure reports only safe stage and numerical metrics',async()=>{
  const f=fixture({badAccuracy:true});
  await assert.rejects(rehearseForecast(f.pool,f.services,f.config,{wait:f.wait}),err=>
    err.safeStageDiagnostic===true && err.message.includes('Failed at completed-slot accuracy') &&
    err.message.includes('"model_mae":99'));
});

test('attendance SQL failure reports only stage and SQLSTATE and rolls back',async()=>{
  const f=fixture({insertError:true});
  await assert.rejects(rehearseForecast(f.pool,f.services,f.config,{wait:f.wait}),err=>
    err.message==='Failed at insert synthetic attendance (SQLSTATE 42P08)');
  assert.deepEqual(f.calls.slice(-2),['ROLLBACK',true]);
});
