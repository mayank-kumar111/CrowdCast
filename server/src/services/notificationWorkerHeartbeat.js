'use strict';

const { pool } = require('../db/pool');
const { locationScope } = require('../db/locationScope');

const WORKER_NAME = 'notification';
const DEFAULT_STALE_AFTER_MS = 120000;

function resolveStaleAfterMs(value) {
  const configured = value ?? process.env.NOTIFICATION_WORKER_STALE_AFTER_MS;
  const parsed = Number(configured);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_STALE_AFTER_MS;
}

/**
 * Persist a snapshot produced by notificationWorkerMetrics.
 * Errors intentionally propagate so callers/tests can decide how to handle a
 * temporarily unavailable database; the worker catches and logs these errors
 * without terminating notification processing.
 */
async function persistNotificationWorkerMetrics(metrics, db = pool) {
  await db.query(
    `INSERT INTO notification_worker_heartbeat (
       worker_name, status, process_id, started_at, stopped_at, heartbeat_at,
       last_run_at, last_run_status, last_run_duration_ms, last_run_processed,
       last_run_summary, consecutive_failures, total_runs, total_processed,
       total_sent, total_queued, total_failed, total_skipped, interval_ms, updated_at
     )
     VALUES (
       $1, $2, $3, $4, $5, NOW(), $6, $7, $8, $9,
       $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW()
     )
     ON CONFLICT (worker_name) DO UPDATE SET
       status = EXCLUDED.status,
       process_id = EXCLUDED.process_id,
       started_at = EXCLUDED.started_at,
       stopped_at = EXCLUDED.stopped_at,
       heartbeat_at = NOW(),
       last_run_at = EXCLUDED.last_run_at,
       last_run_status = EXCLUDED.last_run_status,
       last_run_duration_ms = EXCLUDED.last_run_duration_ms,
       last_run_processed = EXCLUDED.last_run_processed,
       last_run_summary = EXCLUDED.last_run_summary,
       consecutive_failures = EXCLUDED.consecutive_failures,
       total_runs = EXCLUDED.total_runs,
       total_processed = EXCLUDED.total_processed,
       total_sent = EXCLUDED.total_sent,
       total_queued = EXCLUDED.total_queued,
       total_failed = EXCLUDED.total_failed,
       total_skipped = EXCLUDED.total_skipped,
       interval_ms = EXCLUDED.interval_ms,
       updated_at = NOW()`,
    [
      WORKER_NAME,
      metrics.status,
      metrics.processId,
      metrics.startedAt,
      metrics.stoppedAt,
      metrics.lastRunAt,
      metrics.lastRunStatus,
      metrics.lastRunDurationMs,
      metrics.lastRunProcessed || 0,
      metrics.lastRunSummary || {},
      metrics.consecutiveFailures || 0,
      metrics.totalRuns || 0,
      metrics.totalProcessed || 0,
      metrics.totalSent || 0,
      metrics.totalQueued || 0,
      metrics.totalFailed || 0,
      metrics.totalSkipped || 0,
      metrics.intervalMs,
    ]
  );
}

async function getNotificationWorkerHealth(db = pool, options = {}) {
  const staleAfterMs = resolveStaleAfterMs(options.staleAfterMs);
  const now = options.now ?? Date.now();
  const { rows } = await db.query(
    `SELECT worker_name, status, process_id, started_at, stopped_at, heartbeat_at,
            last_run_at, last_run_status, last_run_duration_ms, last_run_processed,
            last_run_summary, consecutive_failures, total_runs, total_processed,
            total_sent, total_queued, total_failed, total_skipped, interval_ms
       FROM notification_worker_heartbeat
      WHERE worker_name = $1 AND EXISTS (
        SELECT 1 FROM locations WHERE id = ${locationScope(2)}
          AND slug = 'science-express' AND status = 'legacy'
      )`,
    [WORKER_NAME, options.locationId ?? null]
  );

  if (!rows.length) {
    return {
      workerName: WORKER_NAME,
      status: 'unknown',
      reportedStatus: null,
      stale: true,
      heartbeatAt: null,
      heartbeatAgeMs: null,
      staleAfterMs,
      processId: null,
      startedAt: null,
      stoppedAt: null,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunDurationMs: null,
      lastRunProcessed: 0,
      lastRunSummary: {},
      consecutiveFailures: 0,
      totalRuns: 0,
      totalProcessed: 0,
      totalSent: 0,
      totalQueued: 0,
      totalFailed: 0,
      totalSkipped: 0,
      intervalMs: null,
    };
  }

  const row = rows[0];
  const heartbeatTimestamp = new Date(row.heartbeat_at).getTime();
  const heartbeatAgeMs = Number.isFinite(heartbeatTimestamp)
    ? Math.max(0, now - heartbeatTimestamp)
    : null;
  const stale = heartbeatAgeMs === null || heartbeatAgeMs > staleAfterMs;
  const status = stale && row.status !== 'stopped' ? 'stale' : row.status;
  const asNumber = (value) => Number(value) || 0;

  return {
    workerName: row.worker_name,
    status,
    reportedStatus: row.status,
    stale,
    heartbeatAt: row.heartbeat_at,
    heartbeatAgeMs,
    staleAfterMs,
    processId: row.process_id == null ? null : asNumber(row.process_id),
    startedAt: row.started_at,
    stoppedAt: row.stopped_at,
    lastRunAt: row.last_run_at,
    lastRunStatus: row.last_run_status,
    lastRunDurationMs: row.last_run_duration_ms == null ? null : asNumber(row.last_run_duration_ms),
    lastRunProcessed: asNumber(row.last_run_processed),
    lastRunSummary: row.last_run_summary || {},
    consecutiveFailures: asNumber(row.consecutive_failures),
    totalRuns: asNumber(row.total_runs),
    totalProcessed: asNumber(row.total_processed),
    totalSent: asNumber(row.total_sent),
    totalQueued: asNumber(row.total_queued),
    totalFailed: asNumber(row.total_failed),
    totalSkipped: asNumber(row.total_skipped),
    intervalMs: row.interval_ms == null ? null : asNumber(row.interval_ms),
  };
}

module.exports = {
  WORKER_NAME,
  DEFAULT_STALE_AFTER_MS,
  persistNotificationWorkerMetrics,
  getNotificationWorkerHealth,
};
