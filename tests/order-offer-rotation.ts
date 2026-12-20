// Order offer rotation: accept keeps the order, reject/timeout rotates
// to the next eligible captain whatever the delivery zone is, and when
// the only captain refuses an urgent admin alert is created.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-offer-test.db bun tests/order-offer-rotation.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { initAdminOpsSchema } from '../src/server/adminOpsSystem.ts';
import {
  ensureOrderOfferSchema,
  expireOrderOffer,
  getOrderOfferTimeoutSec,
  offerOrderToCaptain,
  respondToOrderOffer,
  type OrderOfferDeps,
} from '../src/server/orderOfferSystem.ts';

initDatabase();
initAdminOpsSchema();
ensureOrderOfferSchema();
db.exec(
  `CREATE TABLE IF NOT EXISTS ride_vehicle_types (
     code TEXT PRIMARY KEY, name_ar TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
     allowed_services_json TEXT NOT NULL DEFAULT '[]')`
);
for (const t of ['captains', 'wallets']) {
  db.exec(`DELETE FROM ${t} WHERE ${t === 'wallets' ? 'user_id' : 'id'} LIKE 'cap_offer_%'`);
}
db.exec("DELETE FROM orders WHERE id LIKE 'ord_offer_%'");
db.exec("DELETE FROM order_dispatch_attempts WHERE order_id LIKE 'ord_offer_%'");
db.exec("DELETE FROM admin_alerts WHERE dedupe_key LIKE '%ord_offer_%'");
db.exec("DELETE FROM merchants WHERE id = 'mer_offer_test'");
db.prepare(
  `INSERT INTO merchants (id, email, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, lat, lng)
   VALUES ('mer_offer_test', 'mer-offer@test.local', 'متجر اختبار', 'Test Store', 'stores', 'الرئيسي', 'وسط مدينة المنزلة', '01000000000', 31.1583, 31.9369)`
).run();

const staleFar = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
function addCaptain(id: string, name: string, idle: number) {
  db.prepare(
    `INSERT INTO captains (id, user_id, full_name, phone, national_id, zone_name,
       vehicle_type, vehicle_model, plate_number, allowed_services_json,
       verification_status, availability_status, lat, lng, cash_on_hand, cash_limit,
       rating_avg, acceptance_rate, idle_minutes, location_updated_at)
     VALUES (?, ?, ?, ?, ?, 'وسط مدينة المنزلة', 'moto', 'test', '123', ?,
       'approved', 'available', 24.610387, 46.7192785, 0, 1000, 4.5, 95, ?, ?)`
  ).run(id, id, name, id === 'cap_offer_a' ? '01000000009' : '01000000008', id.padEnd(14, '0').slice(0, 14),
    JSON.stringify(['stores', 'pharmacy']), idle, staleFar);
  db.prepare(
    `INSERT INTO wallets (id, user_id, owner_name, owner_type, available_balance, is_frozen)
     VALUES (?, ?, ?, 'captain', 100, 0)`
  ).run(`wal_${id}`, id, name);
}
addCaptain('cap_offer_a', 'كابتن أ', 50);
addCaptain('cap_offer_b', 'كابتن ب', 10);

function addOrder(id: string, zone: string) {
  db.prepare(
    `INSERT INTO orders (id, order_number, merchant_id, merchant_name, merchant_type,
       customer_name, customer_phone, zone_name, address_landmark, order_channel, status, total_amount, items_json)
     VALUES (?, ?, 'mer_offer_test', 'متجر اختبار', 'stores', 'عميل', '01000000000', ?, 'علامة', 'app', 'ready_for_pickup', 100, '[]')`
  ).run(id, id.toUpperCase(), zone);
}
assert.equal(getOrderOfferTimeoutSec(), 90, 'captain acceptance window must be 90 seconds');
const offeredTo: string[] = [];
const deps: OrderOfferDeps = {
  notifyCaptainOffer: ({ captainId }) => offeredTo.push(captainId),
};
const orderRow = (id: string) =>
  db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown>;

// 1) Accept: order stays with the captain, offer marked accepted.
addOrder('ord_offer_accept', 'قرية العزيزة');
assert.equal(offerOrderToCaptain({ orderId: 'ord_offer_accept', captainId: 'cap_offer_a', captainName: 'كابتن أ', deps }).offered, true);
assert.equal(respondToOrderOffer({ orderId: 'ord_offer_accept', captainId: 'cap_offer_a', action: 'accept', deps }).ok, true);
assert.equal(orderRow('ord_offer_accept').captain_id, 'cap_offer_a');
assert.equal(orderRow('ord_offer_accept').captain_offer_status, 'accepted');

// 2) Reject: rotates to the other captain even though delivery is to
//    المطرية and both captains are registered in وسط مدينة المنزلة
//    with stale far-away GPS.
addOrder('ord_offer_reject', 'نطاق المطرية المجاور');
offerOrderToCaptain({ orderId: 'ord_offer_reject', captainId: 'cap_offer_a', captainName: 'كابتن أ', deps });
const rejected = respondToOrderOffer({ orderId: 'ord_offer_reject', captainId: 'cap_offer_a', action: 'reject', deps });
assert.equal(rejected.ok, true);
assert.equal(rejected.rotatedTo, 'cap_offer_b', 'reject must rotate to next captain');
assert.equal(orderRow('ord_offer_reject').captain_id, 'cap_offer_b');
assert.equal(orderRow('ord_offer_reject').captain_offer_status, 'offered');
assert.ok(offeredTo.includes('cap_offer_b'), 'next captain must be notified');

// 3) Timeout: deadline passes with no answer, rotates the same way.
addOrder('ord_offer_timeout', 'قرية الطوابرة');
offerOrderToCaptain({ orderId: 'ord_offer_timeout', captainId: 'cap_offer_a', captainName: 'كابتن أ', deps });
db.prepare("UPDATE orders SET captain_offer_expires_at = ? WHERE id = 'ord_offer_timeout'")
  .run(new Date(Date.now() - 1000).toISOString());
const expired = expireOrderOffer('ord_offer_timeout', deps);
assert.equal(expired.expired, true);
assert.equal(expired.rotatedTo, 'cap_offer_b', 'timeout must rotate to next captain');

// 4) Only one captain and he rejects: urgent admin alert, order unassigned.
db.prepare("UPDATE captains SET availability_status = 'offline' WHERE id = 'cap_offer_b'").run();
addOrder('ord_offer_solo', 'قرية العزيزة');
offerOrderToCaptain({ orderId: 'ord_offer_solo', captainId: 'cap_offer_a', captainName: 'كابتن أ', deps });
const solo = respondToOrderOffer({ orderId: 'ord_offer_solo', captainId: 'cap_offer_a', action: 'reject', deps });
assert.equal(solo.ok, true);
assert.equal(solo.rotatedTo, null);
assert.equal(solo.urgentAdminAlert, true, 'sole captain rejecting must alert admin urgently');
assert.equal(orderRow('ord_offer_solo').captain_id, null);
const alert = db.prepare(
  "SELECT * FROM admin_alerts WHERE dedupe_key = 'order_offer_no_other_captain:ord_offer_solo'"
).get() as Record<string, unknown> | undefined;
assert.ok(alert, 'urgent admin alert row must exist');
assert.equal(alert.severity, 'urgent');
assert.match(String(alert.body_ar), /مفيش كابتن تاني/);
assert.match(String(alert.body_ar), /رفض الطلب/);

console.log('order-offer-rotation: OK');
