import { after,before,test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { bookingSuggestions, upcomingSlot, reviewedPeaks, slotEstimate, validAccuracyRange, accuracyEvidence } from '../src/utils/forecastPlanning.js';

const date='2026-12-30', now=Date.parse(date+'T09:00:00Z');
const slot=(id, time='10:00:00', capacity=50, booked_count=10, status='available') =>
  ({id,date,start_time:time,end_time:'15:00:00',capacity,booked_count,status});
const slots=[slot(1),slot(2,'11:00:00',100,30),slot(3,'08:00:00'),slot(4,'12:00:00',60,0,'closed')];
const prediction=(s, visitors=20) => ({slot_id:s.id,date,start_time:s.start_time,end_time:s.end_time,
  capacity:s.capacity,booked_visitors:s.booked_count,predicted_visitors:visitors,
  predicted_occupancy_percent:visitors/s.capacity*100,forecast_source:'random_forest',training_rows:50,
  evaluation_status:'random_forest_beats_baseline'});
const ready=(peaks=[prediction(slots[0]),prediction(slots[1],40)]) => ({available:true,status:'ready',
  reason:'evaluated_random_forest_beats_baseline',training_rows:50,evaluation:{baseline:{mae:3},random_forest:{mae:2}},peak_periods:peaks});
const observed={completed_snapshots:3,observed_slots:2,unobserved_slots:1,model_mae:1,model_rmse:2,baseline_mae:3,model_beats_baseline:true,status:'observed_attendance_only'};
const empty={completed_snapshots:1,observed_slots:0,unobserved_slots:1,model_mae:null,model_rmse:null,baseline_mae:null,model_beats_baseline:null,status:'insufficient_observed_attendance'};
test('public suggestions use only upcoming open booking capacity, not ML or closed/past slots',()=>{
  assert.deepEqual(bookingSuggestions(slots,date,now).map(x=>x.id),[2,1]);
  assert.equal(upcomingSlot({...slots[0],date:'2026-12-29'},date,now),false);
  assert.deepEqual(bookingSuggestions(slots,date,Date.parse(date+'T14:00:00Z')),[]);
  assert.deepEqual(slots.map(x=>x.id),[1,2,3,4]);
});
test('staff estimates reject wrong date, schedule, capacity and missing model provenance',()=>{
  const p=prediction(slots[0]);
  assert.equal(slotEstimate(p,slots[0],date),p);
  for(const patch of [{slot_id:999},{date:'2026-12-29'},{start_time:'12:00:00'},{capacity:90},{forecast_source:'unknown'},{training_rows:0},{predicted_visitors:null},{predicted_occupancy_percent:0}])
    assert.equal(slotEstimate({...p,...patch},slots[0],date),null);
});
test('rank only reviewed upcoming peaks, never treat unavailable evidence as zero',()=>{
  assert.deepEqual(reviewedPeaks(ready(),slots,date,now).map(x=>x.slot_id),[2,1]);
  for(const bad of [null,{...ready(),available:false},{...ready(),evaluation:{baseline:{mae:2},random_forest:{mae:2}}},
    ready([prediction(slots[2])]),ready([prediction(slots[3])]),ready([prediction(slot(999))]),
    ready([prediction(slots[0]),prediction(slots[0])]),ready([{...prediction(slots[0]),start_time:null}])])
    assert.deepEqual(reviewedPeaks(bad,slots,date,now),[]);
});
test('historical ranges require real ordered dates within 366 days',()=>{
  assert.equal(validAccuracyRange('2026-01-01','2026-12-30'),true);
  for(const [from,to] of [['2026-02-30',date],[date,'2026-01-01'],['2024-01-01',date],['',date]]) assert.equal(validAccuracyRange(from,to),false);
});
test('accuracy verifies observed coverage, baseline relation, and null absent metrics',()=>{
  assert.equal(accuracyEvidence(observed),observed);
  assert.equal(accuracyEvidence(empty),empty);
  for(const data of [{...observed,unobserved_slots:2},{...observed,model_beats_baseline:false},{...observed,model_mae:null},{...empty,model_mae:0}]) assert.equal(accuracyEvidence(data),null);
});
let server,PeakEvidence,AccuracyEvidence,ForecastDateControls;
before(async()=>{
  server=await createServer({configFile:false,appType:'custom',esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false,watch:null}});
  ({PeakEvidence,AccuracyEvidence,ForecastDateControls}=await server.ssrLoadModule('/src/pages/PredictionDashboard.jsx'));
});
after(async()=>{await server?.close();});
test('peak markup shows reviewed values and withholds unready estimates',()=>{
  const html=renderToStaticMarkup(h(PeakEvidence,{response:ready(),slots,date,now}));
  assert.match(html,/40\.0 predicted visitors/);
  assert.match(html,/40\.0% of capacity/);
  const bad=renderToStaticMarkup(h(PeakEvidence,{response:{available:false,reason:'insufficient_observed_rows'},slots,date,now}));
  assert.match(bad,/Not enough observed attendance history/);
  assert.doesNotMatch(bad,/0\.0 predicted visitors/);
});
test('accuracy markup distinguishes no scans from measured zero and describes sample limitations',()=>{
  const good=renderToStaticMarkup(h(AccuracyEvidence,{data:observed}));
  assert.match(good,/2 observed \/ 3 completed snapshots/);
  assert.match(good,/Lower model error in this observed sample/);
  const no=renderToStaticMarkup(h(AccuracyEvidence,{data:empty}));
  assert.match(no,/No observed attendance to evaluate/);
  assert.doesNotMatch(no,/Model MAE/);
});

test('forecast date input remains a labeled full-size date control, not a checkbox',()=>{
  const html=renderToStaticMarkup(h(ForecastDateControls,{date,busy:false,onDateChange(){},onRefresh(){}}));
  assert.match(html,/class="forecast-controls"/);
  assert.match(html,/for="forecast-date"/);
  assert.match(html,/type="date"/);
  assert.match(html,/value="2026-12-30"/);
  const css=readFileSync(new URL('../src/styles/global.css',import.meta.url),'utf8');
  assert.doesNotMatch(css,/\.slot-filter-bar\s+input\s*\{/);
  assert.match(css,/\.slot-filter-bar input\[type="checkbox"\]/);
});
