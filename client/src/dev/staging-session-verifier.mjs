// Explicitly imported from the local Vite dev console only; never included in the app bundle.
// No saved JWTs, response bodies, email addresses, or raw Clerk identities.
const API = 'http://127.0.0.1:5050/api';
const KEY = 'crowdcast.staging.session-verification.v1';
const TTL = 2 * 60 * 60 * 1000;
const roles = ['platform','legacyAdmin','legacyStaff','draftAdmin','draftStaff'];
const roleNames = {platform:'platform-admin',legacyAdmin:'legacy-admin',legacyStaff:'legacy-staff',
  draftAdmin:'draft-admin',draftStaff:'draft-staff'};
const expectedRole = {legacyAdmin:'org:admin',legacyStaff:'org:member',draftAdmin:'org:admin',draftStaff:'org:member'};
const fixture = {ref:'STAGING001',code:'STAGE001',slug:'crowdcast-draft-staging'};
const ticket = {confirmation_code:fixture.code,venue_slug:'science-express'};
const safety = ['tables_present','policies_present','legacy_write_gates_present','rls_disabled','runtime_role_isolated',
  'durable_claim_columns_present','legacy_organization_bound','no_nonlegacy_bindings','tenant_context_enforced',
  'nonlegacy_discovery_blocked','provider_writes_disabled','staging_test_clerk_configured','staging_workers_configured_off'];
const nonnegative = n => Number.isInteger(n) && n >= 0;
const clean = (r, predicate) => r.status===200 && r.payload?.success===true && predicate(r.payload.data,r.payload);
const denied = (r,status) => r.status===status && r.payload?.success===false && r.payload.data===undefined &&
  Object.keys(r.payload).every(key=>['success','message','requestId','stack'].includes(key));
const isoDate = d => typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const accuracyPath = date => '/predictions/accuracy?from='+date+'&to='+date;
const attendancePath = '/visit-events/'+fixture.ref;
const today = () => new Date().toISOString().slice(0,10);

function readiness(data) {
  return data?.ready===false && data.release_evidence?.activation_approval==='not_granted' &&
    safety.every(key=>data.checks?.[key]===true);
}
function accuracy(data) {
  return nonnegative(data?.completed_snapshots) && nonnegative(data.observed_slots) &&
    nonnegative(data.unobserved_slots) && data.completed_snapshots===data.observed_slots+data.unobserved_slots &&
    (data.observed_slots===0
      ? data.status==='insufficient_observed_attendance' && data.model_mae===null && data.model_rmse===null &&
        data.baseline_mae===null && data.model_beats_baseline===null
      : data.status==='observed_attendance_only' && [data.model_mae,data.model_rmse,data.baseline_mae].every(v=>Number.isFinite(v)&&v>=0) &&
        data.model_beats_baseline===(data.model_mae<data.baseline_mae));
}
function crowd(data) {
  return data?.current_crowd===1 && data.active_visitors===1 && data.active_bookings===1 &&
    data.exited_bookings===0 && Array.isArray(data.slots) && data.slots.length===1 &&
    data.slots[0].live_count===1 && data.slots[0].capacity===50 && data.slots[0].occupancy_percent===2;
}
function attendance(data, date) {
  return data?.booking_ref===fixture.ref && Array.isArray(data.events) && data.events.length===1 &&
    data.events[0].booking_ref===fixture.ref && data.events[0].slot_date===date &&
    data.events[0].event_type==='entry' && data.events[0].visitor_count===1;
}
function metadata(data, envelope) {
  const fields = ['id','event_type','status','attempts','provider_message_id','updated_at',
    'delivery_review_required','has_claim','delivery_claimed_at'];
  return envelope.release_clear===false && Array.isArray(data) && data.length<=1 &&
    envelope.pagination?.page===1 && envelope.pagination?.limit===1 && typeof envelope.pagination.hasNext==='boolean' &&
    data.every(row=>row && Object.keys(row).every(key=>fields.includes(key)) &&
      nonnegative(row.attempts) && typeof row.has_claim==='boolean' && typeof row.delivery_review_required==='boolean');
}

