'use strict';
const express = require('express');
const request = require('supertest');
const { requestLogger } = require('../src/middleware/requestLogger');
const { httpResponsePolicy, notFound } = require('../src/middleware/httpResponsePolicy');
const errorHandler = require('../src/middleware/errorHandler');

const secret = 'fixture-private-visitor-value';

function appWithRoutes() {
  const app = express();
  app.disable('etag');
  app.use(requestLogger);
  app.use(httpResponsePolicy);
  app.use(express.json());
  app.post('/data', (req, res) => res.json({ success: true }));
  app.get('/private/:id', (req, res) => res.json({ success: true }));
  app.get('/error/:status', (req, res, next) => {
    const error = new Error(req.params.status === '409' ? 'Booking already exists.' : secret);
    error.statusCode = Number(req.params.status);
    error.retryAfterSeconds = 9999;
    next(error);
  });
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

describe('HTTP response safety', () => {
  let logs;
  beforeEach(() => {
    logs = [];
    for (const method of ['log','warn','error']) jest.spyOn(console, method).mockImplementation(value => logs.push(value));
  });
  afterEach(() => jest.restoreAllMocks());

  test('malformed JSON is correlated, not echoed or logged', async () => {
    const res = await request(appWithRoutes()).post('/data').type('application/json').send('{"value":"' + secret + '" extra}');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid JSON request body.');
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toContain(secret);
    expect(logs.join(' ')).not.toContain(secret);
    expect(logs.join(' ')).toContain(res.body.requestId);
  });

  test('oversized JSON remains a generic 413 with no response caching', async () => {
    const res = await request(appWithRoutes()).post('/data').send({ data: 'x'.repeat(110000) });
    expect(res.status).toBe(413);
    expect(res.body.message).toBe('Request body is too large.');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  test('successful API and missing routes have no store, no ETag or path reflection', async () => {
    const app = appWithRoutes();
    const ok = await request(app).get('/private/' + secret);
    expect(ok.status).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.headers.etag).toBeUndefined();
    const missing = await request(app).get('/unknown/' + secret);
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe('Route not found.');
    expect(missing.body.requestId).toBe(missing.headers['x-request-id']);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(missing.body)).not.toContain(secret);
    expect(logs.join(' ')).not.toContain(secret);
  });

  test.each([500, 502, 503, 504, 599, 200, 999])('internal error %i cannot expose upstream details', async status => {
    const res = await request(appWithRoutes()).get('/error/' + status);
    expect(res.status).toBe(status >= 500 && status <= 599 ? status : 500);
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
    expect(res.headers['retry-after']).toBe('300');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toContain(secret);
    expect(logs.join(' ')).not.toContain(secret);
  });

  test('existing application-controlled client errors retain their messages', async () => {
    const res = await request(appWithRoutes()).get('/error/409');
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Booking already exists.');
    expect(logs.join(' ')).not.toContain('Booking already exists.');
  });
});
