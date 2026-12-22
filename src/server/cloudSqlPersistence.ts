import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { and, eq, getTableColumns, gt, inArray, sql } from 'drizzle-orm';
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
  { name: 'merchant_branding_media', table: schema.merchantBrandingMedia, pkName: 'id', pkColumn: schema.merchantBrandingMedia.id },
  { name: 'service_provider_media', table: schema.serviceProviderMedia, pkName: 'id', pkColumn: schema.serviceProviderMedia.id },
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
  { name: 'travel_trips', table: schema.travelTrips, pkName: 'id', pkColumn: schema.travelTrips.id },
  { name: 'travel_bookings', table: schema.travelBookings, pkName: 'id', pkColumn: schema.travelBookings.id },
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
  { name: 'rewards_settings', table: schema.rewardsSettings, pkName: 'id', pkColumn: schema.rewardsSettings.id },
  { name: 'reward_campaigns', table: schema.rewardCampaigns, pkName: 'id', pkColumn: schema.rewardCampaigns.id },
  { name: 'reward_boxes', table: schema.rewardBoxes, pkName: 'id', pkColumn: schema.rewardBoxes.id },
  { name: 'reward_prizes', table: schema.rewardPrizes, pkName: 'id', pkColumn: schema.rewardPrizes.id },
  { name: 'reward_box_prizes', table: schema.rewardBoxPrizes, pkName: 'id', pkColumn: schema.rewardBoxPrizes.id },
  { name: 'customer_reward_accounts', table: schema.customerRewardAccounts, pkName: 'customer_id', pkColumn: schema.customerRewardAccounts.customer_id },
  { name: 'reward_key_ledger', table: schema.rewardKeyLedger, pkName: 'id', pkColumn: schema.rewardKeyLedger.id },
  { name: 'customer_rewards', table: schema.customerRewards, pkName: 'id', pkColumn: schema.customerRewards.id },
  { name: 'reward_box_openings', table: schema.rewardBoxOpenings, pkName: 'id', pkColumn: schema.rewardBoxOpenings.id },
  { name: 'reward_audit_logs', table: schema.rewardAuditLogs, pkName: 'id', pkColumn: schema.rewardAuditLogs.id },
  { name: 'whatsapp_settings', table: schema.whatsappSettings, pkName: 'id', pkColumn: schema.whatsappSettings.id },
  { name: 'whatsapp_auth_state', table: schema.whatsappAuthState, pkName: 'key', pkColumn: schema.whatsappAuthState.key },
  { name: 'whatsapp_message_logs', table: schema.whatsappMessageLogs, pkName: 'id', pkColumn: schema.whatsappMessageLogs.id },
  // Home services / craftsmen (أنس 2026-12-22): these were missing from the
  // registry, so craftsmen, service requests, chat, contract settings and
  // moderation warnings lived only in the ephemeral local SQLite file and
  // vanished on every container restart (catalog reseeded, people did not).
  { name: 'home_service_categories', table: schema.homeServiceCategories, pkName: 'id', pkColumn: schema.homeServiceCategories.id },
  { name: 'home_services_catalog', table: schema.homeServicesCatalog, pkName: 'id', pkColumn: schema.homeServicesCatalog.id },
  { name: 'home_services_settings', table: schema.homeServicesSettings, pkName: 'key', pkColumn: schema.homeServicesSettings.key },
  { name: 'service_providers', table: schema.serviceProviders, pkName: 'id', pkColumn: schema.serviceProviders.id },
  { name: 'service_provider_services', table: schema.serviceProviderServices, pkName: 'id', pkColumn: schema.serviceProviderServices.id },
  { name: 'home_service_requests', table: schema.homeServiceRequests, pkName: 'id', pkColumn: schema.homeServiceRequests.id },
  { name: 'home_service_messages', table: schema.homeServiceMessages, pkName: 'id', pkColumn: schema.homeServiceMessages.id },
  { name: 'chat_moderation_warnings', table: schema.chatModerationWarnings, pkName: 'id', pkColumn: schema.chatModerationWarnings.id },
  { name: 'banned_phones', table: schema.bannedPhones, pkName: 'phone_normalized', pkColumn: schema.bannedPhones.phone_normalized },  // Remaining 18 operational tables (2026-12-22): wallet/shift/commission,
  // carts/radar/scratch, cargo, admin ops and dispatch attempts were
  // local-only and vanished on restart, same fault as the craftsmen.
  { name: 'captain_wallet_transactions', table: schema.captainWalletTransactions, pkName: 'id', pkColumn: schema.captainWalletTransactions.id },
  { name: 'captain_wallet_chat_messages', table: schema.captainWalletChatMessages, pkName: 'id', pkColumn: schema.captainWalletChatMessages.id },
  { name: 'daily_shift_operations', table: schema.dailyShiftOperations, pkName: 'id', pkColumn: schema.dailyShiftOperations.id },
  { name: 'commission_settings', table: schema.commissionSettings, pkName: 'id', pkColumn: schema.commissionSettings.id },
  { name: 'customer_carts', table: schema.customerCarts, pkName: 'customer_id', pkColumn: schema.customerCarts.customer_id },
  { name: 'abandoned_cart_settings', table: schema.abandonedCartSettings, pkName: 'id', pkColumn: schema.abandonedCartSettings.id },
  { name: 'radar_challenges', table: schema.radarChallenges, pkName: 'id', pkColumn: schema.radarChallenges.id },
  { name: 'radar_settings', table: schema.radarSettings, pkName: 'id', pkColumn: schema.radarSettings.id },
  { name: 'scratch_coupon_cards', table: schema.scratchCouponCards, pkName: 'id', pkColumn: schema.scratchCouponCards.id },
  { name: 'scratch_coupon_settings', table: schema.scratchCouponSettings, pkName: 'id', pkColumn: schema.scratchCouponSettings.id },
  { name: 'cargo_move_requests', table: schema.cargoMoveRequests, pkName: 'id', pkColumn: schema.cargoMoveRequests.id },
  { name: 'cargo_move_media', table: schema.cargoMoveMedia, pkName: 'id', pkColumn: schema.cargoMoveMedia.id },
  { name: 'admin_tasks', table: schema.adminTasks, pkName: 'id', pkColumn: schema.adminTasks.id },
  { name: 'admin_task_events', table: schema.adminTaskEvents, pkName: 'id', pkColumn: schema.adminTaskEvents.id },
  { name: 'admin_alerts', table: schema.adminAlerts, pkName: 'id', pkColumn: schema.adminAlerts.id },
  { name: 'admin_alert_settings', table: schema.adminAlertSettings, pkName: 'id', pkColumn: schema.adminAlertSettings.id },
  { name: 'order_dispatch_attempts', table: schema.orderDispatchAttempts, pkName: 'id', pkColumn: schema.orderDispatchAttempts.id },
  { name: 'order_offer_migrations', table: schema.orderOfferMigrations, pkName: 'key', pkColumn: schema.orderOfferMigrations.key },
  { name: 'admin_auto_chat_config', table: schema.adminAutoChatConfig, pkName: 'id', pkColumn: schema.adminAutoChatConfig.id },
];

