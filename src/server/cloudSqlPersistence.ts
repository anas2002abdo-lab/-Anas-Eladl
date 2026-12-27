import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { and, eq, getTableColumns, gt, inArray, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { isCloudSqlConfigured, pgDb } from '../db/index.ts';
import * as schema from '../db/schema.ts';
import { hydratePersistedAuthSecrets } from './auth.ts';
import {
  decryptVapidPrivateKey,
  encryptVapidPrivateKey,
  generateWebPushVapidKeys,
  hydrateWebPushVapidKeys,
} from './webPush.ts';

export class CloudSqlWarmingError extends Error {
  readonly statusCode = 503;
  readonly retryAfterSeconds = 5;
  constructor() {
    super('المنصة لسه بتقوم وبتحمّل البيانات، حاول تاني بعد ثواني.');
    this.name = 'CloudSqlWarmingError';
  }
}

/** Race a promise against a gate timeout without cancelling the work:
 * hydration keeps running in the background, the caller just stops
 * hanging on it and can answer 503 + Retry-After quickly. */
export async function awaitWithGateTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new CloudSqlWarmingError()), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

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
  // Optional tables (سوق اطلبها 2026-12-25): the Cloud SQL user has no
  // CREATE TABLE privilege (42501 took the platform down 2026-12-22), so a
  // newly added table may simply not exist in PostgreSQL. Optional tables
  // are skipped with a warning in DDL/hydration/backfill/delta-sync when
  // missing there — their rows live in local SQLite and their dirty-sync
  // entries are retained, so they sync up if the table later appears —
  // instead of failing every mutation or hydration with 503.
  optional?: boolean;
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
  // سوق اطلبها (2026-12-25): new tables only, all OPTIONAL (see
  // TableRegistryEntry.optional) — no new columns on market_listings.
  // Children sit right after the parent so reverse-order deletes clear
  // them before the listing itself.
  { name: 'market_listing_extras', table: schema.marketListingExtras, pkName: 'listing_id', pkColumn: schema.marketListingExtras.listing_id, optional: true },
  { name: 'market_settings', table: schema.marketSettings, pkName: 'id', pkColumn: schema.marketSettings.id, optional: true },
  { name: 'market_likes', table: schema.marketLikes, pkName: 'id', pkColumn: schema.marketLikes.id, optional: true },
  { name: 'market_reports', table: schema.marketReports, pkName: 'id', pkColumn: schema.marketReports.id, optional: true },
  { name: 'market_chats', table: schema.marketChats, pkName: 'id', pkColumn: schema.marketChats.id, optional: true },
  { name: 'market_chat_messages', table: schema.marketChatMessages, pkName: 'id', pkColumn: schema.marketChatMessages.id, optional: true },
  { name: 'market_support_messages', table: schema.marketSupportMessages, pkName: 'id', pkColumn: schema.marketSupportMessages.id, optional: true },
  // فقاعة تنزيل التطبيق (2026-12-27), same optional pattern as market.
  { name: 'download_bubble_settings', table: schema.downloadBubbleSettings, pkName: 'id', pkColumn: schema.downloadBubbleSettings.id, optional: true },
  { name: 'download_bubble_file', table: schema.downloadBubbleFile, pkName: 'id', pkColumn: schema.downloadBubbleFile.id, optional: true },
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
  { name: 'banned_phones', table: schema.bannedPhones, pkName: 'phone_normalized', pkColumn: schema.bannedPhones.phone_normalized },
  { name: 'provider_support_messages', table: schema.providerSupportMessages, pkName: 'id', pkColumn: schema.providerSupportMessages.id },  // Remaining 18 operational tables (2026-12-22): wallet/shift/commission,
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
];

// Exported for the persistence guard test: every operational SQLite table
// must be listed here or explicitly allowlisted there, never silently local.
export const SYNCED_TABLE_NAMES: string[] = SYNCED_TABLES.map((t) => t.name);

export const OPTIONAL_PG_TABLE_NAMES: string[] = SYNCED_TABLES.filter((t) => t.optional).map(
  (t) => t.name
);

export function isOptionalPgTable(tableName: string): boolean {
  return OPTIONAL_PG_TABLE_NAMES.includes(tableName);
}

// Optional tables confirmed missing in PostgreSQL (CREATE TABLE refused
// with 42501, or fetch hit 42P01). Populated by the DDL pass and by table
// fetches; refreshed by a pg_tables probe before any delta-sync that
// touches an optional table, so a table created externally later joins
// sync without a restart.
const missingOptionalPgTables = new Set<string>();

export function getMissingOptionalPgTables(): string[] {
  return Array.from(missingOptionalPgTables);
}

function isMissingOptional(entry: TableRegistryEntry): boolean {
  return Boolean(entry.optional) && missingOptionalPgTables.has(entry.name);
}

// Tables recorded as backfilled in cloud_sql_meta. Missing optional tables
// stay OUT of the list so a later hydration retries their backfill once
// the table exists in PostgreSQL, instead of marking them done forever.
function backfilledTableNamesJson(): string {
  return JSON.stringify(SYNCED_TABLES.filter((t) => !isMissingOptional(t)).map((t) => t.name));
}

const INITIALIZED_META_KEY = 'initialized_v1';
const DATA_VERSION_META_KEY = 'data_version';
const BACKFILLED_TABLES_META_KEY = 'backfilled_tables_v2';
const JWT_ACCESS_SECRET_META_KEY = 'jwt_access_secret_v1';
const JWT_REFRESH_SECRET_META_KEY = 'jwt_refresh_secret_v1';
const WEB_PUSH_VAPID_PUBLIC_META_KEY = 'web_push_vapid_public_v1';
const WEB_PUSH_VAPID_PRIVATE_META_KEY = 'web_push_vapid_private_v1';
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

