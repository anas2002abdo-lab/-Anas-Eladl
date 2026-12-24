// Real Web Push (VAPID) for the customer website (أنس 2026-12-24:
// «خلي الموقع يبعت اشعارات»). Notifications must reach the customer with
// the site closed/backgrounded, not only as a local showNotification while
// a WebSocket happens to be alive.
//
// Storage choices (no new Cloud SQL table, no CREATE TABLE — the runtime
// user was refused DDL with 42501 on 2026-12-22):
// - Subscriptions live in the existing, already-synced `push_device_tokens`
//   table with platform='web-push' and fcm_token='webpush:<subscription
//   JSON>'. FCM audience queries filter that prefix out.
// - VAPID keys are generated once and persisted in the existing
//   `cloud_sql_meta` table by cloudSqlPersistence (private key AES-GCM
//   encrypted with a key derived from the persisted JWT access secret),
//   then hydrated here — same pattern as the JWT secrets. Env vars
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY override when set.
import crypto from 'crypto';
import * as webpush from 'web-push';
import { db, uid } from './db.ts';

export interface WebPushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  expirationTime?: number | null;
}

export interface WebPushDeliverySummary {
  web_push_enabled: boolean;
  reason?: string;
  targeted_subscriptions: number;
  sent_count: number;
  failed_count: number;
  deactivated_subscriptions: number;
}

export type WebPushTransport = (
  subscription: WebPushSubscriptionInput,
  payload: string
) => Promise<{ statusCode: number }>;

const TOKEN_PREFIX = 'webpush:';
export const WEB_PUSH_PLATFORM = 'web-push';

let vapidKeys: { publicKey: string; privateKey: string } | null = null;
let vapidSource: 'env' | 'cloud_sql_meta' | 'ephemeral' | 'none' = 'none';
let customTransportForTests: WebPushTransport | null = null;

export function setWebPushTransportForTest(transport: WebPushTransport | null): void {
  customTransportForTests = transport;
}

function vapidSubject(): string {
  const raw = String(process.env.VAPID_SUBJECT || '').trim();
  if (raw.startsWith('mailto:') || raw.startsWith('https://')) return raw;
  return 'https://otlobha.pages.dev';
}

function applyVapidKeys(
  keys: { publicKey: string; privateKey: string },
  source: typeof vapidSource
): void {
  vapidKeys = keys;
  vapidSource = source;
  try {
    webpush.setVapidDetails(vapidSubject(), keys.publicKey, keys.privateKey);
  } catch (err) {
    console.warn('[WebPush] setVapidDetails failed:', err instanceof Error ? err.message : err);
    vapidKeys = null;
    vapidSource = 'none';
  }
}

/** Called by cloudSqlPersistence after loading/generating keys in meta. */
export function hydrateWebPushVapidKeys(keys: {
  publicKey?: string | null;
  privateKey?: string | null;
}): void {
  const publicKey = String(keys.publicKey || '').trim();
  const privateKey = String(keys.privateKey || '').trim();
  if (!publicKey || !privateKey) return;
  // Explicit env keys win over persisted ones.
  if (String(process.env.VAPID_PUBLIC_KEY || '').trim() && String(process.env.VAPID_PRIVATE_KEY || '').trim()) return;
  applyVapidKeys({ publicKey, privateKey }, 'cloud_sql_meta');
}

export function generateWebPushVapidKeys(): { publicKey: string; privateKey: string } {
  return webpush.generateVAPIDKeys();
}

function ensureVapidKeys(): { publicKey: string; privateKey: string } | null {
  if (vapidKeys) return vapidKeys;
  const envPublic = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPublic && envPrivate) {
    applyVapidKeys({ publicKey: envPublic, privateKey: envPrivate }, 'env');
    return vapidKeys;
  }
  // Local/dev without Cloud SQL: ephemeral keys keep the flow testable.
  // In production cloudSqlPersistence hydrates the persisted keys during
  // startup hydration, before requests are served, so this branch is not
  // the production path.
  applyVapidKeys(webpush.generateVAPIDKeys(), 'ephemeral');
  return vapidKeys;
}

export function getWebPushPublicKey(): string | null {
  return ensureVapidKeys()?.publicKey || null;
}

export function getWebPushStatus(): {
  configured: boolean;
  source: string;
  active_subscriptions: number;
} {
  let active = 0;
  try {
    active = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM push_device_tokens WHERE is_active = 1 AND platform = 'web-push'"
        )
        .get() as { c: number }
    ).c;
  } catch {
    active = 0;
  }
  return { configured: Boolean(ensureVapidKeys()), source: vapidSource, active_subscriptions: active };
}

