// Daily shift accounts: delivered orders -> captain/merchant tables ->
// settle zeroes the party and logs the operation.
// Run with a throwaway DB: OTLOBHA_DB_PATH=/tmp/otlobha-daily-shift-test.db npx tsx tests/daily-shift.ts
import { db, initDatabase } from '../src/server/db.ts';
import { ensureCommissionSchema } from '../src/server/commissionSystem.ts';
import { buildDailyShiftReport, settleDailyShiftParty } from '../src/server/dailyShift.ts';
import { ADMIN_DATA_SECTIONS, buildWorkbook } from '../src/server/adminDataTools.ts';

initDatabase();
ensureCommissionSchema();
// Known commission rates: captain 10% of delivery fee, merchant default 5%.
db.prepare(
  "UPDATE commission_settings SET captain_delivery_commission_pct = 10, default_merchant_commission_pct = 5 WHERE id = 'default'"
).run();

db.prepare(
  `INSERT INTO captains (id, user_id, full_name, phone, national_id, zone_name, vehicle_type, vehicle_model, plate_number, allowed_services_json, lat, lng, cash_on_hand)
   VALUES ('cap_shift_1', 'u1', 'كابتن وردية', '01000000011', 'nid1', 'وسط مدينة المنزلة', 'motorcycle', 'x', 'أ ب 1', '[]', 31, 31, 180)`
).run();
db.prepare(
  `INSERT INTO merchants (id, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, whatsapp_phone, commission_rate)
   VALUES ('mer_shift_1', 'متجر وردية', 'Shift Store', 'supermarket', 'main', 'وسط مدينة المنزلة', '01000000022', '01000000022', 10)`
).run();

// Cash order: subtotal 200 + delivery 20 = 220. Captain cash due 200, captain
// commission 2, merchant commission 20, merchant cash due 180.
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, captain_id, captain_name, zone_name, address_landmark, order_channel, status, subtotal, delivery_fee, total_amount, payment_method, delivered_at)
   VALUES ('ord_shift_cash', 'OTL-SHIFT-1', 'عميل', '0100', 'mer_shift_1', 'متجر وردية', 'supermarket', 'cap_shift_1', 'كابتن وردية', 'وسط مدينة المنزلة', 'x', 'catalog', 'delivered', 200, 20, 220, 'cash', datetime('now'))`
).run();
// Vodafone Cash order: subtotal 100 + delivery 10 = 110 (network).
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, captain_id, captain_name, zone_name, address_landmark, order_channel, status, subtotal, delivery_fee, total_amount, payment_method, delivered_at)
   VALUES ('ord_shift_net', 'OTL-SHIFT-2', 'عميل', '0100', 'mer_shift_1', 'متجر وردية', 'supermarket', 'cap_shift_1', 'كابتن وردية', 'وسط مدينة المنزلة', 'x', 'catalog', 'delivered', 100, 10, 110, 'vodafone_cash', datetime('now'))`
).run();
// Outside the period / not delivered: must not count.
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, captain_id, captain_name, zone_name, address_landmark, order_channel, status, subtotal, delivery_fee, total_amount, payment_method, delivered_at)
   VALUES ('ord_shift_old', 'OTL-SHIFT-3', 'عميل', '0100', 'mer_shift_1', 'متجر وردية', 'supermarket', 'cap_shift_1', 'كابتن وردية', 'وسط مدينة المنزلة', 'x', 'catalog', 'delivered', 999, 99, 1098, 'cash', datetime('now', '-3 days'))`
).run();

const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const to = new Date(Date.now() + 60 * 1000).toISOString();
const report = buildDailyShiftReport(from, to);

const captain = report.captains.find((c) => c.id === 'cap_shift_1');
if (!captain) throw new Error('captain missing from shift report');
if (captain.orders_count !== 2 || captain.gross_amount !== 330) throw new Error(`captain gross wrong: ${JSON.stringify(captain)}`);
if (captain.commission_amount !== 3) throw new Error(`captain commission wrong: ${captain.commission_amount}`);
if (captain.cash_amount !== 200) throw new Error(`captain cash wrong: ${captain.cash_amount}`);
if (captain.network_amount !== 110) throw new Error(`captain network wrong: ${captain.network_amount}`);
if (captain.phone !== '01000000011') throw new Error('captain phone missing');

const merchant = report.merchants.find((m) => m.id === 'mer_shift_1');
if (!merchant) throw new Error('merchant missing from shift report');
if (merchant.orders_count !== 2 || merchant.gross_amount !== 300) throw new Error(`merchant gross wrong: ${JSON.stringify(merchant)}`);
if (merchant.commission_amount !== 30) throw new Error(`merchant commission wrong: ${merchant.commission_amount}`);
if (merchant.cash_amount !== 180) throw new Error(`merchant cash due wrong: ${merchant.cash_amount}`);
if (merchant.network_amount !== 90) throw new Error(`merchant network due wrong: ${merchant.network_amount}`);

if (report.totals.orders_count !== 2 || report.totals.gross_amount !== 330) throw new Error(`totals wrong: ${JSON.stringify(report.totals)}`);
if (report.totals.commission_amount !== 33) throw new Error(`totals commission wrong: ${report.totals.commission_amount}`);
if (report.totals.cash_amount !== 220 || report.totals.network_amount !== 110) throw new Error(`totals cash/network wrong: ${JSON.stringify(report.totals)}`);

// Settle the captain: logged, zeroed in the report, cash_on_hand reduced by
// the shift cash only (180 held - 200 shift cash floors at 0 here).
const op: any = settleDailyShiftParty({
  partyType: 'captain', partyId: 'cap_shift_1', from, to, settledBy: 'أنس', settledByRole: 'super_admin',
});
if (op.orders_count !== 2 || op.cash_amount !== 200 || op.settled_by !== 'أنس') throw new Error(`operation wrong: ${JSON.stringify(op)}`);
const afterCaptain = buildDailyShiftReport(from, to);
if (afterCaptain.captains.find((c) => c.id === 'cap_shift_1')) throw new Error('captain not zeroed after settle');
if (!afterCaptain.merchants.find((m) => m.id === 'mer_shift_1')) throw new Error('merchant must stay unsettled');
if (afterCaptain.operations.length !== 1) throw new Error('operation not in log');
const held = (db.prepare("SELECT cash_on_hand FROM captains WHERE id = 'cap_shift_1'").get() as any).cash_on_hand;
if (held !== 0) throw new Error(`captain cash_on_hand not zeroed: ${held}`);

// Settling again must fail instead of double-counting.
let threw = false;
try {
  settleDailyShiftParty({ partyType: 'captain', partyId: 'cap_shift_1', from, to, settledBy: 'أنس', settledByRole: 'super_admin' });
} catch { threw = true; }
if (!threw) throw new Error('double settle must fail');

// Settle the merchant too, then the whole shift is zero.
settleDailyShiftParty({ partyType: 'merchant', partyId: 'mer_shift_1', from, to, settledBy: 'أنس', settledByRole: 'super_admin' });
const done = buildDailyShiftReport(from, to);
if (done.captains.length || done.merchants.length || done.totals.orders_count !== 0) throw new Error('shift not fully zeroed');
if (done.operations.length !== 2) throw new Error('both operations must be logged');

// Operations log has its own Excel section like every other admin page.
if (!ADMIN_DATA_SECTIONS.daily_shift) throw new Error('daily_shift data-tools section missing');
const wb = buildWorkbook(ADMIN_DATA_SECTIONS.daily_shift);
if (!wb.SheetNames.includes('سجل عمليات الوردية')) throw new Error('operations log sheet missing from export');

console.log('daily-shift: OK');
