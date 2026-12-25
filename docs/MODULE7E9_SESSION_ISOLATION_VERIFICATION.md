# 7E.9 — Sequential local end-to-end identity and payload verification

Use the fixture and separate test Clerk application from 7E.6–7E.8. The
existing CLI [verify-staging.mjs](../scripts/verify-staging.mjs) still works
with five simultaneous tokens; this dev-only browser verifier instead
uses one current Clerk test session at a time. It is not included in the
application production bundle and makes no mutating requests (the only
POST is the existing read-only ticket lookup).

## Preconditions

- Run the guarded split-pool API from [7E.7](MODULE7E7_RUNTIME_ROLE_REHEARSAL.md)
  at `http://127.0.0.1:5050`, and the client Vite development server at
  `http://localhost:5173` with the staging test publishable key. Do not
  use a production Clerk app, API or database. Do not start notification
  workers, scheduling or live ML. Keep RLS disabled and drafts inactive.
- Use the populated `crowdcast_staging_roles` local database: science-express
  legacy organization, the verified `crowdcast-draft-staging` candidate,
  and exactly the existing one-person entered booking `STAGING001` /
  `STAGE001` in its single capacity-50 slot. No additional test bookings,
  scans or notifications are needed. The worker's queued synthetic fixture
  may remain.
- Use one browser tab throughout, sign out and back in for each identity,
  and select the intended test organization for each venue account.
  Keep platform admin unbound. Sign-in and active-org selection alone do
  not activate a CrowdCast tenant.

## Execute

While signed in as `platform-admin+clerk_test@example.com`, open DevTools
Console on the local client, and run:

```js
const verifier = await import('/src/dev/staging-session-verifier.mjs')
verifier.reset()
await verifier.run('platform')
```

Expect 13/13 checks (including all 13 readiness flags as one gate). Sign out
and back in using **the same tab** for each of the following accounts, then
run the corresponding single line in the console:

| Synthetic account (suffix `+clerk_test@example.com`) | Console command |
| --- | --- |
| legacy-admin | `await (await import('/src/dev/staging-session-verifier.mjs')).run('legacyAdmin')` |
| legacy-staff | `await (await import('/src/dev/staging-session-verifier.mjs')).run('legacyStaff')` |
| draft-admin | `await (await import('/src/dev/staging-session-verifier.mjs')).run('draftAdmin')` |
| draft-staff | `await (await import('/src/dev/staging-session-verifier.mjs')).run('draftStaff')` |

Each venue session has nine expected checks. After all five sessions:

```js
(await import('/src/dev/staging-session-verifier.mjs')).report()
```

Expect 49/49 individual checks and one **distinct-user / organization /
candidate linkage** check. The legacy crowd and attendance assertions use
the ticket's slot date, not today's date. The verifier checks fixture
values, accuracy response semantics (including null metrics when no
observed snapshots exist), reconciliation metadata, denial envelopes and
public discovery, not only status codes. Browser console network 401/403/404
entries are expected for denied probes. Failed or incomplete sessions
cannot yield a passing aggregate. If a session fails, sign in correctly and
repeat that role. Repeating the platform preflight clears previous session
results. Reset/restart after two hours.

Tokens stay in Clerk's current browser session and are sent only to the
fixed loopback API; they are never printed or persisted by the verifier.
Session storage holds check outcomes and SHA-256 identity digests, not raw
Clerk IDs, response payloads or credentials. Only share the final table,
not browser network headers. Clear the evidence with `reset()` or close
the tab after verification. Evidence is local operator-reported, not a
signed attestation or server-side release authorization.

## Release boundary

This verifier cannot enable RLS, send notifications, activate tenants or
publish forecasts. A passing matrix plus 7E.8 regression is a **local code
merge gate**, not a production release. Positive two-active-tenant service
flows, live ML HTTP inference, real prospective forecast error, hosted
staging role/pool verification, provider reconciliation, approved rollback
and explicit release approval remain independently required.
