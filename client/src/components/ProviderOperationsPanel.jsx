import { useEffect, useRef, useState } from 'react';
import { usePlatformAccess } from './auth/platformAccessContext';
import Alert from './ui/Alert';
import { FormField, TextInput } from './ui/FormField';

const LABELS={organization:'Organization',admin_invitation:'Initial administrator',staff_invitation:'Staff invitation'};
const describe = response => {
  const row=response.data;
  if(row.status!=='succeeded'||row.revoke_state==='needs_review'||row.revoke_state==='started') return 'Operation recorded; check its status. No automatic retry.';
  return 'Provider status recorded: '+(row.provider_state || 'organization reserved')+'. Venue remains inactive.';
};

export default function ProviderOperationsPanel({location,enabled,busy,act}) {
  const {api,invalidate}=usePlatformAccess();
  const [page,setPage]=useState(1);
  const [result,setResult]=useState(null);
  const [email,setEmail]=useState('');
  const [consent,setConsent]=useState(false);
  const [reconcileIds,setReconcileIds]=useState({});
  const accessRef=useRef(invalidate);
  useEffect(()=>{accessRef.current=invalidate;},[invalidate]);
  useEffect(()=>{
    const c=new AbortController();
    api.providerOperations(location.id,{page,limit:15},c.signal).then(response=>{
      if(!c.signal.aborted) setResult({page,data:response.data,eligibility:response.eligibility,pagination:response.pagination});
    }).catch(err=>{
      if(c.signal.aborted) return;
      if(err.status===401||err.status===403) accessRef.current();
      else setResult({page,error:err.message});
    });
    return ()=>c.abort();
  },[api,location.id,page]);
  const current=result?.page===page?result:null;
  const flags=current?.eligibility;
  const suspended=Boolean(location.onboarding_suspended_at);
  const unavailable=busy||!current||!enabled||!flags;
  const writeDisabled=unavailable||!consent||suspended;
  return <section className="card platform-panel">
    <h2>Controlled Clerk operations</h2>
    <Alert type={enabled?'warning':'info'}>{enabled?
      'Test-instance operations are enabled. Confirm each provider write. Invitations may send a real test email; venue access remains inactive.':
      'Provider writes are disabled. Existing operation records remain available. Enabling requires an approved staging configuration and enforced tenant authorization.'}</Alert>
    {current?.error&&<Alert type="error">{current.error}</Alert>}
    {!current&&<p role="status">Loading operation history…</p>}
    {enabled&&<label className="platform-secondary"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> I authorize this specific test-instance provider write.</label>}
    {!location.organization_candidate_id&&!flags?.organization_claimed&&<button className="btn btn--primary" disabled={writeDisabled}
      onClick={()=>act(signal=>api.provision(location.id,signal),describe,()=>setConsent(false))}>Create test organization</button>}
    {location.organization_candidate_id&&!flags?.owned_candidate&&<p>Existing read-only candidates cannot receive invitations here. Provider ownership must be verified through this provisioning workflow.</p>}
    {flags?.owned_candidate&&<form className="platform-form" onSubmit={e=>{e.preventDefault();
      const role=flags.admin_claimed?'staff':'admin';
      act(signal=>api.invite(location.id,role,email,signal),describe,()=>{setEmail('');setConsent(false);});
    }}>
      <FormField label={flags.admin_claimed?'Staff test email':'Initial venue administrator test email'} id="provider-email" required>
        <TextInput id="provider-email" type="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/>
      </FormField>
      {flags.admin_claimed&&!flags.admin_accepted&&<p>Check the administrator invitation status after acceptance before inviting staff.</p>}
      <button className="btn btn--primary" disabled={writeDisabled||(flags.admin_claimed&&!flags.admin_accepted)}>
        {flags.admin_claimed?'Send staff test invitation':'Send administrator test invitation'}
      </button>
    </form>}
    <div className="table-wrapper"><table className="data-table"><thead><tr><th>Operation</th><th>State</th><th>Provider record</th><th>Actions</th></tr></thead>
      <tbody>{current?.data?.map(row=><tr key={row.id}>
        <td>{LABELS[row.kind]}<small className="platform-secondary">{new Date(row.created_at).toLocaleString('en-IN')}</small><small className="platform-id">{row.id}</small></td>
        <td>{row.status}{row.provider_state?' · '+row.provider_state:''}{row.revoke_state?' · revocation '+row.revoke_state:''}</td>
        <td className="platform-id">{row.provider_id||'Not confirmed'}</td>
        <td><div className="platform-actions">
          {row.kind!=='organization'&&!row.provider_id&&<TextInput aria-label="Provider invitation ID for reconciliation" placeholder="orginv_…" value={reconcileIds[row.id]||''} maxLength={255}
            onChange={e=>setReconcileIds(old=>({...old,[row.id]:e.target.value}))}/>}
          <button className="btn btn--secondary" disabled={unavailable||(row.kind!=='organization'&&!row.provider_id&&!reconcileIds[row.id])}
            onClick={()=>act(signal=>api.reconcile(location.id,row.id,reconcileIds[row.id],signal),describe)}>
            {row.status==='succeeded'?'Check status':'Reconcile (read only)'}</button>
          {row.kind!=='organization'&&row.status==='succeeded'&&row.provider_state==='pending'&&!row.revoke_state&&
            <button className="btn btn--secondary" disabled={unavailable||!consent}
              onClick={()=>act(signal=>api.revoke(location.id,row.id,signal),describe,()=>setConsent(false))}>Revoke test invitation</button>}
        </div></td>
      </tr>)}
      {current?.data?.length===0&&<tr><td colSpan={4}>No provider operations yet.</td></tr>}</tbody></table></div>
    <div className="platform-pager"><button className="btn btn--secondary" disabled={busy||page===1} onClick={()=>setPage(n=>n-1)}>Previous</button>
      <span>Page {page}</span><button className="btn btn--secondary" disabled={busy||!current?.pagination?.hasNext} onClick={()=>setPage(n=>n+1)}>Next</button></div>
    <p className="platform-secondary">Uncertain outcomes must be reconciled against the original provider record. No automatic resend or replacement is available.</p>
  </section>;
}
