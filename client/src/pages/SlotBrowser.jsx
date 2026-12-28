import { useVenue, venuePath } from '../utils/venueContext';
import React, { useState, useEffect } from 'react';
import { slotsApi } from '../api';
import SlotCard from '../components/ui/SlotCard';
import { LoadingState, EmptyState, ErrorState } from '../components/ui/States';
import { todayString, formatSlotTime } from '../utils/formatters';
import { Link } from 'react-router-dom';
import { isBookableSlot, summarizeSlots, publishedSlots } from '../utils/venueDiscovery';
import { bookingSuggestions } from '../utils/forecastPlanning';

export default function SlotBrowser() {
  const { slug } = useVenue();
  const [date, setDate] = useState(todayString());
  const [result, setResult] = useState(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const current = result?.date === date && result.slug === slug && result.refresh === refresh ? result : null;
  const loading = !current;
  const slots = current?.slots || [];
  const error = current?.error;
  const summary = summarizeSlots(slots);
  const visible = openOnly ? slots.filter(isBookableSlot) : slots;
  const suggestions = bookingSuggestions(slots, date);
  useEffect(() => {
    const controller = new AbortController();
    slotsApi.list(date, slug, controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        setResult({date, slug, refresh, slots: publishedSlots(res.data)});
      })
      .catch(err => { if (!controller.signal.aborted) setResult({date, slug, refresh, error: err.message}); });
    return () => controller.abort();
  }, [date, slug, refresh]);

  return (
    <main className="page-main">
      <div className="container">
        {/* ── Page header ─── */}
        <div className="page-header-section">
          <h1 className="page-title">Slot Availability</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-2)' }}>
            Select a date to view visit slots and booking capacity. Availability may change when you book.
          </p>
        </div>

        {/* ── Date filter ─── */}
        <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'center', marginBottom: 'var(--space-6)', flexWrap: 'wrap' }}>
          <div className="form-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 'var(--space-3)', margin: 0 }}>
            <label className="form-label" htmlFor="slot-date" style={{ whiteSpace: 'nowrap' }}>
              Select date
            </label>
            <input
              id="slot-date"
              type="date"
              className="form-input"
              style={{ width: '200px' }}
              value={date}
              min={todayString()}
              onChange={(e) => {setDate(e.target.value || todayString());setRefresh(n=>n+1);}}
            />
          </div>

          <Link to={venuePath(slug, "/register")} className="btn btn--primary btn--sm" style={{ marginLeft: 'auto' }}>
            Book a visit
          </Link>
        </div>

        {!loading && !error && slots.length > 0 && (
          <>
            <dl className="availability-summary" aria-label="Booking availability for selected date">
              <div className="dashboard-metric"><dt className="dashboard-metric__label">Listed time slots</dt><dd className="dashboard-metric__value">{summary.total}</dd></div>
              <div className="dashboard-metric"><dt className="dashboard-metric__label">Open for booking</dt><dd className="dashboard-metric__value">{summary.open ?? '—'}</dd></div>
              <div className="dashboard-metric"><dt className="dashboard-metric__label">Remaining seats in open slots</dt><dd className="dashboard-metric__value">{summary.remaining ?? '—'}</dd></div>
            </dl>
            {suggestions.length > 0 && <section className="card planning-panel" aria-labelledby="suggested-slots">
              <h2 className="card__title" id="suggested-slots">More room to book</h2>
              <p className="muted">Upcoming open slots with the most remaining seats. Based on bookings, not actual crowd or AI predictions.</p>
              <ul className="planning-suggestions">
                {suggestions.map(slot => <li key={slot.id}><strong>{formatSlotTime(slot.start_time, slot.end_time)}</strong>
                  <span>{slot.capacity-slot.booked_count} seats remaining</span></li>)}
              </ul>
              <Link className="btn btn--secondary" to={venuePath(slug, '/register')}>Choose a visit slot</Link>
            </section>}
            <div className="slot-filter-bar">
              <label><input type="checkbox" checked={openOnly} onChange={e => setOpenOnly(e.target.checked)} /> Show open slots only</label>
              <span className="muted">Booking capacity, not live crowd or a forecast. Last retrieved for the selected date.</span>
            </div>
          </>
        )}
        {/* ── Slot grid ─── */}
        {loading && <LoadingState text="Loading slots…" />}
        {error && <ErrorState text={error} onRetry={() => setRefresh(n => n + 1)} />}

        {!loading && !error && slots.length === 0 && (
          <EmptyState
            icon="🗓"
            title="No slots available"
            text="There are no open slots for the selected date. Try a different date or check back later."
          />
        )}

        {!loading && !error && slots.length > 0 && visible.length === 0 && (
          <EmptyState title="No open slots match this filter" text="Show all listed slots or choose another date."
            action={<button className="btn btn--secondary" onClick={() => setOpenOnly(false)}>Show all slots</button>} />
        )}
        {!loading && !error && visible.length > 0 && (
          <div className="venue-slot-grid">
            {visible.map((slot) => (
              <SlotCard key={slot.id} slot={slot} readOnly />
            ))}
          </div>
        )}

        {/* ── Legend ─── */}
        {!loading && !error && visible.length > 0 && (
          <div style={{
            marginTop: 'var(--space-8)',
            padding: 'var(--space-4)',
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--text-sm)',
            color: 'var(--color-text-muted)',
          }}>
            <strong style={{ display: 'block', marginBottom: 'var(--space-2)', color: 'var(--color-text)' }}>Status guide</strong>
            <div style={{ display: 'flex', gap: 'var(--space-6)', flexWrap: 'wrap' }}>
              <span><span style={{ color: 'var(--color-available)', fontWeight: 600 }}>Available</span> — seats remaining, open for booking</span>
              <span><span style={{ color: 'var(--color-almost-full)', fontWeight: 600 }}>Almost Full</span> — ≥80% capacity used</span>
              <span><span style={{ color: 'var(--color-full)', fontWeight: 600 }}>Full</span> — no seats remaining</span>
              <span><span style={{ color: 'var(--color-closed)', fontWeight: 600 }}>Closed</span> — not accepting bookings</span>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
