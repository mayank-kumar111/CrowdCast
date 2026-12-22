'use strict';

const bookingService = require('../services/bookingService');
const { asyncHandler } = require('../utils/asyncHandler');

/**
 * GET /api/tickets/:confirmationCode
 * Returns ticket data for a given confirmation code.
 * This endpoint is the integration point for the future Entry Verification module (Module 2).
 */
const getTicket = asyncHandler(async (req, res) => {
  const { confirmationCode } = req.params;
  const booking = await bookingService.getBookingByConfirmationCode(confirmationCode, ...(req.publicVenue ? [req.publicVenue.locationId] : []));

  if (!booking) {
    return res.status(404).json({
      success: false,
      message: 'No ticket found for this confirmation code. Please check the code and try again.',
    });
  }

  // Return only the information needed for the ticket display / entry scan
  res.json({
    success: true,
    data: {
      ...(req.publicVenue && { venue: req.publicVenue.venue }),
      booking_ref: booking.booking_ref,
      confirmation_code: booking.confirmation_code,
      booking_type: booking.booking_type,
      visitor_name: booking.visitor_name || booking.school_coordinator,
      school_name: booking.school_name || null,
      slot_date: booking.slot_date,
      slot_start_time: booking.slot_start_time,
      slot_end_time: booking.slot_end_time,
      visitor_count: booking.visitor_count,
      status: booking.status,
    },
  });
});

module.exports = { getTicket };
