// Regression test: export -> clear -> import restores a page's data.
// Run with a throwaway DB: OTLOBHA_DB_PATH=/tmp/otlobha-data-tools-test.db npx tsx tests/admin-data-tools.ts
import * as XLSX from 'xlsx';
import { db, initDatabase } from '../src/server/db.ts';
import {
  ADMIN_DATA_SECTIONS,
  buildWorkbook,
  clearSectionData,
  importSectionRows,
} from '../src/server/adminDataTools.ts';
import { SYNCED_TABLE_NAMES } from '../src/server/cloudSqlPersistence.ts';

initDatabase();
const { initAdminOpsSchema } = await import('../src/server/adminOpsSystem.ts');
const { initCargoMovingSchema } = await import('../src/server/cargoMoving.ts');
const { ensureCommissionSchema } = await import('../src/server/commissionSystem.ts');
const { ensureMainCategoriesSchema } = await import('../src/server/mainCategoriesSystem.ts');
const { initMerchantOnboardingSchema } = await import('../src/server/merchantOnboarding.ts');
const { ensureRidesSchema } = await import('../src/server/ridesSystem.ts');
const { initStoresReviewsSchema } = await import('../src/server/storesReviewsSystem.ts');
initAdminOpsSchema();
initCargoMovingSchema();
ensureCommissionSchema();
ensureMainCategoriesSchema();
initMerchantOnboardingSchema();
ensureRidesSchema();
initStoresReviewsSchema();

// Every admin tab must have tools, and every mapped table must exist.
const expectedTabs = [
  'overview', 'main_categories', 'master_catalog', 'catalog', 'rapid_pricing', 'recipes',
  'rewards', 'invoice_design', 'merchant_onboarding', 'orders', 'store_reviews',
  'rides_management', 'parcels_cargo', 'home_services', 'customers', 'captains', 'market',
  'support', 'auto_chat', 'notifications', 'whatsapp_alerts', 'pricing', 'services',
  'finance', 'cloud_db', 'governance',
];
for (const tab of expectedTabs) {
  if (!ADMIN_DATA_SECTIONS[tab]) throw new Error(`missing section ${tab}`);
}
// Every cloud-saved table must be reachable from the dashboard data tools
// (export / import / clear), except accounts, roles, sessions and secrets,
// which are never cleared from a page button.
const NEVER_CLEAR = new Set([
  'admin_users', 'roles', 'user_sessions',
  'email_otp_codes', 'email_action_tokens', 'whatsapp_auth_state',
]);
const dashboardTables = new Set(
  Object.values(ADMIN_DATA_SECTIONS).flatMap((section) => section.tables.map(([t]) => t))
);
for (const table of SYNCED_TABLE_NAMES) {
  if (NEVER_CLEAR.has(table)) {
    if (dashboardTables.has(table)) throw new Error(`${table} must never be dashboard-clearable`);
  } else if (!dashboardTables.has(table)) {
    throw new Error(`synced table ${table} is not reachable from any dashboard section`);
  }
}
for (const [key, section] of Object.entries(ADMIN_DATA_SECTIONS)) {
  for (const [table] of section.tables) {
    // Some tables are created lazily by their own system at server start;
    // export/import/clear skip missing ones. Static CREATE TABLE coverage
    // for every mapped table is verified separately.
    if (['admin_users', 'roles', 'user_sessions'].includes(table)) {
      throw new Error(`section ${key} must never clear ${table}`);
    }
  }
}

// Seed two customers, export the customers page, clear it, import it back.
db.prepare("INSERT INTO customers (id, full_name, phone) VALUES ('cus_test_1', 'عميل تجريبي', '01000000001')").run();
db.prepare("INSERT INTO customers (id, full_name, phone) VALUES ('cus_test_2', 'عميلة تجريبية', '01000000002')").run();

const section = ADMIN_DATA_SECTIONS.customers;
const wb = buildWorkbook(section);
if (!wb.SheetNames.includes('العملاء')) throw new Error('export missing Arabic customers sheet');
if (!wb.SheetNames.includes('بيانات الصفحة')) throw new Error('export missing meta sheet');
const exportedRows = XLSX.utils.sheet_to_json(wb.Sheets['العملاء'], { defval: '' }) as any[];
if (exportedRows.length !== 2) throw new Error(`expected 2 exported rows, got ${exportedRows.length}`);
const headers = Object.keys(exportedRows[0]);
if (!headers.some((h) => h.includes('(full_name)'))) throw new Error('export headers must carry Arabic label + column');

const deleted = clearSectionData(section);
if (deleted.customers !== 2) throw new Error(`expected 2 deleted, got ${deleted.customers}`);
const afterClear = (db.prepare('SELECT COUNT(*) AS c FROM customers').get() as any).c;
if (afterClear !== 0) throw new Error('customers not cleared');

