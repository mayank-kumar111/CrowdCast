'use strict';

jest.mock('../src/middleware/auth', () => ({
  requireStaffAccess: (req, res, next) => next(),
  requireAdminAccess: (req, res, next) => next(),
  requireClerkAuth: (req, res, next) => next(),
}));

jest.mock('../src/services/analyticsService', () => ({
  getAnalyticsSummary: jest.fn(),
}));

const request = require('supertest');
const app = require('../server');
const analyticsService = require('../src/services/analyticsService');

describe('Analytics API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns analytics for a valid date range', async () => {
    analyticsService.getAnalyticsSummary.mockResolvedValue({
      range: { from: '2099-12-01', to: '2099-12-03' },
      summary: {
        capacity: 300,
        total_bookings: 20,
        cancelled_bookings: 2,
        booked_visitors: 120,
        actual_visitors: 98,
        booked_utilization_percent: 40,
        actual_utilization_percent: 32.67,
        attendance_rate_percent: 81.67,
        average_visitors_per_booking: 6,
      },
      peak_day: {
        date: '2099-12-02',
        actual_visitors: 50,
        booked_visitors: 60,
      },
      peak_hours: [],
      daily: [],
      slots: [],
    });

    const res = await request(app).get('/api/analytics/summary?from=2099-12-01&to=2099-12-03');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.summary.actual_visitors).toBe(98);
    expect(analyticsService.getAnalyticsSummary).toHaveBeenCalledWith('2099-12-01', '2099-12-03', undefined);
  });

  test('rejects missing date range values', async () => {
    const res = await request(app).get('/api/analytics/summary?from=2099-12-01');

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(analyticsService.getAnalyticsSummary).not.toHaveBeenCalled();
  });

  test('rejects an inverted date range', async () => {
    const res = await request(app).get('/api/analytics/summary?from=2099-12-04&to=2099-12-01');

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/on or before/i);
    expect(analyticsService.getAnalyticsSummary).not.toHaveBeenCalled();
  });
});
