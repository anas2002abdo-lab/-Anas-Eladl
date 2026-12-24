import fs from 'node:fs';
import assert from 'node:assert';

const server = fs.readFileSync('src/server/ridesSystem.ts', 'utf8');
const screen = fs.readFileSync('mobile/otlobha_admin/lib/screens/rides_admin_screen.dart', 'utf8');
const api = fs.readFileSync('mobile/otlobha_admin/lib/core/admin_api_client.dart', 'utf8');
const main = fs.readFileSync('mobile/otlobha_admin/lib/main.dart', 'utf8');
const kit = fs.readFileSync('mobile/otlobha_admin/lib/widgets/admin_page_kit.dart', 'utf8');

// صفحة مشاوير في تطبيق الإدارة زي الطلبات
for (const t of ['إدارة المشاوير', 'بيدور على كابتن', 'شغال', 'خلص', 'اتلغى',
  'إسناد الأقرب', 'اختيار كابتن', 'اتصال بالعميل', 'اتصال بالكابتن',
  'إلغاء المشوار', 'محطة ${i + 1}', 'AdminInfoTile', 'AdminFilterChips',
  'AdminSearchField', 'StaggeredEntrance']) {
  assert(screen.includes(t), `admin rides screen: ${t}`);
}
assert(main.includes('RidesAdminScreen'), 'nav uses rides screen');
assert(kit.includes("link.startsWith('rides:')"), 'ride notification opens rides page');

// مسارات السيرفر بصلاحيات إدارة
assert(server.includes("app.get('/api/admin/rides/trips/:id/eligible-captains', ...requireAdminRides"), 'eligible captains admin only');
assert(server.includes("app.post('/api/admin/rides/trips/:id/assign', ...requireAdminRides, requirePermission('dispatch.manage', 'orders.reassign')"), 'assign permission');
assert(server.includes('rideDispatchBlockReasons'), 'exclusion reasons with numbers');
assert(server.includes('waiting_seconds') && server.includes('delay_reason_ar'), 'waiting + delay reason');
assert(server.includes('last_chat_message'), 'last chat for escalation');
assert(server.includes("deepLink: `rides:${tripId}`"), 'admin notification deep link');
assert(api.includes('/api/admin/rides/trips/${Uri.encodeComponent(tripId)}/assign'), 'app assign api');
assert(api.includes("'/api/rides/${Uri.encodeComponent(tripId)}/cancel'"), 'cancel correct path');

console.log('admin-rides-mahmoud: ALL PASS');
