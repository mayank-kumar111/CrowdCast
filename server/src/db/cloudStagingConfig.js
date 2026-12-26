'use strict';

// Explicitly hosted staging only. Never fall back to DATABASE_URL or owner credentials.
const prefix = 'CROWDCAST_CLOUD_STAGING_';
const roles = ['api','platform','worker','ml'];
const forbidden = ['ep-frosty-sound-axbsjoef','ep-solitary-mode-ax285iot'];
function enabled(env=process.env) {
  if (env[prefix+'RUNTIME']==='1') return true;
  if (env[prefix+'RUNTIME']!==undefined || roles.some(r=>env[prefix+r.toUpperCase()+'_DATABASE_URL']))
    throw new Error('Hosted staging mode must be explicitly enabled.');
  return false;
}
const secret = v => /^[A-Za-z0-9_-]{32,256}$/.test(v||'');
let approvedApiPools;

function roleConfig(role, env=process.env) {
  const host=env[prefix+'REVIEWED_DIRECT_HOST'];
  const database=env[prefix+'DATABASE_NAME'];
  const user='crowdcast_cloud_staging_'+role+'_login';
  if (!roles.includes(role) || !enabled(env) ||
      env[prefix+'FRESH_NONPRODUCTION_CONFIRMED']!=='yes' ||
      env.NODE_ENV!=='production' || env.PLATFORM_PROVIDER_ENVIRONMENT!=='staging' ||
      env.TENANT_CONTEXT_ENFORCED!=='true' || env.PLATFORM_PROVIDER_WRITES_ENABLED!=='false' ||
      env.NOTIFICATION_WORKER_ENABLED!=='false' || env.FORECAST_SCHEDULER_ENABLED!=='false' ||
      env.CROWDCAST_STAGING_SPLIT_POOLS==='1' || env.DATABASE_URL || env[prefix+'OWNER_DATABASE_URL'] ||
      env.RESEND_API_KEY || env.RESEND_FROM_EMAIL || env.NODE_TLS_REJECT_UNAUTHORIZED==='0' ||
      !/^ep-[a-z0-9-]+\.(?:[a-z0-9-]+\.){1,2}aws\.neon\.tech$/.test(host||'') ||
      host.split('.')[0].includes('-pooler') ||
      forbidden.some(e=>host.split('.')[0]===e || host.split('.')[0].startsWith(e+'-')) ||
      !/^crowdcast_staging_cloud_[a-z0-9_]{1,32}$/.test(database||''))
    throw new Error('Hosted runtime requires reviewed, isolated direct staging configuration and disabled writes/workers.');
  let url,password;
  try {
    const raw=env[prefix+role.toUpperCase()+'_DATABASE_URL'];
    if (!raw || /[\x00-\x20\x7f#]/.test(raw)) throw new Error();
    url=new URL(raw);
    password=decodeURIComponent(url.password);
  } catch { throw new Error('Invalid hosted role connection.'); }
  if (!['postgres:','postgresql:'].includes(url.protocol) || url.hostname!==host ||
      (url.port && url.port!=='5432') || url.pathname!=='/'+database || url.username!==user ||
      url.search!=='?sslmode=verify-full' || url.hash || !password || /[\x00-\x1f\x7f]/.test(password))
    throw new Error('Hosted role connection does not match the reviewed TLS target and dedicated login.');
  return {host,port:5432,database,user,password,ssl:{rejectUnauthorized:true},
    max:1,idleTimeoutMillis:30000,connectionTimeoutMillis:10000,statement_timeout:15000,
    application_name:'crowdcast-hosted-'+role};
}

function apiConfig(env=process.env) {
  if (!/^sk_test_[A-Za-z0-9_-]+$/.test(env.CLERK_SECRET_KEY||'') ||
      !/^pk_test_[A-Za-z0-9_-]+$/.test(env.CLERK_PUBLISHABLE_KEY||'') ||
      env.CLIENT_URL!=='https://crowdcast-staging-client.onrender.com' ||
      env.ML_API_URL!=='https://crowdcast-staging-ml.onrender.com' ||
      !secret(env.ML_API_KEY) || !secret(env.BOOKING_MANAGEMENT_SECRET) ||
      env.ML_API_KEY===env.BOOKING_MANAGEMENT_SECRET || env.ARCJET_ENABLED!=='false' ||
      !/^[1-9][0-9]{0,4}$/.test(env.PORT||'') || Number(env.PORT)>65535 ||
      env[prefix+'WORKER_DATABASE_URL'] || env[prefix+'ML_DATABASE_URL'])
    throw new Error('Hosted API requires dedicated test Clerk keys, exact staging origins, isolated secrets and port.');
  const api=roleConfig('api',env),platform=roleConfig('platform',env);
  if (api.password===platform.password) throw new Error('Hosted API and platform passwords must differ.');
  return {api,platform,port:Number(env.PORT)};
}

// Only the guarded launcher calls this after successful live read-only preflight.
// An accidental default start/migrate/worker with hosted mode cannot load a pool.
function registerVerifiedApiPools(config) {
  if (approvedApiPools) throw new Error('Hosted API pools already configured.');
  approvedApiPools={api:{...config.api,max:5},platform:{...config.platform,max:3}};
}
function hostedPoolConfig(role,env=process.env) {
  if (!enabled(env)) return null;
  if (!approvedApiPools?.[role]) throw new Error('Hosted staging requires the verified API launcher.');
  return approvedApiPools[role];
}
module.exports={enabled,roleConfig,apiConfig,registerVerifiedApiPools,hostedPoolConfig};
