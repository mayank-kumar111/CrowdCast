'use strict';

const express = require('express');
const request = require('supertest');
const { requestLogger } = require('../src/middleware/requestLogger');
const errorHandler = require('../src/middleware/errorHandler');

describe('structured HTTP error logging', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    jest.restoreAllMocks();
  });

  test('correlates API error responses and logs route template without exposing internals', async () => {
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const app = express();
    app.use(requestLogger);
    app.get('/bookings/:bookingRef', (req, res, next) => {
      const error = new Error('query failed: password=hunter2');
      error.code = 'ECONNREFUSED';
      next(error);
    });
    app.use(errorHandler);

    const response = await request(app).get('/bookings/private-booking-ref?token=private-query-token');

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({
      success: false,
      message: 'An unexpected error occurred. Please try again later.',
    });
    expect(response.body.requestId).toBe(response.headers['x-request-id']);
    expect(JSON.stringify(response.body)).not.toContain('hunter2');
    expect(JSON.stringify(response.body)).not.toContain('private-query-token');

    const entries = output.mock.calls.map(([line]) => {
      try { return JSON.parse(line); } catch { return null; }
    });
    const errorEntry = entries.find((entry) => entry?.event === 'http.request_error');

    expect(errorEntry).toMatchObject({
      event: 'http.request_error',
      level: 'error',
      requestId: response.headers['x-request-id'],
      method: 'GET',
      route: '/bookings/:bookingRef',
      statusCode: 500,
      errorCode: 'ECONNREFUSED',
    });
    expect(JSON.stringify(errorEntry)).not.toContain('hunter2');
    expect(JSON.stringify(errorEntry)).not.toContain('private-booking-ref');
    expect(JSON.stringify(errorEntry)).not.toContain('private-query-token');
  });
  test('returns Retry-After for temporary upstream service failures', async () => {
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const app = express();
    app.use(requestLogger);
    app.get('/predictions/:slotId', (req, res, next) => {
      const error = new Error('Prediction service is waking. Please retry.');
      error.statusCode = 503;
      error.retryAfterSeconds = 60;
      next(error);
    });
    app.use(errorHandler);

    const response = await request(app).get('/predictions/123');

    expect(response.status).toBe(503);
    expect(response.headers['retry-after']).toBe('60');
    expect(response.body).toMatchObject({
      success: false,
      message: 'A required service is temporarily unavailable. Please try again later.',
    });
  });

});
