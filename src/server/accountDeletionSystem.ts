import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import { db, recordAuditLog, uid, verifyPassword } from './db.ts';
import {
  clearAuthCookies,
  closeSocketsForSession,
  isAdminAuth,
  requireAuth,
} from './auth.ts';
import { deleteFirebaseAuthUserBestEffort } from './pushService.ts';

export type DeletableAccountType = 'customer' | 'merchant' | 'captain';

export interface AccountDeletionEmailSender {
  (
    email: string,
    code: string,
    options?: { subject?: string; intro?: string; plainText?: string }
  ): Promise<{ ok: true; delivery_channel: 'smtp' } | { ok: false; error: string }>;
}

export interface AccountDeletionDeps {
  sendEmailOtp?: AccountDeletionEmailSender;
  syncAfterMutation?: (reason: string) => Promise<void> | void;
}

interface DeletionBlocker {
  code: string;
  count: number;
  message_ar: string;
}

interface DeletionExecutionSummary {
  account_type: DeletableAccountType;
  sessions_revoked: number;
  push_tokens_deleted: number;
  notifications_deleted: number;
  personal_records_deleted: Record<string, number>;
  legal_records_anonymized: Record<string, number>;
  local_files_removed: number;
  firebase_auth_cleanup: { attempted: boolean; deleted: boolean; reason?: string };
}

const VALID_ACCOUNT_TYPES = new Set<DeletableAccountType>(['customer', 'merchant', 'captain']);
const ACCEPTED_CONFIRM_PHRASES = new Set([
  'حذف',
  'حذف حسابي',
  'تأكيد الحذف',
  'تاكيد الحذف',
  'delete',
  'delete account',
  'delete my account',
]);

// Lightweight per-IP rate limiter for public deletion endpoints (prevents brute force & account enumeration)
const publicRateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function checkPublicRateLimit(req: Request, bucketKey: string, maxRequests: number, windowMs: number): boolean {
  const ip =
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';
  const key = `${bucketKey}:${ip}`;
  const now = Date.now();
  const entry = publicRateLimitBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    publicRateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) {
    return false;
  }
  entry.count += 1;
  return true;
}

function getClientIp(req: Request): string {
  return (
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.ip ||
    req.socket?.remoteAddress ||
    ''
  ).slice(0, 80);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function shortAnonTag(userId: string): string {
  return sha256Hex(`${userId}:${Date.now()}`).slice(0, 12);
}

function maskIdentifier(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '***';
  if (clean.includes('@')) {
    const [local, domain = ''] = clean.split('@');
    const safeLocal = local.length <= 2 ? `${local[0] || '*'}*` : `${local.slice(0, 2)}***`;
    const dotIdx = domain.indexOf('.');
    const safeDomain =
      dotIdx > 1 ? `${domain.slice(0, 2)}***${domain.slice(dotIdx)}` : `***${domain.slice(-3)}`;
    return `${safeLocal}@${safeDomain}`;
  }
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 3)}****${clean.slice(-2)}`;
}

function normalizePhoneDigits(raw: string): string {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

function isConfirmationAccepted(confirmFlag: unknown, confirmationText: unknown): boolean {
  const text = String(confirmationText || '').trim().toLowerCase();
  if (confirmFlag === true && (!text || ACCEPTED_CONFIRM_PHRASES.has(text))) {
    return true;
  }
  return ACCEPTED_CONFIRM_PHRASES.has(text);
}

function generateReferenceCode(): string {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `DEL-${rand}`;
}

function collectSafeUploadFile(urlOrPath: unknown, outSet: Set<string>): void {
  const raw = String(urlOrPath || '').trim();
  if (!raw || !raw.startsWith('/uploads/')) return;
  const rel = raw.replace(/^\/+/, '');
  const uploadsRoot = path.resolve(process.cwd(), 'uploads');
  const resolved = path.resolve(process.cwd(), rel);
  const relativeCheck = path.relative(uploadsRoot, resolved);
  if (!relativeCheck || relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
    return;
  }
  outSet.add(resolved);
}

function removeCollectedLocalUploads(pathsSet: Set<string>): number {
  let removed = 0;
  const uploadsRoot = path.resolve(process.cwd(), 'uploads');
  for (const target of pathsSet) {
    try {
      const rel = path.relative(uploadsRoot, target);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      if (fs.existsSync(target) && fs.statSync(target).isFile()) {
        fs.unlinkSync(target);
        removed += 1;
      }
    } catch {
      // Ignore individual file unlink failures after DB commit
    }
  }
  return removed;
}

export function ensureAccountDeletionSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS account_deletion_requests (
      id TEXT PRIMARY KEY,
      reference_code TEXT UNIQUE NOT NULL,
      account_type TEXT NOT NULL,
      user_id TEXT,
      identifier_masked TEXT NOT NULL,
      reason TEXT,
      source TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      verification_code_hash TEXT,
      code_attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      requested_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      ip_address TEXT,
      summary_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_acct_del_status ON account_deletion_requests(status, requested_at);
    CREATE INDEX IF NOT EXISTS idx_acct_del_ref ON account_deletion_requests(reference_code);
  `);
}

