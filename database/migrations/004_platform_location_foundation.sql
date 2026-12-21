-- Module 7A: additive registry only. Existing operational records and APIs
-- remain unchanged until location-level authorization and backfill are ready.
CREATE TABLE platform_admins (
  clerk_user_id VARCHAR(255) PRIMARY KEY CHECK (length(trim(clerk_user_id)) > 0),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE locations (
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
VALUES ('science-express', 'Science Express', 'legacy');
