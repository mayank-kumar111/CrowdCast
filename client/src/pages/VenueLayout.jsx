import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router-dom';
import { venuesApi } from '../api';
import { LoadingState, ErrorState } from '../components/ui/States';
import { VenueContext, venuePath } from '../utils/venueContext';
import { isVenue, venueLocation } from '../utils/venueDiscovery';

export function VenueHeader({ venue }) {
  return <div className="container venue-detail">
    <nav aria-label="Breadcrumb" className="venue-breadcrumb">
      <Link to="/venues">Explore venues</Link><span aria-hidden="true">/</span>
      <span aria-current="page">{venue.name}</span>
    </nav>
    <section className="venue-detail__panel" aria-label="Venue information">
      <div>
        <h2>{venue.name}</h2>
        {venueLocation(venue) && <p>{venueLocation(venue)}</p>}
      </div>
      <Link className="btn hero-primary" to={venuePath(venue.slug, '/register')}>Book a visit <span aria-hidden="true">→</span></Link>
    </section>
    <nav aria-label="Venue bookings" className="venue-tabs">
      {[['', 'Available slots'], ['/register', 'Individual booking'], ['/school-register', 'School booking'], ['/my-booking', 'Manage booking']].map(([path, label]) =>
        <NavLink end key={path} className={({isActive}) => `venue-tab ${isActive ? 'active' : ''}`} to={venuePath(venue.slug, path)}>{label}</NavLink>)}
    </nav>
  </div>;
}

export default function VenueLayout() {
  const { slug } = useParams();
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    venuesApi.get(slug, controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        if (!isVenue(res.data) || res.data.slug !== slug) throw new Error('Venue information is unavailable. Please try again.');
        setResult({ slug, refresh, venue: res.data });
      })
      .catch(err => { if (!controller.signal.aborted) setResult({ slug, refresh, error: err.message }); });
    return () => controller.abort();
  }, [slug, refresh]);
  const current = result?.slug === slug && result.refresh === refresh ? result : null;
  if (!current || current.error) return <main className="page-main"><div className="container">
    {!current ? <LoadingState text="Loading venue…" /> : <ErrorState text={current.error} onRetry={() => setRefresh(n => n + 1)} />}
    <Link to="/venues">Back to venues</Link>
  </div></main>;
  return <VenueContext.Provider value={current.venue}>
    <VenueHeader venue={current.venue} />
    <Outlet key={slug} />
  </VenueContext.Provider>;
}
