import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { changedPaths, SUITES } from '../workflow-git.mjs';
import { planChanges, selectSuites, parseArgs } from '../test-changed.mjs';
import { codeIndex, formatIndex, indexPaths } from '../code-index.mjs';
import { buildHealth, latestReport } from '../project-health.mjs';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'crowdcast-workflow-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const git = (...args) => execFileSync('git', args, {cwd:root, env, encoding:'utf8', stdio:['ignore','pipe','pipe']}).trim();
  git('init', '-b', 'main');
  for (const [key, value] of [['user.name','Fixture'],['user.email','fixture@example.invalid'],['commit.gpgsign','false']]) git('config',key,value);
  mkdirSync(path.join(root,'.git','empty-hooks')); git('config','core.hooksPath',path.join(root,'.git','empty-hooks'));
  const put = (name, contents = 'fixture\n') => {
    mkdirSync(path.dirname(path.join(root,name)), {recursive:true});
    writeFileSync(path.join(root,name), contents);
  };
  put('server/src/routes/bookings.js'); put('client/src/pages/Home.jsx');
  put('docs/guide.md'); put('server/src/routes/secret.js','DO_NOT_PRINT');
  put('.gitignore','.local-test-results/\n');
  git('add','.'); git('commit','-m','DO_NOT_PRINT');
  git('checkout','-b','feature/test');
  return {root, git, put};
}

test('suite selection is conservative for cross-service, unknown, shared runner and CI changes', () => {
  assert.deepEqual(selectSuites([]), []);
  assert.deepEqual(selectSuites(['client/src/pages/Home.jsx']), ['frontend']);
  assert.deepEqual(selectSuites(['ml/api.py']), ['backend','ml']);
  assert.deepEqual(selectSuites(['database/migrations/008.sql']), ['backend','ml','frontend']);
  assert.deepEqual(selectSuites(['docs/guide.md','scripts/code-index.mjs']), ['scripts']);
  for (const name of ['unknown.conf','scripts/test-all.mjs','.github/workflows/ci.yml']) assert.deepEqual(selectSuites([name]), SUITES);
  assert.deepEqual(selectSuites(['client/a.js','docs/guide.md']), ['frontend','scripts']);
});

test('changes include committed, staged, unstaged, deleted and untracked entries', t => {
  const {root, git, put} = fixture(t);
  put('ml/api.py'); git('add','ml'); git('commit','-m','fixture');
  put('client/src/pages/Home.jsx','changed'); git('add','client');
  put('client/src/pages/Home.jsx','fixture\n'); // unstaged revert does not hide staged change
  rmSync(path.join(root,'server/src/routes/bookings.js'));
  put('docs/new.md');
  assert.deepEqual(changedPaths(root,'main').sort(), ['client/src/pages/Home.jsx','docs/new.md','ml/api.py','server/src/routes/bookings.js']);
  assert.deepEqual(planChanges(root,'main').suites, SUITES);
});

test('clean tree selects none, missing or unsafe ref fails broad, CLI validates flags', t => {
  const {root} = fixture(t);
  assert.deepEqual(planChanges(root,'main'), {suites:[],count:0,fallback:false});
  assert.deepEqual(planChanges(root,'missing'), {suites:SUITES,count:null,fallback:true});
  assert.equal(planChanges(root,'--help').fallback,true);
  assert.deepEqual(parseArgs(['--base','main','--run']), {ref:'main',run:true});
  assert.throws(() => parseArgs(['--base','--help']));
  assert.throws(() => parseArgs(['--run','--run']));
});

test('index is committed only, filters sensitive paths, caps display and never reads source', t => {
  const {root, put, git} = fixture(t);
  put('server/src/routes/new.js'); git('add','server/src/routes/new.js');
  const report = formatIndex(codeIndex(root));
  assert.match(report,/server\/src\/routes\/bookings.js/);
  assert.doesNotMatch(report,/new\.js|secret\.js|DO_NOT_PRINT/);
  const many = indexPaths(Array.from({length:30},(_,i)=>'server/src/routes/file-'+i+'.js'));
  assert.match(formatIndex(many),/18 more/);
  assert.doesNotMatch(formatIndex(many,true),/file-/);
});

test('health emits only counts and historical status, never arbitrary local report data', t => {
  const {root, put} = fixture(t);
  assert.equal(latestReport(root),'unavailable');
  const dir = '.local-test-results/'+'a'.repeat(32);
  put(dir+'/report.md','Scope: targeted (scripts)\nDO_NOT_PRINT\nOverall: **PASS**\n');
  put('DO_NOT_PRINT_UNTRACKED');
  const report = buildHealth(root);
  assert.match(report,/Worktree: dirty/);
  assert.match(report,/Latest local report: PASS \(targeted; historical/);
  assert.doesNotMatch(report,/DO_NOT_PRINT|a{32}/);
  put(dir+'/report.md','x'.repeat(17000));
  assert.equal(latestReport(root),'unavailable');
});

test('script-only runner works without PostgreSQL, npm dependencies or provider configuration', t => {
  // Minimal isolated fixture to exercise the actual CLI and runner without
  // recursively running this test file.
  const {root, put, git} = fixture(t);
  for (const name of ['test-all.mjs','test-changed.mjs','workflow-git.mjs']) {
    const contents = readFileSync(new URL('../'+name, import.meta.url), 'utf8');
    put('scripts/'+name, contents);
  }
  put('scripts/tests/example.test.mjs', "import {test} from 'node:test'; import assert from 'node:assert/strict'; test('safe',()=>{assert.equal(process.env.RESEND_API_KEY,undefined);assert.equal(process.env.DATABASE_URL,'postgresql://unused@127.0.0.1:1/unused');});");
  git('add','scripts'); git('commit','-m','runner fixture');
  put('docs/guide.md','changed');
  const result = spawnSync(process.execPath,['scripts/test-changed.mjs','--base','HEAD','--run'],{cwd:root,encoding:'utf8',env:{...process.env,CROWDCAST_LOCAL_POSTGRES_URL:'invalid',RESEND_API_KEY:'DO_NOT_PRINT'}});
  assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
  assert.match(result.stdout,/Selected: scripts/);
  assert.match(result.stdout,/PASS \| Script tests/);
  assert.doesNotMatch(result.stdout,/DO_NOT_PRINT|Disposable databases/);
  const rejected = spawnSync(process.execPath,['scripts/test-changed.mjs','--base','missing','--run'],{cwd:root,encoding:'utf8',env:{...process.env,CROWDCAST_LOCAL_POSTGRES_URL:'postgresql://user:DO_NOT_PRINT@remote.example:5432/postgres'}});
  assert.equal(rejected.status,1);
  assert.match(rejected.stdout,/full fallback/);
  assert.doesNotMatch(rejected.stdout + rejected.stderr,/DO_NOT_PRINT|remote\.example/);
});
