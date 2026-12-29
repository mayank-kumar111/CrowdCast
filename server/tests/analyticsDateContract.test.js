'use strict';

const mockQuery=jest.fn();
jest.mock('../src/db/transaction',()=>({
  withOperationalTransaction:jest.fn((scope,callback)=>callback({query:mockQuery},scope)),
}));
const {getAnalyticsSummary}=require('../src/services/analyticsService');
const {withOperationalTransaction}=require('../src/db/transaction');

test('analytics date projections are calendar strings and each query retains the trusted operational scope',async()=>{
  const date='2026-12-01',scope='9007199254740993';
  const row={date,capacity:50,total_bookings:2,cancelled_bookings:0,booked_visitors:5,actual_visitors:7};
  mockQuery.mockResolvedValueOnce({rows:[row]})
    .mockResolvedValueOnce({rows:[{...row,slot_id:1,start_time:'10:00:00',end_time:'11:00:00'}]})
    .mockResolvedValueOnce({rows:[{start_hour:10,total_bookings:2,booked_visitors:5,actual_visitors:7}]});
  const report=await getAnalyticsSummary(date,date,scope);
  expect(withOperationalTransaction).toHaveBeenCalledWith(scope,expect.any(Function));
  expect(mockQuery).toHaveBeenCalledTimes(3);
  for(const [sql,params] of mockQuery.mock.calls){
    expect(params).toEqual([date,date,scope]);
    expect(sql).toContain("current_setting('crowdcast.location_id', true)");
    expect(sql).toContain('$3::bigint');
  }
  expect(mockQuery.mock.calls[0][0]).toContain("to_char(c.date, 'YYYY-MM-DD') AS date");
  expect(mockQuery.mock.calls[1][0]).toContain("to_char(s.date, 'YYYY-MM-DD') AS date");
  expect(report.daily[0].date).toBe(date);
  expect(report.slots[0].date).toBe(date);
  expect(report.summary.attendance_rate_percent).toBe(140);
});