// Exported for the persistence guard test: every operational SQLite table
// must be listed here or explicitly allowlisted there, never silently local.
export const SYNCED_TABLE_NAMES: string[] = SYNCED_TABLES.map((t) => t.name);

const INITIALIZED_META_KEY = 'initialized_v1';
const DATA_VERSION_META_KEY = 'data_version';
const BACKFILLED_TABLES_META_KEY = 'backfilled_tables_v2';
// Set once the cloud_sql_meta row store has been seeded from local rows.
// Before it exists, local rows seed up (rescuing anything written while an
// older build ran those tables local-only); after it, the cloud store is
// authoritative even when empty, so a dashboard clear stays cleared and
// seeded defaults never resurrect deleted rows on restart.
const META_STORE_INITIALIZED_META_KEY = 'meta_row_store_initialized_v1';
const JWT_ACCESS_SECRET_META_KEY = 'jwt_access_secret_v1';
const JWT_REFRESH_SECRET_META_KEY = 'jwt_refresh_secret_v1';
const UPSERT_CHUNK_SIZE = 150;
const MEDIA_UPSERT_CHUNK_SIZE = 5;
const MEDIA_TABLE_NAMES = new Set(['merchant_branding_media', 'service_provider_media', 'cargo_move_media']);
const DELETE_CHUNK_SIZE = 400;
const READ_FRESHNESS_INTERVAL_MS = 4000;

function getUpsertChunkSize(tableName: string): number {
  return MEDIA_TABLE_NAMES.has(tableName) ? MEDIA_UPSERT_CHUNK_SIZE : UPSERT_CHUNK_SIZE;
}

const TABLE_REGISTRY_BY_NAME = new Map<string, TableRegistryEntry>(
  SYNCED_TABLES.map((entry) => [entry.name, entry])
);
const IDEMPOTENCY_TABLE_NAME = 'api_idempotency_keys';
const IDEMPOTENCY_KEY_SEP = '\u001f';

