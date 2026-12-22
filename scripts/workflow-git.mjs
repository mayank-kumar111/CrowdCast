import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const SUITES = ['backend', 'ml', 'frontend', 'scripts'];

export function git(root, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const result = spawnSync('git', ['--no-pager', '--no-optional-locks',
    '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', ...args],
  { cwd: root, env, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 10000, windowsHide: true });
  if (result.status !== 0) throw new Error('Git metadata unavailable');
  return result.stdout;
}

export const nulPaths = value => value.split('\0').filter(Boolean);
export const isMain = url => process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(url);
export function head(root) {
  const hash = git(root, ['rev-parse', '--verify', 'HEAD']).trim();
  if (!/^[a-f0-9]{40,64}$/.test(hash)) throw new Error('Git metadata unavailable');
  return hash;
}

export function changedPaths(root, ref = 'origin/main') {
  // Resolve the ref before using it as a revision; never fetch or accept Git options.
  if (!/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,159}$/.test(ref)) throw new Error('Invalid base ref');
  const revision = git(root, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  if (!/^[a-f0-9]{40,64}$/.test(revision)) throw new Error('Git metadata unavailable');
  const base = git(root, ['merge-base', revision, head(root)]).trim();
  if (!/^[a-f0-9]{40,64}$/.test(base)) throw new Error('Git metadata unavailable');
  const diff = (...args) => nulPaths(git(root, ['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', ...args, '--']));
  return [...new Set([
    ...diff(base, 'HEAD'), ...diff('--cached', 'HEAD'), ...diff(),
    ...nulPaths(git(root, ['ls-files', '--others', '--exclude-standard', '-z'])),
  ])];
}
