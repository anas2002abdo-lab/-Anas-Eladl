// Order chat locks for sending once the order is delivered.
// Everyone can still read the old conversation; only admin intervention
// (and the automatic post-delivery rating message, which is inserted
// directly by the server) can add anything after delivery.

export const ORDER_CHAT_LOCKED_MESSAGE_AR =
  'تم تسليم الطلب، والشات مقفول للإرسال. تقدر تشوف الرسائل القديمة بس، ولو محتاج حاجة كلّم الدعم.';

export interface OrderChatLockOrder {
  status?: unknown;
  delivered_at?: unknown;
}

export function isOrderChatLocked(order: OrderChatLockOrder | null | undefined): boolean {
  if (!order) return false;
  if (String(order.status || '').trim().toLowerCase() === 'delivered') return true;
  // Refunded/closed after a real delivery still counts as delivered.
  const deliveredAt = order.delivered_at;
  return deliveredAt !== null && deliveredAt !== undefined && String(deliveredAt).trim() !== '';
}

export function canSendOrderChatMessage(args: {
  order: OrderChatLockOrder | null | undefined;
  isAdmin: boolean;
}): { allowed: boolean; locked: boolean } {
  const locked = isOrderChatLocked(args.order);
  return { locked, allowed: !locked || args.isAdmin };
}

// ── Pharmacy prescription quote + chat phases ─────────────────────────────
// A prescription order has two chats in sequence, never at the same time:
//   1. pharmacy chat — customer ↔ pharmacy, from the quote until the
//      captain picks the order up from the pharmacy.
//   2. captain chat — customer ↔ captain, from pickup until delivery.
// After delivery both are read-only (the lock above).

export type OrderChatPhase = 'pharmacy' | 'captain' | 'general' | 'closed';

export interface PharmacyChatOrder {
  status?: unknown;
  delivered_at?: unknown;
  captain_picked_up_at?: unknown;
  order_channel?: unknown;
  merchant_type?: unknown;
  prescription_image_url?: unknown;
}

export interface PharmacyChatSection {
  merchant_type?: unknown;
  order_channel?: unknown;
  prescription_image_url?: unknown;
  prep_status?: unknown;
  captain_picked_up_at?: unknown;
}

export function isPharmacyPrescriptionOrder(
  order: PharmacyChatOrder | null | undefined,
  sections: PharmacyChatSection[] = []
): boolean {
  const channel = String(order?.order_channel || '').toLowerCase();
  if (channel === 'prescription' || channel === 'pharmacy_prescription') return true;
  if (String(order?.merchant_type || '').toLowerCase() === 'pharmacy') return true;
  if (String(order?.prescription_image_url || '').trim()) return true;
  return sections.some((s) => {
    const sc = String(s.order_channel || '').toLowerCase();
    return (
      sc === 'prescription' ||
      sc === 'pharmacy_prescription' ||
      String(s.merchant_type || '').toLowerCase() === 'pharmacy' ||
      Boolean(String(s.prescription_image_url || '').trim())
    );
  });
}

export function isOrderPickedUpByCaptain(
  order: PharmacyChatOrder | null | undefined,
  sections: PharmacyChatSection[] = []
): boolean {
  const status = String(order?.status || '').trim().toLowerCase();
  if (['picked_up', 'on_the_way', 'delivered'].includes(status)) return true;
  if (String(order?.captain_picked_up_at || '').trim()) return true;
  return sections.some(
    (s) =>
      Boolean(String(s.captain_picked_up_at || '').trim()) ||
      ['on_the_way', 'delivered'].includes(String(s.prep_status || '').trim().toLowerCase())
  );
}

export function getOrderChatPhase(
  order: PharmacyChatOrder | null | undefined,
  sections: PharmacyChatSection[] = []
): OrderChatPhase {
  if (isOrderChatLocked(order)) return 'closed';
  if (!isPharmacyPrescriptionOrder(order, sections)) return 'general';
  return isOrderPickedUpByCaptain(order, sections) ? 'captain' : 'pharmacy';
}

export const PHARMACY_CHAT_LOCKED_MESSAGE_AR =
  'شات الصيدلية اتقفل بعد استلام الكابتن للأوردر، والكلام دلوقتي مع الكابتن.';
export const CAPTAIN_CHAT_NOT_OPEN_MESSAGE_AR =
  'شات الكابتن بيفتح بعد ما يستلم الأوردر من الصيدلية، والكلام دلوقتي مع الصيدلية.';

export function canSendInChatPhase(args: {
  phase: OrderChatPhase;
  role: string;
  isAdmin: boolean;
}): { allowed: boolean; reasonAr: string | null } {
  if (args.isAdmin) return { allowed: true, reasonAr: null };
  const role = String(args.role || '').trim().toLowerCase();
  if (args.phase === 'closed') return { allowed: false, reasonAr: ORDER_CHAT_LOCKED_MESSAGE_AR };
  if (args.phase === 'general') return { allowed: true, reasonAr: null };
  if (args.phase === 'pharmacy') {
    return role === 'customer' || role === 'merchant'
      ? { allowed: true, reasonAr: null }
      : { allowed: false, reasonAr: CAPTAIN_CHAT_NOT_OPEN_MESSAGE_AR };
  }
  // captain phase
  return role === 'customer' || role === 'captain'
    ? { allowed: true, reasonAr: null }
    : { allowed: false, reasonAr: PHARMACY_CHAT_LOCKED_MESSAGE_AR };
}

// Which stored channels a role may read. The customer reads both of his
// chats; the pharmacy never reads the captain chat and vice versa.
export function visibleChatChannels(role: string, isAdmin: boolean): string[] {
  if (isAdmin) return ['pharmacy', 'captain', 'general'];
  const r = String(role || '').trim().toLowerCase();
  if (r === 'merchant') return ['pharmacy', 'general'];
  if (r === 'captain') return ['captain', 'general'];
  return ['pharmacy', 'captain', 'general'];
}
