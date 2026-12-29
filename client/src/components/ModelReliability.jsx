import {modelReliability} from '../utils/modelReliability';

export default function ModelReliability({slots,predictions,date,now}) {
  const evidence=modelReliability(slots,predictions,date,now);
  return <section className="card planning-panel" aria-labelledby="model-reliability-heading">
    <h2 id="model-reliability-heading" className="card__title">Model reliability &amp; coverage</h2>
    <p className="muted">For upcoming returned slots on {date}. Reviewed means the forecast matches the slot and reports that the model beat the booking baseline on its holdout. Coverage is not prediction accuracy.</p>
    {!evidence.upcoming?<p role="status">No upcoming slots to evaluate. Coverage unavailable.</p>:<>
      <dl className="availability-summary">
        {[['Reviewed forecasts',evidence.reviewed],['Unreviewed estimates',evidence.unreviewed],['Unavailable or mismatched',evidence.unavailable],['Reviewed coverage',evidence.coverage.toFixed(1)+'%']].map(([label,value])=>
          <div className="dashboard-metric" key={label}><dt className="dashboard-metric__label">{label}</dt><dd className="dashboard-metric__value">{value}</dd></div>)}
      </dl>
      {evidence.trainingMin!=null?<p>Reported training rows: {evidence.trainingMin===evidence.trainingMax?evidence.trainingMin:evidence.trainingMin+'–'+evidence.trainingMax} across reviewed forecasts. This is not a unique dataset count or verified model version.</p>:<p>No matching reviewed model evidence available.</p>}
      <p className="muted">Use observed forecast accuracy below for MAE/RMSE and booking baseline evidence. Missing forecasts are not low demand; a holdout result is not proof of future performance.</p>
    </>}
  </section>;
}
