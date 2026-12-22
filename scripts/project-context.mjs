import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const MAX_PATHS = 25;
const MAX_STATE_BYTES = 4096;
const STATE_PATH = 'docs/PROJECT_STATE.md';

function git(root, args, { allowMissing = false } = {}) {
  // Don't let inherited Git redirection variables select another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const result = spawnSync('git', [
    '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false',
    '-c', 'core.untrackedCache=false', ...args,
  ], { cwd: root, env, encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 10000, windowsHide: true });
  if (result.status === 0) return result.stdout;
  if (allowMissing && !result.error && (result.status === 1 || result.status === 128)) return null;
  // Never print Git stderr, which may contain paths or other private information.
  throw new Error('Git metadata unavailable. Run from a committed CrowdCast checkout.');
}

function visiblePath(name) {
  // Deliberately conservative. Untracked paths are never displayed at all.
  const allowed = /^(?:AGENTS\.md|Readme\.md|\.gitignore|render\.yaml|(?:server|client|database|ml|docs|scripts|\.github\/workflows)\/[A-Za-z0-9_./-]+\.(?:[cm]?js|jsx|ts|tsx|py|sql|md|json|ya?ml|css|html|ps1|sh))$/;
  return name.length <= 180 && allowed.test(name) &&
    !/(?:^|\/)(?:\.(?!github\/)|node_modules\/|logs?\/|dist\/|build\/|coverage\/|data\/|models\/)|secret|credential|password|token|private.?key/i.test(name);
}

export function summarizeStatus(raw) {
  const tracked = [];
  let untracked = 0;
  let withheld = 0;
  for (const entry of raw.split('\0').filter(Boolean)) {
    const status = entry.slice(0, 2);
    const name = entry.slice(3);
    if (status === '??') { untracked++; continue; }
    if (status === '!!') continue;
    if (!/^[ MADRCUT?!]{2}$/.test(status) || !visiblePath(name)) { withheld++; continue; }
    if (tracked.length >= MAX_PATHS) { withheld++; continue; }
    tracked.push(status + ' ' + name);
  }
  return { tracked, untracked, withheld };
}

export function buildContext(root = ROOT) {
  const head = git(root, ['rev-parse', '--short=12', 'HEAD']).trim();
  const branch = git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowMissing: true })?.trim();
  const safeBranch = !branch ? '(detached HEAD)' :
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(branch) && !/secret|credential|password|token/i.test(branch)
      ? branch : '(withheld)';
  const commits = git(root, ['log', '-5', '--format=%h %cs']).trim().split('\n');
  const status = summarizeStatus(git(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal']));
  const state = git(root, ['show', 'HEAD:' + STATE_PATH], { allowMissing: true });
  const stateSummary = state === null ? 'No committed project state found.' :
    Buffer.byteLength(state, 'utf8') > MAX_STATE_BYTES ? 'Project state exceeds 4096 bytes; read it separately.' :
      state.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
  return [
    '# CrowdCast project context',
    'Branch: ' + safeBranch,
    'HEAD: ' + head,
    'Recent commits (hash/date only):',
    ...commits.map(line => '- ' + line),
    'Tracked changes: ' + (status.tracked.length + status.withheld),
    ...status.tracked.map(line => '- ' + line),
    'Withheld/extra tracked paths: ' + status.withheld,
    'Untracked entries (names omitted): ' + status.untracked,
    '',
    '## Committed project state (historical; verify live status separately)',
    stateSummary,
    '',
    'Review before sharing. No remote lookup, diffs or runtime inspection performed.',
  ].join('\n') + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(buildContext()); }
  catch (error) {
    console.error('Project context could not be generated: ' + (error.message === 'Git metadata unavailable. Run from a committed CrowdCast checkout.' ? error.message : 'unexpected local error.'));
    process.exitCode = 1;
  }
}
