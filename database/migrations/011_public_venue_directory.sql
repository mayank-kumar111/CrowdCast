-- Public discovery readiness only. Do not activate additional venues.
ALTER TABLE locations ADD COLUMN public_booking_enabled BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE locations SET public_booking_enabled = TRUE
WHERE slug = 'science-express' AND status = 'legacy';
ALTER TABLE locations ADD CONSTRAINT locations_public_booking_legacy_only
  CHECK (NOT public_booking_enabled OR (slug = 'science-express' AND status = 'legacy'));
