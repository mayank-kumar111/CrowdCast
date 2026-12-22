'use strict';

// Separate process, not embedded in the web or notification worker.
if (require.main === module) require('dotenv').config();
const { pool } = require('../db/pool');
const { withOperationalTransaction } = require('../db/transaction');
const { operationalScope } = require('../db/locationScope');
const { captureSnapshot } = require('../services/forecastSnapshotService');
const logger = require('../utils/logger');

function boundedInteger(value, fallback, min, max) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback;
}

function schedulerConfig(env = process.env) {
  return {
    enabled: env.FORECAST_SCHEDULER_ENABLED === 'true' && env.NODE_ENV !== 'test',
    intervalMs: boundedInteger(env.FORECAST_SCHEDULER_INTERVAL_MS, 300000, 60000, 3600000),
    leadMinutes: boundedInteger(env.FORECAST_SCHEDULER_LEAD_MINUTES, 60, 5, 1440),
    batchSize: boundedInteger(env.FORECAST_SCHEDULER_BATCH_SIZE, 10, 1, 20),
  };
}

async function selectDueSlots({ db = pool, leadMinutes, batchSize } = {}) {
  const lead = boundedInteger(leadMinutes, 60, 5, 1440);
  const limit = boundedInteger(batchSize, 10, 1, 20);
  return withOperationalTransaction(null, async (client, scope) => {
    const { rows } = await client.query(
      `SELECT s.id FROM slots s JOIN locations l ON l.id = s.location_id
        WHERE s.location_id = ${operationalScope(1)} AND l.slug = 'science-express' AND l.status = 'legacy'
          AND s.status <> 'closed'
          AND ((s.date+s.start_time) AT TIME ZONE 'UTC') > clock_timestamp() + INTERVAL '1 minute'
          AND ((s.date+s.start_time) AT TIME ZONE 'UTC') <= clock_timestamp() + make_interval(mins => $2::int)
          AND NOT EXISTS (SELECT 1 FROM forecast_snapshots f WHERE f.location_id=s.location_id AND f.slot_id=s.id)
          AND NOT EXISTS (SELECT 1 FROM bookings b JOIN visit_events e ON e.booking_id=b.id AND e.location_id=b.location_id
            WHERE b.slot_id=s.id AND b.location_id=s.location_id AND e.event_type='entry')
        ORDER BY s.date,s.start_time,s.id LIMIT $3`,
      [scope, lead, limit]);
    return { scope, rows };
  }, db);
}

async function runForecastBatch({ select = selectDueSlots, capture = captureSnapshot, config = schedulerConfig() } = {}) {
  const { scope, rows } = await select(config);
  const summary = { selected: rows.length, captured: 0, skipped: 0, deferred: 0 };
  for (const row of rows) {
    try {
      // Each call rechecks scope, clock, provenance and absence of entry scans.
      // Existing unique key makes publication idempotent even across processes.
      await capture(row.id, scope);
      summary.captured++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 409) summary.skipped++;
      else {
        // Stop on upstream/database failure; next interval may retry. No fallback
        // estimate, no tight loop, and no exception text in logs.
        summary.deferred = rows.length - summary.captured - summary.skipped;
        break;
      }
    }
  }
  return summary;
}

function startForecastScheduler({ config = schedulerConfig(), run = runForecastBatch, log = logger } = {}) {
  if (!config.enabled) return null;
  let stopped = false;
  let timer;
  let active = Promise.resolve();
  const tick = () => {
    if (stopped) return;
    active = Promise.resolve().then(() => run({ config }))
      .then(summary => log.info('forecast.scheduler.batch', summary))
      .catch(() => log.warn('forecast.scheduler.batch_failed', { retryNextInterval: true }))
      .finally(() => { if (!stopped) timer = setTimeout(tick, config.intervalMs); });
  };
  tick();
  return { stop: async () => { stopped = true; clearTimeout(timer); await active; } };
}

if (require.main === module) {
  const worker = startForecastScheduler();
  if (!worker) {
    logger.info('forecast.scheduler.disabled');
    void pool.end();
  } else {
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      try { await worker.stop(); await pool.end(); }
      catch { process.exitCode = 1; }
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  }
}

module.exports = { schedulerConfig, selectDueSlots, runForecastBatch, startForecastScheduler };
