# Module 14 — PWA and mobile experience

## Scope
- Existing VenueDrishti identity, routes, responsive header and staff authorization
  are retained. The manifest uses 192/512 PNG renderings of the existing favicon;
  standalone entry is the public home page. No new packages.
- Production builds register a same-origin service worker only in secure contexts.
  The install button appears only when the browser offers an install prompt.
  Browser connectivity events indicate possible offline status, not API health.
- The scanner layout stacks on narrow screens, with larger input/action targets.
  QR tickets use a larger code and four-module quiet zone; actions stack on mobile.
  Known offline scan submissions are rejected before calling the existing API.
- The only worker cache entry is the static offline document. Navigation uses
  network-first, no-store fetches; the generic document is returned on network
  failure, not HTTP 4xx/5xx. API, foreign-origin, asset and non-GET requests bypass
  the worker. No cached app shell, auth tokens, tickets, attendance, forecasts,
  mutation queue, background sync, or fabricated offline success.
- Cache cleanup is restricted to the app's offline cache prefix. The worker does
  not force an update or reload an in-progress booking. Normal auth and server
  verification remain authoritative; browser connectivity cannot guarantee success.

## Local verification
From repository root:
```powershell
npm --prefix client run test:ui
npm --prefix client run lint
npm --prefix client run build
npm --prefix client run preview -- --host 127.0.0.1
```
Use the existing approved local API configuration at build time. Preview on
localhost (or HTTPS); dev mode does not install the worker. In a disposable
browser profile, open the preview URL and check Application > Manifest and
Service Workers. Reload once after activation; switch offline, navigate to a
ticket or staff route and confirm the generic unavailable page. Cache Storage
must contain only /offline.html. Restore network and reload. Check mobile width
320–390px, touch controls, QR readability and camera/manual entry with only
synthetic local data. Install via browser UI if supported; iOS installation is
browser-managed. Remove the worker/profile after testing to avoid affecting
other local work.

## Evidence and release gates
60 UI tests passed (8 new, including mocked worker install, fallback, bypass,
cache cleanup, registration guard, manifest/icon checks, responsive wiring).
Production build passed; lint has 6 existing warnings and zero errors.
The local Chromium launch failed because the executable is missing; actual
browser installation, camera and mobile layout remain unverified. Full local
database/ML regression and PR CI remain pending. No cloud changes, migration,
credential enablement, production RLS, tenant activation, deployment or merge.
