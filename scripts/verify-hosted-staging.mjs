// Read-only verification of an independently reviewed, isolated Render test API.
// No deployment, provider operation, database connection, or activation.
import { isMain } from './workflow-git.mjs';

export const readinessChecks = Object.freeze([
  'tables_present','policies_present','legacy_write_gates_present','rls_disabled',
  'runtime_role_isolated','durable_claim_columns_present','legacy_organization_bound',
  'no_nonlegacy_bindings','tenant_context_enforced','nonlegacy_discovery_blocked',
  'provider_writes_disabled','staging_test_clerk_configured','staging_workers_configured_off',
]);

export function hostedConfig(env = process.env, now = Date.now()) {
  if (env.CROWDCAST_HOSTED_STAGING_VERIFY !== '1')
    throw new Error('Explicit hosted staging review required.');
  const origin = env.CROWDCAST_HOSTED_STAGING_API_URL;
  // Exact canonical HTTPS origin, staging service naming convention only.
  // Names are not proof of ownership: operator must verify the Render service.
  if (!/^https:\/\/crowdcast-staging-api(?:-[a-z0-9]{1,20})?\.onrender\.com$/.test(origin || '') || new URL(origin).origin !== origin)
    throw new Error('Reviewed Render staging API origin required.');
  const issuer = env.CROWDCAST_HOSTED_STAGING_CLERK_ISSUER;
  const user = env.CROWDCAST_HOSTED_STAGING_PLATFORM_USER_ID;
  const token = env.CROWDCAST_HOSTED_STAGING_PLATFORM_TOKEN;
  const slug = env.CROWDCAST_HOSTED_STAGING_DRAFT_SLUG;
  if (!/^https:\/\/[a-z0-9-]+\.clerk\.accounts\.dev$/.test(issuer || '') || new URL(issuer).origin !== issuer ||
      !/^user_[A-Za-z0-9_-]{1,248}$/.test(user || '') ||
      !token || token.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ||
      !slug || slug.length > 80 || slug === 'science-express' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
    throw new Error('Dedicated Clerk test identity and draft slug required.');
  // Unverified JWT claims are used only to refuse accidental mismatches.
  // The actual server must authenticate the signature and return the identity.
  let claims;
  try { claims = JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')); }
  catch { throw new Error('Invalid staging session token.'); }
  if (claims?.iss !== issuer || claims.sub !== user || !Number.isSafeInteger(claims.exp) ||
      claims.exp <= Math.floor(now/1000) || claims.org_id || claims.o)
    throw new Error('Token is not a current organization-free test session.');
  return {origin,token,user,slug};
}

export async function verifyHostedStaging(config, request = globalThis.fetch) {
  const results = [];
  const check = (name,ok) => { results.push({name,ok:Boolean(ok)}); return Boolean(ok); };
  async function call(path, authenticated = false) {
    try {
      const res = await request(config.origin + '/api' + path, {
        method:'GET', redirect:'error', signal:AbortSignal.timeout(12000),
        headers:{accept:'application/json', ...(authenticated ? {authorization:'Bearer ' + config.token} : {})},
        cache:'no-store',
      });
      if (res.redirected || ![200,401,403,404].includes(res.status)) return {};
      // Bound response size even if the server omits Content-Length.
      const reader = res.body?.getReader();
      if (!reader) return {};
      const chunks = []; let size = 0;
      try {
        for (;;) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 262144) { await reader.cancel(); return {}; }
          chunks.push(Buffer.from(value));
        }
      } finally { reader.releaseLock(); }
      return {status:res.status,payload:JSON.parse(Buffer.concat(chunks).toString('utf8'))};
    } catch { return {}; }
  }
  const success = (r,predicate) => r.status === 200 && r.payload?.success === true && predicate(r.payload.data,r.payload);
  const denied = (r,status) => r.status === status && r.payload?.success === false && r.payload.data === undefined;

  // Fail closed before any operational probes.
  const preflight = await call('/platform/readiness',true);
  if (!check('Hosted safety preflight',success(preflight,d=>d?.ready === false &&
      d.release_evidence?.activation_approval === 'not_granted' &&
      readinessChecks.every(key=>d.checks?.[key] === true)))) return results;
  if (!check('Verified platform test identity',success(await call('/auth/me',true),
      d=>d?.user_id === config.user && d.organization_id === null))) return results;

  check('API liveness',success(await call('/health'),(_d,p)=>typeof p.timestamp === 'string'));
  check('Database readiness',success(await call('/ready'),(_d,p)=>p.status === 'ready' && p.checks?.database === 'ok'));
  check('Public directory legacy only',success(await call('/venues'),d=>Array.isArray(d) &&
    d.length === 1 && d[0]?.slug === 'science-express'));
  check('Draft venue unavailable',denied(await call('/venues/'+config.slug+'/slots'),404));
  check('Anonymous attendance denied',denied(await call('/visit-events/crowd'),401));
  check('Platform attendance denied',denied(await call('/visit-events/crowd',true),403));
  check('Platform notification reconciliation denied',denied(await call('/notifications/reconciliation',true),403));
  return results;
}

if (isMain(import.meta.url)) {
  try {
    const results = await verifyHostedStaging(hostedConfig());
    for (const {name,ok} of results) console.log((ok?'PASS':'FAIL')+' | '+name);
    if (results.length !== 9 || results.some(r=>!r.ok)) process.exitCode=1;
    console.log('Activation blocked. Hosted API probes alone do not establish service isolation, provider reconciliation, real accuracy or release approval.');
  } catch {
    console.error('Hosted verification refused: check reviewed staging origin, test session and explicit confirmation.');
    process.exitCode=1;
  }
}
