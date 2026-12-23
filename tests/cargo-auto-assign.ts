// Cargo moves auto-assign to the best available cargo captain and the
// admin is notified either way (assigned to whom, or why still pending).
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-cargo-auto-test.db npx tsx tests/cargo-auto-assign.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import {
  autoAssignCargoMove,
  initCargoMovingSchema,
  sweepPendingCargoMoves,
  respondCargoCaptainOffer,
} from '../src/server/cargoMoving.ts';

initDatabase();
initCargoMovingSchema();

const insertCaptain = db.prepare(
  `INSERT INTO captains
   (id, user_id, full_name, phone, national_id, zone_name, vehicle_type, vehicle_model,
    plate_number, allowed_services_json, is_eligible_for_rides,
    verification_status, availability_status, lat, lng, location_updated_at)
   VALUES (?, ?, ?, ?, ?, 'وسط المنزلة', ?, 'test', ?, ?, 0, 'approved', ?, ?, ?, datetime('now'))`
);
const insertWallet = db.prepare(
  `INSERT INTO wallets (id, user_id, owner_name, owner_type, available_balance)
   VALUES (?, ?, ?, 'captain', 100)`
);
function captain(id: string, name: string, vehicle: string, services: string, avail: string, lat: number, lng: number) {
  insertCaptain.run(id, id, name, `010${id.length}${id.charCodeAt(4)}000000`.slice(0,11), `nid_${id}`, vehicle, `P-${id}`, services, avail, lat, lng);
  insertWallet.run(`wal_${id}`, id, name);
}
// Nearest tricycle is already carrying an active cargo move.
captain('cap_busy', 'مشغول', 'tricycle', '["parcels","cargo"]', 'available', 31.1501, 31.9301);
// Next-nearest free tricycle: the expected winner.
captain('cap_near', 'الأقرب', 'tricycle', '["parcels","cargo"]', 'available', 31.151, 31.931);
captain('cap_far', 'الأبعد', 'tricycle', '["parcels","cargo"]', 'available', 31.17, 31.95);
// Wrong vehicle for a tricycle job, offline, and product-only captains.
captain('cap_quarter', 'ربع نقل', 'quarter_truck', '["cargo"]', 'available', 31.1501, 31.9301);
captain('cap_off', 'مقفول', 'tricycle', '["parcels","cargo"]', 'offline', 31.1501, 31.9301);
captain('cap_stores', 'منتجات', 'moto', '["stores","parcels","rides"]', 'available', 31.1501, 31.9301);

