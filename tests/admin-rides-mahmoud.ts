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

// خصوصية العميل في المشاوير (أنس 2026-12-24، صورة TRP-50322)
const custApp = fs.readFileSync('mobile/otlobha_customer/lib/screens/trip_chat_screen.dart', 'utf8');
const tripChatWeb = fs.readFileSync('src/components/TripChatPage.tsx', 'utf8');
for (const leak of ['حصة التطبيق', 'تفاوض على السعر', 'اتفق مع الطيار', 'fee_10pct']) {
  assert(!custApp.includes(leak), `customer app leak: ${leak}`);
}
assert(custApp.includes("'no_driver': 'بندور لك على كابتن'"), 'no_driver arabic app');
assert(custApp.includes('الأجرة ثابتة ومعلنة من الأول'), 'fixed fare app');
assert(tripChatWeb.includes("senderRole !== 'customer'"), 'web fee hidden from customer');
assert(tripChatWeb.includes("no_driver: 'بندور لك على كابتن'"), 'no_driver arabic web');
assert(tripChatWeb.includes('الأجرة ثابتة ومعلنة من الأول'), 'fixed fare web');
console.log('customer-ride-privacy: ALL PASS');

// متابعة المشوار تفضل في صفحة «اطلبها مشوار» لحد التوصيل (أنس 2026-12-24)
const ridesServer = fs.readFileSync('src/server/ridesSystem.ts', 'utf8');
const custRidesApp = fs.readFileSync('mobile/otlobha_customer/lib/screens/rides_parcels_screen.dart', 'utf8');
for (const st of ['searching', 'offered', 'no_driver', 'expired', 'accepted', 'arrived', 'in_progress']) {
  assert(ridesServer.includes(`'${st}'`) && ridesServer.includes('activeTrip'), `active includes ${st}`);
}
assert(ridesServer.includes("'no_driver', 'expired', 'accepted'"), 'no_driver keeps tracking server');
assert(!custRidesApp.includes("st != 'no_driver'"), 'no_driver keeps tracking app');
assert(custRidesApp.includes("st != 'completed' && st != 'cancelled'"), 'tracking removed only after completion/cancel app');
console.log('ride-tracking-stays: ALL PASS');

// عميل واحد = مشوار نشط واحد بس (أنس 2026-12-24)
assert(ridesServer.includes("status IN ('searching', 'offered', 'no_driver', 'expired', 'accepted'"), 'server blocks second ride while active incl no_driver');
assert(ridesServer.includes('عندك مشوار شغال دلوقتي'), 'arabic duplicate message');
assert(ridesServer.includes('active_trip_id: existingActive.id'), 'returns current trip for tracking');
assert(!ridesServer.includes("'completed', 'captain_accepted'"), 'completed not blocking');
console.log('one-active-ride: ALL PASS');
