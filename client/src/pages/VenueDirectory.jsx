import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { venuesApi } from '../api';
import { LoadingState, ErrorState, EmptyState } from '../components/ui/States';
import { venuePath } from '../utils/venueContext';

export default function VenueDirectory() {
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    venuesApi.list(controller.signal)
      .then(res => { if (!controller.signal.aborted) setResult({ refresh, venues: res.data }); })
      .catch(err => { if (!controller.signal.aborted) setResult({ refresh, error: err.message }); });
    return () => controller.abort();
  }, [refresh]);
  const current = result?.refresh === refresh ? result : null;
  return <main className="page-main"><div className="container">
    <div className="page-header-section"><h1 className="page-title">Explore venues</h1><p className="muted">Choose a venue to view availability and book your visit.</p></div>
    {!current ? <LoadingState text="Loading venues…" /> : current.error ? <ErrorState text={current.error} onRetry={() => setRefresh(n => n + 1)} /> :
      current.venues.length === 0 ? <EmptyState title="No venues available" text="Check back later." /> :
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 'var(--space-4)' }}>
          {current.venues.map(venue => <article className="card" key={venue.slug}>
            <h2 className="card__title">{venue.name}</h2>
            {(venue.city || venue.country_code) && <p className="muted">{[venue.city, venue.country_code].filter(Boolean).join(', ')}</p>}
            <Link className="btn btn--primary" style={{ marginTop: 'var(--space-4)' }} to={venuePath(venue.slug)}>View slots and book</Link>
          </article>)}
        </div>}
  </div></main>;
}
