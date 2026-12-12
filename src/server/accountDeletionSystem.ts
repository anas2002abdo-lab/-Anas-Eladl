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
  validateAuthConfiguration,
} from './auth.ts';
import {
  deleteCloudStorageObjects,
  deleteFirebaseAuthUserGuaranteed,
  extractCloudStorageTarget,
  verifyGoogleAccessToken,
  verifyGoogleOrFirebaseToken,
  type CloudStorageDeletionResult,
  type CloudStorageObjectTarget,
  type FirebaseAuthDeletionResult,
} from './pushService.ts';

export type DeletableAccountType = 'customer' | 'merchant' | 'captain';

export const ACCOUNT_DELETION_RETENTION_POLICY = {
  pending_verification_days: 7,
  ip_and_reason_days: 90,
  audit_record_days: 180,
  financial_records_years: 5,
  ip_hash_purpose_ar:
    'يُحفظ تجزئة غير قابلة للعكس (HMAC-SHA256) لعنوان IP لمدة 90 يومًا فقط لمنع إساءة الاستخدام والتحقيق الأمني، ثم تُحذف تلقائيًا.',
  audit_record_purpose_ar:
    'يُحفظ سجل امتثال مجهول الهوية (برقم المرجع فقط) لمدة 180 يومًا لإثبات تنفيذ الحذف وفق متطلبات Google Play، ثم يُحذف تلقائيًا.',
  financial_records_purpose_ar:
    'تُحفظ سجلات الطلبات والفواتير والتسويات المالية فقط لمدة تصل إلى 5 سنوات بصورة مجهولة الهوية للامتثال القانوني والضريبي.',
} as const;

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

interface PendingExternalCleanupState {
  attempts: number;
  last_attempt_at: string;
  next_retry_at: string;
  firebase_auth_pending: boolean;
  cloud_storage_pending: boolean;
  last_error?: string;
  encrypted_payload?: string;
}

interface ExternalRetryPayload {
  firebase_uid?: string | null;
  email?: string | null;
  storage_targets?: CloudStorageObjectTarget[];
}

export interface DeletionExecutionSummary {
  account_type: DeletableAccountType;
  sessions_revoked: number;
  push_tokens_deleted: number;
  notifications_deleted: number;
  personal_records_deleted: Record<string, number>;
  legal_records_anonymized: Record<string, number>;
  local_files_removed: number;
  cloud_storage_cleanup: CloudStorageDeletionResult;
  firebase_auth_cleanup: FirebaseAuthDeletionResult;
  external_cleanup_pending: boolean;
  retention_policy: {
    ip_and_reason_days: number;
    audit_record_days: number;
    financial_records_years: number;
  };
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

// Lightweight per-IP rate limiter for public deletion endpoints (in-memory only; never persisted raw)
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

function deriveDeletionKey(purpose: string): Buffer {
  const { refreshSecret } = validateAuthConfiguration();
  return crypto.createHash('sha256').update(`otlobha-account-deletion:${purpose}:${refreshSecret}`).digest();
}

export function hashIpForAudit(rawIp: string): string | null {
  const clean = String(rawIp || '').trim();
  if (!clean) return null;
  const mac = crypto.createHmac('sha256', deriveDeletionKey('ip-audit-v1')).update(clean).digest('hex').slice(0, 24);
  return `ip_hash:${mac}`;
}

function encryptRetryPayload(payload: ExternalRetryPayload): string {
  const key = deriveDeletionKey('external-retry-aes256gcm-v1');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptRetryPayload(token: string): ExternalRetryPayload | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const key = deriveDeletionKey('external-retry-aes256gcm-v1');
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as ExternalRetryPayload;
  } catch {
    return null;
  }
}

function computeNextRetryIso(attemptCount: number): string {
  const backoffMinutes = [1, 5, 15, 60, 360];
  const idx = Math.min(Math.max(attemptCount - 1, 0), backoffMinutes.length - 1);
  return new Date(Date.now() + backoffMinutes[idx] * 60_000).toISOString();
}

function computeRetentionExpiryIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60_000).toISOString();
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

function collectUserOwnedAsset(
  urlOrPath: unknown,
  localSet: Set<string>,
  cloudMap: Map<string, CloudStorageObjectTarget>
): void {
  const raw = String(urlOrPath || '').trim();
  if (!raw || raw.startsWith('data:')) return;
  if (raw.startsWith('/uploads/')) {
    collectSafeUploadFile(raw, localSet);
    return;
  }
  const cloudTarget = extractCloudStorageTarget(raw);
  if (cloudTarget) {
    cloudMap.set(`${cloudTarget.bucket}/${cloudTarget.objectPath}`, cloudTarget);
  }
}

function collectUserOwnedAssetsFromJson(
  rawJson: unknown,
  localSet: Set<string>,
  cloudMap: Map<string, CloudStorageObjectTarget>
): void {
  const text = String(rawJson || '').trim();
  if (!text) return;
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string') {
          collectUserOwnedAsset(item, localSet, cloudMap);
        } else if (item && typeof item === 'object' && typeof (item as { url?: unknown }).url === 'string') {
          collectUserOwnedAsset((item as { url: string }).url, localSet, cloudMap);
        }
      }
    }
  } catch {
    // ignore malformed JSON
  }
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

