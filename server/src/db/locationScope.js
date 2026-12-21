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

module.exports = { locationScope };
