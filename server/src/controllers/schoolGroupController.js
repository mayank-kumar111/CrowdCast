'use strict';

const { validationResult } = require('express-validator');
const { publicBookingView } = require('../utils/publicBookingView');
const registrationService = require('../services/registrationService');
const { asyncHandler } = require('../utils/asyncHandler');

/**
 * POST /api/school-groups
 * Registers a school group and immediately creates a confirmed booking.
 */
const registerSchoolGroup = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ success: false, errors: errors.array() });
  }

  const {
    coordinator_name, school_name, school_email, school_phone,
    city, student_count, staff_count, notes,
    slot_id,
  } = req.body;

  const totalCount = parseInt(student_count, 10) + parseInt(staff_count, 10);

  // Group record and booking commit together. Do not accept a client scope.
  const { schoolGroup, booking } = await registrationService.registerSchoolGroup({
    coordinator_name, school_name, school_email, school_phone,
    city,
    student_count: parseInt(student_count, 10),
    staff_count: parseInt(staff_count, 10),
    notes,
  }, {
    slot_id, visitor_count: totalCount,
  }, ...(req.publicVenue ? [req.publicVenue.locationId] : []));

  res.status(201).json({
    success: true,
    data: {
      ...(!req.publicVenue && { school_group: schoolGroup }),
      booking: req.publicVenue ? publicBookingView(booking) : booking,
      ...(req.publicVenue && { venue: req.publicVenue.venue }),
      total_visitors: totalCount,
    },
  });
});

module.exports = { registerSchoolGroup };