function sanitizeSummaryForApi(rawSummaryJson: unknown): Record<string, unknown> | null {
  if (!rawSummaryJson) return null;
  try {
    const parsed =
      typeof rawSummaryJson === 'string'
        ? (JSON.parse(rawSummaryJson) as Record<string, unknown>)
        : (rawSummaryJson as Record<string, unknown>);
    if (parsed && typeof parsed === 'object' && parsed.pending_external_cleanup && typeof parsed.pending_external_cleanup === 'object') {
      const { encrypted_payload: _redacted, ...safePending } = parsed.pending_external_cleanup as Record<string, unknown>;
      return { ...parsed, pending_external_cleanup: safePending };
    }
    return parsed;
  } catch {
    return null;
  }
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
  | {
      ok: true;
      status: 'completed' | 'pending_external_cleanup';
      external_cleanup_pending: boolean;
      reference_code: string;
      deleted_at: string;
      summary: DeletionExecutionSummary;
    }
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
  const cloudStorageTargets = new Map<string, CloudStorageObjectTarget>();
  const requestRecordId = existingRequestId || uid('adel');
  let referenceCode = generateReferenceCode();
  if (existingRequestId) {
    const existingRow = db
      .prepare('SELECT reference_code FROM account_deletion_requests WHERE id = ?')
      .get(existingRequestId) as { reference_code?: string } | undefined;
    if (existingRow?.reference_code) {
      referenceCode = existingRow.reference_code;
    }
  }
  const deletedAtIso = new Date().toISOString();
  const ipHash = hashIpForAudit(getClientIp(req));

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
      // Collect any uploaded proof/prescription files on customer orders & order_stores before scrubbing
      const custOrders = db
        .prepare(
          `SELECT id, prescription_image_url, payment_proof_image_url FROM orders WHERE customer_id = ?`
        )
        .all(userId) as Array<{ id: string; prescription_image_url?: string; payment_proof_image_url?: string }>;
      for (const ord of custOrders) {
        collectUserOwnedAsset(ord.prescription_image_url, localUploadsToRemove, cloudStorageTargets);
        collectUserOwnedAsset(ord.payment_proof_image_url, localUploadsToRemove, cloudStorageTargets);
      }

      if (custOrders.length > 0) {
        const orderPlaceholders = custOrders.map(() => '?').join(',');
        const orderIds = custOrders.map((o) => o.id);

        const ordStores = db
          .prepare(`SELECT prescription_image_url FROM order_stores WHERE order_id IN (${orderPlaceholders})`)
          .all(...orderIds) as Array<{ prescription_image_url?: string }>;
        for (const os of ordStores) {
          collectUserOwnedAsset(os.prescription_image_url, localUploadsToRemove, cloudStorageTargets);
        }
        legalAnonymized.order_stores = db
          .prepare(
            `UPDATE order_stores
             SET prescription_image_url = NULL,
                 free_order_text = NULL
             WHERE order_id IN (${orderPlaceholders})`
          )
          .run(...orderIds).changes;

        // Collect non-proof customer chat images before scrubbing personal chat content
        const nonProofOrderChatImgs = db
          .prepare(
            `SELECT image_url FROM order_chat_messages
             WHERE sender_role = 'customer'
               AND COALESCE(is_delivery_proof, 0) = 0
               AND COALESCE(image_url, '') != ''
               AND order_id IN (${orderPlaceholders})`
          )
          .all(...orderIds) as Array<{ image_url?: string }>;
        for (const msg of nonProofOrderChatImgs) {
          collectUserOwnedAsset(msg.image_url, localUploadsToRemove, cloudStorageTargets);
        }

        // Scrub non-proof customer chat messages (content + attachment), while preserving legal delivery proofs (only anonymizing sender_name)
        const scrubbedChatCount = db
          .prepare(
            `UPDATE order_chat_messages
             SET sender_name = 'عميل محذوف',
                 message_text = '[تم حذف محتوى الرسالة بناءً على طلب حذف الحساب]',
                 image_url = NULL
             WHERE sender_role = 'customer'
               AND COALESCE(is_delivery_proof, 0) = 0
               AND order_id IN (${orderPlaceholders})`
          )
          .run(...orderIds).changes;

        const proofChatCount = db
          .prepare(
            `UPDATE order_chat_messages
             SET sender_name = 'عميل محذوف'
             WHERE sender_role = 'customer'
               AND COALESCE(is_delivery_proof, 0) = 1
               AND order_id IN (${orderPlaceholders})`
          )
          .run(...orderIds).changes;

        legalAnonymized.order_chat_messages = scrubbedChatCount + proofChatCount;
      }

      // Anonymize legally retained order records (financial totals & timestamps remain intact)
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
               payment_proof_image_url = '',
               free_order_text = NULL,
               substitution_note = NULL,
               pharmacist_notes = NULL
           WHERE customer_id = ?`
        )
        .run(userId).changes;

      const custTrips = db
        .prepare('SELECT id FROM trips WHERE customer_id = ?')
        .all(userId) as Array<{ id: string }>;

      // Complete PII & location anonymization on trips (retaining financial/operational columns only)
      legalAnonymized.trips = db
        .prepare(
          `UPDATE trips
           SET customer_id = NULL,
               customer_name = 'عميل محذوف',
               customer_phone = '',
               pickup_address = '',
               dropoff_address = '',
               pickup_lat = NULL,
               pickup_lng = NULL,
               dropoff_lat = NULL,
               dropoff_lng = NULL,
               waypoint_address = NULL,
               waypoint_lat = NULL,
               waypoint_lng = NULL,
               route_polyline_json = NULL,
               start_otp_hash = NULL,
               start_otp_plain_masked = NULL,
               share_token = NULL,
               cancellation_reason = NULL
           WHERE customer_id = ?`
        )
        .run(userId).changes;

      if (custTrips.length > 0) {
        const tripIds = custTrips.map((t) => t.id);
        const tripPlaceholders = tripIds.map(() => '?').join(',');
        const disputedRows = db
          .prepare(`SELECT DISTINCT trip_id FROM ride_disputes WHERE trip_id IN (${tripPlaceholders})`)
          .all(...tripIds) as Array<{ trip_id: string }>;
        const disputedSet = new Set(disputedRows.map((d) => d.trip_id));
        const disputedTripIds = tripIds.filter((id) => disputedSet.has(id));
        const nonDisputedTripIds = tripIds.filter((id) => !disputedSet.has(id));

        // On non-disputed trips: collect attachments & delete customer's personal chat messages
        if (nonDisputedTripIds.length > 0) {
          const ndPlaceholders = nonDisputedTripIds.map(() => '?').join(',');
          const tripImgs = db
            .prepare(
              `SELECT image_url FROM trip_chat_messages
               WHERE sender_role = 'customer'
                 AND COALESCE(image_url, '') != ''
                 AND trip_id IN (${ndPlaceholders})`
            )
            .all(...nonDisputedTripIds) as Array<{ image_url?: string }>;
          for (const m of tripImgs) {
            collectUserOwnedAsset(m.image_url, localUploadsToRemove, cloudStorageTargets);
          }
          personalDeleted.trip_chat_messages = db
            .prepare(
              `DELETE FROM trip_chat_messages
               WHERE sender_role = 'customer'
                 AND trip_id IN (${ndPlaceholders})`
            )
            .run(...nonDisputedTripIds).changes;
        }

        // On disputed trips: preserve dispute trail legally while anonymizing sender identity
        if (disputedTripIds.length > 0) {
          const dPlaceholders = disputedTripIds.map(() => '?').join(',');
          legalAnonymized.trip_chat_messages = db
            .prepare(
              `UPDATE trip_chat_messages
               SET sender_name = 'عميل محذوف'
               WHERE sender_role = 'customer'
                 AND trip_id IN (${dPlaceholders})`
            )
            .run(...disputedTripIds).changes;
        }
      }

      // Complete PII, address & OTP anonymization on parcel deliveries (retaining financial totals/status)
      legalAnonymized.deliveries = db
        .prepare(
          `UPDATE deliveries
           SET customer_id = NULL,
               sender_name = 'عميل محذوف',
               sender_phone = '',
               receiver_phone = '',
               pickup_address = '',
               dropoff_address = '',
               delivery_otp = ''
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
           SET actor_id = ?, actor_name = 'عميل محذوف', lat = NULL, lng = NULL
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

      if (accountRow.full_name) {
        legalAnonymized.complaints = db
          .prepare(
            `UPDATE complaints
             SET complainant_name = 'عميل محذوف'
             WHERE complainant_name = ?`
          )
          .run(String(accountRow.full_name)).changes;
      }

      // Permanently delete personal & non-financial customer records + collect review/listing attachments
      personalDeleted.store_follows = db
        .prepare('DELETE FROM store_follows WHERE customer_id = ?')
        .run(userId).changes;

      personalDeleted.store_notification_throttle = db
        .prepare('DELETE FROM store_notification_throttle WHERE customer_id = ?')
        .run(userId).changes;

      personalDeleted.store_reviews = db
        .prepare('DELETE FROM store_reviews WHERE customer_id = ?')
        .run(userId).changes;

      const custReviewImgs = db
        .prepare('SELECT image_urls_json FROM product_reviews WHERE customer_id = ?')
        .all(userId) as Array<{ image_urls_json?: string }>;
      for (const rev of custReviewImgs) {
        collectUserOwnedAssetsFromJson(rev.image_urls_json, localUploadsToRemove, cloudStorageTargets);
      }
      personalDeleted.product_reviews = db
        .prepare('DELETE FROM product_reviews WHERE customer_id = ?')
        .run(userId).changes;

      personalDeleted.review_reports = db
        .prepare("DELETE FROM review_reports WHERE reporter_id = ? AND reporter_role = 'customer'")
        .run(userId).changes;

      const matchingTickets = db
        .prepare(
          `SELECT id FROM support_tickets
           WHERE customer_id = ?
              OR (? != '' AND LOWER(COALESCE(customer_email, '')) = ?)
              OR (? != '' AND customer_phone = ?)`
        )
        .all(userId, rawEmail, rawEmail, rawPhone, rawPhone) as Array<{ id: string }>;
      if (matchingTickets.length > 0) {
        const ticketIds = matchingTickets.map((t) => t.id);
        const ticketPlaceholders = ticketIds.map(() => '?').join(',');
        personalDeleted.support_messages = db
          .prepare(`DELETE FROM support_messages WHERE ticket_id IN (${ticketPlaceholders})`)
          .run(...ticketIds).changes;
        personalDeleted.support_tickets = db
          .prepare(`DELETE FROM support_tickets WHERE id IN (${ticketPlaceholders})`)
          .run(...ticketIds).changes;
      } else {
        personalDeleted.support_messages = 0;
        personalDeleted.support_tickets = 0;
      }

      const listings = db
        .prepare('SELECT image_url FROM market_listings WHERE seller_id = ?')
        .all(userId) as Array<{ image_url?: string }>;
      for (const l of listings) {
        collectUserOwnedAsset(l.image_url, localUploadsToRemove, cloudStorageTargets);
      }
      personalDeleted.market_listings = db
        .prepare('DELETE FROM market_listings WHERE seller_id = ?')
        .run(userId).changes;

      personalDeleted.email_action_tokens = db
        .prepare("DELETE FROM email_action_tokens WHERE customer_id = ? OR (LOWER(email) = ? AND ? != '')")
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
      collectUserOwnedAsset(accountRow.image_url, localUploadsToRemove, cloudStorageTargets);
      collectUserOwnedAsset(accountRow.cover_image_url, localUploadsToRemove, cloudStorageTargets);
      collectUserOwnedAsset(accountRow.license_doc_url, localUploadsToRemove, cloudStorageTargets);

      const merchantProducts = db
        .prepare('SELECT id, image_url FROM products WHERE merchant_id = ?')
        .all(userId) as Array<{ id: string; image_url?: string }>;
      for (const p of merchantProducts) {
        collectUserOwnedAsset(p.image_url, localUploadsToRemove, cloudStorageTargets);
      }

      // Collect & scrub merchant's non-proof order chat messages while preserving legal delivery proofs
      const merchantOrders = db
        .prepare('SELECT id FROM orders WHERE merchant_id = ?')
        .all(userId) as Array<{ id: string }>;
      if (merchantOrders.length > 0) {
        const orderIds = merchantOrders.map((o) => o.id);
        const orderPlaceholders = orderIds.map(() => '?').join(',');
        const nonProofMerchantImgs = db
          .prepare(
            `SELECT image_url FROM order_chat_messages
             WHERE sender_role = 'merchant'
               AND COALESCE(is_delivery_proof, 0) = 0
               AND COALESCE(image_url, '') != ''
               AND order_id IN (${orderPlaceholders})`
          )
          .all(...orderIds) as Array<{ image_url?: string }>;
        for (const msg of nonProofMerchantImgs) {
          collectUserOwnedAsset(msg.image_url, localUploadsToRemove, cloudStorageTargets);
        }
        const scrubbedMerchantChat = db
          .prepare(
            `UPDATE order_chat_messages
             SET sender_name = 'متجر محذوف',
                 message_text = '[تم حذف محتوى الرسالة بناءً على طلب حذف الحساب]',
                 image_url = NULL
             WHERE sender_role = 'merchant'
               AND COALESCE(is_delivery_proof, 0) = 0
               AND order_id IN (${orderPlaceholders})`
          )
          .run(...orderIds).changes;
        const proofMerchantChat = db
          .prepare(
            `UPDATE order_chat_messages
             SET sender_name = 'متجر محذوف'
             WHERE sender_role = 'merchant'
               AND COALESCE(is_delivery_proof, 0) = 1
               AND order_id IN (${orderPlaceholders})`
          )
          .run(...orderIds).changes;
        legalAnonymized.order_chat_messages = scrubbedMerchantChat + proofMerchantChat;
      }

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

        legalAnonymized.complaints = db
          .prepare(
            `UPDATE complaints
             SET complainant_name = 'متجر محذوف'
             WHERE complainant_name = ?`
          )
          .run(String(accountRow.business_name_ar)).changes;
      }

      // Delete merchant personal/storefront/onboarding data + explicit onboarding documents & history
      personalDeleted.merchant_staff_members = db
        .prepare('DELETE FROM merchant_staff_members WHERE merchant_id = ?')
        .run(userId).changes;

      const onboardingApps = db
        .prepare(
          `SELECT id FROM merchant_onboarding_applications
           WHERE linked_merchant_id = ?
              OR (? != '' AND LOWER(COALESCE(email, '')) = ?)`
        )
        .all(userId, rawEmail, rawEmail) as Array<{ id: string }>;
      if (onboardingApps.length > 0) {
        const appIds = onboardingApps.map((a) => a.id);
        const appPlaceholders = appIds.map(() => '?').join(',');
        const onbDocs = db
          .prepare(
            `SELECT data_url FROM merchant_onboarding_documents WHERE application_id IN (${appPlaceholders})`
          )
          .all(...appIds) as Array<{ data_url?: string }>;
        for (const doc of onbDocs) {
          collectUserOwnedAsset(doc.data_url, localUploadsToRemove, cloudStorageTargets);
        }
        personalDeleted.merchant_onboarding_documents = db
          .prepare(`DELETE FROM merchant_onboarding_documents WHERE application_id IN (${appPlaceholders})`)
          .run(...appIds).changes;
        personalDeleted.merchant_onboarding_history = db
          .prepare(`DELETE FROM merchant_onboarding_history WHERE application_id IN (${appPlaceholders})`)
          .run(...appIds).changes;
        personalDeleted.merchant_onboarding_applications = db
          .prepare(`DELETE FROM merchant_onboarding_applications WHERE id IN (${appPlaceholders})`)
          .run(...appIds).changes;
      } else {
        personalDeleted.merchant_onboarding_documents = 0;
        personalDeleted.merchant_onboarding_history = 0;
        personalDeleted.merchant_onboarding_applications = 0;
      }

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

      const merchantReviewImgs = db
        .prepare('SELECT image_urls_json FROM product_reviews WHERE merchant_id = ?')
        .all(userId) as Array<{ image_urls_json?: string }>;
      for (const rev of merchantReviewImgs) {
        collectUserOwnedAssetsFromJson(rev.image_urls_json, localUploadsToRemove, cloudStorageTargets);
      }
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
      collectUserOwnedAsset(accountRow.avatar_url, localUploadsToRemove, cloudStorageTargets);
      const capDocs = db
        .prepare('SELECT image_url FROM captain_documents WHERE captain_id = ?')
        .all(userId) as Array<{ image_url?: string }>;
      for (const d of capDocs) {
        collectUserOwnedAsset(d.image_url, localUploadsToRemove, cloudStorageTargets);
      }

      // Scrub captain non-proof order chat messages while preserving legal delivery proofs
      const capOrders = db
        .prepare('SELECT id FROM orders WHERE captain_id = ?')
        .all(userId) as Array<{ id: string }>;
      if (capOrders.length > 0) {
        const orderIds = capOrders.map((o) => o.id);
        const orderPlaceholders = orderIds.map(() => '?').join(',');
        const nonProofCapImgs = db
          .prepare(
            `SELECT image_url FROM order_chat_messages
             WHERE sender_role = 'captain'
               AND COALESCE(is_delivery_proof, 0) = 0
               AND COALESCE(image_url, '') != ''
               AND order_id IN (${orderPlaceholders})`
          )
          .all(...orderIds) as Array<{ image_url?: string }>;
        for (const msg of nonProofCapImgs) {
          collectUserOwnedAsset(msg.image_url, localUploadsToRemove, cloudStorageTargets);
        }
        const scrubbedCapChat = db
          .prepare(
            `UPDATE order_chat_messages
             SET sender_name = 'مندوب محذوف',
                 message_text = '[تم حذف محتوى الرسالة بناءً على طلب حذف الحساب]',
                 image_url = NULL
             WHERE sender_role = 'captain'
               AND COALESCE(is_delivery_proof, 0) = 0
               AND order_id IN (${orderPlaceholders})`
          )
          .run(...orderIds).changes;
        const proofCapChat = db
          .prepare(
            `UPDATE order_chat_messages
             SET sender_name = 'مندوب محذوف'
             WHERE sender_role = 'captain'
               AND COALESCE(is_delivery_proof, 0) = 1
               AND order_id IN (${orderPlaceholders})`
          )
          .run(...orderIds).changes;
        legalAnonymized.order_chat_messages = scrubbedCapChat + proofCapChat;
      }

      const capTrips = db
        .prepare('SELECT id FROM trips WHERE captain_id = ?')
        .all(userId) as Array<{ id: string }>;
      if (capTrips.length > 0) {
        const tripIds = capTrips.map((t) => t.id);
        const tripPlaceholders = tripIds.map(() => '?').join(',');
        const disputedRows = db
          .prepare(`SELECT DISTINCT trip_id FROM ride_disputes WHERE trip_id IN (${tripPlaceholders})`)
          .all(...tripIds) as Array<{ trip_id: string }>;
        const disputedSet = new Set(disputedRows.map((d) => d.trip_id));
        const disputedTripIds = tripIds.filter((id) => disputedSet.has(id));
        const nonDisputedTripIds = tripIds.filter((id) => !disputedSet.has(id));

        if (nonDisputedTripIds.length > 0) {
          const ndPlaceholders = nonDisputedTripIds.map(() => '?').join(',');
          const capTripImgs = db
            .prepare(
              `SELECT image_url FROM trip_chat_messages
               WHERE sender_role = 'captain'
                 AND COALESCE(image_url, '') != ''
                 AND trip_id IN (${ndPlaceholders})`
            )
            .all(...nonDisputedTripIds) as Array<{ image_url?: string }>;
          for (const m of capTripImgs) {
            collectUserOwnedAsset(m.image_url, localUploadsToRemove, cloudStorageTargets);
          }
          personalDeleted.trip_chat_messages = db
            .prepare(
              `DELETE FROM trip_chat_messages
               WHERE sender_role = 'captain'
                 AND trip_id IN (${ndPlaceholders})`
            )
            .run(...nonDisputedTripIds).changes;
        }
        if (disputedTripIds.length > 0) {
          const dPlaceholders = disputedTripIds.map(() => '?').join(',');
          legalAnonymized.trip_chat_messages = db
            .prepare(
              `UPDATE trip_chat_messages
               SET sender_name = 'مندوب محذوف'
               WHERE sender_role = 'captain'
                 AND trip_id IN (${dPlaceholders})`
            )
            .run(...disputedTripIds).changes;
        }
      }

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
               captain_phone = '',
               start_otp_hash = NULL,
               start_otp_plain_masked = NULL,
               share_token = NULL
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
               captain_name = 'مندوب محذوف',
               delivery_otp = ''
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
           SET actor_id = ?, actor_name = 'مندوب محذوف', lat = NULL, lng = NULL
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

        legalAnonymized.complaints = db
          .prepare(
            `UPDATE complaints
             SET complainant_name = 'مندوب محذوف'
             WHERE complainant_name = ?`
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

      // Permanently delete the captain account row (financial totals stay in trips/orders/ledger_entries/settlements)
      personalDeleted.captain_account = db
        .prepare('DELETE FROM captains WHERE id = ?')
        .run(userId).changes;
    }

    // Record initial state as pending_external_cleanup until external Firebase Auth & Cloud Storage checks finish
    const initialSummary = {
      account_type: accountType,
      sessions_revoked: sessionsRevoked,
      push_tokens_deleted: pushTokensDeleted,
      notifications_deleted: notificationsDeleted,
      personal_records_deleted: personalDeleted,
      legal_records_anonymized: legalAnonymized,
      retention_policy: {
        ip_and_reason_days: ACCOUNT_DELETION_RETENTION_POLICY.ip_and_reason_days,
        audit_record_days: ACCOUNT_DELETION_RETENTION_POLICY.audit_record_days,
        financial_records_years: ACCOUNT_DELETION_RETENTION_POLICY.financial_records_years,
      },
    };

    if (existingRequestId) {
      db.prepare(
        `UPDATE account_deletion_requests
         SET status = 'pending_external_cleanup',
             user_id = NULL,
             completed_at = NULL,
             expires_at = NULL,
             verification_code_hash = NULL,
             ip_address = COALESCE(?, ip_address),
             reason = COALESCE(NULLIF(?, ''), reason),
             summary_json = ?
         WHERE id = ?`
      ).run(ipHash, cleanReason, JSON.stringify(initialSummary), existingRequestId);
    } else {
      db.prepare(
        `INSERT INTO account_deletion_requests
          (id, reference_code, account_type, user_id, identifier_masked, reason, source, status, completed_at, expires_at, ip_address, summary_json)
         VALUES (?, ?, ?, NULL, ?, ?, ?, 'pending_external_cleanup', NULL, NULL, ?, ?)`
      ).run(
        requestRecordId,
        referenceCode,
        accountType,
        maskedId,
        cleanReason || null,
        source,
        ipHash,
        JSON.stringify(initialSummary)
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

  // Execute external Cloud/Firebase Storage & Firebase Auth cleanup with strict failure tracking
  const cloudTargetsList = Array.from(cloudStorageTargets.values());
  const [firebaseCleanup, cloudStorageCleanup] = await Promise.all([
    deleteFirebaseAuthUserGuaranteed({
      uid: rawGoogleUid || null,
      email: rawEmail || null,
    }),
    deleteCloudStorageObjects(cloudTargetsList),
  ]);

  const firebasePending = firebaseCleanup.status === 'failed';
  const cloudStoragePending = cloudStorageCleanup.status === 'failed';
  const externalCleanupPending = firebasePending || cloudStoragePending;
  const finalStatus: 'completed' | 'pending_external_cleanup' = externalCleanupPending
    ? 'pending_external_cleanup'
    : 'completed';

  const summary: DeletionExecutionSummary = {
    account_type: accountType,
    sessions_revoked: sessionsRevoked,
    push_tokens_deleted: pushTokensDeleted,
    notifications_deleted: notificationsDeleted,
    personal_records_deleted: personalDeleted,
    legal_records_anonymized: legalAnonymized,
    local_files_removed: localFilesRemoved,
    cloud_storage_cleanup: cloudStorageCleanup,
    firebase_auth_cleanup: firebaseCleanup,
    external_cleanup_pending: externalCleanupPending,
    retention_policy: {
      ip_and_reason_days: ACCOUNT_DELETION_RETENTION_POLICY.ip_and_reason_days,
      audit_record_days: ACCOUNT_DELETION_RETENTION_POLICY.audit_record_days,
      financial_records_years: ACCOUNT_DELETION_RETENTION_POLICY.financial_records_years,
    },
  };

  if (externalCleanupPending) {
    const failedCloudTargets: CloudStorageObjectTarget[] = cloudStoragePending
      ? cloudStorageCleanup.failed
          .map((f) => cloudStorageTargets.get(`${f.bucket}/${f.objectPath}`))
          .filter((t): t is CloudStorageObjectTarget => Boolean(t))
      : [];

    const retryPayload: ExternalRetryPayload = {
      firebase_uid: firebasePending ? rawGoogleUid || null : null,
      email: firebasePending ? rawEmail || null : null,
      storage_targets: failedCloudTargets,
    };

    const pendingState: PendingExternalCleanupState = {
      attempts: 1,
      last_attempt_at: new Date().toISOString(),
      next_retry_at: computeNextRetryIso(1),
      firebase_auth_pending: firebasePending,
      cloud_storage_pending: cloudStoragePending,
      last_error: [firebasePending ? firebaseCleanup.reason : null, cloudStoragePending ? cloudStorageCleanup.reason : null]
        .filter(Boolean)
        .join(' | ')
        .slice(0, 300),
      encrypted_payload: encryptRetryPayload(retryPayload),
    };

    db.prepare(
      `UPDATE account_deletion_requests
       SET status = 'pending_external_cleanup',
           completed_at = NULL,
           expires_at = NULL,
           summary_json = ?
       WHERE id = ?`
    ).run(
      JSON.stringify({
        ...summary,
        pending_external_cleanup: pendingState,
      }),
      requestRecordId
    );
  } else {
    const auditExpiresAt = computeRetentionExpiryIso(ACCOUNT_DELETION_RETENTION_POLICY.audit_record_days);
    db.prepare(
      `UPDATE account_deletion_requests
       SET status = 'completed',
           completed_at = datetime('now'),
           expires_at = ?,
           summary_json = ?
       WHERE id = ?`
    ).run(auditExpiresAt, JSON.stringify(summary), requestRecordId);
  }

  if (deps?.syncAfterMutation) {
    try {
      await deps.syncAfterMutation(`account_deletion:${accountType}:${source}`);
    } catch {
      // Non-fatal mirror sync warning
    }
  }

  return {
    ok: true,
    status: finalStatus,
    external_cleanup_pending: externalCleanupPending,
    reference_code: referenceCode,
    deleted_at: deletedAtIso,
    summary,
  };
}

let externalRetryInFlight = false;

export async function processPendingExternalCleanups(
  deps?: AccountDeletionDeps,
  options?: { force?: boolean; limit?: number }
): Promise<{
  checked: number;
  completed: number;
  still_pending: number;
  skipped_not_due: number;
}> {
  if (externalRetryInFlight) {
    return { checked: 0, completed: 0, still_pending: 0, skipped_not_due: 0 };
  }
  externalRetryInFlight = true;
  let checked = 0;
  let completed = 0;
  let stillPending = 0;
  let skippedNotDue = 0;
  let anyMutated = false;

  try {
    const limit = Math.min(Math.max(Number(options?.limit || 25), 1), 100);
    const rows = db
      .prepare(
        `SELECT id, reference_code, account_type, summary_json
         FROM account_deletion_requests
         WHERE status = 'pending_external_cleanup'
         ORDER BY requested_at ASC
         LIMIT ?`
      )
      .all(limit) as Array<{
        id: string;
        reference_code: string;
        account_type: string;
        summary_json: string | null;
      }>;

    const nowMs = Date.now();
    for (const row of rows) {
      let parsedSummary: Record<string, any> = {};
      try {
        parsedSummary = row.summary_json ? JSON.parse(row.summary_json) : {};
      } catch {
        parsedSummary = {};
      }
      const pending = parsedSummary.pending_external_cleanup as PendingExternalCleanupState | undefined;
      if (!pending) {
        continue;
      }
      if (!options?.force && pending.next_retry_at && Date.parse(pending.next_retry_at) > nowMs) {
        skippedNotDue += 1;
        continue;
      }

      checked += 1;
      const payload = pending.encrypted_payload ? decryptRetryPayload(pending.encrypted_payload) : null;
      if (!payload) {
        stillPending += 1;
        const nextAttempts = Number(pending.attempts || 1) + 1;
        parsedSummary.pending_external_cleanup = {
          ...pending,
          attempts: nextAttempts,
          last_attempt_at: new Date().toISOString(),
          next_retry_at: computeNextRetryIso(nextAttempts),
          last_error: 'retry_payload_unavailable_or_key_mismatch',
        };
        db.prepare('UPDATE account_deletion_requests SET summary_json = ? WHERE id = ?').run(
          JSON.stringify(parsedSummary),
          row.id
        );
        anyMutated = true;
        continue;
      }

      let fbRes: FirebaseAuthDeletionResult = parsedSummary.firebase_auth_cleanup || {
        attempted: false,
        deleted: false,
        status: 'not_applicable',
      };
      let storageRes: CloudStorageDeletionResult = parsedSummary.cloud_storage_cleanup || {
        attempted: 0,
        deleted: 0,
        not_found: 0,
        failed: [],
        status: 'not_applicable',
      };

      if (pending.firebase_auth_pending) {
        fbRes = await deleteFirebaseAuthUserGuaranteed({
          uid: payload.firebase_uid || null,
          email: payload.email || null,
        });
      }

      if (pending.cloud_storage_pending) {
        storageRes = await deleteCloudStorageObjects(payload.storage_targets || []);
      }

      const stillFbPending = pending.firebase_auth_pending && fbRes.status === 'failed';
      const stillStoragePending = pending.cloud_storage_pending && storageRes.status === 'failed';

      if (!stillFbPending && !stillStoragePending) {
        const cleanSummary: Record<string, unknown> = {
          ...parsedSummary,
          firebase_auth_cleanup: fbRes,
          cloud_storage_cleanup: storageRes,
          external_cleanup_pending: false,
          external_cleanup_completed_at: new Date().toISOString(),
        };
        delete cleanSummary.pending_external_cleanup;

        const auditExpiresAt = computeRetentionExpiryIso(ACCOUNT_DELETION_RETENTION_POLICY.audit_record_days);
        db.prepare(
          `UPDATE account_deletion_requests
           SET status = 'completed',
               completed_at = datetime('now'),
               expires_at = ?,
               summary_json = ?
           WHERE id = ?`
        ).run(auditExpiresAt, JSON.stringify(cleanSummary), row.id);
        completed += 1;
        anyMutated = true;
      } else {
        const nextAttempts = Number(pending.attempts || 1) + 1;
        const remainingStorageTargets = stillStoragePending
          ? (payload.storage_targets || []).filter((t) =>
              storageRes.failed.some((f) => f.bucket === t.bucket && f.objectPath === t.objectPath)
            )
          : [];
        const updatedPayload: ExternalRetryPayload = {
          firebase_uid: stillFbPending ? payload.firebase_uid || null : null,
          email: stillFbPending ? payload.email || null : null,
          storage_targets: remainingStorageTargets,
        };
        const updatedPending: PendingExternalCleanupState = {
          attempts: nextAttempts,
          last_attempt_at: new Date().toISOString(),
          next_retry_at: computeNextRetryIso(nextAttempts),
          firebase_auth_pending: stillFbPending,
          cloud_storage_pending: stillStoragePending,
          last_error: [stillFbPending ? fbRes.reason : null, stillStoragePending ? storageRes.reason : null]
            .filter(Boolean)
            .join(' | ')
            .slice(0, 300),
          encrypted_payload: encryptRetryPayload(updatedPayload),
        };
        const updatedSummary = {
          ...parsedSummary,
          firebase_auth_cleanup: fbRes,
          cloud_storage_cleanup: storageRes,
          external_cleanup_pending: true,
          pending_external_cleanup: updatedPending,
        };
        db.prepare('UPDATE account_deletion_requests SET summary_json = ? WHERE id = ?').run(
          JSON.stringify(updatedSummary),
          row.id
        );
        stillPending += 1;
        anyMutated = true;
      }
    }

    if (anyMutated && deps?.syncAfterMutation) {
      try {
        await deps.syncAfterMutation('account_deletion:external_retry');
      } catch {
        // Non-fatal mirror sync warning
      }
    }
  } finally {
    externalRetryInFlight = false;
  }

  return { checked, completed, still_pending: stillPending, skipped_not_due: skippedNotDue };
}

export async function purgeExpiredAccountDeletionRecords(
  deps?: AccountDeletionDeps
): Promise<{
  deleted_abandoned_pending: number;
  scrubbed_ip_and_reason: number;
  deleted_expired_completed: number;
}> {
  const nowIso = new Date().toISOString();
  const pendingCutoff = `-${ACCOUNT_DELETION_RETENTION_POLICY.pending_verification_days} days`;
  const ipReasonCutoff = `-${ACCOUNT_DELETION_RETENTION_POLICY.ip_and_reason_days} days`;
  const completedFallbackCutoff = `-${ACCOUNT_DELETION_RETENTION_POLICY.audit_record_days} days`;

  const result = db.transaction(() => {
    // 1. Delete old abandoned/rejected verification requests after 7 days (or expired > 1 day)
    const deletedAbandonedPending = db
      .prepare(
        `DELETE FROM account_deletion_requests
         WHERE status IN ('pending_verification', 'rejected')
           AND (
             requested_at <= datetime('now', ?)
             OR (expires_at IS NOT NULL AND expires_at != '' AND datetime(expires_at) <= datetime('now', '-1 days'))
           )`
      )
      .run(pendingCutoff).changes;

    // 2. Scrub IP hash, optional reason, and masked identifier on completed compliance rows after 90 days
    const scrubbedIpAndReason = db
      .prepare(
        `UPDATE account_deletion_requests
         SET ip_address = NULL,
             reason = NULL,
             identifier_masked = '[منتهي الاحتفاظ]'
         WHERE status = 'completed'
           AND completed_at IS NOT NULL
           AND datetime(completed_at) <= datetime('now', ?)
           AND (ip_address IS NOT NULL OR reason IS NOT NULL OR identifier_masked != '[منتهي الاحتفاظ]')`
      )
      .run(ipReasonCutoff).changes;

    // 3. Delete completed anonymized compliance rows after their 180-day retention period expires
    const deletedExpiredCompleted = db
      .prepare(
        `DELETE FROM account_deletion_requests
         WHERE status = 'completed'
           AND (
             (expires_at IS NOT NULL AND expires_at != '' AND datetime(expires_at) <= datetime(?))
             OR (expires_at IS NULL AND completed_at IS NOT NULL AND datetime(completed_at) <= datetime('now', ?))
           )`
      )
      .run(nowIso, completedFallbackCutoff).changes;

    return {
      deleted_abandoned_pending: deletedAbandonedPending,
      scrubbed_ip_and_reason: scrubbedIpAndReason,
      deleted_expired_completed: deletedExpiredCompleted,
    };
  })();

  const totalChanged =
    result.deleted_abandoned_pending + result.scrubbed_ip_and_reason + result.deleted_expired_completed;
  if (totalChanged > 0 && deps?.syncAfterMutation) {
    try {
      await deps.syncAfterMutation('account_deletion:retention_purge');
    } catch {
      // Non-fatal mirror sync warning
    }
  }

  return result;
}

let maintenanceStarted = false;

export function startAccountDeletionMaintenance(deps: AccountDeletionDeps = {}): void {
  if (maintenanceStarted) return;
  maintenanceStarted = true;

  // Retry pending external Firebase Auth / Cloud Storage cleanups every 10 minutes
  const retryTimer = setInterval(() => {
    processPendingExternalCleanups(deps).catch((err) => {
      console.warn('[AccountDeletion] Scheduled external retry failed:', err instanceof Error ? err.message : err);
    });
  }, 10 * 60_000);
  retryTimer.unref?.();

  // Purge expired account deletion records & scrub 90-day IP/reason metadata every 6 hours
  const purgeTimer = setInterval(() => {
    purgeExpiredAccountDeletionRecords(deps).catch((err) => {
      console.warn('[AccountDeletion] Scheduled retention purge failed:', err instanceof Error ? err.message : err);
    });
  }, 6 * 60 * 60_000);
  purgeTimer.unref?.();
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
            <h3 style="color:#991B1B;margin-top:0;">البيانات التي يتم حذفها نهائيًا</h3>
            <ul>
              <li>سجل الحساب الشخصي (الاسم، البريد الإلكتروني، رقم الهاتف، العنوان، كلمة المرور، وهوية تسجيل الدخول عبر Google / Firebase Auth مع إعادة محاولة آمنة تلقائية عند أي تعذر خارجي).</li>
              <li>جميع جلسات الدخول النشطة ورموز الإشعارات (FCM Push Tokens) والإشعارات الموجهة للحساب.</li>
              <li>المحادثات والمرفقات غير المطلوبة قانونيًا، صور التقييمات، تذاكر ورسائل الدعم الفني، المتابعات، والملفات المرتبطة بالحساب من التخزين المحلي والسحابي (Firebase Storage / GCS).</li>
              <li>عناوين الاستلام والتسليم والإحداثيات والمسارات ورموز التسليم (OTP) من سجلات المشاوير والطرود.</li>
              <li>لحسابات الكابتن/المندوب: جميع مستندات التوثيق وصور البطاقة والرخصة والمركبة وسجل مواقع GPS.</li>
              <li>لحسابات التاجر: بيانات المتجر والمنتجات والأقسام والموظفين ومستندات الانضمام.</li>
            </ul>
          </div>
          <div class="info-box">
            <h3 style="color:#0F172A;margin-top:0;">السجلات المحتفظ بها قانونيًا ومدد الاحتفاظ</h3>
            <ul>
              <li>سجلات الطلبات والفواتير والمشاوير والتسويات المالية وقيود الدفاتر المحاسبية: تُحفظ بصورة مجهولة الهوية حتى <strong>5 سنوات</strong> للامتثال القانوني والضريبي ومنع الاحتيال.</li>
              <li>مرفقات إثبات التسليم وسجلات النزاعات القائمة فقط تُحفظ قانونيًا بعد إزالة الاسم الشخصي منها.</li>
              <li>تجزئة غير قابلة للعكس لعنوان IP وسبب الحذف: تُحفظ لمدة <strong>90 يومًا</strong> فقط لأغراض الأمن ومنع إساءة الاستخدام ثم تُمسح تلقائيًا.</li>
              <li>سجل الامتثال المجهول (برقم المرجع): يُحفظ لمدة <strong>180 يومًا</strong> لإثبات تنفيذ الحذف ثم يُحذف تلقائيًا من النظام.</li>
            </ul>
          </div>
        </div>

        <h3>كيفية حذف الحساب من داخل التطبيقات</h3>
        <ol>
          <li><strong>تطبيق اطلبها (العميل):</strong> افتح «حسابي» أو «الإعدادات» ← اختر «حذف الحساب» ← أكّد هويتك (بكلمة المرور أو Google أو عبارة التأكيد) وأكد الحذف.</li>
          <li><strong>تطبيق اطلبها للتجار:</strong> افتح تبويب «الإعدادات» ← اختر «حذف الحساب نهائيًا» ← أكّد هويتك (بكلمة المرور أو عبارة التأكيد لحسابات Google) وأكد الحذف.</li>
          <li><strong>تطبيق اطلبها كابتن (المندوب):</strong> افتح «الملف الشخصي» أو «الإعدادات» ← اختر «حذف الحساب نهائيًا» ← أكّد هويتك (بكلمة المرور أو عبارة التأكيد لحسابات Google) وأكد الحذف.</li>
        </ol>

        <div class="en-block">
          <h3>Otlobha Account &amp; Data Deletion Policy (Google Play Compliance)</h3>
          <p>This official page allows users of <strong>Otlobha Customer</strong>, <strong>Otlobha Merchant</strong>, and <strong>Otlobha Captain</strong> apps to permanently delete their account and personal data directly from the web or in-app settings.</p>
          <ul>
            <li><strong>Immediately Deleted / Scrubbed Data:</strong> Account profile, credentials, linked Google/Firebase Auth identity (with automatic safe retry if external cleanup fails), active sessions, push tokens, non-legal chats &amp; attachments, support tickets/messages, pickup/dropoff addresses, coordinates, route polylines, delivery/start OTPs, local &amp; cloud storage files (Firebase Storage / GCS), merchant onboarding docs, captain KYC docs, and GPS logs.</li>
            <li><strong>Legally Retained Anonymized Records &amp; Retention Schedule:</strong> Completed financial/order/trip/delivery accounting records &amp; settlements are retained anonymized for up to 5 years for commercial/tax compliance. Non-reversible IP hashes and optional reasons are scrubbed automatically after 90 days, and anonymized compliance receipts are purged automatically after 180 days.</li>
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
              (data.message || 'تم حذف حسابك وبياناتك الشخصية نهائيًا.') + ' رقم المرجع: ' + (data.reference_code || ''),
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
              (data.message || 'تم حذف حسابك وبياناتك الشخصية نهائيًا.') + ' رقم المرجع: ' + (data.reference_code || ''),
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
    const hasGoogleUid = Boolean(String(row.google_uid || '').trim());
    const hasEmail = Boolean(String(row.email || '').trim());
    const authProvider: 'google' | 'email' | 'phone' = hasGoogleUid
      ? 'google'
      : hasEmail
        ? 'email'
        : 'phone';
    const supportsGoogleReauth = hasGoogleUid || (authProvider === 'google' && hasEmail);
    const verificationMethods: string[] = [];
    if (hasPassword) verificationMethods.push('password');
    if (supportsGoogleReauth) verificationMethods.push('google_id_token');
    if (!hasPassword) verificationMethods.push('confirmation_phrase');

    const blockers = checkActiveOperationsBeforeDeletion(accountType, auth.id);

    return res.json({
      ok: true,
      account_type: accountType,
      auth_provider: authProvider,
      has_password: hasPassword,
      requires_password: hasPassword,
      supports_google_reauth: supportsGoogleReauth,
      verification_methods: verificationMethods,
      can_delete: blockers.length === 0,
      blockers,
      public_deletion_url: `${resolvePublicBaseUrl(req)}/account-deletion`,
      retention_policy: ACCOUNT_DELETION_RETENTION_POLICY,
      deleted_data_ar: [
        'البيانات الشخصية وبيانات الدخول (الاسم، البريد الإلكتروني، رقم الهاتف، العنوان، وحساب المصادقة في Firebase / Google).',
        'جميع جلسات الدخول النشطة ورموز إشعارات الجهاز والإشعارات الخاصة بالحساب.',
        'المحادثات والمرفقات غير المطلوبة قانونيًا، وعناوين وإحداثيات ورموز التسليم في المشاوير والطرود، والملفات المخزنة محليًا وسحابيًا.',
        accountType === 'captain'
          ? 'مستندات التوثيق وصور البطاقة والرخصة والمركبة وسجل مواقع GPS.'
          : accountType === 'merchant'
            ? 'ملف المتجر والمنتجات والأقسام وحسابات الموظفين ومستندات الانضمام.'
            : 'المتابعات والتقييمات وصورها وتذاكر ورسائل الدعم الفني وإعلانات سوق اطلبها.',
      ],
      retained_data_ar:
        'تُحفظ سجلات الطلبات والفواتير والتسويات المالية فقط لمدة تصل إلى 5 سنوات وفق المتطلبات القانونية والضريبية بعد إزالة اسمك ورقم هاتفك وبريدك وعنوانك منها بالكامل. وتُحذف تجزئة IP بعد 90 يومًا وسجل امتثال الحذف بعد 180 يومًا تلقائيًا.',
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
        google_id_token?: unknown;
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
      const rawEmail = String(row.email || '').trim().toLowerCase();
      const rawGoogleUid = String(row.google_uid || '').trim();
      const googleIdToken = String(body.google_id_token || '').trim();

      let identityVerified = false;
      if (googleIdToken) {
        const verified =
          (await verifyGoogleOrFirebaseToken(googleIdToken)) ||
          (await verifyGoogleAccessToken(googleIdToken));
        const uidMatched = Boolean(
          verified &&
            rawGoogleUid &&
            (verified.uid === rawGoogleUid || verified.uid === `google_${rawGoogleUid}`)
        );
        const emailMatched = Boolean(
          verified && rawEmail && verified.email === rawEmail && verified.emailVerified
        );
        if (!verified || (!uidMatched && !emailMatched)) {
          return res.status(403).json({
            error: 'تعذر التحقق من هوية Google المرتبطة بهذا الحساب؛ يرجى إعادة المصادقة بحسابك والمحاولة مرة أخرى.',
          });
        }
        identityVerified = true;
      }

      if (!identityVerified) {
        if (storedHash) {
          const rawPassword = String(body.password || '');
          if (!rawPassword) {
            return res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية لتأكيد حذف الحساب' });
          }
          if (!verifyPassword(rawPassword, storedHash)) {
            return res.status(403).json({ error: 'كلمة المرور غير صحيحة' });
          }
        } else {
          // Google/passwordless account without local password: require explicit confirmation phrase
          const phrase = String(body.confirmation_text || '').trim().toLowerCase();
          if (!ACCEPTED_CONFIRM_PHRASES.has(phrase)) {
            return res.status(400).json({
              error: 'يرجى كتابة عبارة «حذف حسابي» أو إعادة المصادقة بحساب Google للتأكيد النهائي قبل الحذف',
            });
          }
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

      const message = result.external_cleanup_pending
        ? 'تم حذف حسابك وبياناتك الشخصية وإلغاء جلساتك من منصة اطلبها، وجارٍ استكمال حذف الهوية/الملفات السحابية الخارجية تلقائيًا عبر آلية إعادة المحاولة الآمنة.'
        : 'تم حذف حسابك وبياناتك الشخصية نهائيًا بنجاح.';

      return res.json({
        ok: true,
        status: result.status,
        external_cleanup_pending: result.external_cleanup_pending,
        message,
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
        status: result.status,
        external_cleanup_pending: result.external_cleanup_pending,
        message: result.external_cleanup_pending
          ? 'تم حذف الحساب وبياناته الشخصية من منصة اطلبها، وجارٍ استكمال التنظيف الخارجي تلقائيًا.'
          : 'تم حذف الحساب وبياناته الشخصية نهائيًا بنجاح.',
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
        hashIpForAudit(getClientIp(req))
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
        status: result.status,
        external_cleanup_pending: result.external_cleanup_pending,
        message: result.external_cleanup_pending
          ? 'تم حذف حسابك وبياناتك الشخصية من منصة اطلبها، وجارٍ استكمال التنظيف الخارجي تلقائيًا.'
          : 'تم حذف حسابك وبياناتك الشخصية نهائيًا بنجاح.',
        reference_code: pendingReq.reference_code,
        deleted_at: result.deleted_at,
      });
    } catch (err) {
      console.error('[AccountDeletion] confirm-code error:', err);
      return res.status(500).json({ error: 'تعذر تأكيد الحذف حاليًا، يرجى المحاولة لاحقًا.' });
    }
  });

  // 7. Admin audit list of anonymized account deletion records (redacting any encrypted retry payload)
  app.get('/api/admin/account-deletion-requests', requireAuth, (req: Request, res: Response) => {
    if (!isAdminAuth(req.auth)) {
      return res.status(403).json({ error: 'غير مصرح بالوصول إلى سجل طلبات حذف الحساب' });
    }
    const rows = db
      .prepare(
        `SELECT id, reference_code, account_type, identifier_masked, reason, source, status, requested_at, completed_at, expires_at, summary_json
         FROM account_deletion_requests
         ORDER BY requested_at DESC
         LIMIT 200`
      )
      .all() as Array<Record<string, unknown>>;
    const sanitized = rows.map((r) => ({
      ...r,
      summary_json: sanitizeSummaryForApi(r.summary_json),
    }));
    return res.json({
      ok: true,
      retention_policy: ACCOUNT_DELETION_RETENTION_POLICY,
      requests: sanitized,
    });
  });

  // 8. Admin trigger to retry pending external Firebase Auth / Cloud Storage cleanups
  app.post('/api/admin/account-deletion-requests/retry-pending', requireAuth, async (req: Request, res: Response) => {
    if (!isAdminAuth(req.auth)) {
      return res.status(403).json({ error: 'غير مصرح بهذا الإجراء' });
    }
    const force = req.body?.force === true;
    const result = await processPendingExternalCleanups(deps, { force });
    return res.json({ ok: true, ...result });
  });

  // 9. Admin trigger to purge expired retention records immediately
  app.post('/api/admin/account-deletion-requests/purge-expired', requireAuth, async (req: Request, res: Response) => {
    if (!isAdminAuth(req.auth)) {
      return res.status(403).json({ error: 'غير مصرح بهذا الإجراء' });
    }
    const result = await purgeExpiredAccountDeletionRecords(deps);
    return res.json({ ok: true, ...result });
  });
}
