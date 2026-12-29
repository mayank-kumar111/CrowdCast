import {ratioPercent} from './analyticsReport.js';

export const weekdayLabels=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export const heatMetrics={
  actual_visitors:'Recorded entries',
  booked_visitors:'Booked visitors',
  actual_utilization_percent:'Entry utilization',
  booked_utilization_percent:'Booked utilization',
};
export function weekdayHourMatrix(slots,metric='actual_visitors') {
  if(!Object.hasOwn(heatMetrics,metric)) throw new Error('Unknown heatmap metric');
  const cells=new Map(), hours=new Set();
  for(const slot of slots) {
    const weekday=(new Date(slot.date+'T00:00:00Z').getUTCDay()+6)%7;
    const hour=slot.start_time.slice(0,2), key=weekday+'-'+hour;
    hours.add(hour);
    const cell=cells.get(key)||{weekday,hour,slots:0,capacity:0,booked_visitors:0,actual_visitors:0};
    cell.slots++;
    for(const field of ['capacity','booked_visitors','actual_visitors']) cell[field]+=slot[field];
    cells.set(key,cell);
  }
  let max=1;
  for(const cell of cells.values()) {
    cell.actual_utilization_percent=ratioPercent(cell.actual_visitors,cell.capacity);
    cell.booked_utilization_percent=ratioPercent(cell.booked_visitors,cell.capacity);
    cell.value=cell[metric];
    if(cell.value!=null)max=Math.max(max,cell.value);
  }
  return {hours:[...hours].sort(),cells,max};
}
export function utilizationMaximum(rows) {
  return rows.reduce((max,row)=>Math.max(max,row.booked_utilization_percent??0,row.actual_utilization_percent??0),100);
}
export function localRange(days,today=new Date()) {
  if(![7,30,90].includes(days)) throw new Error('Unknown range preset');
  const start=new Date(today);start.setDate(start.getDate()-days+1);
  const local=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  return {from:local(start),to:local(today)};
}
