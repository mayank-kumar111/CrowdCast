// Live loopback-only ML HTTP + prospective snapshot rehearsal.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { runtimeConfig, verifyRuntimeRoles } from './verify-runtime-roles.mjs';
import { rollbackAdapter } from './verify-service-runtime.mjs';
import { isMain } from './workflow-git.mjs';

export function liveConfig(env=process.env){
  if(env.CROWDCAST_STAGING_LIVE_ML_VERIFY!=='1'||env.NODE_ENV==='production')
    throw new Error('Explicit local live ML confirmation required.');
  const configs=runtimeConfig(env);
  if(Object.values(configs).some(c=>c.host!=='127.0.0.1'||c.database!=='crowdcast_staging_roles'))
    throw new Error('Dedicated local staging roles database required.');
  return configs;
}

export function accuracyMatches(data,{predicted=1,booked=2,actual=2}={}){
  const error=Math.abs(predicted-actual), baseline=Math.abs(booked-actual);
  return data?.completed_snapshots===1 && data.observed_slots===1 && data.unobserved_slots===0 &&
    data.model_mae===error && data.model_rmse===error && data.baseline_mae===baseline &&
    data.model_beats_baseline===(error<baseline) && data.status==='observed_attendance_only';
}

async function assertFixture(client,config){
  const {rows:[r]}=await client.query(`SELECT current_database() AS db,current_user AS login,host(inet_server_addr()) AS host,
    (SELECT count(*) FROM slots)=1 AND (SELECT count(*) FROM bookings)=1 AND
    (SELECT count(*) FROM visitors)=1 AND (SELECT count(*) FROM school_groups)=0 AND
    (SELECT count(*) FROM visit_events)=1 AND (SELECT count(*) FROM forecast_snapshots)=0 AS exact_fixture,
    EXISTS (SELECT 1 FROM bookings b JOIN visitors v ON v.id=b.visitor_id AND v.location_id=b.location_id
      JOIN slots s ON s.id=b.slot_id AND s.location_id=b.location_id
      JOIN locations l ON l.id=b.location_id
      JOIN visit_events e ON e.booking_id=b.id AND e.location_id=b.location_id
      WHERE b.booking_ref='STAGING001' AND v.email='fixture@example.invalid'
        AND l.slug='science-express' AND l.status='legacy' AND b.visitor_count=1 AND e.visitor_count=1
        AND e.event_type='entry' AND b.status<>'cancelled'
        AND s.date < (clock_timestamp() AT TIME ZONE 'UTC')::date) AS historical_fixture,
    NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname='public' AND (c.relrowsecurity OR c.relforcerowsecurity)) AS rls_off,
    (SELECT count(*) FROM locations WHERE status='draft' AND clerk_organization_id IS NULL AND NOT public_booking_enabled)=1
      AND (SELECT count(*) FROM locations)=2 AS draft_safe`);
  if(!r||r.db!==config.database||r.login!==config.user||r.host!==config.host||
      !['exact_fixture','historical_fixture','rls_off','draft_safe'].every(k=>r[k]===true))
    throw new Error('Expected historical synthetic staging fixture only.');
  const {rows:[scope]}=await client.query(`SELECT l.id::text AS legacy,d.id::text AS draft,b.visitor_id
    FROM locations l JOIN bookings b ON b.location_id=l.id
    CROSS JOIN locations d WHERE l.slug='science-express' AND l.status='legacy'
      AND d.slug='crowdcast-draft-staging' AND d.status='draft' AND b.booking_ref='STAGING001'`);
  if(!scope)throw new Error('Missing legacy or draft fixture.');
  return scope;
}

async function waitForClock(client,id,stage){
  for(let i=0;i<180;i++){
    const {rows:[r]}=await client.query(`SELECT clock_timestamp() >=
      ((date + CASE WHEN $2='start' THEN start_time ELSE end_time END) AT TIME ZONE 'UTC') AS reached
      FROM slots WHERE id=$1`,[id,stage]);
    if(r?.reached===true)return;
    await delay(250);
  }
  throw new Error('Synthetic slot clock deadline exceeded.');
}

