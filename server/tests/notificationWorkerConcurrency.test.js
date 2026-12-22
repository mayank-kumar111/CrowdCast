'use strict';

const { randomUUID } = require('crypto');
const { pool } = require('../src/db/pool');
const { processNotification } = require('../src/services/notificationDeliveryService');

const key = 'worker-race-' + randomUUID();
let id;
beforeAll(async () => {
  const { rows } = await pool.query(
    "INSERT INTO notifications(event_type,recipient_email,subject,body_text,notification_key) VALUES ('booking_confirmed','race@example.invalid','Fixture','Fixture',$1) RETURNING id",
    [key]
  );
  id = rows[0].id;
});
afterAll(async () => {
  try { await pool.query('DELETE FROM notifications WHERE notification_key=$1',[key]); }
  finally { await pool.end(); }
});
test('concurrent delivery workers on separate PG sessions send one legacy notification once', async () => {
  const sendFn = jest.fn(async () => {
    await new Promise(resolve=>setTimeout(resolve,50));
    return {providerMessageId:'fixture-only'};
  });
  const results=await Promise.all([
    processNotification(id,{db:pool,sendFn}),
    processNotification(id,{db:pool,sendFn}),
  ]);
  expect(results.map(r=>r.status).sort()).toEqual(['sent','skipped']);
  expect(sendFn).toHaveBeenCalledTimes(1);
  expect((await pool.query('SELECT status,attempts,notification_key FROM notifications WHERE id=$1',[id])).rows[0]).toEqual({status:'sent',attempts:1,notification_key:key});
});

test('migration 010 enforces paired claim state and review-only failed status', async () => {
  await expect(pool.query('UPDATE notifications SET delivery_claim_token=$2 WHERE id=$1',[id,randomUUID()]))
    .rejects.toMatchObject({code:'23514'});
  await expect(pool.query('UPDATE notifications SET delivery_review_required=TRUE WHERE id=$1',[id]))
    .rejects.toMatchObject({code:'23514'});
});
