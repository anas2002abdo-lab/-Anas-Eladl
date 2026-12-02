import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { isCloudSqlConfigured, pgDb } from '../db/index.ts';
import * as schema from '../db/schema.ts';
import { hydratePersistedAuthSecrets } from './auth.ts';

export class CloudSqlUnavailableError extends Error {
  readonly statusCode = 503;
  constructor(message = 'الخدمة في وضع الصيانة المؤقتة لحماية البيانات، يرجى المحاولة بعد لحظات.') {
    super(message);
    this.name = 'CloudSqlUnavailableError';
  }
}

interface TableRegistryEntry {
  name: string;
  table: PgTable;
  pkName: string;
  pkColumn: PgColumn;
}

// Complete parent-first ordered registry of all 73 operational Otlobha tables.
// UPSERT runs forward (parents -> children); DELETE runs in reverse (children -> parents).
const SYNCED_TABLES: TableRegistryEntry[] = [
  { name: 'service_configs', table: schema.serviceConfigs, pkName: 'service_key', pkColumn: schema.serviceConfigs.service_key },
  { name: 'service_zones', table: schema.serviceZones, pkName: 'id', pkColumn: schema.serviceZones.id },
  { name: 'pricing_rules', table: schema.pricingRules, pkName: 'id', pkColumn: schema.pricingRules.id },
  { name: 'dispatch_config', table: schema.dispatchConfig, pkName: 'id', pkColumn: schema.dispatchConfig.id },
  { name: 'roles', table: schema.roles, pkName: 'code', pkColumn: schema.roles.code },
  { name: 'admin_users', table: schema.adminUsers, pkName: 'id', pkColumn: schema.adminUsers.id },
  { name: 'financial_model_settings', table: schema.financialModelSettings, pkName: 'id', pkColumn: schema.financialModelSettings.id },
  { name: 'invoice_design_settings', table: schema.invoiceDesignSettings, pkName: 'id', pkColumn: schema.invoiceDesignSettings.id },
  { name: 'payment_settings', table: schema.paymentSettings, pkName: 'id', pkColumn: schema.paymentSettings.id },
  { name: 'coupons', table: schema.coupons, pkName: 'id', pkColumn: schema.coupons.id },
  { name: 'customers', table: schema.customers, pkName: 'id', pkColumn: schema.customers.id },
  { name: 'captains', table: schema.captains, pkName: 'id', pkColumn: schema.captains.id },
  { name: 'captain_documents', table: schema.captainDocuments, pkName: 'id', pkColumn: schema.captainDocuments.id },
  { name: 'captain_ratings', table: schema.captainRatings, pkName: 'id', pkColumn: schema.captainRatings.id },
  { name: 'merchants', table: schema.merchants, pkName: 'id', pkColumn: schema.merchants.id },
  { name: 'merchant_onboarding_applications', table: schema.merchantOnboardingApplications, pkName: 'id', pkColumn: schema.merchantOnboardingApplications.id },
  { name: 'merchant_onboarding_documents', table: schema.merchantOnboardingDocuments, pkName: 'id', pkColumn: schema.merchantOnboardingDocuments.id },
  { name: 'merchant_onboarding_history', table: schema.merchantOnboardingHistory, pkName: 'id', pkColumn: schema.merchantOnboardingHistory.id },
  { name: 'merchant_staff_members', table: schema.merchantStaffMembers, pkName: 'id', pkColumn: schema.merchantStaffMembers.id },
  { name: 'categories', table: schema.categories, pkName: 'id', pkColumn: schema.categories.id },
  { name: 'master_products', table: schema.masterProducts, pkName: 'id', pkColumn: schema.masterProducts.id },
  { name: 'product_attributes', table: schema.productAttributes, pkName: 'id', pkColumn: schema.productAttributes.id },
  { name: 'product_images', table: schema.productImages, pkName: 'id', pkColumn: schema.productImages.id },
  { name: 'products', table: schema.products, pkName: 'id', pkColumn: schema.products.id },
  { name: 'product_matching_requests', table: schema.productMatchingRequests, pkName: 'id', pkColumn: schema.productMatchingRequests.id },
  { name: 'product_deals', table: schema.productDeals, pkName: 'id', pkColumn: schema.productDeals.id },
  { name: 'catalog_merge_audit', table: schema.catalogMergeAudit, pkName: 'id', pkColumn: schema.catalogMergeAudit.id },
  { name: 'storefront_banners', table: schema.storefrontBanners, pkName: 'id', pkColumn: schema.storefrontBanners.id },
  { name: 'platform_main_categories', table: schema.platformMainCategories, pkName: 'id', pkColumn: schema.platformMainCategories.id },
  { name: 'main_category_merchant_links', table: schema.mainCategoryMerchantLinks, pkName: 'id', pkColumn: schema.mainCategoryMerchantLinks.id },
  { name: 'main_category_internal_links', table: schema.mainCategoryInternalLinks, pkName: 'id', pkColumn: schema.mainCategoryInternalLinks.id },
  { name: 'main_category_product_links', table: schema.mainCategoryProductLinks, pkName: 'id', pkColumn: schema.mainCategoryProductLinks.id },
  { name: 'recipes', table: schema.recipes, pkName: 'id', pkColumn: schema.recipes.id },
  { name: 'recipe_ingredient_groups', table: schema.recipeIngredientGroups, pkName: 'id', pkColumn: schema.recipeIngredientGroups.id },
  { name: 'recipe_ingredients', table: schema.recipeIngredients, pkName: 'id', pkColumn: schema.recipeIngredients.id },
  { name: 'recipe_ingredient_products', table: schema.recipeIngredientProducts, pkName: 'id', pkColumn: schema.recipeIngredientProducts.id },
  { name: 'recipe_steps', table: schema.recipeSteps, pkName: 'id', pkColumn: schema.recipeSteps.id },
  { name: 'store_review_settings', table: schema.storeReviewSettings, pkName: 'id', pkColumn: schema.storeReviewSettings.id },
  { name: 'store_follows', table: schema.storeFollows, pkName: 'id', pkColumn: schema.storeFollows.id },
  { name: 'store_notification_throttle', table: schema.storeNotificationThrottle, pkName: 'id', pkColumn: schema.storeNotificationThrottle.id },
  { name: 'orders', table: schema.orders, pkName: 'id', pkColumn: schema.orders.id },
  { name: 'order_stores', table: schema.orderStores, pkName: 'id', pkColumn: schema.orderStores.id },
  { name: 'order_chat_messages', table: schema.orderChatMessages, pkName: 'id', pkColumn: schema.orderChatMessages.id },
  { name: 'store_reviews', table: schema.storeReviews, pkName: 'id', pkColumn: schema.storeReviews.id },
  { name: 'product_reviews', table: schema.productReviews, pkName: 'id', pkColumn: schema.productReviews.id },
  { name: 'review_reports', table: schema.reviewReports, pkName: 'id', pkColumn: schema.reviewReports.id },
  { name: 'ride_vehicle_types', table: schema.rideVehicleTypes, pkName: 'code', pkColumn: schema.rideVehicleTypes.code },
  { name: 'ride_fare_settings', table: schema.rideFareSettings, pkName: 'id', pkColumn: schema.rideFareSettings.id },
  { name: 'ride_fare_history', table: schema.rideFareHistory, pkName: 'id', pkColumn: schema.rideFareHistory.id },
  { name: 'trips', table: schema.trips, pkName: 'id', pkColumn: schema.trips.id },
  { name: 'ride_fare_snapshots', table: schema.rideFareSnapshots, pkName: 'id', pkColumn: schema.rideFareSnapshots.id },
  { name: 'ride_offers', table: schema.rideOffers, pkName: 'id', pkColumn: schema.rideOffers.id },
  { name: 'ride_location_logs', table: schema.rideLocationLogs, pkName: 'id', pkColumn: schema.rideLocationLogs.id },
  { name: 'ride_status_history', table: schema.rideStatusHistory, pkName: 'id', pkColumn: schema.rideStatusHistory.id },
  { name: 'ride_disputes', table: schema.rideDisputes, pkName: 'id', pkColumn: schema.rideDisputes.id },
  { name: 'driver_earnings_ledger', table: schema.driverEarningsLedger, pkName: 'id', pkColumn: schema.driverEarningsLedger.id },
  { name: 'trip_chat_messages', table: schema.tripChatMessages, pkName: 'id', pkColumn: schema.tripChatMessages.id },
  { name: 'deliveries', table: schema.deliveries, pkName: 'id', pkColumn: schema.deliveries.id },
  { name: 'market_listings', table: schema.marketListings, pkName: 'id', pkColumn: schema.marketListings.id },
  { name: 'wallets', table: schema.wallets, pkName: 'id', pkColumn: schema.wallets.id },
  { name: 'ledger_entries', table: schema.ledgerEntries, pkName: 'id', pkColumn: schema.ledgerEntries.id },
  { name: 'settlements', table: schema.settlements, pkName: 'id', pkColumn: schema.settlements.id },
  { name: 'pos_invoices', table: schema.posInvoices, pkName: 'id', pkColumn: schema.posInvoices.id },
  { name: 'complaints', table: schema.complaints, pkName: 'id', pkColumn: schema.complaints.id },
  { name: 'support_tickets', table: schema.supportTickets, pkName: 'id', pkColumn: schema.supportTickets.id },
  { name: 'support_messages', table: schema.supportMessages, pkName: 'id', pkColumn: schema.supportMessages.id },
  { name: 'notifications', table: schema.notifications, pkName: 'id', pkColumn: schema.notifications.id },
  { name: 'audit_logs', table: schema.auditLogs, pkName: 'id', pkColumn: schema.auditLogs.id },
  { name: 'email_otp_codes', table: schema.emailOtpCodes, pkName: 'id', pkColumn: schema.emailOtpCodes.id },
  { name: 'email_action_tokens', table: schema.emailActionTokens, pkName: 'id', pkColumn: schema.emailActionTokens.id },
  { name: 'user_sessions', table: schema.userSessions, pkName: 'id', pkColumn: schema.userSessions.id },
  { name: 'push_device_tokens', table: schema.pushDeviceTokens, pkName: 'id', pkColumn: schema.pushDeviceTokens.id },
  { name: 'account_deletion_requests', table: schema.accountDeletionRequests, pkName: 'id', pkColumn: schema.accountDeletionRequests.id },
];

