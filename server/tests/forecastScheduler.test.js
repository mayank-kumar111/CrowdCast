'use strict';
const { schedulerConfig, selectDueSlots, runForecastBatch, startForecastScheduler } = require('../src/workers/forecastScheduler');
const A = '9007199254740993';

test('scheduler is explicit opt-in, disabled in tests, with bounded settings', () => {
  expect(schedulerConfig({}).enabled).toBe(false);
  expect(schedulerConfig({FORECAST_SCHEDULER_ENABLED:'true',NODE_ENV:'test'}).enabled).toBe(false);
  expect(schedulerConfig({FORECAST_SCHEDULER_ENABLED:'true',FORECAST_SCHEDULER_BATCH_SIZE:'999',FORECAST_SCHEDULER_INTERVAL_MS:'0'})).toEqual({enabled:true,intervalMs:300000,leadMinutes:60,batchSize:10});
  expect(startForecastScheduler({config:{enabled:false}})).toBeNull();
});

test('selection resolves legacy scope on the same transaction and uses bounded prospective filters', async () => {
  const query = jest.fn(async sql => {
    if (sql.includes('SELECT id::text')) return {rows:[{id:A}]};
    if (sql.includes('SELECT s.id')) return {rows:[{id:12}]};
    return {rows:[]};
  });
  const release = jest.fn();
  expect(await selectDueSlots({db:{connect:async()=>({query,release})},leadMinutes:30,batchSize:5})).toEqual({scope:A,rows:[{id:12}]});
  expect(query.mock.calls[2][1]).toEqual([A]);
  expect(query.mock.calls[3][1]).toEqual([A,30,5]);
  expect(query.mock.calls[3][0]).toMatch(/forecast_snapshots/);
  expect(query.mock.calls[3][0]).toMatch(/event_type='entry'/);
  expect(query.mock.calls[3][0]).toMatch(/clock_timestamp/);
  expect(release).toHaveBeenCalledWith(false);
});

test('capture is scoped, skips races and defers the rest on unavailable inference', async () => {
  const capture=jest.fn().mockResolvedValueOnce({}).mockRejectedValueOnce({statusCode:409}).mockRejectedValueOnce({statusCode:503});
  expect(await runForecastBatch({select:async()=>({scope:A,rows:[1,2,3,4].map(id=>({id}))}),capture})).toEqual({selected:4,captured:1,skipped:1,deferred:2});
  expect(capture.mock.calls).toEqual([[1,A],[2,A],[3,A]]);
});

test('stop waits for the active batch and does not schedule another', async () => {
  let finish;
  const run=jest.fn(()=>new Promise(resolve=>{finish=resolve;}));
  const log={info:jest.fn(),warn:jest.fn()};
  const worker=startForecastScheduler({config:{enabled:true,intervalMs:100},run,log});
  await Promise.resolve();
  const stopping=worker.stop();
  finish({});
  await stopping;
  expect(run).toHaveBeenCalledTimes(1);
});
