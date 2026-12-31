'use strict';

jest.mock('../src/db/pool', () => ({
  pool: {
    query: jest.fn(),
  },
  query: jest.fn(),
  getClient: jest.fn(),
}));

const request = require('supertest');
const app = require('../server');
const { pool } = require('../src/db/pool');

describe('API health and readiness checks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('liveness endpoint responds without querying the database', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.headers.etag).toBeUndefined();
    expect(res.body.success).toBe(true);
    expect(res.body.message).toBe('Science Express API is running.');
    expect(res.body.timestamp).toBeDefined();
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('readiness endpoint succeeds when PostgreSQL is reachable', async () => {
    pool.query.mockResolvedValue({
      rows: [{ '?column?': 1 }],
    });

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const res = await request(app).get('/api/ready');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.headers.etag).toBeUndefined();
    expect(res.body).toMatchObject({
      success: true,
      status: 'ready',
      checks: {
        database: 'ok',
      },
    });
    expect(res.body.timestamp).toBeDefined();
    expect(pool.query).toHaveBeenCalledWith('SELECT 1');
    const observation = logSpy.mock.calls.map(([line]) => JSON.parse(line))
      .find(entry => entry.event === 'api.readiness.database_ok');
    expect(observation).toMatchObject({ requestId: res.headers['x-request-id'], durationMs: expect.any(Number) });
    expect(observation.durationMs).toBeGreaterThanOrEqual(0);
  });

  test('readiness endpoint returns 503 when PostgreSQL is unavailable', async () => {
    const error = new Error('Simulated database connection failure');
    pool.query.mockRejectedValue(error);

    const logSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    const res = await request(app).get('/api/ready');

    expect(res.status).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      success: false,
      status: 'not_ready',
      checks: {
        database: 'unavailable',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain(error.message);
    const observation = logSpy.mock.calls.map(([line]) => JSON.parse(line))
      .find(entry => entry.event === 'api.readiness.database_unavailable');
    expect(observation).toMatchObject({ requestId: res.headers['x-request-id'], durationMs: expect.any(Number) });
    expect(JSON.stringify(observation)).not.toContain(error.message);
  });
});
