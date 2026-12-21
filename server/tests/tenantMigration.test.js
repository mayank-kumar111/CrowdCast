'use strict';

// Rehearse an upgrade from 004 in a disposable, transaction-scoped schema.
// No changes to the database's normal schema or migration history.
const { randomUUID } = require('crypto');
const { pool } = require('../src/db/pool');
const { loadMigrations } = require('../src/db/migrate');

afterAll(async () => { await pool.end(); });

test('005 backfills a non-default legacy ID and preserves all original data and timestamps', async () => {
  const client = await pool.connect();
  const schema = 'tenant_migration_' + randomUUID().replace(/-/g, '');
  try {
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA ' + schema);
    await client.query('SET LOCAL search_path TO ' + schema);
    const migrations = loadMigrations();
    for (const migration of migrations.filter(m => m.version <= 4)) {
      await client.query(migration.sql);
    }

    // The legacy ID is a registry identity, not a hardcoded numeric value.
    await client.query("UPDATE locations SET id = 42 WHERE slug = 'science-express'");
    await client.query("INSERT INTO slots(date,start_time,end_time,capacity,booked_count) VALUES ('2099-01-01','09:00','10:00',100,1)");
    await client.query("INSERT INTO visitors(full_name,email,mobile,city) VALUES ('Test','migration@example.invalid','1234567890','Test')");
    await client.query("INSERT INTO school_groups(coordinator_name,school_name,school_email,school_phone,city,student_count) VALUES ('Test','Test','school@example.invalid','1234567890','Test',1)");
    await client.query("INSERT INTO bookings(booking_ref,booking_type,visitor_id,slot_id,visitor_count) VALUES ('TEST-UPGRADE','individual',1,1,1)");
    await client.query("INSERT INTO visit_events(booking_id,event_type,visitor_count) VALUES (1,'entry',1)");
    await client.query("INSERT INTO notifications(booking_id,event_type,subject,body_text,notification_key) VALUES (1,'booking_confirmed','Test','Test','linked'), (NULL,'booking_confirmed','Test','Test','orphan')");
    const tables = ['slots','visitors','school_groups','bookings','visit_events','notifications'];
    const before = {};
    for (const table of tables) {
      before[table] = (await client.query('SELECT * FROM ' + table + ' ORDER BY id')).rows;
    }

    await client.query(migrations.find(m => m.version === 5).sql);

    for (const table of tables) {
      const { rows } = await client.query('SELECT * FROM ' + table + ' ORDER BY id');
      expect(rows.every(row => row.location_id === '42')).toBe(true);
      expect(rows.map(({ location_id, ...rest }) => rest)).toEqual(before[table]);
    }
    const legacy = (await client.query("SELECT clerk_organization_id FROM locations WHERE id = 42")).rows[0];
    expect(legacy.clerk_organization_id).toBeNull();
    const orphan = (await client.query("SELECT location_id, booking_id FROM notifications WHERE notification_key = 'orphan'")).rows[0];
    expect(orphan).toEqual({ location_id: '42', booking_id: null });
    const newSlot = (await client.query("INSERT INTO slots(date,start_time,end_time,capacity) VALUES ('2099-01-01','10:00','11:00',1) RETURNING location_id")).rows[0];
    expect(newSlot.location_id).toBe('42');
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
