'use strict';
jest.mock('../src/db/pool',()=>({query:jest.fn(),getClient:jest.fn()}));
jest.mock('../src/db/platformPool',()=>({db:{query:jest.fn(),getClient:jest.fn()}}));
const api = require('../src/db/pool');
const {db:platform}=require('../src/db/platformPool');
const {createDraftLocation}=require('../src/services/platformLocationService');
const provider=require('../src/services/platformProviderService');
beforeEach(()=> jest.clearAllMocks());

test('platform draft write and audit use the platform transaction, not API credentials',async()=>{
  const client={
    query:jest.fn(async sql => {
      if(sql.includes('FOR KEY SHARE'))return {rows:[{ok:1}]};
      if(sql.includes('INSERT INTO locations'))return {rows:[{id:'2',status:'draft'}]};
      return {rows:[]};
    }),
    release:jest.fn(),
  };
  platform.getClient.mockResolvedValue(client);
  await expect(createDraftLocation(platform,{slug:'fixture',name:'Fixture',city:'Test',countryCode:'IN'},'user_fixture'))
    .resolves.toEqual({id:'2',status:'draft'});
  expect(platform.getClient).toHaveBeenCalledTimes(1);
  expect(client.query.mock.calls.map(c=>c[0]).join(' ')).toContain('INSERT INTO platform_audit_events');
  expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  expect(api.getClient).not.toHaveBeenCalled();
  expect(api.query).not.toHaveBeenCalled();
});
test('platform provider listing uses the platform connection',async()=>{
  platform.query.mockResolvedValueOnce({rows:[{id:'2'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{}]});
  await provider.listOperations('2',{page:1,limit:10});
  expect(platform.query).toHaveBeenCalledTimes(3);
  expect(api.query).not.toHaveBeenCalled();
});
