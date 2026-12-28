import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { venuesApi } from '../api';
import { LoadingState, ErrorState, EmptyState } from '../components/ui/States';
import { venuePath } from '../utils/venueContext';
import { publishedVenues, venueLocation, venueLocations, filterVenues } from '../utils/venueDiscovery';

export function VenueResults({ venues }) {
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
  const [sort, setSort] = useState('name-asc');
  const locations = venueLocations(venues);
  const visible = filterVenues(venues, { query, location, sort });
  function reset() { setQuery(''); setLocation(''); setSort('name-asc'); }
  return <>
    <div className="card discovery-filters" role="search" aria-label="Filter venues">
      <label className="form-field discovery-search">
        <span className="form-label">Search venues</span>
        <input type="search" className="form-input" placeholder="Venue name, city or country" value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <label className="form-field">
        <span className="form-label">Location</span>
        <select className="form-select" value={location} onChange={event => setLocation(event.target.value)}>
          <option value="">All locations</option>
          {locations.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <label className="form-field">
        <span className="form-label">Sort by</span>
        <select className="form-select" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="name-asc">Name A–Z</option>
          <option value="name-desc">Name Z–A</option>
        </select>
      </label>
      <button type="button" className="btn btn--secondary" onClick={reset}
        disabled={!query && !location && sort === 'name-asc'}>Clear filters</button>
    </div>
    <p className="discovery-count" role="status" aria-live="polite">
      {visible.length} of {venues.length} {venues.length === 1 ? 'venue' : 'venues'}
    </p>
    {visible.length === 0 ? <EmptyState title="No matching venues" text="Try another search or clear the filters."
      action={<button type="button" className="btn btn--secondary" onClick={reset}>Clear filters</button>} /> :
      <div className="venue-grid">
        {visible.map(venue => <article className="card venue-card discovery-card" key={venue.slug}>
          <div>
            <h2 className="card__title">{venue.name}</h2>
            {venueLocation(venue) && <p className="muted">{venueLocation(venue)}</p>}
          </div>
          <Link className="btn btn--primary venue-card__action" to={venuePath(venue.slug)}>
            View slots and book <span aria-hidden="true">→</span>
          </Link>
        </article>)}
      </div>}
  </>;
}

export default function VenueDirectory() {
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    venuesApi.list(controller.signal)
      .then(res => { if (!controller.signal.aborted) setResult({ refresh, venues: publishedVenues(res.data) }); })
      .catch(err => { if (!controller.signal.aborted) setResult({ refresh, error: err.message }); });
    return () => controller.abort();
  }, [refresh]);
  const current = result?.refresh === refresh ? result : null;
  return <main className="page-main"><div className="container">
    <div className="page-header-section"><h1 className="page-title">Explore venues</h1>
      <p className="muted">Find a venue, check available visit times, and book your visit.</p></div>
    {!current ? <LoadingState text="Loading venues…" /> : current.error ? <ErrorState text={current.error} onRetry={() => setRefresh(n => n + 1)} /> :
      current.venues.length === 0 ? <EmptyState title="No venues available" text="Check back later." /> :
        <VenueResults key={refresh} venues={current.venues} />}
  </div></main>;
}
