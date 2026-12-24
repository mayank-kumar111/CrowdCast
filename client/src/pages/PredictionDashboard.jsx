import React, { useCallback, useEffect, useState } from 'react';
import { predictionApi, slotsApi } from '../api';
import Alert from '../components/ui/Alert';
import Badge from '../components/ui/Badge';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { formatDate, formatSlotTime, todayString } from '../utils/formatters';

function crowdStatus(level) {
  if (level === 'Full') return 'full';
  if (level === 'Almost Full') return 'almost_full';
  return 'available';
}

function percent(value) {
  return `${Number(value ?? 0).toFixed(1)}%`;
}

export default function PredictionDashboard() {
  const [date, setDate] = useState(todayString());
  const [slots, setSlots] = useState([]);
  const [predictions, setPredictions] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [predictionError, setPredictionError] = useState(null);
  const [peakPeriods, setPeakPeriods] = useState(null);
  const [peakPeriodLoading, setPeakPeriodLoading] = useState(false);
  const [peakPeriodError, setPeakPeriodError] = useState(null);
  const [snapshotStatus, setSnapshotStatus] = useState({});
  const [accuracy, setAccuracy] = useState(null);
  const [accuracyError, setAccuracyError] = useState(null);

  const capture = async (slotId) => {
    setSnapshotStatus(old => ({ ...old, [slotId]: { busy: true } }));
    try {
      const response = await predictionApi.captureSnapshot(slotId);
      setSnapshotStatus(old => ({ ...old, [slotId]: { text: `Saved first forecast: ${response.data.predicted_visitors} visitors` } }));
    } catch (err) {
      setSnapshotStatus(old => ({ ...old, [slotId]: { text: err.message } }));
    }
  };

  const loadAccuracy = async () => {
    setAccuracy(null);
    setAccuracyError(null);
    try {
      const response = await predictionApi.getAccuracy(date, date);
      setAccuracy({ ...response.data, date });
    } catch (err) {
      setAccuracyError(err.message);
    }
  };

  const loadPredictions = useCallback(async (slotList) => {
    setPredictionError(null);
    if (!slotList.length) {
      setPredictions({});
      return;
    }

    const results = await Promise.all(
      slotList.map(async (slot) => {
        try {
          const response = await predictionApi.getSlotPrediction(slot.id);
          return [slot.id, { data: response.data, error: null }];
        } catch (err) {
          return [slot.id, { data: null, error: err.message }];
        }
      }),
    );

    const nextPredictions = Object.fromEntries(results);
    setPredictions(nextPredictions);

    const failed = results.filter(([, value]) => value.error);
    if (failed.length) {
      const firstError = failed[0][1].error;
      setPredictionError(
        failed.length === 1
          ? firstError
          : `Predictions could not be loaded for ${failed.length} slot(s). ${firstError}`,
      );
    }
  }, []);

  const loadPeakPeriods = useCallback(async (targetDate) => {
    setPeakPeriodLoading(true);
    setPeakPeriodError(null);
    try {
      const response = await predictionApi.getPeakPeriods(targetDate, 5);
      setPeakPeriods(response.data);
    } catch (err) {
      setPeakPeriods(null);
      setPeakPeriodError(err.message);
    } finally {
      setPeakPeriodLoading(false);
    }
  }, []);

  const fetchSlots = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPredictionError(null);
    setPeakPeriods(null);
    setPeakPeriodError(null);
    try {
      const response = await slotsApi.list(date);
      const slotList = response.data || [];
      setSlots(slotList);
      await Promise.all([loadPredictions(slotList), loadPeakPeriods(date)]);
    } catch (err) {
      setSlots([]);
      setPredictions({});
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [date, loadPredictions, loadPeakPeriods]);

  useEffect(() => {
    fetchSlots();
  }, [fetchSlots]);

  return (
    <main className="page-main">
      <div className="container">
        <div className="staff-notice" role="note">
          ⚠ Staff access only — AI Visitor Flow Prediction
          (Authentication will be added in Module 4)
        </div>

        <div className="page-header-section">
          <h1 className="page-title">AI Visitor Flow Prediction</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-2)' }}>
            Compare current bookings with the machine-learning estimate for each visit slot.
          </p>
        </div>

        <section className="card" style={{ marginBottom: 'var(--space-6)' }}>
          <h2 className="card__title">Observed forecast accuracy</h2>
          <p className="muted">Compare saved pre-visit forecasts against recorded entries for the selected date. Missing scans are not zero attendance.</p>
          <button type="button" className="btn btn--secondary" onClick={loadAccuracy}>Evaluate selected date</button>
          {accuracyError && <ErrorState text={accuracyError} />}
          {accuracy && accuracy.date === date && <div>
            <p>{accuracy.observed_slots} observed / {accuracy.completed_snapshots} completed snapshots</p>
            {accuracy.observed_slots > 0
              ? <p>Model MAE: {accuracy.model_mae.toFixed(2)} · Booking baseline MAE: {accuracy.baseline_mae.toFixed(2)} · RMSE: {accuracy.model_rmse.toFixed(2)}</p>
              : <p>No observed attendance to evaluate.</p>}
          </div>}
        </section>
        <section className="card" style={{ marginBottom: 'var(--space-6)' }}>
          <div className="card__header">
            <h2 className="card__title">Prediction date</h2>
            <p className="muted">Predictions use the current booking count, visitor count, weekday and slot time.</p>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-4)', alignItems: 'end', flexWrap: 'wrap' }}>
            <div className="form-field">
              <label className="form-label" htmlFor="prediction-date">Select date</label>
              <input
                id="prediction-date"
                type="date"
                className="form-input"
                value={date}
                min={todayString()}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <button type="button" className="btn btn--secondary" onClick={fetchSlots} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh predictions'}
            </button>
          </div>
        </section>

        <section className="card" aria-labelledby="peak-periods-heading" style={{ marginBottom: 'var(--space-6)' }}>
          <div className="card__header">
            <h2 className="card__title" id="peak-periods-heading">Potential peak periods</h2>
            <p className="muted">
              Ranked for the selected date only after the model has enough real attendance history
              and beats the booked-visitors baseline on a chronological holdout.
            </p>
          </div>

          {peakPeriodLoading && <LoadingState text="Checking whether peak forecasts are ready…" />}
          {peakPeriodError && <Alert type="warning" title="Peak forecasts unavailable">{peakPeriodError}</Alert>}
          {peakPeriods && !peakPeriods.available && (
            <Alert type="info" title="Peak forecasts not ready">
              {peakPeriods.reason === 'insufficient_observed_rows'
                ? `Only ${peakPeriods.training_rows} observed attendance slot rows are available. At least ${peakPeriods.minimum_observed_rows} are required before peak forecasts can be shown.`
                : peakPeriods.reason === 'random_forest_did_not_beat_baseline'
                  ? 'The Random Forest has not beaten the simple booked-visitors baseline on the latest chronological holdout. Peak forecasts are hidden until it does.'
                  : 'Peak-period forecasts are not currently available. The service will explain readiness once a usable evaluation is available.'}
            </Alert>
          )}
          {peakPeriods?.available && peakPeriods.peak_periods.length === 0 && (
            <p className="muted">No upcoming slots are available for this date.</p>
          )}
          {peakPeriods?.available && peakPeriods.peak_periods.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 'var(--space-4)' }}>
              {peakPeriods.peak_periods.map((peak) => (
                <article key={peak.slot_id} style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 'var(--space-4)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 'var(--space-3)' }}>
                    <div>
                      <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600 }}>{String(peak.start_time).slice(0, 5)}</h3>
                      <p className="muted">{formatDate(peak.date)} · Slot #{peak.slot_id}</p>
                    </div>
                    <Badge status={crowdStatus(peak.crowd_level)} label={peak.crowd_level} />
                  </div>
                  <p style={{ fontSize: 'var(--text-2xl)', fontWeight: 700, color: 'var(--color-primary)', marginTop: 'var(--space-3)' }}>
                    {Number(peak.predicted_visitors).toFixed(1)} visitors
                  </p>
                  <p className="muted">{percent(peak.predicted_occupancy_percent)} predicted occupancy</p>
                  <p className="muted" style={{ marginTop: 'var(--space-2)' }}>
                    {peak.booked_visitors} currently booked · capacity {peak.capacity}
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>

        {loading && <LoadingState text="Loading slots and predictions…" />}
        {error && <ErrorState text={error} onRetry={fetchSlots} />}
        {!loading && !error && predictionError && (
          <div style={{ marginBottom: 'var(--space-6)' }}>
            <Alert type="warning" title="Prediction service message">{predictionError}</Alert>
          </div>
        )}

        {!loading && !error && slots.length === 0 && (
          <EmptyState
            icon="📊"
            title="No slots found"
            text="There are no visit slots for the selected date. Create or choose another date."
          />
        )}

        {!loading && !error && slots.length > 0 && (
          <section aria-labelledby="prediction-slots-heading">
            <div style={{ marginBottom: 'var(--space-5)' }}>
              <h2 id="prediction-slots-heading" className="section-title">Slot predictions</h2>
              <p className="muted" style={{ marginTop: 'var(--space-1)' }}>{formatDate(date)}</p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 'var(--space-5)' }}>
              {slots.map((slot) => {
                const prediction = predictions[slot.id];

                return (
                  <article key={slot.id} className="card">
                    <div className="card__header" style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-4)', alignItems: 'flex-start' }}>
                      <div>
                        <h3 className="card__title">{formatSlotTime(slot.start_time, slot.end_time)}</h3>
                        <p className="muted">Slot #{slot.id}</p>
                      </div>
                      {prediction?.data && (
                        <Badge status={crowdStatus(prediction.data.crowd_level)} label={prediction.data.crowd_level} />
                      )}
                    </div>

                    {!prediction || (!prediction.data && !prediction.error) ? (
                      <LoadingState text="Calculating…" />
                    ) : prediction.error ? (
                      <Alert type="warning" title="Prediction unavailable">{prediction.error}</Alert>
                    ) : (
                      <div style={{ display: 'grid', gap: 'var(--space-5)' }}>
                        <div style={{ padding: 'var(--space-5)', background: 'var(--color-primary-faint)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-lg)' }}>
                          <div className="muted">Predicted visitors</div>
                          <div style={{ fontSize: '2.25rem', fontWeight: 700, lineHeight: 1.1, marginTop: 'var(--space-1)', color: 'var(--color-primary)' }}>
                            {Number(prediction.data.predicted_visitors).toFixed(1)}
                          </div>
                          <div className="muted" style={{ marginTop: 'var(--space-1)' }}>
                            {percent(prediction.data.predicted_occupancy_percent)} predicted occupancy
                          </div>
                          <button type="button" className="btn btn--secondary" disabled={snapshotStatus[slot.id]?.busy}
                            onClick={() => capture(slot.id)}>Save pre-visit forecast</button>
                          {snapshotStatus[slot.id]?.text && <p className="muted" role="status">{snapshotStatus[slot.id].text}</p>}

                          {prediction.data.evaluation_status && (
                            <p className="muted">
                              {prediction.data.evaluation_status === 'random_forest_beats_baseline'
                                ? 'Venue model evaluated against booking baseline'
                                : 'Unvalidated estimate — do not rely on it for operational decisions'}
                              {Number.isInteger(prediction.data.training_rows) && ` · ${prediction.data.training_rows} observed slots`}
                            </p>
                          )}
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 'var(--space-3)' }}>
                          <div style={{ padding: 'var(--space-4)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
                            <div className="muted">Capacity</div>
                            <strong style={{ fontSize: 'var(--text-xl)' }}>{prediction.data.capacity}</strong>
                          </div>
                          <div style={{ padding: 'var(--space-4)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
                            <div className="muted">Booked visitors</div>
                            <strong style={{ fontSize: 'var(--text-xl)' }}>{prediction.data.booked_visitors}</strong>
                          </div>
                          <div style={{ padding: 'var(--space-4)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
                            <div className="muted">Booked occupancy</div>
                            <strong style={{ fontSize: 'var(--text-xl)' }}>{percent(prediction.data.booked_occupancy_percent)}</strong>
                          </div>
                          <div style={{ padding: 'var(--space-4)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
                            <div className="muted">Bookings</div>
                            <strong style={{ fontSize: 'var(--text-xl)' }}>{prediction.data.booking_count}</strong>
                          </div>
                        </div>

                        <p className="muted">
                          AI estimate is a planning signal based on the trained model and current slot features.
                        </p>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
