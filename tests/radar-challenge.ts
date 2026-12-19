// Radar «تحدي المفتاح»: limits, eligibility quota, single-answer, key grant
// into the existing افتحها balance, and افتحها staying untouched.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-radar-test.db npx tsx tests/radar-challenge.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { initRewardsTables, getRewardsSettings } from '../src/server/rewardsSystem.ts';
import {
  initRadarTables,
  getRadarSettings,
  createRadarChallenge,
  answerRadarChallenge,
  egyptDayAndCycle,
  scanRadarChallenges,
} from '../src/server/radarSystem.ts';

initDatabase();
initRewardsTables();
initRadarTables();

// Defaults: disabled, 10/month, 3 eligible.
const defaults = getRadarSettings();
assert.equal(defaults.is_enabled, false, 'radar ships disabled');
assert.equal(defaults.monthly_limit, 10);
assert.equal(defaults.eligible_limit, 3);

// افتحها state before: record, must be identical after radar activity.
const rewardsBefore = getRewardsSettings().is_enabled;

// Disabled radar creates nothing.
assert.equal(createRadarChallenge({ customerId: 'cust_radar', captainId: 'cap_radar' }), null);

db.prepare(
  `INSERT INTO captains (id, user_id, full_name, phone, national_id, zone_name, vehicle_type, vehicle_model, plate_number, allowed_services_json, verification_status, availability_status, lat, lng)
   VALUES ('cap_radar', 'u_radar', 'كابتن رادار', '01000000991', 'nid_radar', 'وسط مدينة المنزلة', 'motorcycle', 'x', 'أ ب 9', '[]', 'approved', 'busy', 31.16, 31.93)`
).run();
db.prepare(
  `INSERT INTO customers (id, email, phone, full_name, status, last_lat, last_lng)
   VALUES ('cust_radar', 'radar@test.local', '01000000992', 'عميل رادار', 'active', 31.1601, 31.9301)`
).run();
// Captain has an active (non-terminal) order => correct answer is "معاه أوردر".
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_name, merchant_type, captain_id, zone_name, address_landmark, order_channel, status)
   VALUES ('ord_radar', 'OTL-RADAR-1', 'عميل', '0100', 'متجر', 'supermarket', 'cap_radar', 'وسط مدينة المنزلة', 'x', 'catalog', 'on_the_way')`
).run();

db.prepare(`UPDATE radar_settings SET is_enabled = 1 WHERE id = 'default'`).run();

// 12 Egypt-local days in one cycle: exactly 10 challenges, exactly 3 eligible.
const base = new Date('2026-12-01T10:00:00Z'); // 12:00 Cairo
const challenges = [];
for (let i = 0; i < 12; i++) {
  const now = new Date(base.getTime() + i * 24 * 3600_000);
  const ch = createRadarChallenge({ customerId: 'cust_radar', captainId: 'cap_radar', now });
  if (ch) challenges.push(ch);
  // Same day again: daily limit blocks a second challenge.
  assert.equal(
    createRadarChallenge({ customerId: 'cust_radar', captainId: 'cap_radar', now }),
    null,
    'one challenge per day'
  );
}
assert.equal(challenges.length, 10, 'monthly limit 10');
assert.equal(challenges.filter((c) => c.is_key_eligible === 1).length, 3, 'exactly 3 key-eligible');
assert.ok(challenges.every((c) => c.captain_has_order === 1), 'captain state frozen at send time');

// Answer all correctly ("معاه أوردر"): exactly 3 keys into افتحها balance.
let granted = 0;
for (const ch of challenges) {
  const res = answerRadarChallenge({
    challengeId: ch.id,
    customerId: 'cust_radar',
    answerHasOrder: true,
    now: new Date(base.getTime() + 3600_000),
  });
  assert.equal(res.ok, true);
  assert.equal(res.correct, true);
  if (res.key_granted) {
    granted += 1;
    assert.match(res.message_ar || '', /كسبت مفتاح جديد/);
  } else {
    assert.match(res.message_ar || '', /حظ أوفر/);
  }
  // Re-answer is rejected, no double grant.
  const again = answerRadarChallenge({
    challengeId: ch.id,
    customerId: 'cust_radar',
    answerHasOrder: true,
    now: new Date(base.getTime() + 3600_000),
  });
  assert.equal(again.ok, false, 'no re-answer');
}
assert.equal(granted, 3, 'exactly 3 keys granted');
const acct = db
  .prepare('SELECT available_keys, total_keys_earned FROM customer_reward_accounts WHERE customer_id = ?')
  .get('cust_radar') as { available_keys: number; total_keys_earned: number };
assert.equal(acct.available_keys, 3, 'keys in افتحها balance');
assert.equal(acct.total_keys_earned, 3);
const ledger = db
  .prepare(`SELECT COUNT(*) AS c FROM reward_key_ledger WHERE customer_id = ? AND reason_type = 'radar_challenge'`)
  .get('cust_radar') as { c: number };
assert.equal(ledger.c, 3, 'ledger entries');

// Wrong answer grants nothing; expired challenge cannot be answered.
db.prepare(
  `INSERT INTO customers (id, email, phone, full_name, status) VALUES ('cust_radar2', 'radar2@test.local', '01000000993', 'عميل 2', 'active')`
).run();
const ch2 = createRadarChallenge({ customerId: 'cust_radar2', captainId: 'cap_radar', now: base });
assert.ok(ch2);
const wrong = answerRadarChallenge({
  challengeId: ch2.id,
  customerId: 'cust_radar2',
  answerHasOrder: false,
  now: new Date(base.getTime() + 3600_000),
});
assert.equal(wrong.correct, false);
assert.equal(wrong.key_granted, false);
assert.match(wrong.message_ar || '', /مش صحيحة/);

const ch3 = createRadarChallenge({
  customerId: 'cust_radar2',
  captainId: 'cap_radar',
  now: new Date(base.getTime() + 24 * 3600_000),
});
assert.ok(ch3);
const expired = answerRadarChallenge({
  challengeId: ch3.id,
  customerId: 'cust_radar2',
  answerHasOrder: true,
  now: new Date(base.getTime() + 24 * 3600_000 + 13 * 3600_000),
});
assert.equal(expired.ok, false, 'expired challenge rejected');

// Egypt timezone: 23:30 UTC = next day in Cairo (UTC+2).
const { dayKey } = egyptDayAndCycle(new Date('2026-12-01T23:30:00Z'), 1);
assert.equal(dayKey, '2026-12-02');

// افتحها on/off untouched by radar.
assert.equal(getRewardsSettings().is_enabled, rewardsBefore, 'افتحها state unchanged');


// Proximity scan: fresh captain near customer with push token => 1 challenge + push; rescan same day => 0.
db.exec(`CREATE TABLE IF NOT EXISTS push_device_tokens (
  id TEXT PRIMARY KEY, user_id TEXT, user_role TEXT, fcm_token TEXT, is_active INTEGER DEFAULT 1)`);
db.prepare(
  `INSERT INTO push_device_tokens (id, user_id, user_role, fcm_token, is_active) VALUES ('tok1', 'cust_scan', 'customer', 'x', 1)`
).run();
db.prepare(
  `INSERT INTO customers (id, email, phone, full_name, status, last_lat, last_lng)
   VALUES ('cust_scan', 'scan@test.local', '01000000994', 'عميل مسح', 'active', 31.1602, 31.9302)`
).run();
const scanNow = new Date();
db.prepare(`UPDATE captains SET location_updated_at = ? WHERE id = 'cap_radar'`)
  .run(scanNow.toISOString().replace('T', ' ').slice(0, 19));
const pushes: any[] = [];
const dispatcher = { enqueueSystemPushNotification: (opts: any) => pushes.push(opts) };
assert.equal(scanRadarChallenges(dispatcher as any, scanNow), 1, 'scan creates one challenge');
assert.equal(pushes.length, 1);
assert.match(pushes[0].bodyAr, /معدّي من منطقتك/);
assert.equal(scanRadarChallenges(dispatcher as any, scanNow), 0, 'no repeat same day');

console.log('radar scan: PASS (proximity + push + no repeat)');

console.log('radar-challenge: ALL PASS (10/month, 3 eligible, 3 keys, daily limit, no re-answer, expiry, Cairo day, افتحها untouched)');
