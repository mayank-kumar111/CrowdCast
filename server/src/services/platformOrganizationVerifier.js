'use strict';

const { clerkClient } = require('@clerk/express');

function verificationEnabled() {
  return process.env.PLATFORM_ORGANIZATION_VERIFICATION_ENABLED === 'true';
}

function failure(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

// Read-only Clerk API. No organizations/members/invitations are created,
// modified or sent. Fail closed on missing configuration or provider errors.
async function verifyOrganization(organizationId) {
  if (!verificationEnabled()) throw failure(503, 'Organization verification is disabled.');
  let timeout;
  try {
    const organization = await Promise.race([
      clerkClient.organizations.getOrganization({ organizationId }),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(failure(503, 'Organization verification timed out.')), 8000);
      }),
    ]);
    if (organization?.id !== organizationId) throw failure(422, 'Organization could not be verified.');
    return organizationId;
  } catch (err) {
    // Never log/return provider payloads (which may contain private data).
    if (err.statusCode === 422 || err.statusCode === 404 || err.status === 404) throw failure(422, 'Organization could not be verified.');
    throw failure(503, 'Organization verification is temporarily unavailable.');
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { verificationEnabled, verifyOrganization };