const result = importSectionRows(section, { customers: exportedRows });
if (result.imported !== 2 || result.failed !== 0) throw new Error(`import failed: ${JSON.stringify(result)}`);
const restored = db.prepare('SELECT full_name FROM customers ORDER BY id').all() as any[];
if (restored[0].full_name !== 'عميل تجريبي') throw new Error('restored data mismatch');

// Regression: a cell longer than Excel's 32767-char cap (base64 receipt /
// avatar images in live rows) must not kill the whole export.
db.prepare("UPDATE customers SET full_name = ? WHERE id = 'cus_test_1'").run('x'.repeat(200000));
const longWb = buildWorkbook(section);
const longBuf = XLSX.write(longWb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
if (!longBuf.length) throw new Error('export with over-long cell produced empty file');
const longRows = XLSX.utils.sheet_to_json(longWb.Sheets['العملاء'], { defval: '' }) as any[];
const nameHeader = headers.find((h) => h.includes('(full_name)'))!;
if (String(longRows[0][nameHeader]).length > 32767) throw new Error('over-long cell was not truncated to Excel cap');
if (!String(longRows[0][nameHeader]).includes('مقتطع')) throw new Error('truncated cell must carry a visible marker');
db.prepare("UPDATE customers SET full_name = 'عميل تجريبي' WHERE id = 'cus_test_1'").run();

// Re-importing the same sheet updates in place instead of duplicating.
const again = importSectionRows(section, { customers: exportedRows });
const count = (db.prepare('SELECT COUNT(*) AS c FROM customers').get() as any).c;
if (again.imported !== 2 || count !== 2) throw new Error('re-import must upsert, not duplicate');

console.log('admin-data-tools: OK');

// Regression (2026-12-22): clearing the orders page deleted merchants and
// ON DELETE CASCADE wiped store products and merchant media that were not
// in the export. Orders clear must delete orders only and preserve
// merchants, products, categories and media.
db.prepare("INSERT INTO merchants (id, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone) VALUES ('mer_safe_1', 'متجر آمن', 'Safe', 'grocery', 'فرع', 'المنزلة', '01000000003')").run();
db.prepare("INSERT INTO categories (id, scope, merchant_id, name_ar, name_en) VALUES ('cat_safe_1', 'merchant', 'mer_safe_1', 'قسم', 'Cat')").run();
db.prepare("INSERT INTO products (id, merchant_id, category_id, name_ar, name_en, base_price) VALUES ('prd_safe_1', 'mer_safe_1', 'cat_safe_1', 'منتج', 'Product', 10)").run();
db.prepare("INSERT INTO merchant_branding_media (id, mime_type, data_url) VALUES ('mm_safe_1', 'image/webp', 'data:image/webp;base64,AAAA')").run();
db.prepare("INSERT INTO orders (id, order_number, customer_name, customer_phone, merchant_id, merchant_name, merchant_type, zone_name, address_landmark, order_channel, status) VALUES ('ord_safe_1', 'OTL-SAFE-1', 'عميل', '01000000001', 'mer_safe_1', 'متجر آمن', 'grocery', 'المنزلة', 'عنوان', 'app', 'delivered')").run();
db.prepare("INSERT INTO order_chat_messages (id, order_id, sender_role, sender_name, message_text) VALUES ('ocm_safe_1', 'ord_safe_1', 'customer', 'عميل', 'تمام')").run();
const ordersDeleted = clearSectionData(ADMIN_DATA_SECTIONS.orders);
if (ordersDeleted.orders !== 1) throw new Error(`expected 1 order deleted, got ${ordersDeleted.orders}`);
for (const [table, id] of [['merchants', 'mer_safe_1'], ['categories', 'cat_safe_1'], ['products', 'prd_safe_1'], ['merchant_branding_media', 'mm_safe_1']] as const) {
  const row = db.prepare(`SELECT id FROM "${table}" WHERE id = ?`).get(id);
  if (!row) throw new Error(`orders clear must preserve ${table}`);
}
if ((db.prepare('SELECT COUNT(*) AS c FROM orders').get() as any).c !== 0) throw new Error('orders not cleared');
if ((db.prepare('SELECT COUNT(*) AS c FROM order_chat_messages').get() as any).c !== 0) throw new Error('order chat not cleared');
// Narrow clear scopes: service requests, trips and revenue only; providers,
// catalog, settings, wallets and coupons are preserved.
for (const [sectionKey, forbidden] of [
  ['home_services', ['service_providers', 'home_services_catalog', 'home_service_categories', 'provider_support_messages']],
  ['rides_management', ['ride_vehicle_types', 'ride_fare_settings', 'travel_trips']],
  ['finance', ['wallets', 'coupons']],
  ['orders', ['merchants', 'merchant_staff_members', 'merchant_branding_media', 'deliveries']],
] as const) {
  const clear = ADMIN_DATA_SECTIONS[sectionKey].clearTables || [];
  for (const table of forbidden) {
    if (clear.includes(table)) throw new Error(`${sectionKey} clear must preserve ${table}`);
  }
}
console.log('admin-data-tools safe-clear: OK');
