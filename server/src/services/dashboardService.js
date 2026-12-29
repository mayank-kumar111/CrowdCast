'use strict';

const { withOperationalTransaction } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');
const { getLiveCrowd } = require('./visitEventService');

function getCrowdLevel(occupancyPercent) {
  if (occupancyPercent >= 100) return 'Full';
  if (occupancyPercent >= 80) return 'Almost Full';
  return 'Available';
}

async function getDashboardSummary(date, locationId = null) {
  return withOperationalTransaction(locationId, async (client, scope) => {
    locationId = scope;
    const [metricsResult, slotsResult, liveCrowd] = [
      await client.query(
        `SELECT
           COUNT(*)::INTEGER AS total_bookings,
           COUNT(*) FILTER (WHERE b.status NOT IN ('cancelled'))::INTEGER AS active_bookings,
           COUNT(*) FILTER (WHERE b.status = 'completed')::INTEGER AS completed_bookings,
           COUNT(*) FILTER (WHERE b.status = 'cancelled')::INTEGER AS cancelled_bookings,
           COALESCE(SUM(b.visitor_count) FILTER (WHERE b.status NOT IN ('cancelled')), 0)::INTEGER AS booked_visitors,
           COALESCE(SUM(b.visitor_count) FILTER (WHERE b.status = 'completed'), 0)::INTEGER AS completed_visitors
         FROM bookings b
         JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
         WHERE s.date = $1 AND s.location_id = ${locationScope(2)}`,
        [date, locationId]
      ),
      await client.query(
        `SELECT
           id,
           to_char(date, 'YYYY-MM-DD') AS date,
           start_time,
           end_time,
           capacity,
           booked_count,
           status
         FROM slots
         WHERE date = $1 AND location_id = ${locationScope(2)}
         ORDER BY start_time ASC`,
        [date, locationId]
      ),
      await getLiveCrowd({ date, locationId }, client),
    ];

    const metrics = metricsResult.rows[0];

    const liveBySlot = new Map(
      liveCrowd.slots.map((slot) => [Number(slot.id), slot])
    );

    const slots = slotsResult.rows.map((slot) => {
      const bookedVisitors = Number(slot.booked_count);
      const capacity = Number(slot.capacity);
      const bookedOccupancy = capacity
        ? Number(((bookedVisitors / capacity) * 100).toFixed(2))
        : 0;
      const live = liveBySlot.get(Number(slot.id));
      const liveCount = live ? Number(live.live_count) : 0;
      const liveOccupancy = capacity
        ? Number(((liveCount / capacity) * 100).toFixed(2))
        : 0;

      return {
        id: Number(slot.id),
        date: slot.date,
        start_time: slot.start_time,
        end_time: slot.end_time,
        capacity,
        booked_visitors: bookedVisitors,
        booked_occupancy_percent: bookedOccupancy,
        live_visitors: liveCount,
        live_occupancy_percent: liveOccupancy,
        crowd_level: getCrowdLevel(Math.max(bookedOccupancy, liveOccupancy)),
        status: slot.status,
      };
    });

    const alerts = slots
      .filter((slot) => slot.crowd_level !== 'Available')
      .map((slot) => ({
        slot_id: slot.id,
        start_time: slot.start_time,
        end_time: slot.end_time,
        crowd_level: slot.crowd_level,
        occupancy_percent: Math.max(
          slot.booked_occupancy_percent,
          slot.live_occupancy_percent
        ),
        message:
          slot.crowd_level === 'Full'
            ? `Slot ${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)} is full.`
            : `Slot ${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)} is almost full.`,
      }));

    return {
      date,
      metrics: {
        total_bookings: Number(metrics.total_bookings),
        active_bookings: Number(metrics.active_bookings),
        completed_bookings: Number(metrics.completed_bookings),
        cancelled_bookings: Number(metrics.cancelled_bookings),
        booked_visitors: Number(metrics.booked_visitors),
        completed_visitors: Number(metrics.completed_visitors),
        current_crowd: Number(liveCrowd.current_crowd),
        active_visitors: Number(liveCrowd.active_visitors),
        active_scan_bookings: Number(liveCrowd.active_bookings),
        exited_bookings: Number(liveCrowd.exited_bookings),
      },
      slots,
      alerts,
    };
  });
}

module.exports = { getDashboardSummary };

