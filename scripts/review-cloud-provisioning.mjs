// Offline review packet validator. Never connects, creates, provisions, deploys,
// enables credentials, runs SQL, or infers authorization from attestations.
import { open } from 'node:fs/promises';
import { git, head, ROOT, isMain } from './workflow-git.mjs';

const STAGES=Object.freeze({
  target_creation:['quota_cost_review','provider_inventory','synthetic_isolation_plan','rollback_plan'],
  initialization:['new_target_metadata','owner_and_empty_catalog_review','services_disconnected','initializer_review'],
  credential_enablement:['initializer_transaction_evidence','disabled_role_inventory','backup_restore_evidence','credential_rotation_review'],
  deployment:['actual_role_login_scope_evidence','test_clerk_identity_mapping','render_service_config_review','startup_rollback_review'],
  hosted_verification:['staging_deployment_evidence','api_and_ml_health_evidence','workers_and_provider_writes_off','independent_operator_review'],
});
const stageNames=Object.keys(STAGES);
const keys=Object.values(STAGES).flat();
const forbidden=['ep-frosty-sound-axbsjoef','ep-solitary-mode-ax285iot'];
const forbiddenBranches=['br-divine-glitter-ax8a7754','br-icy-thunder-ax9yko44'];
const knownProject='lively-bonus-64379154';
const serviceIds={workspace:'tea-db4u102d0e5s73dgfckg',client:'srv-dbc8dle1egvs739rijsg',
  api:'srv-dbc8di3l550s73bl1shg',ml:'srv-dbc8d68n74is73fnfb90'};
const maxBytes=32*1024;
const maxAgeDays=7;
const day=86400000;

const object=value=>value!==null && typeof value==='object' && !Array.isArray(value) && Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,fields)=>object(value) && Object.keys(value).length===fields.length && fields.every(k=>Object.hasOwn(value,k));
const text=(value,regex)=>typeof value==='string' && value.trim()===value && regex.test(value);

export function requiredEvidence(stage) {
  const index=stageNames.indexOf(stage);
  if(index<0)throw new Error('Unknown review stage.');
  return stageNames.slice(0,index+1).flatMap(s=>STAGES[s]);
}

