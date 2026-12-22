// Services persistence guard (أنس 2026-12-22): craftsmen vanished on every
// container restart because the home-services tables were missing from the
// Cloud SQL sync registry and lived only in ephemeral local SQLite.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-services-persistence-test.db bun tests/services-persistence.ts
import fs from 'fs';
import path from 'path';
import { getTableColumns } from 'drizzle-orm';
import { db, initDatabase } from '../src/server/db.ts';
import { initHomeServicesTables, syncProviderServices, providerServiceIds } from '../src/server/homeServicesSystem.ts';
import { initCaptainWalletTables } from '../src/server/captainWalletSystem.ts';
import { initAdminOpsSchema } from '../src/server/adminOpsSystem.ts';
import { ensureOrderOfferSchema } from '../src/server/orderOfferSystem.ts';
import { initRadarTables } from '../src/server/radarSystem.ts';
import { initAbandonedCartTables } from '../src/server/abandonedCartSystem.ts';
import { initCargoMovingSchema } from '../src/server/cargoMoving.ts';
import { ensureCommissionSchema } from '../src/server/commissionSystem.ts';
import { ensureDailyShiftSchema } from '../src/server/dailyShift.ts';
import { initScratchCouponTables } from '../src/server/scratchCouponSystem.ts';
import { SYNCED_TABLE_NAMES } from '../src/server/cloudSqlPersistence.ts';
import * as schema from '../src/db/schema.ts';

function assert(cond: boolean, msg: string) { if (!cond) throw new Error(msg); }

initDatabase();
initHomeServicesTables();
initCaptainWalletTables();
initAdminOpsSchema();
ensureOrderOfferSchema();
initRadarTables();
initAbandonedCartTables();
initCargoMovingSchema();
ensureCommissionSchema();
ensureDailyShiftSchema();
initScratchCouponTables();

const SERVICES_TABLES = [
  'home_service_categories',
  'home_services_catalog',
  'home_services_settings',
  'service_providers',
  'service_provider_media',
  'service_provider_services',
  'home_service_requests',
  'home_service_messages',
  'chat_moderation_warnings',
  'banned_phones',
];
for (const t of SERVICES_TABLES) {
  assert(SYNCED_TABLE_NAMES.includes(t), `${t} is in the Cloud SQL sync registry`);
}
const REMAINING_TABLES = [
  'captain_wallet_transactions', 'captain_wallet_chat_messages',
  'daily_shift_operations', 'commission_settings', 'customer_carts',
  'abandoned_cart_settings', 'radar_challenges', 'radar_settings',
  'scratch_coupon_cards', 'scratch_coupon_settings', 'cargo_move_requests',
  'cargo_move_media', 'admin_tasks', 'admin_task_events', 'admin_alerts',
  'admin_alert_settings', 'order_dispatch_attempts', 'order_offer_migrations',
];
for (const t of REMAINING_TABLES) {
  assert(SYNCED_TABLE_NAMES.includes(t), `${t} is in the Cloud SQL sync registry`);
}

// Every SQLite column of the services tables must exist in the PG schema,
// otherwise hydration would silently drop that column's data.
const PG_BY_TABLE: Record<string, any> = {
  home_service_categories: schema.homeServiceCategories,
  home_services_catalog: schema.homeServicesCatalog,
  home_services_settings: schema.homeServicesSettings,
  service_providers: schema.serviceProviders,
  service_provider_media: schema.serviceProviderMedia,
  service_provider_services: schema.serviceProviderServices,
  home_service_requests: schema.homeServiceRequests,
  home_service_messages: schema.homeServiceMessages,
  chat_moderation_warnings: schema.chatModerationWarnings,
  banned_phones: schema.bannedPhones,
  captain_wallet_transactions: schema.captainWalletTransactions,
  captain_wallet_chat_messages: schema.captainWalletChatMessages,
  daily_shift_operations: schema.dailyShiftOperations,
  commission_settings: schema.commissionSettings,
  customer_carts: schema.customerCarts,
  abandoned_cart_settings: schema.abandonedCartSettings,
  radar_challenges: schema.radarChallenges,
  radar_settings: schema.radarSettings,
  scratch_coupon_cards: schema.scratchCouponCards,
  scratch_coupon_settings: schema.scratchCouponSettings,
  cargo_move_requests: schema.cargoMoveRequests,
  cargo_move_media: schema.cargoMoveMedia,
  admin_tasks: schema.adminTasks,
  admin_task_events: schema.adminTaskEvents,
  admin_alerts: schema.adminAlerts,
  admin_alert_settings: schema.adminAlertSettings,
  order_dispatch_attempts: schema.orderDispatchAttempts,
  order_offer_migrations: schema.orderOfferMigrations,
};
for (const [table, pg] of Object.entries(PG_BY_TABLE)) {
  const sqliteCols = (db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>).map((c) => c.name);
  assert(sqliteCols.length > 0, `${table} exists in SQLite`);
  const pgCols = new Set(Object.keys(getTableColumns(pg)));
  for (const col of sqliteCols) {
    assert(pgCols.has(col), `${table}.${col} exists in PG schema`);
  }
}

// Provider chosen jobs carry the single-column sync id.
const svc = db.prepare("SELECT id FROM home_services_catalog LIMIT 1").get() as any;
syncProviderServices('prov_persist_test', [svc.id]);
assert(providerServiceIds('prov_persist_test').includes(svc.id), 'provider service saved');
const link = db.prepare('SELECT id FROM service_provider_services WHERE provider_id = ?').get('prov_persist_test') as any;
assert(link.id === `prov_persist_test|${svc.id}`, 'provider-service link has sync id');

// Guard: any operational SQLite table created anywhere in src/server must be
// synced to Cloud SQL or explicitly allowlisted here with a reason. A new
// table that is neither fails this test instead of silently losing its rows
// on restart, which is exactly how the craftsmen disappeared.
const KNOWN_UNSYNCED = new Set([
  '_otlobha_dirty_sync', '_otlobha_sync_ctrl', // sync machinery itself
  'api_idempotency_keys', // synced separately (composite key)
]);
const serverDir = path.resolve(process.cwd(), 'src/server');
const created = new Set<string>();
for (const file of fs.readdirSync(serverDir)) {
  if (!file.endsWith('.ts')) continue;
  const text = fs.readFileSync(path.join(serverDir, file), 'utf8');
  for (const m of text.matchAll(/CREATE TABLE IF NOT EXISTS\s+"?([a-z_0-9]+)/g)) created.add(m[1]);
}
const silentlyLocal = [...created].filter((t) => !SYNCED_TABLE_NAMES.includes(t) && !KNOWN_UNSYNCED.has(t));
assert(silentlyLocal.length === 0, `no silently-local tables (found: ${silentlyLocal.join(', ')})`);

console.log('services-persistence: ALL PASS');
process.exit(0);
