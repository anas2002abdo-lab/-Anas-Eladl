// A captain who is not receiving orders must not get new-task invitations.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-offline-captain-test.db npx tsx tests/offline-captain-notifications.ts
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
    plate_number, allowed_services_json, is_eligible_for_rides, verification_status, availability_status, lat, lng)
   VALUES (?, ?, ?, ?, ?, 'وسط المنزلة', 'moto', 'test', ?, '["stores","rides","parcels"]', 1, ?, ?, 31.15, 31.93)`
);
insertCaptain.run('cap_avail', 'cap_avail', 'متاح', '01000000001', 'nid_avail', 'A1', 'approved', 'available');
insertCaptain.run('cap_off', 'cap_off', 'مقفول', '01000000002', 'nid_off', 'A2', 'approved', 'offline');
insertCaptain.run('cap_busy', 'cap_busy', 'مشغول', '01000000003', 'nid_busy', 'A3', 'approved', 'busy');
insertCaptain.run('cap_susp', 'cap_susp', 'موقوف', '01000000004', 'nid_susp', 'A4', 'suspended', 'available');

const insertToken = db.prepare(
  `INSERT INTO push_device_tokens (id, user_id, user_role, fcm_token, is_active)
   VALUES (?, ?, 'captain', ?, 1)`
);
for (const id of ['cap_avail', 'cap_off', 'cap_busy', 'cap_susp']) {
  insertToken.run(`tok_${id}`, id, `token-${id}`);
}

const insertOrder = db.prepare(
  `INSERT INTO orders
   (id, order_number, customer_name, customer_phone, merchant_name, merchant_type,
    captain_id, zone_name, address_landmark, order_channel, status, captain_offer_status)
   VALUES (?, ?, 'عميل', '01000000009', 'O-Mart', 'supermarket', ?, 'وسط المنزلة', 'علامة', 'catalog', 'ready_for_pickup', ?)`
);
insertOrder.run('ord_open', 'OTL-OPEN', null, null);
insertOrder.run('ord_offered_off', 'OTL-OFFER-OFF', 'cap_off', 'offered');
insertOrder.run('ord_owned_off', 'OTL-OWNED-OFF', 'cap_off', 'accepted');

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
    .prepare('SELECT recipient_id, title_ar FROM notifications WHERE title_ar LIKE ? ORDER BY rowid')
    .all(`%${titlePart}%`) as Array<{ recipient_id: string | null; title_ar: string }>;
}

// 1) Ready-order broadcast: only the available captain, by token, inbox
// row and WebSocket event; no broadcast topic.
let before = sentTokens.length;
const broadcast = await createAndSendNotification({
  targetApp: 'captain',
  targetZone: 'قرية العزيزة',
  category: 'operational',
  titleAr: 'طلب جاهز للاستلام #OTL-OPEN',
  bodyAr: 'جاهز',
  deepLink: 'order',
  orderId: 'ord_open',
  status: 'ready_for_pickup',
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(broadcast.audience_count, 1);
assert.deepEqual(sentTokens[before], ['token-cap_avail']);
assert.equal(broadcast.fcm_delivery.topic_sent, undefined);
assert.deepEqual(rowsFor('#OTL-OPEN').map((r) => r.recipient_id), ['cap_avail']);
assert.deepEqual(events.at(-1).captainRecipientIds, ['cap_avail']);

// 2) Dedicated-store invitation to an offline captain: suppressed entirely.
before = sentTokens.length;
const dedicated = await createAndSendNotification({
  targetApp: 'captain',
  recipientId: 'cap_off',
  category: 'operational',
  titleAr: 'طلب مخصص جاهز للاستلام #OTL-OPEN',
  bodyAr: 'جاهز',
  deepLink: 'order',
  orderId: 'ord_open',
  status: 'ready_for_pickup',
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(dedicated.audience_count, 0);
assert.equal(dedicated.fcm_delivery.reason, 'no_available_captains');
assert.equal(sentTokens.length, before);
assert.equal(rowsFor('طلب مخصص').length, 0);

// 3) Timed offer to an offline captain: suppressed entirely.
const offer = await createAndSendNotification({
  targetApp: 'captain',
  recipientId: 'cap_off',
  category: 'operational',
  titleAr: 'طلب جديد مسند إليك #OTL-OFFER-OFF',
  bodyAr: 'عندك 90 ثانية',
  deepLink: 'order',
  orderId: 'ord_offered_off',
  status: 'ready_for_pickup',
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(offer.audience_count, 0);
assert.equal(rowsFor('#OTL-OFFER-OFF').length, 0);

// 4) Ready update about a task the offline captain already owns: delivered.
before = sentTokens.length;
const owned = await createAndSendNotification({
  targetApp: 'captain',
  recipientId: 'cap_off',
  category: 'operational',
  titleAr: 'الطلب جاهز للاستلام الآن #OTL-OWNED-OFF',
  bodyAr: 'استلم طلبك',
  deepLink: 'order',
  orderId: 'ord_owned_off',
  status: 'ready_for_pickup',
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(owned.audience_count, 1);
assert.deepEqual(sentTokens[before], ['token-cap_off']);
assert.deepEqual(rowsFor('#OTL-OWNED-OFF').map((r) => r.recipient_id), ['cap_off']);

// 5) Chat and wallet notices still reach an offline captain.
for (const [titleAr, deepLink, channelId] of [
  ['رسالة من العميل على الطلب #OTL-OWNED-OFF', 'order_chat', 'otlobha_chat_channel'],
  ['تم شحن محفظتك', 'wallet_chat', 'otlobha_orders_channel'],
] as const) {
  before = sentTokens.length;
  await createAndSendNotification({
    targetApp: 'captain',
    recipientId: 'cap_off',
    category: 'operational',
    titleAr,
    bodyAr: 'تنبيه',
    deepLink,
    orderId: 'ord_owned_off',
    channelId,
  });
  assert.deepEqual(sentTokens[before], ['token-cap_off'], titleAr);
}

// 6) Trip broadcast likewise reaches only the available captain.
before = sentTokens.length;
await createAndSendNotification({
  targetApp: 'captain',
  targetZone: 'all',
  category: 'operational',
  titleAr: 'مشوار جديد متاح #TRP-1',
  bodyAr: 'متاح',
  deepLink: 'trip',
  tripId: 'trp_1',
  status: 'searching',
  channelId: 'otlobha_dispatch_channel',
});
assert.deepEqual(sentTokens[before], ['token-cap_avail']);
assert.deepEqual(rowsFor('#TRP-1').map((r) => r.recipient_id), ['cap_avail']);

// 7) Nobody receiving orders: no row, no token, no topic fallback.
db.prepare("UPDATE captains SET availability_status = 'offline' WHERE id = 'cap_avail'").run();
before = sentTokens.length;
const none = await createAndSendNotification({
  targetApp: 'captain',
  category: 'operational',
  titleAr: 'طلب جاهز للاستلام #OTL-NONE',
  bodyAr: 'جاهز',
  deepLink: 'order',
  orderId: 'ord_open',
  status: 'ready_for_pickup',
  channelId: 'otlobha_dispatch_channel',
});
assert.equal(none.audience_count, 0);
assert.equal(sentTokens.length, before);
assert.equal(rowsFor('#OTL-NONE').length, 0);

setPushTransportForTest(null);
setNotificationCreatedListener(null);
console.log('offline-captain-notifications: ALL PASS');
