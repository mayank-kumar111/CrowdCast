import test from 'node:test';
import assert from 'node:assert/strict';
import { template, review, CASES } from '../review-local-uat.mjs';

const revision = 'a'.repeat(40);
const full = () => {
  const packet = template(revision);
  for (const [index, key] of CASES.entries()) packet.cases[key] = { status: 'pass', reference: 'EV-' + index };
  return packet;
};

test('all sixteen cases start pending and cannot authorize release', () => {
  const result = review(template(revision), revision);
  assert.equal(CASES.length, 16);
  assert.equal(result.status, 'INCOMPLETE');
  assert.equal(result.counts.pending, 16);
  assert.equal(result.release_authorized, false);
});

test('complete operator assertions are recorded, not independently verified or authorized', () => {
  const result = review(full(), revision);
  assert.deepEqual(result, { status: 'RECORDED_FOR_REVIEW', counts: { pass: 16, fail: 0, blocked: 0, pending: 0 },
    remaining: [], release_authorized: false });
});

test('failure and blocked cases take precedence over pending', () => {
  const packet = template(revision);
  packet.cases.public_discovery = { status: 'fail', reference: 'EV-FAIL' };
  packet.cases.mobile_keyboard = { status: 'blocked', reference: 'EV-DEVICE' };
  const result = review(packet, revision);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.counts.fail, 1);
  assert.equal(result.counts.blocked, 1);
  assert.equal(result.remaining.length, 16);
  assert.equal(result.release_authorized, false);
});

test('stale revision and nonlocal scope are refused', () => {
  assert.throws(() => review(full(), 'b'.repeat(40)));
  const packet = full();
  packet.scope = 'production';
  assert.throws(() => review(packet, revision));
});

test('unknown fields, missing cases and unsupported states fail closed', () => {
  let packet = full();
  packet.release_authorized = true;
  assert.throws(() => review(packet, revision));
  packet = full();
  delete packet.cases.mobile_keyboard;
  assert.throws(() => review(packet, revision));
  packet = full();
  packet.cases.public_discovery.status = 'skip';
  assert.throws(() => review(packet, revision));
  packet = full();
  packet.cases.public_discovery.status = ['pass'];
  assert.throws(() => review(packet, revision));
});

test('evidence must be opaque references and pending cases cannot imply verification', () => {
  for (const reference of [null, '', 'https://example.invalid/secret', 'Bearer secret', ['EV-1']]) {
    const packet = full();
    packet.cases.public_discovery.reference = reference;
    assert.throws(() => review(packet, revision));
  }
  const packet = template(revision);
  packet.cases.public_discovery.reference = 'EV-1';
  assert.throws(() => review(packet, revision));
});

test('review output does not reproduce supplied references, identities or arbitrary fields', () => {
  const packet = full();
  packet.cases.public_discovery.reference = 'EV-PRIVATE-MARKER';
  assert.doesNotMatch(JSON.stringify(review(packet, revision)), /PRIVATE-MARKER/);
  packet.cases.public_discovery.token = 'SECRET-MARKER';
  assert.throws(() => review(packet, revision), error => !error.message.includes('SECRET-MARKER'));
});

test('CLI refuses stale, dirty and oversized packets, handles BOM, and never echoes raw evidence', async () => {
  const { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { spawnSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'crowdcast-uat-'));
  const root = join(dir, 'repo');
  const packetPath = join(dir, 'private-packet.json');
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0);
  };
  const run = (...args) => spawnSync(process.execPath, [join(root, 'scripts', 'review-local-uat.mjs'), ...args],
    { cwd: root, encoding: 'utf8', windowsHide: true });
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    for (const name of ['review-local-uat.mjs', 'workflow-git.mjs']) {
      copyFileSync(fileURLToPath(new URL('../' + name, import.meta.url)), join(root, 'scripts', name));
    }
    git('init', '-q'); git('add', '.');
    git('-c', 'user.name=Local Fixture', '-c', 'user.email=local@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
    const generated = run('--template');
    assert.equal(generated.status, 0);
    const packet = JSON.parse(generated.stdout);
    writeFileSync(packetPath, '\uFEFF' + JSON.stringify(packet));
    assert.equal(run('--review', packetPath).status, 2);
    for (const id of CASES) packet.cases[id] = { status: 'pass', reference: 'EV-PRIVATE' };
    writeFileSync(packetPath, JSON.stringify(packet));
    const complete = run('--review', packetPath);
    assert.equal(complete.status, 0);
    assert.equal(JSON.parse(complete.stdout).release_authorized, false);
    assert.doesNotMatch(complete.stdout + complete.stderr, /PRIVATE|private-packet/);
    packet.cases.public_discovery.status = 'fail';
    writeFileSync(packetPath, JSON.stringify(packet));
    assert.equal(run('--review', packetPath).status, 1);
    packet.reviewed_commit = 'f'.repeat(40);
    writeFileSync(packetPath, JSON.stringify(packet));
    assert.equal(run('--review', packetPath).status, 2);
    writeFileSync(packetPath, Buffer.alloc(32 * 1024 + 1));
    assert.equal(run('--review', packetPath).status, 2);
    writeFileSync(join(root, 'dirty.txt'), 'dirty');
    assert.equal(run('--template').status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
