import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@clerk/react';
import { authApi } from '../../api';

const CLERK_ENABLED = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

function VerifyAdmin({ children, userId, orgId }) {
  const [role, setRole] = useState(null);
  const [loadingRole, setLoadingRole] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;

    authApi.me()
      .then((response) => {
        if (mounted) {
          const account = response.data;
          setRole(account?.user_id === userId && account?.organization_id === orgId
            ? account.organization_role : null);
        }
      })
      .catch((err) => {
        if (mounted) setError(err.message);
      })
      .finally(() => {
        if (mounted) setLoadingRole(false);
      });

    return () => {
      mounted = false;
    };
  }, [userId, orgId]);

  if (loadingRole) {
    return (
      <main className="page-main">
        <div className="container" style={{ paddingTop: 'var(--space-16)', textAlign: 'center' }}>
          <p>Checking admin permissions…</p>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="page-main">
        <div className="container" style={{ paddingTop: 'var(--space-16)' }}>
          <h1 className="page-title">Unable to verify permissions</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-4)' }}>{error}</p>
        </div>
      </main>
    );
  }

  if (role !== 'org:admin') {
    return (
      <main className="page-main">
        <div className="container" style={{ paddingTop: 'var(--space-16)', textAlign: 'center' }}>
          <h1 className="page-title">Admin access required</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-4)' }}>
            An administrator role in the active VenueDrishti organization is required.
          </p>
        </div>
      </main>
    );
  }

  return children;
}

function AdminRouteContent({ children }) {
  const { isLoaded, isSignedIn, userId, sessionId, orgId, orgRole } = useAuth();
  const location = useLocation();

  if (!isLoaded) return <main className="page-main"><p>Checking admin permissions…</p></main>;
  if (!isSignedIn) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!orgId || orgRole !== 'org:admin') {
    return (
      <main className="page-main">
        <div className="container" style={{ paddingTop: 'var(--space-16)', textAlign: 'center' }}>
          <h1 className="page-title">Admin access required</h1>
          <p>An administrator role in the active VenueDrishti organization is required.</p>
        </div>
      </main>
    );
  }

  // Remount the verified route (including its data) whenever the active identity changes.
  return <VerifyAdmin key={JSON.stringify([sessionId, userId, orgId, orgRole])}
    userId={userId} orgId={orgId}>{children}</VerifyAdmin>;
}

export default function AdminRoute({ children }) {
  if (!CLERK_ENABLED) {
    return (
      <main className="page-main">
        <div className="container" style={{ paddingTop: 'var(--space-16)' }}>
          <h1 className="page-title">Authentication setup required</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-4)' }}>
            Add VITE_CLERK_PUBLISHABLE_KEY to client/.env.local before opening admin pages.
          </p>
        </div>
      </main>
    );
  }

  return <AdminRouteContent>{children}</AdminRouteContent>;
}