/**
 * Clears dirty-sync entries up to maxSeq EXCEPT rows for tables in
 * keepTables (missing optional tables whose deltas were skipped): those
 * stay queued so they sync once the table exists in PostgreSQL. Kept rows
 * are pruned to the latest entry per (table, pk) so the log cannot grow
 * unboundedly while a table stays missing.
 */
function clearDirtySyncLogExcept(
  sqliteDb: Database.Database,
  maxSeq: number,
  keepTables: Set<string>
): void {
  if (!deltaTriggersReady) return;
  try {
    if (keepTables.size === 0) {
      clearDirtySyncLog(sqliteDb, maxSeq);
      return;
    }
    const keep = Array.from(keepTables);
    const placeholders = keep.map(() => '?').join(', ');
    sqliteDb
      .prepare(
        `DELETE FROM _otlobha_dirty_sync WHERE seq <= ? AND table_name NOT IN (${placeholders})`
      )
      .run(maxSeq, ...keep);
    sqliteDb
      .prepare(
        `DELETE FROM _otlobha_dirty_sync
         WHERE seq <= ? AND table_name IN (${placeholders})
           AND seq NOT IN (
             SELECT MAX(seq) FROM _otlobha_dirty_sync
             WHERE table_name IN (${placeholders})
             GROUP BY table_name, pk
           )`
      )
      .run(maxSeq, ...keep, ...keep);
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
    const rows = await withPgRetry('hydrateIdempotencyKeys', () =>
      pgDb
        .select()
        .from(schema.apiIdempotencyKeys)
        .where(gt(schema.apiIdempotencyKeys.expires_at, nowIso))
    );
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
  // Keep queued changes for missing optional tables: their local rows were
  // preserved through hydration and still owe PostgreSQL a sync.
  clearDirtySyncLogExcept(sqliteDb, Number.MAX_SAFE_INTEGER, missingOptionalPgTables);
  lastSyncedTotalChanges = getSqliteTotalChanges(sqliteDb);
}

// The home-services tables joined the sync registry on 2026-12-22, after the
// Cloud SQL database already existed. Create them from the server itself so
// publishing never depends on an external migration step; IF NOT EXISTS
// keeps this a no-op once they exist. Column shapes mirror schema.ts.
const HOME_SERVICES_PG_DDL = [
  `CREATE TABLE IF NOT EXISTS "home_service_categories" ("id" TEXT PRIMARY KEY, "slug" TEXT NOT NULL, "name_ar" TEXT NOT NULL, "name_en" TEXT NOT NULL DEFAULT '', "icon_key" TEXT NOT NULL DEFAULT 'handyman', "description_ar" TEXT NOT NULL DEFAULT '', "is_active" INTEGER NOT NULL DEFAULT 1, "sort_order" INTEGER NOT NULL DEFAULT 10, "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '', "catalog_kind" TEXT NOT NULL DEFAULT 'legacy')`,
  `CREATE TABLE IF NOT EXISTS "home_services_catalog" ("id" TEXT PRIMARY KEY, "section_id" TEXT NOT NULL, "name_ar" TEXT NOT NULL, "icon_key" TEXT NOT NULL DEFAULT 'handyman', "is_active" INTEGER NOT NULL DEFAULT 1, "warranty_allowed" INTEGER NOT NULL DEFAULT 1, "sort_order" INTEGER NOT NULL DEFAULT 10, "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "home_services_settings" ("key" TEXT PRIMARY KEY, "value" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "service_providers" ("id" TEXT PRIMARY KEY, "full_name" TEXT NOT NULL, "display_name_ar" TEXT NOT NULL, "phone" TEXT NOT NULL, "email" TEXT, "password_hash" TEXT NOT NULL, "category_id" TEXT NOT NULL, "specialties_json" TEXT NOT NULL DEFAULT '[]', "city" TEXT NOT NULL DEFAULT 'المنزلة', "zone_id" TEXT, "zone_name" TEXT NOT NULL DEFAULT 'وسط مدينة المنزلة', "address" TEXT NOT NULL DEFAULT '', "bio" TEXT NOT NULL DEFAULT '', "inspection_fee" DOUBLE PRECISION NOT NULL DEFAULT 50, "pricing_notes" TEXT NOT NULL DEFAULT '', "price_list_json" TEXT NOT NULL DEFAULT '[]', "working_hours" TEXT NOT NULL DEFAULT '9:00 ص - 9:00 م', "portfolio_photos_json" TEXT NOT NULL DEFAULT '[]', "avatar_url" TEXT NOT NULL DEFAULT '', "national_id" TEXT NOT NULL DEFAULT '', "national_id_photo_url" TEXT NOT NULL DEFAULT '', "approval_status" TEXT NOT NULL DEFAULT 'pending_review', "rejection_reason" TEXT, "admin_notes" TEXT, "is_available" INTEGER NOT NULL DEFAULT 1, "rating_avg" DOUBLE PRECISION NOT NULL DEFAULT 5, "rating_count" INTEGER NOT NULL DEFAULT 0, "completed_jobs_count" INTEGER NOT NULL DEFAULT 0, "token_version" INTEGER NOT NULL DEFAULT 0, "tracking_code" TEXT NOT NULL DEFAULT '', "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '', "provider_mode" TEXT NOT NULL DEFAULT 'mobile', "lat" DOUBLE PRECISION, "lng" DOUBLE PRECISION, "warranty_days" INTEGER NOT NULL DEFAULT 0, "contract_version" INTEGER NOT NULL DEFAULT 0, "contract_accepted_at" TEXT, "contract_snapshot" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "service_provider_services" ("id" TEXT PRIMARY KEY, "provider_id" TEXT NOT NULL, "service_id" TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS "home_service_requests" ("id" TEXT PRIMARY KEY, "request_number" TEXT NOT NULL, "customer_id" TEXT, "customer_name" TEXT NOT NULL, "customer_phone" TEXT NOT NULL, "category_id" TEXT NOT NULL, "category_name_ar" TEXT NOT NULL DEFAULT '', "provider_id" TEXT, "provider_name" TEXT, "provider_phone" TEXT, "title" TEXT NOT NULL DEFAULT '', "description" TEXT NOT NULL, "photos_json" TEXT NOT NULL DEFAULT '[]', "completion_photos_json" TEXT NOT NULL DEFAULT '[]', "price_status" TEXT NOT NULL DEFAULT '', "zone_id" TEXT, "address" TEXT NOT NULL, "lat" DOUBLE PRECISION, "lng" DOUBLE PRECISION, "preferred_time" TEXT NOT NULL DEFAULT 'في أقرب وقت', "inspection_fee" DOUBLE PRECISION NOT NULL DEFAULT 0, "quoted_price" DOUBLE PRECISION, "final_price" DOUBLE PRECISION, "status" TEXT NOT NULL DEFAULT 'pending', "completion_otp" TEXT NOT NULL, "customer_rating" INTEGER, "customer_review" TEXT, "admin_notes" TEXT, "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '', "completed_at" TEXT, "service_id" TEXT, "service_name_ar" TEXT NOT NULL DEFAULT '', "voice_url" TEXT NOT NULL DEFAULT '', "location_type" TEXT NOT NULL DEFAULT 'custom', "problem_address" TEXT NOT NULL DEFAULT '', "offered_at" TEXT, "offer_expires_at" TEXT, "rejected_provider_ids_json" TEXT NOT NULL DEFAULT '[]', "arrived_at" TEXT, "warranty_days" INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS "home_service_messages" ("id" TEXT PRIMARY KEY, "request_id" TEXT NOT NULL, "sender_role" TEXT NOT NULL, "sender_id" TEXT NOT NULL DEFAULT '', "sender_name" TEXT NOT NULL DEFAULT '', "type" TEXT NOT NULL DEFAULT 'text', "body" TEXT NOT NULL DEFAULT '', "media_url" TEXT NOT NULL DEFAULT '', "lat" DOUBLE PRECISION, "lng" DOUBLE PRECISION, "metadata_json" TEXT NOT NULL DEFAULT '{}', "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "chat_moderation_warnings" ("id" TEXT PRIMARY KEY, "offender_role" TEXT NOT NULL, "offender_id" TEXT NOT NULL, "phone_normalized" TEXT NOT NULL DEFAULT '', "request_id" TEXT NOT NULL, "message_id" TEXT NOT NULL, "category" TEXT NOT NULL, "evidence" TEXT NOT NULL DEFAULT '', "warning_number" INTEGER NOT NULL DEFAULT 1, "action" TEXT NOT NULL DEFAULT 'warning', "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "banned_phones" ("phone_normalized" TEXT PRIMARY KEY, "reason" TEXT NOT NULL DEFAULT '', "source_customer_id" TEXT NOT NULL DEFAULT '', "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "provider_support_messages" ("id" TEXT PRIMARY KEY, "provider_id" TEXT NOT NULL, "sender_role" TEXT NOT NULL, "sender_name" TEXT NOT NULL DEFAULT '', "body" TEXT NOT NULL DEFAULT '', "is_read_by_admin" INTEGER NOT NULL DEFAULT 0, "is_read_by_provider" INTEGER NOT NULL DEFAULT 0, "created_at" TEXT NOT NULL DEFAULT '')`,
];

// Same create-from-server pattern for the remaining 18 tables.
const REMAINING_TABLES_PG_DDL = [
  `CREATE TABLE IF NOT EXISTS "captain_wallet_transactions" ("id" TEXT PRIMARY KEY, "captain_id" TEXT NOT NULL, "wallet_id" TEXT NOT NULL, "tx_type" TEXT NOT NULL, "direction" TEXT NOT NULL, "amount" DOUBLE PRECISION NOT NULL, "requested_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "balance_before" DOUBLE PRECISION NOT NULL, "balance_after" DOUBLE PRECISION NOT NULL, "payment_method" TEXT NOT NULL DEFAULT '', "reference_type" TEXT NOT NULL DEFAULT '', "reference_id" TEXT NOT NULL DEFAULT '', "reference_number" TEXT NOT NULL DEFAULT '', "note_ar" TEXT NOT NULL DEFAULT '', "actor_id" TEXT NOT NULL DEFAULT '', "actor_name" TEXT NOT NULL DEFAULT '', "idempotency_key" TEXT NOT NULL, "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "captain_wallet_chat_messages" ("id" TEXT PRIMARY KEY, "captain_id" TEXT NOT NULL, "sender_role" TEXT NOT NULL, "sender_id" TEXT NOT NULL DEFAULT '', "sender_name" TEXT NOT NULL DEFAULT '', "message_text" TEXT NOT NULL DEFAULT '', "payment_method" TEXT NOT NULL DEFAULT '', "claimed_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "receipt_image_url" TEXT NOT NULL DEFAULT '', "topup_status" TEXT NOT NULL DEFAULT 'none', "credited_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "reviewed_by_id" TEXT, "reviewed_by_name" TEXT, "reviewed_at" TEXT, "is_read_by_admin" INTEGER NOT NULL DEFAULT 0, "is_read_by_captain" INTEGER NOT NULL DEFAULT 0, "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "daily_shift_operations" ("id" TEXT PRIMARY KEY, "party_type" TEXT NOT NULL, "party_id" TEXT NOT NULL, "party_name" TEXT NOT NULL DEFAULT '', "party_phone" TEXT NOT NULL DEFAULT '', "period_start" TEXT NOT NULL, "period_end" TEXT NOT NULL, "orders_count" INTEGER NOT NULL DEFAULT 0, "gross_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "commission_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "cash_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "network_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "order_ids_json" TEXT NOT NULL DEFAULT '[]', "settled_by" TEXT NOT NULL DEFAULT '', "settled_by_role" TEXT NOT NULL DEFAULT '', "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "commission_settings" ("id" TEXT PRIMARY KEY, "captain_delivery_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 15, "default_merchant_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 5, "parcels_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 20, "rides_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 12, "travel_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 10, "cargo_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 15, "home_services_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 10, "market_commission_pct" DOUBLE PRECISION NOT NULL DEFAULT 5, "updated_by" TEXT NOT NULL DEFAULT 'system', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "customer_carts" ("customer_id" TEXT PRIMARY KEY, "items_json" TEXT NOT NULL DEFAULT '[]', "fingerprint" TEXT NOT NULL DEFAULT '', "subtotal" DOUBLE PRECISION NOT NULL DEFAULT 0, "item_count" INTEGER NOT NULL DEFAULT 0, "stage" INTEGER NOT NULL DEFAULT 0, "discount_status" TEXT NOT NULL DEFAULT 'none', "discount_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "discount_offered_at" TEXT, "discount_redeemed_order_id" TEXT, "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "abandoned_cart_settings" ("id" TEXT PRIMARY KEY, "is_enabled" INTEGER NOT NULL DEFAULT 1, "reminder1_hours" DOUBLE PRECISION NOT NULL DEFAULT 2, "reminder2_hours" DOUBLE PRECISION NOT NULL DEFAULT 48, "discount_days" DOUBLE PRECISION NOT NULL DEFAULT 10, "discount_amount" DOUBLE PRECISION NOT NULL DEFAULT 10, "discount_min_subtotal" DOUBLE PRECISION NOT NULL DEFAULT 300, "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "radar_challenges" ("id" TEXT PRIMARY KEY, "customer_id" TEXT NOT NULL, "captain_id" TEXT NOT NULL, "captain_has_order" INTEGER NOT NULL, "is_key_eligible" INTEGER NOT NULL DEFAULT 0, "cycle_key" TEXT NOT NULL, "day_key" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending', "customer_answer" INTEGER, "is_correct" INTEGER, "key_granted" INTEGER NOT NULL DEFAULT 0, "created_at" TEXT NOT NULL DEFAULT '', "expires_at" TEXT NOT NULL, "answered_at" TEXT)`,
  `CREATE TABLE IF NOT EXISTS "radar_settings" ("id" TEXT PRIMARY KEY, "is_enabled" INTEGER NOT NULL DEFAULT 0, "monthly_limit" INTEGER NOT NULL DEFAULT 10, "eligible_limit" INTEGER NOT NULL DEFAULT 3, "daily_limit" INTEGER NOT NULL DEFAULT 1, "radius_meters" INTEGER NOT NULL DEFAULT 1500, "cycle_start_day" INTEGER NOT NULL DEFAULT 1, "challenge_ttl_hours" INTEGER NOT NULL DEFAULT 12, "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "scratch_coupon_cards" ("id" TEXT PRIMARY KEY, "customer_id" TEXT NOT NULL, "coupon_id" TEXT, "coupon_code" TEXT NOT NULL DEFAULT '', "status" TEXT NOT NULL DEFAULT 'issued', "keys_spent" INTEGER NOT NULL DEFAULT 0, "prize_name_ar" TEXT NOT NULL DEFAULT '', "discount_type" TEXT NOT NULL DEFAULT 'fixed', "discount_value" DOUBLE PRECISION NOT NULL DEFAULT 0, "max_discount" DOUBLE PRECISION NOT NULL DEFAULT 0, "min_order_amount" DOUBLE PRECISION NOT NULL DEFAULT 0, "estimated_cost" DOUBLE PRECISION NOT NULL DEFAULT 0, "issued_at" TEXT NOT NULL DEFAULT '', "scratched_at" TEXT, "expires_at" TEXT)`,
  `CREATE TABLE IF NOT EXISTS "scratch_coupon_settings" ("id" TEXT PRIMARY KEY, "is_enabled" INTEGER NOT NULL DEFAULT 1, "keys_per_card" INTEGER NOT NULL DEFAULT 1, "max_cards_per_customer_per_day" INTEGER NOT NULL DEFAULT 3, "budget_cap" DOUBLE PRECISION NOT NULL DEFAULT 25000, "spent_budget" DOUBLE PRECISION NOT NULL DEFAULT 0, "validity_days" INTEGER NOT NULL DEFAULT 14, "allow_sharing" INTEGER NOT NULL DEFAULT 1, "prizes_json" TEXT NOT NULL DEFAULT '[]', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "cargo_move_requests" ("id" TEXT PRIMARY KEY, "request_number" TEXT NOT NULL, "customer_id" TEXT, "customer_name" TEXT NOT NULL, "customer_phone" TEXT NOT NULL DEFAULT '', "zone_id" TEXT NOT NULL DEFAULT 'zn_city_center', "vehicle_choice" TEXT NOT NULL, "recommended_vehicle" TEXT, "final_vehicle" TEXT, "ai_recommendation_json" TEXT, "pickup_address" TEXT NOT NULL, "pickup_lat" DOUBLE PRECISION, "pickup_lng" DOUBLE PRECISION, "dropoff_address" TEXT NOT NULL, "dropoff_lat" DOUBLE PRECISION, "dropoff_lng" DOUBLE PRECISION, "distance_km" DOUBLE PRECISION NOT NULL DEFAULT 3.5, "items_description" TEXT NOT NULL DEFAULT '', "photos_json" TEXT NOT NULL DEFAULT '[]', "needs_workers" INTEGER NOT NULL DEFAULT 0, "workers_count" INTEGER NOT NULL DEFAULT 0, "floor_notes" TEXT NOT NULL DEFAULT '', "schedule_type" TEXT NOT NULL DEFAULT 'immediate', "scheduled_at" TEXT, "base_fare" DOUBLE PRECISION NOT NULL DEFAULT 0, "distance_fare" DOUBLE PRECISION NOT NULL DEFAULT 0, "workers_fare" DOUBLE PRECISION NOT NULL DEFAULT 0, "estimated_total" DOUBLE PRECISION NOT NULL DEFAULT 0, "estimated_min_total" DOUBLE PRECISION, "estimated_max_total" DOUBLE PRECISION, "final_total" DOUBLE PRECISION, "status" TEXT NOT NULL DEFAULT 'pending', "captain_id" TEXT, "captain_name" TEXT, "captain_phone" TEXT, "captain_vehicle_plate" TEXT, "captain_lat" DOUBLE PRECISION, "captain_lng" DOUBLE PRECISION, "delivery_otp" TEXT NOT NULL, "customer_confirmed_at" TEXT, "delivered_at" TEXT, "cancelled_at" TEXT, "cancellation_reason" TEXT, "admin_notes" TEXT NOT NULL DEFAULT '', "offered_captain_id" TEXT, "offered_captain_name" TEXT, "offer_expires_at" TEXT, "rejected_captain_ids_json" TEXT NOT NULL DEFAULT '[]', "captain_accepted_at" TEXT, "workers_json" TEXT NOT NULL DEFAULT '[]', "workers_service_id" TEXT, "workers_dispatch_at" TEXT, "workers_notified_at" TEXT, "items_json" TEXT NOT NULL DEFAULT '[]', "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "cargo_move_media" ("id" TEXT PRIMARY KEY, "mime_type" TEXT NOT NULL, "data_url" TEXT NOT NULL, "byte_size" INTEGER NOT NULL DEFAULT 0, "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "admin_tasks" ("id" TEXT PRIMARY KEY, "title_ar" TEXT NOT NULL, "description_ar" TEXT NOT NULL, "task_type" TEXT NOT NULL DEFAULT 'general', "priority" TEXT NOT NULL DEFAULT 'important', "status" TEXT NOT NULL DEFAULT 'new', "assigned_to_id" TEXT NOT NULL, "assigned_to_name" TEXT NOT NULL, "assigned_to_role" TEXT NOT NULL, "assigned_by_id" TEXT NOT NULL, "assigned_by_name" TEXT NOT NULL, "related_order_id" TEXT, "related_alert_id" TEXT, "due_at" TEXT, "accepted_at" TEXT, "completed_at" TEXT, "staff_notes" TEXT, "dedupe_key" TEXT, "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "admin_task_events" ("id" TEXT PRIMARY KEY, "task_id" TEXT NOT NULL, "event_type" TEXT NOT NULL, "actor_id" TEXT, "actor_name" TEXT NOT NULL, "actor_role" TEXT NOT NULL, "old_status" TEXT, "new_status" TEXT, "note" TEXT, "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "admin_alerts" ("id" TEXT PRIMARY KEY, "alert_type" TEXT NOT NULL, "severity" TEXT NOT NULL DEFAULT 'important', "target_role" TEXT NOT NULL DEFAULT 'operations_manager', "entity_type" TEXT NOT NULL, "entity_id" TEXT NOT NULL, "order_id" TEXT, "title_ar" TEXT NOT NULL, "body_ar" TEXT NOT NULL, "dedupe_key" TEXT NOT NULL, "occurred_at" TEXT NOT NULL, "first_notified_at" TEXT, "last_notified_at" TEXT, "escalation_level" INTEGER NOT NULL DEFAULT 0, "status" TEXT NOT NULL DEFAULT 'open', "assigned_admin_id" TEXT, "assigned_admin_name" TEXT, "action_taken" TEXT, "resolved_by_id" TEXT, "resolved_by_name" TEXT, "resolved_at" TEXT, "metadata_json" TEXT NOT NULL DEFAULT '{}', "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "admin_alert_settings" ("id" INTEGER PRIMARY KEY, "enabled" INTEGER NOT NULL DEFAULT 1, "unassigned_alert_min" INTEGER NOT NULL DEFAULT 5, "unassigned_urgent_min" INTEGER NOT NULL DEFAULT 10, "max_assign_attempts_urgent" INTEGER NOT NULL DEFAULT 3, "merchant_accept_delay_min" INTEGER NOT NULL DEFAULT 5, "merchant_prep_delay_min" INTEGER NOT NULL DEFAULT 15, "captain_stalled_min" INTEGER NOT NULL DEFAULT 7, "delivery_delay_min" INTEGER NOT NULL DEFAULT 35, "escalation_interval_min" INTEGER NOT NULL DEFAULT 5, "updated_by" TEXT, "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "order_dispatch_attempts" ("id" TEXT PRIMARY KEY, "order_id" TEXT NOT NULL, "captain_id" TEXT, "captain_name" TEXT, "attempt_number" INTEGER NOT NULL DEFAULT 1, "status" TEXT NOT NULL DEFAULT 'offered', "reason" TEXT, "triggered_by" TEXT NOT NULL DEFAULT 'system', "created_at" TEXT NOT NULL DEFAULT '', "responded_at" TEXT)`,
  `CREATE TABLE IF NOT EXISTS "order_offer_migrations" ("key" TEXT PRIMARY KEY, "applied_at" TEXT NOT NULL DEFAULT '')`,
];

// سوق اطلبها tables (2026-12-25), same create-from-server pattern but
// OPTIONAL: if CREATE TABLE is refused (42501), the table is recorded in
// missingOptionalPgTables and every sync path skips it with a warning.
const MARKET_PG_DDL = [
  `CREATE TABLE IF NOT EXISTS "market_listing_extras" ("listing_id" TEXT PRIMARY KEY, "images_json" TEXT NOT NULL DEFAULT '[]', "approved_at" TEXT, "expires_at" TEXT, "sold_at" TEXT, "rejection_reason" TEXT, "status_changed_at" TEXT, "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "market_settings" ("id" TEXT PRIMARY KEY, "display_days" INTEGER NOT NULL DEFAULT 14, "purge_after_days" INTEGER NOT NULL DEFAULT 7, "updated_by" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "market_likes" ("id" TEXT PRIMARY KEY, "listing_id" TEXT NOT NULL, "customer_id" TEXT NOT NULL, "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "market_reports" ("id" TEXT PRIMARY KEY, "listing_id" TEXT NOT NULL, "reporter_id" TEXT NOT NULL, "reporter_name" TEXT NOT NULL DEFAULT '', "reason" TEXT NOT NULL DEFAULT '', "status" TEXT NOT NULL DEFAULT 'open', "resolved_by" TEXT NOT NULL DEFAULT '', "resolved_at" TEXT, "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "market_chats" ("id" TEXT PRIMARY KEY, "listing_id" TEXT NOT NULL, "buyer_id" TEXT NOT NULL, "buyer_name" TEXT NOT NULL DEFAULT '', "seller_id" TEXT NOT NULL, "seller_name" TEXT NOT NULL DEFAULT '', "created_at" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "market_chat_messages" ("id" TEXT PRIMARY KEY, "chat_id" TEXT NOT NULL, "sender_id" TEXT NOT NULL, "sender_name" TEXT NOT NULL DEFAULT '', "sender_role" TEXT NOT NULL DEFAULT 'buyer', "body" TEXT NOT NULL DEFAULT '', "is_read" INTEGER NOT NULL DEFAULT 0, "created_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "market_support_messages" ("id" TEXT PRIMARY KEY, "customer_id" TEXT NOT NULL, "customer_name" TEXT NOT NULL DEFAULT '', "sender_role" TEXT NOT NULL DEFAULT 'customer', "sender_id" TEXT NOT NULL DEFAULT '', "sender_name" TEXT NOT NULL DEFAULT '', "body" TEXT NOT NULL DEFAULT '', "is_read_by_admin" INTEGER NOT NULL DEFAULT 0, "is_read_by_customer" INTEGER NOT NULL DEFAULT 0, "created_at" TEXT NOT NULL DEFAULT '')`,
  // فقاعة تنزيل التطبيق (2026-12-27), optional like the market tables.
  `CREATE TABLE IF NOT EXISTS "download_bubble_settings" ("id" TEXT PRIMARY KEY, "is_enabled" INTEGER NOT NULL DEFAULT 1, "message_ar" TEXT NOT NULL DEFAULT 'نزّل تطبيق اطلبها', "action_type" TEXT NOT NULL DEFAULT 'install', "action_url" TEXT NOT NULL DEFAULT '', "file_name" TEXT NOT NULL DEFAULT '', "show_delay_seconds" INTEGER NOT NULL DEFAULT 5, "message_seconds" INTEGER NOT NULL DEFAULT 6, "reshow_after_days" INTEGER NOT NULL DEFAULT 7, "side" TEXT NOT NULL DEFAULT 'left', "updated_by" TEXT NOT NULL DEFAULT '', "updated_at" TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS "download_bubble_file" ("id" TEXT PRIMARY KEY, "file_name" TEXT NOT NULL DEFAULT '', "mime_type" TEXT NOT NULL DEFAULT 'application/octet-stream', "data_base64" TEXT NOT NULL DEFAULT '', "byte_size" INTEGER NOT NULL DEFAULT 0, "updated_at" TEXT NOT NULL DEFAULT '')`,
];

function extractPgErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const e = err as { code?: unknown; cause?: unknown };
  if (e.code) return String(e.code);
  if (e.cause && e.cause !== err) return extractPgErrorCode(e.cause);
  return '';
}

