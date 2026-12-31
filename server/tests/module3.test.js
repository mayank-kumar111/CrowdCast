'use strict';

// Module 4 authentication is covered separately; business-flow tests use a mocked staff identity.
jest.mock('../src/middleware/auth', () => ({
  requireStaffAccess: (req, res, next) => next(),
  requireAdminAccess: (req, res, next) => next(),
  requireClerkAuth: (req, res, next) => next(),
}));

jest.mock('../src/services/slotPredictionService', () => ({
  getSlotPrediction: jest.fn(),
  getPeakPeriods: jest.fn(),
}));

const request = require('supertest');
const app = require('../server');
const slotPredictionService = require('../src/services/slotPredictionService');

describe('Visitor Flow Prediction API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns a successful slot prediction', async () => {
    slotPredictionService.getSlotPrediction.mockResolvedValue({
      slot_id: 10,
      date: '2026-09-08',
      start_time: '10:00:00',
      end_time: '11:00:00',
      capacity: 100,
      booking_count: 3,
      booked_visitors: 8,
      day_of_week: 1,
      slot_hour: 10,
      predicted_visitors: 19.55,
      predicted_occupancy_percent: 19.55,
      crowd_level: 'Available',
      booked_occupancy_percent: 8,
    });

    const res = await request(app).get('/api/predictions/slots/10');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.slot_id).toBe(10);
    expect(res.body.data.predicted_visitors).toBe(19.55);
    expect(res.body.data.crowd_level).toBe('Available');
    expect(slotPredictionService.getSlotPrediction).toHaveBeenCalledWith('10', undefined);
  });

  test('returns 404 when the requested slot does not exist', async () => {
    const error = new Error('Slot not found.');
    error.statusCode = 404;
    slotPredictionService.getSlotPrediction.mockRejectedValue(error);

    const res = await request(app).get('/api/predictions/slots/999999');

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/slot not found/i);
  });

  test('returns 503 when the ML prediction service is unavailable', async () => {
    const error = new Error('Visitor-flow prediction service is currently unavailable.');
    error.statusCode = 503;
    slotPredictionService.getSlotPrediction.mockRejectedValue(error);

    const res = await request(app).get('/api/predictions/slots/10');

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/required service is temporarily unavailable/i);
  });

  test('returns 503 when the ML prediction service times out', async () => {
    const error = new Error('ML prediction service timed out.');
    error.statusCode = 503;
    slotPredictionService.getSlotPrediction.mockRejectedValue(error);

    const res = await request(app).get('/api/predictions/slots/10');

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/required service is temporarily unavailable/i);
  });

  test('rejects an invalid slot id before calling the service', async () => {
    const res = await request(app).get('/api/predictions/slots/not-a-number');

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(slotPredictionService.getSlotPrediction).not.toHaveBeenCalled();
  });

  test('returns peak-period status without claiming readiness when history is insufficient', async () => {
    slotPredictionService.getPeakPeriods.mockResolvedValue({
      available: false,
      status: 'insufficient_history',
      reason: 'insufficient_observed_rows',
      training_rows: 5,
      minimum_observed_rows: 30,
      peak_periods: [],
    });

    const res = await request(app).get('/api/predictions/peak-periods?date=2026-10-20&limit=5');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.available).toBe(false);
    expect(res.body.data.reason).toBe('insufficient_observed_rows');
    expect(slotPredictionService.getPeakPeriods).toHaveBeenCalledWith({
      date: '2026-10-20',
      limit: 5,
      locationId: undefined,
    });
  });

  test('rejects invalid peak-period query before calling the service', async () => {
    const res = await request(app).get('/api/predictions/peak-periods?date=bad-date&limit=99');

    expect(res.status).toBe(422);
    expect(slotPredictionService.getPeakPeriods).not.toHaveBeenCalled();
  });
});
