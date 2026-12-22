import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesPlatformIdentity, resolvePlatformState } from '../../client/src/components/auth/platformAccessState.js';

test('platform verification is bound to the exact verified user, not an organization role', () => {
  assert.equal(matchesPlatformIdentity({role:'platform_admin',user_id:'user_a'},'user_a'),true);
  assert.equal(matchesPlatformIdentity({role:'platform_admin',user_id:'user_a'},'user_b'),false);
  assert.equal(matchesPlatformIdentity({role:'org:admin',user_id:'user_a'},'user_a'),false);
  assert.equal(matchesPlatformIdentity(null,'user_a'),false);
});
test('signed out, stale session and unverified request cannot display platform data', () => {
  const result={key:'old',state:'allowed'};
  assert.equal(resolvePlatformState({isLoaded:false,identityKey:'a',requestKey:'old',result}),'checking');
  assert.equal(resolvePlatformState({isLoaded:true,identityKey:null,requestKey:null,result}),'signedOut');
  assert.equal(resolvePlatformState({isLoaded:true,identityKey:'b',requestKey:'new',result}),'checking');
  assert.equal(resolvePlatformState({isLoaded:true,identityKey:'a',requestKey:'old',result}),'allowed');
  assert.equal(resolvePlatformState({isLoaded:true,identityKey:'a',requestKey:'old',result:{key:'old',state:'denied'}}),'denied');
});
