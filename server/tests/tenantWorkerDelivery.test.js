'use strict';

const db = require('../src/db/pool');
const { processNotification, processQueuedNotifications, appendBookingManagementLink } = require('../src/services/notificationDeliveryService');
const { getNotificationWorkerHealth } = require('../src/services/notificationWorkerHeartbeat');
const A = '9007199254740993';
const B = '9007199254740995';
let client;
const savedSecret = process.env.BOOKING_MANAGEMENT_SECRET;
const savedClient = process.env.CLIENT_URL;
beforeAll(async () => {
  client = await db.pool.connect();
  for (const name of ['locations','slots','bookings','notifications','notification_worker_heartbeat']) {
    await client.query(`CREATE TEMP TABLE ${name} (LIKE public.${name} INCLUDING DEFAULTS)`);
    if(name !== 'notification_worker_heartbeat') await client.query(`ALTER TABLE ${name} ADD PRIMARY KEY (id)`);
  }
  await client.query("INSERT INTO locations(id,slug,name,status) VALUES ($1,'science-express','Legacy','legacy'),($2,'other-venue','Other','draft')",[A,B]);
  await client.query("INSERT INTO slots(id,date,start_time,end_time,capacity,location_id) VALUES (101,'2099-01-01','10:00','11:00',20,$1),(201,'2099-01-01','10:00','11:00',20,$2)",[A,B]);
  await client.query("INSERT INTO bookings(id,booking_ref,booking_type,slot_id,visitor_count,location_id) VALUES (301,'LEGACY','individual',101,1,$1),(302,'OTHER','individual',201,1,$2)",[A,B]);
  await client.query("INSERT INTO notifications(id,booking_id,event_type,recipient_email,subject,body_text,notification_key,location_id) VALUES (401,301,'booking_confirmed','legacy@example.invalid','Legacy','Test','key-a',$1),(402,302,'booking_confirmed','foreign@example.invalid','Foreign','Test','key-b',$2),(403,NULL,'booking_cancelled','orphan@example.invalid','Orphan','Test','key-c',$1)",[A,B]);
  await client.query("INSERT INTO notification_worker_heartbeat(worker_name,status,total_processed) VALUES ('notification','running',5)");
  jest.spyOn(db.pool,'query').mockImplementation((sql,params)=>client.query(sql,params));
  jest.spyOn(db.pool,'connect').mockImplementation(async()=>({query:(sql,params)=>client.query(sql,params),release:()=>{}}));
  process.env.BOOKING_MANAGEMENT_SECRET='test-only-booking-management-secret-32-bytes-minimum';
  process.env.CLIENT_URL='https://crowdcast.example';
});
afterAll(async () => {
  jest.restoreAllMocks();
  if (savedSecret===undefined) delete process.env.BOOKING_MANAGEMENT_SECRET; else process.env.BOOKING_MANAGEMENT_SECRET=savedSecret;
  if (savedClient===undefined) delete process.env.CLIENT_URL; else process.env.CLIENT_URL=savedClient;
  if(client) client.release(true);
  await db.pool.end();
});
test('worker does not select, attempt or send foreign rows; legacy retry key is preserved', async () => {
  const adapter={query:(sql,params)=>client.query(sql,params),connect:async()=>({query:(sql,params)=>client.query(sql,params),release:()=>{}})};
  const sendFn=jest.fn().mockResolvedValue({providerMessageId:'fixture-provider'});
  const foreign=await processNotification('402',{db:adapter,sendFn});
  expect(foreign).toMatchObject({status:'skipped'});
  expect(sendFn).not.toHaveBeenCalled();
  expect(await processNotification('402',{db:adapter,sendFn,locationId:B})).toMatchObject({status:'skipped'});
  expect(await processQueuedNotifications({db:adapter,sendFn,locationId:B})).toEqual([]);
  expect(sendFn).not.toHaveBeenCalled();
  const results=await processQueuedNotifications({db:adapter,sendFn,batchSize:10});
  expect(results.map(r=>r.notificationId)).toEqual(['401','403']);
  expect(sendFn.mock.calls.map(([n])=>[n.location_id,n.notification_key])).toEqual([[A,'key-a'],[A,'key-c']]);
  expect((await client.query('SELECT id,status,attempts FROM notifications ORDER BY id')).rows).toEqual([
    {id:'401',status:'sent',attempts:1},{id:'402',status:'queued',attempts:0},{id:'403',status:'sent',attempts:1},
  ]);
});

test('management-link lookup uses notification scope and same-location slot', async () => {
  const fixture={id:'401',event_type:'booking_confirmed',body_text:'Test',location_id:A};
  expect(await appendBookingManagementLink({...fixture,booking_id:302})).toBe('Test');
  expect(await appendBookingManagementLink({...fixture,booking_id:302,location_id:B})).toBe('Test');
  expect(await appendBookingManagementLink({...fixture,booking_id:301})).toContain('managementToken=');
});

