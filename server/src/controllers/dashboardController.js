'use strict';

const { validationResult } = require('express-validator');
const dashboardService = require('../services/dashboardService');
const { asyncHandler } = require('../utils/asyncHandler');

const getDashboardSummary = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }

  const data = await dashboardService.getDashboardSummary(req.query.date, req.tenant?.locationId);
  res.json({ success: true, data });
});

module.exports = { getDashboardSummary };