export async function rehearseForecast(pool,services,config,{announce=()=>{},wait=waitForClock}={}){
  const client=await pool.connect();
  let inTx=false, stage='fixture preflight';
  try{
    await client.query('BEGIN');inTx=true;
    await client.query("SET LOCAL statement_timeout='5s'");
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout='60s'");
    const scope=await assertFixture(client,config);
    const db=rollbackAdapter(client);
    // Explicit synthetic IDs avoid nontransactional sequence increments.
    const id=randomInt(1000000000,2000000000), ref='MLR'+randomBytes(5).toString('hex').toUpperCase();
    const {rows:[slot]}=await client.query(`WITH timing AS (
      SELECT date_trunc('second',clock_timestamp() AT TIME ZONE 'UTC')+interval '20 seconds' AS starts,
        date_trunc('second',clock_timestamp() AT TIME ZONE 'UTC')+interval '25 seconds' AS ends)
      INSERT INTO slots(id,location_id,date,start_time,end_time,capacity,booked_count)
      SELECT $1,$2,starts::date,starts::time,ends::time,50,2 FROM timing
      WHERE starts::date=ends::date RETURNING id,date`,[id,scope.legacy]);
    if(!slot)throw new Error('Retry away from UTC midnight.');
    await client.query(`INSERT INTO bookings(id,location_id,booking_ref,booking_type,visitor_id,slot_id,visitor_count,confirmation_code)
      VALUES($1,$2,$3,'individual',$4,$1,2,$3)`,[id,scope.legacy,ref,scope.visitor_id]);

    // The real service performs API-role feature extraction and the live
    // HTTP request before attempting the guarded first snapshot insertion.
    stage='live forecast capture';
    const first=await services.captureSnapshot(id,scope.legacy,{db});
    if(first.location_id!==scope.legacy || Number(first.slot_id)!==id ||
        first.training_rows!==1 || first.evaluation_status!=='insufficient_observed_rows' ||
        Number(first.predicted_visitors)!==1 || first.booked_visitors!==2)
      throw new Error('Unexpected actual model provenance or features.');
    const duplicate=await services.captureSnapshot(id,scope.legacy,{db});
    if(String(duplicate.captured_at)!==String(first.captured_at)||Number(duplicate.predicted_visitors)!==1)
      throw new Error('Snapshot changed on repeat.');
    announce('API-role live forecast, first snapshot and repeat immutability');

    stage='premature accuracy';
    const range={from:slot.date,to:slot.date,locationId:scope.legacy,db};
    const before=await services.evaluateSnapshots(range);
    if(before.completed_snapshots!==0||before.observed_slots!==0||before.model_mae!==null||
        before.model_rmse!==null||before.baseline_mae!==null||before.model_beats_baseline!==null)
      throw new Error('Premature accuracy reported.');
    announce('Pre-attendance accuracy withheld');

    // Real clock order, no backdating: the explicit synthetic entry is
    // inserted after slot start and after the forecast. No staff API scan.
    stage='wait for synthetic slot start';
    await wait(client,id,'start');
    stage='insert synthetic attendance';
    // Visit event ID is bigint; booking ID is integer. Separate placeholders
    // avoid PostgreSQL inferring incompatible types for one parameter.
    await client.query(`INSERT INTO visit_events(id,location_id,booking_id,event_type,visitor_count,scanned_at)
      VALUES($1,$2,$3,'entry',2,clock_timestamp())`,[id,scope.legacy,id]);
    stage='wait for synthetic slot end';
    await wait(client,id,'end');
    stage='completed-slot accuracy';
    const accuracy=await services.evaluateSnapshots(range);
    if(!accuracyMatches(accuracy)){
      // Include only finite numerical counts/metrics from synthetic data.
      const metrics=Object.fromEntries(['completed_snapshots','observed_slots','unobserved_slots','model_mae','model_rmse','baseline_mae']
        .map(k=>[k,Number.isFinite(accuracy?.[k])?accuracy[k]:null]));
      throw Object.assign(new Error('Unexpected synthetic prospective metrics.'),{syntheticMetrics:metrics});
    }
    announce('Completed-slot synthetic accuracy: MAE 1, RMSE 1, baseline MAE 0 (model does not beat baseline)');

    stage='rollback verification';
    await client.query('ROLLBACK');inTx=false;
    const {rows:[restored]}=await client.query(`SELECT
      NOT EXISTS(SELECT 1 FROM slots WHERE id=$1) AND NOT EXISTS(SELECT 1 FROM bookings WHERE id=$1)
      AND NOT EXISTS(SELECT 1 FROM visit_events WHERE id=$1) AND NOT EXISTS(SELECT 1 FROM forecast_snapshots WHERE slot_id=$1) AS ok`,[id]);
    if(restored?.ok!==true)throw new Error('Synthetic rollback verification failed.');
    announce('Rollback removed synthetic slot, booking, entry and snapshot');
    return accuracy;
  }catch(error){
    // Do not expose SQL, raw database errors, paths, tokens, or credentials.
    const code=typeof error?.code==='string'&&/^[0-9A-Z]{5}$/.test(error.code)?' (SQLSTATE '+error.code+')':'';
    const metrics=error?.syntheticMetrics?' '+JSON.stringify(error.syntheticMetrics):'';
    throw Object.assign(new Error('Failed at '+stage+code+metrics),{safeStageDiagnostic:true});
  }finally{
    if(inTx)await client.query('ROLLBACK').catch(()=>{});
    client.release(true);
  }
}

