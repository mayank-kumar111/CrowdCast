'use strict';

const { randomUUID } = require('crypto');
const db = require('../src/db/pool');
const { loadMigrations } = require('../src/db/migrate');
const { withTenantTransaction } = require('../src/db/transaction');

const A = '9007199254740993';
const B = '9007199254740995';
const tables = ['slots','visitors','school_groups','bookings','visit_events','notifications'];

afterAll(async () => { await db.pool.end(); });

async function rejectStatement(client, sql, code, params) {
  await client.query('SAVEPOINT rejected_statement');
  try {
    await expect(client.query(sql, params)).rejects.toMatchObject({ code });
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT rejected_statement');
    await client.query('RELEASE SAVEPOINT rejected_statement');
  }
}

test('007 preserves legacy records and draft gate, enforces composite FKs and prepares disabled-by-default RLS', async () => {
  const client = await db.pool.connect();
  const name = 'tenant_integrity_' + randomUUID().replace(/-/g, '');
  const role = name + '_r';
  try {
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA ' + name);
    await client.query('SET LOCAL search_path TO ' + name);
    const migrations = loadMigrations();
    for (const m of migrations.filter(m => m.version <= 4)) await client.query(m.sql);
    await client.query("UPDATE locations SET id=$1 WHERE slug='science-express'", [A]);
    for (const m of migrations.filter(m => m.version === 5 || m.version === 6)) await client.query(m.sql);
    await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity) VALUES (101,'2099-12-01','10:00','11:00',10)");
    await client.query("INSERT INTO visitors(id,full_name,email,mobile,city) VALUES (11,'Legacy','legacy@example.invalid','9876543210','Test')");
    await client.query("INSERT INTO school_groups(id,coordinator_name,school_name,school_email,school_phone,city,student_count) VALUES (12,'Legacy','Legacy','school@example.invalid','9876543210','Test',2)");
    await client.query("INSERT INTO bookings(id,booking_ref,booking_type,visitor_id,slot_id,visitor_count) VALUES (301,'LEGACY-A','individual',11,101,1)");
    await client.query("INSERT INTO visit_events(booking_id,event_type,visitor_count) VALUES (301,'entry',1)");
    await client.query("INSERT INTO notifications(booking_id,event_type,subject,body_text,notification_key) VALUES (301,'booking_confirmed','Test','Test','linked'),(NULL,'booking_confirmed','Test','Test','orphan')");
    const before = {};
    for (const table of tables) before[table] = (await client.query('SELECT * FROM ' + table + ' ORDER BY id')).rows;
    await client.query(migrations.find(m=>m.version===7).sql);
    for (const table of tables) expect((await client.query('SELECT * FROM ' + table + ' ORDER BY id')).rows).toEqual(before[table]);
    const policies = (await client.query("SELECT tablename FROM pg_policies WHERE schemaname=$1 AND policyname='tenant_location_scope' ORDER BY tablename", [name])).rows;
    expect(policies.map(r=>r.tablename)).toEqual([...tables].sort());
    expect((await client.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relrowsecurity", [name])).rows[0].n).toBe(0);
    await client.query("INSERT INTO locations(id,slug,name,city,country_code,created_by_clerk_user_id) VALUES ($1,'other-venue','Other','Test','IN','fixture')", [B]);
    await rejectStatement(client, "INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (201,'2099-12-01','10:00','11:00',20,$1)", '23514', [B]);
    await rejectStatement(client, "INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (202,'2099-12-01','10:00','11:00',20,$1)", '23505', [A]);
    // Simulate a future cutover exclusively in this rollback-only test schema.
    for (const table of tables) await client.query(`ALTER TABLE ${table} DROP CONSTRAINT ${table}_legacy_location_only`);
    await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (201,'2099-12-01','10:00','11:00',20,$1)",[B]);
    await client.query("INSERT INTO visitors(id,full_name,email,mobile,city,location_id) VALUES (21,'Other','legacy@example.invalid','9876543210','Test',$1)",[B]);
    await client.query("INSERT INTO school_groups(id,coordinator_name,school_name,school_email,school_phone,city,student_count,location_id) VALUES (22,'Other','Other','school@example.invalid','9876543210','Test',2,$1)",[B]);
    await client.query("INSERT INTO bookings(id,booking_ref,booking_type,visitor_id,slot_id,visitor_count,location_id) VALUES (302,'OTHER-B','individual',21,201,1,$1)",[B]);
    await rejectStatement(client,"UPDATE bookings SET slot_id=201 WHERE id=301",'23503');
    await rejectStatement(client,"UPDATE bookings SET visitor_id=21 WHERE id=301",'23503');
    await rejectStatement(client,"UPDATE bookings SET visitor_id=NULL,school_group_id=22,booking_type='school' WHERE id=301",'23503');
    await rejectStatement(client,"INSERT INTO visit_events(booking_id,event_type,visitor_count,location_id) VALUES (302,'entry',1,$1)",'23503',[A]);
    await rejectStatement(client,"INSERT INTO notifications(booking_id,event_type,subject,body_text,notification_key,location_id) VALUES (302,'booking_confirmed','Test','Test','bad',$1)",'23503',[A]);
    // Deleting a booking cascades scans and detaches the outbox record while
    // retaining its original location and idempotency key.
    await client.query('DELETE FROM bookings WHERE id=301');
    expect((await client.query('SELECT count(*)::int AS n FROM visit_events WHERE booking_id=301')).rows[0].n).toBe(0);
    expect((await client.query("SELECT booking_id,location_id,notification_key FROM notifications WHERE notification_key='linked'")).rows[0]).toEqual({booking_id:null,location_id:A,notification_key:'linked'});

    // Actually enable/force the staged policy on a throwaway schema and use
    // a non-owner, non-bypass role. No role survives the transaction rollback.
    await client.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    await client.query(`GRANT USAGE ON SCHEMA ${name} TO ${role}`);
    for (const table of tables) {
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${table} TO ${role}`);
    }
    await client.query(`SET LOCAL ROLE ${role}`);
    for (const table of tables) expect((await client.query('SELECT id FROM ' + table)).rows).toEqual([]);
    await client.query("SELECT set_config('crowdcast.location_id',$1,true)",[A]);
    expect((await client.query('SELECT id FROM slots')).rows).toEqual([{id:101}]);
    expect((await client.query('SELECT id FROM visitors')).rows).toEqual([{id:11}]);
    expect((await client.query('UPDATE slots SET capacity=99 WHERE id=201')).rowCount).toBe(0);
    await rejectStatement(client,'UPDATE slots SET location_id=$1 WHERE id=101','42501',[B]);
    await rejectStatement(client,"INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (202,'2099-12-01','11:00','12:00',20,$1)",'42501',[B]);
    await client.query("SELECT set_config('crowdcast.location_id',$1,true)",[B]);
    expect((await client.query('SELECT id FROM slots')).rows).toEqual([{id:201}]);
    expect((await client.query('SELECT id FROM visitors')).rows).toEqual([{id:21}]);
    expect((await client.query('SELECT id FROM bookings')).rows).toEqual([{id:302}]);
    expect((await client.query('SELECT id FROM notifications')).rows).toEqual([]);
    for (const table of tables) {
      expect((await client.query('SELECT count(*)::int AS n FROM ' + table + ' WHERE location_id=$1',[A])).rows[0].n).toBe(0);
      expect((await client.query('DELETE FROM ' + table + ' WHERE location_id=$1',[A])).rowCount).toBe(0);
    }
    await client.query("SELECT set_config('crowdcast.location_id',$1,true)",[A]);
    for (const table of tables) {
      expect((await client.query('SELECT count(*)::int AS n FROM ' + table + ' WHERE location_id=$1',[B])).rows[0].n).toBe(0);
      expect((await client.query('DELETE FROM ' + table + ' WHERE location_id=$1',[B])).rowCount).toBe(0);
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('tenant transaction scope never survives commit or rollback on the same pooled connection', async () => {
  const client = await db.pool.connect();
  const wrapper = jest.spyOn(db,'getClient').mockResolvedValue({query:(sql,params)=>client.query(sql,params),release:()=>{}});
  const readScope = async () => (await client.query("SELECT NULLIF(current_setting('crowdcast.location_id',true),'') AS scope")).rows[0].scope;
  try {
    expect(await readScope()).toBeNull();
    await withTenantTransaction(A, async () => expect(await readScope()).toBe(A));
    expect(await readScope()).toBeNull();
    await expect(withTenantTransaction(B,async () => {
      expect(await readScope()).toBe(B);
      throw new Error('fixture failure');
    })).rejects.toThrow('fixture failure');
    expect(await readScope()).toBeNull();
    for (const bad of [undefined,0,9007199254740993,'0','-1','9223372036854775808','1;DROP TABLE slots']) {
      await expect(withTenantTransaction(bad,()=>{})).rejects.toThrow('Trusted location ID');
    }
  } finally {
    wrapper.mockRestore();
    client.release(true);
  }
});
