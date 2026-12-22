import { useEffect, useState } from 'react';
import { Link, Outlet, useParams } from 'react-router-dom';
import { venuesApi } from '../api';
import { LoadingState, ErrorState } from '../components/ui/States';
import { VenueContext, venuePath } from '../utils/venueContext';

export default function VenueLayout() {
  const { slug } = useParams();
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    venuesApi.get(slug, controller.signal)
      .then(res => { if (!controller.signal.aborted) setResult({ slug, refresh, venue: res.data }); })
      .catch(err => { if (!controller.signal.aborted) setResult({ slug, refresh, error: err.message }); });
    return () => controller.abort();
  }, [slug, refresh]);
  const current = result?.slug === slug && result.refresh === refresh ? result : null;
  if (!current || current.error) return <main className="page-main"><div className="container">
    {!current ? <LoadingState text="Loading venue…" /> : <ErrorState text={current.error} onRetry={() => setRefresh(n => n + 1)} />}
    <Link to="/venues">Back to venues</Link>
  </div></main>;
  return <VenueContext.Provider value={current.venue}>
    <div className="container" style={{ paddingTop: 'var(--space-4)' }}>
      <Link to="/venues">All venues</Link>
      <h2>{current.venue.name}</h2>
      <nav aria-label="Venue bookings" style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        {[['', 'Available slots'], ['/register', 'Individual booking'], ['/school-register', 'School booking'], ['/my-booking', 'Manage booking']].map(([path, label]) =>
          <Link className="btn btn--secondary btn--sm" key={path} to={venuePath(slug, path)}>{label}</Link>)}
      </nav>
    </div>
    <Outlet key={slug} />
  </VenueContext.Provider>;
}