test('global legacy worker heartbeat is not exposed to foreign scope', async () => {
  const own = await getNotificationWorkerHealth(db.pool, {locationId:A});
  expect(own.totalProcessed).toBe(5);
  const other = await getNotificationWorkerHealth(db.pool, {locationId:B});
  expect(other).toMatchObject({status:'unknown',totalProcessed:0,processId:null});
});

test('expired claims are quarantined only in legacy scope, with no automatic or manual resend', async () => {
  const adapter={query:(sql,params)=>client.query(sql,params),connect:async()=>({query:(sql,params)=>client.query(sql,params),release:()=>{}})};
  await client.query(`UPDATE notifications SET status='queued', delivery_claim_token='cd2906d4-19b5-4efc-ae3d-76fce683db01',
    delivery_claimed_at=NOW()-INTERVAL '20 minutes' WHERE id IN (401,402)`);
  const sendFn=jest.fn();
  expect(await processQueuedNotifications({db:adapter,sendFn})).toEqual([]);
  expect(sendFn).not.toHaveBeenCalled();
  const {rows}=await client.query('SELECT id,status,delivery_review_required FROM notifications WHERE id IN (401,402) ORDER BY id');
  expect(rows).toEqual([{id:'401',status:'failed',delivery_review_required:true},{id:'402',status:'queued',delivery_review_required:false}]);
  const {requeueFailedNotification}=require('../src/services/notificationService');
  expect(await requeueFailedNotification(adapter,'401',A)).toEqual({reviewRequired:true});
  expect(await requeueFailedNotification(adapter,'401',B)).toEqual({notFound:true});
});

test('late success can finalize a quarantined original claim without a second send', async () => {
  const adapter={query:(sql,params)=>client.query(sql,params),connect:async()=>({query:(sql,params)=>client.query(sql,params),release:()=>{}})};
  await client.query("UPDATE notifications SET status='queued',delivery_claim_token=NULL,delivery_claimed_at=NULL,delivery_review_required=FALSE WHERE id=403");
  let started;
  const inFlight = new Promise(resolve=>{started=resolve;});
  let finish;
  const sendFn=jest.fn(()=>{started();return new Promise(resolve=>{finish=resolve;});});
  const sending=processNotification('403',{db:adapter,sendFn});
  await inFlight;
  try {
    await client.query("UPDATE notifications SET delivery_claimed_at=NOW()-INTERVAL '20 minutes' WHERE id=403");
    expect(await processQueuedNotifications({db:adapter,sendFn})).toEqual([]);
    expect(await processNotification('403',{db:adapter,sendFn})).toMatchObject({status:'skipped'});
    expect(sendFn).toHaveBeenCalledTimes(1);
  } finally {
    finish({providerMessageId:'late-fixture'});
    await sending;
  }
  expect((await client.query('SELECT status,delivery_claim_token,delivery_review_required FROM notifications WHERE id=403')).rows[0])
    .toEqual({status:'sent',delivery_claim_token:null,delivery_review_required:false});
});

test('cutover reconciliation inventory is tenant scoped and never clears review flags', async () => {
  const { getReconciliationSummary, listReconciliationItems } = require('../src/services/notificationService');
  await client.query("UPDATE notifications SET status='failed', delivery_claim_token=NULL, delivery_claimed_at=NULL, delivery_review_required=true, attempts=1 WHERE id=401");
  await client.query("UPDATE notifications SET status='queued', delivery_claim_token=NULL, delivery_claimed_at=NULL, delivery_review_required=false, attempts=0 WHERE id=402");
  const before=(await client.query('SELECT id,status,delivery_review_required FROM notifications ORDER BY id')).rows;
  expect(await getReconciliationSummary(db,A)).toMatchObject({review_required:1,needs_cutover_review:1,release_clear:false});
  expect(await getReconciliationSummary(db,B)).toMatchObject({review_required:0,needs_cutover_review:0,release_clear:false});
  const review=await listReconciliationItems(db,{locationId:A,limit:1});
  expect(review.items).toHaveLength(1);
  expect(review.items[0]).toMatchObject({id:'401',delivery_review_required:true,has_claim:false});
  expect(review.items[0].recipient_email).toBeUndefined();
  expect(review.items[0].delivery_claim_token).toBeUndefined();
  expect((await listReconciliationItems(db,{locationId:B})).items).toEqual([]);
  expect((await client.query('SELECT id,status,delivery_review_required FROM notifications ORDER BY id')).rows).toEqual(before);
});
