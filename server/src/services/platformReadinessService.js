'use strict';

const TABLES = ['slots', 'visitors', 'school_groups', 'bookings', 'visit_events', 'notifications', 'forecast_snapshots'];

// Read-only catalog evidence. Do not attempt to switch roles, enable RLS,
// change mappings, call providers or infer a release approval.
async function getActivationReadiness(db) {
  const { rows } = await db.query(
    `SELECT t.name, c.oid IS NOT NULL AS present,
      COALESCE(c.relrowsecurity, FALSE) AS rls,
      COALESCE(c.relforcerowsecurity, FALSE) AS forced,
      COALESCE(pg_has_role(current_user, c.relowner, 'MEMBER'), FALSE) AS owner_access,
      COALESCE(has_table_privilege(current_user, c.oid, 'TRUNCATE'), FALSE) AS truncate_access,
      COALESCE(has_table_privilege(current_user, c.oid, 'DELETE'), FALSE) AS delete_access,
      EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'tenant_location_scope') AS policy_present,
      EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.conname = t.name || '_legacy_location_only') AS legacy_gate
      FROM unnest($1::text[]) AS t(name)
      LEFT JOIN pg_class c ON c.oid = to_regclass(t.name)
      ORDER BY t.name`, [TABLES]
  );
  const { rows: [runtime] } = await db.query(
    `SELECT r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls,
      EXISTS (SELECT 1 FROM pg_roles privileged
        WHERE (privileged.rolsuper OR privileged.rolbypassrls OR privileged.rolcreaterole)
          AND pg_has_role(current_user, privileged.oid, 'MEMBER')) AS privileged_membership,
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
      has_database_privilege(current_user, current_database(), 'CREATE') AS database_create,
      (SELECT COUNT(*)::int FROM pg_attribute WHERE attrelid = to_regclass('notifications')
        AND attname IN ('delivery_claim_token','delivery_claimed_at','delivery_review_required') AND NOT attisdropped) = 3 AS delivery_claims,
      (SELECT COUNT(*)::int FROM locations WHERE status = 'legacy' AND slug = 'science-express' AND clerk_organization_id IS NOT NULL) = 1 AS legacy_bound,
      (SELECT COUNT(*)::int FROM locations WHERE status <> 'legacy' AND clerk_organization_id IS NOT NULL) AS nonlegacy_bindings,
      (SELECT COUNT(*)::int FROM locations WHERE public_booking_enabled AND (status <> 'legacy' OR slug <> 'science-express')) AS nonlegacy_public
      FROM pg_roles r WHERE r.rolname = current_user`
  );
  const checks = {
    tables_present: rows.length === TABLES.length && rows.every(row => row.present),
    policies_present: rows.length === TABLES.length && rows.every(row => row.policy_present),
    legacy_write_gates_present: rows.length === TABLES.length && rows.every(row => row.legacy_gate),
    rls_disabled: rows.length === TABLES.length && rows.every(row => row.present && !row.rls && !row.forced),
    runtime_role_isolated: Boolean(runtime && !runtime.superuser && !runtime.bypass_rls && !runtime.privileged_membership && !runtime.schema_create && !runtime.database_create && rows.every(row => row.present && !row.owner_access && !row.truncate_access && !row.delete_access)),
    durable_claim_columns_present: runtime?.delivery_claims === true,
    legacy_organization_bound: runtime?.legacy_bound === true,
    no_nonlegacy_bindings: runtime?.nonlegacy_bindings === 0,
    tenant_context_enforced: process.env.TENANT_CONTEXT_ENFORCED === 'true',
    nonlegacy_discovery_blocked: runtime?.nonlegacy_public === 0,
    provider_writes_disabled: process.env.PLATFORM_PROVIDER_WRITES_ENABLED !== 'true',
    // Configuration evidence for the opt-in local staging verifier, not
    // proof of provider identity or the state of another worker process.
    staging_test_clerk_configured: process.env.PLATFORM_PROVIDER_ENVIRONMENT === 'staging' &&
      /^sk_test_[A-Za-z0-9_-]+$/.test(process.env.CLERK_SECRET_KEY || ''),
    staging_workers_configured_off: process.env.NOTIFICATION_WORKER_ENABLED === 'false' &&
      process.env.FORECAST_SCHEDULER_ENABLED !== 'true',
  };
  return {
    ready: false,
    checks,
    tables: rows,
    // Never accept client/environment attestations as evidence of staging
    // success. These require a separately reviewed release record.
    release_evidence: {
      actual_test_organizations: 'external_verification_required',
      distinct_runtime_logins_and_pooling: 'external_verification_required',
      provider_reconciliation: 'operator_review_required',
      backup_restore_and_rollback: 'operator_review_required',
      venue_accuracy: 'observations_required',
      activation_approval: 'not_granted',
    },
    blockers: [
      'Verify API, worker and ML use separate least-privilege logins and scoped transactions before enabling RLS.',
      'Validate venue-specific ML models, QR verification, booking/management links and observed forecast accuracy.',
      'Rehearse two verified organizations, backup/restore and worker cutover in disposable staging.',
      'Obtain explicit activation approval; this report cannot activate a venue.',
    ],
  };
}

module.exports = { getActivationReadiness };
