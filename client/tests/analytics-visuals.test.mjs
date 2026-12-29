import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {weekdayHourMatrix,utilizationMaximum,localRange} from '../src/utils/analyticsVisuals.js';

const slots=[
  {date:'2026-12-28',start_time:'10:00:00',capacity:100,booked_visitors:50,actual_visitors:110},
  {date:'2027-01-04',start_time:'10:30:00',capacity:10,booked_visitors:5,actual_visitors:20},
  {date:'2026-12-29',start_time:'11:00:00',capacity:0,booked_visitors:0,actual_visitors:0},
  {date:'2026-12-29',start_time:'10:00:00',capacity:20,booked_visitors:0,actual_visitors:0}
];
test('heatmap combines same weekday and scheduled hour across weeks',()=>{
  const matrix=weekdayHourMatrix(slots);
  assert.deepEqual(matrix.hours,['10','11']);
  assert.equal(matrix.cells.get('0-10').slots,2);
  assert.equal(matrix.cells.get('0-10').value,130);
  assert.equal(matrix.max,130);
  assert.equal(matrix.cells.has('0-11'),false);
  assert.equal(matrix.cells.get('1-10').value,0);
});
test('heatmap uses weighted ratios, no denominator is unavailable, excess capacity not clipped',()=>{
  const matrix=weekdayHourMatrix(slots,'actual_utilization_percent');
  assert.equal(matrix.cells.get('0-10').value,130/110*100);
  assert.equal(matrix.cells.get('1-11').value,null);
  assert.equal(matrix.cells.get('1-10').value,0);
  assert.ok(matrix.max>100);
  assert.throws(()=>weekdayHourMatrix(slots,'constructor'));
  assert.deepEqual(weekdayHourMatrix([]).hours,[]);
});
test('capacity chart scale preserves excess utilization and zero baseline',()=>{
  assert.equal(utilizationMaximum([{booked_utilization_percent:50,actual_utilization_percent:140}]),140);
  assert.equal(utilizationMaximum([{booked_utilization_percent:null,actual_utilization_percent:0}]),100);
});
test('date presets use inclusive local dates across month/year boundaries',()=>{
  assert.deepEqual(localRange(7,new Date(2027,0,3,23,45)),{from:'2026-12-28',to:'2027-01-03'});
  assert.deepEqual(localRange(30,new Date(2024,2,1,12)),{from:'2024-02-01',to:'2024-03-01'});
  assert.throws(()=>localRange(367));
});
let vite,ActivityHeatmap,ComparisonBars;
before(async()=>{
  vite=await createServer({configFile:false,appType:'custom',esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false,watch:null}});
  ({ActivityHeatmap,ComparisonBars}=await vite.ssrLoadModule('/src/components/AnalyticsVisuals.jsx'));
});
after(async()=>{await vite?.close();});
test('heatmap renders keyboard-operable real cells and distinguishes absent slots',()=>{
  const html=renderToStaticMarkup(h(ActivityHeatmap,{slots}));
  assert.match(html,/Weekday and slot-hour heatmap/);
  assert.match(html,/aria-label="Mon 10:00, Recorded entries: 130"/);
  assert.match(html,/aria-label="Tue 10:00, Recorded entries: 0"/);
  assert.match(html,/aria-label="No slot"/);
  assert.match(html,/aria-pressed="false"/);
  assert.match(renderToStaticMarkup(h(ActivityHeatmap,{slots:[]})),/No slot records/);
});
test('comparison shows full count labels and per-metric shared scales',()=>{
  const html=renderToStaticMarkup(h(ComparisonBars,{rows:[{key:'visitors',value:12,baseline:6},{key:'bookings',value:0,baseline:2}],labels:{visitors:'Visitors',bookings:'Bookings'}}));
  assert.match(html,/width:100%/);assert.match(html,/width:50%/);assert.match(html,/width:0%/);
  assert.match(html,/scales differ between metrics/);
});
