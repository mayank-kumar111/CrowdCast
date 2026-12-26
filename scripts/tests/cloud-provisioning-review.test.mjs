import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,copyFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reviewPacket,requiredEvidence,template} from '../review-cloud-provisioning.mjs';

const revision='a'.repeat(40), now=Date.UTC(2026,11,26,12);
const options={revision,now};
const target={isolation:'fresh_project',project_id:'fresh-synthetic-project',branch_id:'br-new-synthetic',
  direct_host:'ep-new-synthetic.c-4.us-east-2.aws.neon.tech',database:'crowdcast_staging_cloud_test',owner:'crowdcast_staging_owner'};
const render={workspace:'tea-db4u102d0e5s73dgfckg',client:'srv-dbc8dle1egvs739rijsg',
  api:'srv-dbc8di3l550s73bl1shg',ml:'srv-dbc8d68n74is73fnfb90',auto_deploy_off:true};
function packet(stage='target_creation'){
  const p=template();p.stage=stage;p.reviewed_commit=revision;
  p.budget={incremental_monthly_cents:0,one_time_cents:0,quota_fits:true};
  if(stage!=='target_creation')p.target={...target};
  if(['deployment','hosted_verification'].includes(stage))p.render={...render};
  requiredEvidence(stage).forEach((k,i)=>p.evidence[k]={reference:'EV-FIXTURE-'+i,reviewed_on:'2026-12-26'});
  return p;
}
test('template lists five ordered stages, all evidence pending, no approval',()=>{
  const p=template(),r=reviewPacket(p,options);
  assert.equal(Object.keys(p.evidence).length,20);
  assert.equal(r.packet_complete,false);assert.equal(r.missing.length,6);
  assert.equal(r.approval_granted,false);assert.equal(r.provisioning_allowed,false);
});
test('complete packet is only reviewable, never verified or authorized',()=>{
  for(const stage of ['target_creation','initialization','credential_enablement','deployment','hosted_verification']){
    const result=reviewPacket(packet(stage),options);
    assert.equal(result.packet_complete,true);assert.deepEqual(result.missing,[]);
    assert.equal(result.live_evidence_verified,false);assert.equal(result.approval_granted,false);
    assert.equal(result.provisioning_allowed,false);
  }
});
test('later stages require all previous stages and new evidence',()=>{
  const p=packet('hosted_verification');p.evidence.rollback_plan=null;p.evidence.actual_role_login_scope_evidence=null;
  assert.deepEqual(reviewPacket(p,options).missing,['rollback_plan','actual_role_login_scope_evidence']);
  assert.throws(()=>requiredEvidence('activation'));
});
test('unknown, positive, negative, noninteger, or string costs and unavailable quota block review',()=>{
  for(const budget of [{incremental_monthly_cents:1},{one_time_cents:100},{incremental_monthly_cents:null},
    {one_time_cents:-1},{incremental_monthly_cents:'0'},{one_time_cents:0.5},{quota_fits:false}]){
    const p=packet();Object.assign(p.budget,budget);
    assert.deepEqual(reviewPacket(p,options).missing,['zero_cost_and_quota_review']);
  }
});
test('wrong commit, stale, impossible, future, duplicate or malformed evidence cannot complete a packet',()=>{
  const p=packet();p.reviewed_commit='b'.repeat(40);
  assert.deepEqual(reviewPacket(p,options).missing,['reviewed_commit']);
  for(const date of ['2026-12-18','2026-12-27','2026-02-30','2026-12-26\n']){
    const e=packet();e.evidence.quota_cost_review.reviewed_on=date;
    assert.deepEqual(reviewPacket(e,options).missing,['quota_cost_review']);
  }
  const d=packet();d.evidence.rollback_plan.reference=d.evidence.provider_inventory.reference;
  assert.ok(reviewPacket(d,options).missing.includes('rollback_plan'));
  const u=packet();u.evidence.quota_cost_review.reference='https://example.com/private?token=x';
  assert.ok(reviewPacket(u,options).missing.includes('quota_cost_review'));
});
test('old production, clone, compute variants, pooler and owner/database mismatches blocked',()=>{
  const mutations=[{branch_id:'br-divine-glitter-ax8a7754'},{branch_id:'br-icy-thunder-ax9yko44'},
    {project_id:'lively-bonus-64379154'},{database:'neondb'},{owner:'neondb_owner'},
    ...['ep-frosty-sound-axbsjoef','ep-solitary-mode-ax285iot-fmk','ep-new-synthetic-pooler'].map(e=>({direct_host:e+'.c-4.us-east-2.aws.neon.tech'}))];
  for(const mutation of mutations){
    const p=packet('initialization');Object.assign(p.target,mutation);
    assert.ok(reviewPacket(p,options).missing.includes('reviewed_isolated_target'));
  }
  const p=packet('initialization');p.target={...target,isolation:'fresh_independent_branch',project_id:'lively-bonus-64379154'};
  assert.equal(reviewPacket(p,options).packet_complete,true);
});
test('deployment is scoped to reviewed Render inventory and disabled auto-deploy',()=>{
  for(const patch of [{api:'srv-wrong'},{ml:'srv-wrong'},{workspace:'tea-other'},{auto_deploy_off:false}]){
    const p=packet('deployment');Object.assign(p.render,patch);
    assert.ok(reviewPacket(p,options).missing.includes('reviewed_render_inventory'));
  }
});
test('unknown approval, secret fields or evidence keys are refused and cannot grant authority',()=>{
  for(const patch of [{approval_granted:true},{database_url:'postgresql://secret'},{schema_version:2},
    {evidence:{...template().evidence,secret:'private'}}])
    assert.throws(()=>reviewPacket({...packet(),...patch},options));
  const p=packet();p.evidence.rollback_plan.password='private';
  const result=reviewPacket(p,options);
  assert.ok(result.missing.includes('rollback_plan'));assert.ok(!JSON.stringify(result).includes('private'));
});
test('offline CLI only reviews clean exact Git head, never echoes evidence, refuses unknown mode and oversized file',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'crowdcast-review-test-'));
  const repo=join(temp,'repo'),scripts=join(repo,'scripts'),review=join(temp,'review.json');
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)));
  const run=(command,args)=>spawnSync(command,args,{cwd:repo,env,encoding:'utf8',timeout:15000,windowsHide:true});
  // The entire CLI test uses a disposable local Git repository, no remotes.
  try{
    await mkdir(scripts,{recursive:true});
    for(const name of ['review-cloud-provisioning.mjs','workflow-git.mjs'])
      await copyFile(new URL('../'+name,import.meta.url),join(scripts,name));
    const git=(...args)=>{
      const r=run('git',['-c','user.name=Review Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath='+join(temp,'no-hooks'),...args]);
      assert.equal(r.status,0,r.stderr);return r.stdout.trim();
    };
    git('init','-q','--template=');git('add','.');git('commit','-qm','fixture');
    const commit=git('rev-parse','HEAD');
    const p=packet();p.reviewed_commit=commit;
    const today=new Date().toISOString().slice(0,10);
    for(const k of requiredEvidence(p.stage))p.evidence[k].reviewed_on=today;
    await writeFile(review,JSON.stringify(p));
    const cli=(...args)=>run(process.execPath,[join(scripts,'review-cloud-provisioning.mjs'),...args]);
    const complete=cli('--review',review);
    assert.equal(complete.status,0,complete.stderr);assert.match(complete.stdout,/provisioning BLOCKED/);
    assert.ok(!complete.stdout.includes('EV-FIXTURE'));
    const unknown=cli('--apply');assert.equal(unknown.status,1);
    await writeFile(join(repo,'untracked.txt'),'dirty');
    assert.equal(cli('--review',review).status,1);
    await rm(join(repo,'untracked.txt'));
    await writeFile(review,'x'.repeat(32769));
    assert.equal(cli('--review',review).status,1);
  }finally{await rm(temp,{recursive:true,force:true});}
});

test('offline review recognizes dedicated migration owner but does not grant authority',()=>{
  const p=packet('initialization');p.target.owner='crowdcast_staging_migrator';
  const result=reviewPacket(p,options);
  assert.equal(result.packet_complete,true);assert.equal(result.approval_granted,false);
  assert.equal(result.provisioning_allowed,false);
  p.target.owner='cloud_admin';
  assert.ok(reviewPacket(p,options).missing.includes('reviewed_isolated_target'));
});
