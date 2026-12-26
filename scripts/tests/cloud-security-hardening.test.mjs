import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import checksums from '../../server/src/db/migrationChecksum.js';
import {loadPlan} from '../prepare-cloud-staging.mjs';
import {isolationConfig,verifyConnectIsolation,connectSql} from '../verify-cloud-connect-isolation.mjs';

const {migrationChecksum:hash,matchesMigrationChecksum:matches}=checksums;
const lf="-- immutable\nSELECT 'unchanged';\n";
const crlf=lf.replace(/\n/g,'\r\n');

test('raw legacy hashes match in both directions across uniform line endings',()=>{
  assert.notEqual(hash(lf),hash(crlf));
  for (const sql of [lf,crlf]) for (const stored of [hash(lf),hash(crlf)]) assert.equal(matches(sql,stored),true);
  assert.equal(matches('SELECT 1;',hash('SELECT 1;')),true);
});
test('no whitespace, SQL, final newline, mixed endings, bare CR or malformed checksum is ignored',()=>{
  for (const changed of [lf.replace('unchanged','edited'),lf+' ',lf.trimEnd(),lf.replace('SELECT','select'),
    lf.replace('\n','\r\n'),lf.replace(/\n/g,'\r'), '\uFEFF'+lf]) assert.equal(matches(changed,hash(lf)),false,JSON.stringify(changed));
  for (const stored of [null,undefined,'x'.repeat(64),hash(lf).toUpperCase()]) assert.equal(matches(lf,stored),false);
  const mixed=lf.replace('\n','\r\n');assert.equal(matches(mixed,hash(mixed)),true);
});

test('all twelve repository migration files match their Windows and Linux raw hashes',async()=>{
  const {migrations}=await loadPlan();
  assert.equal(migrations.length,12);
  for(const m of migrations){
    const unix=m.sql.replace(/\r\n/g,'\n'),windows=unix.replace(/\n/g,'\r\n');
    assert.ok(matches(unix,hash(windows)),m.filename);
    assert.ok(matches(windows,hash(unix)),m.filename);
    assert.equal(m.checksum,hash(m.sql));
  }
});

const p='CROWDCAST_CLOUD_STAGING_',host='ep-isolated-fixture.c-4.us-east-2.aws.neon.tech',
  database='crowdcast_staging_cloud_fixture',user='crowdcast_staging_migrator';
const env={[p+'APPROVAL']:'review-initialized-connect-isolation',[p+'OWNER_NAME']:user,
  [p+'DATABASE_NAME']:database,[p+'REVIEWED_DIRECT_HOST']:host,[p+'FRESH_NONPRODUCTION_CONFIRMED']:'yes',
  [p+'OWNER_DATABASE_URL']:'postgresql://'+user+':fake-secret@'+host+'/'+database+'?sslmode=verify-full'};
const config=isolationConfig(env);
test('requires exact review token, restricted migrator and direct verified TLS',()=>{
  assert.equal(config.ssl.rejectUnauthorized,true);
  for(const patch of [{APPROVAL:'initialize-empty-synthetic-staging'},{APPROVAL:'review-empty-synthetic-staging'},
    {OWNER_NAME:'crowdcast_staging_owner'},{FRESH_NONPRODUCTION_CONFIRMED:'no'},
    {OWNER_DATABASE_URL:env[p+'OWNER_DATABASE_URL'].replace('verify-full','require')},
    ...['ep-frosty-sound-axbsjoef','ep-isolated-fixture-pooler'].map(endpoint=>{
      const h=endpoint+'.c-4.us-east-2.aws.neon.tech';
      return {REVIEWED_DIRECT_HOST:h,OWNER_DATABASE_URL:env[p+'OWNER_DATABASE_URL'].replace(host,h)};
    })])
    assert.throws(()=>isolationConfig({...env,...Object.fromEntries(Object.entries(patch).map(([k,v])=>[p+k,v]))}));
});

const roles=['api','worker','ml','platform'];
const good=roles.map(role=>({login:'crowdcast_cloud_staging_'+role+'_login',disabled_safe:true,
  memberships:['crowdcast_'+role+'_runtime'],no_privileged_membership:true,group_safe:true,target_connect:true,other_connect_denied:true}));
function fake({identity={database,owner:user,login:user,owner_ok:true},grants=good,fail=false}={}) {
  const calls=[];
  return {calls,client:{query:async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('AS owner_ok'))return {rows:[identity]};
    if(sql===connectSql){if(fail)throw Error('fixture failure');return {rows:grants};}
    return {rows:[]};
  }}};
}
test('read-only catalog audit permits only exact four disabled isolated logins; always rolls back',async()=>{
  const f=fake();const result=await verifyConnectIsolation(f.client,config);
  assert.equal(result.length,10);assert.ok(result.every(r=>r.ok));
  assert.deepEqual(f.calls.map(x=>x.sql),['BEGIN READ ONLY',f.calls[1].sql,connectSql,'ROLLBACK']);
  assert.equal(f.calls[2].params[0].length,4);
  assert.match(connectSql,/d.datallowconn AND d.datname<>current_database\(\)/);
  assert.match(connectSql,/has_database_privilege\(r.oid,d.oid,'CONNECT'\)/);
});
test('blocks missing or duplicate roles, elevated memberships, enabled group/login and sibling CONNECT',async()=>{
  for(const patch of [{disabled_safe:false},{group_safe:false},{no_privileged_membership:false},
    {memberships:['crowdcast_worker_runtime']},{target_connect:false},{other_connect_denied:false},{other_connect_denied:null}]){
    const f=fake({grants:[{...good[0],...patch},...good.slice(1)]});
    assert.ok((await verifyConnectIsolation(f.client,config)).some(r=>!r.ok));
    assert.equal(f.calls.at(-1).sql,'ROLLBACK');
  }
  for(const grants of [good.slice(1),[good[0],good[0],...good.slice(2)]]){
    const f=fake({grants});assert.ok((await verifyConnectIsolation(f.client,config)).some(r=>!r.ok));
  }
  const bad=fake({identity:{database:'other',owner:user,login:user,owner_ok:true}});
  assert.deepEqual(await verifyConnectIsolation(bad.client,config),[{name:'restricted staging identity',ok:false}]);
  assert.equal(bad.calls.length,3);
  const fail=fake({fail:true});await assert.rejects(verifyConnectIsolation(fail.client,config));assert.equal(fail.calls.at(-1).sql,'ROLLBACK');
});
test('offline plan never connects, unknown or unapproved check refuses',()=>{
  const cli=new URL('../verify-cloud-connect-isolation.mjs',import.meta.url);
  const path=fileURLToPath(cli);
  const run=(...args)=>spawnSync(process.execPath,[path,...args],{encoding:'utf8',env:{}});
  const plan=run('--plan');assert.equal(plan.status,0);assert.match(plan.stdout,/no connection/);
  assert.equal(run('--apply').status,1);assert.equal(run('--check').status,1);
});
