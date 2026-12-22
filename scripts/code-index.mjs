import { ROOT, git, nulPaths, isMain } from './workflow-git.mjs';

// Only committed/allowlisted source filenames, not source, symbols, data or
// untracked filenames. A bounded index is a navigation aid, not a call graph.
const GROUPS = [
  ['API routes', /^server\/src\/routes\/[^/]+\.js$/],
  ['Controllers', /^server\/src\/controllers\/[^/]+\.js$/],
  ['Services', /^server\/src\/services\/[^/]+\.js$/],
  ['Middleware / DB / workers', /^server\/src\/(?:middleware|db|workers)\/[^/]+\.js$/],
  ['UI pages / components', /^client\/src\/(?:pages|components)\/[A-Za-z0-9_./-]+\.jsx$/],
  ['ML code', /^ml\/(?:scripts\/)?[^/]+\.py$/],
  ['Migrations', /^database\/migrations\/\d{3}_[A-Za-z0-9_-]+\.sql$/],
  ['Tests', /^(?:server\/tests\/[A-Za-z0-9_./-]+\.js|ml\/tests\/[^/]+\.py|scripts\/tests\/[^/]+\.test\.mjs)$/],
];
const safe = name => name.length <= 160 && /^[A-Za-z0-9_./-]+$/.test(name) &&
  !/(?:^|\/)\.|(?:^|\/)(?:node_modules|data|models|coverage|dist)\/|secret|credential|password|token|private.?key/i.test(name);

export function indexPaths(paths) {
  const names = [...new Set(paths)].filter(safe).sort();
  return GROUPS.map(([label, pattern]) => ({ label, paths: names.filter(name => pattern.test(name)) }));
}

export function codeIndex(root = ROOT) {
  // HEAD only: do not include staged/untracked names.
  return indexPaths(nulPaths(git(root, ['ls-tree', '-r', '--name-only', '-z', 'HEAD'])));
}

export function formatIndex(groups, countsOnly = false) {
  return ['# CrowdCast code index (committed paths only)',
    ...groups.flatMap(({label, paths}) => [label + ': ' + paths.length,
      ...(countsOnly ? [] : paths.slice(0, 12).map(name => '- ' + name)),
      ...(!countsOnly && paths.length > 12 ? ['- ' + (paths.length - 12) + ' more; inspect the directory'] : [])]),
    'Review before sharing. Paths are allowlisted; this is not a dependency graph.'].join('\n') + '\n';
}

if (isMain(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== '--counts')) throw new Error();
    process.stdout.write(formatIndex(codeIndex(), args[0] === '--counts'));
  } catch { console.error('Code index unavailable. Usage: node scripts/code-index.mjs [--counts]'); process.exitCode = 1; }
}
