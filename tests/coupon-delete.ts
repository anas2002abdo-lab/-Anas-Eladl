// Coupon permanent deletion: coupon row is removed and scratch-card links
// are cleared without deleting the historical scratch card.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-coupon-delete-test.db npx tsx tests/coupon-delete.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { initScratchCouponTables } from '../src/server/scratchCouponSystem.ts';
import { deleteCouponById } from '../src/server/couponDeletion.ts';

initDatabase();
initScratchCouponTables();

db.prepare('DELETE FROM scratch_coupon_cards WHERE id = ?').run('card_delete_test');
db.prepare('DELETE FROM coupons WHERE id = ?').run('cpn_delete_test');
db.prepare(
  `INSERT INTO coupons
     (id, code, applicable_services_json, discount_type, discount_value, max_discount, min_order_amount, funded_by, usage_limit_total, is_active)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
).run('cpn_delete_test', 'DELETE-ME', '["stores"]', 'fixed', 15, 15, 100, 'platform', 1, 1);
db.prepare(
  `INSERT INTO scratch_coupon_cards
     (id, customer_id, coupon_id, coupon_code, status, keys_spent, prize_name_ar, discount_type, discount_value)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
).run('card_delete_test', 'cust_delete_test', 'cpn_delete_test', 'DELETE-ME', 'scratched', 1, 'خصم 15 جنيه', 'fixed', 15);

const deleted = deleteCouponById('cpn_delete_test');
assert.deepEqual(deleted, { id: 'cpn_delete_test', code: 'DELETE-ME' });
assert.equal(db.prepare('SELECT id FROM coupons WHERE id = ?').get('cpn_delete_test'), undefined);

const card = db
  .prepare('SELECT coupon_id, coupon_code FROM scratch_coupon_cards WHERE id = ?')
  .get('card_delete_test') as { coupon_id: string | null; coupon_code: string };
assert.equal(card.coupon_id, null, 'scratch card must not point at a deleted coupon');
assert.equal(card.coupon_code, 'DELETE-ME', 'historical scratch-card code is preserved');

assert.equal(deleteCouponById('cpn_delete_test'), null, 'deleting a missing coupon returns null');
assert.equal(deleteCouponById(''), null, 'empty coupon id returns null');

console.log('coupon-delete: OK');
