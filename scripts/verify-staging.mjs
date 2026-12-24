// Read-only HTTP probes for a separately prepared local staging instance.
// Never provisions orgs, records scans, sends notifications or activates tenants.
import { isMain } from './workflow-git.mjs';

const roles = { legacyAdmin:'org:admin', legacyStaff:'org:member', draftAdmin:'org:admin', draftStaff:'org:member' };
const envNames = { legacyAdmin:'LEGACY_ADMIN', legacyStaff:'LEGACY_STAFF', draftAdmin:'DRAFT_ADMIN', draftStaff:'DRAFT_STAFF', platform:'PLATFORM' };

export function stagingConfig(env = process.env) {
  if (env.CROWDCAST_STAGING_VERIFY !== '1') throw new Error('Explicit local staging confirmation required.');
  let url;
  try { url = new URL(env.CROWDCAST_STAGING_API_URL); } catch { throw new Error('Invalid staging API URL.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1','[::1]'].includes(url.hostname) ||
      !url.port || url.pathname !== '/' || url.username || url.password || url.search || url.hash)
    throw new Error('Only explicit numeric loopback HTTP staging origin is allowed.');
  const tokens = Object.fromEntries(Object.entries(envNames).map(([key,name]) => [key, env['CROWDCAST_STAGING_' + name + '_TOKEN']]));
  if (Object.values(tokens).some(t => !t || t.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(t)) ||
      new Set(Object.values(tokens)).size !== 5) throw new Error('Five distinct staging session tokens required.');
  const slug = env.CROWDCAST_STAGING_DRAFT_SLUG;
  const code = env.CROWDCAST_STAGING_FIXTURE_CODE;
  const ref = env.CROWDCAST_STAGING_FIXTURE_REF;
  if (!slug || slug === 'science-express' || slug.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
      !code || !/^[A-Z0-9]{6,30}$/i.test(code) || !ref || !/^[A-Z0-9-]{1,80}$/i.test(ref))
    throw new Error('A draft venue and synthetic legacy ticket fixture are required.');
  return { origin:url.origin, tokens, slug, code, ref };
}

const safetyChecks = ['tables_present','policies_present','legacy_write_gates_present','rls_disabled',
  'durable_claim_columns_present','legacy_organization_bound','no_nonlegacy_bindings','tenant_context_enforced',
  'nonlegacy_discovery_blocked','provider_writes_disabled','staging_test_clerk_configured','staging_workers_configured_off'];

