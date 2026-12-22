'use strict';
const provider=require('../src/services/platformProviderClient');
const {randomUUID}=require('node:crypto');
const names=['PLATFORM_PROVIDER_WRITES_ENABLED','PLATFORM_PROVIDER_ENVIRONMENT','TENANT_CONTEXT_ENFORCED','CLERK_SECRET_KEY','PLATFORM_INVITATION_DEDUP_KEY'];
const original=Object.fromEntries(names.map(k=>[k,process.env[k]]));
const originalFetch=global.fetch;
const op={id:randomUUID(),location_id:'9007199254740993',kind:'organization'};
const metadata=o=>({crowdcast_operation_id:o.id,crowdcast_location_id:o.location_id});
const org={id:'org_fixture',slug:'crowdcast-'+op.id,private_metadata:metadata(op)};
beforeEach(()=>{
  Object.assign(process.env,{PLATFORM_PROVIDER_WRITES_ENABLED:'true',PLATFORM_PROVIDER_ENVIRONMENT:'staging',TENANT_CONTEXT_ENFORCED:'true',
    CLERK_SECRET_KEY:'sk_test_fixture',PLATFORM_INVITATION_DEDUP_KEY:'fixture-only-'.repeat(4)});
  global.fetch=jest.fn();
});
afterAll(()=>{
  global.fetch=originalFetch;
  for(const [key,value] of Object.entries(original)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
});
const response=value=>({ok:true,json:async()=>value});
test.each([['PLATFORM_PROVIDER_WRITES_ENABLED','false'],['PLATFORM_PROVIDER_ENVIRONMENT','production'],
  ['TENANT_CONTEXT_ENFORCED','false'],['CLERK_SECRET_KEY','sk_live_fixture'],['PLATFORM_INVITATION_DEDUP_KEY','short']])('blocked gate %s never calls provider',async(key,value)=>{
  process.env[key]=value;
  await expect(provider.createOrganization(op,'Fixture')).rejects.toMatchObject({statusCode:503});
  expect(fetch).not.toHaveBeenCalled();
});
test('single POST uses deterministic slug, private operation marker and no implicit creator membership',async()=>{
  fetch.mockResolvedValue(response(org));
  await expect(provider.createOrganization(op,'Fixture')).resolves.toEqual({id:'org_fixture',state:null});
  const [url,options]=fetch.mock.calls[0];
  expect(url).toBe('https://api.clerk.com/v1/organizations');
  expect(options.method).toBe('POST');
  expect(options.redirect).toBe('error');
  const body=JSON.parse(options.body);
  expect(body).toEqual({name:'Fixture',slug:'crowdcast-'+op.id,private_metadata:metadata(op)});
  expect(fetch).toHaveBeenCalledTimes(1);
});
test('provider failure sanitized; no automatic retry or foreign organization adoption',async()=>{
  fetch.mockRejectedValueOnce(new Error('private provider response')).mockResolvedValueOnce(response({...org,private_metadata:{}}));
  await expect(provider.createOrganization(op,'Fixture')).rejects.toMatchObject({statusCode:503,message:'Provider verification or operation could not be confirmed.'});
  await expect(provider.lookupOrganization(op)).rejects.toMatchObject({statusCode:409});
  expect(fetch.mock.calls.map(c=>c[1].method)).toEqual(['POST','GET']);
});
test('invitation binds fixed role, verified ownership and digest; revocation reads before one POST',async()=>{
  const invite={id:randomUUID(),location_id:op.location_id,kind:'admin_invitation',organization_id:'org_fixture',dedup_key_tag:provider.keyTag(),recipient_digest:provider.recipientDigest(op.location_id,'test@example.invalid')};
  const record={id:'orginv_fixture',organization_id:'org_fixture',email_address:'test@example.invalid',role:'org:admin',status:'pending',private_metadata:metadata(invite)};
  fetch.mockResolvedValueOnce(response(org)).mockResolvedValueOnce(response(record));
  await expect(provider.createInvitation(invite,{...op,provider_id:'org_fixture'},'test@example.invalid')).resolves.toEqual({id:record.id,state:'pending'});
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({email_address:'test@example.invalid',role:'org:admin',expires_in_days:7});
  fetch.mockResolvedValueOnce(response(record)).mockResolvedValueOnce(response({...record,status:'revoked'}));
  await expect(provider.revokeInvitation({...invite,provider_id:record.id})).resolves.toEqual({id:record.id,state:'revoked'});
  expect(fetch.mock.calls.map(c=>c[1].method)).toEqual(['GET','POST','GET','POST']);
  fetch.mockResolvedValueOnce(response({...record,role:'org:member'}));
  await expect(provider.lookupInvitation(invite,record.id)).rejects.toMatchObject({statusCode:409});
});
