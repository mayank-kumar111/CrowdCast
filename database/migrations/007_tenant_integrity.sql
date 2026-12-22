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
