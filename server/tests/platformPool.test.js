'use strict';
const { stagingPoolConfig, db } = require('../src/db/platformPool');
const defaultDb = require('../src/db/pool');
const url='postgresql://api:fixture@127.0.0.1:5432/crowdcast_staging_roles';
const env={CROWDCAST_STAGING_SPLIT_POOLS:'1',NODE_ENV:'development',PLATFORM_PROVIDER_ENVIRONMENT:'staging',
  PLATFORM_PROVIDER_WRITES_ENABLED:'false',TENANT_CONTEXT_ENFORCED:'true',NOTIFICATION_WORKER_ENABLED:'false',
  FORECAST_SCHEDULER_ENABLED:'false',CLERK_SECRET_KEY:'sk_test_fixture',DATABASE_URL:url,
  CROWDCAST_STAGING_PLATFORM_DATABASE_URL:url.replace('api:', 'platform:')};
afterAll(()=>defaultDb.pool.end());
test('ordinary runtime retains one existing pool',()=>{
  expect(stagingPoolConfig({})).toBeNull();
  expect(db).toBe(defaultDb);
});
test('staging pool requires distinct local role credentials and disabled writes',()=>{
  expect(stagingPoolConfig(env)).toMatchObject({ssl:false,max:5});
  for (const override of [{NODE_ENV:'production'},{PLATFORM_PROVIDER_WRITES_ENABLED:'true'},
    {TENANT_CONTEXT_ENFORCED:'false'},{NOTIFICATION_WORKER_ENABLED:'true'},
    {FORECAST_SCHEDULER_ENABLED:'true'},{CLERK_SECRET_KEY:'sk_live_fixture'},
    {CROWDCAST_STAGING_PLATFORM_DATABASE_URL:url},{DATABASE_URL:url.replace('127.0.0.1','example.invalid')}])
    expect(()=>stagingPoolConfig({...env,...override})).toThrow();
});
