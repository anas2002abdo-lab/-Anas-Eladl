// Customer notifications land on the exact page they announce.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-customer-deeplinks-test.db npx tsx tests/customer-notification-deeplinks.ts
import { db, initDatabase } from '../src/server/db.ts';
import { createAndSendNotification } from '../src/server/pushService.ts';

initDatabase();

const base = {
  targetApp: 'customer' as const,
  recipientId: 'cus_dl_1',
  category: 'operational' as const,
  titleAr: 'اختبار',
  bodyAr: 'اختبار',
  sentBy: 'test',
};

// Order -> order information, chat -> chat, trip/chat likewise. The id is
// encoded in deep_link so the in-app inbox tap opens the same page.
await createAndSendNotification({ ...base, deepLink: 'order', orderId: 'ord_1' });
await createAndSendNotification({ ...base, deepLink: 'order_chat', orderId: 'ord_1' });
await createAndSendNotification({ ...base, deepLink: 'trip', tripId: 'trp_1' });
await createAndSendNotification({ ...base, deepLink: 'trip_chat', tripId: 'trp_1' });
// «افتحها» tabs, radar, abandoned cart, support chat keep their own links.
await createAndSendNotification({ ...base, deepLink: 'rewards_boxes' });
await createAndSendNotification({ ...base, deepLink: 'rewards_scratch' });
await createAndSendNotification({ ...base, deepLink: 'rewards_my' });
await createAndSendNotification({ ...base, deepLink: 'rewards_keys' });
await createAndSendNotification({ ...base, deepLink: 'radar:ch_1' });
await createAndSendNotification({ ...base, deepLink: 'cart' });
await createAndSendNotification({ ...base, deepLink: 'support' });
// Other apps keep plain deep links (captain/merchant handlers expect them).
// The captain must be receiving orders for a dispatch notification to exist.
db.prepare(
  `INSERT INTO captains
   (id, user_id, full_name, phone, national_id, zone_name, vehicle_type, vehicle_model,
    plate_number, allowed_services_json, verification_status, availability_status, lat, lng)
   VALUES ('cap_1', 'cap_1', 'كابتن', '01000000001', 'nid_cap_1', 'وسط المنزلة', 'moto', 'test',
           'A1', '["stores"]', 'approved', 'available', 31.15, 31.93)`
).run();
await createAndSendNotification({ ...base, targetApp: 'captain', recipientId: 'cap_1', deepLink: 'order', orderId: 'ord_1' });
await createAndSendNotification({ ...base, targetApp: 'merchant', recipientId: 'mer_1', deepLink: 'order', orderId: 'ord_1' });

const links = (
  db.prepare('SELECT deep_link FROM notifications ORDER BY rowid').all() as Array<{ deep_link: string }>
).map((r) => r.deep_link);

const expected = [
  'order:ord_1',
  'order_chat:ord_1',
  'trip:trp_1',
  'trip_chat:trp_1',
  'rewards_boxes',
  'rewards_scratch',
  'rewards_my',
  'rewards_keys',
  'radar:ch_1',
  'cart',
  'support',
  'order',
  'order',
];
if (JSON.stringify(links) !== JSON.stringify(expected)) {
  throw new Error(`deep links wrong: ${JSON.stringify(links)}`);
}

console.log('customer-notification-deeplinks: ALL PASS');
