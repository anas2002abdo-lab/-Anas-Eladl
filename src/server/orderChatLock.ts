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
