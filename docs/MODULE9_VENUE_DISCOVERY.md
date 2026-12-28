# Module 9 — Smart venue discovery

## Scope

- Search the existing published list by venue name, city or country, with
  case/accent-insensitive terms; exact location filter, name sorting, reset,
  visible result count and distinct empty, error and loading states.
- Venue details retain contextual navigation for availability, individual
  and school booking, and booking management. Reject a mismatched venue
  response and cancel outdated requests.
- Date-specific slot browser displays listed slots, bookable slots and
  remaining seats in open slots, with an open-only filter. Closed/full
  slots do not contribute to availability; malformed responses fail closed.
  Booking capacity is not live attendance, crowd density or a prediction.

Only existing published public API fields are used. Unknown or unpublished
venues are not manufactured; draft/suspended venue discovery stays blocked
by the existing backend publication gates. No server, migration, RLS,
role, credential, notification, ML, provider or deployment change. No new
dependencies, external visual services or fake venues.

## Verification

Frontend snapshot: 11 UI tests passed (8 new, 3 existing), production
build passed; lint retained 9 historical warnings and zero errors.
Rendered markup verifies controls and venue-scoped links; pure tests
cover filters, invalid responses and slot calculations. Actual browser
interaction and responsive visual checks remain pending (Chromium
unavailable in the scratch environment); no full local regression
performed for this increment.

From the client directory on Windows, run `npm run test:ui`,
`npm run lint` and `npm run build`. With the existing local/synthetic
backend and frontend, open Explore Venues, search/filter/reset, select a
published venue, check scoped booking links, choose a date and toggle
open-only slots. Check loading, empty/error states and keyboard/mobile
navigation; do not publish or activate new venues for visual testing.

Next: confirm PR CI and local browser behavior. Further local/synthetic
UX or forecasting work may proceed independently from the unresolved
7E.12.11 hosted release gates. Do not expose staff-only forecasts publicly
without a separately reviewed safe public contract.
