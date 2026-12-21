// Order chat locks for sending after delivery; old messages stay readable.
// Run: npx tsx tests/order-chat-lock.ts
import { readFileSync } from 'fs';
import {
  ORDER_CHAT_LOCKED_MESSAGE_AR,
  canSendOrderChatMessage,
  isOrderChatLocked,
} from '../src/server/orderChatLock.ts';

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

// Before delivery: open for everyone.
for (const status of ['pending', 'preparing', 'ready_for_pickup', 'on_the_way']) {
  assert(!isOrderChatLocked({ status, delivered_at: null }), `${status} must not lock chat`);
  assert(canSendOrderChatMessage({ order: { status }, isAdmin: false }).allowed, `${status} must allow sending`);
}

// After delivery: locked for customer/captain/merchant (non-admin).
assert(isOrderChatLocked({ status: 'delivered', delivered_at: null }), 'delivered must lock chat');
assert(
  !canSendOrderChatMessage({ order: { status: 'delivered' }, isAdmin: false }).allowed,
  'non-admin must not send after delivery'
);
// Closed/refunded after a real delivery is still delivered.
assert(
  isOrderChatLocked({ status: 'refunded', delivered_at: '2026-12-21 10:00:00' }),
  'delivered_at must lock chat even if status moved on'
);
assert(!isOrderChatLocked({ status: 'cancelled', delivered_at: null }), 'cancelled without delivery is not this lock');
assert(!isOrderChatLocked(null) && !isOrderChatLocked(undefined), 'missing order must not lock');

// Admin intervention stays possible after delivery.
assert(
  canSendOrderChatMessage({ order: { status: 'delivered' }, isAdmin: true }).allowed,
  'admin must still be able to intervene after delivery'
);
assert(ORDER_CHAT_LOCKED_MESSAGE_AR.includes('مقفول للإرسال'), 'lock message must explain read-only chat');

// Wiring: server blocks the POST (not just the UI), GET reports the lock,
// and customer/captain/web composers hide behind the locked banner.
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
assert(server.includes("code: 'ORDER_CHAT_LOCKED'"), 'server POST must reject with ORDER_CHAT_LOCKED');
assert(server.includes('chat_locked_for_me'), 'server GET must report chat_locked_for_me');
const postIdx = server.indexOf("app.post('/api/orders/:id/chat'");
const lockIdx = server.indexOf("code: 'ORDER_CHAT_LOCKED'", postIdx);
const insertIdx = server.indexOf('INSERT INTO order_chat_messages', postIdx);
assert(postIdx >= 0 && lockIdx > postIdx && insertIdx > lockIdx, 'lock check must run before inserting a message');

for (const path of [
  '../mobile/otlobha_customer/lib/screens/order_chat_screen.dart',
  '../mobile/otlobha_captain/lib/screens/captain_order_chat_screen.dart',
  '../src/components/OrderChatPage.tsx',
]) {
  const src = readFileSync(new URL(path, import.meta.url), 'utf8');
  assert(src.includes('الشات مقفول للإرسال'), `${path} must show the locked banner`);
  assert(src.includes('chat_locked_for_me'), `${path} must read chat_locked_for_me from the server`);
}

console.log('order-chat-lock: ALL PASS');
