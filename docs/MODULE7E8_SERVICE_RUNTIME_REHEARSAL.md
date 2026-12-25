# 7E.8 — Local worker and ML runtime role verification

Use the existing four local test logins and populated synthetic
`crowdcast_staging_roles` database from [7E.7](MODULE7E7_RUNTIME_ROLE_REHEARSAL.md).
Stop local API, ML, schedulers and workers before rehearsal. Never point this
at production or real visitor data. RLS must remain disabled; do not activate
a draft venue. No schema changes or production configuration changes.

## Prepare the one synthetic notification

Use the local schema owner in psql on **crowdcast_staging_roles** only. Existing
legacy booking `STAGING001` and the verified inactive draft must already exist.
No other queued notifications or non-synthetic recipients may be present.
The following inserts at most one reusable fixture; no email is sent.

```sql
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'crowdcast_staging_roles'
     OR NOT EXISTS (SELECT 1 FROM locations WHERE status='draft')
     OR NOT EXISTS (SELECT 1 FROM bookings b JOIN locations l ON l.id=b.location_id
                    WHERE b.booking_ref='STAGING001' AND l.slug='science-express' AND l.status='legacy')
     OR EXISTS (SELECT 1 FROM notifications WHERE recipient_email IS NULL
                OR recipient_email NOT LIKE '%@example.invalid'
                OR (status='queued' AND notification_key <> 'module7e8-runtime-fixture'))
  THEN RAISE EXCEPTION 'Expected synthetic staging fixtures only'; END IF;
END $$;
INSERT INTO notifications (booking_id, location_id, event_type, recipient_email, subject, body_text, notification_key)
SELECT b.id,b.location_id,'booking_confirmed','worker-fixture@example.invalid',
       'Synthetic rehearsal','No delivery','module7e8-runtime-fixture'
FROM bookings b JOIN locations l ON l.id=b.location_id
WHERE b.booking_ref='STAGING001' AND l.slug='science-express' AND l.status='legacy'
ON CONFLICT (notification_key) DO NOTHING;
COMMIT;
```

## Run service checks

Set the same four `CROWDCAST_STAGING_{API,WORKER,ML,PLATFORM}_DATABASE_URL`
values used for the split API launcher, with distinct local logins.
Set `CROWDCAST_STAGING_ROLE_VERIFY=1` and `CROWDCAST_STAGING_SERVICE_VERIFY=1`.
Set `CROWDCAST_TEST_PYTHON` to the interpreter with ML dependencies, e.g.
`.venv-ml-test/Scripts/python.exe` on Windows. Do not copy credentials to
source control or share them in logs.

```sh
node scripts/verify-service-runtime.mjs
```

The command verifies four dedicated logins, runs the existing notification
worker batch and heartbeat services on the worker pool, simulates a single
delivery with a fake in-process provider, checks a draft-scope rejection and
duplicate claim, and rolls back all worker writes. The notification must
remain queued with zero attempts and no provider message after rollback.
Savepoints substitute for physical commits in this rehearsal; it does not
prove live provider delivery or crash recovery. The fixture remains in this
synthetic database: **never enable a real delivery worker there**.

The ML subprocess uses the ML login and read-only transactions, exercises
legacy dataset extraction and rejects operational draft context. It writes
a temporary CSV only, requires an observed legacy attendance row, and neither
trains nor publishes a model. This is not a live ML HTTP service or a
production accuracy measurement. Clear temporary environment credentials
afterwards. The actual five-session identity/payload matrix, live ML HTTP
inference, hosted staging, provider reconciliation and release approval
remain separate gates. Existing 7E.6/7E.7 scripts remain available.
