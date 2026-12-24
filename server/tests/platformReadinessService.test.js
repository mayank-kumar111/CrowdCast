'use strict';

const {getActivationReadiness}=require('../src/services/platformReadinessService');

const keys=['CLERK_SECRET_KEY','PLATFORM_PROVIDER_ENVIRONMENT','PLATFORM_PROVIDER_WRITES_ENABLED','NOTIFICATION_WORKER_ENABLED','FORECAST_SCHEDULER_ENABLED'];
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
afterEach(()=>{for(const k of keys) if(saved[k]===undefined) delete process.env[k]; else process.env[k]=saved[k];});
const adapter=()=>({query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{}]})});

test('test-instance evidence requires staging and test key and still cannot authorize release',async()=>{
  process.env.CLERK_SECRET_KEY='sk_test_fixture';
  process.env.PLATFORM_PROVIDER_ENVIRONMENT='staging';
  process.env.NOTIFICATION_WORKER_ENABLED='false';
  process.env.FORECAST_SCHEDULER_ENABLED='false';
  const result=await getActivationReadiness(adapter());
  expect(result.checks.staging_test_clerk_configured).toBe(true);
  expect(result.checks.staging_workers_configured_off).toBe(true);
  expect(result.ready).toBe(false);
  expect(result.release_evidence.activation_approval).toBe('not_granted');
  expect(JSON.stringify(result)).not.toContain('sk_test_fixture');
});

test.each([
  ['sk_live_fixture','staging','false','false',false,true],
  ['sk_test_fixture','production','false','false',false,true],
  ['sk_test_fixture','staging','true','false',true,false],
  ['sk_test_fixture','staging','false','true',true,false],
])('configuration checks fail closed on unsafe flags',async(key,environment,worker,forecast,clerk,workers)=>{
  process.env.CLERK_SECRET_KEY=key;process.env.PLATFORM_PROVIDER_ENVIRONMENT=environment;
  process.env.NOTIFICATION_WORKER_ENABLED=worker;process.env.FORECAST_SCHEDULER_ENABLED=forecast;
  const r=await getActivationReadiness(adapter());
  expect(r.checks.staging_test_clerk_configured).toBe(clerk);
  expect(r.checks.staging_workers_configured_off).toBe(workers);
  expect(r.ready).toBe(false);
});
