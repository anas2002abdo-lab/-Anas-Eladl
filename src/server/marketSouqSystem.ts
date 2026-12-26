import type { Express, Request, Response } from 'express';
import { db, postDoubleEntryLedger, recordAuditLog, uid } from './db.ts';
import {
  hasAuthPermission,
  isAdminAuth,
  optionalAuth,
  requireAuth,
  requirePermission,
  type AuthContext,
} from './auth.ts';
import { assertServiceEnabled } from './serviceControl.ts';
import { getCommissionSettings } from './commissionSystem.ts';
import {
  deleteCloudStorageObjects,
  enqueueSystemPushNotification,
  extractCloudStorageTarget,
} from './pushService.ts';
import { deleteObjectStorageUrls } from './objectStorage.ts';
import { syncIfSqliteMutated } from './cloudSqlPersistence.ts';
import { persistInlineImage, publicImageUrl } from './inlineMedia.ts';

// سوق اطلبها (أنس 2026-12-25) — C2C used-goods market, server side.
// Contract: ~/workspace/otlobha-souq/API-CONTRACT.md
// Rules that shape this module:
// - No seller phone / call / WhatsApp ever leaves the server except to
//   market admins (seller_phone is stored for admin use only).
// - A new listing is `pending` and invisible to the public until Ahmed /
//   market admin approves it; approval stamps approved_at + expires_at.
// - No new columns on existing tables (Cloud SQL user has no DDL rights):
//   images/approval/expiry/sold/rejection live in market_listing_extras,
//   and likes/reports/chats/messages/support/settings are new tables
//   registered as OPTIONAL in cloudSqlPersistence — if PostgreSQL refuses
//   CREATE TABLE, they live in local SQLite and sync skips them with a
//   warning instead of failing mutations or hydration.
// - Settings are NOT seeded with a local row: defaults live in code
//   (display_days=14, purge_after_days=7) until an admin saves real ones,
//   so a fresh local row can never be backfilled over the cloud copy.

export const MARKET_DEFAULT_DISPLAY_DAYS = 14;
export const MARKET_DEFAULT_PURGE_AFTER_DAYS = 7;
const MARKET_CONDITIONS = new Set(['used', 'good', 'like_new', 'new']);
const MARKET_ADMIN_PERMISSIONS = ['market.approve', 'market.delete', 'market.disputes'];
const MAX_LISTING_IMAGES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

