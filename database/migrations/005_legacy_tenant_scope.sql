-- Module 7B: expand existing operational records into a single verified
-- legacy partition. The existing application may still omit location_id;
-- fixed defaults and temporary CHECK constraints keep all writes legacy-only.
-- Migration runner executes this file in one transaction.
DO $$
DECLARE
  legacy_id BIGINT;
  table_name TEXT;
  orphan_notifications BIGINT;
BEGIN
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
ALTER TABLE locations DROP CONSTRAINT locations_no_org_binding_yet;
ALTER TABLE locations ADD CONSTRAINT locations_legacy_org_binding_only
  CHECK (clerk_organization_id IS NULL OR (
    slug = 'science-express' AND status = 'legacy'
    AND length(trim(clerk_organization_id)) > 0
    AND clerk_organization_id = trim(clerk_organization_id)
  ));

CREATE INDEX idx_slots_location_date ON slots (location_id, date);
CREATE INDEX idx_visitors_location_email ON visitors (location_id, email);
CREATE INDEX idx_school_groups_location_id ON school_groups (location_id, id);
CREATE INDEX idx_bookings_location_slot ON bookings (location_id, slot_id);
CREATE INDEX idx_visit_events_location_booking ON visit_events (location_id, booking_id);
CREATE INDEX idx_notifications_location_status ON notifications (location_id, status);
