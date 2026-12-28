# VenueDrishti — AI-Powered Crowd Forecasting and Smart Venue Management Platform

VenueDrishti (formerly CrowdCast) is a full-stack visitor management and crowd-intelligence platform. Science Express remains the current legacy venue; multi-tenant hosted activation remains gated.

**Predict Crowds. Empower Venues.** See the [brand and migration plan](docs/VENUEDRISHTI_BRAND.md). The repository and operational identifiers still use CrowdCast intentionally.

It manages the visitor lifecycle from **slot booking and capacity control** through **QR ticketing, staff entry/exit tracking, live crowd monitoring, visitor-flow prediction, analytics, and asynchronous email notifications**.

> **Detailed engineering reference:** [CROWDCAST_ENGINEERING_DOCUMENTATION.md](./CROWDCAST_ENGINEERING_DOCUMENTATION.md)
> **Module 7 development:** [Multi-location architecture, API and migration plan](./docs/MODULE7_MULTI_TENANT_ARCHITECTURE.md). Platform foundation and legacy database scoping; multi-location operations remain disabled. [7B: database cutover and tenant context](./docs/MODULE7B_TENANT_DATABASE_ARCHITECTURE.md). [7C.1: slot and notification scope](./docs/MODULE7C_TENANT_API_SECURITY.md). [7C.2: booking and visitor isolation](./docs/MODULE7C2_BOOKING_VISITOR_ISOLATION.md). [7C.3: scanning, analytics and ML isolation](./docs/MODULE7C3_SCANNING_ANALYTICS_ML_ISOLATION.md). [7C.4: database integrity, worker and RLS readiness](./docs/MODULE7C4_TENANT_DATABASE_SECURITY.md).

## Product scope

| Role | Primary capabilities |
|---|---|
| Public visitor | Browse slots, register, manage bookings, retrieve tickets |
| Staff | Authenticate, scan tickets, record entry/exit, monitor crowd, view predictions |
| Admin | Staff capabilities + slot management, analytics, exports, notification monitoring API |

Booking types:

- Individual visitor
- School group

## Implemented modules

### Module 1 — Booking & Visitor Management

- Time-slot creation
- Individual and school-group registration
- Transaction-safe capacity validation
- Booking references and confirmation codes
- QR ticket generation
- Booking lookup, cancellation, and rescheduling

### Module 2 — Entry/Exit & Live Crowd Monitoring

- QR-camera and manual booking-reference scanning
- Entry/exit event recording
- Duplicate transition protection
- Live crowd totals and per-slot occupancy

### Module 3 — AI Visitor-Flow Prediction

- PostgreSQL dataset pipeline
- Observed-entry targets with explicit booking fallback
- Random Forest regression
- FastAPI prediction service
- Express-to-ML integration
- Staff prediction dashboard

The current model is an operational prototype. Statistical accuracy is not claimed while the observed attendance dataset remains small.

### Module 4 — Authentication, RBAC & API Security

- Clerk authentication
- Organization roles: org:member for staff and org:admin for admin
- Backend authorization middleware
- Arcjet request protection
- Helmet, CORS, and input validation

### Module 5 — Reports & Analytics

- Date-range analytics
- Utilization and attendance metrics
- Peak day and peak hour
- Daily trends and top slots
- Daily and slot CSV exports

### Module 6 — Notifications & Visitor Communication

Module 6 is merged to `main`.

- Booking confirmation, cancellation, and reschedule events
- PostgreSQL notification outbox
- Resend email integration
- Notification worker
- Dedicated production worker mode
- Bounded retry handling
- Provider message IDs
- Idempotency keys
- Admin notification API
- Admin notification requeue action

The real booking → outbox → worker → Resend → sent flow has been verified locally. The dedicated Admin Notification Monitoring UI is implemented and verified, including delivery statistics, status filtering, refresh behavior, delivery-log details, and a failed-notification requeue action.


### Notification worker deployment model

Backend request, error, and worker events are emitted as structured JSON with request correlation IDs and common service/environment fields. Sensitive fields and credential-like strings are redacted by the logger. The admin notification health endpoint returns action-oriented alert conditions for missing/stale worker heartbeats, repeated worker failures, large queued backlogs, and old queued notifications. Default thresholds are configurable with `NOTIFICATION_WORKER_STALE_AFTER_MS`, `NOTIFICATION_WORKER_FAILURE_ALERT_THRESHOLD`, `NOTIFICATION_QUEUE_ALERT_THRESHOLD`, and `NOTIFICATION_OLDEST_QUEUE_AGE_ALERT_MS`. These conditions are exposed by the API; outbound paging/email alert destinations and centralized log aggregation still require external monitoring configuration.

