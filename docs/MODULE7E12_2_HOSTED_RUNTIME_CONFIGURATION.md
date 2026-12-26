# Module 7E.12.2 — secure hosted runtime configuration (repository only)

This adds guarded, opt-in service startup and read-only role verification.
No hosted services, databases, credentials or model artifacts have been
created or changed. Existing local/production behavior is unchanged when
the hosted variables are absent. Do not run the future service commands yet.
7E.12.1 initializer and distinct role credential authorization must be
completed independently before a real connection can pass.

## Review prerequisites

- Independently review a fresh synthetic Neon endpoint and database created
  by the separately authorized [initializer](MODULE7E12_1_CLOUD_STAGING_PREPARATION.md).
  The two audited existing Neon endpoints, direct variants and pooled hosts
  are refused. TLS is hostname/certificate verified. Endpoint name alone
  is not evidence of ownership, ancestry or database contents.
- Verify database migrations and grants, each dedicated LOGIN/password
  enabled separately, separate test Clerk instance and organization/admin
  mappings, backup and rollback evidence. Do not use migration owner secrets
  or legacy production DATABASE_URL on any runtime service.
- Keep notifications and forecast scheduler disabled, provider writes off;
  no real email credentials. Do not run default Render startup on the new
  database. Auto-deploy remains off; no changes to existing render.yaml.
- Independently review the exact existing staging client and ML origins.
  ML currently uses an authenticated public service; private networking
  and rate-limit/abuse controls are independent release requirements.

## Process-only hosted settings (future, after approval)

Set these on each isolated service, not in Git or command history:

| Setting | Value |
| --- | --- |
| CROWDCAST_CLOUD_STAGING_RUNTIME | 1 |
| CROWDCAST_CLOUD_STAGING_FRESH_NONPRODUCTION_CONFIRMED | yes (operator-reviewed) |
| CROWDCAST_CLOUD_STAGING_REVIEWED_DIRECT_HOST | reviewed new direct Neon hostname |
| CROWDCAST_CLOUD_STAGING_DATABASE_NAME | crowdcast_staging_cloud_<suffix> |
| NODE_ENV | production |
| PLATFORM_PROVIDER_ENVIRONMENT | staging |
| TENANT_CONTEXT_ENFORCED | true |
| PLATFORM_PROVIDER_WRITES_ENABLED | false |
| NOTIFICATION_WORKER_ENABLED | false |
| FORECAST_SCHEDULER_ENABLED | false |

The runtime processes must not contain DATABASE_URL, owner URL, live Resend
credentials, or local split-pool opt-in. Each role URL uses the exact matching
host/database, dedicated login below, port 5432 or absent, and only
?sslmode=verify-full. Encode the password in the URL; don't log or paste it
in chat. Keep secrets unique and scoped to their corresponding service.

| Variable (prefix CROWDCAST_CLOUD_STAGING_) | Login | Where |
| --- | --- | --- |
| API_DATABASE_URL | crowdcast_cloud_staging_api_login | API |
| PLATFORM_DATABASE_URL | crowdcast_cloud_staging_platform_login | API (separate pool) |
| ML_DATABASE_URL | crowdcast_cloud_staging_ml_login | ML only |
| WORKER_DATABASE_URL | crowdcast_cloud_staging_worker_login | separate verifier only |

### API

Additional settings: CROWDCAST_CLOUD_STAGING_API_RUN=1, assigned PORT,
CLERK_SECRET_KEY=sk_test_..., CLERK_PUBLISHABLE_KEY=pk_test_... from the same
separately reviewed test instance, CLIENT_URL=https://crowdcast-staging-client.onrender.com,
ML_API_URL=https://crowdcast-staging-ml.onrender.com, ARCJET_ENABLED=false,
unique URL-safe secrets (32–256 characters) for ML_API_KEY and
BOOKING_MANAGEMENT_SECRET. API cannot receive worker or ML database secrets.
The ML API key must match the ML service and must not be a production key.
Review provider org verification separately before enabling the existing
read-only organization verification flag.

Future start command from repository root:
```sh
node scripts/run-cloud-staging-api.mjs
```

The launcher refuses default/ambient pool configuration, verifies API and
platform login/catalog/scope cleanup on direct TLS connections, then starts
the normal Express app with separately registered pools. No migration
runner or embedded worker is invoked. Default entrypoints cannot initialize
a hosted pool, including migrate/worker scripts. Hosted Clerk middleware
restricts authorized parties to the staging client. API-to-ML redirects
are rejected. Health /api/health is process liveness; /api/ready checks
both API and platform pools. Configure health checks only after approval.
Preflight uses short-lived separate pools; actual runtime multi-connection
scope and provider identity still require hosted verification.

### ML

Additional settings: CROWDCAST_CLOUD_STAGING_ML_RUN=1, PORT, same test-only
ML_API_KEY. Only the ML role credential is permitted. A readable system CA
bundle is required; libpq verifies full TLS identity and uses read-only
transactions with bounded connection/statement timeouts.

Future start command:
```sh
python -m ml.run_hosted_staging
```

The launcher checks actual ML role/current database/read-only privileges,
legacy scope variable cleanup, then starts FastAPI with lifespan disabled.
An isolated temporary **missing model** path deliberately withholds all
predictions; no existing artifact is loaded, bootstrap/refresh or training
is disabled. Health remains degraded until a separately authorized
synthetic model path is implemented and verified. In this phase readiness
is connectivity/authorization evidence, not successful prediction.

### Worker

Leave worker and scheduler off. There is **no hosted delivery launcher**.
Use the separately reviewed role verification command only after approval:
```sh
node scripts/verify-cloud-runtime.mjs --role worker
```
Requires CROWDCAST_CLOUD_STAGING_ROLE_VERIFY=1 and the shared safe settings
plus that role's own URL. Other roles may be verified individually using the
same command with api, platform or ml. The verifier runs only catalog queries
and rollback-only scope checks. It does not send, provision or start anything.

## Local verification now (no cloud access)

```powershell
node scripts/verify-cloud-runtime.mjs --plan
node --test scripts/tests/cloud-runtime.test.mjs scripts/tests/cloud-staging-preparation.test.mjs scripts/tests/hosted-staging.test.mjs scripts/tests/staging-verification.test.mjs
& .\.venv-ml-test\Scripts\python.exe -m unittest ml.tests.test_cloud_staging
```

Tests use fake connections/credentials and verify negative configuration,
role/privilege/scope failure and the unchanged default path. Full regression,
actual Neon PostgreSQL 18 role/transaction behavior, authorized startup on
Render, correct Clerk issuer/session, model inference, provider review,
restore and two-active-tenant rehearsal remain unverified. Do not enable
production RLS, delivery, model publication or tenant activation.
