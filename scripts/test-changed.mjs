import { ROOT, SUITES, changedPaths, isMain } from './workflow-git.mjs';
import { runChecks } from './test-all.mjs';

export function selectSuites(paths) {
  const selected = new Set();
  for (const name of paths) {
    if (/^(?:database\/|server\/|ml\/|client\/)/.test(name)) {
      // Database and server/ML interfaces can affect both service suites;
      // frontend API contracts may change with backend changes.
      if (name.startsWith('client/')) selected.add('frontend');
      else if (name.startsWith('ml/')) { selected.add('ml'); selected.add('backend'); }
      else { selected.add('backend'); selected.add('ml'); selected.add('frontend'); }
    } else if (/^scripts\/(?:test-all\.|test-changed\.mjs|workflow-git\.mjs)/.test(name) ||
        name.startsWith('.github/workflows/')) {
      return [...SUITES];
    } else if (/^(?:docs\/.*\.md|[^/]+\.md|\.github\/pull_request_template\.md|\.githooks\/pre-commit|scripts\/[^\r\n]+)$/.test(name)) {
      selected.add('scripts');
    } else {
      // Shared configuration, unknown paths and renamed/deleted files fail broad.
      return [...SUITES];
    }
  }
  return SUITES.filter(suite => selected.has(suite));
}

export function planChanges(root = ROOT, ref = 'origin/main') {
  try {
    const paths = changedPaths(root, ref);
    return { suites: selectSuites(paths), count: paths.length, fallback: false };
  } catch {
    return { suites: [...SUITES], count: null, fallback: true };
  }
}

export function parseArgs(args) {
  let ref = 'origin/main', run = false, seenBase = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--run' && !run) run = true;
    else if (args[i] === '--base' && !seenBase && /^[A-Za-z0-9][A-Za-z0-9/_.-]{0,159}$/.test(args[i+1] || '')) {
      ref = args[++i]; seenBase = true;
    } else throw new Error('Usage: node scripts/test-changed.mjs [--base origin/main] [--run]');
  }
  return {ref, run};
}

if (isMain(import.meta.url)) {
  try {
    const { ref, run } = parseArgs(process.argv.slice(2));
    const plan = planChanges(ROOT, ref);
    console.log('Changed entries: ' + (plan.count ?? 'unknown; full fallback'));
    console.log('Selected: ' + (plan.suites.join(', ') || 'none'));
    console.log('Targeted checks only; full regression and CI remain required.');
    if (run && plan.suites.length) await runChecks(plan.suites);
    else if (!run) console.log('Dry run; add --run to execute.');
  } catch {
    console.error('Usage: node scripts/test-changed.mjs [--base origin/main] [--run]');
    process.exitCode = 1;
  }
}
