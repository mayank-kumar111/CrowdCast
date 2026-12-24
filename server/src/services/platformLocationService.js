'use strict';

const { withTransaction } = require('../db/transaction');
const { db: platformDb } = require('../db/platformPool');

const FIELDS = 'id, slug, name, city, country_code, status, created_at, organization_candidate_id, organization_verified_at, onboarding_suspended_at';
const FILTER = `CASE WHEN status = 'legacy' THEN 'legacy' WHEN onboarding_suspended_at IS NOT NULL THEN 'suspended'
  WHEN organization_candidate_id IS NOT NULL THEN 'verified' ELSE 'draft' END`;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

async function isPlatformAdmin(db, clerkUserId) {
  const { rows } = await db.query('SELECT 1 FROM platform_admins WHERE clerk_user_id = $1', [clerkUserId]);
  return rows.length > 0;
}

async function listLocations(db, { limit = 25, page = 1, state = null } = {}) {
  const { rows } = await db.query(
    `SELECT ${FIELDS}, ${FILTER} AS onboarding_state FROM locations
      WHERE $3::text IS NULL OR (${FILTER}) = $3
      ORDER BY id ASC LIMIT $1 OFFSET $2`, [limit + 1, (page - 1) * limit, state]);
  return { locations: rows.slice(0, limit), pagination: { page, limit, hasNext: rows.length > limit && page < 100000 } };
}

async function getSummary(db) {
  const { rows: [summary] } = await db.query(`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE status = 'legacy')::int AS legacy,
    count(*) FILTER (WHERE status = 'draft')::int AS drafts,
    count(*) FILTER (WHERE status = 'draft' AND organization_candidate_id IS NOT NULL
      AND onboarding_suspended_at IS NULL)::int AS verified,
    count(*) FILTER (WHERE onboarding_suspended_at IS NOT NULL)::int AS suspended
    FROM locations`);
  return summary;
}

async function listAudit(db, { limit = 25, page = 1 } = {}) {
  const { rows } = await db.query(`SELECT a.id, a.action, a.created_at, a.actor_clerk_user_id, l.slug
    FROM platform_audit_events a JOIN locations l ON l.id = a.location_id
    ORDER BY a.id DESC LIMIT $1 OFFSET $2`, [limit + 1, (page - 1) * limit]);
  return { events: rows.slice(0, limit), pagination: { page, limit, hasNext: rows.length > limit && page < 100000 } };
}

async function audit(client, id, actor, action) {
  await client.query('INSERT INTO platform_audit_events (location_id, actor_clerk_user_id, action) VALUES ($1,$2,$3)', [id, actor, action]);
}

// Lock the allowlist row for mutations; revocation cannot race a committed write.
async function mutate(actor, work) {
  return withTransaction(async client => {
    const { rows } = await client.query('SELECT 1 FROM platform_admins WHERE clerk_user_id = $1 FOR KEY SHARE', [actor]);
    if (!rows.length) throw fail(403, 'Platform administrator access required.');
    return work(client);
  }, platformDb);
}

async function createDraftLocation(db, { slug, name, city, countryCode }, actorId) {
  return mutate(actorId, async client => {
    const { rows } = await client.query(
      `INSERT INTO locations (slug, name, city, country_code, created_by_clerk_user_id)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (slug) DO NOTHING RETURNING ${FIELDS}`,
      [slug, name, city, countryCode, actorId]);
    if (!rows.length) return null;
    await audit(client, rows[0].id, actorId, 'draft_created');
    return rows[0];
  });
}

async function readDraft(db, id, lock = false) {
  const { rows } = await db.query(`SELECT ${FIELDS} FROM locations WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows.length) throw fail(404, 'Location not found.');
  if (rows[0].status !== 'draft') throw fail(409, 'Only draft locations can be managed here.');
  return rows[0];
}

function canVerify(location, orgId) {
  if (location.onboarding_suspended_at) throw fail(409, 'Resume onboarding before verification.');
  if (location.organization_candidate_id && location.organization_candidate_id !== orgId) {
    throw fail(409, 'A different organization is already reserved for this location.');
  }
}

async function guardProvisioning(db, location) {
  if (location.organization_candidate_id) return;
  const {rows}=await db.query("SELECT 1 FROM platform_provider_operations WHERE location_id=$1 AND kind='organization'", [location.id]);
  if(rows.length) throw fail(409,'A provisioning operation is reserved; use provider reconciliation.');
}

async function verifyCandidate(db, id, orgId, actor, verifier) {
  // Avoid provider calls for ineligible records, then recheck under row lock
  // after the read-only provider lookup. Never hold a transaction during IO.
  const draft=await readDraft(db,id);
  canVerify(draft,orgId);
  await guardProvisioning(db,draft);
  await verifier(orgId);
  try {
    return await mutate(actor, async client => {
      const location = await readDraft(client, id, true);
      canVerify(location, orgId);
      await guardProvisioning(client,location);
      if (location.organization_candidate_id === orgId) return location;
      const { rows: [updated] } = await client.query(
        `UPDATE locations SET organization_candidate_id = $2, organization_verified_at = NOW()
          WHERE id = $1 RETURNING ${FIELDS}`, [id, orgId]);
      await audit(client, id, actor, 'organization_verified');
      return updated;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'locations_unique_organization_reservation') {
      throw fail(409, 'Organization is already reserved or bound to another location.');
    }
    throw err;
  }
}

async function setSuspended(id, suspended, actor) {
  return mutate(actor, async client => {
    const location = await readDraft(client, id, true);
    if (Boolean(location.onboarding_suspended_at) === suspended) return location;
    if (suspended) {
      const {rows}=await client.query("SELECT 1 FROM platform_provider_operations WHERE location_id=$1 AND (status='started' OR revoke_state='started') AND updated_at>NOW()-INTERVAL '60 seconds'", [id]);
      if(rows.length) throw fail(409,'A provider operation is still in progress; wait before suspending onboarding.');
    }
    const { rows: [updated] } = await client.query(
      `UPDATE locations SET onboarding_suspended_at = CASE WHEN $2::boolean THEN NOW() ELSE NULL END
        WHERE id = $1 RETURNING ${FIELDS}`, [id, suspended]);
    await audit(client, id, actor, suspended ? 'onboarding_suspended' : 'onboarding_resumed');
    return updated;
  });
}

async function previewStaffInvitation(id, actor) {
  return mutate(actor, async client => {
    const location = await readDraft(client, id, true);
    if (!location.organization_candidate_id || location.onboarding_suspended_at) {
      throw fail(409, 'A verified, non-suspended organization candidate is required.');
    }
    // An audited preview only: no email input, queued intent or provider write.
    await audit(client, id, actor, 'staff_invitation_previewed');
    return { role: 'org:member', delivery: 'disabled' };
  });
}

module.exports = { isPlatformAdmin, listLocations, createDraftLocation, getSummary, listAudit,
  verifyCandidate, setSuspended, previewStaffInvitation };
