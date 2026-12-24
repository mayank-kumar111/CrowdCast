'use strict';

const { validationResult } = require('express-validator');
const slotPredictionService = require('../services/slotPredictionService');
const snapshots = require('../services/forecastSnapshotService');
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

const captureSnapshot = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });
  const data = await snapshots.captureSnapshot(req.params.slotId, req.tenant?.locationId);
  res.json({ success: true, data });
});

const getAccuracy = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });
  const { from, to } = req.query;
  if (from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 366) {
    return res.status(422).json({ success: false, message: 'Choose an ordered date range of at most 366 days.' });
  }
  const data = await snapshots.evaluateSnapshots({ from, to, locationId: req.tenant?.locationId });
  res.json({ success: true, data });
});
module.exports = { getSlotPrediction, getPeakPeriods, captureSnapshot, getAccuracy };
