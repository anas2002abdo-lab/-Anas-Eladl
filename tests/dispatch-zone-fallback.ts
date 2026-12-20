// Regression test: an available, approved, financially eligible captain
// whose recorded GPS is stale/implausibly far (e.g. another city) must
// still be auto-assigned whatever the delivery zone is. Anas's rule
// (2026-12-20): all captains are based in Manzala and deliver anywhere
// at the app's zone pricing (العزيزة، الطوابرة، المطرية، ...); a captain
// registered in وسط مدينة المنزلة is never restricted to central orders.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-dispatch-test.db bun tests/dispatch-zone-fallback.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { normalizeZoneName, runSmartDispatch } from '../src/server/engines.ts';

initDatabase();
// Created by the rides system in production; empty table keeps the
// built-in vehicle/service defaults in vehicleCompatibility.
db.exec(
  `CREATE TABLE IF NOT EXISTS ride_vehicle_types (
     code TEXT PRIMARY KEY, name_ar TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
     allowed_services_json TEXT NOT NULL DEFAULT '[]')`
);
db.exec("DELETE FROM captains WHERE id LIKE 'cap_test_%'");
db.exec("DELETE FROM wallets WHERE user_id LIKE 'cap_test_%'");

const staleFar = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
db.prepare(
  `INSERT INTO captains (id, user_id, full_name, phone, national_id, zone_name,
     vehicle_type, vehicle_model, plate_number, allowed_services_json,
     verification_status, availability_status, lat, lng, cash_on_hand, cash_limit,
     rating_avg, acceptance_rate, idle_minutes, location_updated_at)
   VALUES (?, ?, ?, ?, ?, ?, 'moto', 'test', '123', ?, 'approved', 'available',
     24.610387, 46.7192785, 0, 1000, 4.5, 95, 30, ?)`
).run(
  'cap_test_zone',
  'cap_test_zone',
  'كابتن اختبار المنطقة',
  '01000000001',
  '00000000000001',
  'وسط مدينة المنزلة',
  JSON.stringify(['stores', 'pharmacy']),
  staleFar
);
db.prepare(
  `INSERT INTO wallets (id, user_id, owner_name, owner_type, available_balance, is_frozen)
   VALUES ('wal_cap_test_zone', 'cap_test_zone', 'كابتن اختبار المنطقة', 'captain', 100, 0)`
).run();

assert.equal(
  normalizeZoneName('وسط مدينة المنزلة (شارع حسن طوبار وبورسعيد)'),
  normalizeZoneName('وسط مدينة المنزلة')
);

const withZone = runSmartDispatch({
  service_type: 'stores',
  pickup_lat: 31.1583,
  pickup_lng: 31.9369,
  prefer_nearest: true,
  pickup_zone_name: 'وسط مدينة المنزلة (شارع حسن طوبار وبورسعيد)',
});
assert.equal(withZone.winner?.captain_id, 'cap_test_zone', 'zone fallback must assign the captain');
assert.ok(withZone.winner?.fallback_reason, 'winner must be marked as eligible fallback');

// Delivery to a village / another town must not exclude the central
// Manzala captain, even with stale far-away GPS. pickup_zone_name here
// simulates the old call sites that passed order.zone_name (the
// customer's delivery zone) into dispatch.
for (const deliveryZone of ['قرية العزيزة', 'نطاق المطرية المجاور', 'قرية الطوابرة']) {
  const villageOrder = runSmartDispatch({
    service_type: 'stores',
    pickup_lat: 31.1583,
    pickup_lng: 31.9369,
    prefer_nearest: true,
    pickup_zone_name: deliveryZone,
  });
  assert.equal(
    villageOrder.winner?.captain_id,
    'cap_test_zone',
    `eligible central captain must take a ${deliveryZone} delivery`
  );
}

// Live regression 2026-12-20: two available captains in the order zone
// were both financially blocked (cash cap reached / wallet at zero), so
// dispatch returned no winner silently. The exclusion reasons must name
// each captain and the exact blocker instead of a silent null.
db.exec("DELETE FROM captains WHERE id LIKE 'cap_test_blocked_%'");
db.exec("DELETE FROM wallets WHERE user_id LIKE 'cap_test_blocked_%'");
const insertCaptain = db.prepare(
  `INSERT INTO captains (id, user_id, full_name, phone, national_id, zone_name,
     vehicle_type, vehicle_model, plate_number, allowed_services_json,
     verification_status, availability_status, lat, lng, cash_on_hand, cash_limit,
     rating_avg, acceptance_rate, idle_minutes, location_updated_at)
   VALUES (?, ?, ?, ?, ?, 'وسط مدينة المنزلة', 'moto', 'test', '123', ?,
     'approved', 'available', 24.610387, 46.7192785, ?, 1000, 4.5, 95, 30, ?)`
);
insertCaptain.run(
  'cap_test_blocked_cash', 'cap_test_blocked_cash', 'كابتن عدى السقف',
  '01000000002', '00000000000002', JSON.stringify(['stores', 'pharmacy']), 1058, staleFar
);
insertCaptain.run(
  'cap_test_blocked_wallet', 'cap_test_blocked_wallet', 'كابتن محفظته صفر',
  '01000000003', '00000000000003', JSON.stringify(['stores', 'pharmacy']), 0, staleFar
);
db.prepare(
  `INSERT INTO wallets (id, user_id, owner_name, owner_type, available_balance, is_frozen)
   VALUES ('wal_cap_test_blocked_cash', 'cap_test_blocked_cash', 'كابتن عدى السقف', 'captain', 82, 0),
          ('wal_cap_test_blocked_wallet', 'cap_test_blocked_wallet', 'كابتن محفظته صفر', 'captain', 0, 0)`
).run();
// Make the eligible captain unavailable so only the blocked pair remains.
db.prepare("UPDATE captains SET availability_status = 'offline' WHERE id = 'cap_test_zone'").run();
const blocked = runSmartDispatch({
  service_type: 'stores',
  pickup_lat: 31.1583,
  pickup_lng: 31.9369,
  prefer_nearest: true,
  pickup_zone_name: 'وسط مدينة المنزلة (شارع حسن طوبار وبورسعيد)',
});
assert.equal(blocked.winner, null, 'financially blocked captains must not be auto-assigned');
const cashBlock = blocked.excluded.find((e) => e.captain_id === 'cap_test_blocked_cash');
const walletBlock = blocked.excluded.find((e) => e.captain_id === 'cap_test_blocked_wallet');
assert.equal(cashBlock?.code, 'cash_cap_reached');
assert.match(cashBlock?.reason || '', /1058/);
assert.equal(walletBlock?.code, 'wallet_zero_balance');
// Once an eligible captain is available again, assignment succeeds
// despite stale/far GPS, whatever the delivery zone.
db.prepare("UPDATE captains SET availability_status = 'available' WHERE id = 'cap_test_zone'").run();
const recovered = runSmartDispatch({
  service_type: 'stores',
  pickup_lat: 31.1583,
  pickup_lng: 31.9369,
  prefer_nearest: true,
  pickup_zone_name: 'وسط مدينة المنزلة (شارع حسن طوبار وبورسعيد)',
});
assert.equal(recovered.winner?.captain_id, 'cap_test_zone', 'eligible captain must be assigned');

console.log('dispatch-zone-fallback: OK');
