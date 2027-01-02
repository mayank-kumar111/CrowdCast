import { open, stat } from 'node:fs/promises';
import { git, head, ROOT, isMain } from './workflow-git.mjs';

export const CASES = Object.freeze([
  'public_discovery', 'individual_booking', 'group_booking', 'capacity_refusal',
  'ticket_lookup', 'entry_exit_duplicate', 'staff_access', 'foreign_tenant_denial',
  'draft_venue_denial', 'slot_management', 'analytics_export', 'forecast_unavailable',
  'notification_readonly', 'mobile_keyboard', 'offline_reconnect', 'readiness_observation',
]);
const MAX_BYTES = 32 * 1024;
const SHA = /^[a-f0-9]{40}$/;
const REF = /^EV-[A-Z0-9][A-Z0-9-]{0,39}$/;
const exact = (value, keys) => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function template(revision) {
  if (typeof revision !== 'string' || !SHA.test(revision)) throw new Error('Invalid revision.');
  return { schema_version: 1, reviewed_commit: revision, scope: 'local_synthetic',
    cases: Object.fromEntries(CASES.map(id => [id, { status: 'pending', reference: null }])) };
}

// Records are operator assertions, not independent verification or release approval.
export function review(packet, revision) {
  if (typeof revision !== 'string' || !SHA.test(revision) ||
    !exact(packet, ['schema_version', 'reviewed_commit', 'scope', 'cases']) ||
    packet.schema_version !== 1 || packet.reviewed_commit !== revision ||
    packet.scope !== 'local_synthetic' || !exact(packet.cases, CASES)) {
    throw new Error('Invalid or stale review packet.');
  }
  const counts = { pass: 0, fail: 0, blocked: 0, pending: 0 };
  const remaining = [];
  for (const id of CASES) {
    const item = packet.cases[id];
    if (!exact(item, ['status', 'reference']) || typeof item.status !== 'string' ||
      !Object.hasOwn(counts, item.status) ||
      (item.status === 'pending' ? item.reference !== null :
         typeof item.reference !== 'string' || !REF.test(item.reference))) {
      throw new Error('Invalid case evidence.');
    }
    counts[item.status]++;
    if (item.status !== 'pass') remaining.push(id);
  }
  return { status: counts.fail || counts.blocked ? 'BLOCKED' :
    counts.pending ? 'INCOMPLETE' : 'RECORDED_FOR_REVIEW',
    counts, remaining, release_authorized: false };
}

async function readPacket(path) {
  if (!(await stat(path)).isFile()) throw new Error('Invalid file.');
  const file = await open(path, 'r');
  try {
    const initial = await file.stat();
    if (!initial.isFile() || initial.size > MAX_BYTES) throw new Error('Invalid file.');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_BYTES || bytesRead !== initial.size ||
      (await file.stat()).size !== initial.size) throw new Error('File changed.');
    return JSON.parse(buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, ''));
  } finally { await file.close(); }
}

async function main(args) {
  if (!(args.length === 1 && args[0] === '--template') &&
    !(args.length === 2 && args[0] === '--review' && !args[1].startsWith('-'))) {
    throw new Error('Invalid arguments.');
  }
  const revision = head(ROOT);
  if (git(ROOT, ['status', '--porcelain', '--untracked-files=normal']).trim()) {
    throw new Error('Clean checkout required.');
  }
  if (args[0] === '--template') {
    console.log(JSON.stringify(template(revision), null, 2));
    return 0;
  }
  const packet = await readPacket(args[1]);
  const result = review(packet, revision);
  console.log(JSON.stringify(result, null, 2));
  return result.status === 'RECORDED_FOR_REVIEW' ? 0 : result.status === 'BLOCKED' ? 1 : 2;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(() => {
    console.error('INCOMPLETE | Use a clean checkout and a valid local UAT packet. No raw evidence printed.');
    process.exitCode = 2;
  });
}
