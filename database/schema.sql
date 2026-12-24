-- ============================================================
-- Science Express — Module 1 + Module 2 Database Schema
-- Compatible with: PostgreSQL 15+
-- ============================================================

-- --------------------------------------------------------
-- SLOTS
-- A time slot on a specific date that visitors can book.
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS slots (
  id           SERIAL PRIMARY KEY,
  date         DATE        NOT NULL,
  start_time   TIME        NOT NULL,
  end_time     TIME        NOT NULL,
  capacity     INTEGER     NOT NULL CHECK (capacity > 0),
  booked_count INTEGER     NOT NULL DEFAULT 0 CHECK (booked_count >= 0),
  status       VARCHAR(20) NOT NULL DEFAULT 'available'
                 CHECK (status IN ('available', 'almost_full', 'full', 'closed')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT slots_end_after_start CHECK (end_time > start_time),
  CONSTRAINT slots_booked_lte_capacity CHECK (booked_count <= capacity),
  UNIQUE (date, start_time)
);

-- --------------------------------------------------------
-- VISITORS
-- Individual visitor profiles (reused across bookings).
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS visitors (
  id         SERIAL PRIMARY KEY,
  full_name  VARCHAR(120) NOT NULL,
  email      VARCHAR(254) NOT NULL,
  mobile     VARCHAR(15)  NOT NULL,
  age_group  VARCHAR(20)  NOT NULL DEFAULT 'adult'
               CHECK (age_group IN ('child', 'adult', 'senior')),
  city       VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  UNIQUE (email)
);

-- --------------------------------------------------------
-- SCHOOL_GROUPS
-- One record per school group booking registration.
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS school_groups (
  id               SERIAL PRIMARY KEY,
  coordinator_name VARCHAR(120) NOT NULL,
  school_name      VARCHAR(200) NOT NULL,
  school_email     VARCHAR(254) NOT NULL,
  school_phone     VARCHAR(15)  NOT NULL,
  city             VARCHAR(100) NOT NULL,
  student_count    INTEGER      NOT NULL CHECK (student_count > 0),
  staff_count      INTEGER      NOT NULL DEFAULT 1 CHECK (staff_count >= 1),
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- --------------------------------------------------------
-- BOOKINGS
-- The central record linking a visitor/school group to a slot.
-- Future modules (entry tracking, ML) reference booking IDs.
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS bookings (
  id                SERIAL PRIMARY KEY,
  booking_ref       VARCHAR(16) NOT NULL UNIQUE,
  booking_type      VARCHAR(10) NOT NULL
                      CHECK (booking_type IN ('individual', 'school')),
  visitor_id        INTEGER REFERENCES visitors(id) ON DELETE SET NULL,
  school_group_id   INTEGER REFERENCES school_groups(id) ON DELETE SET NULL,
  slot_id           INTEGER NOT NULL REFERENCES slots(id),
  visitor_count     INTEGER NOT NULL CHECK (visitor_count > 0),
  status            VARCHAR(20) NOT NULL DEFAULT 'confirmed'
                      CHECK (status IN ('pending', 'confirmed', 'cancelled', 'rescheduled', 'completed')),
  confirmation_code VARCHAR(16) UNIQUE,
  booked_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  management_version INTEGER NOT NULL DEFAULT 1 CHECK (management_version >= 1),

  CONSTRAINT bookings_exactly_one_owner CHECK (
    (visitor_id IS NOT NULL AND school_group_id IS NULL) OR
    (visitor_id IS NULL AND school_group_id IS NOT NULL)
  )
);

-- --------------------------------------------------------
-- VISIT_EVENTS (Module 2)
-- One immutable scan record for a booking entry/exit transition.
-- The latest event for a booking determines whether that booking
-- currently contributes to live crowd occupancy.
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS visit_events (
  id            BIGSERIAL PRIMARY KEY,
  booking_id    INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  event_type    VARCHAR(5) NOT NULL CHECK (event_type IN ('entry', 'exit')),
  visitor_count INTEGER NOT NULL CHECK (visitor_count > 0),
  source        VARCHAR(20) NOT NULL DEFAULT 'staff'
                  CHECK (source IN ('staff', 'gate', 'scanner')),
  scanned_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- --------------------------------------------------------
-- NOTIFICATIONS (Module 6)
-- Provider-neutral notification outbox. Booking events enqueue
-- communication records without making booking operations depend
-- on a third-party delivery provider.
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id                   BIGSERIAL PRIMARY KEY,
  booking_id           INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
  channel              VARCHAR(20) NOT NULL DEFAULT 'email'
                         CHECK (channel IN ('email')),
  event_type           VARCHAR(40) NOT NULL
                         CHECK (event_type IN ('booking_confirmed', 'booking_cancelled', 'booking_rescheduled', 'booking_management_link')),
  recipient_email      VARCHAR(254),
  subject              VARCHAR(255) NOT NULL,
  body_text            TEXT NOT NULL,
  status               VARCHAR(20) NOT NULL DEFAULT 'queued'
                         CHECK (status IN ('queued', 'sent', 'failed')),
  attempts             INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  provider_message_id  VARCHAR(255),
  last_error           TEXT,
  sent_at              TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notification_key     VARCHAR(160) NOT NULL UNIQUE
);

-- --------------------------------------------------------
-- INDEXES
-- --------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_slots_date ON slots (date);
CREATE INDEX IF NOT EXISTS idx_bookings_slot_id ON bookings (slot_id);
CREATE INDEX IF NOT EXISTS idx_bookings_visitor_id ON bookings (visitor_id);
CREATE INDEX IF NOT EXISTS idx_bookings_school_group_id ON bookings (school_group_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings (status);
CREATE INDEX IF NOT EXISTS idx_visit_events_booking_id ON visit_events (booking_id);
CREATE INDEX IF NOT EXISTS idx_visit_events_scanned_at ON visit_events (scanned_at);
CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications (status);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_booking_id ON notifications (booking_id);

-- Only one entry and one exit transition are allowed for a booking.
-- This makes scans idempotent at the database boundary as well as in
-- application logic.
CREATE UNIQUE INDEX IF NOT EXISTS uq_visit_events_entry
  ON visit_events (booking_id) WHERE event_type = 'entry';

CREATE UNIQUE INDEX IF NOT EXISTS uq_visit_events_exit
  ON visit_events (booking_id) WHERE event_type = 'exit';

-- --------------------------------------------------------
-- FUNCTION: auto-update updated_at
-- --------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER bookings_updated_at
BEFORE UPDATE ON bookings
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE FUNCTION set_notification_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER notifications_updated_at
BEFORE UPDATE ON notifications
FOR EACH ROW EXECUTE FUNCTION set_notification_updated_at();


-- --------------------------------------------------------
-- NOTIFICATION WORKER HEARTBEAT
-- Shared status for monitoring the dedicated background worker
-- from the API process.
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS notification_worker_heartbeat (
  worker_name             VARCHAR(80) PRIMARY KEY,
  status                  VARCHAR(20) NOT NULL
                            CHECK (status IN ('running', 'degraded', 'stopping', 'stopped')),
  process_id              INTEGER,
  started_at              TIMESTAMPTZ,
  stopped_at              TIMESTAMPTZ,
  heartbeat_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_run_at             TIMESTAMPTZ,
  last_run_status         VARCHAR(20)
                            CHECK (last_run_status IN ('success', 'error')),
  last_run_duration_ms    INTEGER CHECK (last_run_duration_ms >= 0),
  last_run_processed      INTEGER NOT NULL DEFAULT 0 CHECK (last_run_processed >= 0),
  last_run_summary        JSONB NOT NULL DEFAULT '{}'::JSONB,
  consecutive_failures    INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  total_runs              BIGINT NOT NULL DEFAULT 0 CHECK (total_runs >= 0),
  total_processed         BIGINT NOT NULL DEFAULT 0 CHECK (total_processed >= 0),
  total_sent              BIGINT NOT NULL DEFAULT 0 CHECK (total_sent >= 0),
  total_queued            BIGINT NOT NULL DEFAULT 0 CHECK (total_queued >= 0),
  total_failed            BIGINT NOT NULL DEFAULT 0 CHECK (total_failed >= 0),
  total_skipped           BIGINT NOT NULL DEFAULT 0 CHECK (total_skipped >= 0),
  interval_ms             INTEGER CHECK (interval_ms > 0),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- Module 7A: additive registry only. Existing operational records and APIs
-- remain unchanged until location-level authorization and backfill are ready.
CREATE TABLE IF NOT EXISTS platform_admins (
  clerk_user_id VARCHAR(255) PRIMARY KEY CHECK (length(trim(clerk_user_id)) > 0),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS locations (
  id BIGSERIAL PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name VARCHAR(160) NOT NULL CHECK (length(trim(name)) > 0),
  city VARCHAR(100) CHECK (length(trim(city)) > 0),
  country_code CHAR(2) CHECK (country_code ~ '^[A-Z]{2}$'),
  status VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('legacy', 'draft')),
  clerk_organization_id VARCHAR(255) UNIQUE,
  created_by_clerk_user_id VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT locations_draft_metadata CHECK (
    status <> 'draft' OR (city IS NOT NULL AND country_code IS NOT NULL
      AND created_by_clerk_user_id IS NOT NULL)
  ),
  -- Organization mappings cannot be enabled in this increment.
  CONSTRAINT locations_no_org_binding_yet CHECK (clerk_organization_id IS NULL)
);

-- Represent the original single-location system without assigning historical
-- records or claiming a city or Clerk organization that has not been verified.
INSERT INTO locations (slug, name, status)
VALUES ('science-express', 'Science Express', 'legacy')
ON CONFLICT (slug) DO NOTHING;


-- Module 7B: expand existing operational records into a single verified
-- legacy partition. The existing application may still omit location_id;
-- fixed defaults and temporary CHECK constraints keep all writes legacy-only.
-- Migration runner executes this file in one transaction.
DO $$
DECLARE
  legacy_id BIGINT;
  table_name TEXT;
  orphan_notifications BIGINT;
  existing_columns INTEGER;
BEGIN
  SELECT COUNT(*) INTO existing_columns FROM information_schema.columns AS c
   WHERE c.table_schema = current_schema() AND c.column_name = 'location_id'
     AND c.table_name IN ('slots','visitors','school_groups','bookings','visit_events','notifications');
  IF existing_columns = 6 THEN RETURN; END IF;
  IF existing_columns <> 0 THEN
    RAISE EXCEPTION 'Partial tenant schema; use reviewed versioned migrations';
  END IF;

  SELECT id INTO STRICT legacy_id
  FROM locations WHERE slug = 'science-express' AND status = 'legacy';

  SELECT COUNT(*) INTO orphan_notifications FROM notifications WHERE booking_id IS NULL;
  RAISE NOTICE 'Module 7B: % notifications without a booking are retained in the single legacy partition', orphan_notifications;

  FOREACH table_name IN ARRAY ARRAY['slots', 'visitors', 'school_groups', 'bookings', 'visit_events', 'notifications']
  LOOP
    -- Constant defaults backfill existing rows without UPDATE triggers (e.g.
    -- bookings.updated_at). They also keep the old application compatible.
    EXECUTE format(
      'ALTER TABLE %I ADD COLUMN location_id BIGINT NOT NULL DEFAULT %s,
       ADD CONSTRAINT %I FOREIGN KEY (location_id) REFERENCES locations(id) ON DELETE RESTRICT,
       ADD CONSTRAINT %I CHECK (location_id = %s)',
      table_name, legacy_id, table_name || '_location_fk',
      table_name || '_legacy_location_only', legacy_id
    );
  END LOOP;
END $$;

-- Until operational queries are tenant-scoped, only the original location
-- may be mapped to a verified Clerk organization. An operator must supply
-- that organization ID separately; this migration never grants access.
ALTER TABLE locations DROP CONSTRAINT IF EXISTS locations_no_org_binding_yet;
ALTER TABLE locations DROP CONSTRAINT IF EXISTS locations_legacy_org_binding_only;
ALTER TABLE locations ADD CONSTRAINT locations_legacy_org_binding_only
  CHECK (clerk_organization_id IS NULL OR (
    slug = 'science-express' AND status = 'legacy'
    AND length(trim(clerk_organization_id)) > 0
    AND clerk_organization_id = trim(clerk_organization_id)
  ));

CREATE INDEX IF NOT EXISTS idx_slots_location_date ON slots (location_id, date);
CREATE INDEX IF NOT EXISTS idx_visitors_location_email ON visitors (location_id, email);
CREATE INDEX IF NOT EXISTS idx_school_groups_location_id ON school_groups (location_id, id);
CREATE INDEX IF NOT EXISTS idx_bookings_location_slot ON bookings (location_id, slot_id);
CREATE INDEX IF NOT EXISTS idx_visit_events_location_booking ON visit_events (location_id, booking_id);
CREATE INDEX IF NOT EXISTS idx_notifications_location_status ON notifications (location_id, status);
-- Module 7C.2: visitor identity is unique inside a location, not across
-- independent venues. Existing legacy-only CHECK constraints remain intact.
-- Build the replacement unique index before removing the old constraint.
CREATE UNIQUE INDEX IF NOT EXISTS uq_visitors_location_email ON visitors (location_id, email);
ALTER TABLE visitors DROP CONSTRAINT IF EXISTS visitors_email_key;
DROP INDEX IF EXISTS idx_visitors_location_email;

-- Module 7C.4: strengthen same-location references while the legacy-only
-- operational gate (005) remains active. PostgreSQL 15+ is required for the
-- column-specific SET NULL action; CI uses PostgreSQL 16.
-- Both IDs remain globally unique. The composite unique indexes supply FK
-- targets without replacing primary keys or changing public identifiers.
CREATE UNIQUE INDEX IF NOT EXISTS uq_slots_location_id ON slots(location_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_visitors_location_id ON visitors(location_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_school_groups_location_id ON school_groups(location_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_location_id ON bookings(location_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_slots_location_date_start ON slots(location_id, date, start_time);
ALTER TABLE slots DROP CONSTRAINT IF EXISTS slots_date_start_time_key;

-- Replace the original FKs, preserving the deletion behavior. For optional
-- relationships only the referenced ID is nulled, never the location.
ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_slot_id_fkey,
  DROP CONSTRAINT IF EXISTS bookings_visitor_id_fkey,
  DROP CONSTRAINT IF EXISTS bookings_school_group_id_fkey,
  DROP CONSTRAINT IF EXISTS bookings_location_slot_fk,
  DROP CONSTRAINT IF EXISTS bookings_location_visitor_fk,
  DROP CONSTRAINT IF EXISTS bookings_location_school_group_fk,
  ADD CONSTRAINT bookings_location_slot_fk
    FOREIGN KEY (location_id, slot_id) REFERENCES slots(location_id, id),
  ADD CONSTRAINT bookings_location_visitor_fk
    FOREIGN KEY (location_id, visitor_id) REFERENCES visitors(location_id, id) ON DELETE SET NULL (visitor_id),
  ADD CONSTRAINT bookings_location_school_group_fk
    FOREIGN KEY (location_id, school_group_id) REFERENCES school_groups(location_id, id) ON DELETE SET NULL (school_group_id);

ALTER TABLE visit_events
  DROP CONSTRAINT IF EXISTS visit_events_booking_id_fkey,
  DROP CONSTRAINT IF EXISTS visit_events_location_booking_fk,
  ADD CONSTRAINT visit_events_location_booking_fk
    FOREIGN KEY (location_id, booking_id) REFERENCES bookings(location_id, id) ON DELETE CASCADE;

ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_booking_id_fkey,
  DROP CONSTRAINT IF EXISTS notifications_location_booking_fk,
  ADD CONSTRAINT notifications_location_booking_fk
    FOREIGN KEY (location_id, booking_id) REFERENCES bookings(location_id, id) ON DELETE SET NULL (booking_id);

-- Prepare fail-closed transaction-context policies, NOT active yet.
-- Enabling/forcing RLS with scoped non-owner roles is a separate cutover.
-- The existing apps still use several pool/global paths and no runtime role
-- or grants are created by this migration. Do not enable RLS here.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['slots','visitors','school_groups','bookings','visit_events','notifications']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_location_scope ON %I', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_location_scope ON %I FOR ALL USING (location_id = NULLIF(current_setting(''crowdcast.location_id'', true), '''')::bigint) WITH CHECK (location_id = NULLIF(current_setting(''crowdcast.location_id'', true), '''')::bigint)',
      table_name
    );
  END LOOP;
END $$;

-- Module 7D (migration 008): staged onboarding and platform audit history.
ALTER TABLE locations
  ADD COLUMN IF NOT EXISTS organization_candidate_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS organization_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS onboarding_suspended_at TIMESTAMPTZ,
  DROP CONSTRAINT IF EXISTS locations_candidate_draft_only,
  ADD CONSTRAINT locations_candidate_draft_only CHECK (
    (organization_candidate_id IS NULL AND organization_verified_at IS NULL
      AND onboarding_suspended_at IS NULL)
    OR (status = 'draft' AND clerk_organization_id IS NULL
      AND ((organization_candidate_id IS NULL AND organization_verified_at IS NULL)
        OR (organization_candidate_id IS NOT NULL AND organization_verified_at IS NOT NULL
          AND organization_candidate_id ~ '^org_[A-Za-z0-9_-]{1,251}$')))
  );
CREATE UNIQUE INDEX IF NOT EXISTS locations_unique_organization_reservation
  ON locations ((COALESCE(clerk_organization_id, organization_candidate_id)))
  WHERE COALESCE(clerk_organization_id, organization_candidate_id) IS NOT NULL;
CREATE TABLE IF NOT EXISTS platform_audit_events (
  id BIGSERIAL PRIMARY KEY,
  location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  actor_clerk_user_id VARCHAR(255) NOT NULL CHECK (length(trim(actor_clerk_user_id)) > 0),
  action VARCHAR(40) NOT NULL CHECK (action IN (
    'draft_created', 'organization_verified', 'onboarding_suspended',
    'onboarding_resumed', 'staff_invitation_previewed'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS platform_audit_location_id_idx ON platform_audit_events (location_id, id DESC);

-- Module 7D.2: durable claims for explicit, test-instance provider operations.
-- No operational mapping, activation, RLS or live provider calls in migration.
CREATE TABLE IF NOT EXISTS platform_provider_operations (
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
CREATE UNIQUE INDEX IF NOT EXISTS platform_provider_one_org ON platform_provider_operations(location_id) WHERE kind = 'organization';
CREATE UNIQUE INDEX IF NOT EXISTS platform_provider_one_admin ON platform_provider_operations(location_id) WHERE kind = 'admin_invitation';
CREATE UNIQUE INDEX IF NOT EXISTS platform_provider_recipient ON platform_provider_operations(location_id, recipient_digest) WHERE recipient_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS platform_provider_operations_location ON platform_provider_operations(location_id, created_at DESC);

ALTER TABLE platform_audit_events DROP CONSTRAINT IF EXISTS platform_audit_events_action_check;
ALTER TABLE platform_audit_events ADD CONSTRAINT platform_audit_events_action_check CHECK (action IN (
  'draft_created','organization_verified','onboarding_suspended','onboarding_resumed','staff_invitation_previewed',
  'provider_operation_started','provider_operation_succeeded','provider_operation_needs_review',
  'provider_operation_reconciled','invitation_revocation_started','invitation_revoked','invitation_revocation_needs_review',
  'invitation_status_checked'
));
-- Durable, transaction-pooler-safe delivery claims. No venue or RLS changes.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS delivery_claim_token UUID,
  ADD COLUMN IF NOT EXISTS delivery_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivery_review_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_delivery_claim_pair,
  DROP CONSTRAINT IF EXISTS notifications_delivery_claim_status,
  ADD CONSTRAINT notifications_delivery_claim_pair CHECK (
    (delivery_claim_token IS NULL) = (delivery_claimed_at IS NULL)
  ),
  ADD CONSTRAINT notifications_delivery_claim_status CHECK (
    (NOT delivery_review_required OR status = 'failed')
    AND (delivery_claim_token IS NULL OR status = 'queued' OR (status = 'failed' AND delivery_review_required))
  );
CREATE INDEX IF NOT EXISTS notifications_delivery_claim_idx
  ON notifications(location_id, status, delivery_claimed_at);

-- Module 7E.2: discovery gate; only original legacy venue may be public.
ALTER TABLE locations ADD COLUMN IF NOT EXISTS public_booking_enabled BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE locations SET public_booking_enabled = TRUE WHERE slug = 'science-express' AND status = 'legacy';
ALTER TABLE locations DROP CONSTRAINT IF EXISTS locations_public_booking_legacy_only,
  ADD CONSTRAINT locations_public_booking_legacy_only
  CHECK (NOT public_booking_enabled OR (slug = 'science-express' AND status = 'legacy'));
-- First pre-visit forecast per slot, with frozen input features and schedule.
-- No RLS enablement, tenant activation, backfill or provider operations.
CREATE TABLE IF NOT EXISTS forecast_snapshots (
  location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  slot_id INTEGER NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  slot_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  booking_count INTEGER NOT NULL CHECK (booking_count >= 0),
  booked_visitors INTEGER NOT NULL CHECK (booked_visitors >= 0),
  predicted_visitors NUMERIC(12,2) NOT NULL CHECK (predicted_visitors >= 0 AND predicted_visitors <= capacity),
  training_rows INTEGER NOT NULL CHECK (training_rows >= 0),
  evaluation_status TEXT NOT NULL,
  PRIMARY KEY (location_id, slot_id),
  FOREIGN KEY (location_id, slot_id) REFERENCES slots(location_id, id) ON DELETE RESTRICT,
  CHECK (end_time > start_time),
  CHECK (captured_at < ((slot_date + start_time) AT TIME ZONE 'UTC'))
);
-- The same fixed legacy-write barrier used for the operational tables.
DO $$
DECLARE legacy_id BIGINT;
BEGIN
  SELECT id INTO STRICT legacy_id FROM locations WHERE slug = 'science-express' AND status = 'legacy';
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'forecast_snapshots'::regclass
    AND conname = 'forecast_snapshots_legacy_location_only') THEN
    EXECUTE format('ALTER TABLE forecast_snapshots ADD CONSTRAINT forecast_snapshots_legacy_location_only CHECK (location_id = %s)', legacy_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS forecast_snapshots_location_date_idx ON forecast_snapshots(location_id, slot_date);
DROP POLICY IF EXISTS tenant_location_scope ON forecast_snapshots;
CREATE POLICY tenant_location_scope ON forecast_snapshots FOR ALL
  USING (location_id = NULLIF(current_setting('crowdcast.location_id', true), '')::bigint)
  WITH CHECK (location_id = NULLIF(current_setting('crowdcast.location_id', true), '')::bigint);
