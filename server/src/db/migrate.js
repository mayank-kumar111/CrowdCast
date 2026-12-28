'use strict';

require('dotenv').config();

const { migrationChecksum, matchesMigrationChecksum } = require('./migrationChecksum');
const fs = require('fs');
const path = require('path');
const { pool } = require('./pool');

const MIGRATIONS_DIR = path.resolve(__dirname, '../../../database/migrations');
const MIGRATION_LOCK_KEY = 'crowdcast:schema-migrations';

function parseMigrationFilename(filename) {
  const match = /^(\d+)_([a-z0-9][a-z0-9_-]*)\.sql$/i.exec(filename);
  if (!match) return null;

  return {
    version: Number(match[1]),
    name: match[2],
  };
}

function loadMigrations() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migration directory not found: ${MIGRATIONS_DIR}`);
  }

  const migrations = fs.readdirSync(MIGRATIONS_DIR)
    .map((filename) => {
      const parsed = parseMigrationFilename(filename);
      if (!parsed) return null;

      const filePath = path.join(MIGRATIONS_DIR, filename);
      const sql = fs.readFileSync(filePath, 'utf8');

      return {
        ...parsed,
        filename,
        sql,
        checksum: migrationChecksum(sql),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.version - b.version);

  for (let index = 1; index < migrations.length; index += 1) {
    if (migrations[index - 1].version === migrations[index].version) {
      throw new Error(
        `Duplicate migration version ${migrations[index].version}: ` +
        `${migrations[index - 1].filename} and ${migrations[index].filename}`
      );
    }
  }

  return migrations;
}

async function ensureMigrationTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     INTEGER PRIMARY KEY,
      name        VARCHAR(255) NOT NULL,
      checksum    CHAR(64) NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function getAppliedMigrations(client) {
  const { rows } = await client.query(
    'SELECT version, name, checksum FROM schema_migrations ORDER BY version'
  );

  return new Map(rows.map((row) => [row.version, row]));
}

async function migrate() {
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [MIGRATION_LOCK_KEY]);
    await ensureMigrationTable(client);

    const migrations = loadMigrations();
    const applied = await getAppliedMigrations(client);
    let appliedCount = 0;

    for (const migration of migrations) {
      const previous = applied.get(migration.version);

      if (previous) {
        if (
          previous.name !== migration.name ||
          !matchesMigrationChecksum(migration.sql, previous.checksum)
        ) {
          throw new Error(
            `Applied migration ${migration.version} does not match the repository file. ` +
            'Applied migrations are immutable; create a new migration instead of editing an applied file.'
          );
        }

        continue;
      }

      console.log(`[Migrate] Applying ${migration.filename} …`);

      await client.query('BEGIN');

      try {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [migration.version, migration.name, migration.checksum]
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(
          `Migration ${migration.filename} failed: ${error.message}`,
          { cause: error }
        );
      }

      appliedCount += 1;
    }

    if (appliedCount === 0) {
      console.log('[Migrate] Database is already up to date.');
    } else {
      console.log(`[Migrate] Applied ${appliedCount} migration(s) successfully.`);
    }
  } catch (error) {
    console.error('[Migrate] Error:', error.message);
    process.exitCode = 1;
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [MIGRATION_LOCK_KEY]);
    } catch {
      // Ignore unlock failures during shutdown.
    }

    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  migrate();
}

module.exports = {
  loadMigrations,
  parseMigrationFilename,
  migrate,
};
