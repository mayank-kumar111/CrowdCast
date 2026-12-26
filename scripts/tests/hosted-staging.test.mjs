import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hostedConfig,verifyHostedStaging,readinessChecks} from '../verify-hosted-staging.mjs';

const now=Date.UTC(2026,11,26);
const issuer='https://fixture.clerk.accounts.dev';
const user='user_fixture';
const jwt=(claims={})=>'e30.'+Buffer.from(JSON.stringify({iss:issuer,sub:user,exp:now/1000+60,...claims})).toString('base64url')+'.fixture';
const env={CROWDCAST_HOSTED_STAGING_VERIFY:'1',CROWDCAST_HOSTED_STAGING_API_URL:'https://crowdcast-staging-api-test.onrender.com',
  CROWDCAST_HOSTED_STAGING_CLERK_ISSUER:issuer,CROWDCAST_HOSTED_STAGING_PLATFORM_USER_ID:user,
  CROWDCAST_HOSTED_STAGING_PLATFORM_TOKEN:jwt(),CROWDCAST_HOSTED_STAGING_DRAFT_SLUG:'draft-fixture'};
const config=hostedConfig(env,now);
const reply=(status,payload)=>new Response(JSON.stringify(payload),{status});
const yes=data=>reply(200,{success:true,data});
const checks=Object.fromEntries(readinessChecks.map(k=>[k,true]));
const readiness={ready:false,checks,release_evidence:{activation_approval:'not_granted'}};

test('requires explicit reviewed canonical Render staging API origin',()=>{
  for(const origin of ['http://crowdcast-staging-api.onrender.com','https://crowdcast-api.onrender.com',
    'https://crowdcast-staging-api.onrender.com.evil.test','https://crowdcast-staging-api.onrender.com/',
    'https://crowdcast-staging-api.onrender.com:443','https://user@crowdcast-staging-api.onrender.com',
    'https://crowdcast-staging-api.onrender.com?x=1','http://127.0.0.1:5050']){
    assert.throws(()=>hostedConfig({...env,CROWDCAST_HOSTED_STAGING_API_URL:origin},now));
  }
  assert.throws(()=>hostedConfig({...env,CROWDCAST_HOSTED_STAGING_VERIFY:'0'},now));
});
test('refuses expired, foreign issuer, wrong identity, or active-organization tokens',()=>{
  for(const claims of [{exp:now/1000},{iss:'https://prod.example.com'},{sub:'user_other'},{org_id:'org_other'},{o:{id:'org_other'}}]){
    assert.throws(()=>hostedConfig({...env,CROWDCAST_HOSTED_STAGING_PLATFORM_TOKEN:jwt(claims)},now));
  }
  assert.throws(()=>hostedConfig({...env,CROWDCAST_HOSTED_STAGING_CLERK_ISSUER:'https://prod.example.com'},now));
});
test('every safety flag and explicit blocked activation are required before further requests',async()=>{
  for(const d of [{...readiness,ready:true},{...readiness,release_evidence:{}},
    ...readinessChecks.map(key=>({...readiness,checks:{...checks,[key]:false}}))]){
    let count=0;
    const result=await verifyHostedStaging(config,async()=>{count++;return yes(d);});
    assert.equal(count,1);assert.equal(result[0].ok,false);
  }
});
test('identity mismatch stops all subsequent checks',async()=>{
  let count=0;
  const results=await verifyHostedStaging(config,async()=>++count===1?yes(readiness):yes({user_id:'user_foreign',organization_id:null}));
  assert.equal(count,2);assert.equal(results[1].ok,false);
});
test('fixed GET only, redirects blocked, bearer only on authenticated probes',async()=>{
  const calls=[];
  const results=await verifyHostedStaging(config,async(url,opts)=>{
    calls.push([url,opts]);
    const path=new URL(url).pathname;
    if(path.endsWith('/platform/readiness'))return yes(readiness);
    if(path.endsWith('/auth/me'))return yes({user_id:user,organization_id:null});
    if(path.endsWith('/health'))return reply(200,{success:true,timestamp:'fixture'});
    if(path.endsWith('/ready'))return reply(200,{success:true,status:'ready',checks:{database:'ok'}});
    if(path.endsWith('/venues'))return yes([{slug:'science-express'}]);
    return reply(path.endsWith('/slots')?404:opts.headers.authorization?403:401,{success:false});
  });
  assert.equal(results.length,9);assert.ok(results.every(r=>r.ok));
  assert.ok(calls.every(([url,o])=>url.startsWith(config.origin+'/api/')&&o.method==='GET'&&o.redirect==='error'&&!o.body));
  assert.deepEqual(calls.map(([,o])=>Boolean(o.headers.authorization)),[true,true,false,false,false,false,false,true,true]);
  assert.ok(!JSON.stringify(results).includes(config.token));
});
test('network, redirected, oversized and malformed responses fail without exposing details',async()=>{
  for(const request of [async()=>{throw Error(config.token);},
    async()=>({redirected:true,status:200}),
    async()=>new Response('x'.repeat(262145)),
    async()=>new Response('invalid JSON')]){
    const r=await verifyHostedStaging(config,request);
    assert.deepEqual(r,[{name:'Hosted safety preflight',ok:false}]);
  }
});
