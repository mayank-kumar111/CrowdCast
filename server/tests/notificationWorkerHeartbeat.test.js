'use strict';

jest.mock('../src/db/pool', () => ({
  pool: {
    query: jest.fn(),
  },
}));

const {
  WORKER_NAME,
  DEFAULT_STALE_AFTER_MS,
  persistNotificationWorkerMetrics,
  getNotificationWorkerHealth,
} = require('../src/services/notificationWorkerHeartbeat');

describe('notification worker heartbeat persistence', () => {
  const now = Date.parse('2026-10-19T12:00:30.000Z');

  test('upserts worker metrics into the shared database', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rowCount: 1 }) };
    const metrics = {
      status: 'running',
      processId: 4321,
      startedAt: '2026-10-19T12:00:00.000Z',
      stoppedAt: null,
      lastRunAt: '2026-10-19T12:00:15.000Z',
      lastRunStatus: 'success',
      lastRunDurationMs: 80,
      lastRunProcessed: 2,
      lastRunSummary: { sent: 2 },
      consecutiveFailures: 0,
      totalRuns: 3,
      totalProcessed: 5,
      totalSent: 4,
      totalQueued: 1,
      totalFailed: 0,
      totalSkipped: 0,
      intervalMs: 15000,
    };

    await persistNotificationWorkerMetrics(metrics, db);

    expect(db.query).toHaveBeenCalledTimes(1);
    const [sql, values] = db.query.mock.calls[0];
    expect(sql).toContain('INSERT INTO notification_worker_heartbeat');
    expect(sql).toContain('ON CONFLICT (worker_name) DO UPDATE');
    expect(values[0]).toBe(WORKER_NAME);
    expect(values[1]).toBe('running');
    expect(values[2]).toBe(4321);
    expect(values[9]).toEqual({ sent: 2 });
    expect(values[13]).toBe(4);
    expect(values[17]).toBe(15000);
  });

  test('reports an unknown and stale worker when no heartbeat exists', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };

    const health = await getNotificationWorkerHealth(db, {
      now,
      staleAfterMs: 60000,
    });

    expect(health).toMatchObject({
      workerName: 'notification',
      status: 'unknown',
      reportedStatus: null,
      stale: true,
      heartbeatAt: null,
      staleAfterMs: 60000,
    });
  });

  test('reports a recent worker heartbeat as healthy', async () => {
    const db = {
      query: jest.fn().mockResolvedValue({
        rows: [{
          worker_name: 'notification',
          status: 'running',
          process_id: 4321,
          started_at: '2026-10-19T11:59:00.000Z',
          stopped_at: null,
          heartbeat_at: '2026-10-19T12:00:00.000Z',
          last_run_at: '2026-10-19T12:00:00.000Z',
          last_run_status: 'success',
          last_run_duration_ms: 80,
          last_run_processed: 2,
          last_run_summary: { sent: 2 },
          consecutive_failures: 0,
          total_runs: '3',
          total_processed: '5',
          total_sent: '4',
          total_queued: '1',
          total_failed: '0',
          total_skipped: '0',
          interval_ms: 15000,
        }],
      }),
    };

    const health = await getNotificationWorkerHealth(db, {
      now,
      staleAfterMs: 60000,
    });

    expect(health).toMatchObject({
      status: 'running',
      reportedStatus: 'running',
      stale: false,
      heartbeatAgeMs: 30000,
      processId: 4321,
      lastRunStatus: 'success',
      totalRuns: 3,
      totalProcessed: 5,
      totalSent: 4,
      totalQueued: 1,
    });
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM notification_worker_heartbeat'),
      ['notification', null]
    );
  });

  test('marks a missed heartbeat as stale', async () => {
    const db = {
      query: jest.fn().mockResolvedValue({
        rows: [{
          worker_name: 'notification',
          status: 'running',
          process_id: 4321,
          heartbeat_at: '2026-10-19T11:57:00.000Z',
          last_run_status: 'success',
        }],
      }),
    };

    const health = await getNotificationWorkerHealth(db, {
      now,
      staleAfterMs: 60000,
    });

    expect(health.status).toBe('stale');
    expect(health.reportedStatus).toBe('running');
    expect(health.stale).toBe(true);
    expect(health.heartbeatAgeMs).toBe(210000);
  });

  test('uses a safe default heartbeat threshold', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };

    const health = await getNotificationWorkerHealth(db, { now });

    expect(health.staleAfterMs).toBe(DEFAULT_STALE_AFTER_MS);
  });

  test('propagates database write errors to the worker caller', async () => {
    const db = { query: jest.fn().mockRejectedValue(new Error('database unavailable')) };

    await expect(
      persistNotificationWorkerMetrics({ status: 'running' }, db)
    ).rejects.toThrow('database unavailable');
  });
});