export function checkActiveOperationsBeforeDeletion(
  accountType: DeletableAccountType,
  userId: string
): DeletionBlocker[] {
  const blockers: DeletionBlocker[] = [];

  if (accountType === 'customer') {
    const activeOrders = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM orders
         WHERE customer_id = ?
           AND status IN ('pending', 'accepted', 'preparing', 'ready_for_pickup', 'on_the_way')`
      )
      .get(userId) as { cnt: number };
    if (Number(activeOrders?.cnt || 0) > 0) {
      blockers.push({
        code: 'ACTIVE_ORDERS',
        count: Number(activeOrders.cnt),
        message_ar: `لديك ${activeOrders.cnt} طلب جارٍ تنفيذه حاليًا؛ يرجى إتمامه أو إلغاؤه قبل حذف الحساب.`,
      });
    }

    const activeTrips = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM trips
         WHERE customer_id = ?
           AND status IN ('searching', 'assigned', 'arrived', 'in_progress')`
      )
      .get(userId) as { cnt: number };
    if (Number(activeTrips?.cnt || 0) > 0) {
      blockers.push({
        code: 'ACTIVE_TRIPS',
        count: Number(activeTrips.cnt),
        message_ar: `لديك ${activeTrips.cnt} مشوار نشط حاليًا؛ يرجى إنهاؤه أو إلغاؤه قبل حذف الحساب.`,
      });
    }

    const activeParcels = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM deliveries
         WHERE customer_id = ?
           AND status IN ('pending', 'assigned', 'picked_up', 'on_the_way')`
      )
      .get(userId) as { cnt: number };
    if (Number(activeParcels?.cnt || 0) > 0) {
      blockers.push({
        code: 'ACTIVE_PARCELS',
        count: Number(activeParcels.cnt),
        message_ar: `لديك ${activeParcels.cnt} طرد قيد التوصيل حاليًا؛ يرجى انتظار تسليمه أو إلغاؤه أولًا.`,
      });
    }
  } else if (accountType === 'merchant') {
    const activeOrders = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM orders
         WHERE merchant_id = ?
           AND status IN ('pending', 'accepted', 'preparing', 'ready_for_pickup', 'on_the_way')`
      )
      .get(userId) as { cnt: number };
    if (Number(activeOrders?.cnt || 0) > 0) {
      blockers.push({
        code: 'ACTIVE_MERCHANT_ORDERS',
        count: Number(activeOrders.cnt),
        message_ar: `لدى المتجر ${activeOrders.cnt} طلب نشط قيد التنفيذ حاليًا؛ يرجى إتمام الطلبات الجارية قبل حذف الحساب.`,
      });
    }
  } else if (accountType === 'captain') {
    const activeOrders = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM orders
         WHERE captain_id = ?
           AND status IN ('accepted', 'preparing', 'ready_for_pickup', 'on_the_way')`
      )
      .get(userId) as { cnt: number };
    if (Number(activeOrders?.cnt || 0) > 0) {
      blockers.push({
        code: 'ACTIVE_CAPTAIN_ORDERS',
        count: Number(activeOrders.cnt),
        message_ar: `لديك ${activeOrders.cnt} طلب توصيل مسند إليك حاليًا؛ يرجى تسليمه أولًا قبل حذف الحساب.`,
      });
    }

    const activeTrips = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM trips
         WHERE captain_id = ?
           AND status IN ('assigned', 'arrived', 'in_progress')`
      )
      .get(userId) as { cnt: number };
    if (Number(activeTrips?.cnt || 0) > 0) {
      blockers.push({
        code: 'ACTIVE_CAPTAIN_TRIPS',
        count: Number(activeTrips.cnt),
        message_ar: `لديك ${activeTrips.cnt} مشوار جارٍ تنفيذه حاليًا؛ يرجى إنهاؤه قبل حذف الحساب.`,
      });
    }

    const activeParcels = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM deliveries
         WHERE captain_id = ?
           AND status IN ('assigned', 'picked_up', 'on_the_way')`
      )
      .get(userId) as { cnt: number };
    if (Number(activeParcels?.cnt || 0) > 0) {
      blockers.push({
        code: 'ACTIVE_CAPTAIN_PARCELS',
        count: Number(activeParcels.cnt),
        message_ar: `لديك ${activeParcels.cnt} طرد قيد التوصيل حاليًا؛ يرجى تسليمه قبل حذف الحساب.`,
      });
    }
  }

  return blockers;
}

function loadAccountRecord(accountType: DeletableAccountType, userId: string): Record<string, any> | undefined {
  if (accountType === 'customer') {
    return db.prepare('SELECT * FROM customers WHERE id = ?').get(userId) as Record<string, any> | undefined;
  }
  if (accountType === 'merchant') {
    return db.prepare('SELECT * FROM merchants WHERE id = ?').get(userId) as Record<string, any> | undefined;
  }
  return db.prepare('SELECT * FROM captains WHERE id = ?').get(userId) as Record<string, any> | undefined;
}

function findAccountByIdentifier(
  accountType: DeletableAccountType,
  identifier: string
): Record<string, any> | undefined {
  const clean = String(identifier || '').trim();
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  const digits = normalizePhoneDigits(clean);

  if (accountType === 'customer') {
    return db
      .prepare(
        `SELECT * FROM customers
         WHERE LOWER(COALESCE(email, '')) = ?
            OR (COALESCE(phone, '') != '' AND (phone = ? OR REPLACE(REPLACE(phone, ' ', ''), '-', '') = ?))
         LIMIT 1`
      )
      .get(lower, clean, digits) as Record<string, any> | undefined;
  }

  if (accountType === 'merchant') {
    return db
      .prepare(
        `SELECT * FROM merchants
         WHERE LOWER(COALESCE(email, '')) = ?
            OR (COALESCE(phone, '') != '' AND (phone = ? OR REPLACE(REPLACE(phone, ' ', ''), '-', '') = ?))
         LIMIT 1`
      )
      .get(lower, clean, digits) as Record<string, any> | undefined;
  }

  // Captain: username, email, or phone
  const cleanUsername = lower.replace(/^@+/, '');
  return db
    .prepare(
      `SELECT * FROM captains
       WHERE LOWER(COALESCE(username, '')) = ?
          OR LOWER(COALESCE(email, '')) = ?
          OR (COALESCE(phone, '') != '' AND (phone = ? OR REPLACE(REPLACE(phone, ' ', ''), '-', '') = ?))
       LIMIT 1`
    )
    .get(cleanUsername, lower, clean, digits) as Record<string, any> | undefined;
}

export async function executePermanentAccountDeletion(params: {
  accountType: DeletableAccountType;
  userId: string;
  reason?: string;
  source: 'in_app' | 'web_public' | 'web_public_code';
  req: Request;
  res?: Response;
  existingRequestId?: string;
  deps?: AccountDeletionDeps;
}): Promise<
  | { ok: true; reference_code: string; deleted_at: string; summary: DeletionExecutionSummary }
  | { ok: false; status: number; error: string; blockers?: DeletionBlocker[] }
> {
  const { accountType, userId, source, req, res, existingRequestId, deps } = params;
  const cleanReason = String(params.reason || '').trim().slice(0, 400);

  const accountRow = loadAccountRecord(accountType, userId);
  if (!accountRow) {
    return { ok: false, status: 404, error: 'الحساب غير موجود أو تم حذفه مسبقًا' };
  }

  const blockers = checkActiveOperationsBeforeDeletion(accountType, userId);
  if (blockers.length > 0) {
    return {
      ok: false,
      status: 409,
      error: blockers[0].message_ar,
      blockers,
    };
  }

  const anonTag = shortAnonTag(userId);
  const rawEmail = String(accountRow.email || '').trim().toLowerCase();
  const rawPhone = String(accountRow.phone || '').trim();
  const rawGoogleUid = String(accountRow.google_uid || '').trim();
  const maskedId = maskIdentifier(rawEmail || rawPhone || String(accountRow.username || userId));
  const localUploadsToRemove = new Set<string>();
  const referenceCode = generateReferenceCode();
  const deletedAtIso = new Date().toISOString();

  // Gather active session IDs before deleting so live WebSockets are terminated immediately
  const activeSessions = db
    .prepare('SELECT id FROM user_sessions WHERE user_id = ? AND user_role = ?')
    .all(userId, accountType) as Array<{ id: string }>;

  const personalDeleted: Record<string, number> = {};
  const legalAnonymized: Record<string, number> = {};
  let sessionsRevoked = 0;
  let pushTokensDeleted = 0;
  let notificationsDeleted = 0;

  const runAtomicDeletion = db.transaction(() => {
    // 1. Revoke & delete all auth sessions + push device tokens + targeted notifications
    sessionsRevoked = db
      .prepare('DELETE FROM user_sessions WHERE user_id = ? AND user_role = ?')
      .run(userId, accountType).changes;

    pushTokensDeleted = db
      .prepare('DELETE FROM push_device_tokens WHERE user_id = ? AND user_role = ?')
      .run(userId, accountType).changes;

    notificationsDeleted = db
      .prepare('DELETE FROM notifications WHERE recipient_id = ?')
      .run(userId).changes;

    if (accountType === 'customer') {
      // Collect any uploaded proof/prescription files on customer orders before scrubbing
      const custOrders = db
        .prepare(
          `SELECT id, prescription_image_url, payment_proof_image_url FROM orders WHERE customer_id = ?`
        )
        .all(userId) as Array<{ id: string; prescription_image_url?: string; payment_proof_image_url?: string }>;
      for (const ord of custOrders) {
        collectSafeUploadFile(ord.prescription_image_url, localUploadsToRemove);
        collectSafeUploadFile(ord.payment_proof_image_url, localUploadsToRemove);
      }

      // Anonymize legally retained order, trip, delivery, invoice, rating & wallet records
      legalAnonymized.orders = db
        .prepare(
          `UPDATE orders
           SET customer_id = NULL,
               customer_name = 'عميل محذوف',
               customer_phone = '',
               address_landmark = '',
               customer_lat = NULL,
               customer_lng = NULL,
               prescription_image_url = '',
               payment_proof_image_url = ''
           WHERE customer_id = ?`
        )
        .run(userId).changes;

      legalAnonymized.order_chat_messages = db
        .prepare(
          `UPDATE order_chat_messages
           SET sender_name = 'عميل محذوف'
           WHERE sender_role = 'customer'
             AND order_id IN (${custOrders.length > 0 ? custOrders.map(() => '?').join(',') : "''"})`
        )
        .run(...(custOrders.length > 0 ? custOrders.map((o) => o.id) : [])).changes;

      const custTrips = db
        .prepare('SELECT id FROM trips WHERE customer_id = ?')
        .all(userId) as Array<{ id: string }>;

      legalAnonymized.trips = db
        .prepare(
          `UPDATE trips
           SET customer_id = NULL,
               customer_name = 'عميل محذوف',
               customer_phone = '',
               share_token = NULL
           WHERE customer_id = ?`
        )
        .run(userId).changes;

      if (custTrips.length > 0) {
        legalAnonymized.trip_chat_messages = db
          .prepare(
            `UPDATE trip_chat_messages
             SET sender_name = 'عميل محذوف'
             WHERE sender_role = 'customer'
               AND trip_id IN (${custTrips.map(() => '?').join(',')})`
          )
          .run(...custTrips.map((t) => t.id)).changes;
      }

      legalAnonymized.deliveries = db
        .prepare(
          `UPDATE deliveries
           SET customer_id = NULL,
               sender_name = 'عميل محذوف',
               sender_phone = '',
               receiver_phone = ''
           WHERE customer_id = ?`
        )
        .run(userId).changes;

      if (custOrders.length > 0) {
        legalAnonymized.pos_invoices = db
          .prepare(
            `UPDATE pos_invoices
             SET customer_name = 'عميل محذوف',
                 customer_phone = ''
             WHERE order_id IN (${custOrders.map(() => '?').join(',')})`
          )
          .run(...custOrders.map((o) => o.id)).changes;
      } else if (rawPhone) {
        legalAnonymized.pos_invoices = db
          .prepare(
            `UPDATE pos_invoices
             SET customer_name = 'عميل محذوف',
                 customer_phone = ''
             WHERE customer_phone = ?`
          )
          .run(rawPhone).changes;
      }

      legalAnonymized.captain_ratings = db
        .prepare(
          `UPDATE captain_ratings
           SET customer_id = NULL,
               customer_name = 'عميل محذوف',
               customer_phone = ''
           WHERE customer_id = ?`
        )
        .run(userId).changes;

      legalAnonymized.ride_disputes = db
        .prepare(
          `UPDATE ride_disputes
           SET reporter_id = ?, reporter_name = 'عميل محذوف'
           WHERE reporter_id = ?`
        )
        .run(`deleted_customer_${anonTag}`, userId).changes;

      legalAnonymized.ride_status_history = db
        .prepare(
          `UPDATE ride_status_history
           SET actor_id = ?, actor_name = 'عميل محذوف'
           WHERE actor_id = ?`
        )
        .run(`deleted_customer_${anonTag}`, userId).changes;

      legalAnonymized.wallets = db
        .prepare(
          `UPDATE wallets
           SET owner_name = 'عميل محذوف',
               user_id = ?
           WHERE user_id = ? AND owner_type = 'customer'`
        )
        .run(`deleted_customer_${anonTag}`, userId).changes;

      // Permanently delete personal & non-financial customer records
      personalDeleted.store_follows = db
        .prepare('DELETE FROM store_follows WHERE customer_id = ?')
        .run(userId).changes;

      personalDeleted.store_notification_throttle = db
        .prepare('DELETE FROM store_notification_throttle WHERE customer_id = ?')
        .run(userId).changes;

      personalDeleted.store_reviews = db
        .prepare('DELETE FROM store_reviews WHERE customer_id = ?')
        .run(userId).changes;

      personalDeleted.product_reviews = db
        .prepare('DELETE FROM product_reviews WHERE customer_id = ?')
        .run(userId).changes;

      personalDeleted.review_reports = db
        .prepare("DELETE FROM review_reports WHERE reporter_id = ? AND reporter_role = 'customer'")
        .run(userId).changes;

      personalDeleted.support_tickets = db
        .prepare('DELETE FROM support_tickets WHERE customer_id = ?')
        .run(userId).changes;

      const listings = db
        .prepare('SELECT image_url FROM market_listings WHERE seller_id = ?')
        .all(userId) as Array<{ image_url?: string }>;
      for (const l of listings) collectSafeUploadFile(l.image_url, localUploadsToRemove);
      personalDeleted.market_listings = db
        .prepare('DELETE FROM market_listings WHERE seller_id = ?')
        .run(userId).changes;

      personalDeleted.email_action_tokens = db
        .prepare('DELETE FROM email_action_tokens WHERE customer_id = ? OR (LOWER(email) = ? AND ? != \'\')')
        .run(userId, rawEmail, rawEmail).changes;

      if (rawEmail) {
        personalDeleted.email_otp_codes = db
          .prepare("DELETE FROM email_otp_codes WHERE LOWER(email) = ? AND role = 'customer'")
          .run(rawEmail).changes;
      }

      // Permanently delete the customer account row
      personalDeleted.customer_account = db
        .prepare('DELETE FROM customers WHERE id = ?')
        .run(userId).changes;
    } else if (accountType === 'merchant') {
      collectSafeUploadFile(accountRow.image_url, localUploadsToRemove);
      collectSafeUploadFile(accountRow.cover_image_url, localUploadsToRemove);
      collectSafeUploadFile(accountRow.license_doc_url, localUploadsToRemove);

      const merchantProducts = db
        .prepare('SELECT id, image_url FROM products WHERE merchant_id = ?')
        .all(userId) as Array<{ id: string; image_url?: string }>;
      for (const p of merchantProducts) collectSafeUploadFile(p.image_url, localUploadsToRemove);

      // Anonymize legally retained order, order_stores, wallet, and settlement records
      legalAnonymized.orders = db
        .prepare(
          `UPDATE orders
           SET merchant_id = NULL,
               merchant_name = 'متجر محذوف'
           WHERE merchant_id = ?`
        )
        .run(userId).changes;

      legalAnonymized.order_stores = db
        .prepare(
          `UPDATE order_stores
           SET merchant_id = ?,
               merchant_name = 'متجر محذوف'
           WHERE merchant_id = ?`
        )
        .run(`deleted_merchant_${anonTag}`, userId).changes;

      legalAnonymized.wallets = db
        .prepare(
          `UPDATE wallets
           SET owner_name = 'متجر محذوف',
               user_id = ?
           WHERE user_id = ? AND owner_type = 'merchant'`
        )
        .run(`deleted_merchant_${anonTag}`, userId).changes;

      if (accountRow.business_name_ar) {
        legalAnonymized.settlements = db
          .prepare(
            `UPDATE settlements
             SET beneficiary_name = 'متجر محذوف'
             WHERE beneficiary_type = 'merchant' AND beneficiary_name = ?`
          )
          .run(String(accountRow.business_name_ar)).changes;
      }

      // Delete merchant personal/storefront/onboarding data
      personalDeleted.merchant_staff_members = db
        .prepare('DELETE FROM merchant_staff_members WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.merchant_onboarding_applications = db
        .prepare(
          `DELETE FROM merchant_onboarding_applications
           WHERE linked_merchant_id = ?
              OR (? != '' AND LOWER(COALESCE(email, '')) = ?)`
        )
        .run(userId, rawEmail, rawEmail).changes;

      personalDeleted.store_follows = db
        .prepare('DELETE FROM store_follows WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.store_notification_throttle = db
        .prepare('DELETE FROM store_notification_throttle WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.main_category_merchant_links = db
        .prepare('DELETE FROM main_category_merchant_links WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.main_category_internal_links = db
        .prepare('DELETE FROM main_category_internal_links WHERE merchant_id = ?')
        .run(userId).changes;

      if (merchantProducts.length > 0) {
        personalDeleted.main_category_product_links = db
          .prepare(
            `DELETE FROM main_category_product_links
             WHERE product_id IN (${merchantProducts.map(() => '?').join(',')})`
          )
          .run(...merchantProducts.map((p) => p.id)).changes;
      }

      personalDeleted.product_deals = db
        .prepare('DELETE FROM product_deals WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.product_matching_requests = db
        .prepare('DELETE FROM product_matching_requests WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.store_reviews = db
        .prepare('DELETE FROM store_reviews WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.product_reviews = db
        .prepare('DELETE FROM product_reviews WHERE merchant_id = ?')
        .run(userId).changes;

      personalDeleted.products = db
        .prepare('DELETE FROM products WHERE merchant_id = ?')
        .run(userId).changes;

      // Remove merchant-only categories that are not referenced by shared master_products
      personalDeleted.categories = db
        .prepare(
          `DELETE FROM categories
           WHERE merchant_id = ?
             AND id NOT IN (SELECT category_id FROM products WHERE category_id IS NOT NULL)
             AND id NOT IN (SELECT category_id FROM master_products WHERE category_id IS NOT NULL)
             AND id NOT IN (SELECT category_id FROM product_matching_requests WHERE category_id IS NOT NULL)`
        )
        .run(userId).changes;

      db.prepare('UPDATE categories SET merchant_id = NULL, is_active = 0 WHERE merchant_id = ?').run(userId);

      if (rawEmail) {
        personalDeleted.email_otp_codes = db
          .prepare("DELETE FROM email_otp_codes WHERE LOWER(email) = ? AND role = 'merchant'")
          .run(rawEmail).changes;
      }

      // Permanently delete the merchant account row
      personalDeleted.merchant_account = db
        .prepare('DELETE FROM merchants WHERE id = ?')
        .run(userId).changes;
    } else if (accountType === 'captain') {
      collectSafeUploadFile(accountRow.avatar_url, localUploadsToRemove);
      const capDocs = db
        .prepare('SELECT image_url FROM captain_documents WHERE captain_id = ?')
        .all(userId) as Array<{ image_url?: string }>;
      for (const d of capDocs) collectSafeUploadFile(d.image_url, localUploadsToRemove);

      // Anonymize legally retained orders, trips, deliveries, POS invoices, disputes & wallets
      legalAnonymized.orders = db
        .prepare(
          `UPDATE orders
           SET captain_id = NULL,
               captain_name = 'مندوب محذوف'
           WHERE captain_id = ?`
        )
        .run(userId).changes;

      legalAnonymized.trips = db
        .prepare(
          `UPDATE trips
           SET captain_id = NULL,
               captain_name = 'مندوب محذوف',
               captain_phone = ''
           WHERE captain_id = ?`
        )
        .run(userId).changes;

      db.prepare(
        `UPDATE trips SET preferred_captain_id = NULL, preferred_captain_name = NULL WHERE preferred_captain_id = ?`
      ).run(userId);

      legalAnonymized.deliveries = db
        .prepare(
          `UPDATE deliveries
           SET captain_id = NULL,
               captain_name = 'مندوب محذوف'
           WHERE captain_id = ?`
        )
        .run(userId).changes;

      db.prepare(
        `UPDATE deliveries SET preferred_captain_id = NULL, preferred_captain_name = NULL WHERE preferred_captain_id = ?`
      ).run(userId);

      legalAnonymized.pos_invoices = db
        .prepare(
          `UPDATE pos_invoices
           SET captain_id = ?,
               captain_name = 'مندوب محذوف'
           WHERE captain_id = ?`
        )
        .run(`deleted_captain_${anonTag}`, userId).changes;

      legalAnonymized.ride_disputes = db
        .prepare(
          `UPDATE ride_disputes
           SET reporter_id = ?, reporter_name = 'مندوب محذوف'
           WHERE reporter_id = ?`
        )
        .run(`deleted_captain_${anonTag}`, userId).changes;

      legalAnonymized.ride_status_history = db
        .prepare(
          `UPDATE ride_status_history
           SET actor_id = ?, actor_name = 'مندوب محذوف'
           WHERE actor_id = ?`
        )
        .run(`deleted_captain_${anonTag}`, userId).changes;

      legalAnonymized.wallets = db
        .prepare(
          `UPDATE wallets
           SET owner_name = 'مندوب محذوف',
               user_id = ?
           WHERE user_id = ? AND owner_type = 'captain'`
        )
        .run(`deleted_captain_${anonTag}`, userId).changes;

      if (accountRow.full_name) {
        legalAnonymized.settlements = db
          .prepare(
            `UPDATE settlements
             SET beneficiary_name = 'مندوب محذوف'
             WHERE beneficiary_type = 'captain' AND beneficiary_name = ?`
          )
          .run(String(accountRow.full_name)).changes;
      }

      // Permanently delete sensitive KYC documents, GPS history, and dispatch offers
      personalDeleted.captain_documents = db
        .prepare('DELETE FROM captain_documents WHERE captain_id = ?')
        .run(userId).changes;

      personalDeleted.ride_location_logs = db
        .prepare('DELETE FROM ride_location_logs WHERE captain_id = ?')
        .run(userId).changes;

      personalDeleted.ride_offers = db
        .prepare('DELETE FROM ride_offers WHERE captain_id = ?')
        .run(userId).changes;

      if (rawEmail) {
        personalDeleted.email_otp_codes = db
          .prepare("DELETE FROM email_otp_codes WHERE LOWER(email) = ? AND role = 'captain'")
          .run(rawEmail).changes;
      }

      // Permanently delete the captain account row (cascades captain_ratings & driver_earnings_ledger; financial totals stay in trips/orders/ledger_entries/settlements)
      personalDeleted.captain_account = db
        .prepare('DELETE FROM captains WHERE id = ?')
        .run(userId).changes;
    }

    const summaryPreview = {
      account_type: accountType,
      sessions_revoked: sessionsRevoked,
      push_tokens_deleted: pushTokensDeleted,
      notifications_deleted: notificationsDeleted,
      personal_records_deleted: personalDeleted,
      legal_records_anonymized: legalAnonymized,
    };

    if (existingRequestId) {
      db.prepare(
        `UPDATE account_deletion_requests
         SET status = 'completed',
             completed_at = datetime('now'),
             verification_code_hash = NULL,
             reason = COALESCE(NULLIF(?, ''), reason),
             summary_json = ?
         WHERE id = ?`
      ).run(cleanReason, JSON.stringify(summaryPreview), existingRequestId);
    } else {
      db.prepare(
        `INSERT INTO account_deletion_requests
          (id, reference_code, account_type, user_id, identifier_masked, reason, source, status, completed_at, ip_address, summary_json)
         VALUES (?, ?, ?, NULL, ?, ?, ?, 'completed', datetime('now'), ?, ?)`
      ).run(
        uid('adel'),
        referenceCode,
        accountType,
        maskedId,
        cleanReason || null,
        source,
        getClientIp(req),
        JSON.stringify(summaryPreview)
      );
    }

    recordAuditLog({
      actor_name: maskedId,
      actor_role: accountType,
      action: 'account:self_delete_permanent',
      entity_type: accountType,
      entity_id: `deleted_${accountType}_${anonTag}`,
      reason: cleanReason || `Account deletion (${source})`,
      details: `ref=${referenceCode} source=${source} sessions=${sessionsRevoked} push=${pushTokensDeleted}`,
    });
  });

  runAtomicDeletion();

  // Terminate all live WebSockets for revoked sessions
  for (const s of activeSessions) {
    closeSocketsForSession(s.id, 4401, 'تم حذف الحساب نهائيًا');
  }

  // Clear auth cookies if response was provided
  if (res) {
    clearAuthCookies(req, res);
  }

  // Remove local disk uploads owned by the deleted account
  const localFilesRemoved = removeCollectedLocalUploads(localUploadsToRemove);

  // Best-effort Firebase Auth identity cleanup
  const firebaseCleanup = await deleteFirebaseAuthUserBestEffort({
    uid: rawGoogleUid || null,
    email: rawEmail || null,
  });

  if (deps?.syncAfterMutation) {
    try {
      await deps.syncAfterMutation(`account_deletion:${accountType}:${source}`);
    } catch {
      // Non-fatal mirror sync warning
    }
  }

  return {
    ok: true,
    reference_code: referenceCode,
    deleted_at: deletedAtIso,
    summary: {
      account_type: accountType,
      sessions_revoked: sessionsRevoked,
      push_tokens_deleted: pushTokensDeleted,
      notifications_deleted: notificationsDeleted,
      personal_records_deleted: personalDeleted,
      legal_records_anonymized: legalAnonymized,
      local_files_removed: localFilesRemoved,
      firebase_auth_cleanup: firebaseCleanup,
    },
  };
}

function buildPublicDeletionHtmlPage(baseUrl: string): string {
  const safeBaseUrl = baseUrl.replace(/[<>"'`]/g, '');
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>حذف الحساب والبيانات – منصة اطلبها | Otlobha Account Deletion</title>
  <meta name="description" content="الصفحة الرسمية لحذف حسابك وبياناتك الشخصية نهائيًا من تطبيقات منصة اطلبها (العميل، التاجر، الكابتن/المندوب) وفق متطلبات Google Play." />
  <style>
    :root {
      --brand: #A92224;
      --brand-dark: #881B1D;
      --slate: #0F172A;
      --muted: #475569;
      --bg: #F8FAFC;
      --card: #FFFFFF;
      --border: #E2E8F0;
      --danger-bg: #FEF2F2;
      --danger-border: #FECACA;
      --ok-bg: #ECFDF5;
      --ok-border: #A7F3D0;
      --ok-text: #065F46;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--slate);
      font-family: 'Cairo', 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif;
      line-height: 1.65;
    }
    .topbar {
      background: linear-gradient(135deg, #9E1C1E 0%, #B52325 60%, #C8431D 100%);
      color: #fff;
      padding: 28px 18px 34px;
      border-bottom: 3px solid #F5A623;
    }
    .container {
      max-width: 820px;
      margin: 0 auto;
    }
    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand-title {
      margin: 0;
      font-size: 24px;
      font-weight: 800;
    }
    .brand-sub {
      margin: 6px 0 0;
      font-size: 13.5px;
      opacity: 0.92;
    }
    .main {
      padding: 20px 16px 48px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 22px;
      margin-bottom: 18px;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
    }
    h2 {
      margin: 0 0 12px;
      font-size: 18px;
      color: var(--slate);
    }
    h3 {
      margin: 14px 0 8px;
      font-size: 15px;
      color: var(--slate);
    }
    p, li {
      font-size: 14px;
      color: #334155;
    }
    ul, ol {
      margin: 8px 0 0;
      padding-right: 20px;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 14px;
      margin-top: 10px;
    }
    .info-box {
      border-radius: 12px;
      padding: 14px;
      border: 1px solid var(--border);
      background: #F8FAFC;
    }
    .info-box.danger {
      background: var(--danger-bg);
      border-color: var(--danger-border);
    }
    .tabs {
      display: flex;
      gap: 8px;
      margin-bottom: 16px;
      flex-wrap: wrap;
    }
    .tab-btn {
      flex: 1;
      min-width: 190px;
      padding: 11px 14px;
      border-radius: 11px;
      border: 1px solid var(--border);
      background: #F8FAFC;
      color: var(--slate);
      font-weight: 700;
      font-size: 13.5px;
      cursor: pointer;
    }
    .tab-btn.active {
      background: var(--slate);
      color: #fff;
      border-color: var(--slate);
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 700;
      margin: 12px 0 5px;
      color: var(--slate);
    }
    input[type="text"], input[type="email"], input[type="password"], select, textarea {
      width: 100%;
      padding: 11px 13px;
      border: 1px solid #CBD5E1;
      border-radius: 10px;
      font-size: 14px;
      font-family: inherit;
      background: #fff;
    }
    input:focus, select:focus, textarea:focus {
      outline: none;
      border-color: var(--brand);
      box-shadow: 0 0 0 3px rgba(169, 34, 36, 0.12);
    }
    .check-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      margin: 14px 0;
      padding: 12px;
      background: var(--danger-bg);
      border: 1px solid var(--danger-border);
      border-radius: 10px;
      font-size: 13px;
      color: #7F1D1D;
    }
    .check-row input {
      margin-top: 3px;
      width: 18px;
      height: 18px;
      flex-shrink: 0;
    }
    .btn {
      width: 100%;
      padding: 13px 18px;
      border: none;
      border-radius: 11px;
      font-size: 14.5px;
      font-weight: 800;
      cursor: pointer;
      font-family: inherit;
    }
    .btn-danger {
      background: var(--brand);
      color: #fff;
    }
    .btn-danger:hover { background: var(--brand-dark); }
    .btn-danger:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn-dark {
      background: var(--slate);
      color: #fff;
    }
    .alert {
      margin-top: 14px;
      padding: 13px 14px;
      border-radius: 11px;
      font-size: 13.5px;
      font-weight: 600;
      display: none;
    }
    .alert.show { display: block; }
    .alert.error {
      background: var(--danger-bg);
      border: 1px solid var(--danger-border);
      color: #991B1B;
    }
    .alert.success {
      background: var(--ok-bg);
      border: 1px solid var(--ok-border);
      color: var(--ok-text);
    }
    .en-block {
      direction: ltr;
      text-align: left;
      background: #F8FAFC;
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      margin-top: 14px;
    }
    .en-block h3 { margin-top: 0; }
    .en-block ul { padding-right: 0; padding-left: 20px; }
    .hidden { display: none; }
    .footer {
      text-align: center;
      font-size: 12.5px;
      color: var(--muted);
      margin-top: 14px;
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="container">
      <div class="brand-row">
        <div>
          <h1 class="brand-title">حذف الحساب نهائيًا – منصة اطلبها (Otlobha)</h1>
          <p class="brand-sub">بوابة الحذف الرسمية لتطبيقات اطلبها على Google Play: تطبيق العميل، تطبيق التاجر، وتطبيق الكابتن/المندوب.</p>
        </div>
      </div>
    </div>
  </header>

  <main class="main">
    <div class="container">
      <section class="card">
        <h2>تنفيذ حذف الحساب مباشرة عبر الويب</h2>
        <p>يمكنك حذف حسابك وبياناتك الشخصية نهائيًا من هنا دون الحاجة إلى تثبيت التطبيق. اختر التطبيق المرتبط بحسابك ثم أكّد هويتك لإتمام الحذف الفوري.</p>

        <div class="tabs">
          <button type="button" id="tabPassword" class="tab-btn active">حذف فوري بكلمة المرور</button>
          <button type="button" id="tabEmailCode" class="tab-btn">حذف برمز تحقق عبر البريد (حسابات Google)</button>
        </div>

        <form id="passwordDeleteForm">
          <label for="pwAccountType">نوع الحساب / التطبيق</label>
          <select id="pwAccountType" required>
            <option value="customer">تطبيق اطلبها – العميل (Otlobha Customer)</option>
            <option value="merchant">تطبيق اطلبها للتجار – التاجر (Otlobha Merchant)</option>
            <option value="captain">تطبيق اطلبها كابتن – المندوب/الطيار (Otlobha Captain)</option>
          </select>

          <label for="pwIdentifier">البريد الإلكتروني أو رقم الهاتف (أو اسم مستخدم الكابتن)</label>
          <input id="pwIdentifier" type="text" required autocomplete="username" placeholder="example@email.com أو 010xxxxxxxx" />

          <label for="pwPassword">كلمة المرور الحالية لتأكيد الهوية</label>
          <input id="pwPassword" type="password" required autocomplete="current-password" placeholder="أدخل كلمة المرور" />

          <label for="pwReason">سبب الحذف (اختياري)</label>
          <input id="pwReason" type="text" maxlength="300" placeholder="اختياري: أخبرنا كيف يمكننا التحسين" />

          <div class="check-row">
            <input id="pwConfirmCheck" type="checkbox" required />
            <label for="pwConfirmCheck" style="margin:0;font-weight:600;color:#7F1D1D;">
              أقرّ بأن حذف الحساب إجراء نهائي ولا يمكن التراجع عنه، وسيتم حذف بياناتي الشخصية وجلساتي فورًا، مع الاحتفاظ بالسجلات المالية والطلبات بشكل مجهول الهوية فقط وفق المتطلبات القانونية.
            </label>
          </div>

          <button type="submit" id="pwSubmitBtn" class="btn btn-danger">تأكيد وحذف الحساب نهائيًا</button>
          <div id="pwAlert" class="alert"></div>
        </form>

        <div id="emailCodeSection" class="hidden">
          <form id="requestCodeForm">
            <label for="codeAccountType">نوع الحساب / التطبيق</label>
            <select id="codeAccountType" required>
              <option value="customer">تطبيق اطلبها – العميل (Otlobha Customer)</option>
              <option value="merchant">تطبيق اطلبها للتجار – التاجر (Otlobha Merchant)</option>
              <option value="captain">تطبيق اطلبها كابتن – المندوب/الطيار (Otlobha Captain)</option>
            </select>

            <label for="codeEmail">البريد الإلكتروني المسجّل في الحساب</label>
            <input id="codeEmail" type="email" required autocomplete="email" placeholder="example@gmail.com" />

            <label for="codeReason">سبب الحذف (اختياري)</label>
            <input id="codeReason" type="text" maxlength="300" placeholder="اختياري" />

            <div style="margin-top:12px;">
              <button type="submit" id="reqCodeBtn" class="btn btn-dark">إرسال رمز التحقق لحذف الحساب</button>
            </div>
            <div id="reqCodeAlert" class="alert"></div>
          </form>

          <form id="confirmCodeForm" class="hidden" style="margin-top:16px;padding-top:16px;border-top:1px solid #E2E8F0;">
            <label for="verifyCodeInput">رمز التحقق المكوّن من 6 أرقام</label>
            <input id="verifyCodeInput" type="text" inputmode="numeric" maxlength="6" required placeholder="000000" />

            <div class="check-row">
              <input id="codeConfirmCheck" type="checkbox" required />
              <label for="codeConfirmCheck" style="margin:0;font-weight:600;color:#7F1D1D;">
                أؤكد رغبتي في الحذف النهائي لحسابي وبياناتي الشخصية من منصة اطلبها.
              </label>
            </div>

            <button type="submit" id="confirmCodeBtn" class="btn btn-danger">تأكيد الرمز وحذف الحساب نهائيًا</button>
            <div id="confirmCodeAlert" class="alert"></div>
          </form>
        </div>
      </section>

      <section class="card">
        <h2>ماذا يتم حذفه وماذا يتم الاحتفاظ به قانونيًا؟</h2>
        <div class="grid-2">
          <div class="info-box danger">
            <h3 style="color:#991B1B;margin-top:0;">البيانات التي يتم حذفها نهائيًا فورًا</h3>
            <ul>
              <li>سجل الحساب الشخصي (الاسم، البريد الإلكتروني، رقم الهاتف، العنوان، كلمة المرور، ومعرّف تسجيل الدخول عبر Google / Firebase Auth).</li>
              <li>جميع جلسات الدخول النشطة ورموز الإشعارات (FCM Push Tokens) والإشعارات الموجهة للحساب.</li>
              <li>المتابعات، التقييمات، تذاكر الدعم الفني، وإعلانات سوق اطلبها المرتبطة بالحساب.</li>
              <li>لحسابات الكابتن/المندوب: جميع مستندات التوثيق وصور البطاقة والرخصة والمركبة وسجل مواقع GPS.</li>
              <li>لحسابات التاجر: بيانات المتجر والمنتجات والأقسام والموظفين ومستندات الانضمام.</li>
            </ul>
          </div>
          <div class="info-box">
            <h3 style="color:#0F172A;margin-top:0;">السجلات المحتفظ بها قانونيًا (بصورة مجهولة الهوية)</h3>
            <ul>
              <li>سجلات الطلبات السابقة، الفواتير، المشاوير، التسويات المالية، وقيود الدفاتر المحاسبية.</li>
              <li>تُزال منها البيانات التعريفية الشخصية (الاسم، رقم الهاتف، العنوان، الإحداثيات، وصور الإيصالات) وتُستبدل بوسم مجهول الهوية.</li>
              <li>مدة الاحتفاظ بالسجلات المالية المجهولة: حتى 5 سنوات للامتثال للمتطلبات القانونية والضريبية ومنع الاحتيال.</li>
            </ul>
          </div>
        </div>

        <h3>كيفية حذف الحساب من داخل التطبيقات</h3>
        <ol>
          <li><strong>تطبيق اطلبها (العميل):</strong> افتح «حسابي» أو «الإعدادات» ← اختر «حذف الحساب» ← راجع التفاصيل وأكد الحذف.</li>
          <li><strong>تطبيق اطلبها للتجار:</strong> افتح تبويب «الإعدادات» ← اختر «حذف الحساب نهائيًا» ← أدخل كلمة المرور وأكد الحذف.</li>
          <li><strong>تطبيق اطلبها كابتن (المندوب):</strong> افتح «الملف الشخصي» أو «الإعدادات» ← اختر «حذف الحساب نهائيًا» ← أدخل كلمة المرور وأكد الحذف.</li>
        </ol>

        <div class="en-block">
          <h3>Otlobha Account &amp; Data Deletion Policy (Google Play Compliance)</h3>
          <p>This official page allows users of <strong>Otlobha Customer</strong>, <strong>Otlobha Merchant</strong>, and <strong>Otlobha Captain</strong> apps to permanently delete their account and personal data directly from the web or in-app settings.</p>
          <ul>
            <li><strong>Immediately Deleted Data:</strong> Account profile (name, email, phone, address, credentials, linked Google/Firebase Auth identity), active auth sessions, push notification tokens, personal notifications, store follows, support tickets, merchant onboarding documents, captain KYC/vehicle documents, and GPS location logs.</li>
            <li><strong>Legally Retained Anonymized Records:</strong> Completed order totals, trip/delivery accounting records, POS invoices, and financial settlement ledger entries are retained for up to 5 years as required by commercial and tax law, with personal identifiers stripped and anonymized.</li>
            <li><strong>Active Operations:</strong> Any currently in-progress order, trip, or delivery must be completed or cancelled before deletion can proceed.</li>
          </ul>
        </div>
      </section>

      <div class="footer">منصة اطلبها – المنزلة، الدقهلية · الرابط الرسمي لحذف الحساب: ${safeBaseUrl}/account-deletion</div>
    </div>
  </main>

  <script>
    (function () {
      var tabPassword = document.getElementById('tabPassword');
      var tabEmailCode = document.getElementById('tabEmailCode');
      var passwordForm = document.getElementById('passwordDeleteForm');
      var emailCodeSection = document.getElementById('emailCodeSection');
      var requestCodeForm = document.getElementById('requestCodeForm');
      var confirmCodeForm = document.getElementById('confirmCodeForm');
      var pendingRequestRef = '';

      function showAlert(el, msg, isSuccess) {
        el.textContent = msg;
        el.className = 'alert show ' + (isSuccess ? 'success' : 'error');
      }

      tabPassword.addEventListener('click', function () {
        tabPassword.classList.add('active');
        tabEmailCode.classList.remove('active');
        passwordForm.classList.remove('hidden');
        emailCodeSection.classList.add('hidden');
      });

      tabEmailCode.addEventListener('click', function () {
        tabEmailCode.classList.add('active');
        tabPassword.classList.remove('active');
        emailCodeSection.classList.remove('hidden');
        passwordForm.classList.add('hidden');
      });

      passwordForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var btn = document.getElementById('pwSubmitBtn');
        var alertEl = document.getElementById('pwAlert');
        alertEl.className = 'alert';
        btn.disabled = true;
        btn.textContent = 'جاري تنفيذ الحذف النهائي...';
        try {
          var resp = await fetch('/api/public/account-deletion/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              account_type: document.getElementById('pwAccountType').value,
              identifier: document.getElementById('pwIdentifier').value.trim(),
              password: document.getElementById('pwPassword').value,
              reason: document.getElementById('pwReason').value.trim(),
              confirm: document.getElementById('pwConfirmCheck').checked
            })
          });
          var data = await resp.json().catch(function () { return {}; });
          if (!resp.ok) {
            showAlert(alertEl, data.error || 'تعذر تنفيذ حذف الحساب، يرجى التحقق من البيانات.', false);
          } else {
            showAlert(
              alertEl,
              'تم حذف حسابك وبياناتك الشخصية نهائيًا بنجاح. رقم المرجع: ' + (data.reference_code || ''),
              true
            );
            passwordForm.reset();
          }
        } catch (err) {
          showAlert(alertEl, 'حدث خطأ في الاتصال بالخادم، يرجى المحاولة لاحقًا.', false);
        } finally {
          btn.disabled = false;
          btn.textContent = 'تأكيد وحذف الحساب نهائيًا';
        }
      });

      requestCodeForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var btn = document.getElementById('reqCodeBtn');
        var alertEl = document.getElementById('reqCodeAlert');
        alertEl.className = 'alert';
        btn.disabled = true;
        btn.textContent = 'جاري إرسال رمز التحقق...';
        try {
          var resp = await fetch('/api/public/account-deletion/request-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              account_type: document.getElementById('codeAccountType').value,
              email: document.getElementById('codeEmail').value.trim(),
              reason: document.getElementById('codeReason').value.trim()
            })
          });
          var data = await resp.json().catch(function () { return {}; });
          if (!resp.ok) {
            showAlert(alertEl, data.error || 'تعذر إرسال رمز التحقق.', false);
          } else {
            pendingRequestRef = data.reference_code || '';
            showAlert(alertEl, data.message || 'تم إرسال رمز التحقق إلى بريدك الإلكتروني.', true);
            if (data.code_sent) {
              confirmCodeForm.classList.remove('hidden');
            }
          }
        } catch (err) {
          showAlert(alertEl, 'حدث خطأ في الاتصال بالخادم، يرجى المحاولة لاحقًا.', false);
        } finally {
          btn.disabled = false;
          btn.textContent = 'إرسال رمز التحقق لحذف الحساب';
        }
      });

      confirmCodeForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var btn = document.getElementById('confirmCodeBtn');
        var alertEl = document.getElementById('confirmCodeAlert');
        alertEl.className = 'alert';
        btn.disabled = true;
        btn.textContent = 'جاري التحقق وحذف الحساب...';
        try {
          var resp = await fetch('/api/public/account-deletion/confirm-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              account_type: document.getElementById('codeAccountType').value,
              email: document.getElementById('codeEmail').value.trim(),
              code: document.getElementById('verifyCodeInput').value.trim(),
              reference_code: pendingRequestRef,
              confirm: document.getElementById('codeConfirmCheck').checked
            })
          });
          var data = await resp.json().catch(function () { return {}; });
          if (!resp.ok) {
            showAlert(alertEl, data.error || 'رمز التحقق غير صحيح أو منتهي الصلاحية.', false);
          } else {
            showAlert(
              alertEl,
              'تم حذف حسابك وبياناتك الشخصية نهائيًا بنجاح. رقم المرجع: ' + (data.reference_code || ''),
              true
            );
            confirmCodeForm.reset();
            requestCodeForm.reset();
            confirmCodeForm.classList.add('hidden');
          }
        } catch (err) {
          showAlert(alertEl, 'حدث خطأ في الاتصال بالخادم، يرجى المحاولة لاحقًا.', false);
        } finally {
          btn.disabled = false;
          btn.textContent = 'تأكيد الرمز وحذف الحساب نهائيًا';
        }
      });
    })();
  </script>