For local development, leaving `NOTIFICATION_WORKER_ENABLED` unset keeps the worker embedded in the API process. For a low-cost staging/demo deployment, set `NOTIFICATION_WORKER_ENABLED=true` on the existing API service so the API also processes the notification outbox; this avoids provisioning a separately billed Background Worker. The trade-off is that notification processing shares the API process's CPU/memory and lifecycle.

For a higher-isolation production deployment, set `NOTIFICATION_WORKER_ENABLED=false` on the API and run `npm run worker` as a separate Background Worker. That topology costs extra because Render Background Workers are not available on the Free plan. The ML service runs as a separate Python web service, while the React/Vite client is served as a Render Static Site. Services share the existing Neon PostgreSQL database.

## Architecture

~~~text
Visitor / Staff Browser
        |
        v
React 19 + Vite + React Router
        | Axios + Clerk Bearer token
        v
Express 5 API
  |       |       |
  |       |       +----> Arcjet
  |       +------------> Clerk + RBAC
  +--------------------> PostgreSQL / Neon
  +--------------------> FastAPI ML service
  +--------------------> Notification Worker -> Resend
~~~

Core architectural rules:

1. PostgreSQL is the operational source of truth.
2. Routes handle HTTP concerns; services own business logic.
3. Backend authorization is authoritative.
4. Booking capacity changes are transactional.
5. External providers are isolated behind integration boundaries.
6. Email delivery is asynchronous and retryable.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 8, React Router 7 |
| HTTP / API | Axios, Express 5 |
| QR | qrcode.react, @zxing/browser |
| Auth | Clerk |
| Database | PostgreSQL / Neon, pg |
| Security | Helmet, CORS, Arcjet |
| Email | Resend |
| Testing | Jest, Supertest |
| ML | Python, FastAPI, pandas, scikit-learn, joblib |

## Repository layout

~~~text
CrowdCast/
├── client/                  React frontend
├── server/                  Express backend
├── database/                PostgreSQL schema
├── ml/                      Python ML service
└── CROWDCAST_ENGINEERING_DOCUMENTATION.md
~~~

## Local development

### Backend

~~~powershell
cd server
npm install
npm run migrate
npm test
npm run dev
~~~

For local environments without Arcjet network access, set `ARCJET_ENABLED=false` in `server/.env` and restart the backend.

### Frontend

~~~powershell
cd client
npm install
npm run dev
~~~

### ML service

~~~powershell
cd D:\\Project\\CrowdCast
.\\ml\\.venv\\Scripts\\python.exe -m pip install -r .\\ml\\requirements.txt
.\\ml\\.venv\\Scripts\\python.exe -m ml.api
~~~

Health check:

~~~powershell
curl.exe http://127.0.0.1:8000/health
~~~

Default local services:

| Service | Default |
|---|---|
| React / Vite | http://localhost:5173 |
| Express API | http://localhost:5000 |
| ML FastAPI | http://127.0.0.1:8000 |

## API surface

### Public / booking

| Method | Route | Purpose |
|---|---|---|
| GET | /api/slots | Browse slots |
| GET | /api/slots/:id | View a slot |
| POST | /api/visitors | Register individual visitor |
| POST | /api/school-groups | Register school group |
| GET | /api/bookings/:ref | Lookup booking |
| PATCH | /api/bookings/:ref/cancel | Cancel booking |
| PATCH | /api/bookings/:ref/reschedule | Reschedule booking |
| GET | /api/tickets/:confirmationCode | Retrieve ticket |

### Staff

| Method | Route | Purpose |
|---|---|---|
| POST | /api/visit-events | Record entry/exit |
| GET | /api/visit-events/:ref | Visit history |
| GET | /api/visit-events/crowd | Live crowd |
| GET | /api/dashboard/summary | Staff dashboard |
| GET | /api/predictions/slots/:slotId | Slot prediction |

### Admin

