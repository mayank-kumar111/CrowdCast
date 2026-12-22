'use strict';

function publicBookingView(booking) {
  const { booking_ref, confirmation_code, booking_type, status, slot_id, visitor_count } = booking;
  return { booking_ref, confirmation_code, booking_type, status, slot_id, visitor_count };
}

module.exports = { publicBookingView };
