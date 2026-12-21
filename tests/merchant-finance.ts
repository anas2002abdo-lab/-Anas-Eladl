// Merchant finance dashboard: sales, platform commission, net due,
// settled vs remaining from delivered orders + daily-shift settlements.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-merchant-finance-test.db npx tsx tests/merchant-finance.ts
import { db, initDatabase } from '../src/server/db.ts';
import { ensureCommissionSchema } from '../src/server/commissionSystem.ts';
import { settleDailyShiftParty } from '../src/server/dailyShift.ts';
import { buildMerchantFinance } from '../src/server/merchantFinance.ts';

initDatabase();
ensureCommissionSchema();

db.prepare(
  `INSERT INTO merchants (id, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, commission_rate)
   VALUES ('mer_fin_1', 'متجر حسابات', 'Finance Store', 'supermarket', 'main', 'وسط مدينة المنزلة', '01000000033', 10)`
).run();
db.prepare(
  `INSERT INTO merchants (id, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, commission_rate)
   VALUES ('mer_fin_2', 'متجر آخر', 'Other Store', 'supermarket', 'main', 'وسط مدينة المنزلة', '01000000044', 10)`
).run();

// Cash delivered: sales 200, commission 10% = 20, net 180.
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, zone_name, address_landmark, order_channel, status, subtotal, delivery_fee, total_amount, payment_method, delivered_at)
   VALUES ('ord_fin_cash', 'OTL-FIN-1', 'عميل', '0100', 'mer_fin_1', 'متجر حسابات', 'supermarket', 'وسط مدينة المنزلة', 'x', 'catalog', 'delivered', 200, 20, 220, 'cash', datetime('now'))`
).run();
// Network delivered: sales 100, commission 10, net 90.
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, zone_name, address_landmark, order_channel, status, subtotal, delivery_fee, total_amount, payment_method, delivered_at)
   VALUES ('ord_fin_net', 'OTL-FIN-2', 'عميل', '0100', 'mer_fin_1', 'متجر حسابات', 'supermarket', 'وسط مدينة المنزلة', 'x', 'catalog', 'delivered', 100, 10, 110, 'vodafone_cash', datetime('now'))`
).run();
// Not delivered and other merchant: must not count.
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, zone_name, address_landmark, order_channel, status, subtotal, delivery_fee, total_amount, payment_method, delivered_at)
   VALUES ('ord_fin_open', 'OTL-FIN-3', 'عميل', '0100', 'mer_fin_1', 'متجر حسابات', 'supermarket', 'وسط مدينة المنزلة', 'x', 'catalog', 'preparing', 500, 20, 520, 'cash', datetime('now'))`
).run();
db.prepare(
  `INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, zone_name, address_landmark, order_channel, status, subtotal, delivery_fee, total_amount, payment_method, delivered_at)
   VALUES ('ord_fin_other', 'OTL-FIN-4', 'عميل', '0100', 'mer_fin_2', 'متجر آخر', 'supermarket', 'وسط مدينة المنزلة', 'x', 'catalog', 'delivered', 999, 20, 1019, 'cash', datetime('now'))`
).run();

let data: any = buildMerchantFinance('mer_fin_1', 30);
if (!data) throw new Error('finance data missing');
if (data.summary.orders_count !== 2) throw new Error(`orders wrong: ${JSON.stringify(data.summary)}`);
if (data.summary.sales !== 300) throw new Error(`sales wrong: ${data.summary.sales}`);
if (data.summary.commission !== 30) throw new Error(`commission wrong: ${data.summary.commission}`);
if (data.summary.net_due !== 270) throw new Error(`net wrong: ${data.summary.net_due}`);
if (data.summary.settled_amount !== 0 || data.summary.remaining_amount !== 270) throw new Error('settled/remaining wrong before settle');
if (data.summary.remaining_cash !== 180 || data.summary.remaining_network !== 90) throw new Error('cash/network split wrong');
if (data.orders.length !== 2 || data.settlements.length !== 0) throw new Error('rows wrong before settle');

// Settle through the daily shift: both orders become settled, remaining 0.
const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const to = new Date(Date.now() + 60 * 1000).toISOString();
settleDailyShiftParty({ partyType: 'merchant', partyId: 'mer_fin_1', from, to, settledBy: 'أنس', settledByRole: 'super_admin' });

data = buildMerchantFinance('mer_fin_1', 30);
if (data.summary.settled_amount !== 270 || data.summary.settled_orders !== 2) throw new Error(`settled wrong: ${JSON.stringify(data.summary)}`);
if (data.summary.remaining_amount !== 0 || data.summary.remaining_orders !== 0) throw new Error('remaining must be zero after settle');
if (!data.orders.every((o: any) => o.settled)) throw new Error('orders must show settled');
if (data.settlements.length !== 1 || data.settlements[0].net_paid !== 270) throw new Error(`settlements wrong: ${JSON.stringify(data.settlements)}`);

// Unknown merchant -> null (404 in route).
if (buildMerchantFinance('mer_nope', 30) !== null) throw new Error('unknown merchant must be null');

console.log('merchant-finance: OK');
