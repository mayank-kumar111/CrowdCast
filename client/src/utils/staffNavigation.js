export function verifiedStaffRole(account, userId, orgId, orgRole) {
  if (!userId || !orgId || account?.user_id !== userId ||
      account.organization_id !== orgId || account.organization_role !== orgRole ||
      !['org:member', 'org:admin'].includes(orgRole)) return null;
  return orgRole;
}

