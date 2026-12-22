'use strict';

// Only server-trusted tenant IDs may be bound here. A missing ID deliberately
// selects the original legacy venue, never all venues. Public routes and the
// transitional compatibility mode use this fallback until the cutover.
function locationScope(parameterIndex) {
  if (!Number.isSafeInteger(parameterIndex) || parameterIndex < 1) {
    throw new TypeError('Invalid location parameter index.');
  }
  return `COALESCE($${parameterIndex}::bigint, (
    SELECT id FROM locations WHERE slug = 'science-express' AND status = 'legacy'
  ))`;
}

// Operational queries use the transaction-local scope for public fallback.
// A missed scope cannot silently select legacy data.
function operationalScope(parameterIndex) {
  if (!Number.isSafeInteger(parameterIndex) || parameterIndex < 1) {
    throw new TypeError('Invalid location parameter index.');
  }
  const context = "NULLIF(current_setting('crowdcast.location_id', true), '')::bigint";
  return `CASE WHEN COALESCE($${parameterIndex}::bigint, ${context}) = ${context} THEN ${context} END`;
}

module.exports = { locationScope, operationalScope };
