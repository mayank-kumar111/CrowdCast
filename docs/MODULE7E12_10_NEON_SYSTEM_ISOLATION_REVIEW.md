# Module 7E.12.9–7E.12.10 — Neon system database isolation review

Status: **runtime release blocked**. This phase is diagnostic only, not a
provider exception in the Node or Python launchers.

## Independent catalog evidence (2026-12-28)

Only the independently created synthetic staging project
`CrowdCast-Staging-Isolated` was inspected, using the managed staging
administrator for metadata-only SELECT queries. No provider function was
invoked and no table contents were read. The audited endpoint is
`ep-proud-recipe-bnui8zjp.c-10.us-east-2.aws.neon.tech`; its application
database is `crowdcast_staging_cloud_isolated`.

| Database | Owner | PUBLIC CONNECT | Four disabled logins have CONNECT | Connectable |
| --- | --- | --- | --- | --- |
| CrowdCast isolated staging | restricted migrator | No | Yes | Yes |
| postgres | cloud_admin | Yes | Yes | Yes |
| template1 | cloud_admin | Yes | Yes | Yes |
| template0 | cloud_admin | Yes | Yes | No |

No customer owner/migrator CONNECT grant option on the system databases.
The four dedicated logins and grant groups remain NOLOGIN and unprivileged.
Neon documents that customer roles cannot revoke PUBLIC privileges on
cloud_admin-owned system objects; project-level separation is recommended
([Neon security overview](https://neon.com/docs/security/security-overview),
[PostgreSQL privileges](https://www.postgresql.org/docs/current/ddl-priv.html)).
A direct REVOKE from a login cannot override PUBLIC's effective grant.

Additional sibling SELECT queries found:

| Catalog check | postgres | template1 |
| --- | --- | --- |
| Non-system schemas and database-local owner dependencies provider-owned | Yes | Yes |
| Runtime persistent database/schema CREATE denied | Yes | Yes |
| Runtime TEMP denied | **No** | Yes |
| Non-system relation privileges with schema USAGE denied | **No** | Yes |
| Non-system function EXECUTE with schema USAGE denied | **No** | Yes |
| Large objects, foreign servers and event triggers absent | Yes | Yes |

The postgres database has provider-owned health and migration objects and
monitoring utilities. The runtime identities have access to the
pg_stat_statements and pg_stat_statements_info views, and EXECUTE on
provider functions including get_compute_primary_memory_bytes,
health_check_write_succeeds, pg_stat_statements and pg_stat_statements_info.
No function execution was attempted. No CrowdCast-owned persistent objects
were identified by the catalog ownership checks; this is not a data-content
audit or proof that provider-owned objects cannot contain sensitive data.
Built-in catalog access and temporary-session behavior remain separate
concerns. The named provider functions' behavior and exposure must be
reviewed with Neon before accepting any exception. Do not assume that
provider ownership alone makes an object safe.

## Review-only implementation

`node scripts/review-neon-system-isolation.mjs --plan` is offline.
`--check` is deliberately separate from the strict 7E.12.8 checker:

- Requires the exact reviewed direct host, isolated database, restricted
  migrator, verified TLS and approval token `review-neon-system-databases`.
- Accepts only a matching owner URL and existing fresh-nonproduction flag;
  never uses runtime or managed admin credentials.
- Runs strict identity/disabled-role checks first, then a fixed four-database
  inventory. Any additional database or changed provider ownership/ACL shape
  aborts before connecting to siblings.
- Opens only postgres and template1 with the restricted migrator, each in a
  read-only transaction, rolling back even on query error. No template0
  connection or mutations. Reports fixed labels, not catalog contents.
- Separately reports provider ownership, persistent CREATE, TEMP, relation
  access, function EXECUTE and extra objects. Any missing/ambiguous evidence
  is blocked. Even if all sibling checks pass, the command intentionally
  exits nonzero because strict CONNECT and credential release remain blocked.
- No change to existing strict Node or Python runtime checks, migrations,
  roles, credentials or deployment configuration. This review cannot
  authorize a runtime or activate tenants.

Use the environment setup documented in 7E.12.8, substituting the new
review approval token and command. Do not reuse a production URL, pass a
password on the command line or persist owner credentials in .env. Clear
the environment after use. A restricted migrator connection/visibility
failure is a blocker, not a reason to elevate it or weaken TLS.

## Proposed remediation policy (not authorized)

1. Keep the existing strict policy for all normal PostgreSQL deployments and
   every application database. Never exempt arbitrary databases based on name.
2. Confirm with Neon whether it offers a supported method to deny effective
   CONNECT, TEMP and provider-object execution/access for these system
   databases without disrupting its maintenance connections. Do not change
   cloud_admin ownership, provider grants or template flags.
3. If unavailable, obtain explicit risk acceptance and a new PR for a
   narrowly scoped independent-project exception, using the exact reviewed
   database inventory and live effective privilege evidence. Include
   catalog/statistics visibility, temporary objects, callable functions,
   provider-managed changes and testing for unexpected exposure. A different
   provider/cluster is required if hard per-database CONNECT denial is
   mandatory. Do not represent project-level isolation as strict CONNECT
   isolation. No exemption is implemented in this phase.
4. Before any credential enablement, separately approve the actual policy,
   repeat synthetic backup/restore and catalog checks as appropriate;
   retain NOLOGIN and existing tenant/RLS/delivery release gates until then.
   Never enable credentials solely because this diagnostic was run.

## Validation

Offline plan and targeted tests (7 new, 51 Node total) passed in the scratch
snapshot; existing 3 Python guard tests passed. The connector SELECT probes
validated the sibling SQL catalog expressions under the managed staging
administrator; the restricted-migrator CLI transaction and full Windows
regression were not executed. No live grant or schema change occurred.
