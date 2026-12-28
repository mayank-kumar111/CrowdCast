import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { UserButton, useAuth } from '@clerk/react';
import { authApi, dashboardApi, predictionApi } from '../api';
import { verifiedStaffRole } from '../utils/staffNavigation';

function getToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatTime(value) {
  return value ? String(value).slice(0, 5) : '--:--';
}

function levelClass(level) {
  if (level === 'Full') return 'badge badge--full';
  if (level === 'Almost Full') return 'badge badge--almost_full';
  return 'badge badge--available';
}

function MetricCard({ label, value, helper }) {
  return (
    <section className="dashboard-metric">
      <div className="dashboard-metric__label">{label}</div>
      <div className="dashboard-metric__value">{value}</div>
      {helper ? <div className="dashboard-metric__helper">{helper}</div> : null}
    </section>
  );
}

export function StaffShortcuts({ role }) {
  if (!['org:member', 'org:admin'].includes(role)) return null;
  return <nav className="dashboard-quick-actions" aria-label="Staff shortcuts">
    <Link className="btn btn--primary" to="/staff/predictions">Crowd forecasting</Link>
    {role === 'org:admin' && <>
      <Link className="btn btn--secondary" to="/slots/manage">Slot management</Link>
      <Link className="btn btn--secondary" to="/admin/analytics">Reports &amp; Analytics</Link>
      <Link className="btn btn--secondary" to="/admin/notifications">Notification Center</Link>
    </>}
  </nav>;
}

export default function StaffDashboard() {
  const { isLoaded, isSignedIn, sessionId, userId, orgId, orgRole } = useAuth();
  if (!isLoaded || !isSignedIn) return <main className="page-main"><p>Checking staff session…</p></main>;
  return <StaffDashboardContent key={JSON.stringify([sessionId, userId, orgId, orgRole])}
    userId={userId} orgId={orgId} orgRole={orgRole} />;
}

