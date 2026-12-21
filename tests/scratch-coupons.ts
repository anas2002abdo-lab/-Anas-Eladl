// «كوبون الخدش»: keys -> scratch card -> hidden prize -> reveal activates a
// gift coupon added to rewards: winner uses the code or shares it with a
// friend, one redemption only. Daily limit, budget cap and expiry.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-scratch-test.db npx tsx tests/scratch-coupons.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { initRewardsTables, listMyRewards } from '../src/server/rewardsSystem.ts';
import {
  initScratchCouponTables,
  getScratchSettings,
  issueScratchCard,
  revealScratchCard,
  listScratchCards,
  personalCouponError,
} from '../src/server/scratchCouponSystem.ts';

initDatabase();
initRewardsTables();
initScratchCouponTables();

const settings = getScratchSettings();
assert.equal(settings.is_enabled, true);
assert.equal(settings.keys_per_card, 1);
assert.equal(settings.max_cards_per_customer_per_day, 3);
assert.equal(settings.budget_cap, 25000);
assert.ok(settings.prizes.length >= 3);

// Give the customer keys.
db.prepare(
  `INSERT INTO customer_reward_accounts (customer_id, available_keys, total_keys_earned)
   VALUES ('cust_scratch', 10, 10)
   ON CONFLICT(customer_id) DO UPDATE SET available_keys = 10`
).run();

// Issue: 1 key deducted, prize hidden before scratching.
const card = issueScratchCard('cust_scratch');
assert.equal(card.status, 'issued');
assert.equal(card.prize, null, 'prize must stay hidden before scratching');
const acct = db
  .prepare('SELECT available_keys FROM customer_reward_accounts WHERE customer_id = ?')
  .get('cust_scratch') as { available_keys: number };
assert.equal(acct.available_keys, 9);

// Coupon exists but is inactive until reveal.
const cardRow = db.prepare('SELECT * FROM scratch_coupon_cards WHERE id = ?').get(card.id) as Record<string, unknown>;
const couponBefore = db.prepare('SELECT * FROM coupons WHERE id = ?').get(String(cardRow.coupon_id)) as Record<string, unknown>;
assert.equal(Number(couponBefore.is_active), 0);
assert.equal(String(couponBefore.customer_id), 'cust_scratch');
assert.equal(Number(couponBefore.is_shareable), 1, 'gift code is shareable by default');
assert.equal(Number(couponBefore.usage_limit_total), 1);

// Another customer cannot reveal it.
assert.throws(() => revealScratchCard('cust_other', card.id), /CARD_NOT_FOUND/);

// Reveal: prize + code shown, coupon activated, idempotent.
const revealed = revealScratchCard('cust_scratch', card.id);
assert.equal(revealed.status, 'scratched');
assert.ok(revealed.prize);
assert.match(revealed.prize!.coupon_code, /^SCR-/);
assert.ok(revealed.prize!.discount_value > 0);
const couponAfter = db.prepare('SELECT * FROM coupons WHERE id = ?').get(String(cardRow.coupon_id)) as Record<string, unknown>;
assert.equal(Number(couponAfter.is_active), 1);
const revealedAgain = revealScratchCard('cust_scratch', card.id);
assert.equal(revealedAgain.prize!.coupon_code, revealed.prize!.coupon_code);

// Gift code: winner may use it, or share it — a friend may redeem it too,
// once only (usage_limit_total=1 enforced atomically at checkout). Guests
// must sign in first.
assert.equal(revealed.prize!.shareable, true);
assert.equal(revealed.prize!.added_to_rewards, true);

