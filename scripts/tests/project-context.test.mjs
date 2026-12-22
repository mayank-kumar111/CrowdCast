import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildContext, summarizeStatus } from '../project-context.mjs';

function fixture(t, state = '# Project state\nNext: fixture milestone\n') {
  const root = mkdtempSync(path.join(tmpdir(), 'crowdcast-context-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'feature/test-context');
  git('config', 'commit.gpgsign', 'false');
  mkdirSync(path.join(root, '.git', 'empty-hooks'));
  git('config', 'core.hooksPath', path.join(root, '.git', 'empty-hooks'));
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  mkdirSync(path.join(root, 'docs'));
  mkdirSync(path.join(root, 'server'));
  if (state !== null) writeFileSync(path.join(root, 'docs/PROJECT_STATE.md'), state);
  writeFileSync(path.join(root, 'server/index.js'), 'original');
  writeFileSync(path.join(root, 'server/secret.json'), '{}');
  git('add', '.');
  git('commit', '-m', 'DO_NOT_PRINT_SUBJECT');
  return {root, git};
}

test('shows committed state, hash and tracked filenames without exposing source, credentials or untracked names', t => {
  const {root, git} = fixture(t);
  writeFileSync(path.join(root, 'server/index.js'), 'DO_NOT_PRINT_SOURCE');
  writeFileSync(path.join(root, 'server/secret.json'), 'DO_NOT_PRINT_SECRET');
  writeFileSync(path.join(root, 'DO_NOT_PRINT_UNTRACKED.env'), 'DO_NOT_PRINT_VALUE');
  writeFileSync(path.join(root, 'docs/PROJECT_STATE.md'), 'DO_NOT_PRINT_DIRTY_STATE');
  git('remote', 'add', 'origin', 'https://example.invalid/DO_NOT_PRINT_REMOTE');
  const before = git('status', '--porcelain=v1');
  const report = buildContext(root);
  assert.match(report, /Branch: feature\/test-context/);
  assert.match(report, new RegExp('HEAD: ' + git('rev-parse', '--short=12', 'HEAD')));
  assert.match(report, /Next: fixture milestone/);
  assert.match(report, /server\/index\.js/);
  assert.match(report, /Tracked changes: 3/);
  assert.match(report, /Withheld\/extra tracked paths: 1/);
  assert.match(report, /Untracked entries \(names omitted\): 1/);
  assert.doesNotMatch(report, /DO_NOT_PRINT|server\/secret\.json|fixture@example/);
  assert.equal(git('status', '--porcelain=v1'), before);
});

test('handles detached HEAD and missing committed state', t => {
  const {root, git} = fixture(t, null);
  git('checkout', '--detach', 'HEAD');
  const report = buildContext(root);
  assert.match(report, /detached HEAD/);
  assert.match(report, /No committed project state found/);
  assert.match(report, /Tracked changes: 0/);
});

test('limits paths and withholds sensitive and nonstandard names', () => {
  const raw = [...Array.from({length:40}, (_,i) => ' M server/file-' + i + '.js'),
    ' M server/.env', ' M server/password.json', ' M other/private.pem',
    ' M server/bad\nname.js', '?? untracked-secret.env'].join('\0');
  const result = summarizeStatus(raw);
  assert.equal(result.tracked.length, 25);
  assert.equal(result.withheld, 19);
  assert.equal(result.untracked, 1);
  assert.ok(result.tracked.every(x => /server\/file-/.test(x)));
});

test('omits an oversized state file rather than dumping it', t => {
  const {root} = fixture(t, 'x'.repeat(5000));
  const report = buildContext(root);
  assert.match(report, /Project state exceeds 4096 bytes/);
  assert.doesNotMatch(report, /x{100}/);
});

test('fails without dumping Git error output outside a repository', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'crowdcast-no-git-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  assert.throws(() => buildContext(root), {message:'Git metadata unavailable. Run from a committed CrowdCast checkout.'});
});
