'use strict';

const { validationResult } = require('express-validator');
const slotPredictionService = require('../services/slotPredictionService');
const { asyncHandler } = require('../utils/asyncHandler');

const getSlotPrediction = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }

  const prediction = await slotPredictionService.getSlotPrediction(req.params.slotId, req.tenant?.locationId);
  res.json({ success: true, data: prediction });
});

const getPeakPeriods = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }

  const date = req.query.date || null;
  const limit = Number(req.query.limit || 5);
  const result = await slotPredictionService.getPeakPeriods({ date, limit, locationId: req.tenant?.locationId });
  res.json({ success: true, data: result });
});

module.exports = { getSlotPrediction, getPeakPeriods };
