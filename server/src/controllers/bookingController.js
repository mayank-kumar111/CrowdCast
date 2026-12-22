'use strict';

const { validationResult } = require('express-validator');
const bookingService = require('../services/bookingService');
const { isBookingManagementSecretConfigured } = require('../utils/bookingManagementToken');
const { asyncHandler } = require('../utils/asyncHandler');
const { toBookingManagementView, toBookingMutationView } = require('../utils/bookingManagementView');

const getBooking = asyncHandler(async (req, res) => {
  const booking = await bookingService.getBookingByRef(req.params.ref, req.bookingManagement.locationId, req.bookingManagement.version);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'No booking found with that reference.' });
  }
  res.json({ success: true, data: toBookingManagementView(booking) });
});

const requestManagementLink = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }

  if (!isBookingManagementSecretConfigured()) {
    return res.status(503).json({
      success: false,
      message: 'Secure booking management is temporarily unavailable. Please try again later.',
    });
  }

  // Generic response prevents revealing whether a booking or recipient email exists.
  await bookingService.requestManagementLink(req.params.ref, ...(req.publicVenue ? [req.publicVenue.locationId] : []));
  res.status(202).json({
    success: true,
    message: 'If an eligible booking exists, a secure management link will be sent to the email address associated with it.',
  });
});

const cancelBooking = asyncHandler(async (req, res) => {
  const booking = await bookingService.cancelBooking(req.params.ref, req.bookingManagement.version, req.bookingManagement.locationId);
  res.json({ success: true, data: toBookingMutationView(booking), message: 'Booking cancelled successfully.' });
});

const rescheduleBooking = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }
  const booking = await bookingService.rescheduleBooking(req.params.ref, req.body.new_slot_id, req.bookingManagement.version, req.bookingManagement.locationId);
  res.json({ success: true, data: toBookingMutationView(booking), message: 'Booking rescheduled successfully.' });
});

module.exports = { getBooking, requestManagementLink, cancelBooking, rescheduleBooking };
