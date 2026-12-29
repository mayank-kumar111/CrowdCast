import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { registerOfflineWorker } from '../src/utils/pwa.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const origin = 'https://venue.example';
const offline = origin + '/offline.html';
const html = read('../public/offline.html');
const staticResponse = () => new Response(html, { headers: { 'content-type': 'text/html' } });

function worker(network = async () => staticResponse(), keys = []) {
  const handlers = {};
  const writes = [];
  const deleted = [];
  const calls = [];
  const entries = new Map();
  const cache = {
    put: async (url, response) => { writes.push(url); entries.set(url, response); },
    match: async (url) => entries.get(url),
  };
  runInNewContext(read('../public/sw.js'), {
    URL, Response,
    self: { location: { origin }, addEventListener: (name, handler) => { handlers[name] = handler; } },
    fetch: (...args) => { calls.push(args); return network(...args); },
    caches: { open: async () => cache, keys: async () => keys, delete: async (key) => { deleted.push(key); } },
  });
  const dispatch = (name, request) => {
    let result;
    handlers[name]({ request, waitUntil: (p) => { result = p; }, respondWith: (p) => { result = p; } });
    return result;
  };
  return { dispatch, writes, deleted, calls };
}

const nav = (path, method = 'GET', mode = 'navigate') => ({ url: new URL(path, origin).href, method, mode });

test('manifest and packaged icons have valid dimensions; offline page has no scripts or external resources', () => {
  const manifest = JSON.parse(read('../public/manifest.webmanifest'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) {
    const png = readFileSync(new URL('../public' + icon.src, import.meta.url));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(icon.sizes, png.readUInt32BE(16) + 'x' + png.readUInt32BE(20));
  }
  assert.match(read('../index.html'), /rel="manifest" href="\/manifest.webmanifest"/);
  assert.doesNotMatch(html, /<script|<img|<iframe|https?:\/\//i);
  assert.match(html, /No offline actions are queued/);
});

test('install caches only the exact static page and rejects SPA rewrites or failed fetches', async () => {
  const w = worker();
  await w.dispatch('install');
  assert.deepEqual(w.writes, [offline]);
  assert.equal(w.calls[0][1].credentials, 'omit');
  assert.equal(w.calls[0][1].redirect, 'error');
  for (const bad of [new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } }), new Response('', { status: 503 })]) {
    const fail = worker(async () => bad);
    await assert.rejects(fail.dispatch('install'));
    assert.deepEqual(fail.writes, []);
  }
});

test('network navigation is never cached including private ticket URLs, errors are not masked', async () => {
  const w = worker(async () => new Response('not found', { status: 404 }));
  const result = await w.dispatch('fetch', nav('/ticket/private?token=secret'));
  assert.equal(result.status, 404);
  assert.equal(w.calls[0][1].cache, 'no-store');
  assert.deepEqual(w.writes, []);
});

test('offline navigations use only the generic fallback, never store request URLs or private data', async () => {
  const w = worker(async (request) => {
    if (request === offline) return staticResponse();
    throw new Error('offline');
  });
  await w.dispatch('install');
  for (const path of ['/staff/scanner', '/venues/science-express/ticket/private?token=secret']) {
    const response = await w.dispatch('fetch', nav(path));
    assert.equal(await response.clone().text(), html);
  }
  assert.deepEqual(w.writes, [offline]);
  const noCache = worker(async () => { throw new Error('offline'); });
  assert.equal((await noCache.dispatch('fetch', nav('/'))).type, 'error');
});

test('API, cross-origin, non-navigation and mutation requests bypass service worker completely', () => {
  const w = worker();
  for (const request of [nav('/api'), nav('/api/bookings'), nav('/API/ready'), nav('https://api.example/ticket'), nav('/ticket/123', 'POST'), nav('/assets/index.js', 'GET', 'cors')]) {
    assert.equal(w.dispatch('fetch', request), undefined);
  }
  assert.deepEqual(w.calls, []);
});

test('activation deletes only old app-owned offline caches', async () => {
  const w = worker(undefined, ['other-app', 'venuedrishti-offline-v0', 'venuedrishti-offline-v1']);
  await w.dispatch('activate');
  assert.deepEqual(w.deleted, ['venuedrishti-offline-v0']);
});

test('registration is guarded; insecure, development, unsupported and denied registration stays nonfatal', async () => {
  const calls = [];
  const browser = { isSecureContext: true, navigator: { serviceWorker: { register: (...args) => { calls.push(args); } } } };
  assert.equal(await registerOfflineWorker({ production: false, browser }), false);
  assert.equal(await registerOfflineWorker({ production: true, browser: { ...browser, isSecureContext: false } }), false);
  assert.equal(await registerOfflineWorker({ production: true, browser: {} }), false);
  assert.equal(await registerOfflineWorker({ production: true, browser }), true);
  assert.deepEqual(calls, [['/sw.js', { scope: '/' }]]);
  browser.navigator.serviceWorker.register = async () => { throw new Error('denied'); };
  assert.equal(await registerOfflineWorker({ production: true, browser }), false);
});

test('scanner blocks offline write before calling API and mobile layout stacks existing controls', () => {
  const scanner = read('../src/pages/EntryExitScanner.jsx');
  assert.match(scanner, /if \(navigator\.onLine === false\)/);
  assert.ok(scanner.indexOf('navigator.onLine === false') < scanner.indexOf('visitEventsApi.record('));
  assert.match(scanner, /className="scanner-action-grid"/);
  const css = read('../src/styles/mobile-pwa.css');
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*minmax\(0, 1fr\)/);
  assert.match(read('../src/pages/TicketView.jsx'), /marginSize=\{4\}/);
});
