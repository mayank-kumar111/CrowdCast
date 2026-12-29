import {slotEstimate,upcomingSlot} from './forecastPlanning.js';

// Only current, matching predictions for returned upcoming slots can contribute evidence.
export function matchingForecast(data,slot,date) {
  const estimate=slotEstimate(data,slot,date);
  return estimate&&estimate.booked_visitors===slot.booked_count?estimate:null;
}
export function modelReliability(slots,predictions,date,now=Date.now()) {
  const upcoming=slots.filter(slot=>slot.status!=='closed'&&upcomingSlot(slot,date,now));
  let reviewed=0,unreviewed=0,unavailable=0;
  const training=[];
  for(const slot of upcoming) {
    const value=matchingForecast(predictions?.[slot.id]?.data,slot,date);
    if(!value){unavailable++;continue;}
    if(value.evaluation_status==='random_forest_beats_baseline'){
      reviewed++;training.push(value.training_rows);
    }else{unreviewed++;}
  }
  return {upcoming:upcoming.length,reviewed,unreviewed,unavailable,
    coverage:upcoming.length?reviewed/upcoming.length*100:null,
    trainingMin:training.length?Math.min(...training):null,
    trainingMax:training.length?Math.max(...training):null};
}
