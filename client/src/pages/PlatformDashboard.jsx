import { useEffect, useRef, useState } from 'react';
import { usePlatformAccess } from '../components/auth/platformAccessContext';
import Alert from '../components/ui/Alert';
import ProviderOperationsPanel from '../components/ProviderOperationsPanel';
import { FormField, TextInput, SelectInput } from '../components/ui/FormField';
import '../styles/platform.css';

const EMPTY = { name: '', slug: '', city: '', countryCode: 'IN' };
const FILTERS = [['', 'All locations'], ['legacy', 'Legacy'], ['draft', 'Awaiting verification'], ['verified', 'Verified candidate'], ['suspended', 'Suspended onboarding']];
const EVENTS = { draft_created: 'Draft created', organization_verified: 'Organization verified', onboarding_suspended: 'Onboarding suspended',
  onboarding_resumed: 'Onboarding resumed', staff_invitation_previewed: 'Staff invitation previewed',
  provider_operation_started:'Provider operation started',provider_operation_succeeded:'Provider operation confirmed',
  provider_operation_needs_review:'Provider operation needs review',provider_operation_reconciled:'Provider operation reconciled',
  invitation_revocation_started:'Invitation revocation started',invitation_revoked:'Invitation revoked',
  invitation_revocation_needs_review:'Revocation needs review',invitation_status_checked:'Invitation status checked' };
const dateTime = value => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString('en-IN') : '—';

function Metric({ label, value, detail }) {
  return <section className="analytics-metric"><div className="analytics-metric__label">{label}</div>
    <div className="analytics-metric__value">{value ?? '—'}</div><div className="analytics-metric__helper">{detail}</div></section>;
}

function Pager({ page, hasNext, change, busy, label }) {
  return <div className="platform-pager" aria-label={label}>
    <button className="btn btn--secondary" disabled={busy || page === 1} onClick={() => change(page - 1)}>Previous</button>
    <span>Page {page}</span>
    <button className="btn btn--secondary" disabled={busy || !hasNext} onClick={() => change(page + 1)}>Next</button>
  </div>;
}

