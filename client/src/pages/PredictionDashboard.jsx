import { useEffect, useState } from 'react';
import { useAuth } from '@clerk/react';
import { predictionApi, slotsApi } from '../api';
import ModelReliability from '../components/ModelReliability';
import { matchingForecast } from '../utils/modelReliability';
import Alert from '../components/ui/Alert';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States';
import { formatSlotTime, todayString } from '../utils/formatters';
import { publishedSlots } from '../utils/venueDiscovery';
import { accuracyEvidence, reviewedPeaks, upcomingSlot, validAccuracyRange } from '../utils/forecastPlanning';

export function PeakEvidence({ response, slots, date, now }) {
  const peaks = reviewedPeaks(response, slots, date, now);
  return <section className="card planning-panel" aria-labelledby="peak-periods-heading">
    <h2 className="card__title" id="peak-periods-heading">Potential peak periods</h2>
    <p className="muted">Highest predicted attendance among upcoming slots. Only shown when observed history and chronological evaluation support the model.</p>
    {peaks.length === 0 ? <Alert type="info" title="Peak forecasts unavailable">
      {response?.reason === 'insufficient_observed_rows' ? 'Not enough observed attendance history.' :
        response?.reason === 'random_forest_did_not_beat_baseline' ? 'The model has not beaten the booking baseline.' :
        response?.reason === 'no_upcoming_slots' ? 'No upcoming slots in the supported forecast horizon.' :
        'No verified peak estimates for this date. Do not infer a quiet period from missing predictions.'}
    </Alert> : <div className="forecast-bars">
      {peaks.map(peak => <div className="forecast-bar" key={peak.slot_id}>
        <strong>{peak.start_time.slice(0,5)}</strong>
        <div><div className="forecast-track" aria-hidden="true"><div className="forecast-fill" style={{width: peak.predicted_occupancy_percent + '%'}} /></div>
          <span>{peak.predicted_visitors.toFixed(1)} predicted visitors · {peak.predicted_occupancy_percent.toFixed(1)}% of capacity</span>
        </div>
      </div>)}
    </div>}
  </section>;
}

export function AccuracyEvidence({ data }) {
  const evidence = accuracyEvidence(data);
  if (!evidence) return <Alert type="warning" title="Accuracy unavailable">The evidence is missing or inconsistent.</Alert>;
  return <>
    <p>{evidence.observed_slots} observed / {evidence.completed_snapshots} completed snapshots · {evidence.unobserved_slots} without observed entries</p>
    {evidence.observed_slots === 0 ? <p>No observed attendance to evaluate.</p> : <>
      <dl className="availability-summary">
        {[[ 'Model MAE',evidence.model_mae ],['Booking baseline MAE',evidence.baseline_mae],['Model RMSE',evidence.model_rmse]].map(([label,value]) =>
          <div className="dashboard-metric" key={label}><dt className="dashboard-metric__label">{label}</dt><dd className="dashboard-metric__value">{value.toFixed(2)}</dd></div>)}
      </dl>
      <Alert type={evidence.model_beats_baseline ? 'info' : 'warning'} title={evidence.model_beats_baseline ? 'Lower model error in this observed sample' : 'Model did not beat the booking baseline in this sample'}>
        Errors are in visitors. This is observed-snapshot evidence, not proof of future performance or complete attendance.
      </Alert>
    </>}
  </>;
}

function HistoricalAccuracy() {
  const [from,setFrom] = useState(todayString());
  const [to,setTo] = useState(todayString());
  const [query,setQuery] = useState(null);
  const [result,setResult] = useState(null);
  const valid = validAccuracyRange(from,to);
  const active = query?.from === from && query?.to === to ? query : null;
  const current = result?.query === active ? result : null;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    predictionApi.getAccuracy(active.from,active.to,controller.signal)
      .then(res => { if (!controller.signal.aborted) setResult({query:active,data:res.data}); })
      .catch(err => { if (!controller.signal.aborted) setResult({query:active,error:err.message}); });
    return () => controller.abort();
  }, [active]);
  return <section className="card planning-panel">
    <h2 className="card__title">Observed forecast accuracy</h2>
    <p className="muted">Compare saved first forecasts with recorded entries for a historical range. Missing scans are not zero attendance.</p>
    <div className="forecast-controls">
      <label className="form-field"><span className="form-label">From</span><input className="form-input" type="date" value={from} onChange={e => {setFrom(e.target.value);setQuery(null);}} /></label>
      <label className="form-field"><span className="form-label">To</span><input className="form-input" type="date" value={to} onChange={e => {setTo(e.target.value);setQuery(null);}} /></label>
      <button type="button" className="btn btn--secondary" disabled={!valid || Boolean(active && !current)} onClick={() => setQuery({from,to})}>Evaluate range</button>
    </div>
    {!valid && <p role="status">Choose an ordered date range of at most 366 days.</p>}
    {active && !current && <LoadingState text="Evaluating saved forecasts…" />}
    {current?.error && <ErrorState text={current.error} />}
    {current && !current.error && <AccuracyEvidence data={current.data} />}
  </section>;
}

