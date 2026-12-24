'use strict';

const { randomUUID } = require('node:crypto');
const { db } = require('../db/platformPool');
const { withTransaction: transact } = require('../db/transaction');
const withTransaction = work => transact(work, db);
const provider = require('./platformProviderClient');
const fail = (statusCode,message) => Object.assign(new Error(message),{statusCode});
const FIELDS = 'id, location_id, kind, status, organization_id, provider_id, provider_state, revoke_state, created_at, updated_at';
const INTERNAL = FIELDS + ', recipient_digest, dedup_key_tag, actor_clerk_user_id';
const publicOp = op => Object.fromEntries(FIELDS.split(', ').map(field=>[field,op[field]]));

async function audit(client,id,actor,action) {
  await client.query('INSERT INTO platform_audit_events(location_id,actor_clerk_user_id,action) VALUES ($1,$2,$3)',[id,actor,action]);
}
async function legacyGate(client) {
  provider.ensureEnabled();
  const {rows}=await client.query("SELECT id FROM locations WHERE slug='science-express' AND status='legacy' AND clerk_organization_id IS NOT NULL FOR SHARE");
  if(rows.length!==1) throw fail(503,'Enforced legacy organization binding is required.');
}
async function lockDraft(client,id,actor,{allowSuspended=false,gate=true}={}) {
  if(gate) await legacyGate(client);
  const {rows:admins}=await client.query('SELECT 1 FROM platform_admins WHERE clerk_user_id=$1 FOR KEY SHARE',[actor]);
  if(!admins.length) throw fail(403,'Platform administrator access required.');
  const {rows:[location]}=await client.query('SELECT id,name,status,organization_candidate_id,onboarding_suspended_at FROM locations WHERE id=$1 FOR UPDATE',[id]);
  if(!location) throw fail(404,'Location not found.');
  if(location.status!=='draft') throw fail(409,'Only draft locations can be managed here.');
  if(!allowSuspended && location.onboarding_suspended_at) throw fail(409,'Resume onboarding before starting provider operations.');
  return location;
}
async function listOperations(id,{page=1,limit=25}={}) {
  const {rows:locations}=await db.query("SELECT id FROM locations WHERE id=$1 AND status='draft'",[id]);
  if(!locations.length) throw fail(404,'Draft location not found.');
  const {rows}=await db.query(`SELECT ${FIELDS} FROM platform_provider_operations WHERE location_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,[id,limit+1,(page-1)*limit]);
  const {rows:[eligibility]}=await db.query(`SELECT
    EXISTS(SELECT 1 FROM platform_provider_operations WHERE location_id=$1 AND kind='organization') AS organization_claimed,
    EXISTS(SELECT 1 FROM platform_provider_operations o JOIN locations l ON l.id=o.location_id
      WHERE o.location_id=$1 AND o.kind='organization' AND o.status='succeeded' AND o.provider_id=l.organization_candidate_id) AS owned_candidate,
    EXISTS(SELECT 1 FROM platform_provider_operations WHERE location_id=$1 AND kind='admin_invitation') AS admin_claimed,
    EXISTS(SELECT 1 FROM platform_provider_operations WHERE location_id=$1 AND kind='admin_invitation' AND provider_state='accepted') AS admin_accepted`,[id]);
  return {operations:rows.slice(0,limit),pagination:{page,limit,hasNext:rows.length>limit&&page<100000},eligibility};
}
async function configurationReady() {
  if(!provider.enabled()) return false;
  const {rows}=await db.query("SELECT 1 FROM locations WHERE slug='science-express' AND status='legacy' AND clerk_organization_id IS NOT NULL");
  return rows.length===1;
}

// No arbitrary request key; durable uniqueness is by business identity. A
// started or ambiguous operation is NEVER re-sent, even after process death.
async function claim(id,actor,kind,email) {
  return withTransaction(async client=>{
    const location=await lockDraft(client,id,actor);
    let owner=null, digest=null, tag=null;
    if(kind==='organization') {
      const {rows:[existing]}=await client.query(`SELECT ${INTERNAL} FROM platform_provider_operations WHERE location_id=$1 AND kind='organization'`,[id]);
      if(existing) return {operation:existing,fresh:false};
      if(location.organization_candidate_id) throw fail(409,'An existing candidate cannot be replaced or provisioned again.');
    } else {
      const {rows:[existingOwner]}=await client.query(`SELECT ${INTERNAL} FROM platform_provider_operations WHERE location_id=$1 AND kind='organization' AND status='succeeded'`,[id]);
      if(!existingOwner || location.organization_candidate_id!==existingOwner.provider_id) throw fail(409,'Only a CrowdCast-provisioned organization can receive invitations.');
      owner=existingOwner;
      tag=provider.keyTag();
      const {rows:rotated}=await client.query("SELECT 1 FROM platform_provider_operations WHERE location_id=$1 AND recipient_digest IS NOT NULL AND dedup_key_tag<>$2 LIMIT 1",[id,tag]);
      if(rotated.length) throw fail(503,'Recipient deduplication key changed; restore the authorized key before inviting.');
      digest=provider.recipientDigest(id,email);
      const {rows:[duplicate]}=await client.query(`SELECT ${INTERNAL} FROM platform_provider_operations WHERE location_id=$1 AND recipient_digest=$2`,[id,digest]);
      if(duplicate) {
        if(duplicate.kind!==kind) throw fail(409,'Recipient already has an invitation operation with a different role.');
        return {operation:duplicate,fresh:false};
      }
      const {rows:[admin]}=await client.query(`SELECT ${INTERNAL} FROM platform_provider_operations WHERE location_id=$1 AND kind='admin_invitation'`,[id]);
      if(kind==='admin_invitation' && admin) throw fail(409,'Initial venue administrator invitation already exists.');
      if(kind==='staff_invitation' && admin?.provider_state!=='accepted') throw fail(409,'Confirm acceptance of the initial administrator invitation before inviting staff.');
    }
    const {rows:[operation]}=await client.query(`INSERT INTO platform_provider_operations (id,location_id,actor_clerk_user_id,kind,organization_id,recipient_digest,dedup_key_tag)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${INTERNAL}`,[randomUUID(),id,actor,kind,owner?.provider_id||null,digest,tag]);
    await audit(client,id,actor,'provider_operation_started');
    return {operation,fresh:true,owner,venueName:location.name};
  });
}

// Finalization records an external fact even if a claim's actor has since
// been revoked; the provider side effect already happened. This never grants
// operational access or dispatches additional provider writes.
async function finalize(operation,result,actor,{reconciled=false,revocation=false}={}) {
  return withTransaction(async client=>{
    const {rows:[location]}=await client.query('SELECT id,status,organization_candidate_id FROM locations WHERE id=$1 FOR UPDATE',[operation.location_id]);
    const {rows:[current]}=await client.query(`SELECT ${INTERNAL} FROM platform_provider_operations WHERE id=$1 FOR UPDATE`,[operation.id]);
    if(!location || location.status!=='draft' || !current) throw fail(409,'Provider operation cannot be recorded.');
    if(current.provider_id && current.provider_id!==result.id) throw fail(409,'Provider operation identity mismatch.');
    if(current.kind==='organization') {
      if(location.organization_candidate_id && location.organization_candidate_id!==result.id) throw fail(409,'Organization candidate conflict; manual review required.');
      if(current.status==='succeeded') return publicOp(current);
      await client.query('UPDATE locations SET organization_candidate_id=$2,organization_verified_at=NOW() WHERE id=$1',[location.id,result.id]);
    } else if(location.organization_candidate_id!==current.organization_id) {
      throw fail(409,'Organization reservation changed; manual review required.');
    }
    // Concurrent status observations must not regress a terminal provider status.
    if (current.provider_state && current.provider_state !== 'pending' && result.state !== current.provider_state) {
      throw fail(409,'Conflicting provider status; manual review required.');
    }
    const revoked=result.state==='revoked' && current.revoke_state!==null;
    const revokeState=revoked ? 'succeeded' :
      current.revoke_state==='started' && reconciled && operation.revoke_state==='started' ? 'needs_review' : current.revoke_state;
    if(current.status==='succeeded' && current.provider_state===result.state && current.revoke_state===revokeState) return publicOp(current);
    const {rows:[updated]}=await client.query(`UPDATE platform_provider_operations SET status='succeeded',provider_id=$2,provider_state=$3,
      revoke_state=$4,updated_at=NOW() WHERE id=$1 RETURNING ${FIELDS}`,[current.id,result.id,result.state,revokeState]);
    await audit(client,location.id,actor,revocation||revoked?'invitation_revoked':current.status==='succeeded'?'invitation_status_checked':
      reconciled?'provider_operation_reconciled':'provider_operation_succeeded');
    return updated;
  });
}

async function markReview(op,actor,revocation=false) {
  // If the database is unavailable the original durable claim remains started;
  // later read-only reconciliation is still required. Never call POST again.
  try {
    await withTransaction(async client=>{
      await client.query('SELECT id FROM locations WHERE id=$1 FOR UPDATE',[op.location_id]);
      const {rows}=await client.query(`UPDATE platform_provider_operations SET ${revocation?'revoke_state':'status'}='needs_review',updated_at=NOW()
        WHERE id=$1 AND ${revocation?'revoke_state':'status'}='started' RETURNING location_id`,[op.id]);
      if(rows.length) await audit(client,op.location_id,actor,revocation?'invitation_revocation_needs_review':'provider_operation_needs_review');
    });
  } catch { /* durable started claim prevents a repeated side effect */ }
  throw fail(409,'Provider outcome requires read-only reconciliation. Do not retry the write.');
}

async function start(id,actor,kind,email) {
  const {operation,fresh,owner,venueName}=await claim(id,actor,kind,email);
  if(!fresh) return publicOp(operation);
  try {
    const result=kind==='organization' ? await provider.createOrganization(operation,venueName) :
      await provider.createInvitation(operation,owner,email);
    return await finalize(operation,result,actor);
  } catch { return markReview(operation,actor); }
}

async function inspect(id,operationId,actor,{revocation=false}={}) {
  return withTransaction(async client=>{
    await lockDraft(client,id,actor,{allowSuspended:true});
    const {rows:[operation]}=await client.query(`SELECT ${INTERNAL}, updated_at <= NOW()-INTERVAL '60 seconds' AS stale
      FROM platform_provider_operations WHERE id=$1 AND location_id=$2 FOR UPDATE`,[operationId,id]);
    if(!operation) throw fail(404,'Provider operation not found.');
    if(revocation) {
      if(operation.kind==='organization'||operation.status!=='succeeded') throw fail(409,'Only a recorded invitation can be revoked.');
      if(operation.revoke_state) return {operation,fresh:false};
      if(operation.provider_state!=='pending') throw fail(409,'Only pending invitations can be revoked.');
      const {rows:[claimed]}=await client.query(`UPDATE platform_provider_operations SET revoke_state='started',updated_at=NOW() WHERE id=$1 RETURNING ${INTERNAL}`,[operation.id]);
      await audit(client,id,actor,'invitation_revocation_started');
      return {operation:claimed,fresh:true};
    }
    if((operation.status==='started'||operation.revoke_state==='started')&&!operation.stale) throw fail(409,'Operation may still be running; wait at least 60 seconds before reconciliation.');
    return {operation};
  });
}

async function reconcile(id,operationId,actor,providerId) {
  const {operation}=await inspect(id,operationId,actor);
  if(operation.kind==='organization' && providerId) throw fail(422,'Organization reconciliation uses its reserved slug.');
  if(operation.provider_id && providerId && operation.provider_id!==providerId) throw fail(409,'Provider ID conflicts with the recorded operation.');
  // GET only. Unknown result remains blocked; no auto compensation or retry.
  const result=operation.kind==='organization' ? await provider.lookupOrganization(operation) :
    await provider.lookupInvitation(operation,operation.provider_id||providerId);
  return finalize(operation,result,actor,{reconciled:true});
}
async function revoke(id,operationId,actor) {
  const {operation,fresh}=await inspect(id,operationId,actor,{revocation:true});
  if(!fresh) return publicOp(operation);
  try {
    const result=await provider.revokeInvitation(operation);
    return await finalize(operation,result,actor,{revocation:true});
  } catch {return markReview(operation,actor,true);}
}

module.exports={configurationReady,listOperations,start,reconcile,revoke};
