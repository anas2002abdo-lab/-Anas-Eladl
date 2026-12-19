// Admin push delay fix: max-importance v2 channel, high priority,
// collapse key and direct-boot for admin notifications.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-admin-push-test.db npx tsx tests/admin-push-delay.ts
import assert from 'node:assert';
import { buildAndroidPushConfig, resolveChannelId } from '../src/server/pushService.ts';

assert.equal(resolveChannelId('operational', 'notifications', 'admin'), 'otlobha_admin_alerts_v2_channel');
assert.equal(resolveChannelId('alert', 'notifications', 'admin'), 'otlobha_admin_alerts_v2_channel');

const cfg = buildAndroidPushConfig(
  { title: 'تنبيه', body: 'نص', targetApp: 'admin', orderId: 'ord_1', notificationId: 'ntf_1' } as any,
  'otlobha_admin_alerts_v2_channel'
);
assert.equal(cfg.priority, 'high');
assert.equal((cfg as any).collapseKey, 'order_ord_1');
assert.equal((cfg as any).directBootOk, true);
assert.equal((cfg as any).notification.channelId, 'otlobha_admin_alerts_v2_channel');
assert.equal((cfg as any).notification.priority, 'max');
assert.equal((cfg as any).notification.tag, 'order_ord_1');

console.log('ALL PASS');