| Method | Route | Purpose |
|---|---|---|
| POST | /api/slots | Create slot |
| PATCH | /api/slots/:id/status | Change slot status |
| GET | /api/analytics/summary | Analytics |
| GET | /api/notifications | Notification list |
| GET | /api/notifications/stats | Notification statistics |
| GET | /api/notifications/health | Notification operational health |
| POST | /api/notifications/:notificationId/requeue | Requeue a failed notification |

## Secure public booking management

Public visitors must not use a booking reference alone to view, cancel, or reschedule a booking. The booking confirmation and reschedule emails include a signed, time-limited management link. The client removes the token from the browser URL after reading it and holds it in memory only. Cancelling or rescheduling increments the booking's `management_version`, invalidating links issued for the previous version.

If a visitor no longer has the email link, they can enter their booking reference at `/my-booking` to request a new one. The API returns the same response for valid and invalid references and sends a link only to the email stored on an eligible booking. Repeated requests for the same booking are deduplicated for 15 minutes; global Arcjet request protection also applies.

### Required configuration

Set `BOOKING_MANAGEMENT_SECRET` to a stable random secret of at least 32 bytes in the API and notification-worker environments. For local development, generate one (for example, `openssl rand -base64 48`) and put it in `server/.env`. Never commit the secret. The Render Blueprint generates the API secret and passes the same value to the notification worker.

Apply database updates with `cd server && npm run migrate`. Migration `002_booking_management_version_and_link_requests.sql` adds the booking revision and allows secure-link request notifications.

## Database model

Core tables:

- slots
- visitors
- school_groups
- bookings
- visit_events
- notifications

Important invariants are enforced with PostgreSQL constraints and indexes, including unique slots, slot capacity bounds, valid booking ownership, one entry and one exit per booking, and notification idempotency keys.

## Testing baseline

Verified Windows local regression on 22 December 2026 after npm dependency remediation (commit `39fd5f8`):

- 37 backend suites / 205 tests, 18 ML tests and 15 script tests: 238 passed.
- Seven migrations applied; replay reported up to date.
- Frontend lint: 13 warnings, zero errors; Vite 8.4.5 production build passed.
- Both production-only npm audits and the full frontend audit reported zero vulnerabilities. Backend full audit reported 18 moderate development dependency findings in the Jest/glob/minimatch tree.
- Disposable local PostgreSQL databases were removed after the run.

See the [local testing guide](./docs/LOCAL_TESTING_GUIDE.md) for reproducible commands and residual security risk. These results do not establish production readiness.

### Render deployment

The repository now includes `render.yaml` for a three-service Render deployment:

- `crowdcast-client` — React/Vite Static Site
- `crowdcast-api` — Express Web Service (hosts the embedded notification worker in the budget-conscious staging Blueprint)
- `crowdcast-ml` — FastAPI Web Service

The dedicated Node Background Worker is an optional scale-out topology, not provisioned by the budget-conscious Blueprint.

The Blueprint pins Node.js 24.14.1 and Python 3.13.5, configures the API's `/api/ready` check to verify PostgreSQL connectivity (separate from the lightweight `/api/health` liveness route), configures the ML `/health` liveness check, serves React Router through a static-site rewrite, runs database migrations before the API starts, and protects the ML prediction endpoint with a generated API key. The ML image build only installs dependencies; at runtime, a background task retries dataset extraction/training when PostgreSQL is unavailable or observed attendance history is not yet sufficient. Predictions return HTTP 503 until a real model artifact is available. On Render's Free plan, the ML web service can sleep while idle and needs time to wake; the API maps an upstream ML HTTP 429 to a retryable HTTP 503 and returns a `Retry-After` header (60 seconds by default) instead of presenting it as a gateway failure. Staff can use the Prediction Dashboard's Refresh control after the retry window.

Secrets stay outside Git through Render `sync: false` variables, while internal service configuration is wired with Render service references.

The embedded-worker staging topology reuses the existing API service and avoids the additional Background Worker compute charge. A separately deployed Background Worker requires a paid Render worker plan.

#### Post-deployment smoke test

After the three Render services have been created and deployed, run the repository's endpoint checks from the repository root. They verify API liveness, API/PostgreSQL readiness, and ML liveness/model status without calling prediction endpoints or requiring production credentials.

PowerShell:

