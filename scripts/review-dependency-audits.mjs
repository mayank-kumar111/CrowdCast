// Offline report validation only; no network, package installation or mutation.
import { lstatSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const levels = ['info', 'low', 'moderate', 'high', 'critical'];
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = v => Number.isSafeInteger(v) && v >= 0;
const nonempty = v => typeof v === 'string' && v.trim().length > 0;
const incomplete = () => ({ status: 'INCOMPLETE' });

export function reviewNpm(report) {
  const totals = report?.metadata?.vulnerabilities;
  if (!object(report) || report.auditReportVersion !== 2 || 'error' in report ||
      !object(report.vulnerabilities) || !object(totals) ||
      !levels.every(k => count(totals[k])) || !count(totals.total) ||
      !count(report.metadata?.dependencies?.total) || report.metadata.dependencies.total === 0) return incomplete();
  const actual = Object.fromEntries(levels.map(k => [k, 0]));
  const entries = Object.values(report.vulnerabilities);
  for (const entry of entries) {
    if (!object(entry) || !levels.includes(entry.severity) ||
        !Array.isArray(entry.via) || entry.via.length === 0) return incomplete();
    actual[entry.severity]++;
  }
  if (entries.length !== totals.total || !levels.every(k => actual[k] === totals[k])) return incomplete();
  return { status: entries.length ? 'FINDINGS' : 'NO_REPORTED_FINDINGS',
    total: entries.length, ...actual };
}

export function reviewPython(report) {
  if (!object(report) || 'error' in report || !Array.isArray(report.dependencies) ||
      report.dependencies.length === 0 || !Array.isArray(report.fixes) || report.fixes.length) return incomplete();
  const seen = new Set();
  let total = 0, affected = 0;
  for (const dep of report.dependencies) {
    if (!object(dep) || 'skip_reason' in dep || !nonempty(dep.name) ||
        !nonempty(dep.version) || !Array.isArray(dep.vulns)) return incomplete();
    const name = dep.name.toLowerCase().replace(/[-_.]+/g, '-');
    if (seen.has(name)) return incomplete();
    seen.add(name);
    const ids = new Map();
    for (const vuln of dep.vulns) {
      if (!object(vuln) || !nonempty(vuln.id) ||
          !Array.isArray(vuln.fix_versions) || !vuln.fix_versions.every(nonempty) ||
          ('aliases' in vuln && (!Array.isArray(vuln.aliases) || !vuln.aliases.every(nonempty)))) return incomplete();
      // Feeds can repeat one advisory with different descriptions. Count it once
      // only when remediation and alias evidence agrees; conflicts stay incomplete.
      const identity = JSON.stringify([
        [...new Set(vuln.fix_versions)].sort(),
        [...new Set(vuln.aliases ?? [])].sort()
      ]);
      if (ids.has(vuln.id) && ids.get(vuln.id) !== identity) return incomplete();
      ids.set(vuln.id, identity);
    }
    total += ids.size;
    if (ids.size) affected++;
  }
  return { status: total ? 'FINDINGS' : 'NO_REPORTED_FINDINGS', total, affected,
    packages: seen.size };
}

function readReport(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size === 0 || stat.size > 16 * 1024 * 1024) throw Error('Invalid report');
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

export function run(paths, log = console.log) {
  if (paths.length !== 5 || paths.some(p => p.startsWith('-')) || new Set(paths).size !== 5) {
    log('Usage: node scripts/review-dependency-audits.mjs server-all.json server-runtime.json client-all.json client-runtime.json ml.json');
    return 2;
  }
  const labels = ['server all', 'server runtime', 'client all', 'client runtime', 'ML'];
  const results = paths.map((path, i) => {
    let result;
    try { result = (i === 4 ? reviewPython : reviewNpm)(readReport(path)); }
    catch { result = incomplete(); }
    const { status, ...counts } = result;
    log(`${status} | ${labels[i]}${Object.keys(counts).length ? ' | ' + JSON.stringify(counts) : ''}`);
    return status;
  });
  log('Report structure only; freshness, scope, provenance and release authorization require independent review.');
  return results.includes('INCOMPLETE') ? 2 : results.includes('FINDINGS') ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = run(process.argv.slice(2));