export function initMarketSouqTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_listing_extras (
      listing_id TEXT PRIMARY KEY,
      images_json TEXT NOT NULL DEFAULT '[]',
      approved_at TEXT,
      expires_at TEXT,
      sold_at TEXT,
      rejection_reason TEXT,
      status_changed_at TEXT,
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS market_settings (
      id TEXT PRIMARY KEY,
      display_days INTEGER NOT NULL DEFAULT 14,
      purge_after_days INTEGER NOT NULL DEFAULT 7,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS market_likes (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_market_likes_unique
      ON market_likes(listing_id, customer_id);
    CREATE INDEX IF NOT EXISTS idx_market_likes_listing ON market_likes(listing_id);
    CREATE TABLE IF NOT EXISTS market_reports (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      reporter_name TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      resolved_by TEXT NOT NULL DEFAULT '',
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_market_reports_listing ON market_reports(listing_id);
    CREATE INDEX IF NOT EXISTS idx_market_reports_status ON market_reports(status, created_at DESC);
    CREATE TABLE IF NOT EXISTS market_chats (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL,
      buyer_id TEXT NOT NULL,
      buyer_name TEXT NOT NULL DEFAULT '',
      seller_id TEXT NOT NULL,
      seller_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_market_chats_unique
      ON market_chats(listing_id, buyer_id);
    CREATE INDEX IF NOT EXISTS idx_market_chats_buyer ON market_chats(buyer_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_market_chats_seller ON market_chats(seller_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS market_chat_messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      sender_role TEXT NOT NULL DEFAULT 'buyer',
      body TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_market_chat_messages_chat
      ON market_chat_messages(chat_id, created_at);
    CREATE TABLE IF NOT EXISTS market_support_messages (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL DEFAULT '',
      sender_role TEXT NOT NULL DEFAULT 'customer',
      sender_id TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      is_read_by_admin INTEGER NOT NULL DEFAULT 0,
      is_read_by_customer INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_market_support_customer
      ON market_support_messages(customer_id, created_at);
  `);
}

// Ahmed works from Gomaa's operations_manager account, but that role never
// carried market.* permissions (only market_moderator did, and the
// delegatable market_management service was never compiled into the role
// row). Add them to the role row; called after Cloud SQL hydration so the
// fix lands on the cloud copy and syncs back up, not just the local cache
// that hydration overwrites. Accounts with custom_permissions_json are
// untouched (their compiled services already decide).
export function ensureMarketManagerRolePermissions(): { changed: boolean } {
  initMarketSouqTables();
  const row = db.prepare("SELECT permissions_json FROM roles WHERE code = 'operations_manager'").get() as
    | { permissions_json: string }
    | undefined;
  if (!row) return { changed: false };
  let perms: string[] = [];
  try {
    const parsed = JSON.parse(String(row.permissions_json || '[]'));
    if (Array.isArray(parsed)) perms = parsed.map(String);
  } catch {
    perms = [];
  }
  if (perms.includes('*')) return { changed: false };
  const missing = MARKET_ADMIN_PERMISSIONS.filter((p) => !perms.includes(p));
  if (missing.length === 0) return { changed: false };
  db.prepare("UPDATE roles SET permissions_json = ? WHERE code = 'operations_manager'").run(
    JSON.stringify([...perms, ...missing])
  );
  return { changed: true };
}

export interface MarketSettings {
  display_days: number;
  purge_after_days: number;
}

export function getMarketSettings(): MarketSettings {
  initMarketSouqTables();
  const row = db.prepare("SELECT display_days, purge_after_days FROM market_settings WHERE id = 'default'").get() as
    | { display_days: number; purge_after_days: number }
    | undefined;
  const clamp = (v: unknown, fallback: number, min: number, max: number) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    display_days: clamp(row?.display_days, MARKET_DEFAULT_DISPLAY_DAYS, 1, 365),
    purge_after_days: clamp(row?.purge_after_days, MARKET_DEFAULT_PURGE_AFTER_DAYS, 0, 365),
  };
}

// ---------- contact-info guard (phone / WhatsApp / external links) ----------

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/**
 * Returns an Arabic rejection message when the text carries an Egyptian
 * mobile number, a WhatsApp reference, or an external link; null when
 * clean. Digits are normalized (Arabic-Indic digits, separators between
 * digits like 0100-123-4567 or 0100 123 4567) before matching so the
 * obvious evasions do not slip through.
 */
export function findMarketContactViolation(rawText: unknown): string | null {
  const text = String(rawText || '');
  if (!text.trim()) return null;
  const normalized = text.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS[d] || d);
  const lower = normalized.toLowerCase();

  if (
    /واتساب|واتس\s*اب|وتساب|whats\s*app|wa\.me|api\.whatsapp/.test(lower)
  ) {
    return 'ممنوع ذكر الواتساب في السوق — التواصل بيكون من محادثة الإعلان جوه اطلبها بس';
  }
  if (
    /https?:\/\/|www\.|\b[a-z0-9][a-z0-9-]*\.(?:com|net|org|io|me|eg|co|info|xyz|site|online|store|app|link|tv|biz|gg|ly)\b/.test(
      lower
    )
  ) {
    return 'ممنوع وضع روابط خارجية في السوق — التواصل بيكون من محادثة الإعلان جوه اطلبها بس';
  }
  // Collapse separators between digits, then look for Egyptian mobiles:
  // 01[0125]xxxxxxxx, optionally with +20 / 0020 / 20 country prefix.
  let collapsed = normalized;
  for (let i = 0; i < 12; i++) {
    const next = collapsed.replace(/(\d)[\s\-()./]+(?=\d)/g, '$1');
    if (next === collapsed) break;
    collapsed = next;
  }
  if (/01[0125]\d{8}/.test(collapsed) || /(?:\+20|0020|20)1[0125]\d{8}/.test(collapsed)) {
    return 'ممنوع كتابة رقم تليفون في السوق — التواصل بيكون من محادثة الإعلان جوه اطلبها بس';
  }
  return null;
}

// ---------- listing rows / mapping ----------

type Row = Record<string, unknown>;

function parseMarketDate(raw: unknown): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  // SQLite datetime('now') is UTC 'YYYY-MM-DD HH:MM:SS'; extras use ISO.
  const iso = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

function getExtras(listingId: string): Row | undefined {
  return db.prepare('SELECT * FROM market_listing_extras WHERE listing_id = ?').get(listingId) as
    | Row
    | undefined;
}

function parseImagesJson(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  } catch {
    // fall through
  }
  return [];
}

function listingImages(listing: Row, extras?: Row): string[] {
  const fromExtras = extras ? parseImagesJson(extras.images_json) : [];
  if (fromExtras.length > 0) return fromExtras;
  const single = String(listing.image_url || '').trim();
  return single ? [single] : [];
}

function upsertExtras(listingId: string, patch: Record<string, unknown>): void {
  const existing = getExtras(listingId);
  const nowIso = new Date().toISOString();
  if (!existing) {
    db.prepare(
      `INSERT INTO market_listing_extras
         (listing_id, images_json, approved_at, expires_at, sold_at, rejection_reason, status_changed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      listingId,
      String(patch.images_json ?? '[]'),
      (patch.approved_at as string | null) ?? null,
      (patch.expires_at as string | null) ?? null,
      (patch.sold_at as string | null) ?? null,
      (patch.rejection_reason as string | null) ?? null,
      (patch.status_changed_at as string | null) ?? null,
      nowIso
    );
    return;
  }
  const cols = ['images_json', 'approved_at', 'expires_at', 'sold_at', 'rejection_reason', 'status_changed_at'];
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const col of cols) {
    if (col in patch) {
      sets.push(`${col} = ?`);
      vals.push(patch[col] ?? null);
    }
  }
  sets.push('updated_at = ?');
  vals.push(nowIso, listingId);
  db.prepare(`UPDATE market_listing_extras SET ${sets.join(', ')} WHERE listing_id = ?`).run(...vals);
}

export function isMarketAdmin(auth: AuthContext | null | undefined): boolean {
  return Boolean(auth) && isAdminAuth(auth) && hasAuthPermission(auth, ...MARKET_ADMIN_PERMISSIONS);
}

export function mapMarketListing(
  listing: Row,
  auth: AuthContext | null | undefined,
  extras?: Row,
  opts?: { summary?: boolean }
): Record<string, unknown> {
  const ex = extras ?? getExtras(String(listing.id));
  const rawImages = listingImages(listing, ex);
  // Speed fix: list payloads carry ONE thumbnail URL + the image count;
  // full images (as cacheable resized URLs, never inline base64) are only
  // served by the detail endpoint. The first image is no longer duplicated
  // in both `images` and `image_url` at full size.
  const thumbUrl = rawImages[0] ? publicImageUrl(rawImages[0], 480) : '';
  const images = opts?.summary
    ? thumbUrl
      ? [thumbUrl]
      : []
    : rawImages.map((u) => publicImageUrl(u, 1200));
  const admin = isMarketAdmin(auth);
  const isMine = Boolean(auth && listing.seller_id && String(listing.seller_id) === auth.id);
  const likesCount = (
    db.prepare('SELECT COUNT(*) AS c FROM market_likes WHERE listing_id = ?').get(String(listing.id)) as {
      c: number;
    }
  ).c;
  const likedByMe = auth
    ? Boolean(
        db
          .prepare('SELECT id FROM market_likes WHERE listing_id = ? AND customer_id = ?')
          .get(String(listing.id), auth.id)
      )
    : false;
  const mapped: Record<string, unknown> = {
    id: listing.id,
    seller_id: listing.seller_id ?? null,
    seller_name: listing.seller_name,
    category_ar: listing.category_ar,
    title: listing.title,
    description: listing.description,
    images,
    image_url: opts?.summary ? thumbUrl : images[0] || '',
    thumb_url: thumbUrl,
    image_count: rawImages.length,
    condition: listing.condition,
    price: Number(listing.price),
    quantity: Number(listing.quantity ?? 1),
    zone_name: listing.zone_name,
    is_negotiable: Boolean(listing.is_negotiable),
    moderation_status: listing.moderation_status,
    rejection_reason: admin || isMine ? (ex?.rejection_reason ?? null) : null,
    likes_count: likesCount,
    liked_by_me: likedByMe,
    reports_count: Number(listing.reports_count ?? 0),
    created_at: listing.created_at,
    approved_at: ex?.approved_at ?? null,
    expires_at: ex?.expires_at ?? null,
    sold_at: ex?.sold_at ?? null,
    is_mine: isMine,
  };
  if (admin) {
    // The one place seller_phone may leave the server.
    mapped.seller_phone = listing.seller_phone;
    mapped.escrow_held_amount = Number(listing.escrow_held_amount ?? 0);
  }
  return mapped;
}

function mapMarketListings(
  rows: Row[],
  auth: AuthContext | null | undefined,
  opts?: { summary?: boolean }
): Array<Record<string, unknown>> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => String(r.id));
  const placeholders = ids.map(() => '?').join(', ');
  const extrasRows = db
    .prepare(`SELECT * FROM market_listing_extras WHERE listing_id IN (${placeholders})`)
    .all(...ids) as Row[];
  const extrasById = new Map(extrasRows.map((e) => [String(e.listing_id), e]));
  return rows.map((r) => mapMarketListing(r, auth, extrasById.get(String(r.id)), opts));
}

// ---------- notifications ----------

function notifyMarketAdmins(titleAr: string, bodyAr: string, listingId?: string): void {
  enqueueSystemPushNotification({
    targetApp: 'admin',
    category: 'operational',
    titleAr,
    bodyAr,
    deepLink: 'market',
    extraData: { deep_link: 'market', ...(listingId ? { listing_id: listingId } : {}) },
    sentBy: 'سوق اطلبها',
  });
}

function notifyMarketCustomer(
  customerId: string,
  titleAr: string,
  bodyAr: string,
  extra: Record<string, string> = {}
): void {
  if (!customerId) return;
  enqueueSystemPushNotification({
    targetApp: 'customer',
    recipientId: customerId,
    category: 'operational',
    titleAr,
    bodyAr,
    deepLink: 'market',
    extraData: { deep_link: 'market', ...extra },
    sentBy: 'سوق اطلبها',
  });
}

// ---------- deletion (listing + attachments + its images) ----------

function deleteListingImagesIfUnreferenced(urls: string[]): void {
  const unique = Array.from(new Set(urls.map((u) => String(u || '').trim()).filter(Boolean)));
  const orphaned: string[] = [];
  for (const url of unique) {
    if (url.startsWith('data:')) continue; // inline image dies with the row
    const stillUsed = db
      .prepare(
        `SELECT id FROM market_listings WHERE image_url = ?
         UNION SELECT listing_id AS id FROM market_listing_extras WHERE instr(images_json, ?) > 0
         LIMIT 1`
      )
      .get(url, JSON.stringify(url)) as { id: string } | undefined;
    if (!stillUsed) orphaned.push(url);
  }
  if (orphaned.length === 0) return;
  // Fire-and-forget: storage cleanup must never block or fail the request.
  void deleteObjectStorageUrls(orphaned).catch((err) =>
    console.warn('[Market] R2/S3 image cleanup failed:', err instanceof Error ? err.message : err)
  );
  const targets = orphaned
    .map((u) => extractCloudStorageTarget(u))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));
  if (targets.length > 0) {
    void deleteCloudStorageObjects(targets).catch((err) =>
      console.warn('[Market] Cloud storage image cleanup failed:', err instanceof Error ? err.message : err)
    );
  }
}

/** Hard-deletes a listing with likes/reports/chats/messages/extras + images. */
export function deleteMarketListingCascade(listingId: string): boolean {
  initMarketSouqTables();
  const listing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(listingId) as Row | undefined;
  if (!listing) return false;
  const images = listingImages(listing, getExtras(listingId));
  const tx = db.transaction(() => {
    const chatIds = (
      db.prepare('SELECT id FROM market_chats WHERE listing_id = ?').all(listingId) as Array<{ id: string }>
    ).map((c) => c.id);
    for (const chatId of chatIds) {
      db.prepare('DELETE FROM market_chat_messages WHERE chat_id = ?').run(chatId);
    }
    db.prepare('DELETE FROM market_chats WHERE listing_id = ?').run(listingId);
    db.prepare('DELETE FROM market_likes WHERE listing_id = ?').run(listingId);
    db.prepare('DELETE FROM market_reports WHERE listing_id = ?').run(listingId);
    db.prepare('DELETE FROM market_listing_extras WHERE listing_id = ?').run(listingId);
    db.prepare('DELETE FROM market_listings WHERE id = ?').run(listingId);
  });
  tx();
  deleteListingImagesIfUnreferenced(images);
  return true;
}

// ---------- expiry + purge sweep ----------

/**
 * approved past expires_at -> expired; sold/expired/rejected/hidden past
 * their terminal date + purge_after_days -> hard-deleted with images and
 * attachments. Runs periodically and on market reads. Legacy listings
 * (created before extras existed, auto-approved at creation) get an
 * extras row backfilled from created_at/image_url so they join the same
 * lifecycle instead of living forever.
 */
export function runMarketSouqSweep(now: Date = new Date()): { expired: number; purged: number } {
  initMarketSouqTables();
  const settings = getMarketSettings();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  let expired = 0;
  let purged = 0;

  const listings = db.prepare('SELECT * FROM market_listings').all() as Row[];
  const extrasById = new Map(
    (db.prepare('SELECT * FROM market_listing_extras').all() as Row[]).map((e) => [
      String(e.listing_id),
      e,
    ])
  );
  for (const listing of listings) {
    const id = String(listing.id);
    let extras = extrasById.get(id);
    if (!extras) {
      const createdMs = parseMarketDate(listing.created_at) ?? nowMs;
      const isApproved = listing.moderation_status === 'approved';
      upsertExtras(id, {
        images_json: JSON.stringify(listingImages(listing)),
        approved_at: isApproved ? new Date(createdMs).toISOString() : null,
        expires_at: isApproved
          ? new Date(createdMs + settings.display_days * DAY_MS).toISOString()
          : null,
        status_changed_at: new Date(createdMs).toISOString(),
      });
      extras = getExtras(id);
    }

    let status = String(listing.moderation_status);
    if (status === 'approved') {
      const expiresMs = parseMarketDate(extras?.expires_at);
      if (expiresMs !== null && expiresMs <= nowMs) {
        db.prepare("UPDATE market_listings SET moderation_status = 'expired' WHERE id = ?").run(id);
        upsertExtras(id, { status_changed_at: nowIso });
        status = 'expired';
        expired += 1;
        recordAuditLog({
          actor_name: 'سوق اطلبها',
          actor_role: 'system',
          action: 'MARKET_LISTING_EXPIRED',
          entity_type: 'market_listings',
          entity_id: id,
          details: `انتهت مدة عرض إعلان السوق: ${String(listing.title)}`,
        });
      }
    }

    if (status === 'sold' || status === 'expired' || status === 'rejected' || status === 'hidden') {
      // Terminal date: sold_at for sold, expires_at for expired (so a late
      // sweep does not extend the purge date), decision time for
      // rejected/hidden (so the seller actually sees the rejection reason
      // for purge_after_days instead of an instant purge measured from a
      // possibly old created_at).
      const basisMs =
        status === 'sold'
          ? parseMarketDate(extras?.sold_at) ?? parseMarketDate(extras?.status_changed_at)
          : status === 'expired'
            ? parseMarketDate(extras?.expires_at) ?? parseMarketDate(extras?.status_changed_at)
            : parseMarketDate(extras?.status_changed_at) ?? parseMarketDate(extras?.expires_at);
      const fallbackMs = parseMarketDate(listing.created_at);
      const terminalMs = basisMs ?? fallbackMs;
      if (terminalMs !== null && terminalMs + settings.purge_after_days * DAY_MS <= nowMs) {
        if (deleteMarketListingCascade(id)) {
          purged += 1;
          recordAuditLog({
            actor_name: 'سوق اطلبها',
            actor_role: 'system',
            action: 'MARKET_LISTING_PURGED',
            entity_type: 'market_listings',
            entity_id: id,
            details: `مسح تلقائي لإعلان سوق (${status}) بعد انتهاء مدته: ${String(listing.title)}`,
          });
        }
      }
    }
  }
  if (expired > 0 || purged > 0) {
    void syncIfSqliteMutated(db, 'market:sweep').catch(() => {});
  }
  return { expired, purged };
}

let marketSweepTimer: ReturnType<typeof setInterval> | null = null;
export function startMarketSouqSweep(intervalMs = 30 * 60 * 1000): void {
  if (marketSweepTimer) return;
  marketSweepTimer = setInterval(() => {
    try {
      runMarketSouqSweep();
    } catch (err) {
      console.error('[Market] Expiry/purge sweep failed:', err instanceof Error ? err.message : err);
    }
  }, intervalMs);
  marketSweepTimer.unref?.();
}

// ---------- moderation ----------

function applyMarketSoldEscrow(listing: Row): void {
  if (Number(listing.escrow_held_amount) <= 0) return;
  const marketPct = getCommissionSettings().market_commission_pct;
  const comm = Number(((Number(listing.price) * marketPct) / 100).toFixed(2));
  postDoubleEntryLedger({
    idempotency_base: `market_sold_${String(listing.id)}`,
    reference_type: 'market_listing',
    reference_id: String(listing.id),
    description_ar: `إتمام بيع السوق واستحقاق عمولة إعلان (${String(listing.title)})`,
    debit_account_code: `ESCROW_HOLD_${String(listing.id)}`,
    debit_account_type: 'escrow_hold',
    credit_account_code: 'PLATFORM_REVENUE_MARKET',
    credit_account_type: 'platform_revenue',
    amount: comm,
  });
}

/** Applies an admin moderation decision + dates + seller notification. */
function applyMarketModeration(
  listing: Row,
  nextStatus: string,
  reason: string,
  actor: AuthContext
): void {
  const id = String(listing.id);
  const now = new Date();
  const nowIso = now.toISOString();
  const settings = getMarketSettings();
  db.prepare('UPDATE market_listings SET moderation_status = ? WHERE id = ?').run(nextStatus, id);
  if (nextStatus === 'approved') {
    upsertExtras(id, {
      approved_at: nowIso,
      expires_at: new Date(now.getTime() + settings.display_days * DAY_MS).toISOString(),
      sold_at: null,
      rejection_reason: null,
      status_changed_at: nowIso,
    });
  } else if (nextStatus === 'rejected') {
    upsertExtras(id, {
      rejection_reason: reason || 'الإعلان لا يطابق قواعد سوق اطلبها',
      expires_at: null,
      status_changed_at: nowIso,
    });
  } else if (nextStatus === 'sold') {
    upsertExtras(id, { sold_at: nowIso, status_changed_at: nowIso });
    applyMarketSoldEscrow(listing);
  } else if (nextStatus === 'hidden') {
    upsertExtras(id, { status_changed_at: nowIso });
  }
  recordAuditLog({
    actor_name: actor.fullName,
    actor_role: actor.role,
    action: 'MARKET_LISTING_MODERATED',
    entity_type: 'market_listings',
    entity_id: id,
    reason: reason || 'مراجعة إعلان السوق',
    details: `تحديث إعلان (${String(listing.title)}) إلى ${nextStatus}`,
  });
  const sellerId = listing.seller_id ? String(listing.seller_id) : '';
  if (sellerId && sellerId !== actor.id) {
    if (nextStatus === 'approved') {
      notifyMarketCustomer(
        sellerId,
        'إعلانك اتنشر في سوق اطلبها 🎉',
        `تمت الموافقة على إعلان «${String(listing.title)}» وبقى ظاهر للناس لمدة ${settings.display_days} يوم.`,
        { listing_id: id }
      );
    } else if (nextStatus === 'rejected') {
      notifyMarketCustomer(
        sellerId,
        'إعلانك في السوق محتاج تعديل',
        `تم رفض إعلان «${String(listing.title)}»${reason ? `: ${reason}` : ''}. عدّله وابعته تاني للمراجعة.`,
        { listing_id: id }
      );
    } else if (nextStatus === 'sold') {
      notifyMarketCustomer(
        sellerId,
        'إعلانك اتباع في سوق اطلبها',
        `تم تعليم إعلان «${String(listing.title)}» كمباع واتشال من السوق.`,
        { listing_id: id }
      );
    } else if (nextStatus === 'hidden') {
      notifyMarketCustomer(
        sellerId,
        'إعلانك اتخفى من سوق اطلبها',
        `تم إخفاء إعلان «${String(listing.title)}» من السوق${reason ? `: ${reason}` : ''}.`,
        { listing_id: id }
      );
    }
  }
}

function normalizeListingImages(body: Row): string[] | null {
  let raw: unknown[] = [];
  if (Array.isArray(body.images)) raw = body.images;
  else if (typeof body.image_url === 'string' && body.image_url.trim()) raw = [body.image_url];
  else if (body.images !== undefined || body.image_url !== undefined) return [];
  else return null; // not provided
  const images = raw
    .map((u) => String(u || '').trim())
    .filter(Boolean)
    .map((u) => (u.startsWith('data:') ? persistInlineImage(u) || u : u.replace(/\?w=\d+$/, '')));
  return images.slice(0, MAX_LISTING_IMAGES);
}

// ---------- routes ----------

export function registerMarketSouqRoutes(app: Express): void {
  initMarketSouqTables();
  startMarketSouqSweep();
  const adminOnly = requirePermission(...MARKET_ADMIN_PERMISSIONS);

  app.get('/api/market', (req: Request, res: Response) => {
    runMarketSouqSweep();
    const auth = optionalAuth(req);
    const admin = isMarketAdmin(auth);
    const paginated = req.query.paginated === '1' || req.query.paginated === 'true';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(
      200,
      Math.max(1, parseInt(String(req.query.limit || (paginated ? '40' : '120')), 10) || 120)
    );
    const offset = (page - 1) * limit;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!admin) {
      // Public (and owners browsing the market): approved + unexpired only.
      // Own listings in every state live in /api/market/mine.
      clauses.push("moderation_status = 'approved'");
    }
    if (category) {
      clauses.push('category_ar = ?');
      params.push(category);
    }
    if (q) {
      const like = `%${q}%`;
      clauses.push('(title LIKE ? OR description LIKE ? OR category_ar LIKE ?)');
      params.push(like, like, like);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM market_listings ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Row[];
    const mapped = mapMarketListings(rows, auth, { summary: !admin });
    if (paginated) {
      const total = (
        db.prepare(`SELECT COUNT(*) as c FROM market_listings ${whereSql}`).get(...params) as { c: number }
      ).c;
      return res.json({
        items: mapped,
        total,
        page,
        limit,
        total_pages: Math.max(1, Math.ceil(total / limit)),
        has_more: offset + mapped.length < total,
      });
    }
    return res.json(mapped);
  });



  app.get('/api/market/mine', requireAuth, (req: Request, res: Response) => {
    runMarketSouqSweep();
    const auth = req.auth!;
    const rows = db
      .prepare('SELECT * FROM market_listings WHERE seller_id = ? ORDER BY created_at DESC')
      .all(auth.id) as Row[];
    return res.json(mapMarketListings(rows, auth, { summary: true }));
  });

  app.get('/api/market/settings', (_req: Request, res: Response) => {
    return res.json(getMarketSettings());
  });

  app.put('/api/market/settings', requireAuth, adminOnly, (req: Request, res: Response) => {
    const auth = req.auth!;
    const current = getMarketSettings();
    const displayDays =
      req.body?.display_days !== undefined ? Math.trunc(Number(req.body.display_days)) : current.display_days;
    const purgeDays =
      req.body?.purge_after_days !== undefined
        ? Math.trunc(Number(req.body.purge_after_days))
        : current.purge_after_days;
    if (
      !Number.isFinite(displayDays) || displayDays < 1 || displayDays > 365 ||
      !Number.isFinite(purgeDays) || purgeDays < 0 || purgeDays > 365
    ) {
      return res.status(400).json({ error: 'مدة العرض من 1 إلى 365 يوم، ومدة المسح من 0 إلى 365 يوم' });
    }
    db.prepare(
      `INSERT INTO market_settings (id, display_days, purge_after_days, updated_by, updated_at)
       VALUES ('default', ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         display_days = excluded.display_days,
         purge_after_days = excluded.purge_after_days,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(displayDays, purgeDays, auth.fullName, new Date().toISOString());
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'MARKET_SETTINGS_UPDATED',
      entity_type: 'market_settings',
      entity_id: 'default',
      details: `مدة عرض إعلان السوق ${displayDays} يوم، والمسح بعد ${purgeDays} يوم من انتهائه/بيعه`,
    });
    return res.json({ display_days: displayDays, purge_after_days: purgeDays });
  });


  // Full listing (all images as cacheable URLs) for the detail page / edit.
  app.get('/api/market/:id', (req: Request, res: Response, next) => {
    if (['mine', 'settings', 'admin', 'chats', 'support', 'reports'].includes(String(req.params.id))) return next();
    runMarketSouqSweep();
    const auth = optionalAuth(req);
    const row = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(String(req.params.id)) as
      | Row
      | undefined;
    if (!row) return res.status(404).json({ error: 'الإعلان غير موجود' });
    const isOwner = Boolean(auth && row.seller_id && String(row.seller_id) === auth.id);
    if (row.moderation_status !== 'approved' && !isOwner && !isMarketAdmin(auth)) {
      return res.status(404).json({ error: 'الإعلان غير موجود' });
    }
    return res.json(mapMarketListing(row, auth));
  });

  app.post('/api/market', requireAuth, (req: Request, res: Response) => {
    if (!assertServiceEnabled(res, 'market')) return;
    const auth = req.auth!;
    const body = (req.body || {}) as Row;
    const title = String(body.title || '').trim();
    const description = String(body.description || '');
    const numPrice = Number(body.price);
    if (!title || !Number.isFinite(numPrice) || numPrice <= 0) {
      return res.status(400).json({ error: 'اسم المنتج والسعر الصحيح مطلوبان' });
    }
    const condition = body.condition === undefined ? 'used' : String(body.condition);
    if (!MARKET_CONDITIONS.has(condition)) {
      return res.status(400).json({ error: 'حالة المنتج غير صحيحة' });
    }
    const images = normalizeListingImages(body);
    if (!images || images.length === 0) {
      return res.status(400).json({ error: 'لازم صورة واحدة على الأقل للإعلان' });
    }
    const violation = findMarketContactViolation(title) || findMarketContactViolation(description);
    if (violation) return res.status(400).json({ error: violation });

    const numQty = Math.max(1, Math.floor(Number(body.quantity || 1)));
    const profilePhone = typeof auth.profile?.phone === 'string' ? auth.profile.phone : '';
    const resolvedPhone = String(profilePhone || body.seller_phone || '01000000000').trim();
    const id = uid('mkt');
    const nowIso = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO market_listings (
           id, seller_id, seller_name, seller_phone, category_ar, title, description, image_url, condition, price,
           quantity, zone_name, is_negotiable, moderation_status, reports_count, escrow_held_amount, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, 0, datetime('now'))`
      ).run(
        id,
        auth.id,
        auth.fullName || 'مستخدم المنزلة',
        resolvedPhone,
        String(body.category_ar || 'منتجات يدوية ومنزلية'),
        title,
        description,
        images[0],
        condition,
        numPrice,
        numQty,
        String(body.zone_name || 'وسط مدينة المنزلة'),
        body.is_negotiable !== false ? 1 : 0
      );
      upsertExtras(id, {
        images_json: JSON.stringify(images),
        status_changed_at: nowIso,
      });
    });
    tx();
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'MARKET_LISTING_CREATED',
      entity_type: 'market_listings',
      entity_id: id,
      details: `إضافة إعلان سوق جديد بانتظار المراجعة: ${title} (${numPrice} ج.م)`,
    });
    notifyMarketAdmins(
      'إعلان جديد في سوق اطلبها بانتظار المراجعة',
      `«${title}» بسعر ${numPrice} ج.م من ${auth.fullName || 'عميل'} — راجعه ووافق أو ارفضه من إدارة السوق.`,
      id
    );
    return res.status(201).json({ id, moderation_status: 'pending' });
  });

  app.put('/api/market/:id', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row | undefined;
    if (!existing) return res.status(404).json({ error: 'الإعلان غير موجود' });
    const admin = isMarketAdmin(auth);
    const isOwner = Boolean(existing.seller_id) && String(existing.seller_id) === auth.id;
    if (!isOwner && !admin) {
      return res.status(403).json({ error: 'غير مصرح لك بتعديل إعلان لا يخصك' });
    }
    const body = (req.body || {}) as Row;
    const nextTitle = body.title !== undefined ? String(body.title).trim() || String(existing.title) : String(existing.title);
    const nextDescription = body.description !== undefined ? String(body.description) : String(existing.description || '');
    const nextPrice = body.price !== undefined ? Number(body.price) : Number(existing.price);
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
      return res.status(400).json({ error: 'السعر غير صالح' });
    }
    const nextCondition = body.condition !== undefined ? String(body.condition) : String(existing.condition);
    if (!MARKET_CONDITIONS.has(nextCondition)) {
      return res.status(400).json({ error: 'حالة المنتج غير صحيحة' });
    }
    const images = normalizeListingImages(body);
    if (images !== null && images.length === 0) {
      return res.status(400).json({ error: 'لازم صورة واحدة على الأقل للإعلان' });
    }
    const violation = findMarketContactViolation(nextTitle) || findMarketContactViolation(nextDescription);
    if (violation) return res.status(400).json({ error: violation });

    const currentImages = listingImages(existing, getExtras(id));
    const nextImages = images ?? currentImages;
    // Owner edits go back to review; admin edits keep the current status
    // unless the admin explicitly moderates in the same call.
    const ownerEdit = isOwner && !admin;
    const nextStatus = ownerEdit ? 'pending' : String(existing.moderation_status);
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE market_listings SET
           category_ar = ?, title = ?, description = ?, image_url = ?, condition = ?, price = ?,
           quantity = ?, zone_name = ?, is_negotiable = ?, moderation_status = ?
         WHERE id = ?`
      ).run(
        body.category_ar !== undefined ? String(body.category_ar) : existing.category_ar,
        nextTitle,
        nextDescription,
        nextImages[0] || '',
        nextCondition,
        nextPrice,
        body.quantity !== undefined ? Math.max(1, Math.floor(Number(body.quantity))) : existing.quantity,
        body.zone_name !== undefined ? String(body.zone_name) : existing.zone_name,
        body.is_negotiable !== undefined ? (body.is_negotiable ? 1 : 0) : existing.is_negotiable,
        nextStatus,
        id
      );
      upsertExtras(id, {
        images_json: JSON.stringify(nextImages),
        ...(ownerEdit
          ? {
              approved_at: null,
              expires_at: null,
              sold_at: null,
              rejection_reason: null,
              status_changed_at: new Date().toISOString(),
            }
          : {}),
      });
    });
    tx();
    // Images the edit dropped are deleted if nothing else references them.
    const removedImages = currentImages.filter((u) => !nextImages.includes(u));
    if (removedImages.length > 0) deleteListingImagesIfUnreferenced(removedImages);
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'MARKET_LISTING_UPDATED',
      entity_type: 'market_listings',
      entity_id: id,
      details: `تعديل إعلان السوق: ${nextTitle}${ownerEdit ? ' (رجع للمراجعة)' : ''}`,
    });
    if (ownerEdit) {
      notifyMarketAdmins(
        'إعلان سوق اتعدّل وبانتظار المراجعة',
        `«${nextTitle}» اتعدّل من صاحبه ورجع بانتظار مراجعة إدارة السوق.`,
        id
      );
    }
    if (admin && typeof body.moderation_status === 'string' && body.moderation_status !== nextStatus) {
      const fresh = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row;
      if (['approved', 'rejected', 'hidden', 'sold'].includes(body.moderation_status)) {
        applyMarketModeration(fresh, body.moderation_status, String(body.reason || ''), auth);
      }
    }
    const updated = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row;
    return res.json({ ok: true, listing: mapMarketListing(updated, auth) });
  });

  app.delete('/api/market/:id', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row | undefined;
    if (!existing) return res.status(404).json({ error: 'الإعلان غير موجود' });
    const isOwner = Boolean(existing.seller_id) && String(existing.seller_id) === auth.id;
    if (!isOwner && !isMarketAdmin(auth)) {
      return res.status(403).json({ error: 'غير مصرح لك بحذف إعلان لا يخصك' });
    }
    deleteMarketListingCascade(id);
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'MARKET_LISTING_DELETED',
      entity_type: 'market_listings',
      entity_id: id,
      details: `حذف إعلان السوق: ${String(existing.title)}`,
    });
    return res.json({ ok: true });
  });

  app.post('/api/market/:id/sold', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row | undefined;
    if (!existing) return res.status(404).json({ error: 'الإعلان غير موجود' });
    const isOwner = Boolean(existing.seller_id) && String(existing.seller_id) === auth.id;
    if (!isOwner && !isMarketAdmin(auth)) {
      return res.status(403).json({ error: 'غير مصرح لك بتعليم إعلان لا يخصك كمباع' });
    }
    if (existing.moderation_status !== 'sold') {
      applyMarketModeration(existing, 'sold', String(req.body?.reason || ''), auth);
    }
    const updated = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row;
    return res.json({ ok: true, moderation_status: 'sold', listing: mapMarketListing(updated, auth) });
  });

  app.post('/api/market/:id/like', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row | undefined;
    const isOwner = Boolean(existing?.seller_id) && String(existing?.seller_id) === auth.id;
    if (!existing || (existing.moderation_status !== 'approved' && !isOwner && !isMarketAdmin(auth))) {
      return res.status(404).json({ error: 'الإعلان غير موجود' });
    }
    const like = db
      .prepare('SELECT id FROM market_likes WHERE listing_id = ? AND customer_id = ?')
      .get(id, auth.id) as { id: string } | undefined;
    let liked: boolean;
    if (like) {
      db.prepare('DELETE FROM market_likes WHERE id = ?').run(like.id);
      liked = false;
    } else {
      db.prepare(
        'INSERT INTO market_likes (id, listing_id, customer_id, created_at) VALUES (?, ?, ?, ?)'
      ).run(uid('mlk'), id, auth.id, new Date().toISOString());
      liked = true;
    }
    const likesCount = (
      db.prepare('SELECT COUNT(*) AS c FROM market_likes WHERE listing_id = ?').get(id) as { c: number }
    ).c;
    return res.json({ liked, likes_count: likesCount });
  });

  app.post('/api/market/:id/report', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const { id } = req.params;
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'اكتب سبب البلاغ' });
    const existing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row | undefined;
    if (!existing) return res.status(404).json({ error: 'الإعلان غير موجود' });
    if (existing.seller_id && String(existing.seller_id) === auth.id) {
      return res.status(400).json({ error: 'مش هينفع تبلّغ عن إعلانك نفسه' });
    }
    const openReport = db
      .prepare("SELECT id FROM market_reports WHERE listing_id = ? AND reporter_id = ? AND status = 'open'")
      .get(id, auth.id) as { id: string } | undefined;
    if (openReport) {
      return res.json({
        ok: true,
        already_reported: true,
        reports_count: Number(existing.reports_count ?? 0),
      });
    }
    const reportId = uid('mrp');
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO market_reports (id, listing_id, reporter_id, reporter_name, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?)`
      ).run(reportId, id, auth.id, auth.fullName || '', reason.slice(0, 500), new Date().toISOString());
      db.prepare('UPDATE market_listings SET reports_count = reports_count + 1 WHERE id = ?').run(id);
    });
    tx();
    const reportsCount = Number(existing.reports_count ?? 0) + 1;
    notifyMarketAdmins(
      'بلاغ جديد على إعلان في سوق اطلبها',
      `بلاغ على «${String(existing.title)}»: ${reason.slice(0, 160)}`,
      id
    );
    return res.status(201).json({ ok: true, id: reportId, reports_count: reportsCount });
  });

  app.patch(
    '/api/market/:id/moderate',
    requireAuth,
    requirePermission('market.approve', 'market.delete'),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const { id } = req.params;
      const nextStatus = String(req.body?.moderation_status || '');
      if (!['approved', 'rejected', 'hidden', 'sold'].includes(nextStatus)) {
        return res.status(400).json({ error: 'حالة المراجعة غير صحيحة' });
      }
      const existing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row | undefined;
      if (!existing) return res.status(404).json({ error: 'الإعلان غير موجود' });
      applyMarketModeration(existing, nextStatus, String(req.body?.reason || ''), auth);
      const updated = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row;
      return res.json({ ok: true, listing: mapMarketListing(updated, auth) });
    }
  );

  app.get('/api/market/admin/overview', requireAuth, adminOnly, (req: Request, res: Response) => {
    runMarketSouqSweep();
    const auth = req.auth!;
    const pending = db
      .prepare("SELECT * FROM market_listings WHERE moderation_status = 'pending' ORDER BY created_at ASC")
      .all() as Row[];
    const approved = db
      .prepare("SELECT * FROM market_listings WHERE moderation_status = 'approved' ORDER BY created_at DESC")
      .all() as Row[];
    const reports = db
      .prepare(
        `SELECT r.id, r.listing_id, COALESCE(l.title, '') AS listing_title, r.reporter_id,
                r.reporter_name, r.reason, r.status, r.created_at
         FROM market_reports r
         LEFT JOIN market_listings l ON l.id = r.listing_id
         ORDER BY CASE WHEN r.status = 'open' THEN 0 ELSE 1 END, r.created_at DESC
         LIMIT 200`
      )
      .all() as Row[];
    return res.json({
      pending: mapMarketListings(pending, auth),
      approved: mapMarketListings(approved, auth, { summary: true }),
      reports: reports.map((r) => ({
        id: r.id,
        listing_id: r.listing_id,
        listing_title: r.listing_title,
        reporter_id: r.reporter_id,
        reporter_name: r.reporter_name,
        reason: r.reason,
        status: r.status,
        created_at: r.created_at,
      })),
      support: marketSupportSummaries(),
      // Recent buyer/seller chats with their latest messages, so Ahmed
      // can watch for phone numbers / deals moving off-platform and drop
      // a warning into the chat (POST .../chats/:chat_id/messages as
      // admin, sender_role='admin').
      chats: marketRecentChatsForAdmin(),
      settings: getMarketSettings(),
    });
  });

  app.patch('/api/market/reports/:id', requireAuth, adminOnly, (req: Request, res: Response) => {
    const auth = req.auth!;
    const status = String(req.body?.status || '');
    if (!['resolved', 'dismissed'].includes(status)) {
      return res.status(400).json({ error: 'حالة البلاغ غير صحيحة' });
    }
    const report = db.prepare('SELECT * FROM market_reports WHERE id = ?').get(req.params.id) as
      | Row
      | undefined;
    if (!report) return res.status(404).json({ error: 'البلاغ غير موجود' });
    db.prepare('UPDATE market_reports SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(
      status,
      auth.fullName,
      new Date().toISOString(),
      req.params.id
    );
    return res.json({ ok: true, status });
  });

  // ---------- buyer/seller chat ----------

  app.post('/api/market/:id/chat', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const { id } = req.params;
    const listing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id) as Row | undefined;
    if (!listing) return res.status(404).json({ error: 'الإعلان غير موجود' });
    if (listing.seller_id && String(listing.seller_id) === auth.id) {
      return res.status(400).json({ error: 'ده إعلانك أنت — المحادثة بتتفتح من المشتري' });
    }
    const existingChat = db
      .prepare('SELECT * FROM market_chats WHERE listing_id = ? AND buyer_id = ?')
      .get(id, auth.id) as Row | undefined;
    if (existingChat) return res.json({ chat_id: existingChat.id });
    if (listing.moderation_status !== 'approved') {
      return res.status(400).json({ error: 'الإعلان ده مش متاح للمحادثة دلوقتي' });
    }
    const chatId = uid('mch');
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO market_chats (id, listing_id, buyer_id, buyer_name, seller_id, seller_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      chatId,
      id,
      auth.id,
      auth.fullName || '',
      String(listing.seller_id || ''),
      String(listing.seller_name || ''),
      nowIso,
      nowIso
    );
    return res.status(201).json({ chat_id: chatId });
  });

  app.get('/api/market/chats', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const chats = db
      .prepare(
        `SELECT c.*, COALESCE(l.title, '') AS listing_title, COALESCE(l.image_url, '') AS listing_image,
                COALESCE(l.moderation_status, '') AS listing_status
         FROM market_chats c
         LEFT JOIN market_listings l ON l.id = c.listing_id
         WHERE c.buyer_id = ? OR c.seller_id = ?
         ORDER BY c.updated_at DESC`
      )
      .all(auth.id, auth.id) as Row[];
    const mapped = chats.map((chat) => {
      const last = db
        .prepare(
          'SELECT body, created_at, sender_id FROM market_chat_messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
        )
        .get(String(chat.id)) as Row | undefined;
      const unread = (
        db
          .prepare(
            'SELECT COUNT(*) AS c FROM market_chat_messages WHERE chat_id = ? AND sender_id != ? AND is_read = 0'
          )
          .get(String(chat.id), auth.id) as { c: number }
      ).c;
      const iAmBuyer = String(chat.buyer_id) === auth.id;
      return {
        id: chat.id,
        chat_id: chat.id,
        listing_id: chat.listing_id,
        listing_title: chat.listing_title,
        listing_image: chat.listing_image,
        listing_status: chat.listing_status,
        buyer_id: chat.buyer_id,
        seller_id: chat.seller_id,
        other_id: iAmBuyer ? chat.seller_id : chat.buyer_id,
        other_name: iAmBuyer ? chat.seller_name : chat.buyer_name,
        last_message: last?.body ?? '',
        last_message_at: last?.created_at ?? chat.updated_at,
        unread,
        created_at: chat.created_at,
        updated_at: chat.updated_at,
      };
    });
    return res.json(mapped);
  });

  app.get('/api/market/chats/:chat_id/messages', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const chat = db.prepare('SELECT * FROM market_chats WHERE id = ?').get(req.params.chat_id) as
      | Row
      | undefined;
    if (!chat) return res.status(404).json({ error: 'المحادثة غير موجودة' });
    const isParty = String(chat.buyer_id) === auth.id || String(chat.seller_id) === auth.id;
    if (!isParty && !isMarketAdmin(auth)) {
      return res.status(403).json({ error: 'غير مصرح لك بفتح المحادثة دي' });
    }
    if (isParty) {
      db.prepare(
        'UPDATE market_chat_messages SET is_read = 1 WHERE chat_id = ? AND sender_id != ? AND is_read = 0'
      ).run(String(chat.id), auth.id);
    }
    const listing = db
      .prepare('SELECT title FROM market_listings WHERE id = ?')
      .get(String(chat.listing_id)) as { title: string } | undefined;
    const messages = db
      .prepare(
        'SELECT * FROM market_chat_messages WHERE chat_id = ? ORDER BY created_at ASC, rowid ASC'
      )
      .all(String(chat.id)) as Row[];
    const iAmBuyer = String(chat.buyer_id) === auth.id;
    return res.json({
      chat_id: chat.id,
      listing_id: chat.listing_id,
      listing_title: listing?.title ?? '',
      other_name: isParty ? (iAmBuyer ? chat.seller_name : chat.buyer_name) : '',
      messages: messages.map((m) => ({
        id: m.id,
        sender_id: m.sender_id,
        sender_name: m.sender_name,
        sender_role: m.sender_role,
        body: m.body,
        is_read: Boolean(m.is_read),
        is_mine: String(m.sender_id) === auth.id,
        created_at: m.created_at,
      })),
    });
  });

  app.post('/api/market/chats/:chat_id/messages', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const chat = db.prepare('SELECT * FROM market_chats WHERE id = ?').get(req.params.chat_id) as
      | Row
      | undefined;
    if (!chat) return res.status(404).json({ error: 'المحادثة غير موجودة' });
    const isParty = String(chat.buyer_id) === auth.id || String(chat.seller_id) === auth.id;
    // Market admin (Ahmed, from Gomaa's account) may drop a warning into
    // a buyer/seller chat: sender_role='admin', signed أحمد by default.
    const adminWarning = !isParty && isMarketAdmin(auth);
    if (!isParty && !adminWarning) {
      return res.status(403).json({ error: 'غير مصرح لك بالكتابة في المحادثة دي' });
    }
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'اكتب رسالة الأول' });
    const violation = findMarketContactViolation(body);
    if (violation) return res.status(400).json({ error: violation });
    const senderRole = adminWarning
      ? 'admin'
      : String(chat.buyer_id) === auth.id
        ? 'buyer'
        : 'seller';
    const senderName = adminWarning
      ? String(req.body?.sender_name || 'أحمد').trim() || 'أحمد'
      : auth.fullName || '';
    const messageId = uid('mcm');
    const nowIso = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO market_chat_messages (id, chat_id, sender_id, sender_name, sender_role, body, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(messageId, String(chat.id), auth.id, senderName, senderRole, body.slice(0, 2000), nowIso);
      db.prepare('UPDATE market_chats SET updated_at = ? WHERE id = ?').run(nowIso, String(chat.id));
    });
    tx();
    const listing = db
      .prepare('SELECT title FROM market_listings WHERE id = ?')
      .get(String(chat.listing_id)) as { title: string } | undefined;
    if (adminWarning) {
      for (const partyId of [String(chat.buyer_id), String(chat.seller_id)]) {
        notifyMarketCustomer(
          partyId,
          'تنبيه من إدارة سوق اطلبها',
          `${senderName} من إدارة السوق: ${body.slice(0, 160)}`,
          { listing_id: String(chat.listing_id), chat_id: String(chat.id) }
        );
      }
    } else {
      const otherId = String(chat.buyer_id) === auth.id ? String(chat.seller_id) : String(chat.buyer_id);
      notifyMarketCustomer(
        otherId,
        'رسالة جديدة في سوق اطلبها',
        `${auth.fullName || 'عميل'} بعتلك رسالة عن إعلان «${listing?.title || ''}»`,
        { listing_id: String(chat.listing_id), chat_id: String(chat.id) }
      );
    }
    return res.status(201).json({
      id: messageId,
      chat_id: chat.id,
      sender_id: auth.id,
      sender_name: senderName,
      sender_role: senderRole,
      body: body.slice(0, 2000),
      is_mine: true,
      created_at: nowIso,
    });
  });

  // ---------- market support (Ahmed) ----------

  app.get('/api/market/support', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    db.prepare(
      `UPDATE market_support_messages SET is_read_by_customer = 1
       WHERE customer_id = ? AND sender_role != 'customer' AND is_read_by_customer = 0`
    ).run(auth.id);
    const messages = db
      .prepare(
        'SELECT * FROM market_support_messages WHERE customer_id = ? ORDER BY created_at ASC, rowid ASC'
      )
      .all(auth.id) as Row[];
    return res.json({
      messages: messages.map((m) => ({
        id: m.id,
        sender_role: m.sender_role,
        sender_name: m.sender_name,
        body: m.body,
        created_at: m.created_at,
      })),
    });
  });

  app.post('/api/market/support', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'اكتب رسالتك الأول' });
    const violation = findMarketContactViolation(body);
    if (violation) return res.status(400).json({ error: violation });
    const messageId = uid('msu');
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO market_support_messages
         (id, customer_id, customer_name, sender_role, sender_id, sender_name, body, is_read_by_admin, is_read_by_customer, created_at)
       VALUES (?, ?, ?, 'customer', ?, ?, ?, 0, 1, ?)`
    ).run(messageId, auth.id, auth.fullName || '', auth.id, auth.fullName || '', body.slice(0, 2000), nowIso);
    notifyMarketAdmins(
      'رسالة دعم جديدة في سوق اطلبها',
      `${auth.fullName || 'عميل'}: ${body.slice(0, 160)}`
    );
    return res.status(201).json({
      id: messageId,
      sender_role: 'customer',
      sender_name: auth.fullName || '',
      body: body.slice(0, 2000),
      created_at: nowIso,
    });
  });

  app.get('/api/market/admin/support', requireAuth, adminOnly, (_req: Request, res: Response) => {
    return res.json(marketSupportSummaries());
  });

  app.get(
    '/api/market/admin/support/:customer_id/messages',
    requireAuth,
    adminOnly,
    (req: Request, res: Response) => {
      const customerId = String(req.params.customer_id);
      const messages = db
        .prepare(
          'SELECT * FROM market_support_messages WHERE customer_id = ? ORDER BY created_at ASC, rowid ASC'
        )
        .all(customerId) as Row[];
      db.prepare(
        `UPDATE market_support_messages SET is_read_by_admin = 1
         WHERE customer_id = ? AND sender_role = 'customer' AND is_read_by_admin = 0`
      ).run(customerId);
      return res.json({
        customer_id: customerId,
        messages: messages.map((m) => ({
          id: m.id,
          sender_role: m.sender_role,
          sender_name: m.sender_name,
          body: m.body,
          created_at: m.created_at,
        })),
      });
    }
  );

  app.post(
    '/api/market/admin/support/:customer_id/messages',
    requireAuth,
    adminOnly,
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const customerId = String(req.params.customer_id);
      const body = String(req.body?.body || '').trim();
      if (!body) return res.status(400).json({ error: 'اكتب الرد الأول' });
      const violation = findMarketContactViolation(body);
      if (violation) return res.status(400).json({ error: violation });
      // Ahmed answers from Gomaa's admin account and signs as أحمد.
      const senderName = String(req.body?.sender_name || 'أحمد').trim() || 'أحمد';
      const senderRole = senderName === 'أحمد' ? 'ahmed' : 'admin';
      const customerRow = db
        .prepare('SELECT customer_name FROM market_support_messages WHERE customer_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(customerId) as { customer_name: string } | undefined;
      const messageId = uid('msu');
      const nowIso = new Date().toISOString();
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO market_support_messages
             (id, customer_id, customer_name, sender_role, sender_id, sender_name, body, is_read_by_admin, is_read_by_customer, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
        ).run(
          messageId,
          customerId,
          customerRow?.customer_name || '',
          senderRole,
          auth.id,
          senderName,
          body.slice(0, 2000),
          nowIso
        );
        db.prepare(
          `UPDATE market_support_messages SET is_read_by_admin = 1
           WHERE customer_id = ? AND sender_role = 'customer' AND is_read_by_admin = 0`
        ).run(customerId);
      });
      tx();
      notifyMarketCustomer(
        customerId,
        'رد من دعم سوق اطلبها',
        `${senderName}: ${body.slice(0, 160)}`
      );
      return res.status(201).json({
        id: messageId,
        sender_role: senderRole,
        sender_name: senderName,
        body: body.slice(0, 2000),
        created_at: nowIso,
      });
    }
  );
}

function marketRecentChatsForAdmin(limit = 50, messagesPerChat = 20): Array<Record<string, unknown>> {
  initMarketSouqTables();
  const chats = db
    .prepare(
      `SELECT c.id, c.listing_id, COALESCE(l.title, '') AS listing_title,
              c.buyer_id, c.buyer_name, c.seller_id, c.seller_name, c.updated_at
       FROM market_chats c
       LEFT JOIN market_listings l ON l.id = c.listing_id
       ORDER BY c.updated_at DESC
       LIMIT ?`
    )
    .all(limit) as Row[];
  return chats.map((chat) => {
    const recent = db
      .prepare(
        `SELECT sender_id, sender_name, sender_role, body, created_at
         FROM market_chat_messages
         WHERE chat_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`
      )
      .all(String(chat.id), messagesPerChat) as Row[];
    return {
      id: chat.id,
      chat_id: chat.id,
      listing_id: chat.listing_id,
      listing_title: chat.listing_title,
      buyer_id: chat.buyer_id,
      buyer_name: chat.buyer_name,
      seller_id: chat.seller_id,
      seller_name: chat.seller_name,
      updated_at: chat.updated_at,
      messages: recent.reverse().map((m) => ({
        sender_id: m.sender_id,
        sender_name: m.sender_name,
        sender_role: m.sender_role,
        body: m.body,
        created_at: m.created_at,
      })),
    };
  });
}

function marketSupportSummaries(): Array<Record<string, unknown>> {
  initMarketSouqTables();
  const customers = db
    .prepare(
      `SELECT customer_id, MAX(customer_name) AS customer_name, MAX(created_at) AS last_message_at
       FROM market_support_messages
       GROUP BY customer_id
       ORDER BY last_message_at DESC`
    )
    .all() as Row[];
  return customers.map((c) => {
    const last = db
      .prepare(
        'SELECT body, created_at, sender_role FROM market_support_messages WHERE customer_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1'
      )
      .get(String(c.customer_id)) as Row | undefined;
    const unread = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM market_support_messages
           WHERE customer_id = ? AND sender_role = 'customer' AND is_read_by_admin = 0`
        )
        .get(String(c.customer_id)) as { c: number }
    ).c;
    const messages = db
      .prepare(
        'SELECT id, sender_role, sender_name, body, created_at FROM market_support_messages WHERE customer_id = ? ORDER BY created_at ASC, rowid ASC'
      )
      .all(String(c.customer_id)) as Row[];
    return {
      id: c.customer_id,
      customer_id: c.customer_id,
      customer_name: c.customer_name,
      last_message: last?.body ?? '',
      last_message_at: last?.created_at ?? c.last_message_at,
      unread,
      messages: messages.map((m) => ({
        id: m.id,
        sender_role: m.sender_role,
        sender_name: m.sender_name,
        body: m.body,
        created_at: m.created_at,
      })),
    };
  });
}
