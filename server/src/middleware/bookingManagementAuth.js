'use strict';

const { tenantQuery } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');
const {
  isBookingManagementSecretConfigured,
  verifyBookingManagementToken,
} = require('../utils/bookingManagementToken');

const MANAGEMENT_LINK_ERROR =
  'This booking link is invalid or expired. Open the latest management link in your confirmation or reschedule email.';

async function requireBookingManagement(req, res, next) {
  if (!isBookingManagementSecretConfigured()) {
    return res.status(503).json({
      success: false,
      message: 'Secure booking management is temporarily unavailable. Please try again later.',
    });
  }

  const token = req.get('X-Booking-Management-Token');
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'For privacy, use the secure booking management link from your email.',
    });
  }

  const bookingRef = String(req.params.ref || '').trim().toUpperCase();
  if (!/^SE-\d{6}-[A-F0-9]{4}$/.test(bookingRef)) {
    return res.status(403).json({ success: false, message: MANAGEMENT_LINK_ERROR });
  }

  try {
    const scope = req.publicVenue?.locationId ?? null;
    const { rows } = await tenantQuery(scope,
      `SELECT id, booking_ref, management_version, location_id FROM bookings WHERE booking_ref = $1 AND location_id = ${locationScope(2)}`,
      [bookingRef, scope]
    );
    const booking = rows[0];

    if (!booking || !verifyBookingManagementToken(token, {
      bookingId: Number(booking.id),
      bookingRef: booking.booking_ref,
      version: Number(booking.management_version),
    })) {
      return res.status(403).json({ success: false, message: MANAGEMENT_LINK_ERROR });
    }

    req.bookingManagement = Object.freeze({
      bookingId: Number(booking.id),
      bookingRef: booking.booking_ref,
      version: Number(booking.management_version),
      locationId: booking.location_id,
    });
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { requireBookingManagement };
