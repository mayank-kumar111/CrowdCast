import {slotEstimate,upcomingSlot,bookingSuggestions} from './forecastPlanning.js';
import {validDate} from './analyticsReport.js';

const count=n=>Number.isSafeInteger(n)&&n>=0;
const time=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(value);
const sameDate=(value,date)=>value===date||(typeof value==='string'&&value.startsWith(date+'T00:00:00')&&/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.\d+)?Z$/.test(value));
const metrics=['total_bookings','booked_visitors','current_crowd','completed_visitors','active_bookings','cancelled_bookings'];

export function normalizeStaffSummary(data,date) {
  if(!validDate(date)||data?.date!==date||!metrics.every(key=>count(data.metrics?.[key]))||!Array.isArray(data.slots))throw new Error('Dashboard data is unavailable or does not match the selected date.');
  const seen=new Set();
  const slots=data.slots.map(slot=>{
    if(!slot||!count(slot.id)||!slot.id||seen.has(slot.id)||!sameDate(slot.date,date)||
      !time(slot.start_time)||!time(slot.end_time)||slot.start_time>=slot.end_time||
      !count(slot.capacity)||!slot.capacity||!count(slot.booked_visitors)||!count(slot.live_visitors)||
      !['available','almost_full','full','closed'].includes(slot.status))throw new Error('Dashboard slot data is incomplete or inconsistent.');
    seen.add(slot.id);
    const booked=slot.booked_visitors/slot.capacity*100,live=slot.live_visitors/slot.capacity*100;
    return {...slot,date,booked_occupancy_percent:booked,live_occupancy_percent:live,
      crowd_level:Math.max(booked,live)>=100?'Full':Math.max(booked,live)>=80?'Almost Full':'Available'};
  });
  return {...data,slots};
}
export function reviewedSlotForecast(data,slot,date,now) {
  if(!slot||!sameDate(data?.date,date)||slot.status==='closed'||!upcomingSlot(slot,date,now))return null;
  const estimate=slotEstimate(data,slot,date);
  return estimate?.evaluation_status==='random_forest_beats_baseline'&&estimate.booked_visitors===slot.booked_visitors?estimate:null;
}

export function operationalPlan(summary,predictions,{date,today,now=Date.now()}) {
  const alerts=[],upcoming=summary.slots.filter(slot=>slot.status!=='closed'&&upcomingSlot(slot,date,now));
  const reviewed=new Map(), liveToday=date===today;
  const add=(slot,source,percent,visitors)=>{if(percent>=80)alerts.push({id:slot.id+'-'+source,slot,source,percent,visitors,severity:percent>=100?'high':'watch'});};
  for(const slot of summary.slots) {
    // Closed slots may still have checked-in visitors. Do not hide scan-based pressure.
    if(liveToday)add(slot,'live',slot.live_occupancy_percent,slot.live_visitors);
  }
  for(const slot of upcoming) {
    add(slot,'booking',slot.booked_occupancy_percent,slot.booked_visitors);
    const forecast=reviewedSlotForecast(predictions?.[slot.id],slot,date,now);
    if(forecast){reviewed.set(slot.id,forecast);add(slot,'forecast',forecast.predicted_occupancy_percent,forecast.predicted_visitors);}
  }
  alerts.sort((a,b)=>Number(b.severity==='high')-Number(a.severity==='high')||
    ['live','booking','forecast'].indexOf(a.source)-['live','booking','forecast'].indexOf(b.source)||b.percent-a.percent||a.slot.start_time.localeCompare(b.slot.start_time));
  const alternatives=bookingSuggestions(upcoming.filter(slot=>slot.booked_occupancy_percent<80&&
    (!liveToday||slot.live_occupancy_percent<80)&&
    !(reviewed.get(slot.id)?.predicted_occupancy_percent>=80)).map(slot=>({...slot,booked_count:slot.booked_visitors})),date,now);
  return {alerts,upcoming:upcoming.length,reviewed:reviewed.size,liveToday,alternatives};
}
