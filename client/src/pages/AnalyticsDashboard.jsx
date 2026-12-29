import { useEffect, useState } from 'react';
import { analyticsApi } from '../api';
import { LoadingState, EmptyState, ErrorState } from '../components/ui/States';
import AnalyticsInsights from '../components/AnalyticsInsights';
import { localRange, utilizationMaximum } from '../utils/analyticsVisuals';
import { groupedTrends, groupedCsv } from '../utils/analyticsTrends';
import { chartMaximum, normalizeAnalytics, percentLabel, validReportRange } from '../utils/analyticsReport';

function localDay(date = new Date()) {
  const pad = n => String(n).padStart(2,'0');
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate());
}
function initialRange() {
  const today = new Date(), start = new Date(today);
  start.setDate(start.getDate()-29);
  return {from:localDay(start),to:localDay(today)};
}
function formatDate(value) {
  return new Date(value+'T00:00:00Z').toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'});
}
function formatHour(hour) {
  return (hour%12||12)+':00 '+(hour>=12?'PM':'AM');
}
const displayCount = value => value.toLocaleString('en-IN');

function MetricCard({label,value,helper}) {
  return <div className="analytics-metric"><dt className="analytics-metric__label">{label}</dt>
    <dd className="analytics-metric__value">{value}</dd><dd className="analytics-metric__helper">{helper}</dd></div>;
}

