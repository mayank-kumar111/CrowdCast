import { ratioPercent, validReportRange } from './analyticsReport.js';

const dayMs = 86400000;
const iso = time => new Date(time).toISOString().slice(0,10);
const keys = ['capacity','total_bookings','cancelled_bookings','booked_visitors','actual_visitors'];

export function previousPeriod({from,to}) {
  if (!validReportRange(from,to)) return null;
  const start = Date.parse(from), length = Date.parse(to)-start+dayMs;
  const previous = {from:iso(start-length),to:iso(start-dayMs)};
  return validReportRange(previous.from,previous.to) ? previous : null;
}
export function cancellationRate(row) {
  return ratioPercent(row.cancelled_bookings,row.total_bookings+row.cancelled_bookings);
}
function add(map,key,row,fields) {
  if (!map.has(key)) map.set(key,Object.fromEntries(fields.map(field=>[field,0])));
  const target=map.get(key);
  for(const field of fields) target[field]+=row[field];
}
function rates(row) {
  return {...row,attendance_rate_percent:ratioPercent(row.actual_visitors,row.booked_visitors),
    booked_utilization_percent:ratioPercent(row.booked_visitors,row.capacity),
    actual_utilization_percent:ratioPercent(row.actual_visitors,row.capacity)};
}
export function groupedTrends(daily,group='daily') {
  if (!['daily','weekly','monthly'].includes(group)) throw new Error('Unknown trend grouping');
  const buckets=new Map();
  for(const row of daily) {
    const date=new Date(row.date+'T00:00:00Z');
    const key=group==='monthly'?row.date.slice(0,7):group==='weekly'?
      iso(date.getTime()-((date.getUTCDay()+6)%7)*dayMs):row.date;
    add(buckets,key,row,keys);
  }
  return [...buckets].sort(([a],[b])=>a.localeCompare(b)).map(([period,row])=>
    ({period,...rates(row),cancellation_rate_percent:cancellationRate(row)}));
}
export function hourlyUtilization(slots) {
  const buckets=new Map(), fields=keys.filter(key=>key!=='cancelled_bookings');
  for(const row of slots) add(buckets,row.start_time.slice(0,2),row,fields);
  return [...buckets].sort(([a],[b])=>a.localeCompare(b)).map(([hour,row])=>({hour,...rates(row)}));
}
export function comparePeriods(current,previous) {
  if (!current.daily.length || !previous.daily.length) return null;
  return ['total_bookings','booked_visitors','actual_visitors','cancelled_bookings'].map(key=>{
    const value=current.summary[key], baseline=previous.summary[key];
    return {key,value,baseline,change:value-baseline,percent:baseline>0?(value-baseline)/baseline*100:null};
  });
}
export function groupedCsv(rows) {
  return ['Period,Capacity,Non-cancelled bookings,Cancelled bookings,Booked visitors,Recorded entries,Attendance rate %,Booked utilization %,Actual utilization %,Cancellation rate %',
    ...rows.map(row=>[row.period,row.capacity,row.total_bookings,row.cancelled_bookings,row.booked_visitors,row.actual_visitors,
      row.attendance_rate_percent,row.booked_utilization_percent,row.actual_utilization_percent,row.cancellation_rate_percent]
      .map(value=>value==null?'':String(value)).join(','))].join('\n');
}
