-- Module 7C.2: visitor identity is unique inside a location, not across
-- independent venues. Existing legacy-only CHECK constraints remain intact.
-- Build the replacement unique index before removing the old constraint.
CREATE UNIQUE INDEX IF NOT EXISTS uq_visitors_location_email ON visitors (location_id, email);
ALTER TABLE visitors DROP CONSTRAINT IF EXISTS visitors_email_key;
DROP INDEX IF EXISTS idx_visitors_location_email;
