'use strict';

jest.mock('../src/services/notificationWorkerHeartbeat', () => ({
  persistNotificationWorkerMetrics: jest.fn().mockResolvedValue(undefined),
}));

const {
  shouldStartEmbeddedNotificationWorker,
  startNotificationWorker,
} = require('../src/workers/notificationWorker');
const workerHeartbeat = require('../src/services/notificationWorkerHeartbeat');
const workerMetrics = require('../src/services/notificationWorkerMetrics');

async function flushMicrotasks() {
  for (let index = 0; index < 12; index += 1) {
    await Promise.resolve();
  }
}

describe('Notification worker lifecycle', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalWorkerEnabled = process.env.NOTIFICATION_WORKER_ENABLED;

  beforeEach(() => {
    jest.clearAllMocks();
    workerHeartbeat.persistNotificationWorkerMetrics.mockResolvedValue(undefined);
    process.env.NODE_ENV = 'development';
    delete process.env.NOTIFICATION_WORKER_ENABLED;
    workerMetrics.resetNotificationWorkerMetrics();
    jest.useFakeTimers();
  });

  afterEach(() => {
    workerMetrics.resetNotificationWorkerMetrics();
    if (originalWorkerEnabled === undefined) {
      delete process.env.NOTIFICATION_WORKER_ENABLED;
    } else {
      process.env.NOTIFICATION_WORKER_ENABLED = originalWorkerEnabled;
    }
    process.env.NODE_ENV = originalNodeEnv;
    jest.useRealTimers();
  });


  test('enables embedded worker by default outside production', () => {
    process.env.NODE_ENV = 'development';
    expect(shouldStartEmbeddedNotificationWorker()).toBe(true);

    process.env.NODE_ENV = 'production';
    expect(shouldStartEmbeddedNotificationWorker()).toBe(false);
  });

  test('honors an explicit worker enable/disable override', () => {
    process.env.NODE_ENV = 'production';

    process.env.NOTIFICATION_WORKER_ENABLED = 'true';
    expect(shouldStartEmbeddedNotificationWorker()).toBe(true);

    process.env.NOTIFICATION_WORKER_ENABLED = 'false';
    expect(shouldStartEmbeddedNotificationWorker()).toBe(false);
  });

  test.each([0, -5, 0.5, Infinity, 2147483648, NaN])('uses safe default for invalid interval %s', async (intervalMs) => {
    const runOnce = jest.fn().mockResolvedValue([]);
    const logger = { log: jest.fn(), error: jest.fn() };
    const worker = startNotificationWorker({ intervalMs, runOnce, logger, unrefTimer: false });
    await flushMicrotasks();
    expect(logger.log).toHaveBeenCalledWith('notification.worker.started', { intervalMs: 15000 });
    jest.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(runOnce).toHaveBeenCalledTimes(1);
    await worker.stop();
  });

  test('does not overlap runs when a batch takes longer than the interval', async () => {
    let releaseFirstRun;
    let calls = 0;

    const firstRun = new Promise((resolve) => {
      releaseFirstRun = resolve;
    });

    const runOnce = jest.fn()
      .mockImplementationOnce(() => {
        calls += 1;
        return firstRun;
      })
      .mockImplementation(() => {
        calls += 1;
        return Promise.resolve([]);
      });

    const logger = { log: jest.fn(), error: jest.fn() };
    const worker = startNotificationWorker({
      intervalMs: 1000,
      runOnce,
      logger,
      unrefTimer: false,
    });

    await flushMicrotasks();
    expect(runOnce).toHaveBeenCalledTimes(1);
    expect(calls).toBe(1);

    const runningMetrics = workerMetrics.getNotificationWorkerMetrics();
    expect(runningMetrics.status).toBe('running');
    expect(runningMetrics.totalRuns).toBe(0);

    jest.advanceTimersByTime(5000);
    await flushMicrotasks();

    expect(runOnce).toHaveBeenCalledTimes(1);
    expect(calls).toBe(1);

    releaseFirstRun([]);

    await worker.stop();
    expect(logger.log).toHaveBeenCalledWith('notification.worker.stopped');

    jest.advanceTimersByTime(1000);
    expect(runOnce).toHaveBeenCalledTimes(1);
  });

  test('waits for the active batch before stopping', async () => {
    let releaseRun;

    const activeRun = new Promise((resolve) => {
      releaseRun = resolve;
    });

    const runOnce = jest.fn().mockReturnValue(activeRun);
    const logger = { log: jest.fn(), error: jest.fn() };

    const worker = startNotificationWorker({
      intervalMs: 1000,
      runOnce,
      logger,
      unrefTimer: false,
    });

    await flushMicrotasks();

    let stopped = false;
    const stopPromise = worker.stop().then(() => {
      stopped = true;
    });

    await Promise.resolve();
    expect(stopped).toBe(false);

    releaseRun([]);
    await stopPromise;

    expect(stopped).toBe(true);
    expect(logger.log).toHaveBeenCalledWith('notification.worker.stopped');
    expect(workerMetrics.getNotificationWorkerMetrics().status).toBe('stopped');
  });

  test('logs run failures without terminating the worker', async () => {
    const logger = { log: jest.fn(), error: jest.fn() };
    const runOnce = jest.fn()
      .mockRejectedValueOnce(new Error('temporary database failure'))
      .mockResolvedValueOnce([]);

    const worker = startNotificationWorker({
      intervalMs: 1000,
      runOnce,
      logger,
      unrefTimer: false,
    });

    await flushMicrotasks();

    expect(logger.error).toHaveBeenCalledWith(
      'notification.worker.run_failed',
      expect.objectContaining({ message: 'temporary database failure' })
    );

    const failedMetrics = workerMetrics.getNotificationWorkerMetrics();
    expect(failedMetrics.lastRunStatus).toBe('error');
    expect(failedMetrics.lastError).toBe('temporary database failure');
    expect(failedMetrics.consecutiveFailures).toBe(1);
    expect(failedMetrics.totalRuns).toBe(1);

    jest.advanceTimersByTime(1000);
    await flushMicrotasks();

    expect(runOnce).toHaveBeenCalledTimes(2);
    expect(workerMetrics.getNotificationWorkerMetrics().consecutiveFailures).toBe(0);

    await worker.stop();
  });

  test('persists worker startup, run, and shutdown heartbeats', async () => {
    const logger = { log: jest.fn(), error: jest.fn() };
    const runOnce = jest.fn().mockResolvedValue([
      { status: 'sent', notificationId: 1 },
    ]);

    const worker = startNotificationWorker({
      intervalMs: 1000,
      runOnce,
      logger,
      unrefTimer: false,
    });

    await flushMicrotasks();

    expect(workerHeartbeat.persistNotificationWorkerMetrics).toHaveBeenCalled();
    const successfulSnapshot = workerHeartbeat.persistNotificationWorkerMetrics.mock.calls
      .map(([metrics]) => metrics)
      .find((metrics) => metrics.lastRunStatus === 'success');
    expect(successfulSnapshot).toBeDefined();
    expect(successfulSnapshot.status).toBe('running');
    expect(successfulSnapshot.totalSent).toBe(1);

    await worker.stop();

    const snapshots = workerHeartbeat.persistNotificationWorkerMetrics.mock.calls
      .map(([metrics]) => metrics);
    expect(snapshots[snapshots.length - 1].status).toBe('stopped');
  });

  test('records successful batch metrics', async () => {
    const logger = { log: jest.fn(), error: jest.fn() };
    const runOnce = jest.fn().mockResolvedValue([
      { status: 'sent', notificationId: 1 },
      { status: 'queued', notificationId: 2, attempts: 1 },
      { status: 'failed', notificationId: 3, attempts: 3 },
      { status: 'skipped', notificationId: 4 },
    ]);

    const worker = startNotificationWorker({
      intervalMs: 1000,
      runOnce,
      logger,
      unrefTimer: false,
    });

    await flushMicrotasks();

    const metrics = workerMetrics.getNotificationWorkerMetrics();
    expect(metrics.lastRunStatus).toBe('success');
    expect(metrics.lastRunProcessed).toBe(4);
    expect(metrics.lastRunSummary).toEqual({
      sent: 1,
      queued: 1,
      failed: 1,
      skipped: 1,
    });
    expect(metrics.totalRuns).toBe(1);
    expect(metrics.totalProcessed).toBe(4);
    expect(metrics.totalSent).toBe(1);
    expect(metrics.totalQueued).toBe(1);
    expect(metrics.totalFailed).toBe(1);
    expect(metrics.totalSkipped).toBe(1);
    expect(metrics.lastRunDurationMs).toEqual(expect.any(Number));

    await worker.stop();
  });
});
