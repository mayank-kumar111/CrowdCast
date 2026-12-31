import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';

// Require a dedicated, explicitly selected local cluster, never DATABASE_URL.
export function validateLocalUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('Set CROWDCAST_LOCAL_POSTGRES_URL to a dedicated local PostgreSQL cluster.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      !url.port || url.pathname !== '/postgres' || url.search || url.hash ||
      !url.username || url.href.includes('?') || url.href.includes('#')) {
    throw new Error('Only numeric loopback PostgreSQL URLs with an explicit port and /postgres are allowed; no connection options.');
  }
  return url;
}

export function databaseName(run, kind) {
  if (!/^[a-f0-9]{32}$/.test(run) || !['backend', 'ml', 'restore'].includes(kind)) throw new Error('Invalid test database identifier.');
  return 'crowdcast_localtest_' + kind + '_' + run;
}

export function childEnvironment(source, databaseUrl) {
  // Do not inherit application configuration, provider keys, PG*, NODE_OPTIONS,
  // dotenv overrides, cloud credentials or proxy settings.
  const allowed = new Set(['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR',
    'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'LC_ALL', 'SYSTEMDRIVE']);
  const env = Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toUpperCase())));
  return { ...env, NODE_ENV: 'test', CI: 'true', FORCE_COLOR: '0',
    DATABASE_URL: databaseUrl, CROWDCAST_ML_TEST_DATABASE_URL: databaseUrl,
    CLIENT_URL: 'http://127.0.0.1:5173', VITE_API_URL: 'http://127.0.0.1:5000',
    VITE_CLERK_PUBLISHABLE_KEY: 'pk_test_ci_placeholder', ARCJET_ENABLED: 'false',
    NOTIFICATION_WORKER_ENABLED: 'false', NOTIFICATION_WORKER_INTERVAL_MS: '15000',
    NOTIFICATION_MAX_ATTEMPTS: '3', NOTIFICATION_BATCH_SIZE: '10',
    TENANT_CONTEXT_ENFORCED: 'false', PYTHON_DOTENV_DISABLED: '1' };
}

// Only the runner's fresh disposable backend database can be archived.
export function backupCommands(maintenanceUrl, id, archive, sourceEnv = process.env) {
  const url = validateLocalUrl(maintenanceUrl);
  const source = databaseName(id, 'backend');
  const target = databaseName(id, 'restore');
  const { DATABASE_URL, CROWDCAST_ML_TEST_DATABASE_URL, ...env } = childEnvironment(sourceEnv, '');
  env.PGPASSWORD = decodeURIComponent(url.password);
  env.PGSSLMODE = 'disable';
  const common = ['--host', url.hostname.replace(/^\[|\]$/g, ''), '--port', url.port,
    '--username', decodeURIComponent(url.username), '--no-password'];
  return { env, commands: [
    ['pg_dump', [...common, '--dbname', source, '--format=custom', '--file', archive]],
    ['pg_restore', [...common, '--dbname', target, '--no-owner', '--no-privileges', '--exit-on-error', archive]],
  ] };
}

export function shouldCopy(source) {
  const name = path.basename(source).toLowerCase();
  // Refuse symlinked source files too; dependencies are attached separately.
  return !name.startsWith('.env') &&
    !['node_modules', 'dist', 'build', 'coverage', '.vite', '.git', '.npmrc', '.venv', 'venv',
      '__pycache__', '.pytest_cache', 'data', 'models', '.local-test-results'].includes(name) &&
    !name.endsWith('.log') && !lstatSync(source).isSymbolicLink();
}

