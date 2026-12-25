import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifySession,summarize,reset} from '../../client/src/dev/staging-session-verifier.mjs';

const identities={platform:[null,null],legacyAdmin:['org_a','org:admin'],legacyStaff:['org_a','org:member'],
  draftAdmin:['org_b','org:admin'],draftStaff:['org_b','org:member']};
const safety=['tables_present','policies_present','legacy_write_gates_present','rls_disabled','runtime_role_isolated',
  'durable_claim_columns_present','legacy_organization_bound','no_nonlegacy_bindings','tenant_context_enforced',
  'nonlegacy_discovery_blocked','provider_writes_disabled','staging_test_clerk_configured','staging_workers_configured_off'];
const date='2026-12-24';
const ok=(data,extra={})=>({status:200,json:async()=>({success:true,data,...extra})});
const fail=(status,extra={})=>({status,json:async()=>({success:false,message:'fixture refusal',...extra})});
function mock(role,opts={}){
  let requests=0;
  const request=async(url,init)=>{
    requests++;
    assert.equal(new URL(url).origin,'http://127.0.0.1:5050');
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'error');
    const path=url.slice('http://127.0.0.1:5050/api'.length);
    assert.ok(init.method==='GET'||(init.method==='POST'&&path==='/visit-events/verify-ticket'));
    if(!init.headers.authorization){
      if(path==='/venues')return ok(opts.publicLeak?[{slug:'science-express'},{slug:'crowdcast-draft-staging'}]:[{slug:'science-express'}]);
      if(path.startsWith('/venues/'))return fail(404);
      return fail(401);
    }
    if(path==='/auth/me')return ok({user_id:'user_'+(opts.duplicate?'same':role),organization_id:identities[role][0],
      organization_role:opts.wrongRole?'bad':identities[role][1]});
    if(path==='/platform/readiness'&&role==='platform')return ok({ready:false,release_evidence:{activation_approval:'not_granted'},
      checks:{...Object.fromEntries(safety.map(k=>[k,true])),...(opts.unsafe?{runtime_role_isolated:false}:{})}});
    if(path.startsWith('/platform/locations'))return ok([{slug:'crowdcast-draft-staging',status:'draft',
      organization_candidate_id:opts.wrongCandidate?'org_other':'org_b',organization_verified_at:'fixture'}]);
    if(!role.startsWith('legacy'))return opts.foreignLeak?ok({}):fail(403,opts.deniedLeak?{booking_ref:'leak'}:{});
    if(path==='/visit-events/verify-ticket')
      return JSON.parse(init.body).venue_slug==='science-express'?ok({booking_ref:'STAGING001',visitor_count:1,status:'confirmed',slot_date:date}):fail(404);
    if(path.startsWith('/visit-events/crowd'))return ok({current_crowd:opts.badCrowd?2:1,active_visitors:1,active_bookings:1,exited_bookings:0,
      slots:[{live_count:1,capacity:50,occupancy_percent:2}]});
    if(path==='/visit-events/STAGING001')return ok({booking_ref:'STAGING001',
      events:[{booking_ref:'STAGING001',event_type:'entry',visitor_count:opts.badAttendance?2:1,slot_date:date}]});
    if(path.startsWith('/predictions/accuracy'))return ok({completed_snapshots:0,observed_slots:0,unobserved_slots:0,
      model_mae:opts.badAccuracy?0:null,model_rmse:null,baseline_mae:null,model_beats_baseline:null,status:'insufficient_observed_attendance'});
    if(path==='/notifications/reconciliation'&&role==='legacyAdmin')return ok({release_clear:false,provider_evidence_required:true,needs_cutover_review:0});
    if(path.startsWith('/notifications/reconciliation/items')&&role==='legacyAdmin')return ok(opts.pii?[{attempts:0,has_claim:false,delivery_review_required:false,recipient_email:'leak'}]:[],
      {release_clear:false,pagination:{page:1,limit:1,hasNext:false}});
    return fail(403);
  };
  return {request,getToken:async()=> 'synthetic-test-token',digest:async value=>'digest:'+value,fixtureDate:date,count:()=>requests};
}
async function series(options={}){
  const sessions={};
  for(const role of Object.keys(identities))sessions[role]=await verifySession(role,mock(role,options[role]));
  return sessions;
}
test('five sequential sessions pass 49 probes and identity linkage without saving tokens or payloads',async()=>{
  const sessions=await series();
  const summary=summarize(sessions);
  assert.equal(summary.passed,true);
  assert.equal(summary.rows.reduce((n,r)=>n+r.passed,0),49);
  assert.equal(summary.identityLink,'PASS');
  const serialized=JSON.stringify(sessions);
  assert.ok(!serialized.includes('synthetic-test-token')&&!serialized.includes('STAGE001')&&!serialized.includes('STAGING001'));
});
test('failed safe-role preflight stops before identity or operational calls',async()=>{
  const options=mock('platform',{unsafe:true});
  const r=await verifySession('platform',options);
  assert.equal(options.count(),1);
  assert.equal(r.checks[0].ok,false);
});
test('payload failures cannot be hidden by successful HTTP codes',async()=>{
  for(const flag of ['badCrowd','badAttendance','badAccuracy','pii']){
    const sessions=await series({legacyAdmin:{[flag]:true}});
    assert.equal(summarize(sessions).passed,false,flag);
  }
});
test('cross-tenant response data and unexpected denied fields fail',async()=>{
  for(const flag of ['foreignLeak','deniedLeak']){
    const sessions=await series({draftStaff:{[flag]:true}});
    assert.equal(summarize(sessions).passed,false);
  }
});
test('public draft leak, wrong organization role and candidate mismatch block final result',async()=>{
  for(const options of [{platform:{publicLeak:true}},{draftAdmin:{wrongRole:true}},{platform:{wrongCandidate:true}}]){
    assert.equal(summarize(await series(options)).passed,false);
  }
});
test('identity linkage rejects repeated identity and incomplete run',async()=>{
  const sessions=await series();
  sessions.draftStaff.identity.user=sessions.legacyStaff.identity.user;
  assert.equal(summarize(sessions).identityLink,'FAIL');
  delete sessions.draftAdmin;
  assert.equal(summarize(sessions).identityLink,'PENDING');
});
test('browser entry rejects non-dev context and invalid role',async()=>{
  assert.throws(reset,/local Vite/);
  await assert.rejects(verifySession('unknown',mock('platform')),/Invalid verifier input/);
});
