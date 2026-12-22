import { Fragment, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@clerk/react';
import { Link } from 'react-router-dom';
import { createPlatformApi } from '../../api';
import { PlatformAccessContext as Context, usePlatformAccess } from './platformAccessContext';
import { matchesPlatformIdentity, resolvePlatformState } from './platformAccessState';

const CLERK_ENABLED = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

function ClerkPlatformProvider({ children }) {
  const { isLoaded, isSignedIn, userId, sessionId, orgId, getToken } = useAuth();
  const identityKey = isLoaded && isSignedIn && userId && sessionId
    ? JSON.stringify([userId, sessionId, orgId]) : null;
  const api = useMemo(() => createPlatformApi(getToken), [getToken]);
  const [scope, setScope] = useState({ identityKey, generation: 0 });
  if (scope.identityKey !== identityKey) setScope({ identityKey, generation: scope.generation + 1 });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const requestKey = identityKey ? JSON.stringify([identityKey, scope.generation, attempt]) : null;
  const invalidate = () => setResult({ key: requestKey, state: 'denied' });
  const retry = () => setAttempt(n => n + 1);

  useEffect(() => {
    if (!requestKey) return;
    const controller = new AbortController();
    api.me(controller.signal).then(response => {
      if (!controller.signal.aborted) setResult({ key: requestKey,
        state: matchesPlatformIdentity(response.data, userId) ? 'allowed' : 'denied' });
    }).catch(err => {
      if (!controller.signal.aborted) setResult({ key: requestKey,
        state: err.status === 401 || err.status === 403 ? 'denied' : 'error' });
    });
    return () => controller.abort();
  }, [api, userId, requestKey]);

  // Never display a previous identity's access result, even before effects run.
  const state = resolvePlatformState({ isLoaded, identityKey, requestKey,
    result: scope.identityKey === identityKey ? result : null });
  return <Context.Provider value={{ state, api, invalidate, retry, identityKey }}>{children}</Context.Provider>;
}

export function PlatformAccessProvider({ children }) {
  return CLERK_ENABLED ? <ClerkPlatformProvider>{children}</ClerkPlatformProvider> : children;
}

export function PlatformRoute({ children }) {
  const { state, retry, identityKey } = usePlatformAccess();
  // Only the platform page remounts on auth changes; public/tenant routes stay intact.
  if (state === 'allowed') return <Fragment key={identityKey}>{children}</Fragment>;
  const labels = {
    checking: ['Checking platform access…', ''],
    signedOut: ['Sign in required', 'Sign in with an allowlisted platform administrator account.'],
    unconfigured: ['Authentication setup required', 'Configure Clerk before accessing the platform dashboard.'],
    denied: ['Platform access required', 'An organization administrator role alone does not grant platform access.'],
    error: ['Unable to verify platform access', 'Try again before opening administrative data.'],
  };
  const [title, description] = labels[state] || labels.denied;
  return <main className="page-main"><div className="container">
    <h1 className="page-title">{title}</h1><p>{description}</p>
    {state === 'signedOut' && <Link className="btn btn--primary" to="/login" state={{ from: '/platform' }}>Sign in</Link>}
    {(state === 'error' || state === 'denied') && retry && <button className="btn btn--secondary" onClick={retry}>Check again</button>}
  </div></main>;
}
