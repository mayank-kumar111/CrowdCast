'use strict';

const { withOperationalTransaction } = require('../db/transaction');
const visitorService = require('./visitorService');
const schoolGroupService = require('./schoolGroupService');
const bookingService = require('./bookingService');

// A scoped public controller supplies only a server-resolved venue ID.
// Legacy controllers omit it. Never take a scope from a request payload.
async function registerVisitor(profile, bookingDetails, locationId = null) {
  return withOperationalTransaction(locationId, async (client, scope) => {
    const { visitor } = await visitorService.upsertVisitor(profile, scope, client);
    return bookingService.createBooking({
      slot_id: bookingDetails.slot_id,
      visitor_count: bookingDetails.visitor_count,
      booking_type: 'individual',
      visitor_id: visitor.id,
      school_group_id: null,
    }, visitor.location_id, client);
  });
}

async function registerSchoolGroup(profile, bookingDetails, locationId = null) {
  return withOperationalTransaction(locationId, async (client, scope) => {
    const schoolGroup = await schoolGroupService.createSchoolGroup(profile, scope, client);
    const booking = await bookingService.createBooking({
      slot_id: bookingDetails.slot_id,
      visitor_count: bookingDetails.visitor_count,
      booking_type: 'school',
      visitor_id: null,
      school_group_id: schoolGroup.id,
    }, schoolGroup.location_id, client);
    return { schoolGroup, booking };
  });
}

module.exports = { registerVisitor, registerSchoolGroup };