export default function PlatformDashboard() {
  const { api, invalidate } = usePlatformAccess();
  const [form, setForm] = useState(EMPTY);
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [result, setResult] = useState(null);
  const [actionError, setActionError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const viewKey = JSON.stringify([page, state, auditPage, version]);
  const current = result?.key === viewKey ? result : null;
  const data = current?.data || null;
  const loading = !current;
  const actionRef = useRef(null);
  const accessRef = useRef(invalidate);
  useEffect(() => { accessRef.current = invalidate; }, [invalidate]);
  useEffect(() => () => actionRef.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      api.summary(controller.signal),
      api.readiness(controller.signal),
      api.locations({ page, limit: 15, ...(state ? { state } : {}) }, controller.signal),
      api.audit({ page: auditPage, limit: 10 }, controller.signal),
    ]).then(([summary, readiness, locations, audit]) => {
      if (!controller.signal.aborted) setResult({ key: viewKey, data: { summary: summary.data, readiness: readiness.data, rows: locations.data, pagination: locations.pagination,
        events: audit.data, auditPagination: audit.pagination } });
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (err.status === 401 || err.status === 403) accessRef.current();
      else setResult({ key: viewKey, error: err.message });
    });
    return () => controller.abort();
  }, [api, page, state, auditPage, viewKey]);

  const location = data?.rows.find(row => row.id === selected);
  const disabled = loading || busy || !data;
  async function act(work, success, after) {
    if (actionRef.current || disabled) return;
    const controller = new AbortController();
    actionRef.current = controller;
    setBusy(true);
    setMessage('');
    setActionError('');
    try {
      const response=await work(controller.signal);
      if (controller.signal.aborted) return;
      setMessage(typeof success==='function'?success(response):success);
      after?.();
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err.status === 401 || err.status === 403) accessRef.current();
        else setActionError(err.message);
      }
    } finally {
      if (!controller.signal.aborted) {
        actionRef.current = null;
        setBusy(false);
        setAuditPage(1);
        setVersion(n => n + 1);
      }
    }
  }
  function field(key) {
    return { value: form[key], onChange: e => setForm(old => ({ ...old, [key]: e.target.value })) };
  }

  return <main className="page-main"><div className="container platform-dashboard">
    <header className="dashboard-header"><div><h1 className="page-title">Platform administration</h1>
      <p className="dashboard-subtitle">Manage venue registrations and organization onboarding.</p></div>
      <button className="btn btn--secondary" disabled={loading || busy} onClick={() => setVersion(n => n + 1)}>Refresh</button>
    </header>
    <section className="analytics-metrics-grid" aria-label="Platform overview">
      <Metric label="All locations" value={data?.summary.total} detail="Registry entries"/>
      <Metric label="Draft venues" value={data?.summary.drafts} detail="Not operational"/>
      <Metric label="Verified candidates" value={data?.summary.verified} detail="Awaiting release approval"/>
      <Metric label="Suspended" value={data?.summary.suspended} detail="Onboarding paused"/>
    </section>
    <Alert type="info">New venues remain inactive. Organization candidates do not grant operational access. Test-instance provider operations require separate authorization.</Alert>
    {current?.error && <Alert type="error">{current.error}</Alert>}
    {actionError && <Alert type="error">{actionError}</Alert>}
    {message && <Alert type="success">{message}</Alert>}
    {loading && <p role="status">Loading platform records…</p>}
    <div className="platform-columns">
      <section className="card platform-panel">
        <h2>Location registry</h2>
        <FormField label="Onboarding state" id="platform-filter"><SelectInput id="platform-filter" value={state} disabled={busy} onChange={e => { setState(e.target.value); setPage(1); setSelected(''); }}>
          {FILTERS.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</SelectInput></FormField>
        <div className="table-wrapper"><table className="data-table"><thead><tr><th>Location</th><th>Onboarding</th><th>Created</th><th>Manage</th></tr></thead>
          <tbody>{data?.rows.map(row => <tr key={row.id}><td><strong>{row.name}</strong><small className="platform-secondary">{row.city || '—'} {row.country_code || ''} · {row.slug}</small></td>
            <td><span className={'badge badge--' + (row.onboarding_state === 'suspended' ? 'closed' : row.onboarding_state === 'verified' ? 'confirmed' : 'pending')}>{row.onboarding_state}</span></td>
            <td>{dateTime(row.created_at)}</td><td>{row.status === 'draft' ? <button className="btn btn--secondary" disabled={disabled} onClick={() => { setSelected(row.id); setOrganizationId(''); }}>Manage</button> : 'Legacy only'}</td></tr>)}
            {!loading && data && !data.rows.length && <tr><td colSpan={4}>No matching locations.</td></tr>}</tbody></table></div>
        <Pager label="Location pages" page={page} hasNext={data?.pagination.hasNext} busy={disabled} change={value => { setPage(value); setSelected(''); }}/>
      </section>
      <section className="card platform-panel">
        <h2>Register a draft venue</h2>
        <form className="platform-form" onSubmit={e => { e.preventDefault(); act(signal => api.create(form,signal),'Draft venue created.', () => {setForm(EMPTY); setState(''); setPage(1);}); }}>
          <FormField label="Venue name" id="venue-name" required><TextInput id="venue-name" required maxLength={160} {...field('name')}/></FormField>
          <FormField label="URL slug" id="venue-slug" required hint="Lowercase letters, numbers and hyphens."><TextInput id="venue-slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" required maxLength={80} {...field('slug')}/></FormField>
          <FormField label="City" id="venue-city" required><TextInput id="venue-city" required maxLength={100} {...field('city')}/></FormField>
          <FormField label="Country code" id="venue-country" required><TextInput id="venue-country" required pattern="[A-Z]{2}" maxLength={2} {...field('countryCode')}/></FormField>
          <button className="btn btn--primary" disabled={disabled}>Create draft</button>
        </form>
      </section>
    </div>
    {location && <section className="card platform-panel"><div className="platform-section-title"><h2>Onboarding · {location.name}</h2><button className="btn btn--secondary" disabled={busy} onClick={() => setSelected('')}>Close</button></div>
      {location.organization_candidate_id ? <p>Candidate: <strong className="platform-id">{location.organization_candidate_id}</strong> · Verified {dateTime(location.organization_verified_at)}</p>
        : <form className="platform-form" onSubmit={e => {e.preventDefault(); act(signal => api.verify(location.id, organizationId, signal),'Organization candidate verified.');}}>
          <FormField label="Existing Clerk organization ID" id="candidate" required hint={data.summary.verification_enabled ? 'Read-only verification; no operational binding.' : 'Read-only provider verification is disabled on the server.'}>
            <TextInput id="candidate" value={organizationId} onChange={e=>setOrganizationId(e.target.value)} required pattern="org_[A-Za-z0-9_\x2D]+" maxLength={255}/>
          </FormField><button className="btn btn--primary" disabled={disabled || Boolean(location.onboarding_suspended_at) || !data.summary.verification_enabled}>Verify candidate</button>
        </form>}
      <div className="platform-actions">
        {location.onboarding_suspended_at ? <button className="btn btn--secondary" disabled={disabled} onClick={()=>act(signal=>api.resume(location.id,signal),'Onboarding resumed; venue remains inactive.')}>Resume onboarding</button>
          : <button className="btn btn--secondary" disabled={disabled} onClick={()=>act(signal=>api.suspend(location.id,signal),'Onboarding suspended.')}>Suspend onboarding</button>}
        <button className="btn btn--secondary" disabled={disabled || !location.organization_candidate_id || Boolean(location.onboarding_suspended_at)}
          onClick={()=>act(signal=>api.preview(location.id,signal),'Staff invitation preview: org:member. Delivery is disabled; no invitation sent.')}>Preview staff invitation</button>
      </div>
    </section>}
    {data?.readiness && <section className="platform-panel">
      <h2>Activation readiness</h2>
      <Alert type="warning">Activation blocked. This report is read-only.</Alert>
      <ul>{Object.entries(data.readiness.checks).map(([key, passed]) =>
        <li key={key}>{passed ? 'Pass' : 'Check required'} — {key.replaceAll('_', ' ')}</li>)}</ul>
      {data.readiness.release_evidence && <>
        <h3>Evidence still required</h3>
        <ul>{Object.entries(data.readiness.release_evidence).map(([key, state]) =>
          <li key={key}>{key.replaceAll('_', ' ')} — {state.replaceAll('_', ' ')}</li>)}</ul>
      </>}
      <h3>Release gates</h3>
      <ul>{data.readiness.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>
    </section>}
    {location && <ProviderOperationsPanel key={location.id} location={location} enabled={data.summary.provider_operations_enabled} busy={busy} act={act}/>}
    <section className="card platform-panel"><h2>Platform audit history</h2><div className="table-wrapper"><table className="data-table">
      <thead><tr><th>Event</th><th>Location</th><th>Actor</th><th>Time</th></tr></thead><tbody>{data?.events.map(event=><tr key={event.id}>
        <td>{EVENTS[event.action] || event.action}</td><td>{event.slug}</td><td className="platform-id">{event.actor_clerk_user_id}</td><td>{dateTime(event.created_at)}</td></tr>)}
      {!loading && data && !data.events.length && <tr><td colSpan={4}>No audit events yet.</td></tr>}</tbody></table></div>
      <Pager label="Audit pages" page={auditPage} hasNext={data?.auditPagination.hasNext} busy={disabled} change={setAuditPage}/></section>
  </div></main>;
}
