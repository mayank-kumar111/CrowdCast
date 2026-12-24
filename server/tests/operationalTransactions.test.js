'use strict';

const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../src/db/pool');
const { loadMigrations } = require('../src/db/migrate');
const { withTenantTransaction, withOperationalTransaction, tenantQuery } = require('../src/db/transaction');
const { operationalScope } = require('../src/db/locationScope');
const { getSlotById, listSlots } = require('../src/services/slotService');
const { registerVisitor } = require('../src/services/registrationService');
const { getBookingByRef } = require('../src/services/bookingService');
const { recordEvent, verifyTicket } = require('../src/services/visitEventService');
const { getDashboardSummary } = require('../src/services/dashboardService');
const { getAnalyticsSummary } = require('../src/services/analyticsService');
const { listNotifications } = require('../src/services/notificationService');
const { selectDueSlots } = require('../src/workers/forecastScheduler');
const { processNotification } = require('../src/services/notificationDeliveryService');

const A = '9007199254740993';
const B = '9007199254740995';
const DATE = '2099-12-01';
const tables = ['slots','visitors','school_groups','bookings','visit_events','notifications','forecast_snapshots'];

afterAll(async () => { await db.pool.end(); });

test('missing or invalid scope fails before operational SQL; rollback failure discards client', async () => {
  const work = jest.fn();
  const client = { query: jest.fn(async sql => {
    if (sql === 'ROLLBACK') throw new Error('rollback fixture');
    return { rows: [] };
  }), release: jest.fn() };
  const adapter = {getClient: jest.fn(async () => client)};
  await expect(withTenantTransaction('1; DROP TABLE slots', work, adapter)).rejects.toThrow('Trusted location ID');
  expect(adapter.getClient).not.toHaveBeenCalled();
  await expect(withOperationalTransaction(null, work, adapter)).rejects.toMatchObject({statusCode:503});
  expect(work).not.toHaveBeenCalled();
  expect(client.release).toHaveBeenCalledWith(true);
});

