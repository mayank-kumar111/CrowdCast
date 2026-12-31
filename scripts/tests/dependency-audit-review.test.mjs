import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewNpm, reviewPython, run } from '../review-dependency-audits.mjs';

const npm = () => ({ auditReportVersion: 2, vulnerabilities: {}, metadata: {
  vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 },
  dependencies: { total: 10 }
} });
const python = () => ({ dependencies: [{ name: 'sample', version: '1.0', vulns: [] }], fixes: [] });
function finding() {
  const data = npm();
  data.vulnerabilities.sample = { severity: 'high', via: [{ title: 'fixture' }] };
  data.metadata.vulnerabilities.high = data.metadata.vulnerabilities.total = 1;
  return data;
}
test('valid npm report distinguishes no reported findings from high findings', () => {
  assert.equal(reviewNpm(npm()).status, 'NO_REPORTED_FINDINGS');
  assert.equal(reviewNpm(finding()).high, 1);
});
test('npm errors, unknown versions, empty inventory and inconsistent totals fail closed', () => {
  for (const data of [{}, null, {...npm(), error: {}}, {...npm(), auditReportVersion: 3},
    {...npm(), metadata: {...npm().metadata, dependencies: {total: 0}}},
    {...finding(), vulnerabilities: {}}, {...npm(), vulnerabilities: {a: {severity:'unknown',via:[1]}}}]) {
    assert.equal(reviewNpm(data).status, 'INCOMPLETE');
  }
});
test('Python accepts reported absence or counts findings without inventing severity', () => {
  assert.equal(reviewPython(python()).status, 'NO_REPORTED_FINDINGS');
  const data = python();
  data.dependencies[0].vulns.push({id:'PYSEC-test',fix_versions:[]});
  assert.deepEqual(reviewPython(data), {status:'FINDINGS',total:1,affected:1,packages:1});
});
test('Python refuses skipped, duplicated, empty, malformed and auto-fixed reports', () => {
  for (const data of [{}, {...python(), dependencies: []},
    {...python(), dependencies: [{ name:'a',skip_reason:'unresolved' }]},
    {...python(), dependencies: [{name:'a_b',version:'1',vulns:[]},{name:'a-b',version:'1',vulns:[]}]},
    {...python(), dependencies: [{name:'a',version:'1',vulns:[{id:'x'}]}]},
    {...python(), fixes:[{}]}]) assert.equal(reviewPython(data).status,'INCOMPLETE');
});
test('CLI aggregates statuses, handles BOM and never prints raw errors or evidence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-review-'));
  const paths = ['sa','sr','ca','cr','ml'].map(n => join(dir,n));
  try {
    paths.forEach((p,i) => writeFileSync(p,'\uFEFF'+JSON.stringify(i===4?python():npm())));
    const lines = [];
    assert.equal(run(paths, s => lines.push(s)),0);
    writeFileSync(paths[0],JSON.stringify(finding()));
    assert.equal(run(paths, s => lines.push(s)),1);
    writeFileSync(paths[4],JSON.stringify({error:'SENSITIVE_FIXTURE'}));
    assert.equal(run(paths, s => lines.push(s)),2);
    assert.equal(run(paths.slice(1), s => lines.push(s)),2);
    assert.equal(run([paths[0],...paths.slice(0,4)],s=>lines.push(s)),2);
    assert.ok(!lines.join('\n').includes('SENSITIVE_FIXTURE'));
    assert.ok(!lines.join('\n').includes(dir));
    rmSync(paths[4]);
    assert.equal(run(paths,()=>{}),2);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('repeated advisory ID with identical fix and alias evidence counts once', () => {
  const data = python();
  const advisory = {id:'PYSEC-fixture',fix_versions:['1.2.2'],aliases:['CVE-fixture','GHSA-fixture']};
  data.dependencies[0].vulns.push({...advisory,description:'first'},
    {...advisory,aliases:[...advisory.aliases].reverse(),description:'second'});
  assert.deepEqual(reviewPython(data), {status:'FINDINGS',total:1,affected:1,packages:1});
});
test('repeated advisory ID with conflicting fixes or aliases remains incomplete', () => {
  const advisory = {id:'PYSEC-fixture',fix_versions:['1.2.2'],aliases:['CVE-fixture']};
  for (const change of [{fix_versions:['1.2.3']},{aliases:['CVE-other']},{aliases:'invalid'}]) {
    const data = python();
    data.dependencies[0].vulns.push(advisory,{...advisory,...change});
    assert.equal(reviewPython(data).status,'INCOMPLETE');
  }
});
