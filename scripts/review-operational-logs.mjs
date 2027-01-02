import { open, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_LINE_BYTES = 64 * 1024;
const SLOW_MS = 1000;
const duration = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function reviewLogs(input) {
  const counts = {
    http: { completed: 0, aborted: 0, informational: 0, success: 0, redirect: 0, clientError: 0, serverError: 0, slow: 0 },
    database: { ok: 0, unavailable: 0, slow: 0 },
    ml: { responseReceived: 0, unavailable: 0, failed: 0, slow: 0 },
    worker: { batches: 0, heartbeatFailed: 0, runFailed: 0, shutdownFailed: 0 },
  };
  let observed = 0, ignored = 0, malformed = 0;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (Buffer.byteLength(line) > MAX_LINE_BYTES) { malformed++; continue; }
    let entry;
    try { entry = JSON.parse(line); } catch { ignored++; continue; }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { ignored++; continue; }
    const validDuration = duration(entry.durationMs);
    const slow = validDuration && entry.durationMs >= SLOW_MS;
    switch (entry.event) {
      case 'http.request_completed': {
        if (!validDuration || !Number.isInteger(entry.statusCode) || entry.statusCode < 100 || entry.statusCode > 599) { malformed++; continue; }
        counts.http.completed++;
        const key = ['informational', 'success', 'redirect', 'clientError', 'serverError'][Math.floor(entry.statusCode / 100) - 1];
        counts.http[key]++;
        if (slow) counts.http.slow++;
        break;
      }
      case 'http.request_aborted':
        if (!validDuration) { malformed++; continue; }
        counts.http.aborted++;
        break;
      case 'api.readiness.database_ok':
      case 'api.readiness.database_unavailable':
        // Older failure events did not include duration.
        if (!validDuration && !(entry.event.endsWith('unavailable') && entry.durationMs === undefined)) { malformed++; continue; }
        counts.database[entry.event.endsWith('unavailable') ? 'unavailable' : 'ok']++;
        if (slow) counts.database.slow++;
        break;
      case 'ml.request_completed':
        if (!validDuration || !['prediction', 'peak_periods'].includes(entry.operation) ||
            !['response_received', 'unavailable', 'failed'].includes(entry.outcome)) { malformed++; continue; }
        counts.ml[entry.outcome === 'response_received' ? 'responseReceived' : entry.outcome]++;
        if (slow) counts.ml.slow++;
        break;
      case 'notification.worker.batch_completed': counts.worker.batches++; break;
      case 'notification.worker.heartbeat_failed': counts.worker.heartbeatFailed++; break;
      case 'notification.worker.run_failed': counts.worker.runFailed++; break;
      case 'notification.worker.shutdown_failed': counts.worker.shutdownFailed++; break;
      default: ignored++; continue;
    }
    observed++;
  }
  const flags = [];
  if (counts.http.serverError || counts.http.aborted) flags.push('HTTP_FAILURE_OR_ABORT');
  if (counts.http.slow || counts.database.slow || counts.ml.slow) flags.push('SLOW_OBSERVATION');
  if (counts.database.unavailable) flags.push('DATABASE_UNAVAILABLE');
  if (counts.ml.unavailable || counts.ml.failed) flags.push('ML_REQUEST_FAILURE');
  if (counts.worker.heartbeatFailed || counts.worker.runFailed || counts.worker.shutdownFailed) flags.push('WORKER_FAILURE');
  const status = !observed || malformed ? 'INCOMPLETE' : flags.length ? 'REVIEW_REQUIRED' : 'NO_FLAGGED_OBSERVATIONS';
  return { status, observed, ignored, malformed, slowThresholdMs: SLOW_MS, counts, flags };
}

async function main(args) {
  if (args.length !== 1 || args[0].startsWith('-')) throw new Error('invalid arguments');
  if (!(await stat(args[0])).isFile()) throw new Error('invalid file');
  const file = await open(args[0], 'r');
  let data;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('invalid file');
    // Bounded even if the file grows while reading.
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_BYTES || bytesRead !== stat.size || (await file.stat()).size !== stat.size) throw new Error('file changed');
    data = buffer.subarray(0, bytesRead).toString('utf8');
  } finally { await file.close(); }
  const report = reviewLogs(data);
  console.log(JSON.stringify(report, null, 2));
  return report.status === 'INCOMPLETE' ? 2 : report.status === 'REVIEW_REQUIRED' ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(() => {
    console.error('INCOMPLETE | Provide one stable local log file (maximum 16 MiB). No raw evidence printed.');
    process.exitCode = 2;
  });
}