```powershell
$env:CROWDCAST_API_URL = "https://<your-api-service>.onrender.com"
$env:CROWDCAST_ML_URL = "https://<your-ml-service>.onrender.com"
node scripts/render-deployment-smoke-test.mjs
```

The script emits one JSON record per check and uses these exit codes: `0` means all endpoints pass and the ML model is loaded; `1` means an endpoint, response contract, or configuration check failed; `2` means the services are reachable but ML is degraded because a trained model is not yet available. The script uses a 30-second per-request timeout to allow for cold starts and does not print raw network error messages. A degraded ML result is not a false-positive prediction-readiness claim.

For backup/restore, monitoring, production email, controlled UAT, and staging-only capacity testing, follow [the real-world pilot readiness checklist](docs/REAL_WORLD_PILOT_CHECKLIST.md). The HTTP capacity test is intentionally guarded and must not be run against production.

### Automated CI

GitHub Actions runs backend, ML, frontend and script regression checks automatically for pull requests targeting `main` and pushes to `main`.

Backend CI provisions PostgreSQL 16, runs the versioned migrations twice to verify idempotency, then executes the full Jest/Supertest suite.

Frontend CI installs dependencies, runs Oxlint, and performs the Vite production build.

Database migration verification has also completed successfully: the baseline migration applied once, a second run reported the database was already up to date, and the migration test suite passed.

These are local development and integration results, not production SLA guarantees.

## Engineering readiness

### Strong areas

- Transaction-safe capacity handling
- Database constraints and event-based occupancy
- Backend RBAC
- External-provider isolation
- Automated regression coverage
- GitHub Actions CI for backend and frontend validation
- Notification retries and provider state tracking

### Current gaps

- Production sender-domain configuration
- Centralized log aggregation and outbound alert delivery (structured JSON logs and notification alert conditions are implemented; external destinations still need configuration)
- Larger attendance history for ML evaluation
- Frontend bundle/code-splitting optimization

### Current decision

**Controlled development / demonstration: GO**

**Production-scale rollout: HOLD** until the remaining operational hardening items are completed.

## Documentation

| Document | Purpose |
|---|---|
| [Engineering Documentation](./CROWDCAST_ENGINEERING_DOCUMENTATION.md) | Full architecture, implementation, testing, security, readiness, risks, and roadmap |
| [Client README](./client/README.md) | Frontend-specific setup and reference |
| [ML Pipeline README](./ml/scripts/README.md) | Dataset and model pipeline |

## Development workflow

~~~text
main
  ↓
feature/module-X
  ↓
implementation
  ↓
automated tests
  ↓
integration verification
  ↓
pull request
  ↓
review
  ↓
merge
~~~

Do not treat a green unit-test suite as proof of production readiness. External providers, database behavior, security configuration, and operational failure modes must be verified separately.

## Local regression tests

Run the full suite locally on Windows or Linux using the [local testing guide](./docs/LOCAL_TESTING_GUIDE.md). The runner uses disposable local PostgreSQL databases and produces a compact, gitignored report.

For AI-assisted development, start with [AGENTS.md](./AGENTS.md) and
[project state](./docs/PROJECT_STATE.md). Generate a compact, read-only handoff
with `node scripts/project-context.mjs` (Windows or Linux).

For faster local iteration, use `node scripts/test-changed.mjs` (dry-run),
`node scripts/code-index.mjs --counts` and `node scripts/project-health.mjs`.
See the [AI task template](./docs/AI_TASK_TEMPLATE.md) and the local testing
guide for targeted execution, optional Git hooks and CI usage.

[Module 7D platform onboarding](./docs/MODULE7D_PLATFORM_ONBOARDING.md): dedicated
platform-admin dashboard, draft venue registry, verified organization candidates
and audit history; no operational activation or real invitations.

[Module 7D.2 controlled Clerk operations](./docs/MODULE7D2_CONTROLLED_CLERK_OPERATIONS.md): disabled-by-default test-instance provisioning, invitation management and durable reconciliation.

- [Module 7E activation readiness and tenant isolation](docs/MODULE7E_ACTIVATION_READINESS.md)

- [Module 7E.1 tenant-scoped transactions and role readiness](docs/MODULE7E1_TENANT_TRANSACTIONS.md)
- [Module 7E.2 public venue directory and booking readiness](docs/MODULE7E2_PUBLIC_VENUES.md)
