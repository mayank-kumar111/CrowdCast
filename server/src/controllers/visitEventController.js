'use strict';

const { validationResult } = require('express-validator');
const service = require('../services/visitEventService');
const { asyncHandler } = require('../utils/asyncHandler');

const recordEvent = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });

  const event = await service.recordEvent(req.body, req.tenant?.locationId);
  res.status(201).json({ success: true, data: event });
});

const verifyTicket = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });
  const data = await service.verifyTicket(req.body, req.tenant?.locationId);
  res.json({ success: true, data });
});

const getBookingVisitStatus = asyncHandler(async (req, res) => {
  const events = await service.getBookingVisitStatus(req.params.ref, req.tenant?.locationId);
  if (!events.length) return res.status(404).json({ success: false, message: 'Booking or visit events not found.' });
  res.json({ success: true, data: { booking_ref: events[0].booking_ref, events } });
});

const getLiveCrowd = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });

  const data = await service.getLiveCrowd({ date: req.query.date || null, locationId: req.tenant?.locationId });
  res.json({ success: true, data });
});

module.exports = { verifyTicket, recordEvent, getBookingVisitStatus, getLiveCrowd };
