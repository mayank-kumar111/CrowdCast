import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {reviewConfig,matchesInventory,siblingEvidence,reviewSystemDatabases,inventorySql,siblingSql} from '../review-neon-system-isolation.mjs';
import {connectSql} from '../verify-cloud-connect-isolation.mjs';

const p='CROWDCAST_CLOUD_STAGING_', host='ep-proud-recipe-bnui8zjp.c-10.us-east-2.aws.neon.tech',
  database='crowdcast_staging_cloud_isolated', user='crowdcast_staging_migrator';
const env={[p+'APPROVAL']:'review-neon-system-databases',[p+'REVIEWED_DIRECT_HOST']:host,
  [p+'DATABASE_NAME']:database,[p+'OWNER_NAME']:user,[p+'FRESH_NONPRODUCTION_CONFIRMED']:'yes',
  [p+'OWNER_DATABASE_URL']:'postgresql://'+user+':fake@'+host+'/'+database+'?sslmode=verify-full'};
const config=reviewConfig(env);
const roles=['api','ml','platform','worker'];
const logins=roles.map(r=>'crowdcast_cloud_staging_'+r+'_login');
const inventory=[[database,user,true,false,false],['postgres','cloud_admin',true,false,true],
  ['template0','cloud_admin',false,true,true],['template1','cloud_admin',true,true,true]]
  .map(([name,owner,connectable,template,public_connect])=>({name,owner,connectable,template,
    public_connect,owner_public_only:name!==database,runtime_connect:logins}));
const grants=roles.map((role,i)=>({login:logins[i],disabled_safe:true,group_safe:true,
  no_privileged_membership:true,memberships:['crowdcast_'+role+'_runtime'],target_connect:true,other_connect_denied:false}));
const sibling=name=>({database:name,reviewer:user,login:user,readonly:true,role_count:4,
  provider_owned:true,no_persistent_create:true,no_temp:true,no_relation_access:true,no_function_execute:true,no_extra_objects:true});

test('exact reviewed isolated endpoint, restricted identity and separate token only',()=>{
  assert.equal(config.ssl.rejectUnauthorized,true);
  for(const patch of [{[p+'APPROVAL']:'review-initialized-connect-isolation'},
    {[p+'OWNER_NAME']:'crowdcast_staging_owner'},{[p+'DATABASE_NAME']:'postgres'},
    {[p+'REVIEWED_DIRECT_HOST']:host.replace('bnui8zjp','other')},
    {[p+'OWNER_DATABASE_URL']:env[p+'OWNER_DATABASE_URL'].replace('verify-full','require')},
    {NODE_TLS_REJECT_UNAUTHORIZED:'0'}]) assert.throws(()=>reviewConfig({...env,...patch}));
});

test('inventory accepts only exact provider-owned siblings with PUBLIC grant source',()=>{
  assert.ok(matchesInventory(inventory));
  for(const patch of [{owner:'crowdcast_staging_migrator'},{public_connect:false},
    {template:true},{connectable:false},{owner_public_only:false},{runtime_connect:logins.slice(1)}])
    assert.equal(matchesInventory([inventory[0],{...inventory[1],...patch},...inventory.slice(2)]),false);
  for(const rows of [inventory.slice(1),[...inventory,{...inventory[1],name:'extra'}],
    [inventory[0],inventory[1],inventory[1],inventory[3]]]) assert.equal(matchesInventory(rows),false);
  assert.equal(matchesInventory([{...inventory[0],public_connect:true},...inventory.slice(1)]),false);
});

test('sibling evidence distinguishes ownership, CREATE, TEMP, relation and function access',()=>{
  assert.ok(siblingEvidence(sibling('postgres'),'postgres',user).every(r=>r.ok));
  for(const key of ['provider_owned','no_persistent_create','no_temp','no_relation_access','no_function_execute','no_extra_objects'])
    for(const value of [false,null,undefined,'true']) assert.ok(siblingEvidence({...sibling('postgres'),[key]:value},'postgres',user).some(r=>!r.ok));
  for(const patch of [{database:'template1'},{reviewer:'cloud_admin'},{login:'other'},{readonly:false},{role_count:3}])
    assert.equal(siblingEvidence({...sibling('postgres'),...patch},'postgres',user).length,1);
});

function mock({rows=inventory,roleRows=grants,fail=false}={}) {
  const connections=[],calls=[];
  class Client {
    constructor(config){this.db=config.database; connections.push(this.db);}
    async connect(){}
    async end(){calls.push([this.db,'end']);}
    async query(sql){
      calls.push([this.db,sql]);
      if(sql.includes('AS owner_ok'))return {rows:[{database,owner:user,login:user,owner_ok:true}]};
      if(sql===connectSql)return {rows:roleRows};
      if(sql===inventorySql)return {rows};
      if(sql===siblingSql){if(fail)throw Error('failure');return {rows:[sibling(this.db)]};}
      return {rows:[]};
    }
  }
  return {Client,connections,calls};
}
test('review connects to only exact three databases, always read-only and never authorizes release',async()=>{
  const f=mock(),results=await reviewSystemDatabases(config,f.Client);
  assert.deepEqual(f.connections,[database,'postgres','template1']);
  assert.equal(results.filter(r=>!r.ok).length,5);
  assert.equal(results.at(-1).ok,false);
  assert.equal(f.calls.filter(c=>c[1]==='BEGIN READ ONLY').length,4);
  assert.equal(f.calls.filter(c=>c[1]==='ROLLBACK').length,4);
  assert.ok(f.calls.every(c=>/^(BEGIN READ ONLY|ROLLBACK|SELECT |WITH runtime|end)/.test(c[1])));
});
test('unexpected database or unsafe role aborts before sibling connection',async()=>{
  for(const input of [{rows:[...inventory,{...inventory[1],name:'extra'}]},
    {roleRows:[{...grants[0],disabled_safe:false},...grants.slice(1)]}]) {
    const f=mock(input);assert.ok((await reviewSystemDatabases(config,f.Client)).some(r=>!r.ok));
    assert.deepEqual(f.connections,[database]);
  }
  const f=mock();await assert.rejects(reviewSystemDatabases({...config,host:'other'},f.Client));assert.equal(f.connections.length,0);
});
test('sibling query failure rolls back, disconnects, and stops',async()=>{
  const f=mock({fail:true});await assert.rejects(reviewSystemDatabases(config,f.Client));
  assert.deepEqual(f.connections,[database,'postgres']);
  assert.deepEqual(f.calls.slice(-2),[['postgres','ROLLBACK'],['postgres','end']]);
});
test('offline plan and refusal paths never authorize a connection',()=>{
  const path=fileURLToPath(new URL('../review-neon-system-isolation.mjs',import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[path,...args],{env:{},encoding:'utf8'});
  assert.match(run('--plan').stdout,/no connection/);assert.equal(run('--plan').status,0);
  assert.equal(run('--apply').status,1);assert.equal(run('--check').status,1);
});
