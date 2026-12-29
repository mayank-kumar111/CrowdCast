import {useState} from 'react';
import {operationalPlan} from '../utils/operationalAlerts';
import './OperationalAlerts.css';

const sourceLabels={live:'Checked-in visitors',booking:'Booking pressure',forecast:'Reviewed forecast'};
const actions={
  live:'Verify scanner records and on-site conditions. Ask venue staff to review entry flow.',
  booking:'Review arrival scheduling and staff coverage. Check alternative slots before suggesting a change.',
  forecast:'Review staffing and expected arrivals against current bookings. Confirm conditions on site.',
};
const time=slot=>slot.start_time.slice(0,5)+'–'+slot.end_time.slice(0,5);
export default function OperationalAlerts({summary,predictions,date,today,now,pending=false}) {
  const [filter,setFilter]=useState('all');
  const plan=operationalPlan(summary,predictions,{date,today,now});
  const visible=plan.alerts.filter(alert=>filter==='all'||alert.source===filter);
  return <section className="card ops-panel" id="operational-alerts" aria-labelledby="ops-heading">
    <h2 className="card__title" id="ops-heading">Operational alerts &amp; recommendations</h2>
    <p className="muted">Advisory thresholds: 80% attention, 100% high pressure. Booking demand, scan-based counts and reviewed forecasts are separate signals; no automatic entry or booking changes.</p>
    <div className="ops-summary">
      <div><strong>{plan.liveToday?plan.alerts.filter(x=>x.source==='live').length:'—'}</strong><span>Scan-based alerts{!plan.liveToday?' (not evaluated for this date)':''}</span></div>
      <div><strong>{plan.alerts.filter(x=>x.source==='booking').length}</strong><span>Upcoming booking alerts</span></div>
      <div><strong>{plan.reviewed?plan.alerts.filter(x=>x.source==='forecast').length:'—'}</strong><span>Reviewed forecast alerts</span></div>
    </div>
    <p role="status" className="ops-coverage">{pending?'Forecasts loading. ':''}{plan.reviewed} of {plan.upcoming} upcoming slots have matching reviewed forecasts. Missing or unreviewed predictions do not indicate low demand.</p>
    <div className="ops-filter"><label htmlFor="ops-filter">Alert source</label><select id="ops-filter" className="form-input" value={filter} onChange={e=>setFilter(e.target.value)}>
      <option value="all">All signals</option>{Object.entries(sourceLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></div>
    {visible.length?<div className="dashboard-alert-list">{visible.map(alert=><article key={alert.id} className={'dashboard-alert dashboard-alert--'+(alert.severity==='high'?'full':'warning')}>
      <div><strong>{time(alert.slot)} · {sourceLabels[alert.source]}</strong>
      <p>{alert.visitors.toLocaleString('en-IN')} / {alert.slot.capacity} · {alert.percent.toFixed(1)}%</p>
      <p className="dashboard-alert__meta">{actions[alert.source]}</p></div>
      <span className={'badge badge--'+(alert.severity==='high'?'full':'almost_full')}>{alert.severity==='high'?'High':'Attention'}</span>
    </article>)}</div>:<p className="muted">No threshold alerts identified in the selected signals and available evidence. This is not an all-clear assessment.</p>}
    <h3 className="section-title">Alternative booking slots</h3>
    <p className="muted">Upcoming open slots below the booking threshold, ranked by remaining seats. Known high scan or reviewed forecast pressure is excluded; unknown demand remains unknown. Confirm availability before suggesting a slot.</p>
    {plan.alternatives.length?<ul className="ops-alternatives">{plan.alternatives.map(slot=><li key={slot.id}><strong>{time(slot)}</strong><span>{slot.capacity-slot.booked_visitors} remaining booking seats</span></li>)}</ul>:<p className="muted">No qualifying alternative slots in this date's returned records.</p>}
  </section>;
}
