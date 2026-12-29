import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { UserButton, useAuth } from '@clerk/react';
import { authApi, dashboardApi, predictionApi } from '../api';
import OperationalAlerts from '../components/OperationalAlerts';
import { normalizeStaffSummary, reviewedSlotForecast } from '../utils/operationalAlerts';
import { upcomingSlot } from '../utils/forecastPlanning';
import { verifiedStaffRole } from '../utils/staffNavigation';

function getToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatTime(value) {
  return value ? String(value).slice(0, 5) : '--:--';
}

function levelClass(level) {
  if (level === 'Full') return 'badge badge--full';
  if (level === 'Almost Full') return 'badge badge--almost_full';
  return 'badge badge--available';
}

function MetricCard({ label, value, helper }) {
  return (
    <section className="dashboard-metric">
      <div className="dashboard-metric__label">{label}</div>
      <div className="dashboard-metric__value">{value}</div>
      {helper ? <div className="dashboard-metric__helper">{helper}</div> : null}
    </section>
  );
}

export function StaffShortcuts({ role }) {
  if (!['org:member', 'org:admin'].includes(role)) return null;
  return <nav className="dashboard-quick-actions" aria-label="Staff shortcuts">
    <a className="btn btn--secondary" href="#operational-alerts">Operational alerts</a>
    <Link className="btn btn--primary" to="/staff/predictions">Crowd forecasting</Link>
    {role === 'org:admin' && <>
      <Link className="btn btn--secondary" to="/slots/manage">Slot management</Link>
      <Link className="btn btn--secondary" to="/admin/analytics">Reports &amp; Analytics</Link>
      <Link className="btn btn--secondary" to="/admin/notifications">Notification Center</Link>
    </>}
  </nav>;
}

export default function StaffDashboard() {
  const { isLoaded, isSignedIn, sessionId, userId, orgId, orgRole } = useAuth();
  if (!isLoaded || !isSignedIn) return <main className="page-main"><p>Checking staff session…</p></main>;
  return <StaffDashboardContent key={JSON.stringify([sessionId, userId, orgId, orgRole])}
    userId={userId} orgId={orgId} orgRole={orgRole} />;
}