export async function verifyStaging(config, request = globalThis.fetch) {
  const results = [];
  const check = (name, ok) => { results.push({name,ok:Boolean(ok)}); return Boolean(ok); };
  // Fixed same-origin paths, no redirects, bounded request lifetime, no response
  // payload, URL path, identity, or token included in output.
  async function call(path, identity, body) {
    try {
      const res = await request(config.origin + '/api' + path, {
        method:body === undefined ? 'GET' : 'POST', redirect:'error', signal:AbortSignal.timeout(8000),
        headers:{accept:'application/json', ...(identity ? {authorization:'Bearer ' + config.tokens[identity]} : {}),
          ...(body === undefined ? {} : {'content-type':'application/json'})},
        ...(body === undefined ? {} : {body:JSON.stringify(body)}),
      });
      const payload = await res.json();
      return {status:res.status, payload};
    } catch { return {status:0,payload:null}; }
  }
  const success = (r, predicate = () => true) => r.status === 200 && r.payload?.success === true && predicate(r.payload.data,r.payload);
  const denied = (r, status) => r.status === status && r.payload?.success === false && r.payload.data === undefined;
  const preflight = await call('/platform/readiness','platform');
  if (!check('Staging safety preflight',success(preflight,d=>d?.ready === false &&
      d.release_evidence?.activation_approval === 'not_granted' && safetyChecks.every(key=>d.checks?.[key] === true)))) return results;

  const identities = {};
  for (const name of Object.keys(envNames)) {
    const res = await call('/auth/me',name);
    const ok = success(res,d=>typeof d?.user_id === 'string' && d.user_id.startsWith('user_') &&
      (name === 'platform' || (typeof d.organization_id === 'string' && d.organization_id.startsWith('org_') && d.organization_role === roles[name])));
    if (!check(name + ' verified identity',ok)) return results;
    identities[name] = res.payload.data;
  }
  const a=identities.legacyAdmin.organization_id,b=identities.draftAdmin.organization_id;
  if (!check('Distinct users and organizations',new Set(Object.values(identities).map(d=>d.user_id)).size === 5 &&
      a !== b && a === identities.legacyStaff.organization_id && b === identities.draftStaff.organization_id &&
      identities.platform.organization_id === null)) return results;
  const registry=await call('/platform/locations?state=verified&limit=100','platform');
  if (!check('Draft organization candidate verified',success(registry,d=>Array.isArray(d) &&
      d.some(l=>l.slug === config.slug && l.status === 'draft' && l.organization_candidate_id === b &&
        l.organization_verified_at && l.onboarding_suspended_at == null)))) return results;

  check('Anonymous staff access denied',denied(await call('/visit-events/crowd'),401));
  check('Platform identity alone cannot read attendance',denied(await call('/visit-events/crowd','platform'),403));
  check('Platform identity alone cannot review notifications',denied(await call('/notifications/reconciliation','platform'),403));
  check('Public directory excludes drafts',success(await call('/venues'),d=>Array.isArray(d) && d.length === 1 && d[0]?.slug === 'science-express'));
  check('Draft venue unavailable',denied(await call('/venues/'+config.slug+'/slots'),404));
  const today=new Date().toISOString().slice(0,10);
  const accuracy='/predictions/accuracy?from='+today+'&to='+today;
  for (const name of ['legacyAdmin','legacyStaff']) {
    check(name+' crowd access',success(await call('/visit-events/crowd',name)));
    check(name+' forecast history access',success(await call(accuracy,name)));
    check(name+' platform access denied',denied(await call('/platform/readiness',name),403));
  }
  check('Legacy admin reconciliation remains blocked',success(await call('/notifications/reconciliation','legacyAdmin'),
    d=>d?.release_clear === false && d.provider_evidence_required === true && Number.isInteger(d.needs_cutover_review)));
  check('Legacy admin review metadata only',success(await call('/notifications/reconciliation/items?limit=1','legacyAdmin'),
    (d,p)=>p.release_clear===false && Array.isArray(d) && d.every(x=>x.recipient_email===undefined && x.body_text===undefined && x.delivery_claim_token===undefined)));
  check('Legacy staff admin access denied',denied(await call('/notifications/reconciliation','legacyStaff'),403));
  check('Legacy staff review list denied',denied(await call('/notifications/reconciliation/items?limit=1','legacyStaff'),403));
  const ticket = {confirmation_code:config.code,venue_slug:'science-express'};
  // This POST endpoint is a lookup only; never invoke /visit-events entry/exit.
  check('Legacy staff fixture verification',success(await call('/visit-events/verify-ticket','legacyStaff',ticket),d=>d?.booking_ref === config.ref.toUpperCase()));
  check('Wrong venue QR rejected',denied(await call('/visit-events/verify-ticket','legacyStaff',{...ticket,venue_slug:config.slug}),404));
  check('Legacy fixture attendance readable',success(await call('/visit-events/'+encodeURIComponent(config.ref),'legacyStaff'),
    d=>d?.booking_ref === config.ref.toUpperCase() && Array.isArray(d.events) && d.events.length > 0));
  for (const name of ['draftAdmin','draftStaff']) {
    for (const [label,path] of [['crowd','/visit-events/crowd'],['attendance','/visit-events/'+encodeURIComponent(config.ref)],
      ['forecast history',accuracy],['notification reconciliation','/notifications/reconciliation'],['notification review list','/notifications/reconciliation/items?limit=1'],['platform','/platform/readiness']])
      check(name+' '+label+' denied',denied(await call(path,name),403));
    check(name+' foreign QR denied',denied(await call('/visit-events/verify-ticket',name,ticket),403));
  }
  return results;
}

if (isMain(import.meta.url)) {
  try {
    const results=await verifyStaging(stagingConfig());
    for (const {name,ok} of results) console.log((ok?'PASS':'FAIL')+' | '+name);
    console.log('Activation remains blocked; local probes do not establish provider reconciliation, live accuracy or hosted staging.');
    if (!results.length || results.some(r=>!r.ok)) process.exitCode=1;
  } catch { console.error('Staging verification refused: check explicit local staging configuration and fixture prerequisites.'); process.exitCode=1; }
}
