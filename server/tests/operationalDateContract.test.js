'use strict';
const mockQuery=jest.fn(),mockTenantQuery=jest.fn();
jest.mock('../src/db/transaction',()=>({withOperationalTransaction:jest.fn((scope,callback)=>callback({query:mockQuery},scope)),tenantQuery:mockTenantQuery}));
jest.mock('../src/services/visitEventService',()=>({getLiveCrowd:jest.fn(async()=>({slots:[],current_crowd:0,active_visitors:0,active_bookings:0,exited_bookings:0}))}));
jest.mock('../src/services/mlPredictionService',()=>({requestPrediction:jest.fn(async()=>({predicted_visitors:20,predicted_occupancy_percent:40})),requestPeakPeriods:jest.fn()}));
const {getDashboardSummary}=require('../src/services/dashboardService');
const {getSlotPrediction}=require('../src/services/slotPredictionService');
const date='2026-12-30',scope='9007199254740993';
test('staff summary and forecast calendar dates preserve scoped SQL parameters',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[{total_bookings:0,active_bookings:0,completed_bookings:0,cancelled_bookings:0,booked_visitors:0,completed_visitors:0}]})
    .mockResolvedValueOnce({rows:[{id:1,date,start_time:'10:00:00',end_time:'11:00:00',capacity:50,booked_count:0,status:'available'}]});
  expect((await getDashboardSummary(date,scope)).slots[0].date).toBe(date);
  for(const [sql,params] of mockQuery.mock.calls){expect(params).toEqual([date,scope]);expect(sql).toContain('$2::bigint');}
  expect(mockQuery.mock.calls[1][0]).toContain("to_char(date, 'YYYY-MM-DD') AS date");
  mockTenantQuery.mockResolvedValueOnce({rows:[{id:1,location_id:scope,date,start_time:'10:00:00',end_time:'11:00:00',capacity:50,booking_count:0,booked_visitors:0,day_of_week:2,slot_hour:10}]});
  expect((await getSlotPrediction('1',scope)).date).toBe(date);
  const [location,sql,params]=mockTenantQuery.mock.calls[0];
  expect(location).toBe(scope);expect(params).toEqual(['1',scope]);
  expect(sql).toContain("to_char(s.date, 'YYYY-MM-DD') AS date");
  expect(sql).toContain('$2::bigint');expect(sql).toContain("l.status = 'legacy'");
});