const INITIALIZED_META_KEY = 'initialized_v1';
const DATA_VERSION_META_KEY = 'data_version';
const BACKFILLED_TABLES_META_KEY = 'backfilled_tables_v2';
const JWT_ACCESS_SECRET_META_KEY = 'jwt_access_secret_v1';
const JWT_REFRESH_SECRET_META_KEY = 'jwt_refresh_secret_v1';
const UPSERT_CHUNK_SIZE = 150;
const DELETE_CHUNK_SIZE = 400;
const READ_FRESHNESS_INTERVAL_MS = 4000;

const TABLE_REGISTRY_BY_NAME = new Map<string, TableRegistryEntry>(
  SYNCED_TABLES.map((entry) => [entry.name, entry])
);
const IDEMPOTENCY_TABLE_NAME = 'api_idempotency_keys';
const IDEMPOTENCY_KEY_SEP = '\u001f';
const TRAVEL_TRIPS_TABLE_NAME = 'travel_trips';
const TRAVEL_BOOKINGS_TABLE_NAME = 'travel_bookings';

let hydrated = false;
let hydrationPromise: Promise<void> | null = null;
let syncQueue: Promise<void> = Promise.resolve();
let localDataVersion: string | null = null;
let lastVersionCheckAt = 0;
let lastSyncedTotalChanges = -1;
let lastSyncAt: string | null = null;
let lastSyncError: string | null = null;
let deltaTriggersReady = false;
let pgIdempotencyTableReady = false;
let pgTravelTablesReady = false;

const sqliteColsCache = new Map<string, string[]>();

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (Cloud SQL waking from scale-to-zero)
  '57014', // query_canceled
  '53300', // too_many_connections
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

function isTransientPgError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; cause?: unknown };
  if (e.code && TRANSIENT_PG_CODES.has(String(e.code))) return true;
  const msg = String(e.message || '').toLowerCase();
  if (
    msg.includes('connection terminated') ||
    msg.includes('terminating connection') ||
    msg.includes('the database system is starting up') ||
    msg.includes('the database system is shutting down') ||
    msg.includes('timeout exceeded when trying to connect') ||
    msg.includes('connection timeout') ||
    msg.includes('too many clients') ||
    msg.includes('remaining connection slots') ||
    msg.includes('socket hang up') ||
    msg.includes('econnreset') ||
    msg.includes('epipe') ||
    msg.includes('etimedout') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('connection ended unexpectedly') ||
    msg.includes('cannot connect now')
  ) {
    return true;
  }
  if (e.cause && e.cause !== err) {
    return isTransientPgError(e.cause);
  }
  return false;
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withPgRetry<T>(label: string, fn: () => Promise<T>, maxAttempts = 5): Promise<T> {
  const backoffs = [350, 800, 1600, 2600];
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const transient = isTransientPgError(err);
      if (!transient || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = backoffs[Math.min(attempt - 1, backoffs.length - 1)];
      console.warn(
        `[CloudSQL] Transient error during ${label} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms:`,
        err instanceof Error ? err.message : String(err)
      );
      await sleepMs(delayMs);
    }
  }
  throw lastErr;
}

function getSqliteTotalChanges(sqliteDb: Database.Database): number {
  try {
    const row = sqliteDb.prepare('SELECT total_changes() AS c').get() as { c?: number } | undefined;
    return Number(row?.c ?? 0);
  } catch {
    return -1;
  }
}

function getSqliteColumns(sqliteDb: Database.Database, tableName: string): string[] {
  const cached = sqliteColsCache.get(tableName);
  if (cached) return cached;
  const info = sqliteDb.prepare(`PRAGMA table_info('${tableName}')`).all() as Array<{ name: string }>;
  const cols = info.map((c) => c.name);
  sqliteColsCache.set(tableName, cols);
  return cols;
}

function coerceValueForPg(rawVal: unknown, col: PgColumn): unknown {
  const colType = col.columnType;
  const isNotNull = Boolean(col.notNull);
  const defVal = col.default;

  if (colType === 'PgInteger') {
    if (rawVal === null || rawVal === undefined || rawVal === '') {
      return isNotNull ? (typeof defVal === 'number' ? defVal : 0) : null;
    }
    if (typeof rawVal === 'boolean') return rawVal ? 1 : 0;
    const n = Math.trunc(Number(rawVal));
    return Number.isFinite(n) ? n : isNotNull ? 0 : null;
  }

  if (colType === 'PgDoublePrecision') {
    if (rawVal === null || rawVal === undefined || rawVal === '') {
      return isNotNull ? (typeof defVal === 'number' ? defVal : 0) : null;
    }
    const n = Number(rawVal);
    return Number.isFinite(n) ? n : isNotNull ? 0 : null;
  }

  // PgText or fallback
  if (rawVal === null || rawVal === undefined) {
    return isNotNull ? (typeof defVal === 'string' ? defVal : '') : null;
  }
  return typeof rawVal === 'string' ? rawVal : String(rawVal);
}

function normalizeRowForPg(entry: TableRegistryEntry, rawRow: Record<string, unknown>): Record<string, unknown> {
  const pgCols = getTableColumns(entry.table);
  const normalized: Record<string, unknown> = {};
  for (const [propKey, colDef] of Object.entries(pgCols)) {
    normalized[propKey] = coerceValueForPg(rawRow[propKey], colDef as PgColumn);
  }
  return normalized;
}

function buildConflictUpdateSet(entry: TableRegistryEntry): Record<string, ReturnType<typeof sql.raw>> {
  const pgCols = getTableColumns(entry.table);
  const updateSet: Record<string, ReturnType<typeof sql.raw>> = {};
  for (const [propKey, colDef] of Object.entries(pgCols)) {
    if (propKey === entry.pkName) continue;
    const sqlColName = (colDef as PgColumn).name;
    updateSet[propKey] = sql.raw(`excluded."${sqlColName}"`);
  }
  return updateSet;
}

