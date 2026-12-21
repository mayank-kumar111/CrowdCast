'use strict';

const { pool } = require('../db/pool');
const {
  getNotificationRuntimeConfig,
  processQueuedNotifications,
} = require('../services/notificationDeliveryService');
const workerMetrics = require('../services/notificationWorkerMetrics');
const { persistNotificationWorkerMetrics } = require('../services/notificationWorkerHeartbeat');
const structuredLogger = require('../utils/logger');

function shouldStartEmbeddedNotificationWorker() {
  if (process.env.NOTIFICATION_WORKER_ENABLED === 'true') return true;
  if (process.env.NOTIFICATION_WORKER_ENABLED === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

async function runNotificationWorkerOnce({
  db = pool,
  sendFn,
  logger = structuredLogger,
} = {}) {
  const startedAt = Date.now();
  const config = getNotificationRuntimeConfig();
  const results = await processQueuedNotifications({
    db,
    sendFn,
    batchSize: config.batchSize,
    maxAttempts: config.maxAttempts,
  });

  if (results.length) {
    const summary = results.reduce((acc, result) => {
      acc[result.status] = (acc[result.status] || 0) + 1;
      return acc;
    }, {});

    logger.log('notification.worker.batch_completed', {
      processed: results.length,
      ...summary,
      durationMs: Date.now() - startedAt,
    });
  }

  return results;
}

function startNotificationWorker({
  intervalMs = Number(process.env.NOTIFICATION_WORKER_INTERVAL_MS) || 15000,
  runOnce = runNotificationWorkerOnce,
  logger = structuredLogger,
  unrefTimer = true,
} = {}) {
  if (process.env.NODE_ENV === 'test') return null;

  const configuredInterval = Number(intervalMs);
  // Node's timer silently falls back to 1ms for values outside this range.
  const interval = Number.isSafeInteger(configuredInterval)
    && configuredInterval >= 1 && configuredInterval <= 2147483647
    ? configuredInterval : 15000;
  workerMetrics.markWorkerStarted(interval);

  let stopped = false;
  let running = false;
  let activeRun = Promise.resolve();

  const persistWorkerState = async () => {
    try {
      await persistNotificationWorkerMetrics(workerMetrics.getNotificationWorkerMetrics(), pool);
    } catch (error) {
      // Monitoring must never take down notification delivery. If PostgreSQL
      // is unavailable, the next successful worker cycle will refresh the heartbeat.
      logger.error('notification.worker.heartbeat_failed', {
        message: error.message,
      });
    }
  };

  const run = () => {
    if (stopped || running) return activeRun;

    running = true;
    workerMetrics.recordRunStarted();
    const startedAt = Date.now();

    activeRun = Promise.resolve()
      .then(async () => {
        await persistWorkerState();
        return runOnce();
      })
      .then(async (results) => {
        workerMetrics.recordRunCompleted(results, Date.now() - startedAt);
        await persistWorkerState();
        return results;
      })
      .catch(async (error) => {
        workerMetrics.recordRunFailed(error, Date.now() - startedAt);
        logger.error('notification.worker.run_failed', {
          message: error.message,
          durationMs: Date.now() - startedAt,
        });
        await persistWorkerState();
        return [];
      })
      .finally(() => {
        running = false;
      });

    return activeRun;
  };

  run();

  const timer = setInterval(() => {
    run();
  }, interval);

  if (unrefTimer) {
    timer.unref();
  }

  logger.log('notification.worker.started', { intervalMs: interval });

  return {
    stop: async () => {
      if (stopped) {
        return activeRun;
      }

      stopped = true;
      workerMetrics.markWorkerStopping();
      clearInterval(timer);
      await activeRun;
      workerMetrics.markWorkerStopped();
      await persistWorkerState();
      logger.log('notification.worker.stopped');
    },
  };
}

if (require.main === module) {
  const worker = startNotificationWorker({ unrefTimer: false });
  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    structuredLogger.info('notification.worker.shutdown_requested', { signal });

    try {
      await worker?.stop();
      await pool.end();
      process.exit(0);
    } catch (error) {
      structuredLogger.error('notification.worker.shutdown_failed', {
        signal,
        message: error.message,
      });
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

module.exports = {
  shouldStartEmbeddedNotificationWorker,
  runNotificationWorkerOnce,
  startNotificationWorker,
};
