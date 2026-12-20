// «السلة المتروكة»: cart survives, reminders at 2h/48h, one-time 10 EGP
// discount after 10 days for carts above 300 EGP, redeemed exactly once.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-cart-test.db npx tsx tests/abandoned-cart.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import {
  initAbandonedCartTables,
  getAbandonedCartSettings,
  syncCustomerCart,
  getCustomerCart,
  scanAbandonedCarts,
  peekAbandonedCartDiscount,
  redeemAbandonedCartDiscountInTx,
  clearCustomerCartInTx,
} from '../src/server/abandonedCartSystem.ts';

initDatabase();
initAbandonedCartTables();

const settings = getAbandonedCartSettings();
assert.equal(settings.is_enabled, true);
assert.equal(settings.reminder1_hours, 2);
assert.equal(settings.reminder2_hours, 48);
assert.equal(settings.discount_days, 10);
assert.equal(settings.discount_amount, 10);
assert.equal(settings.discount_min_subtotal, 300);

const pushes: Array<Record<string, unknown>> = [];
const push = {
  enqueueSystemPushNotification: (opts: Record<string, unknown>) => {
    pushes.push(opts);
  },
};

const t0 = new Date('2026-12-01T10:00:00Z');
const bigCart = [
  { cart_key: 'p1', product_id: 'p1', merchant_id: 'm1', name_ar: 'زيت', quantity: 2, unit_price: 200 },
  { cart_key: 'p2', product_id: 'p2', merchant_id: 'm1', name_ar: 'سكر', quantity: 1, unit_price: 100 },
];
const synced = syncCustomerCart({ customerId: 'cust_cart', items: bigCart, now: t0 });
assert.equal(synced.subtotal, 500);
assert.equal(synced.item_count, 3);

// Cart is retrievable (restore after reopening).
assert.equal(getCustomerCart('cust_cart').items.length, 2);

// Nothing before 2 hours.
assert.equal(scanAbandonedCarts(push as never, new Date(t0.getTime() + 1 * 3600_000)), 0);
assert.equal(pushes.length, 0);

// Reminder 1 at 2 hours, deep-links to the cart, mentions items + total.
assert.equal(scanAbandonedCarts(push as never, new Date(t0.getTime() + 2 * 3600_000)), 1);
assert.equal(pushes.length, 1);
assert.equal(pushes[0].deepLink, 'cart');
assert.match(String(pushes[0].bodyAr), /زيت/);
assert.match(String(pushes[0].bodyAr), /500/);

// Re-syncing the identical cart (app reopened) does not restart the clock
// and does not re-send reminder 1.
syncCustomerCart({ customerId: 'cust_cart', items: bigCart, now: new Date(t0.getTime() + 3 * 3600_000) });
assert.equal(scanAbandonedCarts(push as never, new Date(t0.getTime() + 4 * 3600_000)), 0);
assert.equal(pushes.length, 1);

// Reminder 2 at 48 hours.
assert.equal(scanAbandonedCarts(push as never, new Date(t0.getTime() + 48 * 3600_000)), 1);
assert.equal(pushes.length, 2);

// No discount before 10 days; offered at 10 days (500 > 300).
assert.equal(peekAbandonedCartDiscount('cust_cart', 500), 0);
assert.equal(scanAbandonedCarts(push as never, new Date(t0.getTime() + 10 * 24 * 3600_000)), 1);
assert.equal(pushes.length, 3);
assert.match(String(pushes[2].bodyAr), /490/);
assert.match(String(pushes[2].bodyAr), /500/);
assert.equal(peekAbandonedCartDiscount('cust_cart', 500), 10);
// Discount does not apply if the order drops to/below the threshold.
assert.equal(peekAbandonedCartDiscount('cust_cart', 300), 0);

// Redeem exactly once, inside a transaction; cart cleared.
const redeemed = db.transaction(() => redeemAbandonedCartDiscountInTx('cust_cart', 'ord_cart_1'))();
assert.equal(redeemed, true);
assert.equal(peekAbandonedCartDiscount('cust_cart', 500), 0);
assert.equal(getCustomerCart('cust_cart').items.length, 0);
const redeemedAgain = db.transaction(() => redeemAbandonedCartDiscountInTx('cust_cart', 'ord_cart_2'))();
assert.equal(redeemedAgain, false);

// Small cart (<= 300): reminders fire, but no discount after 10 days.
const t1 = new Date('2026-12-01T10:00:00Z');
syncCustomerCart({
  customerId: 'cust_small',
  items: [{ cart_key: 'p9', product_id: 'p9', merchant_id: 'm1', name_ar: 'لبن', quantity: 1, unit_price: 50 }],
  now: t1,
});
scanAbandonedCarts(push as never, new Date(t1.getTime() + 2 * 3600_000));
scanAbandonedCarts(push as never, new Date(t1.getTime() + 48 * 3600_000));
const before = pushes.length;
scanAbandonedCarts(push as never, new Date(t1.getTime() + 10 * 24 * 3600_000));
assert.equal(pushes.length, before, 'no discount push for small cart');
assert.equal(peekAbandonedCartDiscount('cust_small', 500), 0);

// Changing the cart restarts the timers.
const t2 = new Date('2026-12-05T10:00:00Z');
syncCustomerCart({
  customerId: 'cust_small',
  items: [{ cart_key: 'p9', product_id: 'p9', merchant_id: 'm1', name_ar: 'لبن', quantity: 2, unit_price: 50 }],
  now: t2,
});
assert.equal(scanAbandonedCarts(push as never, new Date(t2.getTime() + 1 * 3600_000)), 0);

// Clearing after an order empties the saved cart.
db.transaction(() => clearCustomerCartInTx('cust_small'))();
assert.equal(getCustomerCart('cust_small').items.length, 0);

// Disabled system sends nothing.
syncCustomerCart({ customerId: 'cust_off', items: bigCart, now: t0 });
db.prepare(`UPDATE abandoned_cart_settings SET is_enabled = 0 WHERE id = 'default'`).run();
assert.equal(scanAbandonedCarts(push as never, new Date(t0.getTime() + 30 * 24 * 3600_000)), 0);
db.prepare(`UPDATE abandoned_cart_settings SET is_enabled = 1 WHERE id = 'default'`).run();

console.log('abandoned-cart: ALL PASS');
