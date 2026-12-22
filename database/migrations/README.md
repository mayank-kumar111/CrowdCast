# CrowdCast database migrations

Database schema changes are applied through numbered SQL migrations.

## File naming

Use:

`NNN_description.sql`

Example:

`002_add_audit_logs.sql`

Migration versions are immutable after they are applied. Create a new migration for every later schema change.

## Runner behavior

`server/src/db/migrate.js`:

- creates the `schema_migrations` tracking table when needed
- acquires a PostgreSQL advisory lock to prevent concurrent migration runners
- applies pending migrations in version order
- executes each migration inside a transaction
- stores the migration version, name, and SHA-256 checksum
- rejects edits to already-applied migrations
- exits successfully when the database is already current

The current baseline is:

`001_initial_schema.sql`

It contains the current CrowdCast schema so an existing database can be bootstrapped into the versioned migration system without destructive changes.

## Runtime requirement

Migration 007 and the current schema require PostgreSQL 15+ (CI uses 16). Verify the target version and rehearse migration before approval. RLS policies are installed but not enabled. Migration 008 adds draft-only organization candidates and platform audit events; it does not activate any venue or alter RLS. Migration 009 adds durable provider operation claims and audit actions; it makes no network calls or activation changes.

## Run

From the server directory:

```powershell
npm run migrate
```

Running the command again should report:

```
[Migrate] Database is already up to date.
```

## Rules

Do not edit an applied migration. Add the next numbered migration instead.

Keep `database/schema.sql` as the human-readable current schema reference; the migration directory is the authoritative change history.

Migration 010 introduces durable notification delivery claims. Before rollout,
stop old send/requeue processes and reconcile ambiguous historical attempts.
See [Module 7E cutover](../../docs/MODULE7E_ACTIVATION_READINESS.md).

Migration 011 adds the public booking discovery gate, defaults new venues to
disabled, and backfills only Science Express. Existing draft and operational
constraints remain in force; no RLS or activation change.

Migration 012 introduces first pre-visit forecast snapshots, with legacy-only
write constraint and prepared (disabled) location policy. No historical
backfill; slot identity and forecast inputs are frozen at capture.
