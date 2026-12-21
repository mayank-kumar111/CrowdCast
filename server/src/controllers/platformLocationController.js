'use strict';

const { validationResult } = require('express-validator');
const db = require('../db/pool');
const service = require('../services/platformLocationService');
const { asyncHandler } = require('../utils/asyncHandler');

const getPlatformIdentity = (req, res) => res.json({
  success: true, data: { role: 'platform_admin' },
});

const listLocations = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, message: 'Invalid pagination.' });

  const { locations, pagination } = await service.listLocations(db, {
    page: Number(req.query.page ?? 1), limit: Number(req.query.limit ?? 25),
  });
  res.json({ success: true, data: locations, pagination });
});

const createLocation = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    // Return field names and messages, never echo the submitted values.
    return res.status(422).json({
      success: false,
      errors: errors.array().map(({ path, msg }) => ({ path, msg })),
    });
  }

  const { slug, name, city, countryCode } = req.body;
  const location = await service.createDraftLocation(db, { slug, name, city, countryCode }, req.clerkAuth.userId);
  if (!location) return res.status(409).json({ success: false, message: 'Location slug already exists.' });
  res.status(201).json({ success: true, data: location });
});

module.exports = { getPlatformIdentity, listLocations, createLocation };