let seq = 0;
function move(over: Record<string, unknown> = {}): string {
  seq += 1;
  const id = `cmv_test_${seq}`;
  const row: Record<string, unknown> = {
    id,
    request_number: `MOV-T${seq}`,
    customer_id: 'cust_1',
    customer_name: 'عميل',
    customer_phone: '01000000001',
    vehicle_choice: 'tricycle',
    recommended_vehicle: null,
    final_vehicle: 'tricycle',
    pickup_address: 'المنزلة',
    pickup_lat: 31.15,
    pickup_lng: 31.93,
    dropoff_address: 'العزيزة',
    dropoff_lat: 31.16,
    dropoff_lng: 31.94,
    distance_km: 3,
    items_description: 'كراتين',
    schedule_type: 'immediate',
    scheduled_at: null,
    status: 'pending',
    captain_id: null,
    admin_notes: '',
    delivery_otp: '1234',
    ...over,
  };
  const cols = Object.keys(row);
  db.prepare(
    `INSERT INTO cargo_move_requests (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
  ).run(...cols.map((c) => row[c] as any));
  return id;
}

const pushes: any[] = [];
const broadcasts: any[] = [];
const deps = {
  enqueueSystemPushNotification: (p: any) => pushes.push(p),
  broadcastToRooms: (rooms: string[], payload: Record<string, unknown>) => broadcasts.push({ rooms, payload }),
};

// 1) Immediate tricycle move -> nearest free tricycle, admin + captain +
//    customer all notified, busy/offline/wrong-vehicle/product excluded.
const busyMove = move({ status: 'loading', captain_id: 'cap_busy', captain_name: 'مشغول' });
const m1 = move();
const r1 = autoAssignCargoMove(m1, deps);
assert.equal(r1.offered, true, r1.reason_ar);
assert.equal(r1.captain_id, 'cap_near');
let row1 = db.prepare('SELECT status, captain_id, offered_captain_id FROM cargo_move_requests WHERE id = ?').get(m1) as any;
assert.equal(row1.status, 'pending');
assert.equal(row1.offered_captain_id, 'cap_near');
assert.equal(respondCargoCaptainOffer(m1,'cap_near',true,deps).ok,true);
row1 = db.prepare('SELECT status, captain_id FROM cargo_move_requests WHERE id = ?').get(m1) as any;
assert.equal(row1.status, 'captain_assigned');
assert.equal(row1.captain_id, 'cap_near');
assert.ok(pushes.some((p) => p.targetApp === 'admin' && (p.titleAr.includes('اتعرض')||p.titleAr.includes('قبل'))), 'admin told who got it');
assert.ok(pushes.some((p) => p.targetApp === 'captain' && p.recipientId === 'cap_near'), 'captain notified');
assert.ok(pushes.some((p) => p.targetApp === 'customer' && p.recipientId === 'cust_1'), 'customer notified');
assert.ok(!pushes.some((p) => p.recipientId === 'cap_quarter' || p.recipientId === 'cap_stores'), 'wrong service/vehicle not notified');
assert.ok(r1.excluded.some((e) => e.captain_id === 'cap_busy' && e.code === 'busy_cargo'), 'busy reason recorded');

// 2) Quarter-truck move -> the quarter-truck captain, not a tricycle.
const m2 = move({ vehicle_choice: 'quarter_truck', final_vehicle: 'quarter_truck' });
const r2 = autoAssignCargoMove(m2, deps);
assert.equal(r2.offered, true, r2.reason_ar);
assert.equal(r2.captain_id, 'cap_quarter');

// 3) Help-me-choose with a recommendation -> final vehicle set + assigned.
db.prepare("UPDATE cargo_move_requests SET status = 'delivered' WHERE id = ?").run(m2);
const m3 = move({ vehicle_choice: 'help_me_choose', final_vehicle: null, recommended_vehicle: 'quarter_truck' });
const r3 = autoAssignCargoMove(m3, deps);
assert.equal(r3.offered, true, r3.reason_ar);
assert.equal((db.prepare('SELECT final_vehicle FROM cargo_move_requests WHERE id = ?').get(m3) as any).final_vehicle, 'quarter_truck');

// 4) Help-me-choose without a recommendation -> stays pending, admin alerted.
const adminBefore = pushes.filter((p) => p.targetApp === 'admin').length;
const m4 = move({ vehicle_choice: 'help_me_choose', final_vehicle: null, recommended_vehicle: null });
const r4 = autoAssignCargoMove(m4, deps);
assert.equal(r4.assigned, false);
assert.ok(r4.reason_ar.includes('ساعدني أختار'));
assert.ok(pushes.filter((p) => p.targetApp === 'admin').length > adminBefore, 'admin alerted it is pending');

// 5) Scheduled far ahead -> not assigned yet; sweep assigns it once due.
const m5 = move({
  schedule_type: 'scheduled',
  scheduled_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
});
db.prepare("UPDATE cargo_move_requests SET status = 'delivered' WHERE id IN (?, ?)").run(m1, m3);
const r5 = autoAssignCargoMove(m5, deps);
assert.equal(r5.offered, true, 'scheduled driver offered immediately per أنس');
assert.equal(respondCargoCaptainOffer(m5, r5.captain_id!, true, deps).ok, true);
assert.equal((db.prepare('SELECT status FROM cargo_move_requests WHERE id = ?').get(m5) as any).status, 'captain_assigned');

// 6) Admin unassign marker: sweep must not undo the admin.
const m6 = move({ admin_notes: '[auto-assign:off]' });
assert.equal(autoAssignCargoMove(m6, deps).assigned, false);
sweepPendingCargoMoves(deps);
assert.equal((db.prepare('SELECT captain_id FROM cargo_move_requests WHERE id = ?').get(m6) as any).captain_id, null);

// 7) Nobody available -> pending with reasons, admin alerted once here.
db.prepare("UPDATE captains SET availability_status = 'offline'").run();
const m7 = move();
const r7 = autoAssignCargoMove(m7, deps);
assert.equal(r7.assigned, false);
assert.ok(r7.reason_ar.includes('مفيش سواق نقل متاح'));
assert.ok(pushes.some((p) => p.targetApp === 'admin' && p.category === 'alert'), 'admin alert on no captain');

console.log('cargo-auto-assign: ALL PASS');
