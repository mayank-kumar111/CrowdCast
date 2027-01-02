import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { reviewLogs } from '../review-operational-logs.mjs';

const require = createRequire(import.meta.url);
const { requestLogger } = require('../../server/src/middleware/requestLogger');
const ml = require('../../server/src/services/mlPredictionService');
const logger = require('../../server/src/utils/logger');
const lines = (...events) => events.map(event => JSON.stringify(event)).join('\n');

test('aggregates fixed observations, separate failures, aborts and slow durations', () => {
  const report = reviewLogs(lines(
    { event: 'http.request_completed', statusCode: 200, durationMs: 1000 },
    { event: 'http.request_completed', statusCode: 404, durationMs: 3 },
    { event: 'http.request_completed', statusCode: 503, durationMs: 2 },
    { event: 'http.request_aborted', durationMs: 1 },
    { event: 'api.readiness.database_ok', durationMs: 2 },
    { event: 'api.readiness.database_unavailable' },
    { event: 'ml.request_completed', operation: 'prediction', outcome: 'response_received', durationMs: 5 },
    { event: 'ml.request_completed', operation: 'peak_periods', outcome: 'unavailable', durationMs: 1001 },
    { event: 'notification.worker.batch_completed' },
    { event: 'notification.worker.heartbeat_failed' },
    { event: 'notification.worker.run_failed' },
  ));
  assert.equal(report.status, 'REVIEW_REQUIRED');
  assert.equal(report.observed, 11);
  assert.deepEqual(report.counts.http, { completed: 3, aborted: 1, informational: 0, success: 1, redirect: 0, clientError: 1, serverError: 1, slow: 1 });
  assert.equal(report.counts.database.unavailable, 1);
  assert.equal(report.counts.ml.responseReceived, 1);
  assert.equal(report.counts.ml.slow, 1);
  assert.equal(report.flags.length, 5);
});

test('missing evidence and malformed known events never pass; unknown lines are ignored', () => {
  assert.equal(reviewLogs('startup text\n{}\n').status, 'INCOMPLETE');
  const report = reviewLogs(lines(
    { event: 'http.request_completed', statusCode: '200', durationMs: 1 },
    { event: 'ml.request_completed', operation: 'unknown', outcome: 'response_received', durationMs: 5 },
    { event: 'api.readiness.database_ok', durationMs: -1 },
    { event: 'http.request_aborted', durationMs: 0 },
  ));
  assert.equal(report.status, 'INCOMPLETE');
  assert.equal(report.malformed, 3);
  assert.equal(report.observed, 1);
});

test('no flagged observations is not health assurance; raw fields never appear', () => {
  const report = reviewLogs('unstructured credential-example\n' + lines(
    { event: 'http.request_completed', statusCode: 302, durationMs: 1, route: '/private-identifier', token: 'credential-example' },
  ));
  assert.equal(report.status, 'NO_FLAGGED_OBSERVATIONS');
  assert.equal(report.ignored, 1);
  assert.equal(report.counts.http.redirect, 1);
  assert.doesNotMatch(JSON.stringify(report), /credential-example|private-identifier/);
});

test('CLI exit states, oversized input, and error output never echo path or evidence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crowdcast-observability-'));
  const path = join(dir, 'private-file.jsonl');
  const run = filename => spawnSync(process.execPath, [fileURLToPath(new URL('../review-operational-logs.mjs', import.meta.url)), filename], { encoding: 'utf8' });
  try {
    for (const [status, event] of [
      [0, { event: 'http.request_completed', statusCode: 200, durationMs: 1 }],
      [1, { event: 'http.request_aborted', durationMs: 2 }],
      [2, { event: 'http.request_completed', statusCode: 200 }],
    ]) {
      writeFileSync(path, lines({ ...event, secret: 'private-marker' }));
      const r = run(path);
      assert.equal(r.status, status);
      assert.doesNotMatch(r.stdout + r.stderr, /private-marker|private-file/);
    }
    writeFileSync(path, Buffer.alloc(16 * 1024 * 1024 + 1));
    assert.equal(run(path).status, 2);
    rmSync(path);
    const r = run(path);
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.stderr, /private-file/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('HTTP completion and premature close are mutually exclusive; abort carries no raw path', t => {
  const events = [];
  for (const level of ['info', 'warn', 'error']) t.mock.method(logger, level, (event, fields) => events.push({ event, fields }));
  function response() {
    const res = new EventEmitter();
    res.setHeader = () => {};
    res.statusCode = 200;
    return res;
  }
  const req = { method: 'GET', url: '/private-marker' };
  const first = response();
  requestLogger(req, first, () => {});
  first.emit('finish');
  first.emit('close');
  const second = response();
  requestLogger(req, second, () => {});
  second.emit('close');
  second.emit('close');
  assert.deepEqual(events.map(x => x.event), ['http.request_completed', 'http.request_aborted']);
  assert.deepEqual(Object.keys(events[1].fields).sort(), ['durationMs', 'requestId']);
  assert.doesNotMatch(JSON.stringify(events), /private-marker/);
});

test('ML observations preserve response, error and scope-check contracts without raw data', async t => {
  const events = [];
  for (const level of ['info', 'warn']) t.mock.method(logger, level, (event, fields) => events.push({ event, fields }));
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ location_id: 'private-location' }) }));
  assert.deepEqual(await ml.requestPrediction({ location_id: 'private-location' }), { location_id: 'private-location' });
  await assert.rejects(ml.requestPeakPeriods({ locationId: 'other-private-location' }), { statusCode: 503 });
  fetch.mock.mockImplementation(async () => ({ ok: false, status: 400 }));
  await assert.rejects(ml.requestPrediction({}), { statusCode: 502 });
  assert.deepEqual(events.map(x => [x.fields.operation, x.fields.outcome]), [
    ['prediction', 'response_received'], ['peak_periods', 'unavailable'], ['prediction', 'failed'],
  ]);
  assert.ok(events.every(x => x.event === 'ml.request_completed' && x.fields.durationMs >= 0));
  assert.doesNotMatch(JSON.stringify(events), /private-location/);
});

test('ML logging failure does not replace an existing response or error', async t => {
  for (const level of ['info', 'warn']) t.mock.method(logger, level, () => { throw new Error('logging failure'); });
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({}) }));
  assert.deepEqual(await ml.requestPrediction({}), {});
  fetch.mock.mockImplementation(async () => ({ ok: false, status: 503 }));
  await assert.rejects(ml.requestPrediction({}), { statusCode: 503 });
});
