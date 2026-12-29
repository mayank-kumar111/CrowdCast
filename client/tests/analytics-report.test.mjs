import { after,before,test } from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {chartMaximum,normalizeAnalytics,percentLabel,validReportRange} from '../src/utils/analyticsReport.js';

const from='2026-12-01',to='2026-12-02';
const day={date:from,capacity:100,total_bookings:2,cancelled_bookings:1,booked_visitors:5,actual_visitors:9};
const slot={...day,slot_id:123,start_time:'10:00:00',end_time:'11:00:00'};
const raw={range:{from,to},summary:{...day},daily:[day],slots:[slot],peak_hours:[{start_hour:10,actual_visitors:9,booked_visitors:5,total_bookings:2}]};
const zero={capacity:0,total_bookings:0,cancelled_bookings:0,booked_visitors:0,actual_visitors:0};
const empty={range:{from,to},summary:zero,daily:[],slots:[],peak_hours:[]};

test('report range requires valid ordered dates and at most 366 inclusive days',()=>{
  assert.equal(validReportRange(from,to),true);
  for(const [a,b] of [[to,from],['2026-02-30',to],['2025-01-01',to],['',to]])assert.equal(validReportRange(a,b),false);
});
test('actual counts above bookings are neither clipped nor converted into a false no-show statistic',()=>{
  const report=normalizeAnalytics(raw,from,to);
  assert.equal(chartMaximum(report.daily),9);
  assert.equal(report.summary.attendance_rate_percent,180);
  assert.equal(report.peak_day.date,from);
  assert.equal(report.top_slots[0].slot_id,123);
});
test('missing records and zero denominators remain undefined rather than fake rate or peak',()=>{
  const report=normalizeAnalytics(empty,from,to);
  assert.equal(report.summary.attendance_rate_percent,null);
  assert.equal(percentLabel(null),'—');
  assert.equal(report.peak_day,null);
  const noEntries={...day,actual_visitors:0};
  const result=normalizeAnalytics({...raw,summary:noEntries,daily:[noEntries],slots:[{...slot,actual_visitors:0}],peak_hours:[{...raw.peak_hours[0],actual_visitors:0}]},from,to);
  assert.equal(result.summary.attendance_rate_percent,0);
  assert.equal(result.peak_day,null);
  assert.deepEqual(result.top_slots,[]);
  assert.deepEqual(result.peak_hours,[]);
});
test('rejects stale ranges, inconsistent summary, duplicates, invalid counts and dates',()=>{
  for(const bad of [null,{...raw,range:{from:to,to}},{...raw,summary:{...day,actual_visitors:0}},
    {...raw,daily:[day,day]},{...raw,slots:[slot,slot]},
    {...raw,daily:[{...day,date:'2026-11-30'}]}, {...raw,slots:[{...slot,booked_visitors:-1}]}])
    assert.throws(()=>normalizeAnalytics(bad,from,to));
});
test('date-only values and legacy UTC-midnight serialization are normalized without browser timezone shifts',()=>{
  assert.equal(normalizeAnalytics({...raw,daily:[{...day,date:from+'T00:00:00.000Z'}]},from,to).daily[0].date,from);
});
let server,AnalyticsReport;
before(async()=>{
  server=await createServer({configFile:false,appType:'custom',esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false,watch:null}});
  ({AnalyticsReport}=await server.ssrLoadModule('/src/pages/AnalyticsDashboard.jsx'));
});
after(async()=>{await server?.close();});
test('report markup uses shared scale and accessible real counts',()=>{
  const html=renderToStaticMarkup(h(AnalyticsReport,{report:normalizeAnalytics(raw,from,to)}));
  assert.match(html,/Recorded entries/);
  assert.match(html,/180\.0%/);
  assert.match(html,/width:100%/);
  assert.match(html,/Shared scale: 0–9/);
  assert.match(html,/Missing scans do not establish no-shows/);
});
test('empty response displays empty state, not synthetic KPI cards',()=>{
  const html=renderToStaticMarkup(h(AnalyticsReport,{report:normalizeAnalytics(empty,from,to)}));
  assert.match(html,/No records for this period/);
  assert.doesNotMatch(html,/analytics-metric__value/);
});
test('analytics API forwards an optional cancellation signal rather than referencing an undeclared variable',async()=>{
  const {analyticsApi}=await server.ssrLoadModule('/src/api/index.js');
  const controller=new AbortController();controller.abort();
  await assert.rejects(analyticsApi.getSummary(from,to,controller.signal),err=>!(err instanceof ReferenceError));
});
