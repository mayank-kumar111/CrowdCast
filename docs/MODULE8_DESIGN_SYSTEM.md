# Module 8 — CrowdCast design system and visitor experience

## First coherent visual release

CrowdCast is the product brand and Science Express remains the existing
legacy venue. Keep every route, public venue publication rule, booking
validation, scanner operation and auth boundary intact. This is presentation
work only; no production RLS, runtime credential, delivery or tenant switch.

- Consistent cool slate/teal visual tokens, surface cards, typography
  and responsive controls. System fonts avoid external font calls.
- Responsive shared navigation at 1160px, keyboard-accessible native
  staff disclosure, Escape handling and skip-to-content link. All legacy
  public and staff destinations remain reachable. Platform link is shown
  only for the existing allowlisted access state; backend/auth guards are
  unchanged.
- Original Science Express visitor home with clear venue and availability
  links, visit facts, individual, school and booking-management choices.
  Venue directory continues to render actual published API results only.
- Shared form, slot, analytics, staff/dashboard card and table treatment;
  status meanings and actual data unchanged. Reduced-motion and print
  styles retained. No new dependencies or external visual requests.

## Verification

In the frontend snapshot (base matches the merged repository source):
three rendered-markup tests, lint (9 historical warnings, 0 errors) and
production build passed. Browser smoke could not run because this
environment's Chromium binary was missing. No claim of pixel-level or
interactive browser verification. CI adds these three fast tests within the
existing frontend job rather than creating another job.

Local Windows: run from the client folder `npm run test:ui`,
`npm run lint` and `npm run build`. Start the local frontend and use
only a local/synthetic backend for interaction testing:

- Desktop, tablet and mobile (320/390/768/1024/1440 px): check no page
  overflow, all menu links, Escape behavior, keyboard skip link and focus.
- Explore venues, select a venue, inspect the available-slot screen and
  confirm contextual call-to-action paths. Test error/empty/loading states.
- Individual/school form, booking lookup and ticket print using disposable
  synthetic fixtures; never submit real bookings solely for visual testing.
- Legacy scoped staff, analytics, predictions, scanner and platform
  authorization using the existing approved local test identities; do not
  expose restricted pages or invent analytics. Check table scrolling,
  date filters, chart labels, status and text contrast, reduce-motion mode.

## Next

Complete user browser feedback and refine smaller screens and operational
dashboard density. Continue Module 9 public venue experience only within
existing publication gates. Hosted runtime remains explicitly blocked
by [7E.12.11](MODULE7E12_11_PROVIDER_RISK_DECISION.md); these UI changes
do not authorize deployment or tenant activation.