test('real service transactions operate under forced RLS as a non-owner with no context leakage', async () => {
  const client = await db.pool.connect();
  const schema = 'scope_' + randomUUID().replace(/-/g,'');
  const role = schema + '_r';
  let spy;
  try {
    // Only a fresh test schema; never alter public tables or real roles.
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA ' + schema);
    await client.query('SET LOCAL search_path TO ' + schema);
    for (const m of loadMigrations().filter(m => m.version <= 7 || m.version === 10 || m.version === 12)) {
      await client.query(m.sql);
      if (m.version === 4) await client.query("UPDATE locations SET id=$1 WHERE slug='science-express'",[A]);
    }
    for (const table of tables) await client.query(`ALTER TABLE ${table} DROP CONSTRAINT ${table}_legacy_location_only`);
    await client.query("INSERT INTO locations(id,slug,name,status,city,country_code,created_by_clerk_user_id) VALUES ($1,'foreign','Foreign','draft','Test','IN','fixture')",[B]);
    await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (101,$3,'10:00','11:00',20,$1),(201,$3,'10:00','11:00',20,$2)",[A,B,DATE]);
    await client.query("INSERT INTO notifications(id,event_type,recipient_email,subject,body_text,notification_key,location_id) VALUES (401,'booking_confirmed','a@example.invalid','A','A','a-key',$1),(402,'booking_confirmed','b@example.invalid','B','B','b-key',$2)",[A,B]);
    await client.query(`INSERT INTO forecast_snapshots(location_id,slot_id,slot_date,start_time,end_time,capacity,booking_count,booked_visitors,predicted_visitors,training_rows,evaluation_status)
      VALUES ($1,101,$3,'10:00','11:00',20,0,0,1,40,'fixture'),($2,201,$3,'10:00','11:00',20,0,0,2,40,'fixture')`,[A,B,DATE]);
    // Relative clock fixture: scheduled selection must include only uncaptured
    // future legacy slots, not similarly timed draft or closed slots.
    await client.query(`WITH next_slot AS (SELECT date_trunc('minute',clock_timestamp() AT TIME ZONE 'UTC') + INTERVAL '10 minutes' AS t)
      INSERT INTO slots(id,date,start_time,end_time,capacity,location_id,status)
      SELECT id,t::date,t::time + make_interval(secs => offset_seconds),t::time + make_interval(secs => offset_seconds+1),20,location_id,status
      FROM next_slot CROSS JOIN (VALUES (111,$1::bigint,'available',0),(211,$2::bigint,'available',0),(112,$1::bigint,'closed',2)) AS v(id,location_id,status,offset_seconds)`,[A,B]);
    await client.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    await client.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    await client.query(`GRANT SELECT ON locations TO ${role}`);
    for (const table of tables) {
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await client.query(`GRANT SELECT, INSERT, UPDATE ON ${table} TO ${role}`);
    }
    await client.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`);
    await client.query('COMMIT');
    await client.query('SET search_path TO ' + schema);
    // Even with RLS disabled earlier in setup, a missing transaction context
    // cannot resolve an operational SQL scope.
    expect((await client.query(`SELECT ${operationalScope(1)} AS scope`,[A])).rows[0].scope).toBeNull();
    await client.query('SET ROLE ' + role);
    const adapter = { getClient:async()=>({query:(sql,params)=>client.query(sql,params),release:()=>{}}) };
    spy=jest.spyOn(db,'getClient').mockImplementation(adapter.getClient);
    const readScope=async()=>(await client.query("SELECT NULLIF(current_setting('crowdcast.location_id',true),'') AS scope")).rows[0].scope;
    expect(await readScope()).toBeNull();
    expect((await selectDueSlots({db:adapter,leadMinutes:30,batchSize:5}))).toEqual({scope:A,rows:[{id:111}]});
    expect(await readScope()).toBeNull();
    expect((await client.query('SELECT id FROM slots')).rows).toEqual([]);
    expect((await client.query('SELECT slot_id FROM forecast_snapshots')).rows).toEqual([]);
    for (const [scope,slot] of [[A,101],[B,201]]) {
      expect((await tenantQuery(scope,'SELECT slot_id FROM forecast_snapshots',[],adapter)).rows).toEqual([{slot_id:slot}]);
    }
    await expect(tenantQuery(A,'UPDATE forecast_snapshots SET predicted_visitors=3 WHERE slot_id=201 RETURNING slot_id',[],adapter)).resolves.toMatchObject({rowCount:0});
    expect((await listSlots({date:DATE})).map(s=>s.id)).toEqual([101]);
    expect(await withTenantTransaction(A, async tx => (await tx.query(
      `SELECT ${operationalScope(1)} AS scope`,[B])).rows[0].scope, adapter)).toBeNull();
    expect(await getSlotById(201,A)).toBeNull();
    expect(await getSlotById(101,B)).toBeNull();
    expect((await getSlotById(201,B)).id).toBe(201);
    const profile={full_name:'Fixture',email:'fixture@example.invalid',mobile:'9876543210',city:'Test'};
    const bookingA=await registerVisitor(profile,{slot_id:101,visitor_count:2});
    const bookingB=await registerVisitor(profile,{slot_id:201,visitor_count:3},B);
    expect(bookingA.location_id).toBe(A);
    expect(bookingB.location_id).toBe(B);
    expect(await getBookingByRef(bookingB.booking_ref,A)).toBeNull();
    await expect(recordEvent({booking_ref:bookingA.booking_ref,event_type:'entry'},B)).rejects.toMatchObject({statusCode:404});
    await expect(verifyTicket({confirmation_code:bookingB.confirmation_code},A)).rejects.toMatchObject({statusCode:404});
    expect((await verifyTicket({confirmation_code:bookingA.confirmation_code},A)).booking_ref).toBe(bookingA.booking_ref);
    expect((await verifyTicket({confirmation_code:bookingB.confirmation_code},B)).booking_ref).toBe(bookingB.booking_ref);
    await recordEvent({booking_ref:bookingA.booking_ref,confirmation_code:bookingA.confirmation_code,event_type:'entry'},A);
    await recordEvent({booking_ref:bookingB.booking_ref,confirmation_code:bookingB.confirmation_code,event_type:'entry'},B);
    expect((await getDashboardSummary(DATE,A)).metrics.current_crowd).toBe(2);
    expect((await getAnalyticsSummary(DATE,DATE,B)).summary.actual_visitors).toBe(3);
    await recordEvent({booking_ref:bookingA.booking_ref,confirmation_code:bookingA.confirmation_code,event_type:'exit'},A);
    expect((await getDashboardSummary(DATE,A)).metrics.current_crowd).toBe(0);
    expect((await getDashboardSummary(DATE,B)).metrics.current_crowd).toBe(3);
    expect((await listNotifications(db,{locationId:B})).notifications.map(n=>n.id)).toEqual(['402']);
    const sendFn=jest.fn(async()=>{
      // Provider call must be outside the database transaction.
      expect(await readScope()).toBeNull();
      return {providerMessageId:'fixture-only'};
    });
    expect((await processNotification('402',{db:adapter,sendFn})).status).toBe('skipped');
    expect((await processNotification('401',{db:adapter,sendFn})).status).toBe('sent');
    expect(sendFn).toHaveBeenCalledTimes(1);
    expect(await readScope()).toBeNull();
    await expect(tenantQuery(A,"UPDATE slots SET location_id=$1 WHERE id=101",[B],adapter)).rejects.toMatchObject({code:'42501'});
    expect(await readScope()).toBeNull();
    expect((await client.query('SELECT id FROM bookings')).rows).toEqual([]);
  } finally {
    spy?.mockRestore();
    await client.query('ROLLBACK').catch(()=>{});
    await client.query('RESET ROLE').catch(()=>{});
    await client.query('RESET search_path').catch(()=>{});
    await client.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    await client.query('DROP ROLE IF EXISTS '+role);
    client.release(true);
  }
});

test('review-only role grant template is valid and excludes privileged operations', async () => {
  const client=await db.pool.connect();
  // Test roles are cluster-wide: avoid colliding with persistent local rehearsal groups.
  const suffix=randomUUID().replace(/-/g,'');
  const isolated=sql=>sql.replace(/crowdcast_(api|worker|ml|platform)_runtime/g, name=>name+'_'+suffix);
  try {
    await client.query('BEGIN');
    await client.query(isolated(fs.readFileSync(path.resolve(__dirname,'../../database/roles/runtime_grants.sql'),'utf8')));
    const {rows}=await client.query(isolated(`SELECT rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole
      FROM pg_roles WHERE rolname IN ('crowdcast_api_runtime','crowdcast_worker_runtime','crowdcast_ml_runtime','crowdcast_platform_runtime')`));
    expect(rows).toHaveLength(4);
    expect(rows.every(r=>!r.rolcanlogin&&!r.rolsuper&&!r.rolbypassrls&&!r.rolcreaterole)).toBe(true);
    const {rows:[g]}=await client.query(isolated(`SELECT
      has_table_privilege('crowdcast_api_runtime','public.bookings','INSERT') AS booking,
      has_table_privilege('crowdcast_api_runtime','public.forecast_snapshots','INSERT') AS forecast_insert,
      has_table_privilege('crowdcast_api_runtime','public.forecast_snapshots','UPDATE') AS forecast_update,
      has_table_privilege('crowdcast_worker_runtime','public.forecast_snapshots','INSERT') AS worker_forecast,
      has_table_privilege('crowdcast_api_runtime','public.bookings','DELETE') AS delete_booking,
      has_table_privilege('crowdcast_worker_runtime','public.visitors','SELECT') AS worker_pii,
      has_column_privilege('crowdcast_worker_runtime','public.notifications','delivery_claim_token','UPDATE') AS worker_claim,
      has_column_privilege('crowdcast_ml_runtime','public.bookings','visitor_count','SELECT') AS ml_volume,
      has_column_privilege('crowdcast_ml_runtime','public.bookings','visitor_count','UPDATE') AS ml_write,
      has_column_privilege('crowdcast_platform_runtime','public.locations','clerk_organization_id','UPDATE') AS platform_bind`));
    expect(g).toEqual({booking:true,forecast_insert:true,forecast_update:false,worker_forecast:false,delete_booking:false,worker_pii:false,worker_claim:true,ml_volume:true,ml_write:false,platform_bind:false});
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
