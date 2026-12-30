import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateLocalUrl, databaseName, childEnvironment, shouldCopy, summarizeStep, backupCommands } from '../test-all.mjs';

test('accepts only explicit numeric loopback PostgreSQL maintenance URL', () => {
  assert.equal(validateLocalUrl('postgresql://local:fake@127.0.0.1:5432/postgres').hostname, '127.0.0.1');
  assert.equal(validateLocalUrl('postgres://local@[::1]:5432/postgres').hostname, '[::1]');
  for (const url of [undefined, 'postgresql://user:secret@db.neon.tech:5432/postgres',
    'postgresql://user@localhost:5432/postgres', 'postgresql://user@127.0.0.1:5432/crowdcast',
    'postgresql://user@127.0.0.1/postgres', 'postgresql://user@127.0.0.1:5432/postgres?host=remote',
    'postgresql://user@127.0.0.1:5432/postgres?options=-csearch_path%3Dpublic',
    'postgresql://user@127.0.0.1:5432/postgres#fragment', 'http://user@127.0.0.1:5432/postgres',
    'postgresql://127.0.0.1:5432/postgres']) {
    assert.throws(() => validateLocalUrl(url), /local PostgreSQL|loopback/);
  }
});

test('generated identifiers cannot collide across suites or include arbitrary SQL', () => {
  const run = 'a'.repeat(32);
  const backend = databaseName(run, 'backend');
  assert.match(backend, /^crowdcast_localtest_backend_[a-f0-9]{32}$/);
  assert.ok(backend.length <= 63);
  assert.notEqual(backend, databaseName(run, 'ml'));
  assert.throws(() => databaseName('";DROP DATABASE postgres;', 'backend'));
  assert.throws(() => databaseName(run, 'production'));
});

test('children receive only local test configuration, never inherited cloud secrets', () => {
  const env = childEnvironment({PATH:'/bin', DATABASE_URL:'remote', CROWDCAST_ML_TEST_DATABASE_URL:'remote',
    NODE_ENV:'production', RESEND_API_KEY:'secret', CLERK_SECRET_KEY:'secret', ARCJET_KEY:'secret',
    PGHOST:'remote', PGOPTIONS:'remote', NODE_OPTIONS:'--require injected', VITE_API_URL:'remote',
    ML_API_KEY:'secret', NOTIFICATION_WORKER_ENABLED:'true', TENANT_CONTEXT_ENFORCED:'true'}, 'local-test-url');
  assert.equal(env.PATH, '/bin');
  assert.equal(env.DATABASE_URL, 'local-test-url');
  assert.equal(env.CROWDCAST_ML_TEST_DATABASE_URL, 'local-test-url');
  assert.equal(env.NODE_ENV, 'test');
  assert.equal(env.NOTIFICATION_WORKER_ENABLED, 'false');
  assert.equal(env.TENANT_CONTEXT_ENFORCED, 'false');
  assert.equal(env.VITE_API_URL, 'http://127.0.0.1:5000');
  for (const k of ['RESEND_API_KEY','CLERK_SECRET_KEY','ARCJET_KEY','PGHOST','PGOPTIONS','NODE_OPTIONS','ML_API_KEY']) assert.equal(env[k], undefined);
});

test('snapshot excludes local dotenv files, dependencies, artifacts and links', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'crowdcast-runner-unit-'));
  try {
    for (const name of ['.env', '.ENV.production', '.env.test.local', '.npmrc', 'source.js']) writeFileSync(path.join(dir,name), 'fixture');
    for (const name of ['node_modules', 'coverage', 'models']) mkdirSync(path.join(dir,name));
    for (const name of ['.env','.ENV.production','.env.test.local','.npmrc','node_modules','coverage','models']) assert.equal(shouldCopy(path.join(dir,name)),false);
    assert.equal(shouldCopy(path.join(dir,'source.js')),true);
    symlinkSync(dir,path.join(dir,'linked'),process.platform==='win32'?'junction':'dir');
    assert.equal(shouldCopy(path.join(dir,'linked')),false);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('summaries extract counts without copying raw diagnostic logs', () => {
  assert.equal(summarizeStep('Backend tests','noise\nTest Suites: 37 passed, 37 total\nTests: 205 passed, 205 total\n'), '37 passed, 37 total; 205 passed, 205 total');
  assert.equal(summarizeStep('ML tests','Ran 18 tests in 1.0s\n\nOK\n'), 'Ran 18 tests in 1.0s; OK');
  assert.equal(summarizeStep('Frontend lint', 'Found 13 warnings and 0 errors.'), '13 warnings and 0 errors');
  assert.equal(summarizeStep('Script tests', 'ℹ tests 15\nℹ pass 15'), '15 total / 15 passed');
  assert.equal(summarizeStep('Frontend UI tests', 'noise\nℹ tests 60\nℹ pass 60'), '60 total / 60 passed');
  assert.equal(summarizeStep('Migration replay','[Migrate] Database is already up to date.'),'Database is already up to date.');
});

test('backup rehearsal only targets matching disposable local databases and hides credentials from arguments', () => {
  const run = 'a'.repeat(32);
  const {env,commands} = backupCommands('postgresql://local:fake%40secret@127.0.0.1:5432/postgres',run,'test.dump',{PATH:'/bin',PGHOST:'remote',DATABASE_URL:'remote'});
  assert.equal(env.PGPASSWORD,'fake@secret');
  assert.equal(env.PGHOST,undefined);
  assert.equal(env.DATABASE_URL,undefined);
  assert.equal(commands[0][0],'pg_dump');
  assert.equal(commands[1][0],'pg_restore');
  assert.ok(commands[0][1].includes(databaseName(run,'backend')));
  assert.ok(commands[1][1].includes(databaseName(run,'restore')));
  assert.ok(!JSON.stringify(commands).includes('secret'));
  assert.throws(()=>backupCommands('postgresql://local@remote:5432/postgres',run,'test.dump'));
});
