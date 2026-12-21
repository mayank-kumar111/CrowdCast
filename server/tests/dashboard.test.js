'use strict';

jest.mock('../src/middleware/auth', () => ({
  requireStaffAccess: (req, res, next) => next(),
  requireClerkAuth: (req, res, next) => next(),
  requireAdminAccess: (req, res, next) => next(),
}));

jest.mock('../src/services/dashboardService', () => ({
  getDashboardSummary: jest.fn(),
}));

const request = require('supertest');
const app = require('../server');
const dashboardService = require('../src/services/dashboardService');

describe('Staff Dashboard API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns dashboard summary for a valid date', async () => {
    dashboardService.getDashboardSummary.mockResolvedValue({
      date: '2099-12-03',
      metrics: {
        total_bookings: 12,
        active_bookings: 10,
        completed_bookings: 2,
        cancelled_bookings: 1,
        booked_visitors: 68,
        completed_visitors: 12,
        current_crowd: 24,
        active_visitors: 24,
        active_scan_bookings: 6,
        exited_bookings: 4,
      },
      slots: [
        {
          id: 1,
          start_time: '10:00:00',
          end_time: '11:00:00',
          capacity: 100,
          booked_visitors: 68,
          booked_occupancy_percent: 68,
          live_visitors: 24,
          live_occupancy_percent: 24,
          crowd_level: 'Available',
          status: 'available',
        },
      ],
      alerts: [],
    });

    const res = await request(app).get('/api/dashboard/summary?date=2099-12-03');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.metrics.current_crowd).toBe(24);
    expect(res.body.data.slots[0].crowd_level).toBe('Available');
    expect(dashboardService.getDashboardSummary).toHaveBeenCalledWith('2099-12-03', undefined);
  });

  test('rejects a missing date', async () => {
    const res = await request(app).get('/api/dashboard/summary');

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(dashboardService.getDashboardSummary).not.toHaveBeenCalled();
  });
});
