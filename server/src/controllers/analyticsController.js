'use strict';

const { validationResult } = require('express-validator');
const analyticsService = require('../services/analyticsService');
const { asyncHandler } = require('../utils/asyncHandler');

const getAnalyticsSummary = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }

  if (req.query.from > req.query.to) {
    return res.status(422).json({
      success: false,
      message: 'from date must be on or before the to date.',
    });
  }

  const data = await analyticsService.getAnalyticsSummary(req.query.from, req.query.to, req.tenant?.locationId);
  res.json({ success: true, data });
});

module.exports = { getAnalyticsSummary };