function ForecastSlot({ slot, prediction, date }) {
  const [saved,setSaved] = useState(null);
  const data = prediction?.data;
  const validated = data?.evaluation_status === 'random_forest_beats_baseline';
  const capture = async () => {
    setSaved({busy:true});
    try {
      const res = await predictionApi.captureSnapshot(slot.id);
      const value = res.data?.predicted_visitors;
      setSaved({text: value != null && Number.isFinite(Number(value)) ? 'Saved first forecast: '+value+' visitors' : 'Snapshot response unavailable.'});
    } catch (err) { setSaved({text:err.message}); }
  };
  return <article className="card">
    <h3 className="card__title">{formatSlotTime(slot.start_time,slot.end_time)}</h3>
    {!data ? <Alert type="warning" title="Prediction unavailable">{prediction?.error || 'No usable forecast for this slot.'}</Alert> : <>
      <p className="muted">{validated ? 'Model evaluated against the booking baseline' : 'Unvalidated estimate — not for operational decisions'} · {data.training_rows} observed slots</p>
      <div className="forecast-bars">
        {[[ 'Booked visitors',data.booked_visitors,data.booked_visitors/data.capacity*100 ],['Predicted visitors',data.predicted_visitors,data.predicted_occupancy_percent]].map(([label,value,percentage]) =>
          <div key={label}><strong>{label}: {value.toFixed(1)} / {data.capacity}</strong><div className="forecast-track" aria-hidden="true"><div className="forecast-fill" style={{width:percentage+'%'}} /></div></div>)}
      </div>
      <button type="button" className="btn btn--secondary" disabled={saved?.busy || !upcomingSlot(slot,date)}
        onClick={capture}>Save pre-visit forecast</button>
      {saved?.text && <p role="status">{saved.text}</p>}
    </>}
  </article>;
}

export function ForecastDateControls({ date, busy, onDateChange, onRefresh }) {
  return <div className="forecast-controls">
    <label className="form-field" htmlFor="forecast-date">
      <span className="form-label">Select date</span>
      <input id="forecast-date" type="date" className="form-input" value={date} min={todayString()}
        onChange={event => onDateChange(event.target.value)} />
    </label>
    <button type="button" className="btn btn--secondary" disabled={busy} onClick={onRefresh}>Refresh forecasts</button>
  </div>;
}

function PlanningDashboard() {
  const [date,setDate] = useState(todayString());
  const [refresh,setRefresh] = useState(0);
  const [result,setResult] = useState(null);
  const key = JSON.stringify([date,refresh]);
  const current = result?.key === key ? result : null;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await slotsApi.list(date,undefined,controller.signal);
        const slots = publishedSlots(response.data).filter(slot => slot.status !== 'closed' && upcomingSlot(slot,date));
        if (controller.signal.aborted) return;
        const peakRequest = predictionApi.getPeakPeriods(date,5,controller.signal).then(res => ({data:res.data}),err => ({error:err.message}));
        const predictions = await Promise.all(slots.map(async slot => {
          try {
            const res = await predictionApi.getSlotPrediction(slot.id,controller.signal);
            const data = matchingForecast(res.data,slot,date);
            return [slot.id,data ? {data} : {error:'Forecast response did not match the selected slot.'}];
          } catch (err) { return [slot.id,{error:err.message}]; }
        }));
        const peak = await peakRequest;
        if (!controller.signal.aborted) setResult({key,slots,predictions:Object.fromEntries(predictions),peak,now:Date.now()});
      } catch (err) {
        if (!controller.signal.aborted) setResult({key,error:err.message});
      }
    }
    load();
    return () => controller.abort();
  }, [date,key]);
  return <main className="page-main"><div className="container">
    <div className="page-header-section"><h1 className="page-title">Crowd forecasting</h1>
      <p className="muted">Staff planning · Compare booking counts and ML estimates. Estimates are not live crowd measurements.</p></div>
    <section className="card planning-panel">
      <h2 className="card__title">Forecast date</h2>
      <ForecastDateControls date={date} busy={!current}
        onDateChange={value => {setDate(value || todayString());setRefresh(n=>n+1);}}
        onRefresh={() => setRefresh(n=>n+1)} />
    </section>
    {!current && <LoadingState text="Loading upcoming slot forecasts…" />}
    {current?.error && <ErrorState text={current.error} onRetry={() => setRefresh(n=>n+1)} />}
    {current && !current.error && <>
      {current.peak.error ? <Alert type="warning" title="Peak forecast service unavailable">{current.peak.error}</Alert> :
        <PeakEvidence response={current.peak.data} slots={current.slots} date={date} now={current.now} />}
      <ModelReliability slots={current.slots} predictions={current.predictions} date={date} now={current.now}/>
      <h2 className="section-title">Upcoming slot estimates</h2>
      {current.slots.length ? <div className="forecast-card-grid">
        {current.slots.map(slot => <ForecastSlot key={key+slot.id} slot={slot} prediction={current.predictions[slot.id]} date={date} />)}
      </div> : <EmptyState title="No upcoming slots" text="Choose another date. Missing forecasts are not zero demand." />}
    </>}
    <HistoricalAccuracy />
  </div></main>;
}

export default function PredictionDashboard() {
  const {isLoaded,isSignedIn,userId,sessionId,orgId} = useAuth();
  if (!isLoaded || !isSignedIn || !userId || !sessionId) return <LoadingState text="Checking staff session…" />;
  // Remount on identity/organization changes; old data and requests cannot cross the UI scope.
  return <PlanningDashboard key={JSON.stringify([userId,sessionId,orgId])} />;
}
