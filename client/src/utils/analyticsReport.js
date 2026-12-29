const count = n => Number.isSafeInteger(n) && n >= 0;
const fields = ['capacity','total_bookings','booked_visitors','actual_visitors'];
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function validDate(value) {
  return typeof value === 'string' && datePattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}

export function validReportRange(from,to) {
  return validDate(from) && validDate(to) && from <= to &&
    Date.parse(to)-Date.parse(from) <= 365*86400000;
}

export function ratioPercent(numerator,denominator) {
  return denominator > 0 ? numerator / denominator * 100 : null;
}

function normalizeDate(value) {
  if (typeof value !== 'string') return null;
  const day = value.slice(0,10);
  return (value === day || /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.\d+)?Z$/.test(value)) && validDate(day) ? day : null;
}
const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(value);
function counts(row,keys) {
  return row && keys.every(key => count(row[key]));
}
function withRates(row) {
  return {...row,
    attendance_rate_percent:ratioPercent(row.actual_visitors,row.booked_visitors),
    booked_utilization_percent:ratioPercent(row.booked_visitors,row.capacity),
    actual_utilization_percent:ratioPercent(row.actual_visitors,row.capacity)};
}

export function normalizeAnalytics(data,from,to) {
  const invalid = () => { throw new Error('Analytics response is incomplete or does not match the requested date range.'); };
  if (!validReportRange(from,to) || data?.range?.from !== from || data.range.to !== to ||
      !counts(data.summary,[...fields,'cancelled_bookings']) ||
      !Array.isArray(data.daily) || !Array.isArray(data.slots) || !Array.isArray(data.peak_hours)) invalid();
  const days = new Set(), ids = new Set(), hours = new Set();
  const inRange = date => date && date >= from && date <= to;
  const daily = data.daily.map(row => {
    const date=normalizeDate(row?.date);
    if(!counts(row,[...fields,'cancelled_bookings']) || !inRange(date) || days.has(date)) invalid();
    days.add(date);
    return withRates({...row,date});
  }).sort((a,b)=>a.date.localeCompare(b.date));
  if (![...fields,'cancelled_bookings'].every(field => daily.reduce((sum,row)=>sum+row[field],0) === data.summary[field])) invalid();
  const slots = data.slots.map(row => {
    const date=normalizeDate(row?.date);
    if(!counts(row,fields) || !count(row.slot_id) || row.slot_id===0 || ids.has(row.slot_id) ||
        !inRange(date) || !time(row.start_time) || !time(row.end_time)) invalid();
    ids.add(row.slot_id);
    return withRates({...row,date});
  });
  const peakHours = data.peak_hours.map(row => {
    if(!counts(row,['start_hour','booked_visitors','actual_visitors','total_bookings']) ||
       row.start_hour>23 || hours.has(row.start_hour)) invalid();
    hours.add(row.start_hour); return row;
  });
  const summary=withRates(data.summary);
  summary.average_visitors_per_booking=summary.total_bookings ? summary.booked_visitors/summary.total_bookings : null;
  const ranked=(a,b)=>b.actual_visitors-a.actual_visitors || b.booked_visitors-a.booked_visitors;
  return {range:{from,to},summary,daily,slots,
    peak_day:daily.filter(row=>row.actual_visitors>0).sort(ranked)[0]??null,
    peak_hours:peakHours.filter(row=>row.actual_visitors>0).sort(ranked),
    top_slots:slots.filter(row=>row.actual_visitors>0).sort(ranked).slice(0,8)};
}

export function chartMaximum(rows) {
  return rows.reduce((max,row)=>Math.max(max,row.booked_visitors,row.actual_visitors),1);
}
export function percentLabel(value) {
  return value == null ? '—' : value.toFixed(1)+'%';
}
