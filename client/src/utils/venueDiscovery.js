// Only filter data already returned by the published venue API.
// These helpers do not authorize publication or booking.
const clean = value => typeof value === 'string' ? value.trim() : '';
const fold = value => clean(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isVenue(value) {
  return Boolean(value && typeof value.slug === 'string' && value.slug.length <= 80 &&
    slugPattern.test(value.slug) && clean(value.name) &&
    [value.city, value.country_code].every(field => field == null || typeof field === 'string'));
}

export function publishedVenues(data) {
  if (!Array.isArray(data) || !data.every(isVenue) ||
      new Set(data.map(venue => venue.slug)).size !== data.length) {
    throw new Error('Venue information is unavailable. Please try again.');
  }
  return data;
}

export function venueLocation(venue) {
  return [clean(venue.city), clean(venue.country_code)].filter(Boolean).join(', ');
}

export function venueLocations(venues) {
  return [...new Set(venues.map(venueLocation).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
}

export function filterVenues(venues, { query = '', location = '', sort = 'name-asc' } = {}) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  return venues.filter(venue => {
    if (location && venueLocation(venue) !== location) return false;
    const searchable = fold([venue.name, venue.city, venue.country_code].filter(Boolean).join(' '));
    return terms.every(term => searchable.includes(term));
  }).sort((a, b) => (sort === 'name-desc' ? -1 : 1) *
    (a.name.localeCompare(b.name, 'en') || a.slug.localeCompare(b.slug, 'en')));
}

export function publishedSlots(data) {
  if (!Array.isArray(data) || !data.every(slot => slot &&
      Number.isSafeInteger(slot.id) && slot.id > 0 &&
      ['available', 'almost_full', 'full', 'closed'].includes(slot.status) &&
      Number.isSafeInteger(slot.capacity) && slot.capacity > 0 &&
      Number.isSafeInteger(slot.booked_count) && slot.booked_count >= 0 &&
      slot.booked_count <= slot.capacity &&
      typeof slot.start_time === 'string' && typeof slot.end_time === 'string') ||
      new Set(data.map(slot => slot.id)).size !== data.length) {
    throw new Error('Slot information is unavailable. Please try again.');
  }
  return data;
}

export function isBookableSlot(slot) {
  return Boolean(slot && ['available', 'almost_full'].includes(slot.status) &&
    Number.isSafeInteger(slot.capacity) && slot.capacity > 0 &&
    Number.isSafeInteger(slot.booked_count) && slot.booked_count >= 0 &&
    slot.booked_count < slot.capacity);
}

export function summarizeSlots(slots) {
  const bookable = slots.filter(isBookableSlot);
  const seats = bookable.reduce((sum, slot) => sum + slot.capacity - slot.booked_count, 0);
  // Never present a partial total if an allegedly open slot contains invalid
  // counts. A closed/full slot remains excluded even if it has free capacity.
  const inconsistent = slots.some(slot => ['available', 'almost_full'].includes(slot?.status) && !isBookableSlot(slot));
  return {
    total: slots.length,
    open: inconsistent ? null : bookable.length,
    remaining: inconsistent || !Number.isSafeInteger(seats) ? null : seats,
  };
}
