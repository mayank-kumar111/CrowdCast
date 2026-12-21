'use strict';

const { getAuth } = require('@clerk/express');
const { requireLegacyTenantWhenEnabled } = require('./tenantContext');

/**
 * Require a valid Clerk session.
 *
 * clerkMiddleware() must be registered globally before this middleware.
 */
function requireClerkAuth(req, res, next) {
  if (!process.env.CLERK_SECRET_KEY) {
    return res.status(503).json({
      success: false,
      message: 'Authentication is not configured on the server.',
    });
  }

  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required.',
    });
  }

  req.clerkAuth = auth;
  next();
}

/**
 * Require a signed-in user who belongs to an active Clerk Organization.
 *
 * CrowdCast maps Clerk's built-in organization roles as follows:
 * - org:member -> staff access
 * - org:admin  -> admin access
 */
function requireOrganizationRole(...allowedRoles) {
  return (req, res, next) => {
    if (!process.env.CLERK_SECRET_KEY) {
      return res.status(503).json({
        success: false,
        message: 'Authentication is not configured on the server.',
      });
    }

    const auth = req.clerkAuth || getAuth(req);

    if (!auth.isAuthenticated || !auth.userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.',
      });
    }

    if (!auth.orgId) {
      return res.status(403).json({
        success: false,
        message: 'An active CrowdCast organization is required.',
      });
    }

    const authorized = allowedRoles.some((role) => auth.has({ role }));

    if (!authorized) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to access this resource.',
      });
    }

    req.clerkAuth = auth;
    return requireLegacyTenantWhenEnabled(req, res, next);
  };
}

const requireStaffAccess = requireOrganizationRole('org:member', 'org:admin');
const requireAdminAccess = requireOrganizationRole('org:admin');

module.exports = {
  requireClerkAuth,
  requireOrganizationRole,
  requireStaffAccess,
  requireAdminAccess,
};