function StaffDashboardContent({ userId, orgId, orgRole }) {
  const [authState, setAuthState] = useState(null);
  const [date, setDate] = useState(getToday);
  const [summaryResult,setSummaryResult]=useState(null);
  const [forecastResult,setForecastResult]=useState(null);
  const [authError,setAuthError]=useState('');
  const role=authError?null:verifiedStaffRole(authState,userId,orgId,orgRole);
  const current=role&&summaryResult?.date===date?summaryResult:null;
  const dashboard=current?.data??null;
  const dashboardError=current?.error??'';
  const loading=Boolean(role&&!current);
  const forecastKey=dashboard?JSON.stringify([date,dashboard.slots
    .filter(slot=>slot.status!=='closed'&&upcomingSlot(slot,date))
    .map(({id,date,start_time,end_time,capacity,booked_visitors,status})=>({id,date,start_time,end_time,capacity,booked_visitors,status}))]):null;
  const predictions=forecastKey&&forecastResult?.key===forecastKey?forecastResult.data:{};
  const predictionLoading=Boolean(forecastKey&&(forecastResult?.key!==forecastKey||forecastResult.pending));

  useEffect(() => {
    let mounted = true;
    authApi.me()
      .then((response) => {
        if (mounted) setAuthState(response.data);
      })
      .catch((err) => {
        if (mounted) setAuthError(err.message);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(()=>{
    if(!role||!date)return;
    const controller=new AbortController();
    let timer;
    async function load(){
      try {
        const response=await dashboardApi.getSummary(date,controller.signal);
        if(!controller.signal.aborted)setSummaryResult({date,data:normalizeStaffSummary(response.data,date)});
      }catch(err){
        if(!controller.signal.aborted){setSummaryResult({date,error:err.message||'Dashboard unavailable'});setForecastResult(null);}
      }finally{
        if(!controller.signal.aborted)timer=window.setTimeout(load,10000);
      }
    }
    load();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[date,role]);

  useEffect(()=>{
    if(!forecastKey)return;
    const [forecastDate,candidates]=JSON.parse(forecastKey);
    const controller=new AbortController();
    let timer;
    async function load(){
      const now=Date.now();
      const entries=await Promise.all(candidates.filter(slot=>upcomingSlot(slot,forecastDate,now)).map(async slot=>{
        try {
          const res=await predictionApi.getSlotPrediction(slot.id,controller.signal);
          return [slot.id,reviewedSlotForecast(res.data,slot,forecastDate,now)];
        }catch{return [slot.id,null];}
      }));
      if(!controller.signal.aborted){
        setForecastResult({key:forecastKey,data:Object.fromEntries(entries)});
        timer=window.setTimeout(()=>{
          setForecastResult({key:forecastKey,data:{},pending:true});
          load();
        },60000);
      }
    }
    load();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[forecastKey]);

  const upcomingSlots=dashboard?.slots??[];
  const now=Date.now();

  return (
    <main className="page-main">
      <div className="container">
        <div className="dashboard-header">
          <div>
            <div className="dashboard-eyebrow">Operations</div>
            <h1 className="page-title">Staff Dashboard</h1>
            <p className="dashboard-subtitle">
              Visitor operations, capacity monitoring, and AI demand planning.
            </p>
          </div>
          <UserButton />
        </div>

        <div className="dashboard-toolbar">
          <div>
            <label className="form-label" htmlFor="dashboard-date">Dashboard date</label>
            <input
              id="dashboard-date"
              className="form-input"
              type="date"
              value={date}
              onChange={(event) => {const next=event.target.value||getToday();if(next!==date){setDate(next);setSummaryResult(null);setForecastResult(null);}}}
            />
          </div>
          <div className="dashboard-toolbar__account">
            <span>
              {authState?.organization_role || 'Staff'} · {authState?.organization_slug || 'VenueDrishti'}
            </span>

          </div>
        </div>

        <StaffShortcuts role={role} />
        {!role&&!authError&&<p role="status">{authState?'Verified venue staff access required.':'Checking staff access…'}</p>}

        {authError ? <div className="alert alert--error">{authError}</div> : null}
        {dashboardError ? <div className="alert alert--error">{dashboardError}</div> : null}

        {loading && !dashboard ? (
          <div className="loading-state">
            <div className="loading-state__spinner" />
            <div className="loading-state__text">Loading dashboard…</div>
          </div>
        ) : dashboard ? (
          <>
            <section className="dashboard-metrics-grid">
              <MetricCard label="Bookings" value={dashboard.metrics.total_bookings} helper="All bookings for the selected date" />
              <MetricCard label="Booked visitors" value={dashboard.metrics.booked_visitors} helper="Non-cancelled visitor count" />
              <MetricCard label="Checked-in visitors" value={dashboard.metrics.current_crowd} helper="Checked-in visitor counts for selected date" />
              <MetricCard label="Completed visitors" value={dashboard.metrics.completed_visitors} helper="Visitors in completed bookings" />
              <MetricCard label="Active bookings" value={dashboard.metrics.active_bookings} helper="Non-cancelled bookings" />
              <MetricCard label="Cancelled bookings" value={dashboard.metrics.cancelled_bookings} helper="Cancelled on selected date" />
            </section>

            <OperationalAlerts summary={dashboard} predictions={predictions} pending={predictionLoading}
              date={date} today={getToday()} now={now}/>

            <section className="dashboard-section">
              <div className="dashboard-section__header">
                <div>
                  <h2 className="dashboard-section__title">Selected date slots</h2>
                  <p className="dashboard-section__subtitle">
                    Booked occupancy, live crowd, and AI visitor-flow prediction.
                  </p>
                </div>
              </div>

              {upcomingSlots.length ? (
                <div className="dashboard-slot-grid">
                  {upcomingSlots.map((slot) => {
                    const prediction = reviewedSlotForecast(predictions[slot.id],slot,date,now);
                    return (
                      <article className="dashboard-slot-card" key={slot.id}>
                        <div className="dashboard-slot-card__header">
                          <div>
                            <div className="dashboard-slot-card__time">
                              {formatTime(slot.start_time)} – {formatTime(slot.end_time)}
                            </div>
                            <div className="dashboard-slot-card__capacity">
                              Capacity {slot.capacity}
                            </div>
                          </div>
                          <span className={levelClass(slot.crowd_level)}>{slot.crowd_level}</span>
                        </div>

                        <div className="dashboard-slot-stats">
                          <div>
                            <span>Booked</span>
                            <strong>{slot.booked_visitors}</strong>
                            <small>{slot.booked_occupancy_percent.toFixed(1)}%</small>
                          </div>
                          <div>
                            <span>Live</span>
                            <strong>{slot.live_visitors}</strong>
                            <small>{slot.live_occupancy_percent.toFixed(1)}%</small>
                          </div>
                          <div className="dashboard-slot-stats__prediction">
                            <span>AI prediction</span>
                            <strong>{prediction ? prediction.predicted_visitors : '—'}</strong>
                            <small>
                              {prediction ? 'Reviewed predicted visitors' : predictionLoading ? 'Loading' : 'Unavailable'}
                            </small>
                            <em>
                              {prediction
                                ? `${prediction.predicted_occupancy_percent}% predicted occupancy`
                                : 'No reviewed forecast for this slot'}
                            </em>
                          </div>
                        </div>

                        <div className="dashboard-slot-bar">
                          <span style={{ width: `${Math.min(slot.live_occupancy_percent, 100)}%` }} />
                        </div>

                        <div className="dashboard-slot-footer">
                          <span>Status: {slot.status.replace('_', ' ')}</span>
                          <span>{slot.booked_occupancy_percent >= 80 ? 'Booking pressure high' : 'Below booking threshold'}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-state__text">No slots exist for {date}.</div>
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    </main>
  );
}
