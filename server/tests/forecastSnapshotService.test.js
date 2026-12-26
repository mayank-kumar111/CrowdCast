'use strict';

jest.mock('../src/db/transaction', () => ({ tenantQuery: jest.fn() }));
jest.mock('../src/services/slotPredictionService', () => ({ getSlotPrediction: jest.fn() }));
const { tenantQuery } = require('../src/db/transaction');
const { getSlotPrediction } = require('../src/services/slotPredictionService');
const { captureSnapshot, evaluateSnapshots } = require('../src/services/forecastSnapshotService');

const A = '9007199254740993';
const forecast = { location_id:A, slot_id:101, date:'2099-01-01', start_time:'10:00:00',end_time:'11:00:00',
  capacity:20, booking_count:1, booked_visitors:2, predicted_visitors:1.5, training_rows:40,
  forecast_source:'random_forest', evaluation_status:'random_forest_beats_baseline' };
beforeEach(() => { jest.resetAllMocks(); getSlotPrediction.mockResolvedValue(forecast); });

test('capture uses server-derived identity and frozen inputs, not another model request on repeat', async () => {
  const saved = {location_id:A,slot_id:101,predicted_visitors:'1.50'};
  tenantQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[saved]})
    .mockResolvedValueOnce({rows:[saved]});
  expect(await captureSnapshot(101,A)).toEqual(saved);
  expect(await captureSnapshot(101,A)).toEqual(saved);
  expect(getSlotPrediction).toHaveBeenCalledTimes(1);
  expect(getSlotPrediction).toHaveBeenCalledWith(101,A,{includeLocation:true});
  expect(tenantQuery.mock.calls[1][0]).toBe(A);
  expect(tenantQuery.mock.calls[1][1]).toContain('ON CONFLICT (location_id,slot_id) DO NOTHING');
  expect(tenantQuery.mock.calls[1][2]).toEqual([101,A,forecast.date,forecast.start_time,forecast.end_time,20,1,2,1.5,40,forecast.evaluation_status]);
});

test('invalid upstream provenance does not persist and started slot returns conflict', async () => {
  tenantQuery.mockResolvedValue({rows:[]});
  getSlotPrediction.mockResolvedValueOnce({...forecast, forecast_source:undefined});
  await expect(captureSnapshot(101,A)).rejects.toMatchObject({statusCode:503});
  expect(tenantQuery).toHaveBeenCalledTimes(1);
  await expect(captureSnapshot(101,A)).rejects.toMatchObject({statusCode:409});
});

test('accuracy with no observed entry scans is not reported as zero error', async () => {
  tenantQuery.mockResolvedValue({rows:[{completed_snapshots:3,observed_slots:0,model_mae:null,model_rmse:null,baseline_mae:null}]});
  expect(await evaluateSnapshots({from:'2020-01-01',to:'2020-01-02',locationId:A})).toMatchObject({
    unobserved_slots:3,model_beats_baseline:null,status:'insufficient_observed_attendance', model_mae:null
  });
  expect(tenantQuery.mock.calls[0][2]).toEqual([A,'2020-01-01','2020-01-02']);
});

test('internal rollback rehearsal adapter covers lookup, feature extraction, insertion and evaluation', async () => {
  const db = { connect: jest.fn() };
  const saved = { location_id:A, slot_id:101, predicted_visitors:'1.50' };
  tenantQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[saved]})
    .mockResolvedValueOnce({rows:[{completed_snapshots:1,observed_slots:1,model_mae:1,model_rmse:1,baseline_mae:0}]});
  expect(await captureSnapshot(101,A,{db})).toEqual(saved);
  expect(getSlotPrediction).toHaveBeenCalledWith(101,A,{includeLocation:true,db});
  await evaluateSnapshots({from:'2099-01-01',to:'2099-01-01',locationId:A,db});
  expect(tenantQuery.mock.calls.every(args=>args[3]===db)).toBe(true);
});