</body>
</html>`;
}

export function registerAccountDeletionRoutes(app: Express, deps: AccountDeletionDeps = {}): void {
  ensureAccountDeletionSchema();

  const resolvePublicBaseUrl = (req: Request): string => {
    const envPublic = String(process.env.PUBLIC_APP_URL || process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (envPublic) return envPublic;
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'otlobha.app').split(',')[0].trim();
    return `${proto}://${host}`;
  };

  // 1. Public standalone web page for Google Play Console "Delete account URL"
  const servePublicDeletionPage = (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.status(200).send(buildPublicDeletionHtmlPage(resolvePublicBaseUrl(req)));
  };

  app.get('/account-deletion', servePublicDeletionPage);
  app.get('/delete-account', servePublicDeletionPage);

  // 2. Authenticated In-App Deletion Metadata & Pre-Check (Customer, Merchant, Captain)
  app.get('/api/account/deletion-info', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    if (!VALID_ACCOUNT_TYPES.has(auth.actorType as DeletableAccountType)) {
      return res.status(403).json({
        error: 'لا يمكن حذف حسابات لوحة الإدارة من هذه الواجهة؛ يرجى استخدام إدارة الصلاحيات.',
      });
    }
    const accountType = auth.actorType as DeletableAccountType;
    const row = loadAccountRecord(accountType, auth.id);
    if (!row) {
      return res.status(404).json({ error: 'الحساب غير موجود' });
    }
    const hasPassword = Boolean(String(row.password_hash || '').trim());
    const blockers = checkActiveOperationsBeforeDeletion(accountType, auth.id);

    return res.json({
      ok: true,
      account_type: accountType,
      has_password: hasPassword,
      requires_password: hasPassword,
      can_delete: blockers.length === 0,
      blockers,
      public_deletion_url: `${resolvePublicBaseUrl(req)}/account-deletion`,
      deleted_data_ar: [
        'البيانات الشخصية وبيانات الدخول (الاسم، البريد الإلكتروني، رقم الهاتف، العنوان، وحساب المصادقة).',
        'جميع جلسات الدخول النشطة ورموز إشعارات الجهاز والإشعارات الخاصة بالحساب.',
        accountType === 'captain'
          ? 'مستندات التوثيق وصور البطاقة والرخصة والمركبة وسجل مواقع GPS.'
          : accountType === 'merchant'
            ? 'ملف المتجر والمنتجات والأقسام وحسابات الموظفين ومستندات الانضمام.'
            : 'المتابعات والتقييمات وتذاكر الدعم الفني وإعلانات سوق اطلبها.',
      ],
      retained_data_ar:
        'تُحفظ سجلات الطلبات والفواتير والتسويات المالية فقط لمدة تصل إلى 5 سنوات وفق المتطلبات القانونية والضريبية بعد إزالة اسمك ورقم هاتفك وبريدك وعنوانك منها بالكامل.',
    });
  });

  // 3. Authenticated In-App Permanent Account Deletion (Customer, Merchant, Captain)
  const handleAuthenticatedDeletion = async (req: Request, res: Response) => {
    try {
      const auth = req.auth!;
      if (!VALID_ACCOUNT_TYPES.has(auth.actorType as DeletableAccountType)) {
        return res.status(403).json({
          error: 'حسابات الإدارة لا تُحذف من هذه الواجهة.',
        });
      }
      const accountType = auth.actorType as DeletableAccountType;
      const body = (req.body || {}) as {
        password?: unknown;
        confirm?: unknown;
        confirmation_text?: unknown;
        reason?: unknown;
      };

      if (!isConfirmationAccepted(body.confirm, body.confirmation_text)) {
        return res.status(400).json({
          error: 'يرجى تأكيد رغبتك في الحذف النهائي قبل المتابعة.',
        });
      }

      const row = loadAccountRecord(accountType, auth.id);
      if (!row) {
        return res.status(404).json({ error: 'الحساب غير موجود أو تم حذفه مسبقًا' });
      }

      const storedHash = String(row.password_hash || '').trim();
      if (storedHash) {
        const rawPassword = String(body.password || '');
        if (!rawPassword) {
          return res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية لتأكيد حذف الحساب' });
        }
        if (!verifyPassword(rawPassword, storedHash)) {
          return res.status(403).json({ error: 'كلمة المرور غير صحيحة' });
        }
      } else {
        // Google-only account without local password: require explicit Arabic/English confirmation phrase
        const phrase = String(body.confirmation_text || '').trim().toLowerCase();
        if (!ACCEPTED_CONFIRM_PHRASES.has(phrase)) {
          return res.status(400).json({
            error: 'يرجى كتابة عبارة «حذف حسابي» للتأكيد النهائي قبل الحذف',
          });
        }
      }

      const result = await executePermanentAccountDeletion({
        accountType,
        userId: auth.id,
        reason: typeof body.reason === 'string' ? body.reason : '',
        source: 'in_app',
        req,
        res,
        deps,
      });

      if (!result.ok) {
        return res.status(result.status).json({
          error: result.error,
          blockers: result.blockers || [],
        });
      }

      return res.json({
        ok: true,
        message: 'تم حذف حسابك وبياناتك الشخصية نهائيًا بنجاح.',
        reference_code: result.reference_code,
        deleted_at: result.deleted_at,
        summary: result.summary,
      });
    } catch (err) {
      console.error('[AccountDeletion] in-app delete error:', err);
      return res.status(500).json({
        error: 'تعذر إتمام حذف الحساب حاليًا، يرجى المحاولة مرة أخرى.',
      });
    }
  };

  app.post('/api/account/delete', requireAuth, handleAuthenticatedDeletion);
  app.delete('/api/account/me', requireAuth, handleAuthenticatedDeletion);

  // 4. Public Web Immediate Account Deletion (via Account Type + Email/Phone/Username + Password)
  app.post('/api/public/account-deletion/execute', async (req: Request, res: Response) => {
    try {
      if (!checkPublicRateLimit(req, 'pub_del_exec', 8, 15 * 60_000)) {
        return res.status(429).json({
          error: 'تم تجاوز عدد المحاولات المسموح بها مؤقتًا؛ يرجى المحاولة بعد 15 دقيقة.',
        });
      }

      const body = (req.body || {}) as {
        account_type?: unknown;
        identifier?: unknown;
        password?: unknown;
        reason?: unknown;
        confirm?: unknown;
      };

      const accountType = String(body.account_type || '').trim() as DeletableAccountType;
      const identifier = String(body.identifier || '').trim();
      const password = String(body.password || '');

      if (!VALID_ACCOUNT_TYPES.has(accountType)) {
        return res.status(400).json({ error: 'يرجى اختيار نوع الحساب الصحيح (العميل، التاجر، أو الكابتن)' });
      }
      if (!identifier || !password) {
        return res.status(400).json({ error: 'يرجى إدخال بيانات الحساب وكلمة المرور' });
      }
      if (body.confirm !== true) {
        return res.status(400).json({ error: 'يرجى تحديد مربع تأكيد الحذف النهائي قبل الإرسال' });
      }

      const row = findAccountByIdentifier(accountType, identifier);
      const storedHash = String(row?.password_hash || '').trim();
      if (!row || !storedHash || !verifyPassword(password, storedHash)) {
        return res.status(401).json({
          error: 'بيانات الحساب أو كلمة المرور غير صحيحة. إذا كنت تسجّل الدخول عبر Google استخدم تبويب رمز التحقق بالبريد.',
        });
      }

      const result = await executePermanentAccountDeletion({
        accountType,
        userId: String(row.id),
        reason: typeof body.reason === 'string' ? body.reason : '',
        source: 'web_public',
        req,
        res,
        deps,
      });

      if (!result.ok) {
        return res.status(result.status).json({
          error: result.error,
          blockers: result.blockers || [],
        });
      }

      return res.json({
        ok: true,
        message: 'تم حذف الحساب وبياناته الشخصية نهائيًا بنجاح.',
        reference_code: result.reference_code,
        deleted_at: result.deleted_at,
      });
    } catch (err) {
      console.error('[AccountDeletion] public execute error:', err);
      return res.status(500).json({ error: 'حدث خطأ مؤقت أثناء تنفيذ الحذف، يرجى المحاولة لاحقًا.' });
    }
  });

  // 5. Public Web Email-Code Verification Request (for Google Sign-In accounts or passwordless flow)
  app.post('/api/public/account-deletion/request-code', async (req: Request, res: Response) => {
    try {
      if (!checkPublicRateLimit(req, 'pub_del_code', 5, 15 * 60_000)) {
        return res.status(429).json({
          error: 'تم تجاوز عدد طلبات رمز التحقق مؤقتًا؛ يرجى الانتظار 15 دقيقة.',
        });
      }

      const body = (req.body || {}) as {
        account_type?: unknown;
        email?: unknown;
        reason?: unknown;
      };
      const accountType = String(body.account_type || '').trim() as DeletableAccountType;
      const email = String(body.email || '').trim().toLowerCase();
      const reason = String(body.reason || '').trim().slice(0, 400);

      if (!VALID_ACCOUNT_TYPES.has(accountType)) {
        return res.status(400).json({ error: 'يرجى اختيار نوع الحساب الصحيح' });
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح' });
      }

      const row = findAccountByIdentifier(accountType, email);
      // Generic response when account not found to avoid email enumeration
      if (!row) {
        return res.json({
          ok: true,
          code_sent: true,
          message: 'إذا كان البريد الإلكتروني مسجلاً بهذا الحساب، فقد تم إرسال رمز تأكيد الحذف إليه (صالح لمدة 15 دقيقة).',
        });
      }

      const blockers = checkActiveOperationsBeforeDeletion(accountType, String(row.id));
      if (blockers.length > 0) {
        return res.status(409).json({ error: blockers[0].message_ar, blockers });
      }

      const otpCode = String(crypto.randomInt(100000, 999999));
      const codeHash = sha256Hex(`${accountType}:${email}:${otpCode}`);
      const refCode = generateReferenceCode();
      const reqId = uid('adel');
      const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();

      db.prepare(
        `INSERT INTO account_deletion_requests
          (id, reference_code, account_type, user_id, identifier_masked, reason, source, status, verification_code_hash, code_attempts, expires_at, ip_address)
         VALUES (?, ?, ?, ?, ?, ?, 'web_public_code', 'pending_verification', ?, 0, ?, ?)`
      ).run(
        reqId,
        refCode,
        accountType,
        String(row.id),
        maskIdentifier(email),
        reason || null,
        codeHash,
        expiresAt,
        getClientIp(req)
      );

      if (deps.sendEmailOtp) {
        const sent = await deps.sendEmailOtp(email, otpCode, {
          subject: `رمز تأكيد حذف حسابك في اطلبها: ${otpCode}`,
          intro:
            'تم استلام طلب لحذف حسابك نهائيًا من منصة اطلبها. أدخل الرمز التالي خلال 15 دقيقة لتنفيذ الحذف النهائي (إذا لم تطلب ذلك فتجاهل الرسالة):',
          plainText: `رمز تأكيد حذف حسابك في منصة اطلبها هو: ${otpCode} (صالح لمدة 15 دقيقة). رقم المرجع: ${refCode}`,
        });
        if (sent.ok) {
          return res.json({
            ok: true,
            code_sent: true,
            reference_code: refCode,
            message: 'تم إرسال رمز تأكيد مكوّن من 6 أرقام إلى بريدك الإلكتروني (صالح لمدة 15 دقيقة).',
          });
        }
      }

      // If SMTP is unavailable in the current environment, keep the pending deletion request for manual verification & inform clearly
      return res.json({
        ok: true,
        code_sent: false,
        reference_code: refCode,
        message: `تم تسجيل طلب حذف حسابك برقم مرجع (${refCode}). يمكنك أيضًا تنفيذ الحذف الفوري مباشرة من داخل التطبيق (الإعدادات ← حذف الحساب) أو بكلمة المرور أعلاه.`,
      });
    } catch (err) {
      console.error('[AccountDeletion] request-code error:', err);
      return res.status(500).json({ error: 'تعذر إرسال رمز التحقق حاليًا، يرجى المحاولة لاحقًا.' });
    }
  });

  // 6. Public Web Email-Code Confirmation & Permanent Deletion Execution
  app.post('/api/public/account-deletion/confirm-code', async (req: Request, res: Response) => {
    try {
      if (!checkPublicRateLimit(req, 'pub_del_confirm', 10, 15 * 60_000)) {
        return res.status(429).json({
          error: 'تم تجاوز عدد المحاولات المسموح بها مؤقتًا؛ يرجى المحاولة بعد 15 دقيقة.',
        });
      }

      const body = (req.body || {}) as {
        account_type?: unknown;
        email?: unknown;
        code?: unknown;
        reference_code?: unknown;
        confirm?: unknown;
      };
      const accountType = String(body.account_type || '').trim() as DeletableAccountType;
      const email = String(body.email || '').trim().toLowerCase();
      const code = String(body.code || '').trim();
      const refCode = String(body.reference_code || '').trim();

      if (!VALID_ACCOUNT_TYPES.has(accountType) || !email || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني ورمز التحقق المكوّن من 6 أرقام' });
      }
      if (body.confirm !== true) {
        return res.status(400).json({ error: 'يرجى تحديد مربع تأكيد الحذف النهائي' });
      }

      const row = findAccountByIdentifier(accountType, email);
      if (!row) {
        return res.status(400).json({ error: 'رمز التحقق غير صحيح أو منتهي الصلاحية' });
      }

      const pendingReq = db
        .prepare(
          `SELECT * FROM account_deletion_requests
           WHERE account_type = ? AND user_id = ? AND status = 'pending_verification'
             ${refCode ? 'AND reference_code = ?' : ''}
           ORDER BY requested_at DESC
           LIMIT 1`
        )
        .get(...(refCode ? [accountType, String(row.id), refCode] : [accountType, String(row.id)])) as
        | {
            id: string;
            reference_code: string;
            verification_code_hash: string | null;
            code_attempts: number;
            expires_at: string | null;
            reason: string | null;
          }
        | undefined;

      if (!pendingReq || !pendingReq.verification_code_hash) {
        return res.status(400).json({ error: 'لا يوجد طلب تحقق نشط؛ يرجى طلب رمز جديد' });
      }

      if (pendingReq.expires_at && Date.parse(pendingReq.expires_at) <= Date.now()) {
        db.prepare("UPDATE account_deletion_requests SET status = 'rejected' WHERE id = ?").run(pendingReq.id);
        return res.status(400).json({ error: 'انتهت صلاحية رمز التحقق؛ يرجى طلب رمز جديد' });
      }

      if (Number(pendingReq.code_attempts || 0) >= 5) {
        db.prepare("UPDATE account_deletion_requests SET status = 'rejected' WHERE id = ?").run(pendingReq.id);
        return res.status(429).json({ error: 'تم تجاوز محاولات الرمز؛ يرجى طلب رمز جديد' });
      }

      const expectedHash = sha256Hex(`${accountType}:${email}:${code}`);
      const aBuf = Buffer.from(expectedHash);
      const bBuf = Buffer.from(pendingReq.verification_code_hash);
      if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
        db.prepare('UPDATE account_deletion_requests SET code_attempts = code_attempts + 1 WHERE id = ?').run(
          pendingReq.id
        );
        return res.status(400).json({ error: 'رمز التحقق غير صحيح' });
      }

      const result = await executePermanentAccountDeletion({
        accountType,
        userId: String(row.id),
        reason: pendingReq.reason || '',
        source: 'web_public_code',
        req,
        res,
        existingRequestId: pendingReq.id,
        deps,
      });

      if (!result.ok) {
        return res.status(result.status).json({ error: result.error, blockers: result.blockers || [] });
      }

      return res.json({
        ok: true,
        message: 'تم حذف حسابك وبياناتك الشخصية نهائيًا بنجاح.',
        reference_code: pendingReq.reference_code,
        deleted_at: result.deleted_at,
      });
    } catch (err) {
      console.error('[AccountDeletion] confirm-code error:', err);
      return res.status(500).json({ error: 'تعذر تأكيد الحذف حاليًا، يرجى المحاولة لاحقًا.' });
    }
  });

  // 7. Admin audit list of anonymized account deletion records
  app.get('/api/admin/account-deletion-requests', requireAuth, (req: Request, res: Response) => {
    if (!isAdminAuth(req.auth)) {
      return res.status(403).json({ error: 'غير مصرح بالوصول إلى سجل طلبات حذف الحساب' });
    }
    const rows = db
      .prepare(
        `SELECT id, reference_code, account_type, identifier_masked, reason, source, status, requested_at, completed_at, summary_json
         FROM account_deletion_requests
         ORDER BY requested_at DESC
         LIMIT 200`
      )
      .all();
    return res.json({ ok: true, requests: rows });
  });
}
