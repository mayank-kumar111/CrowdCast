import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, git, head, nulPaths, isMain } from './workflow-git.mjs';
import { codeIndex } from './code-index.mjs';

// Historical status only. Never print a report path, details, logs or arbitrary
// text. Refuse symlinks and oversized files.
export function latestReport(root) {
  try {
    const dir = path.join(root, '.local-test-results');
    if (!lstatSync(dir).isDirectory()) return 'unavailable';
    const candidates = readdirSync(dir, {withFileTypes:true})
      .filter(entry => entry.isDirectory() && /^[a-f0-9]{32}$/.test(entry.name))
      .flatMap(entry => {
        try {
          const file = path.join(dir, entry.name, 'report.md');
          const info = lstatSync(file);
          return info.isFile() ? [{file, time:info.mtimeMs, size:info.size}] : [];
        } catch { return []; }
      }).sort((a,b) => b.time-a.time);
    if (!candidates.length || candidates[0].size > 16384) return 'unavailable';
    const report = readFileSync(candidates[0].file, 'utf8');
    const status = report.match(/^Overall: \*\*(PASS|FAIL)\*\*\s*$/m)?.[1];
    const scope = report.match(/^Scope: (full regression|targeted \([a-z, ]+\))$/m)?.[1];
    // Do not echo arbitrary scope text.
    return status ? status + ' (' + (scope === 'full regression' ? 'full' : scope ? 'targeted' : 'legacy/unspecified') + '; historical, not tied to current HEAD)' : 'unavailable';
  } catch { return 'unavailable'; }
}

export function buildHealth(root = ROOT) {
  const status = nulPaths(git(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal']));
  const groups = codeIndex(root);
  return [
    '# CrowdCast local health (no network or provider checks)',
    'HEAD: ' + head(root).slice(0,12),
    'Worktree: ' + (status.length ? 'dirty' : 'clean'),
    'Tracked changes: ' + status.filter(s => !s.startsWith('??')).length,
    'Untracked entries: ' + status.filter(s => s.startsWith('??')).length,
    'Indexed committed files: ' + groups.map(g => g.label + ' ' + g.paths.length).join('; '),
    'Latest local report: ' + latestReport(root),
    'CI, dependency audits, production and database health: not checked.',
    'Run full regression and verify GitHub CI before merging. Review before sharing.',
  ].join('\n') + '\n';
}

if (isMain(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error();
    process.stdout.write(buildHealth());
  } catch { console.error('Local project health unavailable. Run from a committed checkout.'); process.exitCode = 1; }
}