// --- Private-key encryption for cloud_sql_meta storage -------------------
function metaEncryptionKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`otlobha-web-push-vapid:${secret}`).digest();
}

export function encryptVapidPrivateKey(privateKey: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', metaEncryptionKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(privateKey, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptVapidPrivateKey(stored: string, secret: string): string | null {
  const raw = String(stored || '').trim();
  if (!raw.startsWith('enc:v1:')) return raw || null; // tolerate plain legacy value
  const parts = raw.split(':');
  if (parts.length !== 5) return null;
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      metaEncryptionKey(secret),
      Buffer.from(parts[2], 'base64url')
    );
    decipher.setAuthTag(Buffer.from(parts[3], 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[4], 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

// --- Subscriptions ---------------------------------------------------------
export function normalizeWebPushSubscription(raw: unknown): WebPushSubscriptionInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const sub = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; expirationTime?: unknown };
  const endpoint = String(sub.endpoint || '').trim();
  const p256dh = String(sub.keys?.p256dh || '').trim();
  const auth = String(sub.keys?.auth || '').trim();
  if (!endpoint.startsWith('https://') || endpoint.length > 2048) return null;
  if (!p256dh || p256dh.length > 512 || !auth || auth.length > 256) return null;
  return {
    endpoint,
    keys: { p256dh, auth },
    expirationTime: typeof sub.expirationTime === 'number' ? sub.expirationTime : null,
  };
}

function subscriptionToken(sub: WebPushSubscriptionInput): string {
  return TOKEN_PREFIX + JSON.stringify({ endpoint: sub.endpoint, keys: sub.keys });
}

function endpointDeviceId(endpoint: string): string {
  return `web_${crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 40)}`;
}

export function registerWebPushSubscription(params: {
  userId: string;
  subscription: WebPushSubscriptionInput;
  deviceLabel?: string | null;
}): { id: string; active_subscriptions: number } {
  const token = subscriptionToken(params.subscription);
  const deviceId = endpointDeviceId(params.subscription.endpoint);
  let recordId = uid('wpush');
  db.transaction(() => {
    const existing = db
      .prepare('SELECT id FROM push_device_tokens WHERE fcm_token = ?')
      .get(token) as { id: string } | undefined;
    if (existing) {
      // Same browser subscription, possibly a different account now:
      // reassign it so notifications follow the signed-in customer and
      // never reach the previous account on this device.
      recordId = existing.id;
      db.prepare(
        `UPDATE push_device_tokens
         SET user_id = ?, user_role = 'customer', device_id = ?, platform = ?,
             device_label = COALESCE(?, device_label),
             is_active = 1, last_seen_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`
      ).run(params.userId, deviceId, WEB_PUSH_PLATFORM, params.deviceLabel || null, recordId);
    } else {
      // A rotated subscription for the same endpoint replaces the old row.
      db.prepare(
        `UPDATE push_device_tokens SET is_active = 0, updated_at = datetime('now')
         WHERE platform = ? AND device_id = ?`
      ).run(WEB_PUSH_PLATFORM, deviceId);
      db.prepare(
        `INSERT INTO push_device_tokens
         (id, user_id, user_role, fcm_token, device_id, platform, app_version, device_label, is_active, last_seen_at, created_at, updated_at)
         VALUES (?, ?, 'customer', ?, ?, ?, 'web', ?, 1, datetime('now'), datetime('now'), datetime('now'))`
      ).run(recordId, params.userId, token, deviceId, WEB_PUSH_PLATFORM, params.deviceLabel || null);
    }
  })();
  const active = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM push_device_tokens WHERE user_id = ? AND user_role = 'customer' AND platform = ? AND is_active = 1"
      )
      .get(params.userId, WEB_PUSH_PLATFORM) as { c: number }
  ).c;
  return { id: recordId, active_subscriptions: active };
}

export function unregisterWebPushSubscription(params: {
  userId: string;
  endpoint: string;
}): { deactivated: number } {
  const deviceId = endpointDeviceId(String(params.endpoint || '').trim());
  const info = db
    .prepare(
      `UPDATE push_device_tokens SET is_active = 0, updated_at = datetime('now')
       WHERE user_id = ? AND user_role = 'customer' AND platform = ? AND device_id = ?`
    )
    .run(params.userId, WEB_PUSH_PLATFORM, deviceId);
  return { deactivated: info.changes };
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  fcm_token: string;
}

