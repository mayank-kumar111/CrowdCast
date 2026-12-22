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
