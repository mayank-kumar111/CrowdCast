'use strict';

const { tenantQuery } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');
const { requestPrediction, requestPeakPeriods } = require('./mlPredictionService');

/**
 * Build ML features for one future slot from current bookings.
 * Only non-cancelled bookings are included because cancelled reservations
 * should not contribute to future visitor-flow demand.
 */
async function getSlotPrediction(slotId, locationId = null, { includeLocation = false, db } = {}) {
  const { rows } = await tenantQuery(locationId,
    `SELECT
       s.id,
       s.location_id::text AS location_id,
       to_char(s.date, 'YYYY-MM-DD') AS date,
       s.start_time,
       s.end_time,
       s.capacity,
       COUNT(b.id) FILTER (WHERE b.status != 'cancelled')::INTEGER AS booking_count,
       COALESCE(
         SUM(b.visitor_count) FILTER (WHERE b.status != 'cancelled'),
         0
       )::INTEGER AS booked_visitors,
       (EXTRACT(ISODOW FROM s.date)::INTEGER - 1) AS day_of_week,
       EXTRACT(HOUR FROM s.start_time)::INTEGER AS slot_hour
     FROM slots s
     LEFT JOIN bookings b ON b.slot_id = s.id AND b.location_id = s.location_id
     JOIN locations l ON l.id = s.location_id AND l.slug = 'science-express' AND l.status = 'legacy'
     WHERE s.id = $1 AND s.location_id = ${locationScope(2)}
     GROUP BY s.id`,
    [slotId, locationId], db
  );

  if (!rows.length) {
    const error = new Error('Slot not found.');
    error.statusCode = 404;
    throw error;
  }

  const slot = rows[0];
  const features = {
    capacity: Number(slot.capacity),
    booking_count: Number(slot.booking_count),
    booked_visitors: Number(slot.booked_visitors),
    day_of_week: Number(slot.day_of_week),
    slot_hour: Number(slot.slot_hour),
  };

  const prediction = await requestPrediction({ ...features, location_id: slot.location_id });

  return {
    ...(includeLocation && { location_id: slot.location_id }),
    slot_id: Number(slot.id),
    date: slot.date,
    start_time: slot.start_time,
    end_time: slot.end_time,
    ...features,
    predicted_visitors: Number(prediction.predicted_visitors),
    predicted_occupancy_percent: Number(prediction.predicted_occupancy_percent),
    crowd_level: prediction.crowd_level,
    forecast_source: prediction.forecast_source,
    training_rows: prediction.training_rows,
    evaluation_status: prediction.evaluation_status,
    booked_occupancy_percent: Number(
      ((features.booked_visitors / features.capacity) * 100).toFixed(2)
    ),
  };
}

async function getPeakPeriods({ date, limit = 5, locationId = null } = {}) {
  // The existing model and Python peak-period service are single-venue.
  // Never return their forecasts to an independent location.
  const { rows } = await tenantQuery(locationId,
    `SELECT id FROM locations WHERE id = ${locationScope(1)}
       AND slug = 'science-express' AND status = 'legacy'`,
    [locationId]
  );
  if (rows.length !== 1) {
    const error = new Error('Forecasting is unavailable for this location.');
    error.statusCode = 503;
    throw error;
  }
  return requestPeakPeriods({ date, limit, locationId: rows[0].id });
}

module.exports = { getSlotPrediction, getPeakPeriods };

