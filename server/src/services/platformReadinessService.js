'use strict';

const TABLES = ['slots', 'visitors', 'school_groups', 'bookings', 'visit_events', 'notifications'];

// Read-only catalog evidence. Do not attempt to switch roles, enable RLS,
// change mappings, call providers or infer a release approval.
async function getActivationReadiness(db) {
  const { rows } = await db.query(
    `SELECT t.name, c.oid IS NOT NULL AS present,
      COALESCE(c.relrowsecurity, FALSE) AS rls,
      COALESCE(c.relforcerowsecurity, FALSE) AS forced,
      COALESCE(pg_has_role(current_user, c.relowner, 'MEMBER'), FALSE) AS owner_access,
      EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'tenant_location_scope') AS policy_present,
      EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.conname = t.name || '_legacy_location_only') AS legacy_gate
      FROM unnest($1::text[]) AS t(name)
      LEFT JOIN pg_class c ON c.oid = to_regclass(t.name)
      ORDER BY t.name`, [TABLES]
  );
  const { rows: [runtime] } = await db.query(
    `SELECT r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls,
      (SELECT COUNT(*)::int FROM pg_attribute WHERE attrelid = to_regclass('notifications')
        AND attname IN ('delivery_claim_token','delivery_claimed_at','delivery_review_required') AND NOT attisdropped) = 3 AS delivery_claims,
      (SELECT COUNT(*)::int FROM locations WHERE status = 'legacy' AND slug = 'science-express' AND clerk_organization_id IS NOT NULL) = 1 AS legacy_bound,
      (SELECT COUNT(*)::int FROM locations WHERE status <> 'legacy' AND clerk_organization_id IS NOT NULL) AS nonlegacy_bindings
      FROM pg_roles r WHERE r.rolname = current_user`
  );
  const checks = {
    tables_present: rows.length === TABLES.length && rows.every(row => row.present),
    policies_present: rows.length === TABLES.length && rows.every(row => row.policy_present),
    legacy_write_gates_present: rows.length === TABLES.length && rows.every(row => row.legacy_gate),
    rls_disabled: rows.length === TABLES.length && rows.every(row => row.present && !row.rls && !row.forced),
    runtime_role_isolated: Boolean(runtime && !runtime.superuser && !runtime.bypass_rls && rows.every(row => row.present && !row.owner_access)),
    durable_claim_columns_present: runtime?.delivery_claims === true,
    legacy_organization_bound: runtime?.legacy_bound === true,
    no_nonlegacy_bindings: runtime?.nonlegacy_bindings === 0,
    tenant_context_enforced: process.env.TENANT_CONTEXT_ENFORCED === 'true',
  };
  return {
    ready: false,
    checks,
    tables: rows,
    blockers: [
      'Complete scoped runtime transactions and non-owner role rollout before enabling RLS.',
      'Validate venue-specific ML models and public booking/management links.',
      'Rehearse two verified organizations, backup/restore and worker cutover in disposable staging.',
      'Obtain explicit activation approval; this report cannot activate a venue.',
    ],
  };
}

module.exports = { getActivationReadiness };