function isPgDdlOrMissingTableError(err: unknown): boolean {
  const code = extractPgErrorCode(err);
  if (code === '42501' || code === '42P01') return true;
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('permission denied') ||
    msg.includes('must be owner') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

function extractCreateTableName(ddl: string): string | null {
  const match = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+"([^"]+)"/i.exec(ddl);
  return match ? match[1] : null;
}

async function ensureHomeServicesPgTables(): Promise<void> {
  const allDdl = [...HOME_SERVICES_PG_DDL, ...REMAINING_TABLES_PG_DDL, ...MARKET_PG_DDL];
  let existingTables: Set<string> | null = null;
  try {
    existingTables = await withPgRetry('listExistingPgTables', async () => {
      const res = await pgDb.execute(
        sql.raw(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)
      );
      const rows = (res as { rows?: Array<{ tablename?: string }> }).rows ?? [];
      return new Set(rows.map((r) => String(r.tablename || '')).filter(Boolean));
    });
  } catch (err) {
    if (isTransientPgError(err)) throw err;
  }

  if (existingTables) {
    for (const name of OPTIONAL_PG_TABLE_NAMES) {
      if (existingTables.has(name)) missingOptionalPgTables.delete(name);
    }
  }

  const pendingDdl = existingTables
    ? allDdl.filter((ddl) => {
        const name = extractCreateTableName(ddl);
        if (!name || existingTables!.has(name)) return false;
        // Optional table confirmed missing by the probe: CREATE TABLE is
        // refused for this user (42501), so retrying it sequentially on
        // every cold start only delays hydration. Record and skip; the
        // probe runs again next boot, so a table created externally
        // later still joins sync.
        if (isOptionalPgTable(name)) {
          missingOptionalPgTables.add(name);
          return false;
        }
        return true;
      })
    : allDdl;

  if (pendingDdl.length === 0) return;

  for (const ddl of pendingDdl) {
    const tbl = extractCreateTableName(ddl) || 'unknown';
    try {
      await withPgRetry('ensureHomeServicesPgTables', () => pgDb.execute(sql.raw(ddl)));
      missingOptionalPgTables.delete(tbl);
    } catch (err) {
      if (isPgDdlOrMissingTableError(err)) {
        if (isOptionalPgTable(tbl)) {
          // Optional table cannot be created: record it so hydration,
          // backfill and delta-sync skip it instead of failing.
          missingOptionalPgTables.add(tbl);
          console.warn(
            `[PostgreSQL] Optional table "${tbl}" does not exist and CREATE TABLE was refused; ` +
              'it will live in local SQLite and sync will skip it until the table is created in PostgreSQL'
          );
        } else {
          console.warn(`[PostgreSQL] DDL skipped for "${tbl}" (tables managed externally or user lacks DDL privilege)`);
        }
        continue;
      }
      throw err;
    }
  }
}

