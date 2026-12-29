import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {cancellationRate,comparePeriods,groupedCsv,groupedTrends,hourlyUtilization,previousPeriod} from '../src/utils/analyticsTrends.js';
const day=(date,capacity,booked_visitors,actual_visitors,total_bookings=2,cancelled_bookings=1)=>({date,capacity,booked_visitors,actual_visitors,total_bookings,cancelled_bookings});
const days=[day('2026-12-31',100,10,30),day('2027-01-01',20,20,25),day('2027-01-10',0,0,0,0,0)];
test('previous equal-length period crosses calendar boundaries and leap days',()=>{
  assert.deepEqual(previousPeriod({from:'2024-03-01',to:'2024-03-02'}),{from:'2024-02-28',to:'2024-02-29'});
  assert.equal(previousPeriod({from:'2026-05-01',to:'2026-01-01'}),null);
});
test('weekly Monday grouping and calendar months preserve partial observed records',()=>{
  const weekly=groupedTrends(days,'weekly');
  assert.deepEqual(weekly.map(row=>row.period),['2026-12-28','2027-01-04']);
  assert.equal(weekly[0].actual_visitors,55);
  assert.equal(weekly[0].attendance_rate_percent,55/30*100);
  assert.equal(weekly[1].attendance_rate_percent,null);
  assert.deepEqual(groupedTrends(days,'monthly').map(row=>row.period),['2026-12','2027-01']);
  assert.equal(groupedTrends([],'daily').length,0);
  assert.throws(()=>groupedTrends(days,'year'));
});
test('cancellation and capacity ratios use summed denominators, not means',()=>{
  assert.equal(cancellationRate(day('2027-01-01',0,0,0,0,0)),null);
  assert.equal(cancellationRate(days[0]),1/3*100);
  const hourly=hourlyUtilization([{...days[0],start_time:'10:00:00'},{...days[1],start_time:'10:30:00'}]);
  assert.equal(hourly[0].actual_utilization_percent,55/120*100);
  assert.equal(hourly[0].booked_utilization_percent,30/120*100);
});
test('empty comparison is withheld, zero baseline percentage is undefined',()=>{
  const current={daily:[days[0]],summary:days[0]};
  const previous={daily:[days[2]],summary:days[2]};
  assert.equal(comparePeriods(current,{...previous,daily:[]}),null);
  const rows=comparePeriods(current,previous);
  assert.equal(rows[2].change,30);
  assert.equal(rows[2].percent,null);
  assert.equal(comparePeriods(previous,current)[2].percent,-100);
});
test('export groups exact counts and leaves undefined rates empty',()=>{
  const csv=groupedCsv(groupedTrends([days[2]],'monthly'));
  assert.match(csv,/^Period,Capacity/);
  assert.match(csv,/2027-01,0,0,0,0,0,,,,$/);
});
let server,AccuracyChart,ReportComparison;
before(async()=>{
  server=await createServer({configFile:false,appType:'custom',esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false,watch:null}});
  ({AccuracyChart,ReportComparison}=await server.ssrLoadModule('/src/components/AnalyticsInsights.jsx'));
});
after(async()=>{await server?.close();});
test('comparison displays missing records rather than false zero baselines',()=>{
  const html=renderToStaticMarkup(h(ReportComparison,{report:{daily:[]},previous:{daily:[]}}));
  assert.match(html,/Comparison unavailable/);
});
test('accuracy chart distinguishes missing, malformed and observed baseline evidence',()=>{
  const zero={completed_snapshots:1,observed_slots:0,unobserved_slots:1,status:'insufficient_observed_attendance',model_mae:null,model_rmse:null,baseline_mae:null,model_beats_baseline:null};
  const render=data=>renderToStaticMarkup(h(AccuracyChart,{data}));
  assert.match(render(zero),/No observed attendance/);
  assert.doesNotMatch(render(zero),/Model MAE/);
  assert.match(render({...zero,observed_slots:2}),/inconsistent/);
  const observed={...zero,observed_slots:1,unobserved_slots:0,status:'observed_attendance_only',model_mae:2,model_rmse:3,baseline_mae:4,model_beats_baseline:true};
  assert.match(render(observed),/width:100%/);
  assert.match(render(observed),/Model MAE is lower in this sample/);
});
