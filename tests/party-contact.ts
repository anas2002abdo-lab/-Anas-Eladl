// Admin phone change + settlement/phone notifications for merchant & captain.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-party-contact-test.db npx tsx tests/party-contact.ts
import { db, initDatabase } from '../src/server/db.ts';
import { changePartyPhone, notifyPartyPhoneChanged, notifyPartySettlement } from '../src/server/partyContact.ts';

initDatabase();

db.prepare(
  `INSERT INTO merchants (id, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, whatsapp_phone, commission_rate)
   VALUES ('mer_pc_1', 'متجر رقم', 'Phone Store', 'supermarket', 'main', 'وسط مدينة المنزلة', '01000000011', '01000000011', 10)`
).run();
db.prepare(
  `INSERT INTO captains (id, user_id, full_name, phone, national_id, zone_name, vehicle_type, vehicle_model, plate_number, allowed_services_json, lat, lng, cash_on_hand)
   VALUES ('cap_pc_1', 'cap_pc_1', 'كابتن رقم', '01000000022', '123', 'وسط مدينة المنزلة', 'motorcycle', 'x', '1', '[]', 0, 0, 0)`
).run();

// Merchant phone change syncs WhatsApp (was same as old phone).
const mc = changePartyPhone('merchant', 'mer_pc_1', '0100 999 8877');
if (mc.new_phone !== '01009998877' || mc.old_phone !== '01000000011') throw new Error(`merchant change wrong ${JSON.stringify(mc)}`);
const mer = db.prepare('SELECT phone, whatsapp_phone FROM merchants WHERE id = ?').get('mer_pc_1') as any;
if (mer.phone !== '01009998877' || mer.whatsapp_phone !== '01009998877') throw new Error('merchant phone/whatsapp not updated');

// Captain phone change.
const cc = changePartyPhone('captain', 'cap_pc_1', '01112223334');
const cap = db.prepare('SELECT phone FROM captains WHERE id = ?').get('cap_pc_1') as any;
if (cap.phone !== '01112223334' || cc.old_phone !== '01000000022') throw new Error('captain phone not updated');

// Invalid / same / conflict rejected.
for (const bad of ['123', '01009998877']) {
  let threw = false;
  try { changePartyPhone('merchant', 'mer_pc_1', bad); } catch { threw = true; }
  if (!threw) throw new Error(`bad phone accepted: ${bad}`);
}
db.prepare(
  `INSERT INTO merchants (id, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, commission_rate)
   VALUES ('mer_pc_2', 'متجر تاني', 'Other', 'supermarket', 'main', 'وسط مدينة المنزلة', '01055556666', 10)`
).run();
let conflictThrew = false;
try { changePartyPhone('merchant', 'mer_pc_2', '01009998877'); } catch { conflictThrew = true; }
if (!conflictThrew) throw new Error('conflicting phone accepted');

// Notifications land in the notifications table for the right recipient/app.
await notifyPartyPhoneChanged(mc);
await notifyPartySettlement({
  party_type: 'merchant', party_id: 'mer_pc_1', orders_count: 4,
  gross_amount: 651, commission_amount: 65.1, cash_amount: 585.9, network_amount: 0,
});
await notifyPartySettlement({
  party_type: 'captain', party_id: 'cap_pc_1', orders_count: 3,
  gross_amount: 500, commission_amount: 30, cash_amount: 400, network_amount: 70,
});

const notifs = db
  .prepare('SELECT target_app, recipient_id, title_ar, body_ar, deep_link FROM notifications ORDER BY rowid')
  .all() as any[];
if (notifs.length !== 3) throw new Error(`expected 3 notifications, got ${notifs.length}`);
if (notifs[0].target_app !== 'merchant' || notifs[0].recipient_id !== 'mer_pc_1' || !notifs[0].body_ar.includes('01009998877'))
  throw new Error(`phone notification wrong ${JSON.stringify(notifs[0])}`);
if (notifs[1].target_app !== 'merchant' || !notifs[1].title_ar.includes('تمت التسوية') || !notifs[1].body_ar.includes('585.90'))
  throw new Error(`merchant settlement notification wrong ${JSON.stringify(notifs[1])}`);
// Merchant settlement carries deep_link=finance: the app refreshes
// «حساباتي» on this event only, with no periodic polling.
if (notifs[1].deep_link !== 'finance') throw new Error(`merchant settlement deep_link wrong ${JSON.stringify(notifs[1])}`);
if (notifs[2].target_app !== 'captain' || notifs[2].recipient_id !== 'cap_pc_1' || !notifs[2].title_ar.includes('تمت التسوية'))
  throw new Error(`captain settlement notification wrong ${JSON.stringify(notifs[2])}`);

console.log('party-contact: ALL PASS');
