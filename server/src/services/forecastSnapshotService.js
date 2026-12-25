'use strict';

const { tenantQuery } = require('../db/transaction');
const { operationalScope } = require('../db/locationScope');
const { getSlotPrediction } = require('./slotPredictionService');

const error = (message, statusCode) => Object.assign(new Error(message), { statusCode });

// Read the already captured first forecast without a new ML call.
async function getSnapshot(slotId, locationId, db) {
  const { rows } = await tenantQuery(locationId,
    `SELECT f.* FROM forecast_snapshots f JOIN locations l ON l.id = f.location_id
      WHERE f.slot_id = $1 AND f.location_id = ${operationalScope(2)}
        AND l.slug = 'science-express' AND l.status = 'legacy'`, [slotId, locationId], db);
  return rows[0] || null;
}

async function captureSnapshot(slotId, locationId = null, { db } = {}) {
  const existing = await getSnapshot(slotId, locationId, db);
  if (existing) return existing;

  const forecast = await getSlotPrediction(slotId, locationId, { includeLocation: true, ...(db ? { db } : {}) });
  if ((locationId != null && forecast.location_id !== locationId) || !Number.isFinite(forecast.predicted_visitors) || forecast.predicted_visitors < 0 ||
      forecast.predicted_visitors > forecast.capacity || !Number.isInteger(forecast.training_rows) ||
      forecast.training_rows < 1 || !forecast.evaluation_status || forecast.forecast_source !== 'random_forest') {
    throw error('Forecast provenance or values are unavailable.', 503);
  }

  // Re-check schedule and scope after the network call; no transaction spans ML.
  // The repository's existing legacy slot timestamp convention is UTC.
  const { rows } = await tenantQuery(forecast.location_id,
    `INSERT INTO forecast_snapshots(location_id,slot_id,slot_date,start_time,end_time,capacity,
        booking_count,booked_visitors,predicted_visitors,training_rows,evaluation_status)
      SELECT s.location_id,s.id,s.date,s.start_time,s.end_time,s.capacity,$7,$8,$9,$10,$11
      FROM slots s JOIN locations l ON l.id = s.location_id
      WHERE s.id = $1 AND s.location_id = ${operationalScope(2)}
        AND l.slug = 'science-express' AND l.status = 'legacy' AND s.status <> 'closed'
        AND s.date = $3::date AND s.start_time = $4::time AND s.end_time = $5::time AND s.capacity = $6
        AND clock_timestamp() < ((s.date+s.start_time) AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM bookings b JOIN visit_events e
          ON e.booking_id = b.id AND e.location_id = b.location_id
          WHERE b.slot_id = s.id AND b.location_id = s.location_id AND e.event_type = 'entry')
      ON CONFLICT (location_id,slot_id) DO NOTHING RETURNING *`,
    [slotId, forecast.location_id, forecast.date, forecast.start_time, forecast.end_time,
      forecast.capacity, forecast.booking_count, forecast.booked_visitors,
      forecast.predicted_visitors, forecast.training_rows, forecast.evaluation_status], db);
  if (rows.length) return rows[0];
  const concurrent = await getSnapshot(slotId, forecast.location_id, db);
  if (concurrent) return concurrent;
  throw error('The slot has started, closed, changed, or already admitted visitors; no snapshot was captured.', 409);
}

async function evaluateSnapshots({ from, to, locationId = null, db }) {
  // Only the first observed entry per booking contributes; missing scans do
  // not mean zero attendance. Changed schedules are not comparable.
  const { rows } = await tenantQuery(locationId,
    `WITH eligible AS (
       SELECT f.* FROM forecast_snapshots f JOIN slots s
         ON s.id = f.slot_id AND s.location_id = f.location_id
       JOIN locations l ON l.id = f.location_id
       WHERE f.location_id = ${operationalScope(1)} AND f.slot_date BETWEEN $2::date AND $3::date
         AND l.slug = 'science-express' AND l.status = 'legacy'
         AND s.date = f.slot_date AND s.start_time = f.start_time AND s.end_time = f.end_time
         AND s.capacity = f.capacity AND clock_timestamp() >= ((f.slot_date+f.end_time) AT TIME ZONE 'UTC')
     ), first_entries AS (
       SELECT DISTINCT ON (b.id) b.id,b.slot_id,b.location_id,e.visitor_count,e.scanned_at,f.captured_at
       FROM eligible f JOIN bookings b ON b.slot_id = f.slot_id AND b.location_id = f.location_id
       JOIN visit_events e ON e.booking_id = b.id AND e.location_id = b.location_id
       WHERE e.event_type = 'entry'
       ORDER BY b.id,e.scanned_at,e.id
     ), actuals AS (
       SELECT location_id,slot_id,SUM(visitor_count) AS actual_visitors
       FROM first_entries WHERE scanned_at >= captured_at GROUP BY location_id,slot_id
     )
     SELECT COUNT(*)::int AS completed_snapshots, COUNT(a.actual_visitors)::int AS observed_slots,
       AVG(ABS(f.predicted_visitors-a.actual_visitors))::float8 AS model_mae,
       SQRT(AVG(POWER(f.predicted_visitors-a.actual_visitors,2)))::float8 AS model_rmse,
       AVG(ABS(f.booked_visitors-a.actual_visitors))::float8 AS baseline_mae
     FROM eligible f LEFT JOIN actuals a ON a.location_id=f.location_id AND a.slot_id=f.slot_id`,
    [locationId,from,to], db);
  const row = rows[0];
  return { ...row, unobserved_slots: row.completed_snapshots - row.observed_slots,
    model_beats_baseline: row.observed_slots ? row.model_mae < row.baseline_mae : null,
    status: row.observed_slots ? 'observed_attendance_only' : 'insufficient_observed_attendance' };
}

module.exports = { captureSnapshot, evaluateSnapshots };