export async function verifySession(role, {request=globalThis.fetch, getToken, digest, fixtureDate=today()}={}) {
  if (!roles.includes(role) || typeof getToken!=='function' || typeof digest!=='function' || !isoDate(fixtureDate))
    throw new Error('Invalid verifier input.');
  const checks=[];
  const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});return Boolean(ok);};
  // Fixed loopback, fixed paths, lookup-only POST and no redirect or cookies.
  const call=async(path, body, anonymous=false)=>{
    try {
      const token=anonymous?null:await getToken();
      if(!anonymous && (typeof token!=='string'||!token||token.length>8192)) return {status:0};
      const res=await request(API+path,{method:body===undefined?'GET':'POST',redirect:'error',
        credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(8000),
        headers:{accept:'application/json',...(token?{authorization:'Bearer '+token}:{}),
          ...(body===undefined?{}:{'content-type':'application/json'})},
        ...(body===undefined?{}:{body:JSON.stringify(body)})});
      return {status:res.status,payload:await res.json()};
    } catch { return {status:0}; }
  };
  const result={checks,identity:null,candidate:null,fixtureDate:null};
  if(role==='platform' && !check('All 13 staging safety gates; activation blocked',clean(await call('/platform/readiness'),readiness)))
    return result;
  const me=await call('/auth/me');
  if(!check('Verified session identity and role',clean(me,d=>typeof d?.user_id==='string' && /^user_[A-Za-z0-9_-]+$/.test(d.user_id) &&
      (role==='platform'?d.organization_id===null&&d.organization_role===null:
        typeof d.organization_id==='string'&&/^org_[A-Za-z0-9_-]+$/.test(d.organization_id)&&d.organization_role===expectedRole[role]))))
    return result;
  const d=me.payload.data;
  result.identity={user:await digest(d.user_id),org:d.organization_id===null?null:await digest(d.organization_id)};
  if(role==='platform'){
    const registry=await call('/platform/locations?state=verified&limit=100');
    let candidate;
    if(check('Verified inactive draft candidate',clean(registry,data=>Array.isArray(data) &&
        (candidate=data.find(l=>l.slug===fixture.slug&&l.status==='draft'&&
          /^org_[A-Za-z0-9_-]+$/.test(l.organization_candidate_id||'')&&l.organization_verified_at&&l.onboarding_suspended_at==null)))))
      result.candidate=await digest(candidate.organization_candidate_id);
    check('Anonymous operational access rejected',denied(await call('/visit-events/crowd',undefined,true),401));
    check('Public directory contains only legacy venue',clean(await call('/venues',undefined,true),data=>Array.isArray(data)&&data.length===1&&data[0]?.slug==='science-express'));
    check('Draft public slots unavailable',denied(await call('/venues/'+fixture.slug+'/slots',undefined,true),404));
  }
  if(role.startsWith('legacy')){
    const valid=await call('/visit-events/verify-ticket',ticket);
    if(!check('Synthetic ticket payload',clean(valid,data=>data?.booking_ref===fixture.ref&&data.visitor_count===1&&
      !['cancelled','completed'].includes(data.status)&&typeof data.status==='string'&&isoDate(data.slot_date)))) return result;
    const date=valid.payload.data.slot_date;
    result.fixtureDate=date;
    check('Fixture-day crowd counts and slot payload',clean(await call('/visit-events/crowd?date='+date),crowd));
    check('Fixture entry attendance payload',clean(await call(attendancePath),data=>attendance(data,date)));
    check('Forecast accuracy response semantics',clean(await call(accuracyPath(date)),accuracy));
    check('Wrong venue QR rejected',denied(await call('/visit-events/verify-ticket',{...ticket,venue_slug:fixture.slug}),404));
    check('Platform access denied',denied(await call('/platform/readiness'),403));
    if(role==='legacyAdmin'){
      check('Reconciliation remains blocked',clean(await call('/notifications/reconciliation'),data=>data?.release_clear===false&&
        data.provider_evidence_required===true&&nonnegative(data.needs_cutover_review)));
      check('Metadata-only reconciliation payload',clean(await call('/notifications/reconciliation/items?limit=1'),metadata));
    } else {
      check('Reconciliation denied',denied(await call('/notifications/reconciliation'),403));
      check('Review list denied',denied(await call('/notifications/reconciliation/items?limit=1'),403));
    }
  } else {
    const paths=[['Crowd','/visit-events/crowd'],['Attendance',attendancePath],['Forecast accuracy',accuracyPath(fixtureDate)],
      ['Reconciliation','/notifications/reconciliation'],['Review list','/notifications/reconciliation/items?limit=1']];
    if(role!=='platform')paths.push(['Platform','/platform/readiness']);
    for(const [label,path] of paths)check(label+' denied',denied(await call(path),403));
    check('Legacy QR denied',denied(await call('/visit-events/verify-ticket',ticket),403));
    check('Wrong venue QR denied',denied(await call('/visit-events/verify-ticket',{...ticket,venue_slug:fixture.slug}),403));
  }
  return result;
}

