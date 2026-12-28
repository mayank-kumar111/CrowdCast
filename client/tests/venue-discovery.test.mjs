import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { publishedVenues, isVenue, venueLocation, venueLocations, filterVenues,
  isBookableSlot, summarizeSlots, publishedSlots } from '../src/utils/venueDiscovery.js';

const venues = Object.freeze([
  Object.freeze({ slug: 'science-express', name: 'Science Express', city: 'Jaipur', country_code: 'IN' }),
  Object.freeze({ slug: 'discovery-centre', name: 'Découverte Centre', city: 'Delhi', country_code: 'IN' }),
  Object.freeze({ slug: 'other-museum', name: 'Museum', city: null, country_code: null }),
]);
const slot = (status, capacity, booked_count) => ({ status, capacity, booked_count });

test('published list validation fails closed on malformed or duplicate payloads', () => {
  assert.equal(publishedVenues(venues), venues);
  for (const data of [null, {}, [null], [{...venues[0], slug: '../admin'}],
    [{...venues[0], name: ' '}], [venues[0], venues[0]]]) assert.throws(() => publishedVenues(data));
  assert.equal(isVenue({...venues[0], city: 1}), false);
});
test('search is case/accent-insensitive and matches terms across published fields only', () => {
  assert.deepEqual(filterVenues(venues, { query: '  JAIPUR science ' }), [venues[0]]);
  assert.deepEqual(filterVenues(venues, { query: 'decouverte delhi' }), [venues[1]]);
  assert.deepEqual(filterVenues(venues, { query: 'draft' }), []);
  assert.equal(venues[0].slug, 'science-express');
});
test('exact location filter combines with search and reversible sorting; missing location not invented', () => {
  assert.deepEqual(venueLocations(venues), ['Delhi, IN', 'Jaipur, IN']);
  assert.equal(venueLocation(venues[2]), '');
  assert.deepEqual(filterVenues(venues, { query: 'science', location: 'Delhi, IN' }), []);
  assert.deepEqual(filterVenues(venues, { location: 'Jaipur, IN' }), [venues[0]]);
  assert.deepEqual(filterVenues(venues, { sort: 'name-desc' }), [...filterVenues(venues)].reverse());
});
test('malformed slot responses are rejected before rendering capacity cards', () => {
  const valid = {...slot('available', 20, 4), id: 1, start_time:'10:00', end_time:'11:00'};
  assert.deepEqual(publishedSlots([valid]), [valid]);
  for (const data of [null, [null], [valid, valid], [{...valid, capacity:0}],
    [{...valid, start_time:10}], [{...valid, status:'unknown'}]])
    assert.throws(() => publishedSlots(data));
});
test('open seat totals exclude full/closed slots even with nominal free capacity', () => {
  const slots = [slot('available', 50, 10), slot('almost_full', 10, 9), slot('full', 20, 20), slot('closed', 50, 0)];
  assert.deepEqual(summarizeSlots(slots), {total:4, open:2, remaining:41});
  assert.equal(isBookableSlot(slots[3]), false);
  assert.equal(isBookableSlot(slot('full', 10, 0)), false);
});
test('malformed or inconsistent open counts fail closed instead of presenting misleading totals', () => {
  for (const value of [slot('available', '50', 10), slot('available', 0, 0),
    slot('almost_full', 10, -1), slot('available', 5, 5), slot('available', 4, 8)]) {
    assert.equal(isBookableSlot(value), false);
    assert.deepEqual(summarizeSlots([value]), {total:1, open:null, remaining:null});
  }
  assert.deepEqual(summarizeSlots([]), {total:0,open:0,remaining:0});
});

let server, VenueResults, VenueHeader;
before(async () => {
  server = await createServer({ configFile:false, appType:'custom', esbuild:{jsx:'automatic'},
    server:{middlewareMode:true,hmr:false,ws:false,watch:null} });
  ({ VenueResults } = await server.ssrLoadModule('/src/pages/VenueDirectory.jsx'));
  ({ VenueHeader } = await server.ssrLoadModule('/src/pages/VenueLayout.jsx'));
});
after(async () => { await server?.close(); });
function render(Component, props) {
  return renderToStaticMarkup(h(MemoryRouter, {initialEntries:['/venues/science-express']}, h(Component, props)));
}
test('directory renders labeled controls, count and only fixture venue links', () => {
  const html = render(VenueResults, {venues});
  assert.match(html, /Search venues/);
  assert.match(html, /All locations/);
  assert.match(html, /3 of 3 venues/);
  assert.match(html, /href="\/venues\/science-express"/);
  assert.match(html, /href="\/venues\/discovery-centre"/);
  assert.doesNotMatch(html, /href="\/venues\/unpublished"/);
});
test('venue detail links remain scoped to the selected published slug', () => {
  const html = render(VenueHeader, {venue:venues[0]});
  assert.match(html, /Jaipur, IN/);
  for (const suffix of ['', '/register', '/school-register', '/my-booking'])
    assert.ok(html.includes(`href="/venues/science-express${suffix}"`));
  assert.doesNotMatch(html, /href="\/register"/);
});