/**
 * Re-probes pg_tables for optional tables before a delta-sync that touches
 * them, so a table created externally after boot joins sync (and a dropped
 * one leaves it) without a restart. Probe failure keeps the known state.
 */
async function refreshMissingOptionalPgTables(): Promise<void> {
  try {
    const res = await pgDb.execute(
      sql.raw(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)
    );
    const rows = (res as { rows?: Array<{ tablename?: string }> }).rows ?? [];
    const existing = new Set(rows.map((r) => String(r.tablename || '')).filter(Boolean));
    for (const name of OPTIONAL_PG_TABLE_NAMES) {
      if (existing.has(name)) {
        if (missingOptionalPgTables.delete(name)) {
          console.log(`[PostgreSQL] Optional table "${name}" now exists; it joins Cloud SQL sync`);
        }
      } else if (!missingOptionalPgTables.has(name)) {
        missingOptionalPgTables.add(name);
        console.warn(
          `[PostgreSQL] Optional table "${name}" is missing in PostgreSQL; sync will skip it until it is created`
        );
      }
    }
  } catch (err) {
    console.warn(
      '[PostgreSQL] Optional-table probe failed; keeping known state:',
      err instanceof Error ? err.message : err
    );
  }
}

async function fetchAllPgTables(): Promise<Map<string, Array<Record<string, unknown>>>> {
  return withPgRetry('fetchAllPgTables', async () => {
    const result = new Map<string, Array<Record<string, unknown>>>();
    const BATCH_CONCURRENCY = 12; // pool max is 20; halves cold-start table fetch rounds
    for (let i = 0; i < SYNCED_TABLES.length; i += BATCH_CONCURRENCY) {
      const slice = SYNCED_TABLES.slice(i, i + BATCH_CONCURRENCY);
      const fetched = await Promise.all(
        slice.map(async (entry) => {
          try {
            const rows = (await pgDb.select().from(entry.table)) as Array<Record<string, unknown>>;
            if (entry.optional) missingOptionalPgTables.delete(entry.name);
            return { name: entry.name, rows };
          } catch (err) {
            if (isPgDdlOrMissingTableError(err)) {
              if (entry.optional) missingOptionalPgTables.add(entry.name);
              console.warn(`[PostgreSQL] Table fetch skipped for "${entry.name}":`, err instanceof Error ? err.message : err);
              return { name: entry.name, rows: [] as Array<Record<string, unknown>> };
            }
            throw err;
          }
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
        if (isMissingOptional(entry)) {
          // Table does not exist in PostgreSQL: keep the local rows
          // instead of wiping them with the empty fetch result.
          console.warn(
            `[PostgreSQL] Hydration skipped for optional table "${entry.name}" (missing in PostgreSQL); local rows preserved`
          );
          continue;
        }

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
    clearDirtySyncLogExcept(sqliteDb, Number.MAX_SAFE_INTEGER, missingOptionalPgTables);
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
        if (isMissingOptional(entry)) {
          console.warn(
            `[PostgreSQL] Seed skipped for optional table "${entry.name}" (missing in PostgreSQL)`
          );
          continue;
        }
        const rows = sqliteDb.prepare(`SELECT * FROM "${entry.name}"`).all() as Array<Record<string, unknown>>;
        if (rows.length === 0) continue;

        const normalizedRows = rows
          .filter((r) => r[entry.pkName] !== null && r[entry.pkName] !== undefined)
          .map((r) => normalizeRowForPg(entry, r));

        const conflictSet = buildConflictUpdateSet(entry);
        const chunkSize = getUpsertChunkSize(entry.name);
        for (let i = 0; i < normalizedRows.length; i += chunkSize) {
          const chunk = normalizedRows.slice(i, i + chunkSize);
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
      const allTableNamesJson = backfilledTableNamesJson();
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
        await ensureHomeServicesPgTables();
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
          // Missing optional tables never enter backfill: inserting local
          // rows into a PostgreSQL table that does not exist would fail
          // the whole hydration transaction (503). They stay unbackfilled
          // and retry on a later hydration once the table exists.
          const unbackfilledEntries = SYNCED_TABLES.filter((entry) => {
            if (backfilledSet.has(entry.name)) return false;
            if (isMissingOptional(entry)) {
              console.warn(
                `[PostgreSQL] Backfill skipped for optional table "${entry.name}" (missing in PostgreSQL); local rows stay local`
              );
              return false;
            }
            return true;
          });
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

            const allTableNamesJson = backfilledTableNamesJson();
            const nextBackfillVersion = tablesToSeedUp.length > 0 ? makeNextDataVersion() : resolvedVersion || makeNextDataVersion();
            await withPgRetry('backfillNewTablesToCloudSql', async () => {
              await pgDb.transaction(async (tx) => {
                for (const item of tablesToSeedUp) {
                  const conflictSet = buildConflictUpdateSet(item.entry);
                  const chunkSize = getUpsertChunkSize(item.entry.name);
                  for (let i = 0; i < item.rows.length; i += chunkSize) {
                    const chunk = item.rows.slice(i, i + chunkSize);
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

          // Web Push VAPID keys (أنس 2026-12-24): generated once, kept in
          // the existing cloud_sql_meta table (private key AES-GCM
          // encrypted with a key derived from the JWT access secret), so
          // browser subscriptions survive restarts with no secret step
          // for أنس and no new Cloud SQL table / CREATE TABLE.
          try {
            const vapidRows = await withPgRetry('loadWebPushVapidKeys', () =>
              pgDb
                .select()
                .from(schema.cloudSqlMeta)
                .where(
                  inArray(schema.cloudSqlMeta.key, [
                    WEB_PUSH_VAPID_PUBLIC_META_KEY,
                    WEB_PUSH_VAPID_PRIVATE_META_KEY,
                  ])
                )
            );
            let vapidPublic =
              vapidRows.find((r) => r.key === WEB_PUSH_VAPID_PUBLIC_META_KEY)?.value?.trim() || '';
            let vapidPrivateStored =
              vapidRows.find((r) => r.key === WEB_PUSH_VAPID_PRIVATE_META_KEY)?.value?.trim() || '';
            if (!vapidPublic || !vapidPrivateStored) {
              const generated = generateWebPushVapidKeys();
              await withPgRetry('seedWebPushVapidKeys', async () => {
                await pgDb
                  .insert(schema.cloudSqlMeta)
                  .values([
                    { key: WEB_PUSH_VAPID_PUBLIC_META_KEY, value: generated.publicKey, updated_at: new Date() },
                    {
                      key: WEB_PUSH_VAPID_PRIVATE_META_KEY,
                      value: encryptVapidPrivateKey(generated.privateKey, persistedAccess),
                      updated_at: new Date(),
                    },
                  ])
                  .onConflictDoNothing();
              });
              const verified = await withPgRetry('verifyWebPushVapidKeys', () =>
                pgDb
                  .select()
                  .from(schema.cloudSqlMeta)
                  .where(
                    inArray(schema.cloudSqlMeta.key, [
                      WEB_PUSH_VAPID_PUBLIC_META_KEY,
                      WEB_PUSH_VAPID_PRIVATE_META_KEY,
                    ])
                  )
              );
              vapidPublic =
                verified.find((r) => r.key === WEB_PUSH_VAPID_PUBLIC_META_KEY)?.value?.trim() ||
                generated.publicKey;
              vapidPrivateStored =
                verified.find((r) => r.key === WEB_PUSH_VAPID_PRIVATE_META_KEY)?.value?.trim() ||
                encryptVapidPrivateKey(generated.privateKey, persistedAccess);
            }
            const vapidPrivate = decryptVapidPrivateKey(vapidPrivateStored, persistedAccess);
            if (vapidPublic && vapidPrivate) {
              hydrateWebPushVapidKeys({ publicKey: vapidPublic, privateKey: vapidPrivate });
            } else {
              console.warn('[CloudSQL] Web Push VAPID keys present but could not be decrypted; web push stays unconfigured');
            }
          } catch (vapidErr) {
            console.warn(
              '[CloudSQL] Web Push VAPID hydration skipped:',
              vapidErr instanceof Error ? vapidErr.message : vapidErr
            );
          }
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
  if (!forceCheck) {
    // Read path: never block a read on the freshness probe / full
    // re-hydration. A slow or waking PostgreSQL used to queue every
    // read (storefront, executor polls) behind it until client
    // timeouts. Serve the hydrated local copy now; the check runs in
    // the background and the next read sees any reload. Mutations
    // still await forceCheck above for write safety.
    void task.catch(() => {});
    return;
  }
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

    // Optional tables (سوق اطلبها): refresh which of them actually exist
    // in PostgreSQL before building deltas, then skip the missing ones —
    // their dirty entries stay queued (see clearDirtySyncLogExcept) and
    // every other table in this mutation still syncs, so a market write
    // can never 503 just because CREATE TABLE was refused.
    const skippedOptionalTables = new Set<string>();
    if (OPTIONAL_PG_TABLE_NAMES.some((name) => dirtyPksByTable.has(name))) {
      await refreshMissingOptionalPgTables();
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
      if (isMissingOptional(entry)) {
        skippedOptionalTables.add(entry.name);
        console.warn(
          `[PostgreSQL] Delta-sync skipped for optional table "${entry.name}" (missing in PostgreSQL); ` +
            `${pkSet.size} local change(s) stay queued`
        );
        continue;
      }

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
      // Only skipped optional-table changes: nothing to send to
      // PostgreSQL, and their dirty entries stay queued for later.
      clearDirtySyncLogExcept(sqliteDb, maxSeq, skippedOptionalTables);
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
              const chunkSize = getUpsertChunkSize(delta.entry.name);
              for (let i = 0; i < delta.upserts.length; i += chunkSize) {
                const chunk = delta.upserts.slice(i, i + chunkSize);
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
          for (const del of idemDeletes) {
            await tx
              .delete(schema.apiIdempotencyKeys)
              .where(
                and(
                  eq(schema.apiIdempotencyKeys.idempotency_key, del.idempotency_key),
                  eq(schema.apiIdempotencyKeys.scope, del.scope)
                )
              );
            totalDeleted += 1;
          }
          if (idemUpserts.length > 0) {
            for (let i = 0; i < idemUpserts.length; i += UPSERT_CHUNK_SIZE) {
              const chunk = idemUpserts.slice(i, i + UPSERT_CHUNK_SIZE);
              await tx
                .insert(schema.apiIdempotencyKeys)
                .values(chunk)
                .onConflictDoUpdate({
                  target: [schema.apiIdempotencyKeys.idempotency_key, schema.apiIdempotencyKeys.scope],
                  set: {
                    actor_id: sql.raw('excluded."actor_id"'),
                    status_code: sql.raw('excluded."status_code"'),
                    response_json: sql.raw('excluded."response_json"'),
                    expires_at: sql.raw('excluded."expires_at"'),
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

      // Clear only the dirty log entries up to maxSeq so concurrent writes during PG commit are never lost;
      // skipped optional-table entries stay queued until their table exists.
      clearDirtySyncLogExcept(sqliteDb, maxSeq, skippedOptionalTables);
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
