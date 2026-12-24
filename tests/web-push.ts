// Real Web Push for the customer website (أنس 2026-12-24).
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-web-push-test.db npx tsx tests/web-push.ts
import { db, initDatabase } from '../src/server/db.ts';
import { createAndSendNotification, getActiveTokensForAudience } from '../src/server/pushService.ts';
import {
  buildWebPushPayload,
  decryptVapidPrivateKey,
  encryptVapidPrivateKey,
  generateWebPushVapidKeys,
  normalizeWebPushSubscription,
  registerWebPushSubscription,
  setWebPushTransportForTest,
  unregisterWebPushSubscription,
} from '../src/server/webPush.ts';

initDatabase();

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

// VAPID private key encryption round-trip for cloud_sql_meta storage.
const keys = generateWebPushVapidKeys();
const encrypted = encryptVapidPrivateKey(keys.privateKey, 'test-secret');
assert(!encrypted.includes(keys.privateKey), 'encrypted VAPID key leaks plaintext');
assert(decryptVapidPrivateKey(encrypted, 'test-secret') === keys.privateKey, 'VAPID decrypt mismatch');
assert(decryptVapidPrivateKey(encrypted, 'wrong-secret') === null, 'VAPID decrypt with wrong secret must fail');

// Subscription validation.
assert(normalizeWebPushSubscription(null) === null, 'null subscription accepted');
assert(
  normalizeWebPushSubscription({ endpoint: 'http://insecure.example/x', keys: { p256dh: 'a', auth: 'b' } }) === null,
  'non-https endpoint accepted'
);
const subA = normalizeWebPushSubscription({
  endpoint: 'https://push.example.com/sub-a',
  keys: { p256dh: 'p256dh-a', auth: 'auth-a' },
})!;
const subB = normalizeWebPushSubscription({
  endpoint: 'https://push.example.com/sub-b',
  keys: { p256dh: 'p256dh-b', auth: 'auth-b' },
})!;
const subExpired = normalizeWebPushSubscription({
  endpoint: 'https://push.example.com/sub-expired',
  keys: { p256dh: 'p256dh-e', auth: 'auth-e' },
})!;

registerWebPushSubscription({ userId: 'cus_wp_1', subscription: subA });
registerWebPushSubscription({ userId: 'cus_wp_2', subscription: subB });
registerWebPushSubscription({ userId: 'cus_wp_1', subscription: subExpired });

// Web subscriptions must never be sent to FCM as device tokens.
const fcmTokens = getActiveTokensForAudience({ targetApp: 'customer', recipientId: 'cus_wp_1' });
assert(!fcmTokens.some((t) => t.startsWith('webpush:')), 'web subscription leaked into FCM tokens');

// Payload carries the exact deep link + website URL.
const payload = JSON.parse(
  buildWebPushPayload({ title: 'طلبك اتحرك', body: 'الكابتن في الطريق', deepLink: 'order:ord_9', notificationId: 'ntf_9' })
);
assert(payload.data.deepLink === 'order:ord_9', 'payload deep link wrong');
assert(payload.data.url === '/?notify=order%3Aord_9', 'payload url wrong');
assert(payload.icon === '/pwa-192x192.png', 'payload icon wrong');

// Targeted send reaches only the owner's subscriptions; 410 cleans up.
const sentTo: string[] = [];
setWebPushTransportForTest(async (subscription) => {
  sentTo.push(subscription.endpoint);
  if (subscription.endpoint.endsWith('sub-expired')) {
    const err = new Error('gone') as Error & { statusCode: number };
    err.statusCode = 410;
    throw err;
  }
  return { statusCode: 201 };
});

const targeted = await createAndSendNotification({
  targetApp: 'customer',
  recipientId: 'cus_wp_1',
  category: 'operational',
  titleAr: 'حالة طلبك',
  bodyAr: 'طلبك في الطريق',
  deepLink: 'order',
  orderId: 'ord_9',
  sentBy: 'test',
});
assert(targeted.web_push_delivery?.targeted_subscriptions === 2, 'targeted count wrong');
assert(targeted.web_push_delivery?.sent_count === 1, 'targeted sent wrong');
assert(targeted.web_push_delivery?.deactivated_subscriptions === 1, 'expired subscription not cleaned');
assert(!sentTo.includes('https://push.example.com/sub-b'), 'push sent to another customer');
const expiredRow = db
  .prepare("SELECT is_active FROM push_device_tokens WHERE platform = 'web-push' AND fcm_token LIKE '%sub-expired%'")
  .get() as { is_active: number };
assert(expiredRow.is_active === 0, 'expired subscription still active');

// Account switching on the same browser reassigns the subscription.
registerWebPushSubscription({ userId: 'cus_wp_2', subscription: subA });
sentTo.length = 0;
const afterSwitch = await createAndSendNotification({
  targetApp: 'customer',
  recipientId: 'cus_wp_1',
  category: 'operational',
  titleAr: 'بعد تبديل الحساب',
  bodyAr: 'لا يجب أن يصل للمتصفح',
  deepLink: 'notifications',
  sentBy: 'test',
});
assert(afterSwitch.web_push_delivery?.targeted_subscriptions === 0, 'old account still targeted after switch');
assert(sentTo.length === 0, 'push delivered to previous account browser');

// Broadcast customer notification reaches all active customer subscriptions.
sentTo.length = 0;
const broadcast = await createAndSendNotification({
  targetApp: 'customer',
  category: 'promo',
  titleAr: 'عرض جديد',
  bodyAr: 'خصم اليوم',
  deepLink: 'offers',
  sentBy: 'test',
});
assert(broadcast.web_push_delivery?.sent_count === 2, 'broadcast sent count wrong');

// Captain/merchant notifications never go to customer website subscriptions.
sentTo.length = 0;
const captain = await createAndSendNotification({
  targetApp: 'merchant',
  recipientId: 'mer_wp_1',
  category: 'operational',
  titleAr: 'طلب جديد',
  bodyAr: 'طلب جديد',
  deepLink: 'orders',
  sentBy: 'test',
});
assert((captain.web_push_delivery?.targeted_subscriptions || 0) === 0, 'merchant push targeted web customers');
assert(sentTo.length === 0, 'merchant push sent to website');

// Unsubscribe deactivates only the owner's subscription.
const unsub = unregisterWebPushSubscription({ userId: 'cus_wp_2', endpoint: subB.endpoint });
assert(unsub.deactivated === 1, 'unsubscribe failed');
sentTo.length = 0;
const afterUnsub = await createAndSendNotification({
  targetApp: 'customer',
  category: 'promo',
  titleAr: 'عرض تاني',
  bodyAr: 'خصم',
  deepLink: 'offers',
  sentBy: 'test',
});
assert(afterUnsub.web_push_delivery?.sent_count === 1, 'unsubscribed browser still receives push');

setWebPushTransportForTest(null);
console.log('web-push: ALL PASS');
