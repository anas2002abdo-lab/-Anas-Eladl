import { db } from './db.ts';

export interface DeletedCoupon {
  id: string;
  code: string;
}

/**
 * Permanently deletes one coupon.
 *
 * Scratch cards keep their historical prize/code fields, but their live
 * coupon link is cleared first so no card points at a deleted coupon.
 * Returns null when the coupon does not exist.
 */
export function deleteCouponById(id: string): DeletedCoupon | null {
  const couponId = String(id || '').trim();
  if (!couponId) return null;

  const remove = db.transaction((): DeletedCoupon | null => {
    const coupon = db
      .prepare('SELECT id, code FROM coupons WHERE id = ?')
      .get(couponId) as DeletedCoupon | undefined;
    if (!coupon) return null;

    const scratchCardsTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'scratch_coupon_cards'")
      .get() as { name: string } | undefined;
    if (scratchCardsTable) {
      db.prepare('UPDATE scratch_coupon_cards SET coupon_id = NULL WHERE coupon_id = ?').run(couponId);
    }

    const result = db.prepare('DELETE FROM coupons WHERE id = ?').run(couponId);
    return result.changes === 1 ? coupon : null;
  });

  return remove();
}
