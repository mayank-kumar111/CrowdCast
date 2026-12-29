import {useState} from 'react';
import {EmptyState} from './ui/States';
import {percentLabel} from '../utils/analyticsReport';
import {heatMetrics,weekdayHourMatrix,weekdayLabels} from '../utils/analyticsVisuals';
import './AnalyticsVisuals.css';

const number=value=>value.toLocaleString('en-IN');
const metricLabel=(value,metric)=>value==null?'—':metric.endsWith('_percent')?percentLabel(value):number(value);

export function ActivityHeatmap({slots}) {
  const [metric,setMetric]=useState('actual_visitors');
  const [selected,setSelected]=useState(null);
  const matrix=weekdayHourMatrix(slots,metric);
  if(!matrix.hours.length)return <EmptyState title="No slot records for heatmap"/>;
  const detail=matrix.cells.get(selected);
  return <section className="card analytics-detail-panel">
    <h2 className="card__title">Weekday and slot-hour heatmap</h2>
    <p className="muted">Aggregates scheduled slots by weekday and start hour across the selected range. Counts are recorded entries, not simultaneous crowd or unique attendance.</p>
    <div className="analytics-group-controls"><label htmlFor="heatmap-metric">Show</label>
      <select id="heatmap-metric" className="form-input" value={metric} onChange={e=>setMetric(e.target.value)}>
        {Object.entries(heatMetrics).map(([key,label])=><option value={key} key={key}>{label}</option>)}
      </select></div>
    <p className="muted">Intensity: 0–{metricLabel(matrix.max,metric)} · — = no slot or no denominator. Select a recorded cell for details.</p>
    <div className="analytics-heat-scroll" role="region" aria-label="Weekday and slot-hour heatmap" tabIndex={0}>
      <table className="analytics-heat-table"><thead><tr><th scope="col">Day</th>{matrix.hours.map(hour=><th scope="col" key={hour}>{hour}:00</th>)}</tr></thead>
        <tbody>{weekdayLabels.map((day,index)=><tr key={day}><th scope="row">{day}</th>{matrix.hours.map(hour=>{
          const key=index+'-'+hour,cell=matrix.cells.get(key);
          if(!cell)return <td key={key} className="analytics-heat-missing" aria-label="No slot">—</td>;
          const value=metricLabel(cell.value,metric);
          return <td key={key}><button type="button" className="analytics-heat-cell" aria-pressed={selected===key}
            aria-label={day+' '+hour+':00, '+heatMetrics[metric]+': '+(cell.value==null?'unavailable':value)}
            style={{'--heat-level':cell.value==null?0:cell.value/matrix.max}} onClick={()=>setSelected(key)}>{value}</button></td>;
        })}</tr>)}</tbody>
      </table>
    </div>
    {detail&&<div className="analytics-heat-detail" role="status"><strong>{weekdayLabels[detail.weekday]} · {detail.hour}:00</strong>
      <span>{detail.slots} listed slots · {number(detail.capacity)} capacity · {number(detail.booked_visitors)} booked · {number(detail.actual_visitors)} recorded entries</span>
      <span>Booked utilization {percentLabel(detail.booked_utilization_percent)} · entry utilization {percentLabel(detail.actual_utilization_percent)}</span>
    </div>}
  </section>;
}

export function ComparisonBars({rows,labels}) {
  return <div className="analytics-compare-bars" aria-label="Previous and current period counts">
    <p className="muted">Each metric uses a shared scale for its two periods; scales differ between metrics.</p>
    {rows.map(row=>{
      const max=Math.max(1,row.value,row.baseline);
      return <section key={row.key} className="analytics-compare-item"><h3>{labels[row.key]}</h3>
        {[['Current',row.value,'booked'],['Previous',row.baseline,'actual']].map(([label,value,kind])=>
          <div className="analytics-bar-group" key={label}><span className="analytics-bar__label">{label}</span>
            <div className="analytics-bar" aria-hidden="true"><span className={'analytics-bar__fill analytics-bar__fill--'+kind} style={{width:(value/max*100)+'%'}}/></div><strong>{number(value)}</strong></div>)}
      </section>;
    })}
  </div>;
}
