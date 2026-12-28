// Public booking capacity is separate from staff-only forecast evidence.
import { isBookableSlot } from './venueDiscovery.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const nonnegative = value => finite(value) && value >= 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const sameDate = (value, date) => typeof value === 'string' &&
  (value === date || value.startsWith(date + 'T'));
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

export function upcomingSlot(slot, date, now = Date.now()) {
  // Legacy scheduling and snapshot timestamps use UTC.
  if (!sameDate(slot?.date, date) || !timePattern.test(slot?.start_time || '')) return false;
  const time = slot.start_time.length === 5 ? slot.start_time + ':00' : slot.start_time;
  return Date.parse(date + 'T' + time + 'Z') > now;
}

export function bookingSuggestions(slots, date, now = Date.now()) {
  return slots.filter(slot => isBookableSlot(slot) && upcomingSlot(slot, date, now))
    .sort((a,b) => (b.capacity-b.booked_count)-(a.capacity-a.booked_count) ||
      a.start_time.localeCompare(b.start_time) || a.id-b.id).slice(0,3);
}

function validEstimate(value, capacity) {
  return count(capacity) && capacity > 0 && nonnegative(value?.predicted_visitors) &&
    value.predicted_visitors <= capacity && nonnegative(value.predicted_occupancy_percent) &&
    value.predicted_occupancy_percent <= 100 &&
    Math.abs(value.predicted_occupancy_percent - value.predicted_visitors / capacity * 100) <= 0.1 &&
    count(value.booked_visitors) && value.booked_visitors <= capacity;
}

export function slotEstimate(data, slot, date) {
  if (data?.slot_id !== slot.id || !sameDate(data.date,date) ||
      data.start_time !== slot.start_time || data.end_time !== slot.end_time ||
      data.capacity !== slot.capacity || !validEstimate(data,slot.capacity) ||
      data.forecast_source !== 'random_forest' || !count(data.training_rows) ||
      data.training_rows === 0) return null;
  return data;
}

export function reviewedPeaks(data, slots, date, now = Date.now()) {
  if (data?.available !== true || data.status !== 'ready' ||
      data.reason !== 'evaluated_random_forest_beats_baseline' ||
      !nonnegative(data.evaluation?.random_forest?.mae) ||
      !nonnegative(data.evaluation?.baseline?.mae) ||
      data.evaluation.random_forest.mae >= data.evaluation.baseline.mae ||
      !count(data.training_rows) || data.training_rows === 0 ||
      !Array.isArray(data.peak_periods) || !data.peak_periods.length) return [];
  const byId = new Map(slots.map(slot => [slot.id,slot]));
  const seen = new Set();
  for (const peak of data.peak_periods) {
    const slot = byId.get(peak?.slot_id);
    if (!slot || seen.has(peak.slot_id) || slot.status === 'closed' ||
        !upcomingSlot(slot,date,now) || peak.date !== date ||
        typeof peak.start_time !== 'string' || peak.start_time.slice(0,5) !== slot.start_time.slice(0,5) ||
        peak.capacity !== slot.capacity || !validEstimate(peak,slot.capacity)) return [];
    seen.add(peak.slot_id);
  }
  return [...data.peak_periods].sort((a,b) => b.predicted_visitors-a.predicted_visitors ||
    a.start_time.localeCompare(b.start_time) || a.slot_id-b.slot_id);
}

export function validAccuracyRange(from,to) {
  const valid = date => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
  return valid(from) && valid(to) && from <= to && Date.parse(to)-Date.parse(from) <= 366*86400000;
}
export function accuracyEvidence(data) {
  if (!count(data?.completed_snapshots) || !count(data.observed_slots) ||
      !count(data.unobserved_slots) || data.observed_slots+data.unobserved_slots !== data.completed_snapshots) return null;
  if (data.observed_slots === 0) {
    return data.status === 'insufficient_observed_attendance' &&
      [data.model_mae,data.model_rmse,data.baseline_mae,data.model_beats_baseline].every(value => value === null) ? data : null;
  }
  return data.status === 'observed_attendance_only' &&
    [data.model_mae,data.model_rmse,data.baseline_mae].every(nonnegative) &&
    data.model_beats_baseline === (data.model_mae < data.baseline_mae) ? data : null;
}
