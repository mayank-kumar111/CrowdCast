'use strict';

const db = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');

/**
 * Transitional legacy-only guard. Called only after verified Clerk role checks.
 * Enabling enforcement requires an explicitly verified legacy organization
 * binding. Draft locations cannot be bound or receive operational records.
 */
const requireLegacyTenantWhenEnabled = asyncHandler(async (req, res, next) => {
  const configured = process.env.TENANT_CONTEXT_ENFORCED;
  if (configured === undefined || configured === 'false') {
    // Compatibility mode is intentionally temporary; never treat it as
    // multi-tenant isolation or enable independent organization onboarding.
    return next();
  }
  if (configured !== 'true') {
    return res.status(503).json({ success: false, message: 'Tenant authorization is not configured correctly.' });
  }
  const orgId = req.clerkAuth?.orgId;
  if (!orgId) return res.status(403).json({ success: false, message: 'An authorized location organization is required.' });

  const { rows } = await db.query(
    `SELECT id, slug FROM locations
      WHERE clerk_organization_id = $1 AND slug = 'science-express' AND status = 'legacy'`,
    [orgId]
  );
  if (rows.length !== 1) {
    return res.status(403).json({ success: false, message: 'The active organization is not authorized for a location.' });
  }
  // pg returns BIGINT as strings. Keep the value lossless and trusted.
  req.tenant = Object.freeze({ locationId: rows[0].id, slug: rows[0].slug, organizationId: orgId });
  next();
});

module.exports = { requireLegacyTenantWhenEnabled };
