'use strict';

const { validationResult } = require('express-validator');
const slotService = require('../services/slotService');
const { asyncHandler } = require('../utils/asyncHandler');

const getSlots = asyncHandler(async (req, res) => {
  const { date, all } = req.query;
  const slots = await slotService.listSlots({
    date: date || null,
    includeAll: !req.publicVenue && all === 'true',
    ...(req.publicVenue && { locationId: req.publicVenue.locationId }),
  });
  res.json({ success: true, data: slots });
});

const getSlot = asyncHandler(async (req, res) => {
  const slot = await slotService.getSlotById(req.params.id, ...(req.publicVenue ? [req.publicVenue.locationId] : []));
  if (!slot || (req.publicVenue && slot.status === 'closed')) return res.status(404).json({ success: false, message: 'Slot not found.' });
  const { location_id, ...publicSlot } = slot;
  res.json({ success: true, data: req.publicVenue ? publicSlot : slot });
});

const createSlot = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  const { date, start_time, end_time, capacity } = req.body;
  const slot = await slotService.createSlot({ date, start_time, end_time, capacity }, req.tenant?.locationId);
  res.status(201).json({ success: true, data: slot });
});

const updateSlotStatus = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  const slot = await slotService.updateSlotStatus(req.params.id, req.body.status, req.tenant?.locationId);
  if (!slot) return res.status(404).json({ success: false, message: 'Slot not found.' });
  res.json({ success: true, data: slot });
});

module.exports = { getSlots, getSlot, createSlot, updateSlotStatus };
