// A dispatch invitation must reach only captains authorized for that
// service: a cargo-only captain must not get product-order alerts, and a
// product captain must not get cargo alerts. Legacy recipient-less
// broadcast rows must not surface in a captain inbox at all (they were
// showing for captains who registered after the order).
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-captain-service-test.db npx tsx tests/captain-service-notifications.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import {
  createAndSendNotification,
  setNotificationCreatedListener,
  setPushTransportForTest,
} from '../src/server/pushService.ts';

initDatabase();
const orderCols = db.prepare("PRAGMA table_info('orders')").all() as Array<{ name: string }>;
if (!orderCols.some((c) => c.name === 'captain_offer_status')) {
  db.exec('ALTER TABLE orders ADD COLUMN captain_offer_status TEXT');
}

const insertCaptain = db.prepare(
  `INSERT INTO captains
   (id, user_id, full_name, phone, national_id, zone_name, vehicle_type, vehicle_model,
    plate_number, allowed_services_json, is_eligible_for_rides,
    verification_status, availability_status, lat, lng)
   VALUES (?, ?, ?, ?, ?, 'وسط المنزلة', ?, 'test', ?, ?, ?, 'approved', 'available', 31.15, 31.93)`
);
// Product-delivery captain (moto: stores/parcels/rides).
insertCaptain.run('cap_stores', 'cap_stores', 'منتجات', '01000000011', 'nid_stores', 'moto', 'S1', '["stores","parcels","rides"]', 1);
// Cargo-only captain, just registered (quarter truck: cargo only).
insertCaptain.run('cap_cargo', 'cap_cargo', 'نقل أغراض', '01000000012', 'nid_cargo', 'quarter_truck', 'C1', '["cargo"]', 0);

const insertToken = db.prepare(
  `INSERT INTO push_device_tokens (id, user_id, user_role, fcm_token, is_active)
   VALUES (?, ?, 'captain', ?, 1)`
);
insertToken.run('tok_stores', 'cap_stores', 'token-stores');
insertToken.run('tok_cargo', 'cap_cargo', 'token-cargo');

const sentTokens: string[][] = [];
setPushTransportForTest(async (tokens) => {
  sentTokens.push([...tokens]);
  return {
    successCount: tokens.length,
    failureCount: 0,
    responses: tokens.map((_, i) => ({ success: true, messageId: `m${i}` })),
  };
});
const events: any[] = [];
setNotificationCreatedListener((ev) => events.push(ev));

function rowsFor(titlePart: string) {
  return db
    .prepare('SELECT recipient_id FROM notifications WHERE title_ar LIKE ? ORDER BY rowid')
    .all(`%${titlePart}%`) as Array<{ recipient_id: string | null }>;
}

// 1) Ready product order broadcast: stores captain only, never cargo.
let before = sentTokens.length;
const orderBroadcast = await createAndSendNotification({
  targetApp: 'captain',
  category: 'operational',
  titleAr: 'طلب جاهز للاستلام #OTL-SVC1',
  bodyAr: 'جاهز',
  deepLink: 'order',
  orderId: 'ord_svc1',
  status: 'ready_for_pickup',
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(orderBroadcast.audience_count, 1);
assert.deepEqual(sentTokens[before], ['token-stores']);
assert.deepEqual(rowsFor('#OTL-SVC1').map((r) => r.recipient_id), ['cap_stores']);
assert.deepEqual(events.at(-1).captainRecipientIds, ['cap_stores']);

// 2) Cargo broadcast: cargo captain only, never the product captain.
before = sentTokens.length;
const cargoBroadcast = await createAndSendNotification({
  targetApp: 'captain',
  category: 'operational',
  titleAr: 'مهمة نقل أغراض جديدة #CRG-SVC1',
  bodyAr: 'متاحة',
  deepLink: 'cargo_move',
  extraData: { cargo_move_id: 'crg_svc1' },
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(cargoBroadcast.audience_count, 1);
assert.deepEqual(sentTokens[before], ['token-cargo']);
assert.deepEqual(rowsFor('#CRG-SVC1').map((r) => r.recipient_id), ['cap_cargo']);
assert.deepEqual(events.at(-1).captainRecipientIds, ['cap_cargo']);

// 3) Product order directed at the cargo captain: suppressed entirely.
before = sentTokens.length;
const directed = await createAndSendNotification({
  targetApp: 'captain',
  recipientId: 'cap_cargo',
  category: 'operational',
  titleAr: 'طلب مخصص جاهز للاستلام #OTL-SVC2',
  bodyAr: 'جاهز',
  deepLink: 'order',
  orderId: 'ord_svc2',
  status: 'ready_for_pickup',
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(directed.audience_count, 0);
assert.equal(sentTokens.length, before);
assert.equal(rowsFor('#OTL-SVC2').length, 0);

// 4) Legacy recipient-less broadcast row (the 21 Dec screenshot): the
// inbox query shape used by the captain app must hide it from everyone,
// while a general announcement still shows.
db.prepare(
  `INSERT INTO notifications
   (id, target_app, target_zone, recipient_id, category, title_ar, body_ar, deep_link, fcm_topic, audience_count, is_read, sent_by)
   VALUES ('ntf_legacy_order', 'captain', 'all', NULL, 'operational',
           'طلب جاهز للاستلام #OTL-LEGACY', 'قديم', 'order', 'otlobha_captain_all', 1, 0, 'النظام'),
          ('ntf_general', 'captain', 'all', NULL, 'promo',
           'إعلان عام للكباتن', 'عام', 'notifications', 'otlobha_captain_all', 1, 0, 'النظام')`
).run();
const inbox = db
  .prepare(
    `SELECT title_ar FROM notifications
     WHERE (target_app = 'captain' OR target_app = 'all')
       AND (recipient_id IS NULL OR recipient_id = ?)
       AND NOT (
         recipient_id IS NULL AND category IN ('operational', 'alert')
         AND LOWER(COALESCE(deep_link, '')) IN
           ('order', 'trip', 'parcel', 'parcels', 'ride_offer', 'cargo', 'cargo_move')
       )
     ORDER BY created_at DESC LIMIT 40`
  )
  .all('cap_cargo') as Array<{ title_ar: string }>;
assert.ok(!inbox.some((r) => r.title_ar.includes('#OTL-LEGACY')), 'legacy order row hidden');
assert.ok(inbox.some((r) => r.title_ar.includes('إعلان عام')), 'general announcement visible');
assert.ok(inbox.some((r) => r.title_ar.includes('#CRG-SVC1')), 'own cargo row visible');
assert.ok(!inbox.some((r) => r.title_ar.includes('#OTL-SVC1')), 'other captain row hidden');

setPushTransportForTest(null);
setNotificationCreatedListener(null);
console.log('captain-service-notifications: ALL PASS');
