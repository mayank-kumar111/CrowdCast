'use strict';

const { withOperationalTransaction } = require('../db/transaction');
const { operationalScope: locationScope } = require('../db/locationScope');

function percent(numerator, denominator) {
  if (!denominator) return 0;
  return Number(((Number(numerator) / Number(denominator)) * 100).toFixed(2));
}

/**
 * Build historical visitor analytics from the existing slots, bookings,
 * and visit_events tables. No additional analytics table is required.
 */
async function getAnalyticsSummary(fromDate, toDate, locationId = null) {
  return withOperationalTransaction(locationId, async (client, scope) => {
    locationId = scope;
    const [dailyResult, slotsResult, hoursResult] = [
      await client.query(
        `WITH booking_daily AS (
           SELECT
             s.date,
             COUNT(b.id) FILTER (WHERE b.status <> 'cancelled')::INTEGER AS total_bookings,
             COUNT(b.id) FILTER (WHERE b.status = 'cancelled')::INTEGER AS cancelled_bookings,
             COALESCE(SUM(b.visitor_count) FILTER (WHERE b.status <> 'cancelled'), 0)::INTEGER AS booked_visitors
           FROM slots s
           LEFT JOIN bookings b ON b.slot_id = s.id AND b.location_id = s.location_id
           WHERE s.date BETWEEN $1 AND $2 AND s.location_id = ${locationScope(3)}
           GROUP BY s.date
         ),
         entry_daily AS (
           SELECT
             s.date,
             COALESCE(SUM(e.visitor_count) FILTER (WHERE e.event_type = 'entry'), 0)::INTEGER AS actual_visitors
           FROM slots s
           LEFT JOIN bookings b ON b.slot_id = s.id AND b.location_id = s.location_id
           LEFT JOIN visit_events e ON e.booking_id = b.id AND e.location_id = b.location_id
           WHERE s.date BETWEEN $1 AND $2 AND s.location_id = ${locationScope(3)}
           GROUP BY s.date
         ),
         capacity_daily AS (
           SELECT
             date,
             COALESCE(SUM(capacity), 0)::INTEGER AS capacity
           FROM slots
           WHERE date BETWEEN $1 AND $2 AND location_id = ${locationScope(3)}
           GROUP BY date
         )
         SELECT
           to_char(c.date, 'YYYY-MM-DD') AS date,
           c.capacity,
           COALESCE(b.total_bookings, 0)::INTEGER AS total_bookings,
           COALESCE(b.cancelled_bookings, 0)::INTEGER AS cancelled_bookings,
           COALESCE(b.booked_visitors, 0)::INTEGER AS booked_visitors,
           COALESCE(e.actual_visitors, 0)::INTEGER AS actual_visitors
         FROM capacity_daily c
         LEFT JOIN booking_daily b ON b.date = c.date
         LEFT JOIN entry_daily e ON e.date = c.date
         ORDER BY c.date`,
        [fromDate, toDate, locationId]
      ),
      await client.query(
        `WITH booking_metrics AS (
           SELECT
             s.id AS slot_id,
             COUNT(b.id) FILTER (WHERE b.status <> 'cancelled')::INTEGER AS total_bookings,
             COALESCE(SUM(b.visitor_count) FILTER (WHERE b.status <> 'cancelled'), 0)::INTEGER AS booked_visitors
           FROM slots s
           LEFT JOIN bookings b ON b.slot_id = s.id AND b.location_id = s.location_id
           WHERE s.date BETWEEN $1 AND $2 AND s.location_id = ${locationScope(3)}
           GROUP BY s.id
         ),
         entry_metrics AS (
           SELECT
             b.slot_id,
             COALESCE(SUM(e.visitor_count) FILTER (WHERE e.event_type = 'entry'), 0)::INTEGER AS actual_visitors
           FROM bookings b
           LEFT JOIN visit_events e ON e.booking_id = b.id AND e.location_id = b.location_id
           JOIN slots s ON s.id = b.slot_id AND s.location_id = b.location_id
           WHERE s.date BETWEEN $1 AND $2 AND s.location_id = ${locationScope(3)}
           GROUP BY b.slot_id
         )
         SELECT
           s.id AS slot_id,
           to_char(s.date, 'YYYY-MM-DD') AS date,
           s.start_time,
           s.end_time,
           s.capacity,
           COALESCE(b.total_bookings, 0)::INTEGER AS total_bookings,
           COALESCE(b.booked_visitors, 0)::INTEGER AS booked_visitors,
           COALESCE(e.actual_visitors, 0)::INTEGER AS actual_visitors
         FROM slots s
         LEFT JOIN booking_metrics b ON b.slot_id = s.id
         LEFT JOIN entry_metrics e ON e.slot_id = s.id
         WHERE s.date BETWEEN $1 AND $2 AND s.location_id = ${locationScope(3)}
         ORDER BY s.date, s.start_time`,
        [fromDate, toDate, locationId]
      ),
      await client.query(
        `WITH slot_hours AS (
           SELECT
             id AS slot_id, location_id,
             EXTRACT(HOUR FROM start_time)::INTEGER AS start_hour
           FROM slots
           WHERE date BETWEEN $1 AND $2 AND location_id = ${locationScope(3)}
         ),
         booking_hours AS (
           SELECT
             b.slot_id,
             COUNT(b.id) FILTER (WHERE b.status <> 'cancelled')::INTEGER AS total_bookings,
             COALESCE(SUM(b.visitor_count) FILTER (WHERE b.status <> 'cancelled'), 0)::INTEGER AS booked_visitors
           FROM bookings b
           JOIN slot_hours h ON h.slot_id = b.slot_id AND h.location_id = b.location_id
           GROUP BY b.slot_id
         ),
         entry_hours AS (
           SELECT
             b.slot_id,
             COALESCE(SUM(e.visitor_count) FILTER (WHERE e.event_type = 'entry'), 0)::INTEGER AS actual_visitors
           FROM bookings b
           JOIN slot_hours h ON h.slot_id = b.slot_id AND h.location_id = b.location_id
           LEFT JOIN visit_events e ON e.booking_id = b.id AND e.location_id = b.location_id
           GROUP BY b.slot_id
         )
         SELECT
           h.start_hour,
           COALESCE(SUM(b.booked_visitors), 0)::INTEGER AS booked_visitors,
           COALESCE(SUM(e.actual_visitors), 0)::INTEGER AS actual_visitors,
           COALESCE(SUM(b.total_bookings), 0)::INTEGER AS total_bookings
         FROM slot_hours h
         LEFT JOIN booking_hours b ON b.slot_id = h.slot_id
         LEFT JOIN entry_hours e ON e.slot_id = h.slot_id
         GROUP BY h.start_hour
         ORDER BY actual_visitors DESC, booked_visitors DESC, h.start_hour ASC
         LIMIT 10`,
        [fromDate, toDate, locationId]
      ),
    ];

    const daily = dailyResult.rows.map((row) => ({
      date: row.date,
      capacity: Number(row.capacity),
      total_bookings: Number(row.total_bookings),
      cancelled_bookings: Number(row.cancelled_bookings),
      booked_visitors: Number(row.booked_visitors),
      actual_visitors: Number(row.actual_visitors),
      booked_utilization_percent: percent(row.booked_visitors, row.capacity),
      actual_utilization_percent: percent(row.actual_visitors, row.capacity),
      attendance_rate_percent: percent(row.actual_visitors, row.booked_visitors),
    }));

    const slots = slotsResult.rows.map((row) => ({
      slot_id: Number(row.slot_id),
      date: row.date,
      start_time: row.start_time,
      end_time: row.end_time,
      capacity: Number(row.capacity),
      total_bookings: Number(row.total_bookings),
      booked_visitors: Number(row.booked_visitors),
      actual_visitors: Number(row.actual_visitors),
      booked_utilization_percent: percent(row.booked_visitors, row.capacity),
      actual_utilization_percent: percent(row.actual_visitors, row.capacity),
      attendance_rate_percent: percent(row.actual_visitors, row.booked_visitors),
    }));

    const peakDay = [...daily]
      .sort((a, b) => b.actual_visitors - a.actual_visitors || b.booked_visitors - a.booked_visitors)[0] || null;

    const summary = daily.reduce(
      (acc, row) => {
        acc.capacity += row.capacity;
        acc.total_bookings += row.total_bookings;
        acc.cancelled_bookings += row.cancelled_bookings;
        acc.booked_visitors += row.booked_visitors;
        acc.actual_visitors += row.actual_visitors;
        return acc;
      },
      {
        capacity: 0,
        total_bookings: 0,
        cancelled_bookings: 0,
        booked_visitors: 0,
        actual_visitors: 0,
      }
    );

    return {
      range: {
        from: fromDate,
        to: toDate,
      },
      summary: {
        capacity: summary.capacity,
        total_bookings: summary.total_bookings,
        cancelled_bookings: summary.cancelled_bookings,
        booked_visitors: summary.booked_visitors,
        actual_visitors: summary.actual_visitors,
        booked_utilization_percent: percent(summary.booked_visitors, summary.capacity),
        actual_utilization_percent: percent(summary.actual_visitors, summary.capacity),
        attendance_rate_percent: percent(summary.actual_visitors, summary.booked_visitors),
        average_visitors_per_booking: summary.total_bookings
          ? Number((summary.booked_visitors / summary.total_bookings).toFixed(2))
          : 0,
      },
      peak_day: peakDay
        ? {
            date: peakDay.date,
            actual_visitors: peakDay.actual_visitors,
            booked_visitors: peakDay.booked_visitors,
          }
        : null,
      peak_hours: hoursResult.rows.map((row) => ({
        start_hour: Number(row.start_hour),
        label: `${String(row.start_hour).padStart(2, '0')}:00`,
        actual_visitors: Number(row.actual_visitors),
        booked_visitors: Number(row.booked_visitors),
        total_bookings: Number(row.total_bookings),
      })),
      daily,
      slots,
    };
  });
}

module.exports = { getAnalyticsSummary };