function ensureDeltaSyncTracking(sqliteDb: Database.Database): void {
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS _otlobha_sync_ctrl (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      paused INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO _otlobha_sync_ctrl (id, paused) VALUES (1, 0);

    CREATE TABLE IF NOT EXISTS _otlobha_dirty_sync (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      table_name TEXT NOT NULL,
      pk TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otlobha_dirty_sync_seq ON _otlobha_dirty_sync(seq);
  `);

  for (const entry of SYNCED_TABLES) {
    const cols = getSqliteColumns(sqliteDb, entry.name);
    if (cols.length === 0 || !cols.includes(entry.pkName)) continue;
    const tbl = entry.name;
    const pk = entry.pkName;
    sqliteDb.exec(`
      CREATE TRIGGER IF NOT EXISTS "_trg_ds_i_${tbl}"
      AFTER INSERT ON "${tbl}"
      WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
      BEGIN
        INSERT INTO _otlobha_dirty_sync(table_name, pk)
        VALUES ('${tbl}', CAST(NEW."${pk}" AS TEXT));
      END;

      CREATE TRIGGER IF NOT EXISTS "_trg_ds_u_${tbl}"
      AFTER UPDATE ON "${tbl}"
      WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
      BEGIN
        INSERT INTO _otlobha_dirty_sync(table_name, pk)
        VALUES ('${tbl}', CAST(NEW."${pk}" AS TEXT));
        INSERT INTO _otlobha_dirty_sync(table_name, pk)
        SELECT '${tbl}', CAST(OLD."${pk}" AS TEXT)
        WHERE CAST(OLD."${pk}" AS TEXT) != CAST(NEW."${pk}" AS TEXT);
      END;

      CREATE TRIGGER IF NOT EXISTS "_trg_ds_d_${tbl}"
      AFTER DELETE ON "${tbl}"
      WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
      BEGIN
        INSERT INTO _otlobha_dirty_sync(table_name, pk)
        VALUES ('${tbl}', CAST(OLD."${pk}" AS TEXT));
      END;
    `);
  }

  const idemCols = getSqliteColumns(sqliteDb, IDEMPOTENCY_TABLE_NAME);
  if (idemCols.includes('idempotency_key') && idemCols.includes('scope')) {
    sqliteDb.exec(`
      CREATE TRIGGER IF NOT EXISTS "_trg_ds_i_${IDEMPOTENCY_TABLE_NAME}"
      AFTER INSERT ON "${IDEMPOTENCY_TABLE_NAME}"
      WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
      BEGIN
        INSERT INTO _otlobha_dirty_sync(table_name, pk)
        VALUES ('${IDEMPOTENCY_TABLE_NAME}', NEW."idempotency_key" || char(31) || NEW."scope");
      END;

      CREATE TRIGGER IF NOT EXISTS "_trg_ds_u_${IDEMPOTENCY_TABLE_NAME}"
      AFTER UPDATE ON "${IDEMPOTENCY_TABLE_NAME}"
      WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
      BEGIN
        INSERT INTO _otlobha_dirty_sync(table_name, pk)
        VALUES ('${IDEMPOTENCY_TABLE_NAME}', NEW."idempotency_key" || char(31) || NEW."scope");
      END;

      CREATE TRIGGER IF NOT EXISTS "_trg_ds_d_${IDEMPOTENCY_TABLE_NAME}"
      AFTER DELETE ON "${IDEMPOTENCY_TABLE_NAME}"
      WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
      BEGIN
        INSERT INTO _otlobha_dirty_sync(table_name, pk)
        VALUES ('${IDEMPOTENCY_TABLE_NAME}', OLD."idempotency_key" || char(31) || OLD."scope");
      END;
    `);
  }

  for (const extraTbl of [TRAVEL_TRIPS_TABLE_NAME, TRAVEL_BOOKINGS_TABLE_NAME]) {
    const extraCols = getSqliteColumns(sqliteDb, extraTbl);
    if (extraCols.includes('id')) {
      sqliteDb.exec(`
        CREATE TRIGGER IF NOT EXISTS "_trg_ds_i_${extraTbl}"
        AFTER INSERT ON "${extraTbl}"
        WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
        BEGIN
          INSERT INTO _otlobha_dirty_sync(table_name, pk)
          VALUES ('${extraTbl}', CAST(NEW."id" AS TEXT));
        END;

        CREATE TRIGGER IF NOT EXISTS "_trg_ds_u_${extraTbl}"
        AFTER UPDATE ON "${extraTbl}"
        WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
        BEGIN
          INSERT INTO _otlobha_dirty_sync(table_name, pk)
          VALUES ('${extraTbl}', CAST(NEW."id" AS TEXT));
        END;

        CREATE TRIGGER IF NOT EXISTS "_trg_ds_d_${extraTbl}"
        AFTER DELETE ON "${extraTbl}"
        WHEN (SELECT paused FROM _otlobha_sync_ctrl WHERE id = 1) = 0
        BEGIN
          INSERT INTO _otlobha_dirty_sync(table_name, pk)
          VALUES ('${extraTbl}', CAST(OLD."id" AS TEXT));
        END;
      `);
    }
  }

  deltaTriggersReady = true;
}

function setDeltaSyncPaused(sqliteDb: Database.Database, paused: boolean): void {
  if (!deltaTriggersReady) return;
  try {
    sqliteDb.prepare('UPDATE _otlobha_sync_ctrl SET paused = ? WHERE id = 1').run(paused ? 1 : 0);
  } catch {
    // ignore if control table not initialized yet
  }
}

function clearDirtySyncLog(sqliteDb: Database.Database, upToSeq?: number): void {
  if (!deltaTriggersReady) return;
  try {
    if (typeof upToSeq === 'number' && Number.isFinite(upToSeq)) {
      sqliteDb.prepare('DELETE FROM _otlobha_dirty_sync WHERE seq <= ?').run(upToSeq);
    } else {
      sqliteDb.prepare('DELETE FROM _otlobha_dirty_sync').run();
    }
  } catch {
    // ignore if dirty log table not initialized yet
  }
}

function hasPendingDirtySync(sqliteDb: Database.Database): boolean {
  if (!deltaTriggersReady) return false;
  try {
    const row = sqliteDb.prepare('SELECT 1 AS ok FROM _otlobha_dirty_sync LIMIT 1').get() as { ok?: number } | undefined;
    return Boolean(row?.ok);
  } catch {
    return false;
  }
}

async function ensurePgIdempotencyTable(): Promise<boolean> {
  if (pgIdempotencyTableReady) return true;
  try {
    await withPgRetry('ensurePgIdempotencyTable', async () => {
      await pgDb.execute(sql`
        CREATE TABLE IF NOT EXISTS api_idempotency_keys (
          idempotency_key TEXT NOT NULL,
          scope TEXT NOT NULL,
          actor_id TEXT,
          status_code INTEGER NOT NULL DEFAULT 201,
          response_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          PRIMARY KEY (idempotency_key, scope)
        )
      `);
      await pgDb.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_pg_api_idempotency_expires ON api_idempotency_keys(expires_at)
      `);
    });
    pgIdempotencyTableReady = true;
    return true;
  } catch (err) {
    console.warn(
      '[PostgreSQL] Optional api_idempotency_keys table setup skipped:',
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

async function hydrateIdempotencyKeysFromPg(sqliteDb: Database.Database): Promise<void> {
  if (!pgIdempotencyTableReady) return;
  const cols = getSqliteColumns(sqliteDb, IDEMPOTENCY_TABLE_NAME);
  if (cols.length === 0) return;
  try {
    const nowIso = new Date().toISOString();
    const res = await withPgRetry('hydrateIdempotencyKeys', () =>
      pgDb.execute(sql`
        SELECT idempotency_key, scope, actor_id, status_code, response_json, created_at, expires_at
        FROM api_idempotency_keys
        WHERE expires_at > ${nowIso}
      `)
    );
    const rows = ((res as { rows?: Array<Record<string, unknown>> })?.rows || []) as Array<Record<string, unknown>>;
    setDeltaSyncPaused(sqliteDb, true);
    try {
      const tx = sqliteDb.transaction(() => {
        sqliteDb.prepare(`DELETE FROM "${IDEMPOTENCY_TABLE_NAME}"`).run();
        const stmt = sqliteDb.prepare(
          `INSERT OR REPLACE INTO "${IDEMPOTENCY_TABLE_NAME}"
           (idempotency_key, scope, actor_id, status_code, response_json, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const r of rows) {
          stmt.run(
            String(r.idempotency_key ?? ''),
            String(r.scope ?? ''),
            r.actor_id == null ? null : String(r.actor_id),
            Number(r.status_code ?? 201),
            String(r.response_json ?? '{}'),
            String(r.created_at ?? nowIso),
            String(r.expires_at ?? nowIso)
          );
        }
      });
      tx();
    } finally {
      setDeltaSyncPaused(sqliteDb, false);
    }
  } catch (err) {
    console.warn('[PostgreSQL] api_idempotency_keys hydration skipped:', err instanceof Error ? err.message : err);
  }
}

async function ensurePgTravelTables(): Promise<boolean> {
  if (pgTravelTablesReady) return true;
  try {
    await withPgRetry('ensurePgTravelTables', async () => {
      await pgDb.execute(sql`
        ALTER TABLE captains ADD COLUMN IF NOT EXISTS can_publish_private_travel INTEGER NOT NULL DEFAULT 0
      `);
      await pgDb.execute(sql`
        ALTER TABLE captains ADD COLUMN IF NOT EXISTS can_publish_public_travel INTEGER NOT NULL DEFAULT 0
      `);
      await pgDb.execute(sql`
        CREATE TABLE IF NOT EXISTS travel_trips (
          id TEXT PRIMARY KEY,
          captain_id TEXT NOT NULL,
          travel_type TEXT NOT NULL,
          from_city TEXT NOT NULL,
          to_city TEXT NOT NULL,
          pickup_location TEXT NOT NULL DEFAULT '',
          departure_time TEXT NOT NULL,
          departure_at TEXT,
          price DOUBLE PRECISION NOT NULL,
          available_seats INTEGER NOT NULL DEFAULT 4,
          total_seats INTEGER NOT NULL DEFAULT 4,
          car_model TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active',
          ended_reason TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        )
      `);
      await pgDb.execute(sql`
        ALTER TABLE travel_trips ADD COLUMN IF NOT EXISTS pickup_location TEXT NOT NULL DEFAULT ''
      `);
      await pgDb.execute(sql`
        ALTER TABLE travel_trips ADD COLUMN IF NOT EXISTS departure_at TEXT
      `);
      await pgDb.execute(sql`
        ALTER TABLE travel_trips ADD COLUMN IF NOT EXISTS ended_reason TEXT NOT NULL DEFAULT ''
      `);
      await pgDb.execute(sql`
        CREATE TABLE IF NOT EXISTS travel_bookings (
          id TEXT PRIMARY KEY,
          ticket_number TEXT NOT NULL DEFAULT '',
          travel_trip_id TEXT NOT NULL,
          customer_id TEXT NOT NULL,
          customer_name TEXT NOT NULL DEFAULT '',
          customer_phone TEXT NOT NULL DEFAULT '',
          seats_booked INTEGER NOT NULL DEFAULT 1,
          total_price DOUBLE PRECISION NOT NULL,
          status TEXT NOT NULL DEFAULT 'confirmed',
          created_at TEXT NOT NULL
        )
      `);
      await pgDb.execute(sql`
        ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS ticket_number TEXT NOT NULL DEFAULT ''
      `);
      await pgDb.execute(sql`
        ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS customer_name TEXT NOT NULL DEFAULT ''
      `);
      await pgDb.execute(sql`
        ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS customer_phone TEXT NOT NULL DEFAULT ''
      `);
    });
    pgTravelTablesReady = true;
    return true;
  } catch (err) {
    console.warn('[PostgreSQL] Optional travel tables setup skipped:', err instanceof Error ? err.message : err);
    return false;
  }
}

async function hydrateTravelDataFromPg(sqliteDb: Database.Database): Promise<void> {
  if (!pgTravelTablesReady) return;
  try {
    const [capPermRes, tripsRes, bookingsRes] = await withPgRetry('hydrateTravelData', () =>
      Promise.all([
        pgDb.execute(sql`SELECT id, can_publish_private_travel, can_publish_public_travel FROM captains`),
        pgDb.execute(sql`SELECT * FROM travel_trips`),
        pgDb.execute(sql`SELECT * FROM travel_bookings`),
      ])
    );

    const capPerms = ((capPermRes as { rows?: Array<Record<string, unknown>> })?.rows || []) as Array<Record<string, unknown>>;
    const tripRows = ((tripsRes as { rows?: Array<Record<string, unknown>> })?.rows || []) as Array<Record<string, unknown>>;
    const bookingRows = ((bookingsRes as { rows?: Array<Record<string, unknown>> })?.rows || []) as Array<Record<string, unknown>>;

    setDeltaSyncPaused(sqliteDb, true);
    sqliteDb.pragma('foreign_keys = OFF');
    try {
      const tx = sqliteDb.transaction(() => {
        const capCols = getSqliteColumns(sqliteDb, 'captains');
        if (capCols.includes('can_publish_private_travel') && capCols.includes('can_publish_public_travel')) {
          const updCap = sqliteDb.prepare(
            'UPDATE captains SET can_publish_private_travel = ?, can_publish_public_travel = ? WHERE id = ?'
          );
          for (const c of capPerms) {
            updCap.run(
              Number(c.can_publish_private_travel ? 1 : 0),
              Number(c.can_publish_public_travel ? 1 : 0),
              String(c.id ?? '')
            );
          }
        }

        if (getSqliteColumns(sqliteDb, TRAVEL_TRIPS_TABLE_NAME).length > 0) {
          sqliteDb.prepare(`DELETE FROM "${TRAVEL_TRIPS_TABLE_NAME}"`).run();
          const insTrip = sqliteDb.prepare(`
            INSERT OR REPLACE INTO travel_trips (
              id, captain_id, travel_type, from_city, to_city, pickup_location,
              departure_time, departure_at, price, available_seats, total_seats,
              car_model, notes, status, ended_reason, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const t of tripRows) {
            insTrip.run(
              String(t.id ?? ''),
              String(t.captain_id ?? ''),
              String(t.travel_type ?? 'public'),
              String(t.from_city ?? ''),
              String(t.to_city ?? ''),
              String(t.pickup_location ?? ''),
              String(t.departure_time ?? ''),
              t.departure_at == null ? null : String(t.departure_at),
              Number(t.price ?? 0),
              Number(t.available_seats ?? 0),
              Number(t.total_seats ?? 4),
              String(t.car_model ?? ''),
              String(t.notes ?? ''),
              String(t.status ?? 'active'),
              String(t.ended_reason ?? ''),
              String(t.created_at ?? new Date().toISOString())
            );
          }
        }

        if (getSqliteColumns(sqliteDb, TRAVEL_BOOKINGS_TABLE_NAME).length > 0) {
          sqliteDb.prepare(`DELETE FROM "${TRAVEL_BOOKINGS_TABLE_NAME}"`).run();
          const insBk = sqliteDb.prepare(`
            INSERT OR REPLACE INTO travel_bookings (
              id, ticket_number, travel_trip_id, customer_id, customer_name, customer_phone,
              seats_booked, total_price, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const b of bookingRows) {
            insBk.run(
              String(b.id ?? ''),
              String(b.ticket_number ?? ''),
              String(b.travel_trip_id ?? ''),
              String(b.customer_id ?? ''),
              String(b.customer_name ?? ''),
              String(b.customer_phone ?? ''),
              Number(b.seats_booked ?? 1),
              Number(b.total_price ?? 0),
              String(b.status ?? 'confirmed'),
              String(b.created_at ?? new Date().toISOString())
            );
          }
        }
      });
      tx();
    } finally {
      sqliteDb.pragma('foreign_keys = ON');
      setDeltaSyncPaused(sqliteDb, false);
    }
  } catch (err) {
    console.warn('[PostgreSQL] Travel data hydration skipped:', err instanceof Error ? err.message : err);
  }
}

function captureSnapshotFromSqlite(sqliteDb: Database.Database): void {
  ensureDeltaSyncTracking(sqliteDb);
  clearDirtySyncLog(sqliteDb);
  lastSyncedTotalChanges = getSqliteTotalChanges(sqliteDb);
}

async function fetchAllPgTables(): Promise<Map<string, Array<Record<string, unknown>>>> {
  return withPgRetry('fetchAllPgTables', async () => {
    const result = new Map<string, Array<Record<string, unknown>>>();
    const BATCH_CONCURRENCY = 6;
    for (let i = 0; i < SYNCED_TABLES.length; i += BATCH_CONCURRENCY) {
      const slice = SYNCED_TABLES.slice(i, i + BATCH_CONCURRENCY);
      const fetched = await Promise.all(
        slice.map(async (entry) => {
          const rows = (await pgDb.select().from(entry.table)) as Array<Record<string, unknown>>;
          return { name: entry.name, rows };
        })
      );
      for (const item of fetched) {
        result.set(item.name, item.rows);
      }
    }
    return result;
  });
}

function hydrateSqliteFromPgData(
  sqliteDb: Database.Database,
  pgData: Map<string, Array<Record<string, unknown>>>,
  rebuildFtsFn?: () => void
): void {
  setDeltaSyncPaused(sqliteDb, true);
  sqliteDb.pragma('foreign_keys = OFF');
  try {
    const tx = sqliteDb.transaction(() => {
      for (const entry of SYNCED_TABLES) {
        const sqliteCols = getSqliteColumns(sqliteDb, entry.name);
        if (sqliteCols.length === 0) continue;

        sqliteDb.prepare(`DELETE FROM "${entry.name}"`).run();
        const rows = pgData.get(entry.name) || [];
        if (rows.length === 0) continue;

        const pgColKeys = new Set(Object.keys(getTableColumns(entry.table)));
        const activeCols = sqliteCols.filter((c) => pgColKeys.has(c));
        if (activeCols.length === 0) continue;

        const placeholders = activeCols.map(() => '?').join(', ');
        const colList = activeCols.map((c) => `"${c}"`).join(', ');
        const stmt = sqliteDb.prepare(`INSERT OR REPLACE INTO "${entry.name}" (${colList}) VALUES (${placeholders})`);

        for (const row of rows) {
          const vals = activeCols.map((col) => {
            const v = row[col];
            if (v === null || v === undefined) return null;
            if (typeof v === 'boolean') return v ? 1 : 0;
            return v;
          });
          stmt.run(...vals);
        }
      }
    });
    tx();
    clearDirtySyncLog(sqliteDb);
  } finally {
    sqliteDb.pragma('foreign_keys = ON');
    setDeltaSyncPaused(sqliteDb, false);
  }

  if (rebuildFtsFn) {
    rebuildFtsFn();
  }
}

function makeNextDataVersion(): string {
  return `${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
}

async function seedCloudSqlFromSqlite(sqliteDb: Database.Database): Promise<string> {
  const initialVersion = makeNextDataVersion();
  await withPgRetry('seedCloudSqlFromSqlite', async () => {
    await pgDb.transaction(async (tx) => {
      for (const entry of SYNCED_TABLES) {
        const rows = sqliteDb.prepare(`SELECT * FROM "${entry.name}"`).all() as Array<Record<string, unknown>>;
        if (rows.length === 0) continue;

        const normalizedRows = rows
          .filter((r) => r[entry.pkName] !== null && r[entry.pkName] !== undefined)
          .map((r) => normalizeRowForPg(entry, r));

        const conflictSet = buildConflictUpdateSet(entry);
        for (let i = 0; i < normalizedRows.length; i += UPSERT_CHUNK_SIZE) {
          const chunk = normalizedRows.slice(i, i + UPSERT_CHUNK_SIZE);
          await tx
            .insert(entry.table)
            .values(chunk as never)
            .onConflictDoUpdate({
              target: entry.pkColumn,
              set: conflictSet as never,
            });
        }
      }

      const nowIso = new Date().toISOString();
      const allTableNamesJson = JSON.stringify(SYNCED_TABLES.map((t) => t.name));
      await tx
        .insert(schema.cloudSqlMeta)
        .values([
          { key: INITIALIZED_META_KEY, value: nowIso, updated_at: new Date() },
          { key: DATA_VERSION_META_KEY, value: initialVersion, updated_at: new Date() },
          { key: BACKFILLED_TABLES_META_KEY, value: allTableNamesJson, updated_at: new Date() },
        ])
        .onConflictDoUpdate({
          target: schema.cloudSqlMeta.key,
          set: {
            value: sql.raw('excluded."value"'),
            updated_at: sql.raw('excluded."updated_at"'),
          },
        });
    });
  });
  return initialVersion;
}

async function fetchRemoteDataVersion(): Promise<string | null> {
  return withPgRetry('fetchRemoteDataVersion', async () => {
    const rows = await pgDb
      .select({ value: schema.cloudSqlMeta.value })
      .from(schema.cloudSqlMeta)
      .where(eq(schema.cloudSqlMeta.key, DATA_VERSION_META_KEY))
      .limit(1);
    return rows[0]?.value ?? null;
  });
}

async function reloadSqliteFromCloudSqlUnlocked(
  sqliteDb: Database.Database,
  rebuildFtsFn?: () => void,
  knownRemoteVersion?: string | null
): Promise<void> {
  const pgData = await fetchAllPgTables();
  hydrateSqliteFromPgData(sqliteDb, pgData, rebuildFtsFn);
  await hydrateIdempotencyKeysFromPg(sqliteDb);
  await hydrateTravelDataFromPg(sqliteDb);
  captureSnapshotFromSqlite(sqliteDb);
  localDataVersion = knownRemoteVersion !== undefined ? knownRemoteVersion : await fetchRemoteDataVersion();
  lastVersionCheckAt = Date.now();
  const countsSummary = `merchants=${pgData.get('merchants')?.length ?? 0}, products=${pgData.get('products')?.length ?? 0}, banners=${pgData.get('storefront_banners')?.length ?? 0}, categories=${pgData.get('categories')?.length ?? 0}, orders=${pgData.get('orders')?.length ?? 0}`;
  console.log(`[CloudSQL] Re-hydrated runtime cache from PostgreSQL (${countsSummary})`);
}

/**
 * Lazy single-flight hydration from Cloud SQL PostgreSQL.
 * Retries transient scale-to-zero wake-up errors automatically.
 * Fail-safe: if Cloud SQL is configured and unreachable, throws CloudSqlUnavailableError (503)
 * and refuses to serve an empty database or overwrite Cloud SQL.
 */
export async function ensureHydratedFromCloudSql(
  sqliteDb: Database.Database,
  rebuildFtsFn?: () => void
): Promise<void> {
  if (hydrated) return;

  if (!isCloudSqlConfigured()) {
    captureSnapshotFromSqlite(sqliteDb);
    hydrated = true;
    return;
  }

  if (!hydrationPromise) {
    hydrationPromise = (async () => {
      try {
        const metaRows = await withPgRetry('readCloudSqlMeta', async () =>
          pgDb
            .select()
            .from(schema.cloudSqlMeta)
            .where(
              inArray(schema.cloudSqlMeta.key, [
                INITIALIZED_META_KEY,
                DATA_VERSION_META_KEY,
                BACKFILLED_TABLES_META_KEY,
              ])
            )
        );

        const initMeta = metaRows.find((r) => r.key === INITIALIZED_META_KEY);
        const verMeta = metaRows.find((r) => r.key === DATA_VERSION_META_KEY);
        const backfilledMeta = metaRows.find((r) => r.key === BACKFILLED_TABLES_META_KEY);
        const backfilledSet = new Set<string>();
        if (backfilledMeta?.value) {
          try {
            const parsed = JSON.parse(backfilledMeta.value);
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                if (typeof item === 'string' && item) backfilledSet.add(item);
              }
            }
          } catch {
            // ignore malformed meta JSON
          }
        }

        let pgHasExistingData = Boolean(initMeta);

        if (!pgHasExistingData) {
          // Double-check core tables in case rows exist prior to meta marker
          pgHasExistingData = await withPgRetry('probeCoreTables', async () => {
            const [svcCheck, merCheck, custCheck, ordCheck, prdCheck, admCheck, catCheck, bnrCheck] =
              await Promise.all([
                pgDb.select().from(schema.serviceConfigs).limit(1),
                pgDb.select().from(schema.merchants).limit(1),
                pgDb.select().from(schema.customers).limit(1),
                pgDb.select().from(schema.orders).limit(1),
                pgDb.select().from(schema.products).limit(1),
                pgDb.select().from(schema.adminUsers).limit(1),
                pgDb.select().from(schema.categories).limit(1),
                pgDb.select().from(schema.storefrontBanners).limit(1),
              ]);
            return (
              svcCheck.length > 0 ||
              merCheck.length > 0 ||
              custCheck.length > 0 ||
              ordCheck.length > 0 ||
              prdCheck.length > 0 ||
              admCheck.length > 0 ||
              catCheck.length > 0 ||
              bnrCheck.length > 0
            );
          });
        }

        if (pgHasExistingData) {
          const preloadedTables = await fetchAllPgTables();

          // Safe one-time backfill for newly added tables that start empty in PostgreSQL
          // (e.g. platform_main_categories, recipes, ride_vehicle_types, store_review_settings)
          // so local seed or pre-existing rows are pushed UP to Cloud SQL instead of wiped.
          const unbackfilledEntries = SYNCED_TABLES.filter((entry) => !backfilledSet.has(entry.name));
          let resolvedVersion = verMeta?.value ?? null;
          if (unbackfilledEntries.length > 0) {
            const tablesToSeedUp: Array<{ entry: TableRegistryEntry; rows: Array<Record<string, unknown>> }> = [];
            for (const entry of unbackfilledEntries) {
              const pgRows = preloadedTables.get(entry.name) || [];
              if (pgRows.length > 0) continue;
              const sqliteCols = getSqliteColumns(sqliteDb, entry.name);
              if (sqliteCols.length === 0) continue;
              const localRows = sqliteDb
                .prepare(`SELECT * FROM "${entry.name}"`)
                .all() as Array<Record<string, unknown>>;
              const normalized = localRows
                .filter((r) => r[entry.pkName] !== null && r[entry.pkName] !== undefined)
                .map((r) => normalizeRowForPg(entry, r));
              if (normalized.length > 0) {
                tablesToSeedUp.push({ entry, rows: normalized });
              }
            }

            const allTableNamesJson = JSON.stringify(SYNCED_TABLES.map((t) => t.name));
            const nextBackfillVersion = tablesToSeedUp.length > 0 ? makeNextDataVersion() : resolvedVersion || makeNextDataVersion();
            await withPgRetry('backfillNewTablesToCloudSql', async () => {
              await pgDb.transaction(async (tx) => {
                for (const item of tablesToSeedUp) {
                  const conflictSet = buildConflictUpdateSet(item.entry);
                  for (let i = 0; i < item.rows.length; i += UPSERT_CHUNK_SIZE) {
                    const chunk = item.rows.slice(i, i + UPSERT_CHUNK_SIZE);
                    await tx
                      .insert(item.entry.table)
                      .values(chunk as never)
                      .onConflictDoUpdate({
                        target: item.entry.pkColumn,
                        set: conflictSet as never,
                      });
                  }
                }
                await tx
                  .insert(schema.cloudSqlMeta)
                  .values([
                    { key: BACKFILLED_TABLES_META_KEY, value: allTableNamesJson, updated_at: new Date() },
                    ...(tablesToSeedUp.length > 0
                      ? [{ key: DATA_VERSION_META_KEY, value: nextBackfillVersion, updated_at: new Date() }]
                      : []),
                  ])
                  .onConflictDoUpdate({
                    target: schema.cloudSqlMeta.key,
                    set: {
                      value: sql.raw('excluded."value"'),
                      updated_at: sql.raw('excluded."updated_at"'),
                    },
                  });
              });
            });

            if (tablesToSeedUp.length > 0) {
              for (const item of tablesToSeedUp) {
                preloadedTables.set(item.entry.name, item.rows);
              }
              resolvedVersion = nextBackfillVersion;
              console.log(
                `[CloudSQL] Backfilled ${tablesToSeedUp.length} newly synced tables into PostgreSQL (${tablesToSeedUp.map((t) => `${t.entry.name}=${t.rows.length}`).join(', ')})`
              );
            }
          }

          hydrateSqliteFromPgData(sqliteDb, preloadedTables, rebuildFtsFn);

          if (!initMeta || !resolvedVersion) {
            resolvedVersion = resolvedVersion || makeNextDataVersion();
            await withPgRetry('ensureCloudSqlMeta', async () => {
              await pgDb
                .insert(schema.cloudSqlMeta)
                .values([
                  { key: INITIALIZED_META_KEY, value: new Date().toISOString(), updated_at: new Date() },
                  { key: DATA_VERSION_META_KEY, value: resolvedVersion!, updated_at: new Date() },
                ])
                .onConflictDoNothing();
            });
          }

          localDataVersion = resolvedVersion;
          lastVersionCheckAt = Date.now();
          const countsSummary = `merchants=${preloadedTables.get('merchants')?.length ?? 0}, products=${preloadedTables.get('products')?.length ?? 0}, main_categories=${preloadedTables.get('platform_main_categories')?.length ?? 0}, banners=${preloadedTables.get('storefront_banners')?.length ?? 0}, categories=${preloadedTables.get('categories')?.length ?? 0}, customers=${preloadedTables.get('customers')?.length ?? 0}, orders=${preloadedTables.get('orders')?.length ?? 0}`;
          console.log(`[CloudSQL] Hydrated primary runtime from PostgreSQL (${countsSummary})`);
        } else {
          localDataVersion = await seedCloudSqlFromSqlite(sqliteDb);
          lastVersionCheckAt = Date.now();
          console.log('[CloudSQL] Initialized fresh PostgreSQL database with Otlobha base seed data');
        }

        // Ensure durable JWT signing secrets exist in cloud_sql_meta so access tokens survive Cloud Run scale-to-zero & restarts
        try {
          const existingSecretRows = await withPgRetry('loadAuthSecrets', () =>
            pgDb
              .select()
              .from(schema.cloudSqlMeta)
              .where(inArray(schema.cloudSqlMeta.key, [JWT_ACCESS_SECRET_META_KEY, JWT_REFRESH_SECRET_META_KEY]))
          );
          let persistedAccess = existingSecretRows.find((r) => r.key === JWT_ACCESS_SECRET_META_KEY)?.value?.trim() || '';
          let persistedRefresh = existingSecretRows.find((r) => r.key === JWT_REFRESH_SECRET_META_KEY)?.value?.trim() || '';

          if (persistedAccess.length < 32 || persistedRefresh.length < 32) {
            const candidateAccess = crypto.randomBytes(32).toString('hex');
            const candidateRefresh = crypto.randomBytes(32).toString('hex');
            await withPgRetry('seedAuthSecrets', async () => {
              await pgDb
                .insert(schema.cloudSqlMeta)
                .values([
                  { key: JWT_ACCESS_SECRET_META_KEY, value: candidateAccess, updated_at: new Date() },
                  { key: JWT_REFRESH_SECRET_META_KEY, value: candidateRefresh, updated_at: new Date() },
                ])
                .onConflictDoNothing();
            });
            const verifiedRows = await withPgRetry('verifyAuthSecrets', () =>
              pgDb
                .select()
                .from(schema.cloudSqlMeta)
                .where(inArray(schema.cloudSqlMeta.key, [JWT_ACCESS_SECRET_META_KEY, JWT_REFRESH_SECRET_META_KEY]))
            );
            persistedAccess = verifiedRows.find((r) => r.key === JWT_ACCESS_SECRET_META_KEY)?.value?.trim() || candidateAccess;
            persistedRefresh = verifiedRows.find((r) => r.key === JWT_REFRESH_SECRET_META_KEY)?.value?.trim() || candidateRefresh;
          }

          hydratePersistedAuthSecrets({
            accessSecret: persistedAccess,
            refreshSecret: persistedRefresh,
          });
        } catch (secretErr) {
          console.warn(
            '[CloudSQL] Auth secret hydration skipped:',
            secretErr instanceof Error ? secretErr.message : secretErr
          );
        }

        await ensurePgIdempotencyTable();
        await ensurePgTravelTables();
        await hydrateIdempotencyKeysFromPg(sqliteDb);
        await hydrateTravelDataFromPg(sqliteDb);
        captureSnapshotFromSqlite(sqliteDb);
        hydrated = true;
        lastSyncError = null;
      } catch (err) {
        hydrationPromise = null;
        lastSyncError = err instanceof Error ? err.message : 'Unknown hydration error';
        console.error('[CloudSQL] Hydration error:', lastSyncError);
        throw new CloudSqlUnavailableError();
      }
    })();
  }

  return hydrationPromise;
}

/**
 * Ensures this server instance's SQLite read/write cache matches the latest Cloud SQL revision.
 * - Prevents stale state across multiple Cloud Run instances or Dev/Shared Preview containers.
 * - On read requests, checks `cloud_sql_meta.data_version` at most once every 4 seconds (1–2ms PK query).
 * - On mutating requests (`forceCheck: true`), always checks before executing the mutation so writes
 *   never operate on a stale local cache.
 */
export async function ensureFreshFromCloudSql(
  sqliteDb: Database.Database,
  rebuildFtsFn?: () => void,
  options?: { forceCheck?: boolean }
): Promise<void> {
  await ensureHydratedFromCloudSql(sqliteDb, rebuildFtsFn);
  if (!isCloudSqlConfigured()) return;

  const forceCheck = Boolean(options?.forceCheck);
  const now = Date.now();
  if (!forceCheck && now - lastVersionCheckAt < READ_FRESHNESS_INTERVAL_MS) {
    return;
  }

  // Serialize freshness check on syncQueue so it never races with an in-flight write-through commit
  const task = syncQueue.then(async () => {
    const insideNow = Date.now();
    if (!forceCheck && insideNow - lastVersionCheckAt < READ_FRESHNESS_INTERVAL_MS) {
      return;
    }
    try {
      const remoteVersion = await fetchRemoteDataVersion();
      lastVersionCheckAt = Date.now();
      if (remoteVersion && remoteVersion !== localDataVersion) {
        await reloadSqliteFromCloudSqlUnlocked(sqliteDb, rebuildFtsFn, remoteVersion);
      } else if (remoteVersion && !localDataVersion) {
        localDataVersion = remoteVersion;
      }
    } catch (err) {
      lastSyncError = err instanceof Error ? err.message : 'Unknown freshness check error';
      console.error('[CloudSQL] Freshness check error:', lastSyncError);
      // On mutating requests, fail safe with 503 rather than writing against potentially stale data
      if (forceCheck) {
        throw new CloudSqlUnavailableError();
      }
    }
  });

  syncQueue = task.catch(() => {});
  await task;
}

/**
 * Awaited delta write-through sync to Cloud SQL PostgreSQL via Drizzle ORM.
 * - Computes exact per-table upserts & hard deletes against the last committed snapshot.
 * - Deletes in REVERSE table order (children -> parents) and upserts in FORWARD order (parents -> children).
 * - Atomically advances `cloud_sql_meta.data_version` inside the same PostgreSQL transaction.
 * - Retries transient Cloud SQL scale-to-zero / connection-reset errors automatically.
 * - Fail-safe rollback: if PostgreSQL still cannot commit after retries, re-hydrates local SQLite from
 *   Cloud SQL so local cache NEVER silently diverges from persistent storage.
 */
export async function syncChangesToCloudSql(
  sqliteDb: Database.Database,
  reason = 'mutation',
  rebuildFtsFn?: () => void
): Promise<{ tablesUpdated: number; upserted: number; deleted: number }> {
  if (!isCloudSqlConfigured()) {
    lastSyncedTotalChanges = getSqliteTotalChanges(sqliteDb);
    return { tablesUpdated: 0, upserted: 0, deleted: 0 };
  }
  if (!hydrated) {
    throw new CloudSqlUnavailableError('تعذر حفظ البيانات قبل اكتمال التحميل من قاعدة البيانات الرئيسية.');
  }

  let result = { tablesUpdated: 0, upserted: 0, deleted: 0 };

  const task = syncQueue.then(async () => {
    if (!deltaTriggersReady) {
      ensureDeltaSyncTracking(sqliteDb);
    }

    const maxSeqRow = sqliteDb
      .prepare('SELECT MAX(seq) AS max_seq FROM _otlobha_dirty_sync')
      .get() as { max_seq?: number | null } | undefined;
    const maxSeq = Number(maxSeqRow?.max_seq ?? 0);
    if (!maxSeq) {
      lastSyncedTotalChanges = getSqliteTotalChanges(sqliteDb);
      result = { tablesUpdated: 0, upserted: 0, deleted: 0 };
      return;
    }

    const dirtyRows = sqliteDb
      .prepare('SELECT DISTINCT table_name, pk FROM _otlobha_dirty_sync WHERE seq <= ?')
      .all(maxSeq) as Array<{ table_name: string; pk: string }>;

    const dirtyPksByTable = new Map<string, Set<string>>();
    for (const d of dirtyRows) {
      if (!d.table_name || d.pk === null || d.pk === undefined) continue;
      let set = dirtyPksByTable.get(d.table_name);
      if (!set) {
        set = new Set<string>();
        dirtyPksByTable.set(d.table_name, set);
      }
      set.add(String(d.pk));
    }

    const tableDeltas: Array<{
      entry: TableRegistryEntry;
      upserts: Array<Record<string, unknown>>;
      deletes: string[];
    }> = [];

    const SQLITE_IN_CHUNK = 400;
    for (const entry of SYNCED_TABLES) {
      const pkSet = dirtyPksByTable.get(entry.name);
      if (!pkSet || pkSet.size === 0) continue;

      const pkList = Array.from(pkSet);
      const foundPks = new Set<string>();
      const upserts: Array<Record<string, unknown>> = [];

      for (let i = 0; i < pkList.length; i += SQLITE_IN_CHUNK) {
        const chunk = pkList.slice(i, i + SQLITE_IN_CHUNK);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = sqliteDb
          .prepare(`SELECT * FROM "${entry.name}" WHERE "${entry.pkName}" IN (${placeholders})`)
          .all(...chunk) as Array<Record<string, unknown>>;
        for (const row of rows) {
          const pkRaw = row[entry.pkName];
          if (pkRaw === null || pkRaw === undefined) continue;
          const pkStr = String(pkRaw);
          foundPks.add(pkStr);
          upserts.push(normalizeRowForPg(entry, row));
        }
      }

      const deletes: string[] = [];
      for (const pk of pkList) {
        if (!foundPks.has(pk)) {
          deletes.push(pk);
        }
      }

      if (upserts.length > 0 || deletes.length > 0) {
        tableDeltas.push({ entry, upserts, deletes });
      }
    }

    // Also compute dirty api_idempotency_keys delta (composite PK: idempotency_key + scope)
    const dirtyIdemPks = dirtyPksByTable.get(IDEMPOTENCY_TABLE_NAME);
    const idemUpserts: Array<{
      idempotency_key: string;
      scope: string;
      actor_id: string | null;
      status_code: number;
      response_json: string;
      created_at: string;
      expires_at: string;
    }> = [];
    const idemDeletes: Array<{ idempotency_key: string; scope: string }> = [];

    if (pgIdempotencyTableReady && dirtyIdemPks && dirtyIdemPks.size > 0) {
      const lookupIdem = sqliteDb.prepare(
        `SELECT idempotency_key, scope, actor_id, status_code, response_json, created_at, expires_at
         FROM "${IDEMPOTENCY_TABLE_NAME}" WHERE idempotency_key = ? AND scope = ?`
      );
      for (const composite of dirtyIdemPks) {
        const sepIdx = composite.indexOf(IDEMPOTENCY_KEY_SEP);
        if (sepIdx < 0) continue;
        const key = composite.slice(0, sepIdx);
        const scope = composite.slice(sepIdx + 1);
        const row = lookupIdem.get(key, scope) as Record<string, unknown> | undefined;
        if (row) {
          idemUpserts.push({
            idempotency_key: String(row.idempotency_key ?? key),
            scope: String(row.scope ?? scope),
            actor_id: row.actor_id == null ? null : String(row.actor_id),
            status_code: Number(row.status_code ?? 201),
            response_json: String(row.response_json ?? '{}'),
            created_at: String(row.created_at ?? new Date().toISOString()),
            expires_at: String(row.expires_at ?? new Date().toISOString()),
          });
        } else {
          idemDeletes.push({ idempotency_key: key, scope });
        }
      }
    }

    // Also compute dirty travel_trips, travel_bookings, and captain travel permission deltas
    const travelTripUpserts: Array<Record<string, unknown>> = [];
    const travelTripDeletes: string[] = [];
    const travelBookingUpserts: Array<Record<string, unknown>> = [];
    const travelBookingDeletes: string[] = [];
    const captainTravelPermUpdates: Array<{ id: string; can_private: number; can_public: number }> = [];

    if (pgTravelTablesReady) {
      const dirtyCaptains = dirtyPksByTable.get('captains');
      if (dirtyCaptains && dirtyCaptains.size > 0) {
        const capCols = getSqliteColumns(sqliteDb, 'captains');
        if (capCols.includes('can_publish_private_travel') && capCols.includes('can_publish_public_travel')) {
          const lookupCapPerm = sqliteDb.prepare(
            'SELECT id, can_publish_private_travel, can_publish_public_travel FROM captains WHERE id = ?'
          );
          for (const cid of dirtyCaptains) {
            const row = lookupCapPerm.get(cid) as Record<string, unknown> | undefined;
            if (row) {
              captainTravelPermUpdates.push({
                id: String(row.id),
                can_private: Number(row.can_publish_private_travel ? 1 : 0),
                can_public: Number(row.can_publish_public_travel ? 1 : 0),
              });
            }
          }
        }
      }

      const dirtyTrips = dirtyPksByTable.get(TRAVEL_TRIPS_TABLE_NAME);
      if (dirtyTrips && dirtyTrips.size > 0) {
        const lookupTrip = sqliteDb.prepare(`SELECT * FROM "${TRAVEL_TRIPS_TABLE_NAME}" WHERE id = ?`);
        for (const tid of dirtyTrips) {
          const row = lookupTrip.get(tid) as Record<string, unknown> | undefined;
          if (row) travelTripUpserts.push(row);
          else travelTripDeletes.push(tid);
        }
      }

      const dirtyBookings = dirtyPksByTable.get(TRAVEL_BOOKINGS_TABLE_NAME);
      if (dirtyBookings && dirtyBookings.size > 0) {
        const lookupBk = sqliteDb.prepare(`SELECT * FROM "${TRAVEL_BOOKINGS_TABLE_NAME}" WHERE id = ?`);
        for (const bid of dirtyBookings) {
          const row = lookupBk.get(bid) as Record<string, unknown> | undefined;
          if (row) travelBookingUpserts.push(row);
          else travelBookingDeletes.push(bid);
        }
      }
    }

    const hasTravelDeltas =
      travelTripUpserts.length > 0 ||
      travelTripDeletes.length > 0 ||
      travelBookingUpserts.length > 0 ||
      travelBookingDeletes.length > 0 ||
      captainTravelPermUpdates.length > 0;

    if (tableDeltas.length === 0 && idemUpserts.length === 0 && idemDeletes.length === 0 && !hasTravelDeltas) {
      clearDirtySyncLog(sqliteDb, maxSeq);
      lastSyncedTotalChanges = getSqliteTotalChanges(sqliteDb);
      result = { tablesUpdated: 0, upserted: 0, deleted: 0 };
      return;
    }

    const nextVersion = makeNextDataVersion();
    let totalUpserted = 0;
    let totalDeleted = 0;

    try {
      await withPgRetry(`sync:${reason}`, async () => {
        totalUpserted = 0;
        totalDeleted = 0;
        await pgDb.transaction(async (tx) => {
          // 1. Apply all DELETEs in REVERSE order (child tables before parent tables)
          for (let idx = tableDeltas.length - 1; idx >= 0; idx--) {
            const delta = tableDeltas[idx];
            if (delta.deletes.length > 0) {
              for (let i = 0; i < delta.deletes.length; i += DELETE_CHUNK_SIZE) {
                const chunk = delta.deletes.slice(i, i + DELETE_CHUNK_SIZE);
                await tx.delete(delta.entry.table).where(inArray(delta.entry.pkColumn, chunk));
              }
              totalDeleted += delta.deletes.length;
            }
          }

          // 2. Apply all UPSERTs in FORWARD order (parent tables before child tables)
          for (const delta of tableDeltas) {
            if (delta.upserts.length > 0) {
              const conflictSet = buildConflictUpdateSet(delta.entry);
              for (let i = 0; i < delta.upserts.length; i += UPSERT_CHUNK_SIZE) {
                const chunk = delta.upserts.slice(i, i + UPSERT_CHUNK_SIZE);
                await tx
                  .insert(delta.entry.table)
                  .values(chunk as never)
                  .onConflictDoUpdate({
                    target: delta.entry.pkColumn,
                    set: conflictSet as never,
                  });
              }
              totalUpserted += delta.upserts.length;
            }
          }

          // 2b. Sync api_idempotency_keys deltas
          if (pgIdempotencyTableReady) {
            for (const del of idemDeletes) {
              await tx.execute(sql`
                DELETE FROM api_idempotency_keys
                WHERE idempotency_key = ${del.idempotency_key} AND scope = ${del.scope}
              `);
              totalDeleted += 1;
            }
            for (const up of idemUpserts) {
              await tx.execute(sql`
                INSERT INTO api_idempotency_keys (
                  idempotency_key, scope, actor_id, status_code, response_json, created_at, expires_at
                ) VALUES (
                  ${up.idempotency_key}, ${up.scope}, ${up.actor_id}, ${up.status_code},
                  ${up.response_json}, ${up.created_at}, ${up.expires_at}
                )
                ON CONFLICT (idempotency_key, scope) DO UPDATE SET
                  actor_id = EXCLUDED.actor_id,
                  status_code = EXCLUDED.status_code,
                  response_json = EXCLUDED.response_json,
                  expires_at = EXCLUDED.expires_at
              `);
              totalUpserted += 1;
            }
          }

          // 2c. Sync travel_trips, travel_bookings, and captain travel permission flags
          if (pgTravelTablesReady && hasTravelDeltas) {
            for (const bid of travelBookingDeletes) {
              await tx.execute(sql`DELETE FROM travel_bookings WHERE id = ${bid}`);
              totalDeleted += 1;
            }
            for (const tid of travelTripDeletes) {
              await tx.execute(sql`DELETE FROM travel_trips WHERE id = ${tid}`);
              totalDeleted += 1;
            }
            for (const cp of captainTravelPermUpdates) {
              await tx.execute(sql`
                UPDATE captains
                SET can_publish_private_travel = ${cp.can_private},
                    can_publish_public_travel = ${cp.can_public}
                WHERE id = ${cp.id}
              `);
            }
            for (const t of travelTripUpserts) {
              await tx.execute(sql`
                INSERT INTO travel_trips (
                  id, captain_id, travel_type, from_city, to_city, pickup_location,
                  departure_time, departure_at, price, available_seats, total_seats,
                  car_model, notes, status, ended_reason, created_at
                ) VALUES (
                  ${String(t.id ?? '')}, ${String(t.captain_id ?? '')}, ${String(t.travel_type ?? 'public')},
                  ${String(t.from_city ?? '')}, ${String(t.to_city ?? '')}, ${String(t.pickup_location ?? '')},
                  ${String(t.departure_time ?? '')}, ${t.departure_at == null ? null : String(t.departure_at)},
                  ${Number(t.price ?? 0)}, ${Number(t.available_seats ?? 0)}, ${Number(t.total_seats ?? 4)},
                  ${String(t.car_model ?? '')}, ${String(t.notes ?? '')}, ${String(t.status ?? 'active')},
                  ${String(t.ended_reason ?? '')}, ${String(t.created_at ?? new Date().toISOString())}
                )
                ON CONFLICT (id) DO UPDATE SET
                  travel_type = EXCLUDED.travel_type,
                  from_city = EXCLUDED.from_city,
                  to_city = EXCLUDED.to_city,
                  pickup_location = EXCLUDED.pickup_location,
                  departure_time = EXCLUDED.departure_time,
                  departure_at = EXCLUDED.departure_at,
                  price = EXCLUDED.price,
                  available_seats = EXCLUDED.available_seats,
                  total_seats = EXCLUDED.total_seats,
                  car_model = EXCLUDED.car_model,
                  notes = EXCLUDED.notes,
                  status = EXCLUDED.status,
                  ended_reason = EXCLUDED.ended_reason
              `);
              totalUpserted += 1;
            }
            for (const b of travelBookingUpserts) {
              await tx.execute(sql`
                INSERT INTO travel_bookings (
                  id, ticket_number, travel_trip_id, customer_id, customer_name, customer_phone,
                  seats_booked, total_price, status, created_at
                ) VALUES (
                  ${String(b.id ?? '')}, ${String(b.ticket_number ?? '')}, ${String(b.travel_trip_id ?? '')},
                  ${String(b.customer_id ?? '')}, ${String(b.customer_name ?? '')}, ${String(b.customer_phone ?? '')},
                  ${Number(b.seats_booked ?? 1)}, ${Number(b.total_price ?? 0)}, ${String(b.status ?? 'confirmed')},
                  ${String(b.created_at ?? new Date().toISOString())}
                )
                ON CONFLICT (id) DO UPDATE SET
                  ticket_number = EXCLUDED.ticket_number,
                  customer_name = EXCLUDED.customer_name,
                  customer_phone = EXCLUDED.customer_phone,
                  seats_booked = EXCLUDED.seats_booked,
                  total_price = EXCLUDED.total_price,
                  status = EXCLUDED.status
              `);
              totalUpserted += 1;
            }
          }

          // 3. Advance cross-instance revision marker atomically inside the same PG transaction
          await tx
            .insert(schema.cloudSqlMeta)
            .values({
              key: DATA_VERSION_META_KEY,
              value: nextVersion,
              updated_at: new Date(),
            })
            .onConflictDoUpdate({
              target: schema.cloudSqlMeta.key,
              set: {
                value: nextVersion,
                updated_at: new Date(),
              },
            });
        });
      });

      // Clear only the dirty log entries up to maxSeq so concurrent writes during PG commit are never lost
      clearDirtySyncLog(sqliteDb, maxSeq);
      localDataVersion = nextVersion;
      lastVersionCheckAt = Date.now();
      lastSyncedTotalChanges = getSqliteTotalChanges(sqliteDb);
      lastSyncAt = new Date().toISOString();
      lastSyncError = null;

      result = {
        tablesUpdated: tableDeltas.length + (idemUpserts.length > 0 || idemDeletes.length > 0 ? 1 : 0),
        upserted: totalUpserted,
        deleted: totalDeleted,
      };
    } catch (err) {
      lastSyncError = err instanceof Error ? err.message : 'Unknown write-through error';
      console.error(`[CloudSQL] Write-through sync failed (${reason}):`, lastSyncError);

      // Prevent silent divergence where SQLite shows unsaved rows that vanish after container idle/restart:
      // Roll back local SQLite to the authoritative PostgreSQL state.
      try {
        await reloadSqliteFromCloudSqlUnlocked(sqliteDb, rebuildFtsFn);
      } catch (rollbackErr) {
        console.error(
          '[CloudSQL] Could not reload SQLite after sync failure:',
          rollbackErr instanceof Error ? rollbackErr.message : rollbackErr
        );
      }

      throw new CloudSqlUnavailableError('تعذر حفظ التغييرات في قاعدة البيانات الرئيسية مؤقتًا، يرجى المحاولة مرة أخرى.');
    }
  });

  // Keep syncQueue alive even if a single sync fails so subsequent requests aren't permanently poisoned
  syncQueue = task.catch(() => {});
  await task;
  return result;
}

/**
 * Zero-cost safety net for routes that mutate SQLite outside `res.json`/`res.send` (e.g., GET verify links,
 * 204 responses, or background tasks). Checks `_otlobha_dirty_sync` in-memory (~0.01ms) and only talks
 * to PostgreSQL when an unsynced SQLite write actually occurred.
 */
export async function syncIfSqliteMutated(
  sqliteDb: Database.Database,
  reason = 'deferred_check',
  rebuildFtsFn?: () => void
): Promise<void> {
  if (!isCloudSqlConfigured() || !hydrated) return;
  if (deltaTriggersReady) {
    if (!hasPendingDirtySync(sqliteDb)) return;
  } else {
    const currentChanges = getSqliteTotalChanges(sqliteDb);
    if (currentChanges < 0 || currentChanges === lastSyncedTotalChanges) return;
  }
  try {
    await syncChangesToCloudSql(sqliteDb, reason, rebuildFtsFn);
  } catch (err) {
    console.error(`[CloudSQL] Deferred mutation sync failed (${reason}):`, err instanceof Error ? err.message : err);
  }
}

export async function flushCloudSqlBeforeShutdown(sqliteDb: Database.Database): Promise<void> {
  if (!isCloudSqlConfigured() || !hydrated) return;
  try {
    const res = await syncChangesToCloudSql(sqliteDb, 'shutdown');
    if (res.upserted > 0 || res.deleted > 0) {
      console.log(
        `[CloudSQL] Flushed pending changes on shutdown (tables=${res.tablesUpdated}, upserts=${res.upserted}, deletes=${res.deleted})`
      );
    }
  } catch (err) {
    console.error('[CloudSQL] Shutdown flush warning:', err instanceof Error ? err.message : 'Unknown error');
  }
}

export function isCloudSqlHydrated(): boolean {
  return hydrated;
}

export function getCloudSqlPersistenceStatus(): {
  configured: boolean;
  hydrated: boolean;
  data_version: string | null;
  last_sync_at: string | null;
  last_sync_error: string | null;
} {
  return {
    configured: isCloudSqlConfigured(),
    hydrated,
    data_version: localDataVersion,
    last_sync_at: lastSyncAt,
    last_sync_error: lastSyncError,
  };
}