function parseStoredSubscription(token: string): WebPushSubscriptionInput | null {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  try {
    return normalizeWebPushSubscription(JSON.parse(token.slice(TOKEN_PREFIX.length)));
  } catch {
    return null;
  }
}

function subscriptionsForAudience(params: {
  targetApp: string;
  recipientId?: string | null;
  targetZone?: string | null;
}): SubscriptionRow[] {
  const app = String(params.targetApp || 'customer').toLowerCase();
  // The website is the customer surface; captain/merchant/admin pushes
  // stay on their apps. 'all' includes customers.
  if (app !== 'customer' && app !== 'all') return [];
  const recipientId = params.recipientId ? String(params.recipientId).trim() : '';
  if (recipientId) {
    return db
      .prepare(
        `SELECT id, user_id, fcm_token FROM push_device_tokens
         WHERE is_active = 1 AND platform = ? AND user_role = 'customer' AND user_id = ?`
      )
      .all(WEB_PUSH_PLATFORM, recipientId) as SubscriptionRow[];
  }
  const zone = params.targetZone && params.targetZone !== 'all' ? String(params.targetZone).trim() : '';
  if (zone) {
    return db
      .prepare(
        `SELECT t.id, t.user_id, t.fcm_token FROM push_device_tokens t
         LEFT JOIN customers cu ON cu.id = t.user_id
         LEFT JOIN service_zones sz ON sz.id = cu.default_zone_id
         WHERE t.is_active = 1 AND t.platform = ? AND t.user_role = 'customer'
           AND (sz.name_ar = ? OR cu.default_zone_id = ?)`
      )
      .all(WEB_PUSH_PLATFORM, zone, zone) as SubscriptionRow[];
  }
  return db
    .prepare(
      `SELECT id, user_id, fcm_token FROM push_device_tokens
       WHERE is_active = 1 AND platform = ? AND user_role = 'customer'`
    )
    .all(WEB_PUSH_PLATFORM) as SubscriptionRow[];
}

export function buildWebPushPayload(params: {
  title: string;
  body: string;
  deepLink?: string;
  notificationId?: string;
  category?: string;
}): string {
  const deepLink = String(params.deepLink || 'notifications').trim() || 'notifications';
  return JSON.stringify({
    title: String(params.title || 'اطلبها').trim() || 'اطلبها',
    body: String(params.body || '').trim(),
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.notificationId ? `otlobha-${params.notificationId}` : 'otlobha',
    data: {
      deepLink,
      notificationId: params.notificationId || '',
      category: params.category || '',
      url: `/?notify=${encodeURIComponent(deepLink)}`,
    },
  });
}

/**
 * Sends a real Web Push to the customer website subscriptions matching the
 * same audience as the in-app notification. Expired subscriptions
 * (404/410 from the push service) are deactivated so they are not retried.
 */
export async function sendWebPushToAudience(params: {
  targetApp: string;
  recipientId?: string | null;
  targetZone?: string | null;
  title: string;
  body: string;
  deepLink?: string;
  notificationId?: string;
  category?: string;
}): Promise<WebPushDeliverySummary> {
  const rows = subscriptionsForAudience(params);
  const summary: WebPushDeliverySummary = {
    web_push_enabled: false,
    targeted_subscriptions: rows.length,
    sent_count: 0,
    failed_count: 0,
    deactivated_subscriptions: 0,
  };
  if (rows.length === 0) {
    summary.reason = 'no_web_subscriptions';
    return summary;
  }
  if (!customTransportForTests && !ensureVapidKeys()) {
    summary.reason = 'vapid_not_configured';
    return summary;
  }
  summary.web_push_enabled = true;
  const payload = buildWebPushPayload(params);
  const transport: WebPushTransport =
    customTransportForTests ||
    (async (subscription, body) => {
      const res = await webpush.sendNotification(subscription, body, { TTL: 60 * 60 * 24 });
      return { statusCode: res.statusCode };
    });

  await Promise.all(
    rows.map(async (row) => {
      const subscription = parseStoredSubscription(row.fcm_token);
      if (!subscription) {
        summary.failed_count += 1;
        return;
      }
      try {
        await transport(subscription, payload);
        summary.sent_count += 1;
      } catch (err) {
        summary.failed_count += 1;
        const statusCode = Number((err as { statusCode?: number })?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          try {
            const info = db
              .prepare(
                "UPDATE push_device_tokens SET is_active = 0, updated_at = datetime('now') WHERE id = ?"
              )
              .run(row.id);
            summary.deactivated_subscriptions += info.changes;
          } catch {
            // cleanup is best-effort; the send already failed
          }
        }
      }
    })
  );
  return summary;
}
