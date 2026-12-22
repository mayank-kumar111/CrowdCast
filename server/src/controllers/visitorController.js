'use strict';

const { validationResult } = require('express-validator');
const { publicBookingView } = require('../utils/publicBookingView');
const registrationService = require('../services/registrationService');
const { asyncHandler } = require('../utils/asyncHandler');

/**
 * POST /api/visitors
 * Registers a visitor and immediately creates a confirmed booking.
 */
const registerVisitor = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }

  const {
    full_name, email, mobile, age_group, city,
    slot_id, visitor_count,
  } = req.body;

  // Profile and booking commit together; scope comes from the server-resolved public venue, or legacy fallback.
  const booking = await registrationService.registerVisitor({
    full_name, email, mobile, age_group, city,
  }, {
    slot_id, visitor_count: parseInt(visitor_count, 10),
  }, ...(req.publicVenue ? [req.publicVenue.locationId] : []));

  res.status(201).json({
    success: true,
    // The client only needs the booking confirmation details to open the ticket.
    // Do not echo the visitor profile (email, mobile, city, or internal ID).
    data: {
      booking: req.publicVenue ? publicBookingView(booking) : booking,
      ...(req.publicVenue && { venue: req.publicVenue.venue }),
    },
  });
});

module.exports = { registerVisitor };
