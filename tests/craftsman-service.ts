// Craftsman service completion: customer photos reach the provider, clear
// price notifies the customer, completion needs a work photo + OTP, the
// craftsman appears in the daily shift and settles, and his new-request
// push is urgent (floating swipe window).
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-craftsman-test.db npx tsx tests/craftsman-service.ts
import { readFileSync } from 'fs';
import { db, initDatabase } from '../src/server/db.ts';
import { ensureCommissionSchema } from '../src/server/commissionSystem.ts';
import { initHomeServicesTables } from '../src/server/homeServicesSystem.ts';
import { buildDailyShiftReport, settleDailyShiftParty } from '../src/server/dailyShift.ts';

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

initDatabase();
ensureCommissionSchema();
initHomeServicesTables();
db.prepare(
  "UPDATE commission_settings SET home_services_commission_pct = 10 WHERE id = 'default'"
).run();

db.prepare(
  `INSERT INTO service_providers (id, full_name, display_name_ar, phone, password_hash, category_id, approval_status)
   VALUES ('spv_test_1', 'صنايعي اختبار', 'صنايعي اختبار', '01000000033', 'x', 'hcat_painting', 'approved')`
).run();
db.prepare(
  `INSERT INTO home_service_requests
     (id, request_number, customer_id, customer_name, customer_phone, category_id, category_name_ar,
      provider_id, provider_name, description, photos_json, completion_photos_json, address,
      inspection_fee, quoted_price, final_price, status, completion_otp, completed_at)
   VALUES ('hsr_test_1', 'SRV-TEST-1', 'cust_1', 'عميل', '0100', 'hcat_painting', 'النقاشة والدهانات',
      'spv_test_1', 'صنايعي اختبار', 'دهان غرفة', '["/api/public/service-media/sp_aaaaaaaaaaaaaaaa"]',
      '["/api/public/service-media/sp_bbbbbbbbbbbbbbbb"]', 'وسط المنزلة', 50, 500, 500, 'completed', '1234', datetime('now'))`
).run();

// Daily shift: craftsman row with gross 500, commission 50 (10%), net 450.
const report = buildDailyShiftReport();
const row = report.service_providers.find((r: any) => r.id === 'spv_test_1');
assert(!!row, 'craftsman appears in daily shift');
assert(row.orders_count === 1 && row.gross_amount === 500, 'craftsman gross');
assert(row.commission_amount === 50 && row.cash_amount === 50, 'craftsman commission owed');
assert(row.net_amount === 450, 'craftsman net');

// Settle: operation logged, row drops out.
const op: any = settleDailyShiftParty({
  partyType: 'service_provider',
  partyId: 'spv_test_1',
  settledBy: 'اختبار',
  settledByRole: 'admin',
});
assert(op.party_type === 'service_provider' && op.orders_count === 1, 'settlement logged');
const after = buildDailyShiftReport();
assert(!after.service_providers.some((r: any) => r.id === 'spv_test_1'), 'settled craftsman zeroed');

// Wiring: completion photo required, price push, urgent provider push,
// customer photos + portfolio viewer + safe camera in the apps.
const hs = readFileSync(new URL('../src/server/homeServicesSystem.ts', import.meta.url), 'utf8');
assert(hs.includes('completion_photos_json'), 'completion photos stored');
assert(hs.includes('صوّر الشغل اللي عملته الأول'), 'completion photo required server-side');
assert(hs.includes('تم تحديد سعر الخدمة'), 'price-set push to customer');
assert(hs.includes('urgentOrder: true'), 'provider new-request push is urgent');

const providerScreen = readFileSync(
  new URL('../mobile/otlobha_merchant/lib/screens/service_provider_home_screen.dart', import.meta.url),
  'utf8'
);
assert(providerScreen.includes("r['photos']"), 'provider screen shows customer photos');
assert(providerScreen.includes('تحديد السعر'), 'provider can set price');
assert(providerScreen.includes('completion_photos'), 'provider sends completion photo');

const customerScreen = readFileSync(
  new URL('../mobile/otlobha_customer/lib/screens/home_services_screen.dart', import.meta.url),
  'utf8'
);
assert(customerScreen.includes('_openPhotoViewer(portfolio, idx)'), 'portfolio photo opens viewer');
assert(customerScreen.includes('PageView.builder'), 'viewer pages between photos');

for (const app of ['otlobha_customer', 'otlobha_captain', 'otlobha_merchant']) {
  const manifest = readFileSync(
    new URL(`../mobile/${app}/android/app/src/main/AndroidManifest.xml`, import.meta.url),
    'utf8'
  );
  assert(manifest.includes('android:largeHeap="true"'), `${app} largeHeap against camera kill`);
}

assert(hs.includes('price-decision'), 'customer price decision endpoint');
assert(hs.includes('hideCustomerPhone'), 'customer phone hidden before acceptance');
assert(hs.includes('pending_approval'), 'price pending customer approval');
assert(providerScreen.includes('إحداثيات لوكيشن العميل'), 'provider coordinates button');
assert(customerScreen.includes('موافق على السعر'), 'customer approves price in app');

console.log('craftsman-service: ALL PASS');