export function AnalyticsReport({report}) {
  const [group,setGroup]=useState('daily');
  const [view,setView]=useState('counts');
  if (!report.daily.length && !report.slots.length) return <EmptyState title="No records for this period" text="Choose another report range. No metrics or peaks are inferred without records." />;
  const s=report.summary, rows=groupedTrends(report.daily,group), max=view==='counts'?chartMaximum(rows):utilizationMaximum(rows);
  const isUtilization=view==='utilization';
  return <>
    <div className="analytics-report-heading"><div><h2 className="section-title">Overview</h2>
      <p className="muted">{formatDate(report.range.from)} – {formatDate(report.range.to)} · Recorded booking and entry data</p></div></div>
    <dl className="analytics-metrics-grid analytics-overview">
      <MetricCard label="Bookings" value={displayCount(s.total_bookings)} helper="Non-cancelled bookings" />
      <MetricCard label="Booked visitors" value={displayCount(s.booked_visitors)} helper="Non-cancelled reservations" />
      <MetricCard label="Recorded entries" value={displayCount(s.actual_visitors)} helper="Entry scan visitor counts" />
      <MetricCard label="Recorded attendance rate" value={percentLabel(s.attendance_rate_percent)} helper="Entries ÷ booked visitors" />
      <MetricCard label="Booked utilization" value={percentLabel(s.booked_utilization_percent)} helper="Booked visitors ÷ listed capacity" />
      <MetricCard label="Actual utilization" value={percentLabel(s.actual_utilization_percent)} helper="Recorded entries ÷ listed capacity" />
      <MetricCard label="Cancelled bookings" value={displayCount(s.cancelled_bookings)} helper="Across selected dates" />
      <MetricCard label="Listed capacity" value={displayCount(s.capacity)} helper="Sum of listed visit-slot capacity" />
    </dl>
    <section className="card analytics-chart-panel" aria-labelledby="daily-trend-heading">
      <div className="analytics-report-heading"><div><h2 className="card__title" id="daily-trend-heading">Booking and attendance trend</h2>
        <p className="muted">{isUtilization?'Capacity utilization from summed slot capacity.':'Visitor counts from dates with slot records.'} Shared scale: 0–{isUtilization?percentLabel(max):displayCount(max)}.</p></div>
        <div className="analytics-legend"><span><i className="analytics-key analytics-key--booked" aria-hidden="true"/>Booked</span><span><i className="analytics-key analytics-key--actual" aria-hidden="true"/>Recorded entries</span></div></div>
      <div className="analytics-group-controls"><label htmlFor="analytics-group">Group by</label><select id="analytics-group" className="form-input" value={group} onChange={e=>setGroup(e.target.value)}>
        <option value="daily">Day</option><option value="weekly">Week (Monday start)</option><option value="monthly">Month</option>
      </select><label htmlFor="analytics-view">Measure</label><select id="analytics-view" className="form-input" value={view} onChange={e=>setView(e.target.value)}><option value="counts">Visitor counts</option><option value="utilization">Capacity utilization</option></select><button type="button" className="btn btn--secondary" disabled={!rows.length} onClick={()=>downloadText('venuedrishti-'+group+'-'+report.range.from+'-to-'+report.range.to+'.csv',groupedCsv(rows))}>Export grouped CSV</button></div>
      <p className="muted">Week and month totals include only selected dates with records; partial periods are not extrapolated.</p>
      {!rows.length ? <EmptyState title="No daily records" /> :
        <div className="analytics-trend-list analytics-chart-scroll" role="region" aria-label="Visitor trend comparison" tabIndex={0}>
          {rows.map(day=><div className="analytics-trend-row" key={day.period}>
            <div className="analytics-trend-row__date">{group==='monthly'?day.period:formatDate(day.period)}</div>
            <div className="analytics-trend-row__bars">
              {(isUtilization?[['Booked',day.booked_utilization_percent,'booked'],['Entries',day.actual_utilization_percent,'actual']]:[['Booked',day.booked_visitors,'booked'],['Entries',day.actual_visitors,'actual']]).map(([label,value,kind])=>
                <div className="analytics-bar-group" key={kind}><span className="analytics-bar__label">{label}</span>
                <div className="analytics-bar" aria-hidden="true"><span className={'analytics-bar__fill analytics-bar__fill--'+kind} style={{width:(value==null?0:value/max*100)+'%'}}/></div>
                <strong>{isUtilization?percentLabel(value):displayCount(value)}</strong></div>)}
            </div>
            <div className="analytics-trend-row__rate">{percentLabel(day.attendance_rate_percent)} recorded</div>
          </div>)}
        </div>}
      <p className="muted analytics-caveat">Entries reflect recorded scans, not necessarily unique visitors or complete attendance. Missing scans do not establish no-shows. Rates can exceed 100%; — means no denominator.</p>
    </section>
    <section className="analytics-insights" aria-label="Period insights">
      <article className="analytics-insight-card"><div className="analytics-insight-card__label">Peak recorded day</div><div className="analytics-insight-card__value">{report.peak_day?formatDate(report.peak_day.date):'No recorded entries'}</div>
        {report.peak_day&&<p className="analytics-insight-card__meta">{displayCount(report.peak_day.actual_visitors)} entries</p>}</article>
      <article className="analytics-insight-card"><div className="analytics-insight-card__label">Peak recorded slot hour</div><div className="analytics-insight-card__value">{report.peak_hours[0]?formatHour(report.peak_hours[0].start_hour):'No recorded entries'}</div>
        {report.peak_hours[0]&&<p className="analytics-insight-card__meta">{displayCount(report.peak_hours[0].actual_visitors)} entries by slot start hour</p>}</article>
      <article className="analytics-insight-card"><div className="analytics-insight-card__label">Visitors per booking</div><div className="analytics-insight-card__value">{s.average_visitors_per_booking==null?'—':s.average_visitors_per_booking.toFixed(1)}</div><p className="analytics-insight-card__meta">Non-cancelled bookings</p></article>
    </section>
    <section className="dashboard-section" aria-labelledby="top-slots-heading">
      <h2 className="dashboard-section__title" id="top-slots-heading">Top slots by recorded attendance</h2>
      {report.top_slots.length?<div className="table-wrapper"><table className="data-table"><thead><tr>
        {['Date','Time','Booked','Recorded entries','Attendance rate','Actual utilization'].map(label=><th key={label} scope="col">{label}</th>)}
      </tr></thead><tbody>{report.top_slots.map(slot=><tr key={slot.slot_id}><td>{formatDate(slot.date)}</td><td>{slot.start_time.slice(0,5)}–{slot.end_time.slice(0,5)}</td>
        <td>{slot.booked_visitors}</td><td>{slot.actual_visitors}</td><td>{percentLabel(slot.attendance_rate_percent)}</td><td>{percentLabel(slot.actual_utilization_percent)}</td></tr>)}</tbody></table></div>:
        <EmptyState title="No recorded slot attendance" text="No highest-attendance slot can be identified from the recorded entries."/>}
    </section>
  </>;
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

  downloadText(filename,csv);
}