export function summarizeStep(name, output) {
  if (name === 'Backend tests') {
    return [output.match(/Test Suites:\s*([^\r\n]+)/)?.[1], output.match(/Tests:\s*([^\r\n]+)/)?.[1]].filter(Boolean).join('; ');
  }
  if (name === 'ML tests') return [output.match(/Ran \d+ tests?[^\r\n]*/)?.[0], output.match(/^(?:OK|FAILED)(?: \([^\r\n]*\))?$/m)?.[0]].filter(Boolean).join('; ');
  if (name === 'Migrations' || name === 'Migration replay') return output.match(/\[Migrate\] (Applied \d+ migration\(s\) successfully\.|Database is already up to date\.)/)?.[1] || '';
  if (name === 'Frontend lint') {
    const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
    return plain.match(/Found (\d+ warnings? and \d+ errors?)\./)?.[1] || 'See lint log';
  }
  if (name === 'Script tests' || name === 'Frontend UI tests') return [output.match(/ℹ tests (\d+)/)?.[1], output.match(/ℹ pass (\d+)/)?.[1]].filter(Boolean).join(' total / ') + ' passed';
  return '';
}

export async function runChecks(suites = ['backend', 'ml', 'frontend', 'scripts']) {
  if (!Array.isArray(suites) || !suites.length || suites.some(x => !['backend', 'ml', 'frontend', 'scripts'].includes(x))) {
    throw new Error('Invalid suite selection');
  }
  const full = ['backend', 'ml', 'frontend', 'scripts'].every(suite => suites.includes(suite));
  const needsDb = suites.includes('backend') || suites.includes('ml');
  const dependencyFolders = [...(needsDb ? ['server'] : []), ...(suites.includes('frontend') ? ['client'] : [])];
  const unavailableDb = 'postgresql://unused@127.0.0.1:1/unused';

  const id = randomUUID().replaceAll('-', '');
  const rows = [];
  const reportDir = path.join(root, '.local-test-results', id);
  const created = [];
  let admin, work;
  let failed = false;
  let secrets = [];
  let interrupted = false;
  // Signal callbacks run after a synchronous child exits; forced termination
  // cannot guarantee cleanup. The report lists any database cleanup failure.
  process.on('SIGINT', () => { interrupted = true; });
  process.on('SIGTERM', () => { interrupted = true; });
  const record = (name, ok, detail = '') => {
    rows.push({ name, status: ok ? 'PASS' : 'FAIL', detail });
    console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : ''));
    if (!ok) failed = true;
  };
  const redact = value => {
    let result = String(value);
    for (const secret of secrets.filter(Boolean).sort((a,b) => b.length-a.length)) result = result.split(secret).join('[redacted]');
    return result.replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[redacted database URL]');
  };
  try {
    let url;
    if (needsDb) {
      url = validateLocalUrl(process.env.CROWDCAST_LOCAL_POSTGRES_URL);
      if (process.env.CROWDCAST_LOCAL_TEST_CLUSTER !== '1') throw new Error('Confirm this is a dedicated local test cluster with CROWDCAST_LOCAL_TEST_CLUSTER=1. Never use a tunnel or production proxy.');
      secrets = [url.href, url.password, decodeURIComponent(url.password)];
      // Prefer explicit config, not ambient libpq/pg settings.
      for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
    }
    for (const folder of dependencyFolders) {
      if (!existsSync(path.join(root, folder, 'node_modules'))) throw new Error('Install server and client dependencies with npm ci first.');
    }
    mkdirSync(reportDir, { recursive: true });
    work = mkdtempSync(path.join(tmpdir(), 'crowdcast-localtest-'));
    for (const folder of ['server', 'client', 'ml', 'database', 'scripts']) {
      if (!existsSync(path.join(root, folder)) && suites.length === 1 && suites[0] === 'scripts' && folder !== 'scripts') continue;
      cpSync(path.join(root, folder), path.join(work, folder), { recursive: true, filter: shouldCopy });
    }
    for (const folder of dependencyFolders) {
      symlinkSync(path.join(root, folder, 'node_modules'), path.join(work, folder, 'node_modules'), windows ? 'junction' : 'dir');
    }
    const dbUrls = { backend: unavailableDb, ml: unavailableDb };
    if (needsDb) {
      const require = createRequire(path.join(root, 'server', 'package.json'));
      const { Client } = require('pg');
      admin = new Client({ connectionString: url.href, ssl: false, connectionTimeoutMillis: 5000,
        password: decodeURIComponent(url.password), application_name: 'crowdcast-local-tests' });
      await admin.connect();
      const { rows: [server] } = await admin.query("SELECT current_database() AS db, host(inet_server_addr()) AS address, current_setting('server_version_num')::int AS version");
      if (server.db !== 'postgres' || !['127.0.0.1', '::1'].includes(server.address) || server.version < 150000) throw new Error('Expected a local PostgreSQL 15+ server (16 recommended).');
      for (const kind of ['backend', 'ml'].filter(kind => suites.includes(kind))) {
        const name = databaseName(id, kind);
        await admin.query('CREATE DATABASE "' + name + '" TEMPLATE template0');
        created.push(name);
        const dbUrl = new URL(url);
        dbUrl.pathname = '/' + name;
        dbUrls[kind] = dbUrl.href;
        secrets.push(dbUrl.href);
      }
      record('Disposable databases', true, created.length === 2 ? 'Two fresh local databases' : 'One fresh local database');
    }
    const run = (name, cwd, executable, args, databaseUrl) => {
      if (interrupted) throw new Error('Interrupted before next step.');
      const env = childEnvironment(process.env, databaseUrl);
      if (cwd === 'client') delete env.NODE_ENV;
      const start = Date.now();
      const command = windows && executable === 'npm' ? (process.env.ComSpec || process.env.COMSPEC || 'cmd.exe') : executable;
      const commandArgs = windows && executable === 'npm' ? ['/d', '/s', '/c', 'npm ' + args.join(' ')] : args;
      const result = spawnSync(command, commandArgs, { cwd: path.join(work, cwd), env, encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024, timeout: 300_000, windowsHide: true });
      const rawOutput = (result.stdout || '') + '\n' + (result.stderr || '') + '\n' + (result.error?.code || '');
      const output = redact(rawOutput);
      const logfile = String(rows.length + 1).padStart(2, '0') + '-' + name.toLowerCase().replaceAll(' ', '-') + '.log';
      writeFileSync(path.join(reportDir, logfile), output);
      const detail = [summarizeStep(name, rawOutput), ((Date.now()-start)/1000).toFixed(1)+'s',
        result.status === 0 ? '' : 'see '+logfile].filter(Boolean).join('; ');
      const ok = result.status === 0 && (name !== 'Migration replay' || rawOutput.includes('Database is already up to date.'))
        && (name !== 'ML tests' || !/skipped=\d+/.test(rawOutput));
      record(name, ok, detail);
      return ok;
    };
    if (suites.includes('backend')) {
      if (run('Migrations', 'server', 'npm', ['run','migrate'], dbUrls.backend)) {
        if (run('Migration replay', 'server', 'npm', ['run','migrate'], dbUrls.backend)) {
          if (process.env.CROWDCAST_LOCAL_BACKUP_REHEARSAL === '1') {
            const target = databaseName(id, 'restore');
            const restoreUrl = new URL(url); restoreUrl.pathname = '/' + target;
            secrets.push(restoreUrl.href);
            const { Client } = createRequire(path.join(root, 'server', 'package.json'))('pg');
            const source = new Client({connectionString:dbUrls.backend, ssl:false});
            const restored = new Client({connectionString:restoreUrl.href, ssl:false});
            const marker = randomUUID();
            let sourceConnected = false;
            try {
              await admin.query('CREATE DATABASE "' + target + '" TEMPLATE template0');
              created.push(target);
              await source.connect();
              sourceConnected = true;
              await source.query('CREATE TABLE crowdcast_backup_rehearsal (marker text PRIMARY KEY)');
              await source.query('INSERT INTO crowdcast_backup_rehearsal VALUES ($1)', [marker]);
              const {env,commands} = backupCommands(url.href, id, path.join(work,'rehearsal.dump'));
              for (const [executable,args] of commands) {
                if (interrupted) throw new Error('Interrupted');
                const result = spawnSync(executable,args,{env, encoding:'utf8', timeout:300_000, windowsHide:true});
                if (result.status !== 0) throw new Error('Backup tool failed');
              }
              await restored.connect();
              const ledger = 'SELECT version,name,checksum FROM schema_migrations ORDER BY version';
              const match = JSON.stringify((await source.query(ledger)).rows) === JSON.stringify((await restored.query(ledger)).rows);
              const rows = (await restored.query('SELECT marker FROM crowdcast_backup_rehearsal')).rows;
              const ok = match && rows.length === 1 && rows[0].marker === marker;
              record('Disposable backup restore', ok, 'Migration ledger and synthetic marker verified');
              if (ok) run('Migration replay', 'server', 'npm', ['run','migrate'], restoreUrl.href);
            } catch {
              record('Disposable backup restore', false, 'Check pg_dump/pg_restore PATH and local database privileges.');
            } finally {
              if (sourceConnected) await source.query('DROP TABLE IF EXISTS crowdcast_backup_rehearsal').catch(()=>{});
              await source.end().catch(()=>{});
              await restored.end().catch(()=>{});
            }
          } else rows.push({name:'Disposable backup restore',status:'SKIP',detail:'Opt in with CROWDCAST_LOCAL_BACKUP_REHEARSAL=1'});
          run('Backend tests', 'server', 'npm', ['test'], dbUrls.backend);
        }
        else rows.push({name:'Backend tests', status:'SKIP', detail:'Migration replay failed'});
      } else {
        rows.push({name:'Migration replay',status:'SKIP',detail:'Migration failed'}, {name:'Backend tests',status:'SKIP',detail:'Migration failed'});
      }
    }
    if (suites.includes('ml')) run('ML tests', '.', process.env.CROWDCAST_TEST_PYTHON || (windows ? 'python' : 'python3'), ['-m','unittest','discover','-s','ml/tests','-p','test_*.py','-v'], dbUrls.ml);
    if (suites.includes('frontend')) {
      run('Frontend lint', 'client', 'npm', ['run','lint'], dbUrls.backend);
      run('Frontend UI tests', 'client', 'npm', ['run','test:ui'], dbUrls.backend);
      if (run('Frontend build', 'client', 'npm', ['run','build'], dbUrls.backend)) {
        run('Frontend bundle budget', '.', process.execPath, ['scripts/check-frontend-build.mjs'], unavailableDb);
      } else rows.push({name:'Frontend bundle budget',status:'SKIP',detail:'Frontend build failed'});
    }
    if (suites.includes('scripts')) {
      const tests = readdirSync(path.join(work, 'scripts', 'tests')).filter(name => name.endsWith('.test.mjs')).sort();
      if (!tests.length) throw new Error('No script tests found');
      run('Script tests', '.', process.execPath, ['--test', ...tests.map(name => 'scripts/tests/' + name)], unavailableDb);
    }
  } catch (err) {
    // Connection/child error messages can contain credentials; do not print them.
    record('Runner', false, err.message?.startsWith('Only numeric') || err.message?.startsWith('Set CROWDCAST') ||
      err.message?.startsWith('Confirm this') || err.message?.startsWith('Install server') || err.message?.startsWith('Expected a local') ?
      err.message : 'Setup or execution failed; check local prerequisites and database privileges.');
  } finally {
    for (const name of created.reverse()) {
      try { await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)'); }
      catch { record('Database cleanup', false, 'Manually remove generated database ' + name + ' on the dedicated test cluster.'); }
    }
    if (admin) await admin.end().catch(() => record('Connection cleanup', false));
    if (work) {
      try { rmSync(work, { recursive: true, force: true }); }
      catch { record('Temporary source cleanup', false); }
    }
    if (interrupted) record('Interrupted', false);
    if (existsSync(reportDir)) {
      const report = '# CrowdCast local test report\n\n' + new Date().toISOString() + '\n\nScope: ' + (full ? 'full regression' : 'targeted (' + suites.join(', ') + ')') + '\n\n' +
        '| Check | Status | Details |\n|---|---|---|\n' +
        rows.map(row => '| '+row.name+' | '+row.status+' | '+row.detail.replaceAll('|','/').replaceAll('\n',' ')+' |').join('\n') +
        '\n\nOverall: **'+(failed?'FAIL':'PASS')+'**\n';
      writeFileSync(path.join(reportDir, 'report.md'), report);
      console.log('Report: ' + path.relative(root, path.join(reportDir, 'report.md')));
    }
    process.exitCode = failed ? 1 : 0;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runChecks();
