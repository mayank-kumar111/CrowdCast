import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const KiB = 1024;
// Budget headroom above the Module 14 production build, not measured latency.
export const budgets = Object.freeze({
  initialJS: 175 * KiB,
  initialCSS: 24 * KiB,
  singleJS: 180 * KiB,
  totalJS: 450 * KiB,
});

function requireDirectory(dir) {
  if (!lstatSync(dir).isDirectory()) throw new Error('Build directory unavailable');
}
function readArtifact(file, limit = 4 * 1024 * KiB) {
  const info = lstatSync(file);
  if (!info.isFile() || info.size < 1 || info.size > limit) throw new Error('Invalid build artifact');
  return readFileSync(file);
}

// Read only generated Vite artifacts, never .env, logs, network or source code.
export function inspectBuild(dist) {
  dist = path.resolve(dist);
  requireDirectory(dist);
  if (readdirSync(dist).some(name => name.toLowerCase().endsWith('.map'))) throw new Error('Public source map found');
  const assets = path.join(dist, 'assets');
  requireDirectory(assets);
  const html = readArtifact(path.join(dist, 'index.html'), 128 * KiB).toString('utf8');
  const files = new Map();
  for (const entry of readdirSync(assets, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-zA-Z0-9_.-]+$/.test(entry.name)) throw new Error('Invalid asset inventory');
    if (entry.name.toLowerCase().endsWith('.map')) throw new Error('Public source map found');
    if (/\.(?:js|css)$/.test(entry.name)) {
      files.set(entry.name, gzipSync(readArtifact(path.join(assets, entry.name))).length);
    }
  }
  // Vite emits quoted absolute paths. Count module scripts, modulepreloads and
  // stylesheets referenced in built HTML; dynamic imports remain lazy.
  const initial = new Set();
  for (const tag of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const attributes = new Map([...tag[0].matchAll(/\b([\w-]+)\s*=\s*["']([^"']*)["']/g)].map(m => [m[1].toLowerCase(), m[2]]));
    const script = tag[1].toLowerCase() === 'script';
    const relevant = script || ['modulepreload', 'stylesheet'].includes(attributes.get('rel'));
    if (!relevant) continue;
    const url = attributes.get(script ? 'src' : 'href');
    const match = /^\/assets\/([a-zA-Z0-9_.-]+\.(?:js|css))$/.exec(url || '');
    if (!match || !files.has(match[1])) throw new Error('Unexpected initial asset reference');
    initial.add(match[1]);
  }
  const js = [...files].filter(([name]) => name.endsWith('.js'));
  if (!js.length || ![...initial].some(name => name.endsWith('.js'))) throw new Error('No initial JavaScript');
  const sum = pairs => pairs.reduce((total, [, size]) => total + size, 0);
  return {
    initialJS: sum(js.filter(([name]) => initial.has(name))),
    initialCSS: sum([...files].filter(([name]) => name.endsWith('.css') && initial.has(name))),
    singleJS: Math.max(...js.map(([, size]) => size)),
    totalJS: sum(js),
    jsCount: js.length,
  };
}

export function budgetResults(measurements) {
  return Object.entries(budgets).map(([key, limit]) => ({
    key, limit, bytes: measurements[key],
    pass: Number.isSafeInteger(measurements[key]) && measurements[key] >= 0 && measurements[key] <= limit,
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('No arguments accepted');
    const result = inspectBuild(fileURLToPath(new URL('../client/dist/', import.meta.url)));
    const checks = budgetResults(result);
    for (const { key, bytes, limit, pass } of checks) {
      console.log(`${pass ? 'PASS' : 'FAIL'} | ${key} | ${(bytes / KiB).toFixed(1)} / ${limit / KiB} KiB gzip`);
    }
    console.log('JavaScript chunks: ' + result.jsCount);
    if (checks.some(check => !check.pass)) process.exitCode = 1;
  } catch {
    console.error('FAIL | Frontend artifact inventory or source references invalid; rebuild locally.');
    process.exitCode = 1;
  }
}