function downloadText(filename,csv) {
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

function ReportExports({report}) {
  const {from,to}=report.range;
  const exportDaily=()=>downloadCsv('venuedrishti-daily-'+from+'-to-'+to+'.csv',
    ['Date','Total Bookings','Cancelled Bookings','Booked Visitors','Actual Visitors','Attendance Rate %','Booked Utilization %','Actual Utilization %'],
    report.daily.map(day=>({'Date':day.date,'Total Bookings':day.total_bookings,'Cancelled Bookings':day.cancelled_bookings,
      'Booked Visitors':day.booked_visitors,'Actual Visitors':day.actual_visitors,'Attendance Rate %':day.attendance_rate_percent,
      'Booked Utilization %':day.booked_utilization_percent,'Actual Utilization %':day.actual_utilization_percent})));
  const exportSlots=()=>downloadCsv('venuedrishti-slots-'+from+'-to-'+to+'.csv',
    ['Date','Start Time','End Time','Capacity','Bookings','Booked Visitors','Actual Visitors','Attendance Rate %','Booked Utilization %','Actual Utilization %'],
    report.slots.map(slot=>({'Date':slot.date,'Start Time':slot.start_time.slice(0,5),'End Time':slot.end_time.slice(0,5),'Capacity':slot.capacity,
      'Bookings':slot.total_bookings,'Booked Visitors':slot.booked_visitors,'Actual Visitors':slot.actual_visitors,
      'Attendance Rate %':slot.attendance_rate_percent,'Booked Utilization %':slot.booked_utilization_percent,'Actual Utilization %':slot.actual_utilization_percent})));
  return <section className="analytics-export-panel" aria-label="Report exports">
    <div><h2 className="analytics-export-panel__title">Export reports</h2><p className="muted">CSV files for the displayed date range.</p></div>
    <div className="analytics-header-actions"><button type="button" className="btn btn--secondary" disabled={!report.daily.length} onClick={exportDaily}>Export Daily CSV</button>
      <button type="button" className="btn btn--secondary" disabled={!report.slots.length} onClick={exportSlots}>Export Slots CSV</button></div>
  </section>;
}

// The existing AdminRoute remounts on verified session/organization changes.
export default function AnalyticsDashboard() {
  const [draft,setDraft]=useState(initialRange);
  const [query,setQuery]=useState(()=>({...draft}));
  const [result,setResult]=useState(null);
  const valid=validReportRange(draft.from,draft.to);
  const current=result?.query===query?result:null;
  const busy=Boolean(query&&!current);
  useEffect(()=>{
    if(!query)return;
    const controller=new AbortController();
    analyticsApi.getSummary(query.from,query.to,controller.signal)
      .then(res=>{if(!controller.signal.aborted)setResult({query,report:normalizeAnalytics(res.data,query.from,query.to)});})
      .catch(err=>{if(!controller.signal.aborted)setResult({query,error:err.message});});
    return ()=>controller.abort();
  },[query]);
  function change(field,value) {
    setDraft(old=>({...old,[field]:value}));setQuery(null);
  }
  function submit(event) {
    event.preventDefault();if(valid)setQuery({...draft});
  }
  return <main className="page-main"><div className="container">
    <div className="dashboard-header"><div><div className="dashboard-eyebrow">Administration</div>
      <h1 className="page-title">Reports &amp; Analytics</h1><p className="dashboard-subtitle">Bookings, recorded attendance and capacity for your authorized venue.</p></div></div>
    <div className="analytics-presets" aria-label="Date range presets">{[7,30,90].map(days=>{const range=localRange(days);return <button type="button" key={days} className="btn btn--secondary" aria-pressed={draft.from===range.from&&draft.to===range.to} onClick={()=>{setDraft(range);setQuery(null);}}>Last {days} days</button>;})}</div>
    <form className="analytics-filter" onSubmit={submit}>
      <div><label className="form-label" htmlFor="analytics-from">From</label><input id="analytics-from" className="form-input" type="date" value={draft.from} required onChange={e=>change('from',e.target.value)}/></div>
      <div><label className="form-label" htmlFor="analytics-to">To</label><input id="analytics-to" className="form-input" type="date" value={draft.to} required onChange={e=>change('to',e.target.value)}/></div>
      <button className="btn btn--primary" type="submit" disabled={!valid||busy}>{busy?'Loading…':'Generate report'}</button>
    </form>
    {!valid&&<p role="status">Select an ordered date range of at most 366 calendar days.</p>}
    {!query&&valid&&<EmptyState title="Date range updated" text="Generate a report to view results for this period."/>}
    {busy&&<LoadingState text="Building analytics report…"/>}
    {current?.error&&<ErrorState text={current.error} onRetry={()=>setQuery({...draft})}/>}
    {current?.report&&<><AnalyticsReport report={current.report}/>{(current.report.daily.length>0||current.report.slots.length>0)&&<AnalyticsInsights key={current.report.range.from+current.report.range.to} report={current.report}/>}<ReportExports report={current.report}/></>}
  </div></main>;
}
