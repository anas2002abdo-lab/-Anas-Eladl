// Regression test: an available, approved captain whose recorded GPS is
// stale/implausibly far (e.g. another city) must still be auto-assigned
// when he is registered in the order's own zone, instead of the order
// staying unassigned while direct assignment of the same captain works.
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
assert.ok(withZone.winner?.fallback_reason, 'winner must be marked as zone fallback');

const wrongZone = runSmartDispatch({
  service_type: 'stores',
  pickup_lat: 31.1583,
  pickup_lng: 31.9369,
  prefer_nearest: true,
  pickup_zone_name: 'قرية الطوابرة',
});
assert.equal(wrongZone.winner, null, 'fallback must not assign a captain from another zone');

console.log('dispatch-zone-fallback: OK');
