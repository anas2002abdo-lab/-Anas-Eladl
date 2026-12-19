// Floating urgent-order window data: order number, zone, items count,
// payment label and Cairo order time carried in the push payload.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-overlay-test.db npx tsx tests/urgent-overlay-data.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { buildFcmDataMap, urgentOrderOverlayData } from '../src/server/pushService.ts';

initDatabase();

db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_name,
     merchant_type, zone_name, address_landmark, order_channel, status,
     payment_method, items_json, created_at)
   VALUES (?, ?, 'عميل تجريبي', '01000000000', 'متجر تجريبي', 'store', ?, 'شارع تجريبي',
     'store', 'pending_merchant', ?, ?, ?)`
).run(
  'ord_overlay_test',
  'OTL-TEST123',
  'وسط مدينة المنزلة',
  'cash',
  JSON.stringify([{ name: 'أ' }, { name: 'ب' }, { name: 'ج' }]),
  '2026-12-19T18:52:00.000Z'
);

const data = urgentOrderOverlayData('ord_overlay_test');
assert.equal(data.order_number, 'OTL-TEST123');
assert.equal(data.zone_name, 'وسط مدينة المنزلة');
assert.equal(data.items_count, '3');
assert.equal(data.payment_method, 'كاش عند الاستلام');
assert.ok(data.order_time.includes('08:52') || data.order_time.includes('٨:٥٢'), `Cairo time, got ${data.order_time}`);

assert.deepEqual(urgentOrderOverlayData('missing-order'), {});

const fcm = buildFcmDataMap(
  {
    title: 'طلب جديد لمتجرك #OTL-TEST123',
    body: 'وصلك طلب جديد',
    orderId: 'ord_overlay_test',
    urgentOrder: true,
    extraData: data,
  },
  'otlobha_urgent_orders_channel'
);
assert.equal(fcm.urgent_order, '1');
assert.equal(fcm.zone_name, 'وسط مدينة المنزلة');
assert.equal(fcm.items_count, '3');
assert.equal(fcm.payment_method, 'كاش عند الاستلام');

console.log('urgent-overlay-data: ALL PASS');
