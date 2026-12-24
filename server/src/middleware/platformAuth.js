'use strict';

const { db } = require('../db/platformPool');
const { asyncHandler } = require('../utils/asyncHandler');
const { isPlatformAdmin } = require('../services/platformLocationService');

// Must run after requireClerkAuth. An organization admin is not a platform
// admin; only a verified Clerk user ID explicitly provisioned in PostgreSQL is.
const requirePlatformAdmin = asyncHandler(async (req, res, next) => {
  const userId = req.clerkAuth?.userId;
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }
  if (!(await isPlatformAdmin(db, userId))) {
    return res.status(403).json({ success: false, message: 'Platform administrator access required.' });
  }
  next();
});

module.exports = { requirePlatformAdmin };
