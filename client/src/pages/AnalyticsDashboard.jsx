import { useEffect, useMemo, useState } from 'react';
import { analyticsApi } from '../api';

function getToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
// Hello i am pratik, get date and days
function getDateDaysAgo(days) {
  const now = new Date();
  now.setDate(now.getDate() - days);
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatDate(value) {
  if (!value) return '—';
  return new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatHour(hour) {
  const start = Number(hour);
  const suffix = start >= 12 ? 'PM' : 'AM';
  const display = start % 12 || 12;
  return `${display}:00 ${suffix}`;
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

function percent(value) {
  return `${Number(value || 0).toFixed(2)}%`;
}

function escapeCsv(value) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(filename, columns, rows) {
  const csv = [
    columns.map(escapeCsv).join(','),
    ...rows.map((row) => columns.map((column) => escapeCsv(row[column])).join(',')),
  ].join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function AnalyticsDashboard() {
  const [from, setFrom] = useState(getDateDaysAgo(30));
  const [to, setTo] = useState(getToday);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function loadAnalytics(event) {
    event?.preventDefault();
    setLoading(true);
    setError('');

    try {
      const response = await analyticsApi.getSummary(from, to);
      setAnalytics(response.data);
    } catch (err) {
      setAnalytics(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAnalytics();
  }, []);

  const maxDailyBooked = useMemo(
    () => Math.max(...(analytics?.daily || []).map((day) => day.booked_visitors), 1),
    [analytics]
  );

  const topSlots = useMemo(
    () => [...(analytics?.slots || [])]
      .sort((a, b) => b.actual_visitors - a.actual_visitors || b.booked_visitors - a.booked_visitors)
      .slice(0, 8),
    [analytics]
  );

  return (
    <main className="page-main">
      <div className="container">
        <div className="dashboard-header">
          <div>
            <div className="dashboard-eyebrow">Administration</div>
            <h1 className="page-title">Reports &amp; Analytics</h1>
            <p className="dashboard-subtitle">
              Historical booking, attendance, utilization, and peak-demand analysis.
            </p>
          </div>
        </div>

        <form className="analytics-filter" onSubmit={loadAnalytics}>
          <div>
            <label className="form-label" htmlFor="analytics-from">From</label>
            <input
              id="analytics-from"
              className="form-input"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              required
            />
          </div>
          <div>
            <label className="form-label" htmlFor="analytics-to">To</label>
            <input
              id="analytics-to"
              className="form-input"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              required
            />
          </div>
          <button className="btn btn--primary" type="submit" disabled={loading}>
            {loading ? 'Loading…' : 'Generate Report'}
          </button>
        </form>

        {analytics ? (
          <section className="analytics-export-panel" aria-label="Report exports">
            <div>
              <h2 className="analytics-export-panel__title">Export Reports</h2>
              <p className="analytics-export-panel__subtitle">
                Download the currently displayed report data as CSV files.
              </p>
            </div>
            <div className="analytics-header-actions">
              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => downloadCsv(
                  `venuedrishti-daily-${from}-to-${to}.csv`,
                  ['Date', 'Total Bookings', 'Cancelled Bookings', 'Booked Visitors', 'Actual Visitors', 'Attendance Rate %', 'Booked Utilization %', 'Actual Utilization %'],
                  analytics.daily.map((day) => ({
                    Date: day.date,
                    'Total Bookings': day.total_bookings,
                    'Cancelled Bookings': day.cancelled_bookings,
                    'Booked Visitors': day.booked_visitors,
                    'Actual Visitors': day.actual_visitors,
                    'Attendance Rate %': day.attendance_rate_percent,
                    'Booked Utilization %': day.booked_utilization_percent,
                    'Actual Utilization %': day.actual_utilization_percent,
                  }))
                )}
              >
                Export Daily CSV
              </button>

              <button
                className="btn btn--secondary"
                type="button"
                onClick={() => downloadCsv(
                  `venuedrishti-slots-${from}-to-${to}.csv`,
                  ['Date', 'Start Time', 'End Time', 'Capacity', 'Bookings', 'Booked Visitors', 'Actual Visitors', 'Attendance Rate %', 'Booked Utilization %', 'Actual Utilization %'],
                  analytics.slots.map((slot) => ({
                    Date: slot.date,
                    'Start Time': String(slot.start_time).slice(0, 5),
                    'End Time': String(slot.end_time).slice(0, 5),
                    Capacity: slot.capacity,
                    Bookings: slot.total_bookings,
                    'Booked Visitors': slot.booked_visitors,
                    'Actual Visitors': slot.actual_visitors,
                    'Attendance Rate %': slot.attendance_rate_percent,
                    'Booked Utilization %': slot.booked_utilization_percent,
                    'Actual Utilization %': slot.actual_utilization_percent,
                  }))
                )}
              >
                Export Slots CSV
              </button>
            </div>
          </section>
        ) : null}

        {error ? <div className="alert alert--error">{error}</div> : null}

        {loading && !analytics ? (
          <div className="loading-state">
            <div className="loading-state__spinner" />
            <div className="loading-state__text">Building analytics report…</div>
          </div>
        ) : analytics ? (
          <>
            <section className="analytics-metrics-grid">
              <MetricCard
                label="Booked visitors"
                value={analytics.summary.booked_visitors}
                helper="Non-cancelled bookings"
              />
              <MetricCard
                label="Actual visitors"
                value={analytics.summary.actual_visitors}
                helper="Recorded entries"
              />
              <MetricCard
                label="Attendance rate"
                value={percent(analytics.summary.attendance_rate_percent)}
                helper="Actual vs booked"
              />
              <MetricCard
                label="Booked utilization"
                value={percent(analytics.summary.booked_utilization_percent)}
                helper="Capacity reserved"
              />
              <MetricCard
                label="Actual utilization"
                value={percent(analytics.summary.actual_utilization_percent)}
                helper="Capacity actually used"
              />
              <MetricCard
                label="Cancelled bookings"
                value={analytics.summary.cancelled_bookings}
                helper="Across selected range"
              />
            </section>

            <section className="analytics-insights">
              <article className="analytics-insight-card">
                <div className="analytics-insight-card__label">Peak day</div>
                <div className="analytics-insight-card__value">
                  {analytics.peak_day ? formatDate(analytics.peak_day.date) : 'No data'}
                </div>
                <div className="analytics-insight-card__meta">
                  {analytics.peak_day
                    ? `${analytics.peak_day.actual_visitors} actual visitors · ${analytics.peak_day.booked_visitors} booked`
                    : 'No visitor activity in this range'}
                </div>
              </article>

              <article className="analytics-insight-card">
                <div className="analytics-insight-card__label">Peak hour</div>
                <div className="analytics-insight-card__value">
                  {analytics.peak_hours?.[0] ? formatHour(analytics.peak_hours[0].start_hour) : 'No data'}
                </div>
                <div className="analytics-insight-card__meta">
                  {analytics.peak_hours?.[0]
                    ? `${analytics.peak_hours[0].actual_visitors} actual visitors · ${analytics.peak_hours[0].booked_visitors} booked`
                    : 'No visitor activity in this range'}
                </div>
              </article>

              <article className="analytics-insight-card">
                <div className="analytics-insight-card__label">Average visitors / booking</div>
                <div className="analytics-insight-card__value">
                  {analytics.summary.average_visitors_per_booking}
                </div>
                <div className="analytics-insight-card__meta">
                  Based on {analytics.summary.total_bookings} non-cancelled bookings
                </div>
              </article>
            </section>

            <section className="dashboard-section">
              <div className="dashboard-section__header">
                <div>
                  <h2 className="dashboard-section__title">Daily visitor trend</h2>
                  <p className="dashboard-section__subtitle">
                    Booked versus actual visitors for each active date.
                  </p>
                </div>
              </div>

              {analytics.daily.length ? (
                <div className="analytics-trend-list">
                  {analytics.daily.map((day) => (
                    <div className="analytics-trend-row" key={day.date}>
                      <div className="analytics-trend-row__date">{formatDate(day.date)}</div>
                      <div className="analytics-trend-row__bars">
                        <div className="analytics-bar-group">
                          <span className="analytics-bar__label">Booked</span>
                          <div className="analytics-bar">
                            <span
                              className="analytics-bar__fill analytics-bar__fill--booked"
                              style={{ width: `${Math.min((day.booked_visitors / maxDailyBooked) * 100, 100)}%` }}
                            />
                          </div>
                          <strong>{day.booked_visitors}</strong>
                        </div>
                        <div className="analytics-bar-group">
                          <span className="analytics-bar__label">Actual</span>
                          <div className="analytics-bar">
                            <span
                              className="analytics-bar__fill analytics-bar__fill--actual"
                              style={{ width: `${Math.min((day.actual_visitors / maxDailyBooked) * 100, 100)}%` }}
                            />
                          </div>
                          <strong>{day.actual_visitors}</strong>
                        </div>
                      </div>
                      <div className="analytics-trend-row__rate">
                        {percent(day.attendance_rate_percent)} attendance
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state__text">No daily records for this date range.</div>
                </div>
              )}
            </section>

            <section className="dashboard-section">
              <div className="dashboard-section__header">
                <div>
                  <h2 className="dashboard-section__title">Top slots by actual attendance</h2>
                  <p className="dashboard-section__subtitle">
                    Highest-traffic slots in the selected period.
                  </p>
                </div>
              </div>

              {topSlots.length ? (
                <div className="table-wrapper">
                  <table className="data-table" aria-label="Analytics slot report">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Time</th>
                        <th>Booked</th>
                        <th>Actual</th>
                        <th>Attendance</th>
                        <th>Utilization</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topSlots.map((slot) => (
                        <tr key={slot.slot_id}>
                          <td>{formatDate(slot.date)}</td>
                          <td>{String(slot.start_time).slice(0, 5)}–{String(slot.end_time).slice(0, 5)}</td>
                          <td>{slot.booked_visitors}</td>
                          <td><strong>{slot.actual_visitors}</strong></td>
                          <td>{percent(slot.attendance_rate_percent)}</td>
                          <td>{percent(slot.actual_utilization_percent)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state__text">No slot records for this date range.</div>
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    </main>
  );
}