export function template() {
  return {schema_version:1,stage:'target_creation',reviewed_commit:null,
    budget:{incremental_monthly_cents:null,one_time_cents:null,quota_fits:null},
    target:null,render:null,evidence:Object.fromEntries(keys.map(k=>[k,null]))};
}
function validTarget(t) {
  if(!exact(t,['isolation','project_id','branch_id','direct_host','database','owner']))return false;
  const host=t.direct_host;
  if(!['fresh_project','fresh_independent_branch'].includes(t.isolation) ||
    !text(t.project_id,/^[a-z0-9][a-z0-9-]{0,59}$/) || !text(t.branch_id,/^br-[a-z0-9-]{1,57}$/) ||
    forbiddenBranches.includes(t.branch_id) || (t.isolation==='fresh_project' && t.project_id===knownProject) ||
    !text(host,/^ep-[a-z0-9-]+\.(?:[a-z0-9-]+\.){1,2}aws\.neon\.tech$/) ||
    /-pooler/.test(host.split('.')[0]) || forbidden.some(e=>host.split('.')[0]===e||host.split('.')[0].startsWith(e+'-')) ||
    !text(t.database,/^crowdcast_staging_cloud_[a-z0-9_]{1,32}$/) ||
    !['crowdcast_staging_owner','crowdcast_staging_migrator'].includes(t.owner))return false;
  return true;
}
function validRender(r){
  return exact(r,[...Object.keys(serviceIds),'auto_deploy_off']) &&
    Object.entries(serviceIds).every(([k,v])=>r[k]===v) && r.auto_deploy_off===true;
}
function reviewed(e,now){
  if(!exact(e,['reference','reviewed_on']) ||
    !text(e.reference,/^EV-[A-Z0-9][A-Z0-9-]{0,63}$/) ||
    !text(e.reviewed_on,/^\d{4}-\d{2}-\d{2}$/))return false;
  const time=Date.parse(e.reviewed_on+'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===e.reviewed_on &&
    time<=now && Math.floor((now-time)/day)<=maxAgeDays;
}

// Structural validation and missing gates only, no external evidence retrieval.
// Unknown fields are rejected (including approval tokens, secrets, URLs).
export function reviewPacket(packet,{revision,now=Date.now()}={}){
  if(!exact(packet,['schema_version','stage','reviewed_commit','budget','target','render','evidence']) ||
    packet.schema_version!==1 || !stageNames.includes(packet.stage) ||
    !exact(packet.budget,['incremental_monthly_cents','one_time_cents','quota_fits']) ||
    !exact(packet.evidence,keys) ||
    !text(revision,/^[a-f0-9]{40}$/) || !Number.isFinite(now))
    throw new Error('Invalid review packet schema.');
  const required=requiredEvidence(packet.stage), missing=[];
  if(packet.reviewed_commit!==revision)missing.push('reviewed_commit');
  // This phase has a zero incremental-cost ceiling, not a live billing quote.
  // Any paid or unknown amount requires a new review outside this packet.
  if(packet.budget.incremental_monthly_cents!==0 || packet.budget.one_time_cents!==0 ||
    packet.budget.quota_fits!==true)missing.push('zero_cost_and_quota_review');
  const idx=stageNames.indexOf(packet.stage);
  if((idx>=1 || packet.target!==null) && !validTarget(packet.target))missing.push('reviewed_isolated_target');
  if((idx>=3 || packet.render!==null) && !validRender(packet.render))missing.push('reviewed_render_inventory');
  const seen=new Set();
  for(const k of keys){
    // Reject unexpected evidence shapes even for a later stage; no arbitrary
    // free-text fields, secrets, URL payloads or approval claims are accepted.
    if(packet.evidence[k]!==null && !reviewed(packet.evidence[k],now)) {
      if(required.includes(k))missing.push(k);else throw new Error('Invalid future evidence entry.');
    } else if(required.includes(k)) {
      if(packet.evidence[k]===null)missing.push(k);
      else if(seen.has(packet.evidence[k].reference))missing.push(k);
      else seen.add(packet.evidence[k].reference);
    }
  }
  return {stage:packet.stage,packet_complete:missing.length===0,missing,
    live_evidence_verified:false,approval_granted:false,provisioning_allowed:false};
}

async function readPacket(path){
  const file=await open(path,'r');
  try {
    const stat=await file.stat();
    if(!stat.isFile() || stat.size>maxBytes)throw new Error('Review file exceeds supported bounds.');
    const buffer=Buffer.alloc(maxBytes+1);
    let offset=0;
    while(offset<buffer.length){
      const {bytesRead}=await file.read(buffer,offset,buffer.length-offset,offset);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    if(offset>maxBytes)throw new Error('Review file exceeds supported bounds.');
    return JSON.parse(buffer.subarray(0,offset).toString('utf8'));
  } finally { await file.close(); }
}
function cleanRevision(){
  if(git(ROOT,['status','--porcelain=v1','--untracked-files=all']).trim())throw new Error('Review requires clean checkout.');
  return head(ROOT);
}

if(isMain(import.meta.url)){
  try{
    const args=process.argv.slice(2);
    if(!args.length || (args.length===1 && args[0]==='--plan')){
      console.log('OFFLINE PLAN | '+stageNames.length+' review stages; zero incremental-cost ceiling; no cloud requests.');
      for(const stage of stageNames)console.log(stage+' | '+STAGES[stage].length+' evidence entries');
      console.log('Approval and provisioning remain blocked.');
    }else if(args.length===1 && args[0]==='--template'){
      console.log(JSON.stringify(template(),null,2));
    }else if(args.length===2 && args[0]==='--review'){
      const result=reviewPacket(await readPacket(args[1]),{revision:cleanRevision()});
      // Fixed enumerated stage and missing gate names only; no packet values.
      console.log((result.packet_complete?'COMPLETE FOR REVIEW':'INCOMPLETE')+' | '+result.stage);
      for(const gate of result.missing)console.log('PENDING | '+gate);
      console.log('Live evidence unverified; approval NOT GRANTED; provisioning BLOCKED.');
      if(!result.packet_complete)process.exitCode=1;
    }else throw new Error('Unknown mode.');
  }catch{
    console.error('Offline provisioning review refused: check schema, file, clean checkout and review stage.');
    process.exitCode=1;
  }
}
