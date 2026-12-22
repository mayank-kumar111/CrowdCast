-- Module 7D: staged organization verification, not operational activation.
ALTER TABLE locations
  ADD COLUMN organization_candidate_id VARCHAR(255),
  ADD COLUMN organization_verified_at TIMESTAMPTZ,
  ADD COLUMN onboarding_suspended_at TIMESTAMPTZ,
  ADD CONSTRAINT locations_candidate_draft_only CHECK (
    (organization_candidate_id IS NULL AND organization_verified_at IS NULL
      AND onboarding_suspended_at IS NULL)
    OR (status = 'draft' AND clerk_organization_id IS NULL
      AND ((organization_candidate_id IS NULL AND organization_verified_at IS NULL)
        OR (organization_candidate_id IS NOT NULL AND organization_verified_at IS NOT NULL
          AND organization_candidate_id ~ '^org_[A-Za-z0-9_-]{1,251}$')))
  );

-- A verified candidate must not be reserved for another draft or the legacy
-- operational mapping. The original legacy-only binding constraint stays.
CREATE UNIQUE INDEX locations_unique_organization_reservation
  ON locations ((COALESCE(clerk_organization_id, organization_candidate_id)))
  WHERE COALESCE(clerk_organization_id, organization_candidate_id) IS NOT NULL;

CREATE TABLE platform_audit_events (
  id BIGSERIAL PRIMARY KEY,
  location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  actor_clerk_user_id VARCHAR(255) NOT NULL CHECK (length(trim(actor_clerk_user_id)) > 0),
  action VARCHAR(40) NOT NULL CHECK (action IN (
    'draft_created', 'organization_verified', 'onboarding_suspended',
    'onboarding_resumed', 'staff_invitation_previewed'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX platform_audit_location_id_idx ON platform_audit_events (location_id, id DESC);
-- No active venue, role, invitation, operational row or RLS change.
