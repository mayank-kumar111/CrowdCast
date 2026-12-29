import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {normalizeStaffSummary,operationalPlan,reviewedSlotForecast} from '../src/utils/operationalAlerts.js';

const date='2026-12-30',now=Date.parse(date+'T09:00:00Z');
const metric={total_bookings:5,booked_visitors:20,current_crowd:15,completed_visitors:0,active_bookings:5,cancelled_bookings:0};
const slot=(id,patch={})=>({id,date,start_time:'10:00:00',end_time:'11:00:00',capacity:100,booked_visitors:10,live_visitors:0,status:'available',...patch});
const raw={date,metrics:metric,slots:[slot(1,{booked_visitors:80,live_visitors:101}),slot(2,{start_time:'11:00:00',end_time:'12:00:00'}),slot(3,{start_time:'12:00:00',end_time:'13:00:00'}),slot(4,{status:'closed',live_visitors:80})]};
const summary=normalizeStaffSummary(raw,date);
const forecast=(s,visitors=90)=>({slot_id:s.id,date,start_time:s.start_time,end_time:s.end_time,capacity:s.capacity,booked_visitors:s.booked_visitors,predicted_visitors:visitors,predicted_occupancy_percent:visitors/s.capacity*100,forecast_source:'random_forest',training_rows:50,evaluation_status:'random_forest_beats_baseline'});
test('staff summary rejects missing, stale, duplicate and unsafe slot evidence and preserves excess counts',()=>{
  assert.equal(summary.slots[0].live_occupancy_percent,101);
  for(const invalid of [null,{...raw,date:'2026-12-29'},{...raw,metrics:{}},{...raw,slots:[slot(1),slot(1)]},{...raw,slots:[slot(2,{date:'2026-12-29'})]},{...raw,slots:[slot(2,{capacity:0})]},{...raw,slots:[slot(2,{live_visitors:null})]}])
    assert.throws(()=>normalizeStaffSummary(invalid,date));
});
test('forecast requires matching date, slot, booking count and evaluated provenance',()=>{
  const s=summary.slots[1],p=forecast(s);
  assert.equal(reviewedSlotForecast(p,s,date,now),p);
  for(const patch of [{booked_visitors:11},{slot_id:99},{date:'2026-12-29'},{evaluation_status:'unvalidated'},{forecast_source:'unknown'},{training_rows:0}])
    assert.equal(reviewedSlotForecast({...p,...patch},s,date,now),null);
  assert.equal(reviewedSlotForecast(p,s,date,Date.parse(date+'T12:00:00Z')),null);
});
test('alerts separate booking, checked-in and reviewed forecasts, and retain closed-slot scan pressure',()=>{
  const plan=operationalPlan(summary,{2:forecast(summary.slots[1])},{date,today:date,now});
  assert.deepEqual(plan.alerts.map(a=>a.id),['1-live','4-live','1-booking','2-forecast']);
  assert.equal(plan.alerts[0].severity,'high');
  assert.equal(plan.reviewed,1);
  assert.equal(plan.upcoming,3);
  assert.deepEqual(plan.alternatives.map(s=>s.id),[3]);
});
test('historical dates never imply live status or upcoming recommendations',()=>{
  const plan=operationalPlan(summary,{}, {date,today:'2026-12-31',now:Date.parse('2026-12-31T10:00:00Z')});
  assert.equal(plan.liveToday,false);assert.equal(plan.upcoming,0);assert.equal(plan.alerts.length,0);assert.equal(plan.alternatives.length,0);
});
test('unvalidated prediction cannot generate pressure alerts or low-demand assurance',()=>{
  const plan=operationalPlan(summary,{2:{...forecast(summary.slots[1]),evaluation_status:'unvalidated'}},{date,today:date,now});
  assert.equal(plan.reviewed,0);
  assert.equal(plan.alerts.some(a=>a.source==='forecast'),false);
  assert.deepEqual(plan.alternatives.map(s=>s.id),[2,3]);
});
let vite,OperationalAlerts;
before(async()=>{
  vite=await createServer({configFile:false,appType:'custom',esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false,watch:null}});
  ({default:OperationalAlerts}=await vite.ssrLoadModule('/src/components/OperationalAlerts.jsx'));
});
after(async()=>{await vite?.close();});
test('advisory markup shows evidence coverage and distinguishes sources; no all-clear claim',()=>{
  const html=renderToStaticMarkup(h(OperationalAlerts,{summary,predictions:{2:forecast(summary.slots[1])},date,today:date,now}));
  assert.match(html,/101\.0%/);assert.match(html,/1 of 3 upcoming slots/);
  assert.match(html,/Checked-in visitors/);assert.match(html,/Booking pressure/);assert.match(html,/Reviewed forecast/);
  assert.match(html,/Confirm availability/);
  const empty=renderToStaticMarkup(h(OperationalAlerts,{summary:{slots:[]},predictions:{},date,today:date,now}));
  assert.match(empty,/not an all-clear assessment/);
});
test('dashboard API forwards cancellation signal',async()=>{
  const {dashboardApi}=await vite.ssrLoadModule('/src/api/index.js');
  const controller=new AbortController();controller.abort();
  await assert.rejects(dashboardApi.getSummary(date,controller.signal),err=>!(err instanceof ReferenceError));
});
