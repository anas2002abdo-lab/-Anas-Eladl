// Pharmacy prescription: quote approval + pharmacy chat that switches to
// captain chat at pickup and locks after delivery.
// Run: npx tsx tests/pharmacy-prescription-quote-chat.ts
import { readFileSync } from 'fs';
import {
  canSendInChatPhase,
  getOrderChatPhase,
  isPharmacyPrescriptionOrder,
  visibleChatChannels,
} from '../src/server/orderChatLock.ts';

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

const rx = { order_channel: 'prescription', merchant_type: 'pharmacy', prescription_image_url: '/uploads/rx.jpg' };
assert(isPharmacyPrescriptionOrder(rx), 'prescription channel is pharmacy order');
assert(isPharmacyPrescriptionOrder({ merchant_type: 'pharmacy' }), 'pharmacy merchant is pharmacy order');
assert(!isPharmacyPrescriptionOrder({ order_channel: 'catalog', merchant_type: 'stores' }), 'catalog store order is not pharmacy');

// Before pickup: pharmacy chat only.
for (const status of ['awaiting_quote', 'awaiting_quote_approval', 'preparing', 'ready_for_pickup']) {
  assert(getOrderChatPhase({ ...rx, status }) === 'pharmacy', `${status} must be pharmacy chat phase`);
}
assert(canSendInChatPhase({ phase: 'pharmacy', role: 'customer', isAdmin: false }).allowed, 'customer sends to pharmacy');
assert(canSendInChatPhase({ phase: 'pharmacy', role: 'merchant', isAdmin: false }).allowed, 'pharmacy sends to customer');
assert(!canSendInChatPhase({ phase: 'pharmacy', role: 'captain', isAdmin: false }).allowed, 'captain locked before pickup');

// After pickup: captain chat only.
assert(getOrderChatPhase({ ...rx, status: 'on_the_way' }) === 'captain', 'on_the_way is captain chat');
assert(
  getOrderChatPhase({ ...rx, status: 'ready_for_pickup', captain_picked_up_at: '2026-12-21 10:00:00' }) === 'captain',
  'picked_up_at switches to captain chat'
);
assert(canSendInChatPhase({ phase: 'captain', role: 'captain', isAdmin: false }).allowed, 'captain sends after pickup');
assert(canSendInChatPhase({ phase: 'captain', role: 'customer', isAdmin: false }).allowed, 'customer sends to captain');
assert(!canSendInChatPhase({ phase: 'captain', role: 'merchant', isAdmin: false }).allowed, 'pharmacy locked after pickup');

// After delivery: closed for everyone except admin.
assert(getOrderChatPhase({ ...rx, status: 'delivered' }) === 'closed', 'delivered closes chat');
assert(!canSendInChatPhase({ phase: 'closed', role: 'customer', isAdmin: false }).allowed, 'customer locked after delivery');
assert(canSendInChatPhase({ phase: 'closed', role: 'admin', isAdmin: true }).allowed, 'admin can intervene');

// Non-pharmacy orders keep the general chat until delivery.
assert(getOrderChatPhase({ order_channel: 'catalog', merchant_type: 'stores', status: 'preparing' }) === 'general', 'general chat unchanged');

// Reading: pharmacy never reads captain chat and vice versa; customer reads both.
assert(!visibleChatChannels('merchant', false).includes('captain'), 'merchant cannot read captain chat');
assert(!visibleChatChannels('captain', false).includes('pharmacy'), 'captain cannot read pharmacy chat');
assert(visibleChatChannels('customer', false).includes('pharmacy'), 'customer reads pharmacy chat');
assert(visibleChatChannels('customer', false).includes('captain'), 'customer reads captain chat');

// Wiring: quote action, customer decision, phase gate in server.
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
assert(server.includes("action === 'quote'"), 'server handles merchant quote action');
assert(server.includes('awaiting_quote_approval'), 'server has quote approval status');
assert(server.includes("'/api/orders/:id/quote-decision'"), 'server has customer quote decision endpoint');
assert(server.includes('ORDER_CHAT_PHASE_LOCKED'), 'server rejects wrong-phase chat sends');
assert(server.includes('chat_channel'), 'messages store their chat channel');

// Merchant app: prescription image button + chat + send quote.
const merchant = readFileSync(
  new URL('../mobile/otlobha_merchant/lib/screens/merchant_home_screen.dart', import.meta.url),
  'utf8'
);
assert(merchant.includes('عرض صورة الروشتة'), 'merchant app has prescription image button');
assert(merchant.includes('ابعت التسعيرة للزبون'), 'merchant app sends quote to customer');
assert(merchant.includes('MerchantOrderChatScreen'), 'merchant app opens customer chat');

// Customer app: approve/reject quote + pharmacy chat.
const customer = readFileSync(
  new URL('../mobile/otlobha_customer/lib/screens/customer_order_details_screen.dart', import.meta.url),
  'utf8'
);
assert(customer.includes('موافق على التسعيرة'), 'customer can approve quote');
assert(customer.includes('رفض التسعيرة'), 'customer can reject quote');
assert(customer.includes('شات الصيدلية'), 'customer opens pharmacy chat');

console.log('pharmacy-prescription-quote-chat: ALL PASS');