const counts={platform:13,legacyAdmin:9,legacyStaff:9,draftAdmin:9,draftStaff:9};
function passed(role,result) {
  return result?.checks?.length===counts[role] && result.checks.every(c=>c.ok===true) && Boolean(result.identity);
}
export function summarize(sessions) {
  const rows=roles.map(role=>({role,passed:sessions[role]?.checks?.filter(c=>c.ok===true).length??0,
    expected:counts[role],result:!sessions[role]?'PENDING':passed(role,sessions[role])?'PASS':'FAIL'}));
  const complete=roles.every(role=>passed(role,sessions[role]));
  let linked=false;
  if(complete){
    const [p,a,s,b,t]=roles.map(role=>sessions[role].identity);
    linked=new Set([p.user,a.user,s.user,b.user,t.user]).size===5 && p.org===null && a.org!==null &&
      b.org!==null && a.org===s.org && b.org===t.org && a.org!==b.org &&
      b.org===sessions.platform.candidate && sessions.legacyAdmin.fixtureDate===sessions.legacyStaff.fixtureDate;
  }
  return {rows,identityLink:complete?(linked?'PASS':'FAIL'):'PENDING',passed:complete&&linked};
}

function guard(){
  if(!import.meta.env?.DEV || !(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY||'').startsWith('pk_test_') ||
      globalThis.location?.origin!=='http://localhost:5173')
    throw new Error('Use only the local Vite staging client with a Clerk test key.');
}
function read(){
  const state=JSON.parse(sessionStorage.getItem(KEY)||'null');
  if(!state||!Number.isFinite(state.started)||Date.now()-state.started>TTL) return null;
  return state;
}
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export function reset(){
  guard();sessionStorage.setItem(KEY,JSON.stringify({started:Date.now(),sessions:{}}));
  return 'Local staging evidence reset. Run platform first.';
}
export function report(){
  guard(); const summary=summarize(read()?.sessions||{});
  console.table(summary.rows);
  console.log('Cross-session identity and candidate linkage:',summary.identityLink);
  return summary;
}
let running=false;
export async function run(role){
  guard();
  if(running || !roles.includes(role)) throw new Error('Choose one valid session at a time.');
  const state=read();
  if(!state || (role!=='platform'&&!passed('platform',state.sessions.platform)))
    throw new Error('Reset and complete the platform preflight first.');
  const clerk=window.Clerk, session=clerk?.session;
  if(!session || clerk.user?.primaryEmailAddress?.emailAddress?.toLowerCase()!==roleNames[role]+'+clerk_test@example.com')
    throw new Error('Sign in to the matching synthetic staging account.');
  running=true;
  try{
    const result=await verifySession(role,{digest,fixtureDate:state.sessions.legacyAdmin?.fixtureDate||today(),getToken:async()=>{
      if(clerk.session?.id!==session.id)throw new Error('Session changed.');
      return session.getToken();
    }});
    if(clerk.session?.id!==session.id || read()?.started!==state.started)throw new Error('Session or run changed; rerun this account.');
    // A repeated platform preflight starts a fresh series to avoid mixing evidence.
    if(role==='platform')state.sessions={};
    state.sessions[role]=result;
    sessionStorage.setItem(KEY,JSON.stringify(state));
    console.table(result.checks.map(c=>({test:c.name,result:c.ok?'PASS':'FAIL'})));
    return report();
  } finally {running=false;}
}