function startMl(python,env){
  const child=spawn(python,['-m','ml.scripts.live_runtime_rehearsal'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),env,stdio:['pipe','pipe','ignore'],windowsHide:true});
  let buffer='';
  const ready=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('ML startup timed out.')),60000);
    const finish=(error,port)=>{clearTimeout(timer);error?reject(error):resolve(port);};
    child.on('error',()=>finish(new Error('ML process unavailable.')));
    child.on('exit',()=>finish(new Error('ML process exited.')));
    child.stdout.on('data',chunk=>{
      buffer=(buffer+chunk.toString()).slice(-4096);
      const match=buffer.match(/(?:^|\n)READY (\d+)\r?\n/);
      if(match){const port=Number(match[1]);if(port>0&&port<=65535)finish(null,port);}
    });
  });
  child.stdin.on('error',()=>{});
  const exited=new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});
  return {ready,stop:async()=>{
    if(child.exitCode!==null||child.signalCode!==null)return;
    child.stdin.end('STOP\n');
    let timer;
    const graceful=await Promise.race([exited.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),5000);})]);
    clearTimeout(timer);
    if(!graceful){child.kill();await exited;throw new Error('ML shutdown required termination.');}
  }};
}

async function checkHttp(origin,key,scope){
  let healthy=false;
  for(let i=0;i<30;i++){
    try{
      const r=await fetch(origin+'/health',{signal:AbortSignal.timeout(1000),redirect:'error'});
      const d=await r.json();
      if(r.ok&&d.status==='ok'&&d.model_loaded===true){healthy=true;break;}
    }catch{}
    await delay(250);
  }
  if(!healthy)throw new Error('ML health failed.');
  const features={capacity:50,booking_count:1,booked_visitors:2,day_of_week:1,slot_hour:10};
  async function request(id,auth){
    const r=await fetch(origin+'/predict',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json',...(auth?{'X-ML-API-Key':auth}:{})},
      body:JSON.stringify({...features,location_id:id})});
    return {status:r.status,data:await r.json()};
  }
  const valid=await request(scope.legacy,key);
  if(valid.status!==200||valid.data.location_id!==scope.legacy||valid.data.predicted_visitors!==1||
      valid.data.training_rows!==1||valid.data.evaluation_status!=='insufficient_observed_rows')
    throw new Error('Actual scoped prediction failed.');
  for(const [id,auth,status] of [[scope.legacy,null,401],[scope.legacy,'invalid-key',401],['01',key,422],[scope.draft,key,503]]){
    const denied=await request(id,auth);
    if(denied.status!==status||denied.data.predicted_visitors!==undefined)throw new Error('ML rejection failed.');
  }
  console.log('PASS | ML HTTP health, scoped prediction, key and draft/invalid-scope denial');
  const r=await fetch(origin+'/peak-periods?location_id='+encodeURIComponent(scope.legacy),
    {headers:{'X-ML-API-Key':key},redirect:'error',signal:AbortSignal.timeout(5000)});
  const d=await r.json();
  if(!r.ok||d.location_id!==scope.legacy||d.available!==false||d.reason!=='insufficient_observed_rows'||
      !Array.isArray(d.peak_periods)||d.peak_periods.length!==0)throw new Error('Sparse-history peak gate failed.');
  console.log('PASS | Sparse-history peak forecasting withheld');
}

async function main(){
  const configs=liveConfig();
  for(const k of Object.keys(process.env))if(/^PG/i.test(k))delete process.env[k];
  const require=createRequire(new URL('../server/package.json',import.meta.url));
  const {Pool}=require('pg');
  const checks=await verifyRuntimeRoles(configs,Pool);
  if(checks.length!==8||checks.some(c=>!c.ok))throw new Error('Four-login preflight failed.');
  console.log('PASS | Four-login preflight');
  Object.assign(process.env,{DATABASE_URL:process.env.CROWDCAST_STAGING_API_DATABASE_URL,NODE_ENV:'development',
    NOTIFICATION_WORKER_ENABLED:'false',FORECAST_SCHEDULER_ENABLED:'false'});
  const {pool}=require('./src/db/pool');
  let child;
  try{
    const preflight=await pool.connect();
    let scope;
    try{scope=await assertFixture(preflight,configs.api);}finally{preflight.release();}
    const key=randomBytes(32).toString('base64url');
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
      /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|LANG|LC_ALL|VIRTUAL_ENV)$/i.test(k)));
    Object.assign(env,{DATABASE_URL:process.env.CROWDCAST_STAGING_ML_DATABASE_URL,ML_API_KEY:key,
      CROWDCAST_STAGING_SERVICE_VERIFY:'1',CROWDCAST_STAGING_LIVE_ML_VERIFY:'1',NODE_ENV:'development'});
    child=startMl(process.env.CROWDCAST_TEST_PYTHON||'python',env);
    const port=await child.ready,origin='http://127.0.0.1:'+port;
    await checkHttp(origin,key,scope);
    Object.assign(process.env,{ML_API_URL:origin,ML_API_KEY:key});
    await rehearseForecast(pool,require('./src/services/forecastSnapshotService'),configs.api,
      {announce:name=>console.log('PASS | '+name)});
  }finally{
    try{if(child)await child.stop();}finally{await pool.end();}
  }
  console.log('Synthetic prospective pipeline evidence only. No model publication, real accuracy, delivery, RLS switch or activation.');
}

if(isMain(import.meta.url)){
  try{await main();}
  catch(error){console.error(error?.safeStageDiagnostic===true?error.message:'Live ML rehearsal refused or failed; check local roles, historical fixture, Python dependencies and clock.');process.exitCode=1;}
}