let hydrated = false;
let hydrationPromise: Promise<void> | null = null;
let syncQueue: Promise<void> = Promise.resolve();
let localDataVersion: string | null = null;
let lastVersionCheckAt = 0;
let lastSyncedTotalChanges = -1;
let lastSyncAt: string | null = null;
let lastSyncError: string | null = null;
let deltaTriggersReady = false;
// The 28 tables that joined the registry on 2026-12-22 sync through the
// existing cloud_sql_meta table (see META_ROW_PREFIX below): the Cloud SQL
// runtime user has DML rights on existing tables but was refused CREATE
// TABLE (42501), and that refusal must neither 503 the whole platform nor
// leave these tables silently local-only.
const deltaTrackedTables = new Set<string>();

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

async function withPgRetry<T>(label: string, fn: () => Promise<T>, maxAttempts = 8): Promise<T> {
  // Transient-only retries (permanent errors throw at once): Cloud SQL
  // scale-to-zero wake-up can take tens of seconds, and riding it out here
  // keeps the platform up instead of answering maintenance 503s meanwhile.
  const backoffs = [350, 800, 1600, 2600, 4000, 6000, 8000];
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

// Drizzle wraps the real pg error as `cause`; its own message is only
// "Failed query: <sql> params: ...", which hid the actual reason (e.g.
// permission denied) behind the 2026-12-22 outage. Surface code + cause.
export function describePgError(err: unknown): string {
  let cur: unknown = err;
  let code = '';
  let message = '';
  for (let depth = 0; depth < 5 && cur && typeof cur === 'object'; depth++) {
    const e = cur as { code?: unknown; message?: unknown; cause?: unknown };
    if (!code && e.code) code = String(e.code);
    const msg = typeof e.message === 'string' ? e.message.trim() : '';
    if (msg && !msg.startsWith('Failed query:')) message = msg;
    if (!e.cause || e.cause === cur) break;
    cur = e.cause;
  }
  if (!message) message = err instanceof Error ? err.message : String(err);
  const text = code ? `${code}: ${message}` : message;
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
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
  // Never cache "table does not exist yet": lazily created tables (home
  // services) must join sync once they appear, not stay invisible forever.
  if (cols.length > 0) sqliteColsCache.set(tableName, cols);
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
    if (deltaTrackedTables.has(entry.name)) continue;
    const cols = getSqliteColumns(sqliteDb, entry.name);
    if (cols.length === 0 || !cols.includes(entry.pkName)) continue;
    deltaTrackedTables.add(entry.name);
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

async function hydrateIdempotencyKeysFromPg(sqliteDb: Database.Database): Promise<void> {
  const cols = getSqliteColumns(sqliteDb, IDEMPOTENCY_TABLE_NAME);
  if (cols.length === 0) return;
  try {
    const nowIso = new Date().toISOString();
    const byComposite = new Map<string, Record<string, unknown>>();
    // Legacy PG table rows first (if that table exists at all), then the
    // meta row store overlays them; meta is the only write path now.
    try {
      const legacyRows = await withPgRetry('hydrateIdempotencyKeysLegacy', () =>
        pgDb
          .select()
          .from(schema.apiIdempotencyKeys)
          .where(gt(schema.apiIdempotencyKeys.expires_at, nowIso))
      );
      for (const r of legacyRows) {
        byComposite.set(`${r.idempotency_key}${IDEMPOTENCY_KEY_SEP}${r.scope}`, r as Record<string, unknown>);
      }
    } catch {
      // No legacy table (CREATE was refused): meta store alone is fine.
    }
    const metaRows = await withPgRetry('hydrateIdempotencyKeysMeta', async () =>
      pgDb
        .select({ key: schema.cloudSqlMeta.key, value: schema.cloudSqlMeta.value })
        .from(schema.cloudSqlMeta)
        .where(sql`starts_with(${schema.cloudSqlMeta.key}, ${metaRowKey(IDEMPOTENCY_TABLE_NAME, '')})`)
    );
    for (const row of metaRows) {
      const parsed: unknown = JSON.parse(row.value);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const r = parsed as Record<string, unknown>;
      if (String(r.expires_at ?? '') <= nowIso) continue;
      byComposite.set(`${r.idempotency_key}${IDEMPOTENCY_KEY_SEP}${r.scope}`, r);
    }
    const rows = [...byComposite.values()];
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

function captureSnapshotFromSqlite(sqliteDb: Database.Database): void {
  ensureDeltaSyncTracking(sqliteDb);
  clearDirtySyncLog(sqliteDb);
  lastSyncedTotalChanges = getSqliteTotalChanges(sqliteDb);
}

export const NEW_CLOUD_TABLE_NAMES: string[] = [
  'home_service_categories', 'home_services_catalog', 'home_services_settings',
  'service_providers', 'service_provider_services', 'home_service_requests',
  'home_service_messages', 'chat_moderation_warnings', 'banned_phones',
  'captain_wallet_transactions', 'captain_wallet_chat_messages',
  'daily_shift_operations', 'commission_settings', 'customer_carts',
  'abandoned_cart_settings', 'radar_challenges', 'radar_settings',
  'scratch_coupon_cards', 'scratch_coupon_settings', 'cargo_move_requests',
  'cargo_move_media', 'admin_tasks', 'admin_task_events', 'admin_alerts',
  'admin_alert_settings', 'order_dispatch_attempts', 'order_offer_migrations',
  'admin_auto_chat_config',
];
const NEW_TABLE_NAME_SET = new Set(NEW_CLOUD_TABLE_NAMES);

// Core tables whose SQLite schema grew columns the PG table does not have
// (added by local ALTER TABLE migrations; the runtime user cannot ALTER
// the PG table either). Those columns were silently dropped on sync and
// wiped on hydration. The full row also rides the meta row store as a
// sidecar: existence and core columns stay authoritative in the PG table,
// the sidecar only restores the extra columns. Verified 2026-12-22 by
// comparing every synced table's SQLite columns against the PG schema.
export const META_SIDECAR_TABLE_NAMES: string[] = [
  'coupons', // customer_id, expires_at, is_shareable
  'product_matching_requests', // addons_json, addons_text
  'orders', // preparing_at, captain_assigned_at, delivered_at, captain_offer_*
  'order_chat_messages', // chat_channel
  'ride_vehicle_types', // allowed_services_json
  'deliveries', // delivered_at
];
const META_SIDECAR_TABLE_NAME_SET = new Set(META_SIDECAR_TABLE_NAMES);

// Row store inside the pre-existing cloud_sql_meta table: one meta row per
// synced row, key `synced_row_v1:<table>:<pk>`, value the JSON row. This
// needs only the DML rights the runtime user already holds, so no CREATE
// TABLE is ever attempted for the new tables. Writes ride the same PG
// transaction and data_version bump as every core table; a failure throws
// and fails safe (503 / sync rollback) instead of running local-only.
const META_ROW_PREFIX = 'synced_row_v1:';

export function metaRowKey(tableName: string, pk: string): string {
  return `${META_ROW_PREFIX}${tableName}:${pk}`;
}

// api_idempotency_keys has no PG table the runtime user can create (same
// 42501 wall), and writing it inside the sync transaction would abort
// every mutation that records a key. It rides the meta row store too.
export function idempotencyMetaKey(idempotencyKey: string, scope: string): string {
  return metaRowKey(IDEMPOTENCY_TABLE_NAME, `${idempotencyKey}${IDEMPOTENCY_KEY_SEP}${scope}`);
}

export function parseMetaSyncedRows(
  metaRows: Array<{ key: string; value: string }>
): Map<string, Array<Record<string, unknown>>> {
  const result = new Map<string, Array<Record<string, unknown>>>(
    [...NEW_CLOUD_TABLE_NAMES, ...META_SIDECAR_TABLE_NAMES].map((name) => [name, []])
  );
  for (const row of metaRows) {
    if (!row.key.startsWith(META_ROW_PREFIX)) continue;
    const rest = row.key.slice(META_ROW_PREFIX.length);
    const sep = rest.indexOf(':');
    if (sep < 0) continue;
    const tableName = rest.slice(0, sep);
    const bucket = result.get(tableName);
    if (!bucket) continue; // unknown/future table: leave its rows untouched
    const parsed: unknown = JSON.parse(row.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Corrupt synced row in cloud_sql_meta for ${tableName}`);
    }
    bucket.push(parsed as Record<string, unknown>);
  }
  return result;
}

// Overlay only the extra (non-PG) columns from sidecar rows onto core PG
// rows. Core existence wins: a sidecar row with no core row is an orphan
// (e.g. seeded locally, deleted in cloud) and never resurrects the row.
export function mergeSidecarRows(
  coreRows: Array<Record<string, unknown>>,
  sidecarRows: Array<Record<string, unknown>>,
  pkName: string,
  pgColumnNames: Set<string>
): Array<Record<string, unknown>> {
  if (sidecarRows.length === 0) return coreRows;
  const sidecarByPk = new Map(sidecarRows.map((r) => [String(r[pkName]), r]));
  return coreRows.map((row) => {
    const sidecar = sidecarByPk.get(String(row[pkName]));
    if (!sidecar) return row;
    const merged = { ...row };
    for (const [key, value] of Object.entries(sidecar)) {
      if (!pgColumnNames.has(key)) merged[key] = value;
    }
    return merged;
  });
}

async function fetchMetaSyncedTables(): Promise<Map<string, Array<Record<string, unknown>>>> {
  const rows = await withPgRetry('fetchMetaSyncedTables', async () =>
    pgDb
      .select({ key: schema.cloudSqlMeta.key, value: schema.cloudSqlMeta.value })
      .from(schema.cloudSqlMeta)
      .where(sql`starts_with(${schema.cloudSqlMeta.key}, ${META_ROW_PREFIX})`)
  );
  return parseMetaSyncedRows(rows);
}

async function upsertMetaRows(
  executor: typeof pgDb,
  entry: TableRegistryEntry,
  normalizedRows: Array<Record<string, unknown>>
): Promise<void> {
  const chunkSize = getUpsertChunkSize(entry.name);
  for (let i = 0; i < normalizedRows.length; i += chunkSize) {
    const chunk = normalizedRows.slice(i, i + chunkSize);
    await executor
      .insert(schema.cloudSqlMeta)
      .values(
        chunk.map((row) => ({
          key: metaRowKey(entry.name, String(row[entry.pkName])),
          value: JSON.stringify(row),
          updated_at: new Date(),
        }))
      )
      .onConflictDoUpdate({
        target: schema.cloudSqlMeta.key,
        set: {
          value: sql.raw('excluded."value"'),
          updated_at: sql.raw('excluded."updated_at"'),
        },
      });
  }
}

async function deleteMetaRows(
  executor: typeof pgDb,
  entry: TableRegistryEntry,
  pks: string[]
): Promise<void> {
  for (let i = 0; i < pks.length; i += DELETE_CHUNK_SIZE) {
    const chunk = pks.slice(i, i + DELETE_CHUNK_SIZE);
    await executor
      .delete(schema.cloudSqlMeta)
      .where(inArray(schema.cloudSqlMeta.key, chunk.map((pk) => metaRowKey(entry.name, pk))));
  }
}

/**
 * Fetch every synced table, strictly. Core tables read their own PG table;
 * the 27 new tables read the cloud_sql_meta row store. Any failure throws
 * and hydration fails safe with 503 rather than serving local-only data.
 */
async function fetchAllPgTables(): Promise<Map<string, Array<Record<string, unknown>>>> {
  const result = new Map<string, Array<Record<string, unknown>>>();
  const BATCH_CONCURRENCY = 6;
  const coreEntries = SYNCED_TABLES.filter((e) => !NEW_TABLE_NAME_SET.has(e.name));

  await withPgRetry('fetchCorePgTables', async () => {
    result.clear();
    for (let i = 0; i < coreEntries.length; i += BATCH_CONCURRENCY) {
      const slice = coreEntries.slice(i, i + BATCH_CONCURRENCY);
      const fetched = await Promise.all(
        slice.map(async (entry) => {
          const rows = (await pgDb.select().from(entry.table)) as Array<Record<string, unknown>>;
          return { name: entry.name, rows };
        })
      );
      for (const item of fetched) result.set(item.name, item.rows);
    }
  });

  // New tables come from the cloud_sql_meta row store, strictly: a read or
  // parse failure throws and hydration fails safe with 503, exactly like a
  // core table. They are never served from local rows alone.
  const metaTables = await fetchMetaSyncedTables();
  for (const [name, rows] of metaTables) {
    if (META_SIDECAR_TABLE_NAME_SET.has(name)) {
      const entry = TABLE_REGISTRY_BY_NAME.get(name)!;
      const pgCols = new Set(Object.keys(getTableColumns(entry.table)));
      result.set(name, mergeSidecarRows(result.get(name) || [], rows, entry.pkName, pgCols));
    } else {
      result.set(name, rows);
    }
  }
  return result;
}

export function hydrateSqliteFromPgData(
  sqliteDb: Database.Database,
  pgData: Map<string, Array<Record<string, unknown>>>,
  rebuildFtsFn?: () => void
): void {
  setDeltaSyncPaused(sqliteDb, true);
  sqliteDb.pragma('foreign_keys = OFF');
  try {
    const tx = sqliteDb.transaction(() => {
      for (const entry of SYNCED_TABLES) {
        // Absent from the map = not loaded from Cloud SQL. Never delete
        // local rows we could not load first.
        if (!pgData.has(entry.name)) continue;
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

async function upsertRowsToPg(
  executor: typeof pgDb,
  entry: TableRegistryEntry,
  normalizedRows: Array<Record<string, unknown>>
): Promise<void> {
  const conflictSet = buildConflictUpdateSet(entry);
  const chunkSize = getUpsertChunkSize(entry.name);
  for (let i = 0; i < normalizedRows.length; i += chunkSize) {
    const chunk = normalizedRows.slice(i, i + chunkSize);
    await executor
      .insert(entry.table)
      .values(chunk as never)
      .onConflictDoUpdate({
        target: entry.pkColumn,
        set: conflictSet as never,
      });
  }
}

// Single write path for a table's rows: core tables upsert their own PG
// table, new tables upsert cloud_sql_meta row-store entries.
async function writeEntryRows(
  executor: typeof pgDb,
  entry: TableRegistryEntry,
  normalizedRows: Array<Record<string, unknown>>
): Promise<void> {
  if (NEW_TABLE_NAME_SET.has(entry.name)) {
    await upsertMetaRows(executor, entry, normalizedRows);
  } else {
    await upsertRowsToPg(executor, entry, normalizedRows);
  }
}

function localRowsForPg(
  sqliteDb: Database.Database,
  entry: TableRegistryEntry
): Array<Record<string, unknown>> {
  if (getSqliteColumns(sqliteDb, entry.name).length === 0) return [];
  const rows = sqliteDb.prepare(`SELECT * FROM "${entry.name}"`).all() as Array<Record<string, unknown>>;
  return rows
    .filter((r) => r[entry.pkName] !== null && r[entry.pkName] !== undefined)
    .map((r) => normalizeRowForPg(entry, r));
}

function localRawRows(
  sqliteDb: Database.Database,
  entry: TableRegistryEntry
): Array<Record<string, unknown>> {
  if (getSqliteColumns(sqliteDb, entry.name).length === 0) return [];
  const rows = sqliteDb.prepare(`SELECT * FROM "${entry.name}"`).all() as Array<Record<string, unknown>>;
  return rows.filter((r) => r[entry.pkName] !== null && r[entry.pkName] !== undefined);
}

async function seedCloudSqlFromSqlite(sqliteDb: Database.Database): Promise<string> {
  const initialVersion = makeNextDataVersion();
  const coreEntries = SYNCED_TABLES.filter((e) => !NEW_TABLE_NAME_SET.has(e.name));
  const newEntries = SYNCED_TABLES.filter((e) => NEW_TABLE_NAME_SET.has(e.name));
  const backfilledNames = new Set<string>(coreEntries.map((e) => e.name));

  // Core seed stays one strict transaction with the initialized marker.
  await withPgRetry('seedCloudSqlFromSqlite', async () => {
    await pgDb.transaction(async (tx) => {
      for (const entry of coreEntries) {
        const rows = localRowsForPg(sqliteDb, entry);
        if (rows.length > 0) await upsertRowsToPg(tx as unknown as typeof pgDb, entry, rows);
      }
      const nowIso = new Date().toISOString();
      await tx
        .insert(schema.cloudSqlMeta)
        .values([
          { key: INITIALIZED_META_KEY, value: nowIso, updated_at: new Date() },
          { key: DATA_VERSION_META_KEY, value: initialVersion, updated_at: new Date() },
          {
            key: BACKFILLED_TABLES_META_KEY,
            value: JSON.stringify([...backfilledNames]),
            updated_at: new Date(),
          },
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

  // New tables seed into the cloud_sql_meta row store, strictly: a failure
  // throws and hydration fails safe; the next attempt backfills them via
  // the unbackfilled path instead of serving them local-only.
  for (const entry of newEntries) {
    const rows = localRowsForPg(sqliteDb, entry);
    if (rows.length > 0) {
      await withPgRetry(`seedNewTable:${entry.name}`, () =>
        pgDb.transaction(async (tx) => {
          await writeEntryRows(tx as unknown as typeof pgDb, entry, rows);
        })
      );
    }
    backfilledNames.add(entry.name);
  }
  // Sidecar extra columns seed with the core rows they belong to.
  for (const entry of SYNCED_TABLES.filter((e) => META_SIDECAR_TABLE_NAME_SET.has(e.name))) {
    const rows = localRawRows(sqliteDb, entry);
    if (rows.length > 0) {
      await withPgRetry(`seedSidecar:${entry.name}`, () =>
        pgDb.transaction(async (tx) => {
          await upsertMetaRows(tx as unknown as typeof pgDb, entry, rows);
        })
      );
    }
  }
  await withPgRetry('seedBackfilledMeta', async () => {
    await pgDb
      .insert(schema.cloudSqlMeta)
      .values([
        {
          key: BACKFILLED_TABLES_META_KEY,
          value: JSON.stringify([...backfilledNames]),
          updated_at: new Date(),
        },
        {
          key: META_STORE_INITIALIZED_META_KEY,
          value: new Date().toISOString(),
          updated_at: new Date(),
        },
      ])
      .onConflictDoUpdate({
        target: schema.cloudSqlMeta.key,
        set: { value: sql.raw('excluded."value"'), updated_at: sql.raw('excluded."updated_at"') },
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
                META_STORE_INITIALIZED_META_KEY,
              ])
            )
        );

        const initMeta = metaRows.find((r) => r.key === INITIALIZED_META_KEY);
        const verMeta = metaRows.find((r) => r.key === DATA_VERSION_META_KEY);
        const backfilledMeta = metaRows.find((r) => r.key === BACKFILLED_TABLES_META_KEY);
        const metaStoreInitialized = metaRows.some((r) => r.key === META_STORE_INITIALIZED_META_KEY);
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
          let resolvedVersion = verMeta?.value ?? null;
          {
            // Backfill newly synced tables up to Cloud SQL instead of wiping
            // their local rows. Meta-store tables seed up only until the
            // store is marked initialized: that one-time rescue lifts rows
            // written while an older build ran them local-only, and after
            // the marker the cloud store is authoritative even when empty,
            // so dashboard clears stay cleared and seeded defaults never
            // resurrect deleted rows. Any write failure throws: no table
            // is left silently local-only.
            const resolvedBackfilled = new Set(backfilledSet);
            const seededUp: Array<{ name: string; count: number }> = [];
            const entriesToConsider = SYNCED_TABLES.filter(
              (entry) =>
                !backfilledSet.has(entry.name) ||
                (NEW_TABLE_NAME_SET.has(entry.name) && !metaStoreInitialized)
            );
            for (const entry of entriesToConsider) {
              const pgRows = preloadedTables.get(entry.name) || [];
              const isNew = NEW_TABLE_NAME_SET.has(entry.name);
              if (pgRows.length > 0 && !isNew) {
                resolvedBackfilled.add(entry.name);
                continue;
              }
              const pgPks = new Set(pgRows.map((r) => String(r[entry.pkName])));
              const toSeed = localRowsForPg(sqliteDb, entry).filter(
                (r) => !pgPks.has(String(r[entry.pkName]))
              );
              if (toSeed.length === 0) {
                resolvedBackfilled.add(entry.name);
                continue;
              }
              await withPgRetry(`backfillTable:${entry.name}`, () =>
                pgDb.transaction(async (tx) => {
                  await writeEntryRows(tx as unknown as typeof pgDb, entry, toSeed);
                })
              );
              preloadedTables.set(entry.name, [...pgRows, ...toSeed]);
              resolvedBackfilled.add(entry.name);
              seededUp.push({ name: entry.name, count: toSeed.length });
            }

            // One-time sidecar seed: extra SQLite-only columns of core
            // tables (orders offer state, chat channel, ...) lift into the
            // meta store for rows that exist in the core PG table.
            if (!metaStoreInitialized) {
              const metaBuckets = await fetchMetaSyncedTables();
              for (const entry of SYNCED_TABLES.filter((e) => META_SIDECAR_TABLE_NAME_SET.has(e.name))) {
                const coreRows = preloadedTables.get(entry.name) || [];
                const corePks = new Set(coreRows.map((r) => String(r[entry.pkName])));
                const bucketPks = new Set((metaBuckets.get(entry.name) || []).map((r) => String(r[entry.pkName])));
                const toSeed = localRawRows(sqliteDb, entry).filter(
                  (r) => corePks.has(String(r[entry.pkName])) && !bucketPks.has(String(r[entry.pkName]))
                );
                if (toSeed.length === 0) continue;
                await withPgRetry(`backfillSidecar:${entry.name}`, () =>
                  pgDb.transaction(async (tx) => {
                    await upsertMetaRows(tx as unknown as typeof pgDb, entry, toSeed);
                  })
                );
                const pgCols = new Set(Object.keys(getTableColumns(entry.table)));
                preloadedTables.set(entry.name, mergeSidecarRows(coreRows, toSeed, entry.pkName, pgCols));
                seededUp.push({ name: `${entry.name}:sidecar`, count: toSeed.length });
              }
            }

            const nextBackfillVersion =
              seededUp.length > 0 ? makeNextDataVersion() : resolvedVersion || makeNextDataVersion();
            await withPgRetry('backfillMetaToCloudSql', async () => {
              await pgDb
                .insert(schema.cloudSqlMeta)
                .values([
                  {
                    key: BACKFILLED_TABLES_META_KEY,
                    value: JSON.stringify([...resolvedBackfilled]),
                    updated_at: new Date(),
                  },
                  {
                    key: META_STORE_INITIALIZED_META_KEY,
                    value: new Date().toISOString(),
                    updated_at: new Date(),
                  },
                  ...(seededUp.length > 0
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

            if (seededUp.length > 0) {
              resolvedVersion = nextBackfillVersion;
              console.log(
                `[CloudSQL] Backfilled ${seededUp.length} newly synced tables into PostgreSQL (${seededUp.map((t) => `${t.name}=${t.count}`).join(', ')})`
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

        await hydrateIdempotencyKeysFromPg(sqliteDb);
        captureSnapshotFromSqlite(sqliteDb);
        hydrated = true;
        lastSyncError = null;
      } catch (err) {
        hydrationPromise = null;
        lastSyncError = describePgError(err);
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
      lastSyncError = describePgError(err);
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
    ensureDeltaSyncTracking(sqliteDb);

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
      rawUpserts: Array<Record<string, unknown>>;
      deletes: string[];
    }> = [];

    const SQLITE_IN_CHUNK = 400;
    for (const entry of SYNCED_TABLES) {
      const pkSet = dirtyPksByTable.get(entry.name);
      if (!pkSet || pkSet.size === 0) continue;

      const pkList = Array.from(pkSet);
      const foundPks = new Set<string>();
      const upserts: Array<Record<string, unknown>> = [];
      const rawUpserts: Array<Record<string, unknown>> = [];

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
          if (META_SIDECAR_TABLE_NAME_SET.has(entry.name)) rawUpserts.push(row);
        }
      }

      const deletes: string[] = [];
      for (const pk of pkList) {
        if (!foundPks.has(pk)) {
          deletes.push(pk);
        }
      }

      if (upserts.length > 0 || deletes.length > 0) {
        tableDeltas.push({ entry, upserts, rawUpserts, deletes });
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

    if (dirtyIdemPks && dirtyIdemPks.size > 0) {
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

    if (tableDeltas.length === 0 && idemUpserts.length === 0 && idemDeletes.length === 0) {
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
              if (NEW_TABLE_NAME_SET.has(delta.entry.name)) {
                await deleteMetaRows(tx as unknown as typeof pgDb, delta.entry, delta.deletes);
              } else {
                if (META_SIDECAR_TABLE_NAME_SET.has(delta.entry.name)) {
                  await deleteMetaRows(tx as unknown as typeof pgDb, delta.entry, delta.deletes);
                }
                for (let i = 0; i < delta.deletes.length; i += DELETE_CHUNK_SIZE) {
                  const chunk = delta.deletes.slice(i, i + DELETE_CHUNK_SIZE);
                  await tx.delete(delta.entry.table).where(inArray(delta.entry.pkColumn, chunk));
                }
              }
              totalDeleted += delta.deletes.length;
            }
          }

          // 2. Apply all UPSERTs in FORWARD order (parent tables before child tables)
          for (const delta of tableDeltas) {
            if (delta.upserts.length > 0) {
              await writeEntryRows(tx as unknown as typeof pgDb, delta.entry, delta.upserts);
              if (delta.rawUpserts.length > 0) {
                await upsertMetaRows(tx as unknown as typeof pgDb, delta.entry, delta.rawUpserts);
              }
              totalUpserted += delta.upserts.length;
            }
          }

          // 2b. Sync api_idempotency_keys deltas through the meta row
          // store (no PG table exists for them; writing one would abort
          // the whole sync transaction and 503 the mutation).
          for (const del of idemDeletes) {
            await tx
              .delete(schema.cloudSqlMeta)
              .where(eq(schema.cloudSqlMeta.key, idempotencyMetaKey(del.idempotency_key, del.scope)));
            totalDeleted += 1;
          }
          if (idemUpserts.length > 0) {
            for (let i = 0; i < idemUpserts.length; i += UPSERT_CHUNK_SIZE) {
              const chunk = idemUpserts.slice(i, i + UPSERT_CHUNK_SIZE);
              await tx
                .insert(schema.cloudSqlMeta)
                .values(
                  chunk.map((row) => ({
                    key: idempotencyMetaKey(row.idempotency_key, row.scope),
                    value: JSON.stringify(row),
                    updated_at: new Date(),
                  }))
                )
                .onConflictDoUpdate({
                  target: schema.cloudSqlMeta.key,
                  set: {
                    value: sql.raw('excluded."value"'),
                    updated_at: sql.raw('excluded."updated_at"'),
                  },
                });
            }
            totalUpserted += idemUpserts.length;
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
      lastSyncError = describePgError(err);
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
  unavailable_tables: string[];
  meta_synced_tables: string[];
} {
  return {
    configured: isCloudSqlConfigured(),
    hydrated,
    data_version: localDataVersion,
    last_sync_at: lastSyncAt,
    last_sync_error: lastSyncError,
    // No table runs local-only anymore: the new tables sync through
    // cloud_sql_meta, and a failure there fails safe instead of degrading.
    unavailable_tables: [],
    meta_synced_tables: [...NEW_CLOUD_TABLE_NAMES, ...META_SIDECAR_TABLE_NAMES, IDEMPOTENCY_TABLE_NAME],
  };
}