function StaffDashboardContent({ userId, orgId, orgRole }) {
  const [authState, setAuthState] = useState(null);
  const [date, setDate] = useState(getToday);
  const [dashboard, setDashboard] = useState(null);
  const [predictions, setPredictions] = useState({});
  const [authError, setAuthError] = useState('');
  const [dashboardError, setDashboardError] = useState('');
  const [loading, setLoading] = useState(true);
  const [predictionLoading, setPredictionLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    authApi.me()
      .then((response) => {
        if (mounted) setAuthState(response.data);
      })
      .catch((err) => {
        if (mounted) setAuthError(err.message);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    let intervalId;

    const loadDashboard = async () => {
      try {
        if (mounted) {
          setLoading(true);
          setDashboardError('');
        }

        const response = await dashboardApi.getSummary(date);

        if (mounted) {
          setDashboard(response.data);
        }
      } catch (err) {
        if (mounted) setDashboardError(err.message);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    loadDashboard();
    intervalId = window.setInterval(loadDashboard, 10000);

    return () => {
      mounted = false;
      window.clearInterval(intervalId);
    };
  }, [date]);

  useEffect(() => {
    let mounted = true;

    if (!dashboard?.slots?.length) {
      setPredictions({});
      return undefined;
    }

    setPredictionLoading(true);

    Promise.all(
      dashboard.slots.map(async (slot) => {
        try {
          const response = await predictionApi.getSlotPrediction(slot.id);
          return [slot.id, response.data];
        } catch {
          return [slot.id, null];
        }
      })
    )
      .then((entries) => {
        if (!mounted) return;
        setPredictions(Object.fromEntries(entries));
      })
      .finally(() => {
        if (mounted) setPredictionLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [dashboard]);

  const alertCount = dashboard?.alerts?.length ?? 0;

  const upcomingSlots = useMemo(
    () => dashboard?.slots ?? [],
    [dashboard]
  );

  return (
    <main className="page-main">
      <div className="container">
        <div className="dashboard-header">
          <div>
            <div className="dashboard-eyebrow">Operations</div>
            <h1 className="page-title">Staff Dashboard</h1>
            <p className="dashboard-subtitle">
              Live visitor operations, capacity monitoring, and AI demand planning.
            </p>
          </div>
          <UserButton />
        </div>

        <div className="dashboard-toolbar">
          <div>
            <label className="form-label" htmlFor="dashboard-date">Dashboard date</label>
            <input
              id="dashboard-date"
              className="form-input"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className="dashboard-toolbar__account">
            <span>
              {authState?.organization_role || 'Staff'} · {authState?.organization_slug || 'VenueDrishti'}
            </span>

          </div>
        </div>

        <StaffShortcuts role={authError ? null : verifiedStaffRole(authState, userId, orgId, orgRole)} />

        {authError ? <div className="alert alert--error">{authError}</div> : null}
        {dashboardError ? <div className="alert alert--error">{dashboardError}</div> : null}

        {loading && !dashboard ? (
          <div className="loading-state">
            <div className="loading-state__spinner" />
            <div className="loading-state__text">Loading dashboard…</div>
          </div>
        ) : dashboard ? (
          <>
            <section className="dashboard-metrics-grid">
              <MetricCard label="Today's bookings" value={dashboard.metrics.total_bookings} helper="All bookings for the selected date" />
              <MetricCard label="Booked visitors" value={dashboard.metrics.booked_visitors} helper="Non-cancelled visitor count" />
              <MetricCard label="Current crowd" value={dashboard.metrics.current_crowd} helper="Visitors currently checked in" />
              <MetricCard label="Completed visitors" value={dashboard.metrics.completed_visitors} helper="Visitors in completed bookings" />
              <MetricCard label="Active bookings" value={dashboard.metrics.active_bookings} helper="Non-cancelled bookings" />
              <MetricCard label="Cancelled bookings" value={dashboard.metrics.cancelled_bookings} helper="Cancelled on selected date" />
            </section>

            <section className="dashboard-section">
              <div className="dashboard-section__header">
                <div>
                  <h2 className="dashboard-section__title">Crowd alerts</h2>
                  <p className="dashboard-section__subtitle">
                    {alertCount ? `${alertCount} slot(s) need attention` : 'No high-occupancy slots right now'}
                  </p>
                </div>
              </div>

              {dashboard.alerts.length ? (
                <div className="dashboard-alert-list">
                  {dashboard.alerts.map((alert) => (
                    <div
                      key={alert.slot_id}
                      className={`dashboard-alert ${alert.crowd_level === 'Full' ? 'dashboard-alert--full' : 'dashboard-alert--warning'}`}
                    >
                      <div>
                        <strong>{alert.message}</strong>
                        <div className="dashboard-alert__meta">
                          Occupancy: {alert.occupancy_percent}%
                        </div>
                      </div>
                      <span className={levelClass(alert.crowd_level)}>{alert.crowd_level}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state__icon">✓</div>
                  <div className="empty-state__text">All slots are below the 80% crowd threshold.</div>
                </div>
              )}
            </section>

            <section className="dashboard-section">
              <div className="dashboard-section__header">
                <div>
                  <h2 className="dashboard-section__title">Today's slots</h2>
                  <p className="dashboard-section__subtitle">
                    Booked occupancy, live crowd, and AI visitor-flow prediction.
                  </p>
                </div>
              </div>

              {upcomingSlots.length ? (
                <div className="dashboard-slot-grid">
                  {upcomingSlots.map((slot) => {
                    const prediction = predictions[slot.id];
                    return (
                      <article className="dashboard-slot-card" key={slot.id}>
                        <div className="dashboard-slot-card__header">
                          <div>
                            <div className="dashboard-slot-card__time">
                              {formatTime(slot.start_time)} – {formatTime(slot.end_time)}
                            </div>
                            <div className="dashboard-slot-card__capacity">
                              Capacity {slot.capacity}
                            </div>
                          </div>
                          <span className={levelClass(slot.crowd_level)}>{slot.crowd_level}</span>
                        </div>

                        <div className="dashboard-slot-stats">
                          <div>
                            <span>Booked</span>
                            <strong>{slot.booked_visitors}</strong>
                            <small>{slot.booked_occupancy_percent}%</small>
                          </div>
                          <div>
                            <span>Live</span>
                            <strong>{slot.live_visitors}</strong>
                            <small>{slot.live_occupancy_percent}%</small>
                          </div>
                          <div className="dashboard-slot-stats__prediction">
                            <span>AI prediction</span>
                            <strong>{prediction ? prediction.predicted_visitors : '—'}</strong>
                            <small>
                              {prediction ? 'Predicted visitors' : predictionLoading ? 'Loading' : 'Unavailable'}
                            </small>
                            <em>
                              {prediction
                                ? `${prediction.predicted_occupancy_percent}% predicted occupancy`
                                : 'AI forecast'}
                            </em>
                          </div>
                        </div>

                        <div className="dashboard-slot-bar">
                          <span style={{ width: `${Math.min(slot.live_occupancy_percent, 100)}%` }} />
                        </div>

                        <div className="dashboard-slot-footer">
                          <span>Status: {slot.status.replace('_', ' ')}</span>
                          <span>{slot.booked_occupancy_percent >= 80 ? 'Booking pressure high' : 'Capacity available'}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state__text">No slots exist for {date}.</div>
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    </main>
  );
}
