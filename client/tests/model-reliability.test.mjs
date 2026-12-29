import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {matchingForecast,modelReliability} from '../src/utils/modelReliability.js';
const date='2026-12-30',now=Date.parse(date+'T09:00:00Z');
const slot=(id,patch={})=>({id,date,start_time:'10:00:00',end_time:'11:00:00',capacity:50,booked_count:20,status:'available',...patch});
const prediction=(s,patch={})=>({slot_id:s.id,date:s.date,start_time:s.start_time,end_time:s.end_time,capacity:s.capacity,
  booked_visitors:s.booked_count,predicted_visitors:25,predicted_occupancy_percent:50,forecast_source:'random_forest',
  training_rows:40,evaluation_status:'random_forest_beats_baseline',...patch});
const slots=[slot(1),slot(2),slot(3),slot(4,{status:'closed'}),slot(5,{start_time:'08:00:00'})];
const data={1:{data:prediction(slots[0])},2:{data:prediction(slots[1],{evaluation_status:'insufficient_observed_rows'})},
  3:{data:prediction(slots[2],{booked_visitors:19})},4:{data:prediction(slots[3])},5:{data:prediction(slots[4])}};
test('forecast must match current booking count in addition to schedule and model provenance',()=>{
  assert.equal(matchingForecast(data[1].data,slots[0],date),data[1].data);
  assert.equal(matchingForecast(data[3].data,slots[2],date),null);
  assert.equal(matchingForecast({...data[1].data,slot_id:99},slots[0],date),null);
});
test('reliability coverage excludes closed/past slots and separates unavailable from unreviewed',()=>{
  const r=modelReliability(slots,data,date,now);
  assert.deepEqual(r,{upcoming:3,reviewed:1,unreviewed:1,unavailable:1,coverage:1/3*100,trainingMin:40,trainingMax:40});
  assert.equal(modelReliability([],{},date,now).coverage,null);
  assert.equal(modelReliability(slots,{},date,now).coverage,0);
});
let vite,ModelReliability;
before(async()=>{
  vite=await createServer({configFile:false,appType:'custom',esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false,watch:null}});
  ({default:ModelReliability}=await vite.ssrLoadModule('/src/components/ModelReliability.jsx'));
});
after(async()=>{await vite?.close();});
test('reliability display marks coverage as not accuracy and does not fabricate model version',()=>{
  const html=renderToStaticMarkup(h(ModelReliability,{slots,predictions:data,date,now}));
  assert.match(html,/33\.3%/);assert.match(html,/Coverage is not prediction accuracy/);
  assert.match(html,/not a unique dataset count or verified model version/);
  assert.match(renderToStaticMarkup(h(ModelReliability,{slots:[],predictions:{},date,now})),/Coverage unavailable/);
});
