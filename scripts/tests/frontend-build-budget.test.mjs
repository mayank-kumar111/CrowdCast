import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { inspectBuild, budgetResults, budgets } from '../check-frontend-build.mjs';

function fixture(t, html = '<script type="module" src="/assets/main.js"></script><link rel="modulepreload" href="/assets/shared.js"><link rel="stylesheet" href="/assets/main.css"><link rel="modulepreload" href="/assets/shared.js">') {
  const dir = mkdtempSync(path.join(tmpdir(), 'crowdcast-build-budget-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'index.html'), html);
  const entries = { 'main.js': 'main'.repeat(100), 'shared.js': 'shared'.repeat(50), 'lazy.js': 'lazy'.repeat(300), 'main.css': 'body{color:blue}' };
  for (const [name, content] of Object.entries(entries)) writeFileSync(path.join(dir, 'assets', name), content);
  return { dir, size: name => gzipSync(entries[name]).length };
}

test('counts unique initial modulepreloads and styles separately from lazy JS', t => {
  const { dir, size } = fixture(t);
  assert.deepEqual(inspectBuild(dir), {
    initialJS: size('main.js') + size('shared.js'),
    initialCSS: size('main.css'),
    singleJS: Math.max(...['main.js', 'shared.js', 'lazy.js'].map(size)),
    totalJS: size('main.js') + size('shared.js') + size('lazy.js'),
    jsCount: 3,
  });
});

test('inclusive budgets fail closed for regressions and missing metrics', () => {
  assert.ok(budgetResults(budgets).every(result => result.pass));
  for (const key of Object.keys(budgets)) {
    assert.equal(budgetResults({ ...budgets, [key]: budgets[key] + 1 }).filter(result => !result.pass).length, 1);
    assert.equal(budgetResults({ ...budgets, [key]: undefined }).filter(result => !result.pass).length, 1);
  }
});

test('fails on missing initial JS, missing reference or remote executable assets', t => {
  for (const html of ['', '<script src="/assets/missing.js"></script>', '<script src="https://other.example/code.js"></script>']) {
    assert.throws(() => inspectBuild(fixture(t, html || '<p>empty</p>').dir));
  }
});

test('fails on published source maps and invalid asset inventory', t => {
  const a = fixture(t);
  writeFileSync(path.join(a.dir, 'assets', 'main.js.map'), '{}');
  assert.throws(() => inspectBuild(a.dir));
  const rootMap = fixture(t);
  writeFileSync(path.join(rootMap.dir, 'public.js.map'), '{}');
  assert.throws(() => inspectBuild(rootMap.dir));
  const b = fixture(t);
  mkdirSync(path.join(b.dir, 'assets', 'subdirectory'));
  assert.throws(() => inspectBuild(b.dir));
});

test('refuses linked artifacts without reading them', t => {
  const { dir } = fixture(t);
  if (process.platform === 'win32') symlinkSync(dir, path.join(dir, 'assets', 'linked'), 'junction');
  else symlinkSync(path.join(dir, 'index.html'), path.join(dir, 'assets', 'linked.js'));
  assert.throws(() => inspectBuild(dir));
});

test('missing or empty build fails without reporting a zero-sized success', t => {
  const { dir } = fixture(t);
  assert.throws(() => inspectBuild(path.join(dir, 'missing')));
  writeFileSync(path.join(dir, 'assets', 'main.js'), '');
  assert.throws(() => inspectBuild(dir));
});
