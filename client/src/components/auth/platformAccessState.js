export function matchesPlatformIdentity(data, userId) {
  return Boolean(userId && data?.role === 'platform_admin' && data.user_id === userId);
}

export function resolvePlatformState({ isLoaded, identityKey, requestKey, result }) {
  if (!isLoaded) return 'checking';
  if (!identityKey) return 'signedOut';
  return result?.key === requestKey ? result.state : 'checking';
}
