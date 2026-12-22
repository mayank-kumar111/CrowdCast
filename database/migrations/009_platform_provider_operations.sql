-- Module 7D.2: durable claims for explicit, test-instance provider operations.
-- No operational mapping, activation, RLS or live provider calls in migration.
CREATE TABLE platform_provider_operations (
  id UUID PRIMARY KEY,
  location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  actor_clerk_user_id VARCHAR(255) NOT NULL CHECK (length(trim(actor_clerk_user_id)) > 0),
  kind VARCHAR(24) NOT NULL CHECK (kind IN ('organization', 'admin_invitation', 'staff_invitation')),
  status VARCHAR(16) NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'succeeded', 'needs_review')),
  organization_id VARCHAR(255),
  recipient_digest CHAR(64),
  dedup_key_tag CHAR(64),
  provider_id VARCHAR(255) UNIQUE,
  provider_state VARCHAR(16) CHECK (provider_state IN ('pending','accepted','revoked','expired')),
  revoke_state VARCHAR(16) CHECK (revoke_state IN ('started','succeeded','needs_review')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'organization' AND organization_id IS NULL AND recipient_digest IS NULL AND dedup_key_tag IS NULL
    AND provider_state IS NULL AND revoke_state IS NULL)
    OR (kind <> 'organization' AND organization_id IS NOT NULL AND recipient_digest IS NOT NULL AND dedup_key_tag IS NOT NULL
      AND dedup_key_tag ~ '^[a-f0-9]{64}$' AND organization_id ~ '^org_[A-Za-z0-9_-]{1,251}$' AND recipient_digest ~ '^[a-f0-9]{64}$')),
  CHECK ((status = 'succeeded') = (provider_id IS NOT NULL)),
  CHECK (kind = 'organization' OR status <> 'succeeded' OR provider_state IS NOT NULL),
  CHECK (revoke_state IS NULL OR (kind <> 'organization' AND status = 'succeeded'))
);
CREATE UNIQUE INDEX platform_provider_one_org ON platform_provider_operations(location_id) WHERE kind = 'organization';
CREATE UNIQUE INDEX platform_provider_one_admin ON platform_provider_operations(location_id) WHERE kind = 'admin_invitation';
CREATE UNIQUE INDEX platform_provider_recipient ON platform_provider_operations(location_id, recipient_digest) WHERE recipient_digest IS NOT NULL;
CREATE INDEX platform_provider_operations_location ON platform_provider_operations(location_id, created_at DESC);

ALTER TABLE platform_audit_events DROP CONSTRAINT platform_audit_events_action_check;
ALTER TABLE platform_audit_events ADD CONSTRAINT platform_audit_events_action_check CHECK (action IN (
  'draft_created','organization_verified','onboarding_suspended','onboarding_resumed','staff_invitation_previewed',
  'provider_operation_started','provider_operation_succeeded','provider_operation_needs_review',
  'provider_operation_reconciled','invitation_revocation_started','invitation_revoked','invitation_revocation_needs_review',
  'invitation_status_checked'
));
