import {useEffect,useState} from 'react';
import {analyticsApi,predictionApi} from '../api';
import {LoadingState,EmptyState,ErrorState} from './ui/States';
import {normalizeAnalytics,percentLabel} from '../utils/analyticsReport';
import {accuracyEvidence} from '../utils/forecastPlanning';
import {cancellationRate,comparePeriods,hourlyUtilization,previousPeriod} from '../utils/analyticsTrends';
import {ActivityHeatmap,ComparisonBars} from './AnalyticsVisuals';
import './AnalyticsInsights.css';

const labels={total_bookings:'Non-cancelled bookings',booked_visitors:'Booked visitors',actual_visitors:'Recorded entries',cancelled_bookings:'Cancelled bookings'};
const number=n=>n.toLocaleString('en-IN');
const signed=n=>(n>0?'+':'')+number(n);

export function ReportComparison({report,previous}) {
  const rows=comparePeriods(report,previous);
  if(!rows) return <EmptyState title="Comparison unavailable" text="Both periods must have records. Missing periods are not zero activity."/>;
  return <><ComparisonBars rows={rows} labels={labels}/><div className="table-wrapper"><table className="data-table"><thead><tr>
    {['Metric','Current','Previous','Change','Change %'].map(label=><th scope="col" key={label}>{label}</th>)}
  </tr></thead><tbody>{rows.map(row=><tr key={row.key}><th scope="row">{labels[row.key]}</th><td>{number(row.value)}</td>
    <td>{number(row.baseline)}</td><td>{signed(row.change)}</td><td>{percentLabel(row.percent)}</td></tr>)}</tbody></table></div></>;
}

export function HourlyReport({report}) {
  const rows=hourlyUtilization(report.slots);
  return <section className="card analytics-detail-panel">
    <h2 className="card__title">Slot-hour utilization</h2>
    <p className="muted">Totals by scheduled slot start hour, not scan time or simultaneous occupancy.</p>
    {!rows.length?<EmptyState title="No slot records"/>:<div className="table-wrapper"><table className="data-table"><thead><tr>
      {['Start hour','Capacity','Booked visitors','Recorded entries','Booked utilization','Entry utilization'].map(label=><th scope="col" key={label}>{label}</th>)}
    </tr></thead><tbody>{rows.map(row=><tr key={row.hour}><th scope="row">{row.hour}:00</th><td>{number(row.capacity)}</td>
      <td>{number(row.booked_visitors)}</td><td>{number(row.actual_visitors)}</td><td>{percentLabel(row.booked_utilization_percent)}</td>
      <td>{percentLabel(row.actual_utilization_percent)}</td></tr>)}</tbody></table></div>}
  </section>;
}

export function AccuracyChart({data}) {
  const evidence=accuracyEvidence(data);
  if(!evidence)return <ErrorState text="Forecast accuracy evidence is missing or inconsistent."/>;
  return <><p>{evidence.observed_slots} observed / {evidence.completed_snapshots} completed snapshots · {evidence.unobserved_slots} unobserved</p>
    {evidence.observed_slots===0?<EmptyState title="No observed attendance to evaluate"/>:
      <><div className="analytics-error-chart">{[['Model MAE',evidence.model_mae],['Booking baseline MAE',evidence.baseline_mae],['Model RMSE',evidence.model_rmse]].map(([label,value])=>
        <div key={label} className="analytics-bar-group"><span className="analytics-bar__label">{label}</span><div className="analytics-bar" aria-hidden="true"><span className="analytics-bar__fill analytics-bar__fill--actual" style={{width:(value/Math.max(1,evidence.model_mae,evidence.baseline_mae,evidence.model_rmse)*100)+'%'}}/></div><strong>{value.toFixed(2)}</strong></div>)}</div>
        <p>{evidence.model_beats_baseline?'Model MAE is lower in this sample.':'Model did not beat the booking baseline in this sample.'} Errors are in visitors; observed snapshots are not proof of future accuracy.</p></>}
  </>;
}

// Request identity is bound to each report instance; unmount aborts pending reads.
function OnDemand({load,render,label,loading}) {
  const [request,setRequest]=useState(0);
  const [result,setResult]=useState(null);
  const current=result?.request===request?result:null;
  const busy=request>0&&!current;
  useEffect(()=>{
    if(!request)return;
    const controller=new AbortController();
    load(controller.signal).then(data=>{if(!controller.signal.aborted)setResult({request,data});})
      .catch(error=>{if(!controller.signal.aborted)setResult({request,error:error.message||'Report unavailable'});});
    return ()=>controller.abort();
  },[load,request]);
  return <><button type="button" className="btn btn--secondary" disabled={busy} onClick={()=>setRequest(n=>n+1)}>{label}</button>
    {busy&&<LoadingState text={loading}/>}
    {current?.error&&<ErrorState text={current.error}/>}
    {current&&!current.error&&render(current.data)}</>;
}

export default function AnalyticsInsights({report}) {
  // Stable closures belong to this mounted, immutable report; parent keys this component by request.
  const [loads]=useState(()=>{
    const previous=previousPeriod(report.range);
    return {previous,comparison:signal=>analyticsApi.getSummary(previous.from,previous.to,signal)
      .then(res=>normalizeAnalytics(res.data,previous.from,previous.to)),
      accuracy:signal=>predictionApi.getAccuracy(report.range.from,report.range.to,signal).then(res=>res.data)};
  });
  return <>
    <section className="card analytics-detail-panel"><h2 className="card__title">Previous period comparison</h2>
      <p className="muted">Compare the same number of calendar days immediately before this range. A zero baseline has no percentage change.</p>
      {loads.previous?<><p>Previous: {loads.previous.from} – {loads.previous.to}</p><OnDemand load={loads.comparison} label="Compare previous period" loading="Loading previous period…" render={previous=><ReportComparison report={report} previous={previous}/>}/></>:<EmptyState title="Previous range unavailable"/>}
    </section>
    <section className="card analytics-detail-panel"><h2 className="card__title">Booking cancellations</h2>
      <p><strong>{number(report.summary.cancelled_bookings)}</strong> cancelled / {number(report.summary.total_bookings+report.summary.cancelled_bookings)} total bookings · {percentLabel(cancellationRate(report.summary))}</p>
      <p className="muted">By scheduled visit date, not cancellation date.</p>
    </section>
    <ActivityHeatmap slots={report.slots}/>
    <HourlyReport report={report}/>
    <section className="card analytics-detail-panel"><h2 className="card__title">Observed forecast accuracy</h2>
      <p className="muted">Saved forecasts and recorded entries for {report.range.from} – {report.range.to}. Missing scans are not zero attendance.</p>
      <OnDemand load={loads.accuracy} label="Evaluate forecast accuracy" loading="Evaluating saved forecasts…" render={data=><AccuracyChart data={data}/>}/>
    </section>
  </>;
}