// The scratched gift must actually appear in «مكافآتي» (my_rewards),
// available with its code, until used or expired.
const myRewards = listMyRewards('cust_scratch');
const gift = myRewards.find((r) => r.source_type === 'scratch_coupon');
assert.ok(gift, 'scratch gift must be listed in my_rewards');
assert.equal(gift!.status, 'available');
assert.equal(gift!.coupon_code, revealed.prize!.coupon_code);
assert.equal(gift!.approval_status, 'approved');
assert.ok(Number(gift!.discount_value) > 0);
assert.ok(gift!.expires_at, 'gift keeps its expiry in my_rewards');
// Other customers do not see it.
assert.equal(listMyRewards('cust_other').filter((r) => r.source_type === 'scratch_coupon').length, 0);
assert.equal(personalCouponError(couponAfter, 'cust_scratch'), null);
assert.equal(personalCouponError(couponAfter, 'cust_other'), null, 'friend can redeem shared gift');
assert.ok(personalCouponError(couponAfter, null), 'guest must sign in');
// With sharing switched off in admin, new cards stay personal.
db.prepare('UPDATE scratch_coupon_settings SET allow_sharing = 0 WHERE id = ?').run('default');
assert.equal(getScratchSettings().allow_sharing, false);
db.prepare('UPDATE scratch_coupon_settings SET allow_sharing = 1 WHERE id = ?').run('default');

// Daily limit: 3 per day (1 already issued today).
issueScratchCard('cust_scratch');
issueScratchCard('cust_scratch');
assert.throws(() => issueScratchCard('cust_scratch'), /DAILY_LIMIT_REACHED/);

// Insufficient keys.
db.prepare(
  `INSERT INTO customer_reward_accounts (customer_id, available_keys) VALUES ('cust_broke', 0)
   ON CONFLICT(customer_id) DO UPDATE SET available_keys = 0`
).run();
assert.throws(() => issueScratchCard('cust_broke'), /INSUFFICIENT_KEYS/);

// Budget cap: shrink cap to just above spent, next card must fail cleanly
// (no key deducted).
const spent = getScratchSettings().spent_budget;
assert.ok(spent > 0);
db.prepare('UPDATE scratch_coupon_settings SET budget_cap = ? WHERE id = ?').run(spent + 1, 'default');
db.prepare(
  `INSERT INTO customer_reward_accounts (customer_id, available_keys) VALUES ('cust_cap', 5)
   ON CONFLICT(customer_id) DO UPDATE SET available_keys = 5`
).run();
assert.throws(() => issueScratchCard('cust_cap'), /BUDGET_CAP_REACHED|NO_PRIZES_AVAILABLE/);
const capAcct = db
  .prepare('SELECT available_keys FROM customer_reward_accounts WHERE customer_id = ?')
  .get('cust_cap') as { available_keys: number };
assert.equal(capAcct.available_keys, 5, 'key must not be deducted when budget cap blocks the card');

// Expiry: an expired card deactivates its coupon and cannot be revealed.
db.prepare('UPDATE scratch_coupon_settings SET budget_cap = 25000 WHERE id = ?').run('default');
const expCard = issueScratchCard('cust_cap');
db.prepare('UPDATE scratch_coupon_cards SET expires_at = ? WHERE id = ?').run(
  new Date(Date.now() - 1000).toISOString(),
  expCard.id
);
assert.throws(() => revealScratchCard('cust_cap', expCard.id), /CARD_EXPIRED/);
const listed = listScratchCards('cust_cap');
assert.equal(listed.find((c) => c.id === expCard.id)?.status, 'expired');
// Unscratched cards never leak into «مكافآتي» (prize stays hidden).
assert.equal(
  listMyRewards('cust_scratch').filter((r) => r.source_type === 'scratch_coupon').length,
  1,
  'only the scratched gift shows in my_rewards, unscratched cards stay hidden'
);
// Once the gift code is redeemed it moves to used in «مكافآتي».
db.prepare('UPDATE coupons SET used_count = 1 WHERE id = ?').run(String(cardRow.coupon_id));
assert.equal(
  listMyRewards('cust_scratch').find((r) => r.source_type === 'scratch_coupon')?.status,
  'used'
);
// A scratched gift past its validity shows expired, not available.
db.prepare('UPDATE coupons SET used_count = 0 WHERE id = ?').run(String(cardRow.coupon_id));
db.prepare('UPDATE scratch_coupon_cards SET expires_at = ? WHERE id = ?').run(
  new Date(Date.now() - 1000).toISOString(),
  card.id
);
assert.equal(
  listMyRewards('cust_scratch').find((r) => r.source_type === 'scratch_coupon')?.status,
  'expired'
);

console.log('scratch-coupons: ALL PASS');
