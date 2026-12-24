import '../styles/notifications.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { notificationsApi } from '../api';

const STATUS_OPTIONS = [
  { value: '', label: 'All notifications' },
  { value: 'queued', label: 'Queued' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
];

const PAGE_SIZE = 25;

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });
}

function eventLabel(value) {
  return {
    booking_confirmed: 'Booking confirmed',
    booking_cancelled: 'Booking cancelled',
    booking_rescheduled: 'Booking rescheduled',
    booking_management_link: 'Booking management link',
  }[value] || value || '—';
}

function statusClass(status) {
  return {
    queued: 'notification-status notification-status--queued',
    sent: 'notification-status notification-status--sent',
    failed: 'notification-status notification-status--failed',
  }[status] || 'notification-status';
}

function MetricCard({ label, value, helper }) {
  return (
    <section className="analytics-metric">
      <div className="analytics-metric__label">{label}</div>
      <div className="analytics-metric__value">{value}</div>
      <div className="analytics-metric__helper">{helper}</div>
    </section>
  );
}

export default function NotificationDashboard() {
  const [status, setStatus] = useState('');
  const [providerInput, setProviderInput] = useState('');
  const [providerMessageId, setProviderMessageId] = useState('');
  const [page, setPage] = useState(1);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [stats, setStats] = useState(null);
  const [reconciliation, setReconciliation] = useState(null);
  const [reviewPage, setReviewPage] = useState(1);
  const [reviewResult, setReviewResult] = useState(null);
  const [result, setResult] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [requeueingId, setRequeueingId] = useState(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const mounted = useRef(false);
  const requeueLock = useRef(false);
  const viewKey = JSON.stringify([status, providerMessageId, page]);
  const currentResult = result?.key === viewKey ? result : null;
  const notifications = useMemo(() => currentResult?.rows || [], [currentResult]);
  const loading = !currentResult && !error;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (requeueingId !== null) return undefined;
    const controller = new AbortController();
    let timer;
    const { signal } = controller;

    async function load() {
      setRefreshing(true);
      setError('');
      try {
        const [statsResponse, listResponse, reconciliationResponse, reviewResponse] = await Promise.all([
          notificationsApi.getStats(signal),
          notificationsApi.list({
            status: status || undefined, limit: PAGE_SIZE, page,
            providerMessageId: providerMessageId || undefined, signal,
          }),
          notificationsApi.getReconciliation(signal),
          notificationsApi.listReconciliationItems(reviewPage, signal),
        ]);
        if (signal.aborted) return;
        const rows = listResponse.data || [];
        setStats(statsResponse.data);
        setReconciliation(reconciliationResponse.data);
        setReviewResult({page:reviewPage, rows:reviewResponse.data || [],hasNext:reviewResponse.pagination?.hasNext === true});
        if (!rows.length && page > 1) {
          setPage(page - 1);
          return;
        }
        setResult({ key: viewKey, rows, hasNext: listResponse.pagination?.hasNext ?? false });
      } catch (err) {
        if (!signal.aborted) {
          setError(err.message);
          if (err.status === 401 || err.status === 403) {
            setResult(null);
            setStats(null);
            setReconciliation(null);
            setReviewResult(null);
          }
        }
      } finally {
        if (!signal.aborted) {
          setRefreshing(false);
          timer = window.setTimeout(load, 15000);
        }
      }
    }
    load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [status, providerMessageId, page, viewKey, refreshVersion, requeueingId, reviewPage]);

  async function handleRequeue(notificationId) {
    if (requeueLock.current) return;
    requeueLock.current = true;
    setRequeueingId(notificationId);
    setActionError('');
    try {
      await notificationsApi.requeue(notificationId);
    } catch (err) {
      if (mounted.current) setActionError(err.message);
    } finally {
      requeueLock.current = false;
      if (mounted.current) setRequeueingId(null);
      // Resuming the refresh effect reloads both the log and metrics.
    }
  }

  function changeStatus(value) {
    setStatus(value);
    setPage(1);
    setError('');
    setActionError('');
  }

  function searchProvider(event) {
    event.preventDefault();
    setProviderMessageId(providerInput.trim());
    setPage(1);
    setError('');
    setActionError('');
    setRefreshVersion((value) => value + 1);
  }

  const failedNotifications = useMemo(
    () => notifications.filter((item) => item.status === 'failed'),
    [notifications]
  );

  return (
    <main className="page-main">
      <div className="container">
        <div className="dashboard-header">
          <div>
            <div className="dashboard-eyebrow">Administration</div>
            <h1 className="page-title">Notification Center</h1>
            <p className="dashboard-subtitle">
              Monitor booking communication delivery, retries, provider responses, and operator requeues.
            </p>
          </div>

          <button
            className="btn btn--secondary"
            type="button"
            onClick={() => setRefreshVersion((value) => value + 1)}
            disabled={refreshing || requeueingId !== null}
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        <section className="notification-filter">
          <div>
            <label className="form-label" htmlFor="notification-status">Delivery status</label>
            <select
              id="notification-status"
              className="form-input"
              value={status}
              onChange={(event) => changeStatus(event.target.value)}
              disabled={requeueingId !== null}
            >
              {STATUS_OPTIONS.map((option) => (
                <option value={option.value} key={option.value || 'all'}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <form onSubmit={searchProvider} className="notification-filter__provider">
            <label className="form-label" htmlFor="notification-provider">Provider message ID</label>
            <div className="notification-filter__controls">
              <input id="notification-provider" className="form-input" value={providerInput}
                maxLength={255} placeholder="Exact Resend message ID"
                onChange={(event) => setProviderInput(event.target.value)}
                disabled={requeueingId !== null} />
              <button className="btn btn--secondary" type="submit" disabled={requeueingId !== null}>Search</button>
              {providerMessageId && (
                <button className="btn btn--secondary" type="button" disabled={requeueingId !== null}
                  onClick={() => { setProviderInput(''); setProviderMessageId(''); setPage(1); setError(''); }}>
                  Clear
                </button>
              )}
            </div>
          </form>
          <div className="notification-filter__summary">
            Auto-refreshes every 15 seconds.
          </div>
        </section>

        {error ? <div role="alert" className="alert alert--error">{error}</div> : null}
        {actionError ? <div role="alert" className="alert alert--error">{actionError}</div> : null}

        {loading && !stats ? (
          <div className="loading-state">
            <div className="loading-state__spinner" />
            <div className="loading-state__text">Loading notification status…</div>
          </div>
        ) : (
          <>
            <section className="analytics-metrics-grid">
              <MetricCard label="Total" value={stats?.total ?? '—'} helper="All notification records" />
              <MetricCard label="Queued" value={stats?.queued ?? '—'} helper="Waiting for delivery" />
              <MetricCard label="Sent" value={stats?.sent ?? '—'} helper="Provider accepted" />
              <MetricCard label="Failed" value={stats?.failed ?? '—'} helper="Retry limit or delivery review" />
            </section>

            {reconciliation && <section className="notification-warning">
              <strong>Delivery cutover review: {reconciliation.needs_cutover_review} records</strong>
              <span>{reconciliation.review_required} quarantined · {reconciliation.in_flight} in flight
                · {reconciliation.expired_in_flight} expired in flight · {reconciliation.attempted_unclaimed} attempted but unclaimed.</span>
              <span>Read-only inventory. Confirm provider outcomes before cutover; zero records is not release approval.</span>
            </section>}

            {reconciliation && <section className="dashboard-section">
              <div className="dashboard-section__header"><h2>Delivery review records</h2></div>
              {reviewResult?.page !== reviewPage ? <p>Loading review records…</p> :
                reviewResult.rows.length === 0 ? <p>No records on this page.</p> :
                <div className="table-wrapper"><table className="data-table notification-table" aria-label="Delivery review records">
                  <thead><tr><th>ID</th><th>Status</th><th>Attempts</th><th>Provider ID</th><th>Review</th></tr></thead>
                  <tbody>{reviewResult.rows.map(item => <tr key={item.id}>
                    <td>{item.id}</td><td>{item.status}</td><td>{item.attempts}</td>
                    <td className="notification-table__provider">{item.provider_message_id || 'Unconfirmed'}</td>
                    <td>{item.delivery_review_required ? 'Quarantined' : item.has_claim ? 'Claimed' : 'Attempted'}</td>
                  </tr>)}</tbody>
                </table></div>}
              <div className="notification-filter__summary">
                <button className="btn btn--secondary" disabled={reviewPage === 1 || refreshing} onClick={() => setReviewPage(p => p - 1)}>Previous</button>
                <span> Page {reviewPage} </span>
                <button className="btn btn--secondary" disabled={refreshing || reviewResult?.page !== reviewPage || !reviewResult.hasNext} onClick={() => setReviewPage(p => p + 1)}>Next</button>
              </div>
            </section>}

            {failedNotifications.length ? (
              <section className="notification-warning">
                <strong>{failedNotifications.length} failed notification(s) in the current view.</strong>
                <span>Requeue is available only when delivery is known to have failed.</span>
              </section>
            ) : null}

            <section className="dashboard-section">
              <div className="dashboard-section__header">
                <div>
                  <h2 className="dashboard-section__title">Delivery log</h2>
                  <p className="dashboard-section__subtitle">
                    Page {page} · Up to {PAGE_SIZE} notifications, newest first.
                  </p>
                </div>
              </div>

              {loading ? (
                <div className="loading-state" role="status">Loading delivery log…</div>
              ) : notifications.length ? (
                <div className="table-wrapper">
                  <table className="data-table notification-table" aria-label="Notification delivery log">
                    <thead>
                      <tr>
                        <th>Created</th>
                        <th>Updated</th>
                        <th>Sent</th>
                        <th>Booking</th>
                        <th>Event</th>
                        <th>Recipient</th>
                        <th>Status</th>
                        <th>Attempts</th>
                        <th>Provider ID</th>
                        <th>Last error</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {notifications.map((notification) => (
                        <tr key={notification.id}>
                          <td>{formatDateTime(notification.created_at)}</td>
                          <td>{formatDateTime(notification.updated_at)}</td>
                          <td>{formatDateTime(notification.sent_at)}</td>
                          <td className="notification-table__booking">
                            {notification.booking_ref || `#${notification.booking_id || '—'}`}
                          </td>
                          <td>{eventLabel(notification.event_type)}</td>
                          <td className="notification-table__email">{notification.recipient_email || '—'}</td>
                          <td><span className={statusClass(notification.status)}>{notification.status}</span></td>
                          <td>{notification.attempts}</td>
                          <td className="notification-table__provider">{notification.provider_message_id || '—'}</td>
                          <td className="notification-table__error">{notification.last_error || '—'}</td>
                          <td className="notification-table__action">
                            {notification.delivery_review_required ? <span>Review required</span> : notification.status === 'failed' ? (
                              <button
                                className="btn btn--secondary"
                                type="button"
                                onClick={() => handleRequeue(notification.id)}
                                disabled={requeueingId !== null}
                              >
                                {requeueingId === notification.id ? 'Requeueing…' : 'Requeue'}
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state__text">{error ? 'Delivery log unavailable. Refresh to try again.' : 'No notifications match the selected filters.'}</div>
                </div>
              )}
              <nav className="notification-pagination" aria-label="Notification pages">
                <button className="btn btn--secondary" type="button"
                  disabled={page === 1 || requeueingId !== null}
                  onClick={() => { setPage(page - 1); setError(''); }}>Previous</button>
                <span aria-live="polite">Page {page}</span>
                <button className="btn btn--secondary" type="button"
                  disabled={!currentResult?.hasNext || requeueingId !== null}
                  onClick={() => { setPage(page + 1); setError(''); }}>Next</button>
              </nav>
            </section>
          </>
        )}
      </div>
    </main>
  );
}