'use strict';
jest.mock('@clerk/express', () => ({ clerkClient: { organizations: { getOrganization: jest.fn() } } }));
const { clerkClient } = require('@clerk/express');
const { verifyOrganization } = require('../src/services/platformOrganizationVerifier');
const getOrganization = clerkClient.organizations.getOrganization;
const original = process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED;
beforeEach(() => { process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED = 'true'; getOrganization.mockReset(); });
afterAll(() => {
  if (original === undefined) delete process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED;
  else process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED = original;
});

test('disabled or invalid configuration never calls the provider', async () => {
  for (const value of ['false', 'invalid']) {
    process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED = value;
    await expect(verifyOrganization('org_fixture')).rejects.toMatchObject({statusCode:503});
  }
  expect(getOrganization).not.toHaveBeenCalled();
});
test('verifies exact returned ID with a read-only Clerk API request', async () => {
  getOrganization.mockResolvedValue({id:'org_fixture', name:'Never returned'});
  await expect(verifyOrganization('org_fixture')).resolves.toBe('org_fixture');
  expect(getOrganization).toHaveBeenCalledWith({organizationId:'org_fixture'});
});
test('mismatch/not found fails closed; provider message never leaks', async () => {
  getOrganization.mockResolvedValueOnce({id:'org_other'}).mockRejectedValueOnce({status:404,message:'private info'})
    .mockRejectedValueOnce({status:429,message:'private info'});
  await expect(verifyOrganization('org_fixture')).rejects.toMatchObject({statusCode:422,message:'Organization could not be verified.'});
  await expect(verifyOrganization('org_fixture')).rejects.toMatchObject({statusCode:422,message:'Organization could not be verified.'});
  await expect(verifyOrganization('org_fixture')).rejects.toMatchObject({statusCode:503,message:'Organization verification is temporarily unavailable.'});
});
test('bounds a stalled provider and clears the timer', async () => {
  jest.useFakeTimers();
  try {
    getOrganization.mockImplementation(() => new Promise(() => {}));
    const pending = verifyOrganization('org_fixture');
    const assertion = expect(pending).rejects.toMatchObject({statusCode:503});
    await jest.advanceTimersByTimeAsync(8000);
    await assertion;
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});
