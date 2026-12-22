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
import {
  SYNCED_TABLE_NAMES,
  NEW_CLOUD_TABLE_NAMES,
  describePgError,
  hydrateSqliteFromPgData,
  metaRowKey,
  parseMetaSyncedRows,
  META_SIDECAR_TABLE_NAMES,
  mergeSidecarRows,
  idempotencyMetaKey,
} from '../src/server/cloudSqlPersistence.ts';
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
// server.ts creates admin_auto_chat_config outside src/server; it was the
// one table still living local-only after the 2026-12-22 persistence fix.
{
  const text = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  for (const m of text.matchAll(/CREATE TABLE IF NOT EXISTS\s+"?([a-z_0-9]+)/g)) created.add(m[1]);
}
assert(created.has('admin_auto_chat_config'), 'auto-chat config table found in server.ts');
assert(SYNCED_TABLE_NAMES.includes('admin_auto_chat_config'), 'admin_auto_chat_config is in the Cloud SQL sync registry');
assert(NEW_CLOUD_TABLE_NAMES.includes('admin_auto_chat_config'), 'admin_auto_chat_config syncs via the meta row store');
const silentlyLocal = [...created].filter((t) => !SYNCED_TABLE_NAMES.includes(t) && !KNOWN_UNSYNCED.has(t));
assert(silentlyLocal.length === 0, `no silently-local tables (found: ${silentlyLocal.join(', ')})`);


// --- No-CREATE sync guard (2026-12-22 outage) ---
// The first CREATE TABLE for a newly synced table was refused in Cloud SQL
// (runtime user has DML only, 42501) and aborted hydration, putting every
// API in 503. The 27 new tables must sync through the existing
// cloud_sql_meta row store instead: no CREATE TABLE attempted for them,
// and no silent local-only fallback.
assert(NEW_CLOUD_TABLE_NAMES.length === 28, `28 new cloud tables (found ${NEW_CLOUD_TABLE_NAMES.length})`);
for (const t of NEW_CLOUD_TABLE_NAMES) {
  assert(SYNCED_TABLE_NAMES.includes(t), `${t} is in the sync registry`);
}
assert(new Set(NEW_CLOUD_TABLE_NAMES).size === 28, 'new cloud table names are unique');

const persistenceSrc = fs.readFileSync(path.join(serverDir, 'cloudSqlPersistence.ts'), 'utf8');
for (const t of NEW_CLOUD_TABLE_NAMES) {
  assert(
    !persistenceSrc.includes(`CREATE TABLE IF NOT EXISTS "${t}"`),
    `no CREATE TABLE attempted for ${t} in Cloud SQL`
  );
}
assert(!persistenceSrc.includes('unavailableNewTables'), 'no local-only isolation state remains');
assert(!persistenceSrc.includes('local-only on this run'), 'no silent local-only fallback remains');

// Meta row store roundtrip: rows written as cloud_sql_meta entries parse
// back grouped by table, with types intact.
const metaRows = [
  { key: metaRowKey('service_providers', 'prov_1'), value: JSON.stringify({ id: 'prov_1', full_name: 'علي', rating_avg: 4.5, email: null }) },
  { key: metaRowKey('banned_phones', '01000000000'), value: JSON.stringify({ phone_normalized: '01000000000', reason: 'test', source_customer_id: '', created_at: '' }) },
  { key: 'data_version', value: '123:abc' },
];
const parsed = parseMetaSyncedRows(metaRows);
assert(parsed.get('service_providers')?.[0]?.full_name === 'علي', 'meta row parses back');
assert(parsed.get('service_providers')?.[0]?.rating_avg === 4.5, 'meta row keeps number type');
assert(parsed.get('service_providers')?.[0]?.email === null, 'meta row keeps null');
assert(parsed.get('home_service_requests')?.length === 0, 'empty new table present as empty, not absent');
let corruptThrew = false;
try {
  parseMetaSyncedRows([{ key: metaRowKey('banned_phones', 'x'), value: '"not-an-object"' }]);
} catch { corruptThrew = true; }
assert(corruptThrew, 'corrupt meta row throws instead of silently dropping data');

// Hydration from the cloud map replaces local new-table rows: a local row
// absent from the cloud store is removed, proving the cloud is authoritative
// and the table is not running local-only.
db.prepare(
  "INSERT OR REPLACE INTO banned_phones (phone_normalized, reason, source_customer_id, created_at) VALUES ('01999999999', 'stale-local', '', '')"
).run();
// (Real meta rows are normalized with defaults before writing, so they are
// complete; hydrate here with the complete banned_phones row only.)
hydrateSqliteFromPgData(db as any, parseMetaSyncedRows([metaRows[1]]));
const stale = db.prepare("SELECT phone_normalized FROM banned_phones WHERE phone_normalized = '01999999999'").get() as any;
assert(!stale, 'stale local row removed by cloud hydration');
const fromCloud = db.prepare("SELECT phone_normalized FROM banned_phones WHERE phone_normalized = '01000000000'").get() as any;
assert(Boolean(fromCloud), 'cloud meta row hydrated into local table');

// The real pg cause must surface, not drizzle's "Failed query" wrapper.
const wrapped = new Error('Failed query: CREATE TABLE ...\nparams: ');
(wrapped as any).cause = Object.assign(new Error('permission denied for schema public'), { code: '42501' });
assert(
  describePgError(wrapped) === '42501: permission denied for schema public',
  `describePgError surfaces pg cause (found: ${describePgError(wrapped)})`
);

// Daily-shift settlement (أنس 2026-12-22: «التسوية اليومية برضو ما
// بتتحفظش»): a settlement operation must ride the same core-data save as
// everything else, so settled orders stay settled across a restart instead
// of reappearing unsettled.
assert(NEW_CLOUD_TABLE_NAMES.includes('daily_shift_operations'), 'daily_shift_operations syncs via the meta row store');
const settlementRow = {
  id: 'shift_persist_test', party_type: 'captain', party_id: 'cap_1',
  party_name: 'كابتن تجريبي', party_phone: '01000000000',
  period_start: '2026-12-22 00:00:00', period_end: '2026-12-22 23:59:59',
  orders_count: 2, gross_amount: 500, commission_amount: 75,
  cash_amount: 425, network_amount: 0,
  order_ids_json: JSON.stringify(['ord_1', 'ord_2']),
  settled_by: 'أنس', settled_by_role: 'super_admin',
  created_at: '2026-12-22 12:00:00',
};
db.prepare(
  `INSERT OR REPLACE INTO daily_shift_operations
   (id, party_type, party_id, party_name, party_phone, period_start, period_end,
    orders_count, gross_amount, commission_amount, cash_amount, network_amount,
    order_ids_json, settled_by, settled_by_role, created_at)
   VALUES (@id, @party_type, @party_id, @party_name, @party_phone, @period_start, @period_end,
    @orders_count, @gross_amount, @commission_amount, @cash_amount, @network_amount,
    @order_ids_json, @settled_by, @settled_by_role, @created_at)`
).run(settlementRow);
// Simulate restart: local table wiped, cloud meta row hydrates it back.
db.prepare('DELETE FROM daily_shift_operations').run();
hydrateSqliteFromPgData(db as any, parseMetaSyncedRows([
  { key: metaRowKey('daily_shift_operations', settlementRow.id), value: JSON.stringify(settlementRow) },
]));
const restoredSettlement = db.prepare('SELECT * FROM daily_shift_operations WHERE id = ?').get(settlementRow.id) as any;
assert(Boolean(restoredSettlement), 'settlement operation restored after restart');
assert(restoredSettlement.gross_amount === 500 && restoredSettlement.cash_amount === 425, 'settlement amounts preserved');
assert(restoredSettlement.order_ids_json === settlementRow.order_ids_json, 'settled order ids preserved, orders stay settled');

// --- Sidecar extra columns + idempotency meta store (2026-12-22) ---
// Core tables grew SQLite-only columns (orders offer state, chat channel,
// coupon owner...) that sync silently dropped. They ride the meta store
// as a sidecar; core existence wins and orphans never resurrect rows.
for (const t of ['coupons', 'product_matching_requests', 'orders', 'order_chat_messages', 'ride_vehicle_types', 'deliveries']) {
  assert(META_SIDECAR_TABLE_NAMES.includes(t), `${t} sidecar-synced`);
  assert(SYNCED_TABLE_NAMES.includes(t), `${t} in sync registry`);
}
const mergedOrders = mergeSidecarRows(
  [{ id: 'ord_1', status: 'ready' }],
  [
    { id: 'ord_1', status: 'stale', captain_offer_status: 'offered', delivered_at: null },
    { id: 'ord_gone', captain_offer_status: 'offered' },
  ],
  'id',
  new Set(['id', 'status'])
);
assert(mergedOrders.length === 1, 'sidecar orphan does not resurrect deleted core row');
assert(mergedOrders[0].status === 'ready', 'core column wins over sidecar');
assert(mergedOrders[0].captain_offer_status === 'offered', 'extra column restored from sidecar');
const sidecarParsed = parseMetaSyncedRows([
  { key: metaRowKey('orders', 'ord_1'), value: JSON.stringify({ id: 'ord_1', captain_offer_status: 'offered' }) },
]);
assert(sidecarParsed.get('orders')?.[0]?.captain_offer_status === 'offered', 'sidecar meta row parses');
// Idempotency keys ride the meta store: no PG table write that could abort
// the sync transaction and 503 the mutation.
assert(idempotencyMetaKey('k1', 'scope1').startsWith('synced_row_v1:api_idempotency_keys:'), 'idempotency meta key');
assert(!persistenceSrc.includes('.insert(schema.apiIdempotencyKeys)'), 'no PG idempotency insert');
assert(!persistenceSrc.includes('.delete(schema.apiIdempotencyKeys)'), 'no PG idempotency delete');
// One-time seed marker: after it, cloud wins even when empty, so a
// dashboard clear stays cleared instead of resurrecting seeded defaults.
assert(persistenceSrc.includes('meta_row_store_initialized_v1'), 'meta store initialized marker present');
assert(persistenceSrc.includes('!metaStoreInitialized'), 'seed-up gated on marker');

console.log('services-persistence: ALL PASS');
process.exit(0);
