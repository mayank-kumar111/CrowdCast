'use strict';

const { createHmac } = require('node:crypto');

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const orgId = value => typeof value === 'string' && /^org_[A-Za-z0-9_-]{1,251}$/.test(value);
const inviteId = value => typeof value === 'string' && /^orginv_[A-Za-z0-9_-]{1,248}$/.test(value);
const inviteRole = kind => kind === 'admin_invitation' ? 'org:admin' : 'org:member';
const slugFor = operationId => 'crowdcast-' + operationId;
const marker = operation => ({ crowdcast_operation_id: operation.id, crowdcast_location_id: operation.location_id });

function enabled() {
  return process.env.PLATFORM_PROVIDER_WRITES_ENABLED === 'true' &&
    process.env.PLATFORM_PROVIDER_ENVIRONMENT === 'staging' &&
    process.env.TENANT_CONTEXT_ENFORCED === 'true' &&
    /^sk_test_[A-Za-z0-9_-]+$/.test(process.env.CLERK_SECRET_KEY || '') &&
    (process.env.PLATFORM_INVITATION_DEDUP_KEY || '').length >= 32;
}

function ensureEnabled() {
  if (!enabled()) throw fail(503, 'Controlled staging provider operations are disabled.');
}

function keyTag() {
  ensureEnabled();
  return createHmac('sha256',process.env.PLATFORM_INVITATION_DEDUP_KEY).update('crowdcast-provider-dedup-v1').digest('hex');
}

function recipientDigest(locationId, email) {
  ensureEnabled();
  return createHmac('sha256', process.env.PLATFORM_INVITATION_DEDUP_KEY)
    .update(locationId + '\0' + email.trim().toLowerCase()).digest('hex');
}

// Explicit single HTTP request, no SDK/HTTP retries, no redirects, bounded IO.
// Fixed Clerk host and encoded resource IDs only; never return raw provider errors.
async function request(method, resource, payload) {
  ensureEnabled();
  try {
    const response = await fetch('https://api.clerk.com/v1' + resource, {
      method, redirect:'error', signal:AbortSignal.timeout(8000),
      headers: { Authorization:'Bearer ' + process.env.CLERK_SECRET_KEY, 'Content-Type':'application/json' },
      ...(payload ? {body:JSON.stringify(payload)} : {}),
    });
    if (!response.ok) throw fail(503, 'Provider verification or operation could not be confirmed.');
    return await response.json();
  } catch {
    throw fail(503, 'Provider verification or operation could not be confirmed.');
  }
}

function marked(data, operation) {
  return data?.private_metadata?.crowdcast_operation_id === operation.id &&
    data.private_metadata.crowdcast_location_id === operation.location_id;
}

function verifiedOrganization(data, operation) {
  if (!orgId(data?.id) || data.slug !== slugFor(operation.id) || !marked(data, operation)) {
    throw fail(409, 'Organization ownership marker could not be verified.');
  }
  return data.id;
}

function verifiedInvitation(data, operation) {
  if (!inviteId(data?.id) || data.organization_id !== operation.organization_id ||
      data.role !== inviteRole(operation.kind) || !marked(data, operation) || operation.dedup_key_tag !== keyTag() ||
      typeof data.email_address !== 'string' || recipientDigest(operation.location_id, data.email_address) !== operation.recipient_digest ||
      !['pending','accepted','revoked','expired'].includes(data.status)) {
    throw fail(409, 'Invitation ownership or status could not be verified.');
  }
  if (operation.provider_id && data.id !== operation.provider_id) throw fail(409, 'Invitation identity mismatch.');
  return {id:data.id,state:data.status};
}

async function createOrganization(operation, venueName) {
  const data = await request('POST','/organizations', {
    name:venueName, slug:slugFor(operation.id), private_metadata:marker(operation),
    // Omit created_by: platform operator must not be enrolled as venue admin.
  });
  return {id:verifiedOrganization(data, operation),state:null};
}

async function lookupOrganization(operation) {
  const data = await request('GET','/organizations/' + encodeURIComponent(operation.provider_id || slugFor(operation.id)));
  const id = verifiedOrganization(data, operation);
  if (operation.provider_id && id !== operation.provider_id) throw fail(409,'Organization identity mismatch.');
  return {id,state:null};
}

async function createInvitation(operation, owner, email) {
  const verified = await lookupOrganization(owner);
  if (verified.id !== operation.organization_id) throw fail(409,'Organization ownership mismatch.');
  const data = await request('POST','/organizations/' + encodeURIComponent(verified.id) + '/invitations', {
    email_address:email, role:inviteRole(operation.kind), expires_in_days:7,
    private_metadata:marker(operation),
    // No inviter_user_id: this is a backend operation, not membership escalation.
  });
  return verifiedInvitation(data, operation);
}

async function lookupInvitation(operation, id) {
  if (!inviteId(id) || !orgId(operation.organization_id)) throw fail(422,'A valid provider invitation ID is required.');
  const data = await request('GET','/organizations/' + encodeURIComponent(operation.organization_id) + '/invitations/' + encodeURIComponent(id));
  const result = verifiedInvitation(data, operation);
  if (result.id !== id) throw fail(409,'Invitation identity mismatch.');
  return result;
}

async function revokeInvitation(operation) {
  const current = await lookupInvitation(operation, operation.provider_id);
  if (current.state === 'revoked') return current;
  if (current.state !== 'pending') throw fail(409,'Only pending invitations can be revoked.');
  const data = await request('POST','/organizations/' + encodeURIComponent(operation.organization_id) +
    '/invitations/' + encodeURIComponent(operation.provider_id) + '/revoke', {});
  const result = verifiedInvitation(data, operation);
  if (result.state !== 'revoked') throw fail(409,'Invitation revocation could not be confirmed.');
  return result;
}

module.exports = {enabled,ensureEnabled,keyTag,recipientDigest,inviteId,inviteRole,createOrganization,lookupOrganization,
  createInvitation,lookupInvitation,revokeInvitation};
