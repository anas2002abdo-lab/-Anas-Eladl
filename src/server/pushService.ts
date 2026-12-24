import fs from 'fs';
import path from 'path';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { db, uid } from './db.ts';
import { sendWebPushToAudience, type WebPushDeliverySummary } from './webPush.ts';
import {
  isCaptainCompatibleWithService,
  type VehicleServiceKey,
} from './vehicleCompatibility.ts';

export type PushUserRole = 'customer' | 'captain' | 'merchant' | 'admin';

export type PushChannelId =
  | 'otlobha_orders_channel'
  | 'otlobha_dispatch_channel'
  | 'otlobha_chat_channel'
  | 'otlobha_admin_channel'
  | 'otlobha_admin_alerts_v2_channel'
  | 'otlobha_tasks_channel'
  | 'otlobha_promos_channel'
  | 'otlobha_urgent_orders_channel';

export interface PushDeliverySummary {
  fcm_enabled: boolean;
  reason?: string;
  targeted_devices: number;
  sent_count: number;
  failed_count: number;
  deactivated_tokens: number;
  topic_sent?: boolean;
  topic_name?: string;
  topic_message_id?: string;
}

export interface PushPayloadInput {
  title: string;
  body: string;
  channelId?: PushChannelId;
  category?: string;
  deepLink?: string;
  notificationId?: string;
  orderId?: string | null;
  tripId?: string | null;
  parcelId?: string | null;
  status?: string | null;
  targetApp?: string;
  urgentOrder?: boolean;
  extraData?: Record<string, string>;
}

export interface MulticastSendResult {
  successCount: number;
  failureCount: number;
  responses: Array<{
    success: boolean;
    messageId?: string;
    errorCode?: string;
    errorMessage?: string;
  }>;
}

export type CustomMulticastTransport = (
  tokens: string[],
  payload: PushPayloadInput,
  channelId: PushChannelId
) => Promise<MulticastSendResult>;

const FCM_ADMIN_APP_NAME = 'otlobha-fcm';
let initializedApp: App | null = null;
let initAttempted = false;
let initSource: 'service_account_json' | 'fcm_env_vars' | 'google_application_credentials' | 'application_default' | 'none' = 'none';
let initProjectId: string | null = null;
let lastFcmError: { code: string; message: string; at: string } | null = null;
let fcmApiDisabled = false;
let customTransportForTests: CustomMulticastTransport | null = null;
const pendingPushPromises = new Set<Promise<unknown>>();

function isFcmApiDisabledError(code: string, msg: string): boolean {
  const lower = String(msg || '').toLowerCase();
  return (
    code === 'messaging/mismatched-credential' ||
    lower.includes('has not been used in project') ||
    lower.includes('fcm.googleapis.com') ||
    lower.includes('cloudmessaging.messages.create')
  );
}

export function setPushTransportForTest(transport: CustomMulticastTransport | null): void {
  customTransportForTests = transport;
}

export async function awaitPendingPushNotifications(timeoutMs = 3500): Promise<void> {
  if (pendingPushPromises.size === 0) return;
  const snapshot = Array.from(pendingPushPromises);
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      Promise.allSettled(snapshot),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function parseServiceAccountFromEnv(): {
  serviceAccount: ServiceAccount;
  source: 'service_account_json' | 'fcm_env_vars';
  projectId: string;
} | null {
  const rawJson = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    try {
      const jsonText = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonText) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
      };
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          serviceAccount: {
            projectId: parsed.project_id,
            clientEmail: parsed.client_email,
            privateKey: parsed.private_key.replace(/\\n/g, '\n'),
          },
          source: 'service_account_json',
          projectId: parsed.project_id,
        };
      }
    } catch (err) {
      console.warn('[FCM] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:', err instanceof Error ? err.message : err);
    }
  }

  const projectId = String(process.env.FCM_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = String(process.env.FCM_CLIENT_EMAIL || process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = String(process.env.FCM_PRIVATE_KEY || process.env.FIREBASE_PRIVATE_KEY || '').trim();

  if (projectId && clientEmail && privateKeyRaw) {
    return {
      serviceAccount: {
        projectId,
        clientEmail,
        privateKey: privateKeyRaw.replace(/\\n/g, '\n'),
      },
      source: 'fcm_env_vars',
      projectId,
    };
  }

  return null;
}

function ensureFirebaseAdmin(): App | null {
  if (initializedApp) return initializedApp;
  if (initAttempted) return null;
  initAttempted = true;

  const existingNamed = getApps().find((a) => a.name === FCM_ADMIN_APP_NAME);
  if (existingNamed) {
    initializedApp = existingNamed;
    return initializedApp;
  }

  const parsed = parseServiceAccountFromEnv();
  if (parsed) {
    try {
      initializedApp = initializeApp(
        {
          credential: cert(parsed.serviceAccount),
          projectId: parsed.projectId,
        },
        FCM_ADMIN_APP_NAME
      );
      initSource = parsed.source;
      initProjectId = parsed.projectId;
      console.log(`[FCM] Firebase Admin SDK initialized via ${initSource} (project: ${initProjectId})`);
      return initializedApp;
    } catch (err) {
      console.error('[FCM] Firebase Admin initialization failed:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  const gac = String(process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  let fallbackConfigProjectId = '';
  if (Boolean(process.env.K_SERVICE)) {
    try {
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
        fallbackConfigProjectId = String(cfg?.projectId || '').trim();
      }
    } catch {
      // ignore missing/malformed config
    }
  }
  const explicitProjectId = String(
    process.env.FCM_PROJECT_ID ||
      process.env.FIREBASE_PROJECT_ID ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      fallbackConfigProjectId ||
      ''
  ).trim();
  const isAiStudioPreviewProject = /^ais-/i.test(explicitProjectId);
  const canUseAdc =
    (Boolean(gac) && fs.existsSync(gac)) ||
    (Boolean(explicitProjectId) && !isAiStudioPreviewProject);

  if (canUseAdc) {
    try {
      initializedApp = initializeApp(
        explicitProjectId
          ? {
              credential: applicationDefault(),
              projectId: explicitProjectId,
            }
          : {
              credential: applicationDefault(),
            },
        FCM_ADMIN_APP_NAME
      );
      initSource = gac ? 'google_application_credentials' : 'application_default';
      initProjectId = explicitProjectId || (initializedApp.options?.projectId ?? null);
      console.log(`[FCM] Firebase Admin SDK initialized via ${initSource} (project: ${initProjectId || 'auto'})`);
      return initializedApp;
    } catch (err) {
      console.warn('[FCM] applicationDefault() initialization failed:', err instanceof Error ? err.message : err);
    }
  }

  console.info(
    '[FCM] Push delivery skipped in preview/local environment (set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID on Cloud Run to enable live FCM). In-app notifications and WebSocket alerts remain active.'
  );
  return null;
}

export async function probeFcmAuth(): Promise<{
  ok: boolean;
  code?: string;
  message: string;
}> {
  const app = ensureFirebaseAdmin();
  if (!app) {
    return {
      ok: false,
      code: 'fcm_not_configured',
      message: 'لم يتم تهيئة Firebase Admin SDK على الخادم (أضف FIREBASE_SERVICE_ACCOUNT_JSON).',
    };
  }
  try {
    await getMessaging(app).send(
      {
        token: 'probe_invalid_token_check_auth_only',
        notification: { title: 'probe', body: 'probe' },
      },
      true
    );
    fcmApiDisabled = false;
    return { ok: true, message: 'اتصال Firebase Cloud Messaging مفعل ويعمل بنجاح.' };
  } catch (err: any) {
    const code = String(err?.code || 'unknown');
    const msg = String(err?.message || err);
    if (
      code === 'messaging/invalid-argument' ||
      code === 'messaging/registration-token-not-registered' ||
      code === 'messaging/invalid-registration-token'
    ) {
      fcmApiDisabled = false;
      return { ok: true, code, message: 'صلاحيات Firebase Cloud Messaging (FCM v1) مفعلة وتعمل بنجاح.' };
    }
    if (isFcmApiDisabledError(code, msg)) {
      fcmApiDisabled = true;
    }
    lastFcmError = { code, message: msg, at: new Date().toISOString() };
    return {
      ok: false,
      code,
      message:
        code === 'messaging/mismatched-credential' || msg.includes('cloudmessaging.messages.create')
          ? `صلاحية إرسال إشعارات FCM غير مفعلة على الخادم (${code}): يرجى إضافة FIREBASE_SERVICE_ACCOUNT_JSON من مشروع Firebase الصحيح أو منح صلاحية Firebase Cloud Messaging API Admin لحساب خدمة Cloud Run.`
          : `فشل التحقق من FCM (${code}): ${msg}`,
    };
  }
}

export function getFcmStatus(): {
  configured: boolean;
  source: string;
  project_id: string | null;
  last_error: { code: string; message: string; at: string } | null;
  registered_devices: {
    total: number;
    customer: number;
    captain: number;
    merchant: number;
    admin: number;
  };
} {
  const app = ensureFirebaseAdmin();
  const total = (
    db.prepare('SELECT COUNT(*) as c FROM push_device_tokens WHERE is_active = 1').get() as { c: number }
  ).c;
  const customer = (
    db
      .prepare("SELECT COUNT(*) as c FROM push_device_tokens WHERE is_active = 1 AND user_role = 'customer'")
      .get() as { c: number }
  ).c;
  const captain = (
    db
      .prepare("SELECT COUNT(*) as c FROM push_device_tokens WHERE is_active = 1 AND user_role = 'captain'")
      .get() as { c: number }
  ).c;
  const merchant = (
    db
      .prepare("SELECT COUNT(*) as c FROM push_device_tokens WHERE is_active = 1 AND user_role = 'merchant'")
      .get() as { c: number }
  ).c;
  const admin = (
    db
      .prepare("SELECT COUNT(*) as c FROM push_device_tokens WHERE is_active = 1 AND user_role = 'admin'")
      .get() as { c: number }
  ).c;

  return {
    configured: Boolean((app && !fcmApiDisabled) || customTransportForTests),
    source: customTransportForTests ? 'test_transport' : initSource,
    project_id: initProjectId,
    last_error: lastFcmError,
    registered_devices: { total, customer, captain, merchant, admin },
  };
}

export function resolveChannelId(category?: string, deepLink?: string, targetApp?: string): PushChannelId {
  const dl = String(deepLink || '').toLowerCase();
  const cat = String(category || '').toLowerCase();
  if (dl.includes('task') || cat === 'task') return 'otlobha_tasks_channel';
  if (dl.includes('chat')) return 'otlobha_chat_channel';
  if (cat === 'promo' || dl === 'offers' || dl === 'promo') return 'otlobha_admin_channel';
  if (
    (targetApp === 'captain' || targetApp === 'merchant') &&
    (cat === 'operational' || dl === 'orders' || dl === 'order' || dl === 'trip' || dl === 'rides' || dl === 'parcels')
  ) {
    return 'otlobha_dispatch_channel';
  }
  if (targetApp === 'admin') {
    return 'otlobha_admin_alerts_v2_channel';
  }
  if (
    cat === 'compliance' ||
    cat === 'alert' ||
    dl === 'notifications' ||
    dl === 'profile' ||
    dl === 'kyc_upload' ||
    dl === 'verify_email'
  ) {
    return 'otlobha_admin_channel';
  }
  return 'otlobha_orders_channel';
}

export function registerDeviceToken(params: {
  userId: string;
  userRole: PushUserRole;
  fcmToken: string;
  deviceId?: string | null;
  platform?: string | null;
  appVersion?: string | null;
  deviceLabel?: string | null;
}): { id: string; user_id: string; user_role: PushUserRole; device_id: string | null; active_devices: number } {
  const cleanToken = String(params.fcmToken || '').trim();
  const cleanDeviceId = params.deviceId ? String(params.deviceId).trim().slice(0, 120) : null;
  const cleanPlatform = ['android', 'ios', 'web'].includes(String(params.platform || '').toLowerCase())
    ? String(params.platform).toLowerCase()
    : 'android';
  const cleanAppVersion = params.appVersion ? String(params.appVersion).trim().slice(0, 40) : null;
  const cleanDeviceLabel = params.deviceLabel ? String(params.deviceLabel).trim().slice(0, 120) : null;

  let recordId = uid('fcm');

  db.transaction(() => {
    // If this physical device rotated its FCM token for the same account, deactivate old token(s) on that same device_id
    if (cleanDeviceId) {
      db.prepare(
        `UPDATE push_device_tokens
         SET is_active = 0, updated_at = datetime('now')
         WHERE user_id = ? AND user_role = ? AND device_id = ? AND fcm_token != ?`
      ).run(params.userId, params.userRole, cleanDeviceId, cleanToken);
    }

    const existing = db
      .prepare('SELECT id FROM push_device_tokens WHERE fcm_token = ?')
      .get(cleanToken) as { id: string } | undefined;

    if (existing) {
      recordId = existing.id;
      db.prepare(
        `UPDATE push_device_tokens
         SET user_id = ?, user_role = ?, device_id = COALESCE(?, device_id),
             platform = ?, app_version = COALESCE(?, app_version),
             device_label = COALESCE(?, device_label),
             is_active = 1, last_seen_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        params.userId,
        params.userRole,
        cleanDeviceId,
        cleanPlatform,
        cleanAppVersion,
        cleanDeviceLabel,
        recordId
      );
    } else {
      db.prepare(
        `INSERT INTO push_device_tokens
         (id, user_id, user_role, fcm_token, device_id, platform, app_version, device_label, is_active, last_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'), datetime('now'))`
      ).run(
        recordId,
        params.userId,
        params.userRole,
        cleanToken,
        cleanDeviceId,
        cleanPlatform,
        cleanAppVersion,
        cleanDeviceLabel
      );
    }
  })();

  const activeDevices = (
    db
      .prepare('SELECT COUNT(*) as c FROM push_device_tokens WHERE user_id = ? AND user_role = ? AND is_active = 1')
      .get(params.userId, params.userRole) as { c: number }
  ).c;

  return {
    id: recordId,
    user_id: params.userId,
    user_role: params.userRole,
    device_id: cleanDeviceId,
    active_devices: activeDevices,
  };
}

export function registerGuestDeviceToken(params: {
  fcmToken: string;
  deviceId: string;
  platform?: string | null;
  appVersion?: string | null;
  deviceLabel?: string | null;
  userRole?: PushUserRole;
}): { id: string; user_id: string; user_role: PushUserRole; device_id: string | null; active_devices: number } {
  const cleanDeviceId = String(params.deviceId || '').trim().slice(0, 100);
  const role: PushUserRole =
    params.userRole === 'captain' ? 'captain' : params.userRole === 'merchant' ? 'merchant' : 'customer';
  const existing = db
    .prepare('SELECT user_id, user_role FROM push_device_tokens WHERE fcm_token = ? LIMIT 1')
    .get(String(params.fcmToken || '').trim()) as { user_id?: string; user_role?: PushUserRole } | undefined;

  // Never downgrade a logged-in customer's token back to guest_ if it already belongs to a real user
  const effectiveUserId =
    existing?.user_id && !String(existing.user_id).startsWith('guest_')
      ? String(existing.user_id)
      : `guest_${cleanDeviceId}`;
  const effectiveRole: PushUserRole =
    existing?.user_id && !String(existing.user_id).startsWith('guest_') && existing.user_role
      ? existing.user_role
      : role;

  return registerDeviceToken({
    userId: effectiveUserId,
    userRole: effectiveRole,
    fcmToken: params.fcmToken,
    deviceId: cleanDeviceId,
    platform: params.platform,
    appVersion: params.appVersion,
    deviceLabel: params.deviceLabel,
  });
}

export function unregisterDeviceToken(params: {
  userId: string;
  userRole: PushUserRole;
  fcmToken?: string | null;
  deviceId?: string | null;
}): { deactivated: number } {
  const cleanToken = params.fcmToken ? String(params.fcmToken).trim() : '';
  const cleanDeviceId = params.deviceId ? String(params.deviceId).trim() : '';

  if (cleanToken) {
    const info = db
      .prepare(
        `UPDATE push_device_tokens
         SET is_active = 0, updated_at = datetime('now')
         WHERE user_id = ? AND user_role = ? AND fcm_token = ?`
      )
      .run(params.userId, params.userRole, cleanToken);
    return { deactivated: info.changes };
  }

  if (cleanDeviceId) {
    const info = db
      .prepare(
        `UPDATE push_device_tokens
         SET is_active = 0, updated_at = datetime('now')
         WHERE user_id = ? AND user_role = ? AND device_id = ?`
      )
      .run(params.userId, params.userRole, cleanDeviceId);
    return { deactivated: info.changes };
  }

  return { deactivated: 0 };
}


const CAPTAIN_DISPATCH_DEEP_LINKS = new Set([
  'order',
  'trip',
  'parcel',
  'parcels',
  'ride_offer',
  'cargo',
  'cargo_move',
]);

/** A dispatch notification invites a captain to take a new task. Chat,
 * wallet, profile and general announcements are not dispatch and keep
 * reaching the captain while he is not receiving orders. */
export function isCaptainDispatchNotification(params: {
  targetApp?: string | null;
  category?: string | null;
  deepLink?: string | null;
  channelId?: string | null;
  urgentOrder?: boolean;
  extraData?: Record<string, string> | null;
}): boolean {
  const app = String(params.targetApp || '').toLowerCase();
  if (app !== 'captain' && app !== 'all') return false;
  const category = String(params.category || 'operational').toLowerCase();
  if (category !== 'operational' && category !== 'alert') return false;
  const deepLink = String(params.deepLink || '').trim().toLowerCase().split(':')[0];
  const extraDeepLink = String(params.extraData?.deep_link || '').trim().toLowerCase().split(':')[0];
  if (deepLink.includes('chat') || extraDeepLink.includes('chat')) return false;
  return Boolean(
    params.urgentOrder ||
      params.channelId === 'otlobha_dispatch_channel' ||
      params.channelId === 'otlobha_urgent_orders_channel' ||
      CAPTAIN_DISPATCH_DEEP_LINKS.has(deepLink) ||
      CAPTAIN_DISPATCH_DEEP_LINKS.has(extraDeepLink)
  );
}

/** Which captain service a dispatch invitation belongs to. A cargo-only
 * captain must never be invited to a product order (and vice versa), so
 * the audience is filtered by this key, not just by availability. */
export function captainDispatchServiceKey(params: {
  deepLink?: string | null;
  orderId?: string | null;
  tripId?: string | null;
  parcelId?: string | null;
  extraData?: Record<string, string> | null;
}): VehicleServiceKey | null {
  const extra = params.extraData || {};
  if (String(extra.cargo_move_id || '').trim()) return 'cargo';
  const declared = String(extra.service_type || extra.serviceType || '').trim().toLowerCase();
  if (declared === 'stores' || declared === 'pharmacy' || declared === 'products') return 'stores';
  if (declared === 'parcels' || declared === 'parcel') return 'parcels';
  if (declared === 'rides' || declared === 'ride' || declared === 'trip') return 'rides';
  if (declared === 'cargo' || declared === 'cargo_moving' || declared === 'moving') return 'cargo';
  if (params.orderId) return 'stores';
  if (params.tripId) return 'rides';
  if (params.parcelId) return 'parcels';
  const deepLink = String(params.deepLink || extra.deep_link || '')
    .trim()
    .toLowerCase()
    .split(':')[0];
  if (deepLink === 'order') return 'stores';
  if (deepLink === 'trip' || deepLink === 'ride_offer') return 'rides';
  if (deepLink === 'parcel' || deepLink === 'parcels') return 'parcels';
  if (deepLink === 'cargo' || deepLink === 'cargo_move') return 'cargo';
  return null;
}

export function getAvailableCaptainIdsForDispatch(
  serviceKey?: VehicleServiceKey | null
): string[] {
  try {
    const rows = db
      .prepare(
        `SELECT id, vehicle_type, allowed_services_json, is_eligible_for_rides FROM captains
         WHERE verification_status = 'approved' AND availability_status = 'available'`
      )
      .all() as Array<Record<string, unknown>>;
    return rows
      .filter(
        (r) => !serviceKey || isCaptainCompatibleWithService(r, serviceKey).compatible
      )
      .map((r) => String(r.id));
  } catch {
    return [];
  }
}

function captainIsAvailableForDispatch(
  captainId: string,
  serviceKey?: VehicleServiceKey | null
): boolean {
  try {
    const row = db
      .prepare(
        `SELECT verification_status, availability_status, vehicle_type,
                allowed_services_json, is_eligible_for_rides
         FROM captains WHERE id = ?`
      )
      .get(captainId) as Record<string, unknown> | undefined;
    if (row?.verification_status !== 'approved' || row?.availability_status !== 'available') {
      return false;
    }
    return !serviceKey || isCaptainCompatibleWithService(row, serviceKey).compatible;
  } catch {
    return false;
  }
}

/** The captain already owns this task (accepted/manual assignment), so a
 * ready/cancel update about it is not a new-order invitation. A timed
 * offer, a dedicated-store invitation and a preferred-trip invitation are
 * not ownership yet and require the captain to be receiving orders. */
function captainAlreadyOwnsDispatchTask(params: {
  recipientId: string;
  orderId?: string | null;
  tripId?: string | null;
  parcelId?: string | null;
  extraData?: Record<string, string> | null;
}): boolean {
  try {
    if (params.orderId) {
      const row = db
        .prepare('SELECT captain_id, captain_offer_status FROM orders WHERE id = ?')
        .get(params.orderId) as { captain_id?: string | null; captain_offer_status?: string | null } | undefined;
      return Boolean(
        row &&
          String(row.captain_id || '') === params.recipientId &&
          String(row.captain_offer_status || '') !== 'offered'
      );
    }
    if (params.tripId) {
      const row = db.prepare('SELECT captain_id FROM trips WHERE id = ?').get(params.tripId) as
        | { captain_id?: string | null }
        | undefined;
      return Boolean(row && String(row.captain_id || '') === params.recipientId);
    }
    if (params.parcelId) {
      const row = db.prepare('SELECT captain_id FROM deliveries WHERE id = ?').get(params.parcelId) as
        | { captain_id?: string | null }
        | undefined;
      return Boolean(row && String(row.captain_id || '') === params.recipientId);
    }
    const cargoId = String(params.extraData?.cargo_move_id || '').trim();
    if (cargoId) {
      const row = db.prepare('SELECT captain_id FROM cargo_move_requests WHERE id = ?').get(cargoId) as
        | { captain_id?: string | null }
        | undefined;
      return Boolean(row && String(row.captain_id || '') === params.recipientId);
    }
  } catch {
    return false;
  }
  return false;
}

export function getActiveTokensForAudience(params: {
  targetApp: string;
  recipientId?: string | null;
  targetZone?: string | null;
  category?: string | null;
  captainRecipientIds?: string[] | null;
}): string[] {
  const app = String(params.targetApp || 'customer').toLowerCase();
  const recipientId = params.recipientId ? String(params.recipientId).trim() : '';
  const zone = params.targetZone && params.targetZone !== 'all' ? String(params.targetZone).trim() : '';
  const isOperational = String(params.category || '').toLowerCase() === 'operational';

  if (recipientId) {
    const roles: PushUserRole[] =
      app === 'captain'
        ? ['captain']
        : app === 'merchant'
        ? ['merchant']
        : app === 'customer'
        ? ['customer']
        : app === 'admin'
        ? ['admin']
        : ['customer', 'captain', 'merchant', 'admin'];
    const placeholders = roles.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT DISTINCT fcm_token FROM push_device_tokens
         WHERE is_active = 1 AND user_id = ? AND user_role IN (${placeholders})`
      )
      .all(recipientId, ...roles) as Array<{ fcm_token: string }>;
    return rows.map((r) => r.fcm_token).filter((t) => !t.startsWith('webpush:'));
  }

  const tokens = new Set<string>();

  if (app === 'captain' || app === 'all') {
    if (Array.isArray(params.captainRecipientIds)) {
      // Dispatch: only the named, currently-available captains. Never fall
      // back to every captain token when that list is empty.
      const ids = Array.from(new Set(params.captainRecipientIds.map((v) => String(v || '').trim()).filter(Boolean)));
      if (ids.length > 0) {
        const placeholders = ids.map(() => '?').join(', ');
        const rows = db
          .prepare(
            `SELECT DISTINCT t.fcm_token
             FROM push_device_tokens t
             JOIN captains c ON c.id = t.user_id
             WHERE t.is_active = 1 AND t.user_role = 'captain'
               AND c.id IN (${placeholders})
               AND c.verification_status = 'approved'
               AND c.availability_status = 'available'`
          )
          .all(...ids) as Array<{ fcm_token: string }>;
        for (const r of rows) tokens.add(r.fcm_token);
      }
    } else if (zone && !isOperational) {
      const zoneRows = db
        .prepare(
          `SELECT DISTINCT t.fcm_token
           FROM push_device_tokens t
           JOIN captains c ON c.id = t.user_id
           WHERE t.is_active = 1 AND t.user_role = 'captain'
             AND (c.zone_name = ? OR c.zone_name LIKE ?)`
        )
        .all(zone, `%${zone}%`) as Array<{ fcm_token: string }>;
      for (const r of zoneRows) tokens.add(r.fcm_token);
    }

    // For operational order/trip dispatch (or when zone-filtered captain query yields 0 tokens),
    // broadcast to all active non-suspended captains with registered tokens so no new order alert is silently dropped.
    if (!Array.isArray(params.captainRecipientIds) && (isOperational || !zone || tokens.size === 0)) {
      const rows = db
        .prepare(
          `SELECT DISTINCT t.fcm_token
           FROM push_device_tokens t
           LEFT JOIN captains c ON c.id = t.user_id
           WHERE t.is_active = 1 AND t.user_role = 'captain'
             AND (c.id IS NULL OR COALESCE(c.verification_status, 'approved') NOT IN ('suspended', 'rejected'))`
        )
        .all() as Array<{ fcm_token: string }>;
      for (const r of rows) tokens.add(r.fcm_token);
    }
  }

  if (app === 'customer' || app === 'all') {
    const rows = zone
      ? (db
          .prepare(
            `SELECT DISTINCT t.fcm_token
             FROM push_device_tokens t
             LEFT JOIN customers cu ON cu.id = t.user_id
             LEFT JOIN service_zones sz ON sz.id = cu.default_zone_id
             WHERE t.is_active = 1 AND t.user_role = 'customer'
               AND (sz.name_ar = ? OR cu.default_zone_id = ?)`
          )
          .all(zone, zone) as Array<{ fcm_token: string }>)
      : (db
          .prepare(
            `SELECT DISTINCT fcm_token FROM push_device_tokens
             WHERE is_active = 1 AND user_role = 'customer'`
          )
          .all() as Array<{ fcm_token: string }>);
    for (const r of rows) tokens.add(r.fcm_token);
  }

  if (app === 'merchant' || app === 'all') {
    const rows = zone
      ? (db
          .prepare(
            `SELECT DISTINCT t.fcm_token
             FROM push_device_tokens t
             JOIN merchants m ON m.id = t.user_id
             WHERE t.is_active = 1 AND t.user_role = 'merchant'
               AND (m.zone_name = ? OR m.zone_name LIKE ?)`
          )
          .all(zone, `%${zone}%`) as Array<{ fcm_token: string }>)
      : (db
          .prepare(
            `SELECT DISTINCT fcm_token FROM push_device_tokens
             WHERE is_active = 1 AND user_role = 'merchant'`
          )
          .all() as Array<{ fcm_token: string }>);
    for (const r of rows) tokens.add(r.fcm_token);
  }

  if (app === 'admin') {
    const rows = db
      .prepare(
        `SELECT DISTINCT t.fcm_token
         FROM push_device_tokens t
         JOIN admin_users a ON a.id = t.user_id
         WHERE t.is_active = 1 AND t.user_role = 'admin' AND a.is_active = 1`
      )
      .all() as Array<{ fcm_token: string }>;
    for (const r of rows) tokens.add(r.fcm_token);
  }

  return Array.from(tokens).filter((t) => !t.startsWith('webpush:'));
}

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);


const PAYMENT_LABELS_AR: Record<string, string> = {
  cash: 'كاش عند الاستلام',
  vodafone_cash: 'فودافون كاش',
  instapay: 'إنستا باي',
  network: 'شبكة / POS عند الاستلام',
  wallet: 'محفظة إلكترونية',
};

/** Details shown on the floating urgent-order window (merchant/captain):
 * order number, zone, items count, payment method and order time. */
export function urgentOrderOverlayData(orderId: string): Record<string, string> {
  try {
    const row = db
      .prepare(
        `SELECT order_number, zone_name, payment_method, items_json, created_at
         FROM orders WHERE id = ?`
      )
      .get(orderId) as
      | {
          order_number?: string;
          zone_name?: string;
          payment_method?: string;
          items_json?: string;
          created_at?: string;
        }
      | undefined;
    if (!row) return {};
    let itemsCount = 0;
    try {
      const items = JSON.parse(String(row.items_json || '[]'));
      if (Array.isArray(items)) itemsCount = items.length;
    } catch {}
    let orderTime = '';
    if (row.created_at) {
      const parsed = new Date(row.created_at);
      if (!Number.isNaN(parsed.getTime())) {
        orderTime = new Intl.DateTimeFormat('ar-EG', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Africa/Cairo',
        }).format(parsed);
      }
    }
    const payment = String(row.payment_method || 'cash').trim().toLowerCase();
    return {
      order_number: String(row.order_number || ''),
      zone_name: String(row.zone_name || ''),
      items_count: itemsCount > 0 ? String(itemsCount) : '',
      payment_method: PAYMENT_LABELS_AR[payment] || payment,
      order_time: orderTime,
    };
  } catch {
    return {};
  }
}

export function buildFcmDataMap(payload: PushPayloadInput, channelId: PushChannelId): Record<string, string> {
  const data: Record<string, string> = {
    click_action: 'FLUTTER_NOTIFICATION_CLICK',
    channel_id: channelId,
    title_ar: String(payload.title || ''),
    body_ar: String(payload.body || ''),
    category: String(payload.category || 'operational'),
    deep_link: String(payload.deepLink || 'notifications'),
    target_app: String(payload.targetApp || 'customer'),
  };
  if (payload.notificationId) data.notification_id = String(payload.notificationId);
  if (payload.orderId) data.order_id = String(payload.orderId);
  if (payload.tripId) data.trip_id = String(payload.tripId);
  if (payload.parcelId) data.parcel_id = String(payload.parcelId);
  if (payload.status) data.status = String(payload.status);
  if (payload.urgentOrder) {
    data.urgent_order = '1';
    data.urgent_timeout_seconds = '90';
  }
  if (payload.extraData) {
    for (const [k, v] of Object.entries(payload.extraData)) {
      if (v !== undefined && v !== null) data[k] = String(v);
    }
  }
  return data;
}

export function buildAndroidPushConfig(payload: PushPayloadInput, channelId: PushChannelId) {
  if (payload.urgentOrder) {
    // Truly data-only: an android.notification block makes Android render a
    // normal tray notification itself and the app background handler (which
    // raises the full-screen swipe alert) is not invoked while closed.
    return {
      priority: 'high' as const,
      ttl: 5 * 60 * 1000,
      directBootOk: true,
    };
  }
  const collapseTag = payload.orderId
    ? `order_${payload.orderId}`
    : payload.tripId
    ? `trip_${payload.tripId}`
    : payload.notificationId || undefined;
  return {
    priority: 'high' as const,
    ttl: 3600 * 1000,
    collapseKey: collapseTag,
    directBootOk: true,
    notification: {
      channelId,
      sound: 'default',
      defaultVibrateTimings: true,
      visibility: 'public' as const,
      priority: 'max' as const,
      clickAction: 'FLUTTER_NOTIFICATION_CLICK',
      tag: collapseTag,
    },
  };
}

export async function sendPushToTokens(
  tokens: string[],
  payload: PushPayloadInput
): Promise<PushDeliverySummary> {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => String(t || '').trim()).filter(Boolean)));
  if (uniqueTokens.length === 0) {
    return {
      fcm_enabled: Boolean(ensureFirebaseAdmin() || customTransportForTests),
      reason: 'no_registered_devices',
      targeted_devices: 0,
      sent_count: 0,
      failed_count: 0,
      deactivated_tokens: 0,
    };
  }

  const channelId = payload.urgentOrder ? 'otlobha_urgent_orders_channel' : payload.channelId || resolveChannelId(payload.category, payload.deepLink, payload.targetApp);
  const app = customTransportForTests ? null : ensureFirebaseAdmin();

  if (!customTransportForTests && (!app || fcmApiDisabled)) {
    return {
      fcm_enabled: false,
      reason: fcmApiDisabled ? 'fcm_api_disabled' : 'fcm_not_configured',
      targeted_devices: uniqueTokens.length,
      sent_count: 0,
      failed_count: 0,
      deactivated_tokens: 0,
    };
  }

  const dataMap = buildFcmDataMap(payload, channelId);
  let sentCount = 0;
  let failedCount = 0;
  let deactivatedCount = 0;

  // FCM sendEachForMulticast supports up to 500 tokens per batch
  const CHUNK_SIZE = 500;
  for (let i = 0; i < uniqueTokens.length; i += CHUNK_SIZE) {
    const chunk = uniqueTokens.slice(i, i + CHUNK_SIZE);
    try {
      let batchResult: MulticastSendResult;
      if (customTransportForTests) {
        batchResult = await customTransportForTests(chunk, payload, channelId);
      } else {
        const res = await getMessaging(app!).sendEachForMulticast({
          tokens: chunk,
          // Urgent merchant/captain orders are data-only so the app can
          // raise its full-screen swipe alert instead of a tray notice.
          ...(payload.urgentOrder
            ? {}
            : { notification: { title: payload.title, body: payload.body } }),
          data: dataMap,
          android: buildAndroidPushConfig(payload, channelId),
          apns: {
            headers: {
              'apns-priority': '10',
            },
            payload: {
              aps: {
                sound: 'default',
                badge: 1,
                contentAvailable: true,
              },
            },
          },
        });
        batchResult = {
          successCount: res.successCount,
          failureCount: res.failureCount,
          responses: res.responses.map((r) => ({
            success: r.success,
            messageId: r.messageId,
            errorCode: r.error?.code,
            errorMessage: r.error?.message,
          })),
        };
      }

      sentCount += batchResult.successCount;
      failedCount += batchResult.failureCount;

      const staleTokens: string[] = [];
      batchResult.responses.forEach((resp, idx) => {
        if (!resp.success) {
          if (resp.errorCode && INVALID_TOKEN_CODES.has(resp.errorCode)) {
            staleTokens.push(chunk[idx]);
          } else if (resp.errorCode || resp.errorMessage) {
            lastFcmError = {
              code: String(resp.errorCode || 'fcm_send_failed'),
              message: String(resp.errorMessage || 'FCM delivery failed'),
              at: new Date().toISOString(),
            };
            console.error(`[FCM] Delivery error (${lastFcmError.code}): ${lastFcmError.message}`);
          }
        }
      });

      if (staleTokens.length > 0) {
        const deactivateStmt = db.prepare(
          "UPDATE push_device_tokens SET is_active = 0, updated_at = datetime('now') WHERE fcm_token = ?"
        );
        db.transaction(() => {
          for (const badToken of staleTokens) {
            const info = deactivateStmt.run(badToken);
            deactivatedCount += info.changes;
          }
        })();
      }
    } catch (err: any) {
      const code = String(err?.code || 'fcm_batch_error');
      const msg = err instanceof Error ? err.message : String(err);
      lastFcmError = { code, message: msg, at: new Date().toISOString() };
      if (isFcmApiDisabledError(code, msg)) {
        if (!fcmApiDisabled) {
          fcmApiDisabled = true;
          console.warn(`[FCM] Disabling live FCM dispatch until credentials/API are configured (${code}).`);
        }
      } else {
        console.error(`[FCM] Batch multicast send error (${code}):`, msg);
      }
      failedCount += chunk.length;
    }
  }

  return {
    fcm_enabled: true,
    targeted_devices: uniqueTokens.length,
    sent_count: sentCount,
    failed_count: failedCount,
    deactivated_tokens: deactivatedCount,
  };
}

export async function sendPushToTopic(
  topic: string,
  payload: PushPayloadInput
): Promise<{ ok: boolean; topic: string; messageId?: string; errorCode?: string; errorMessage?: string }> {
  const cleanTopic = String(topic || '')
    .trim()
    .replace(/[^a-zA-Z0-9-_.~%]/g, '_');
  if (!cleanTopic) {
    return { ok: false, topic: '', errorCode: 'invalid_topic', errorMessage: 'Empty FCM topic' };
  }
  const channelId = payload.urgentOrder ? 'otlobha_urgent_orders_channel' : payload.channelId || resolveChannelId(payload.category, payload.deepLink, payload.targetApp);
  const app = customTransportForTests ? null : ensureFirebaseAdmin();
  if (!app || fcmApiDisabled) {
    return {
      ok: false,
      topic: cleanTopic,
      errorCode: fcmApiDisabled ? 'fcm_api_disabled' : 'fcm_not_configured',
      errorMessage: fcmApiDisabled ? 'FCM API disabled for current project' : 'FCM Admin not configured',
    };
  }
  const dataMap = buildFcmDataMap(payload, channelId);
  try {
    const messageId = await getMessaging(app).send({
      topic: cleanTopic,
      ...(payload.urgentOrder
        ? {}
        : { notification: { title: payload.title, body: payload.body } }),
      data: dataMap,
      android: buildAndroidPushConfig(payload, channelId),
      apns: {
        headers: {
          'apns-priority': '10',
        },
        payload: {
          aps: {
            sound: 'default',
            badge: 1,
            contentAvailable: true,
          },
        },
      },
    });
    return { ok: true, topic: cleanTopic, messageId };
  } catch (err: any) {
    const code = String(err?.code || 'fcm_topic_error');
    const msg = err instanceof Error ? err.message : String(err);
    lastFcmError = { code, message: msg, at: new Date().toISOString() };
    if (isFcmApiDisabledError(code, msg)) {
      if (!fcmApiDisabled) {
        fcmApiDisabled = true;
        console.warn(`[FCM] Disabling live FCM topic dispatch until credentials/API are configured (${code}).`);
      }
    } else {
      console.error(`[FCM] Topic send error (${cleanTopic}) [${code}]:`, msg);
    }
    return { ok: false, topic: cleanTopic, errorCode: code, errorMessage: msg };
  }
}

/**
 * Persists a notification into the existing `notifications` table AND dispatches real FCM Push Notifications
 * to all active devices matching the target audience. Preserves 100% of existing in-app notifications behavior.
 */
export interface NotificationCreatedEvent {
  id: string;
  targetApp: string;
  targetZone: string;
  recipientId: string | null;
  captainRecipientIds?: string[] | null;
  category: string;
  titleAr: string;
  bodyAr: string;
  deepLink: string;
  channelId: PushChannelId;
  orderId?: string | null;
  tripId?: string | null;
  parcelId?: string | null;
  status?: string | null;
  extraData?: Record<string, string>;
  createdAt: string;
}

type NotificationCreatedListener = (event: NotificationCreatedEvent) => void;
let notificationCreatedListener: NotificationCreatedListener | null = null;

export function setNotificationCreatedListener(listener: NotificationCreatedListener | null): void {
  notificationCreatedListener = listener;
}

export const MAX_NOTIFICATIONS_KEEP = Math.max(
  5,
  Math.min(100, Math.floor(Number(process.env.MAX_NOTIFICATIONS_KEEP || 20)) || 20)
);

/**
 * Automatically enforces the notification cap **per target_app** across the `notifications` table,
 * keeping the newest `maxKeep` notifications (default 20) for each app ('customer', 'captain', 'merchant', 'admin', 'all')
 * so admin SLA alerts never overwrite customer, merchant, or captain notifications.
 */
export function pruneNotificationsToLimit(maxKeep = MAX_NOTIFICATIONS_KEEP): number {
  const safeKeep = Number.isFinite(Number(maxKeep))
    ? Math.max(0, Math.min(100, Math.floor(Number(maxKeep))))
    : MAX_NOTIFICATIONS_KEEP;
  try {
    if (safeKeep === 0) {
      const res = db.prepare('DELETE FROM notifications').run();
      return Number(res.changes || 0);
    }
    const appTargets = db
      .prepare('SELECT DISTINCT target_app FROM notifications')
      .all() as Array<{ target_app?: string }>;
    let totalDeleted = 0;
    const delStmt = db.prepare(
      `DELETE FROM notifications
       WHERE target_app = ?
         AND id NOT IN (
           SELECT id FROM notifications
           WHERE target_app = ?
           ORDER BY datetime(created_at) DESC, rowid DESC
           LIMIT ?
         )`
    );
    for (const row of appTargets) {
      const tApp = String(row.target_app || '');
      const res = delStmt.run(tApp, tApp, safeKeep);
      totalDeleted += Number(res.changes || 0);
    }
    return totalDeleted;
  } catch (err) {
    console.warn('[Notifications] Auto-prune warning:', err instanceof Error ? err.message : err);
    return 0;
  }
}

export async function createAndSendNotification(params: {
  targetApp: 'customer' | 'captain' | 'merchant' | 'admin' | 'all';
  targetZone?: string | null;
  recipientId?: string | null;
  category?: 'promo' | 'operational' | 'compliance' | 'alert';
  titleAr: string;
  bodyAr: string;
  deepLink?: string;
  sentBy?: string;
  audienceCount?: number;
  orderId?: string | null;
  tripId?: string | null;
  parcelId?: string | null;
  status?: string | null;
  channelId?: PushChannelId;
  urgentOrder?: boolean;
  extraData?: Record<string, string>;
}): Promise<{
  id: string;
  fcm_topic: string;
  audience_count: number;
  fcm_delivery: PushDeliverySummary;
  web_push_delivery?: WebPushDeliverySummary;
}> {
  const id = uid('ntf');
  const appTarget = String(params.targetApp || 'customer');
  const zoneTarget = String(params.targetZone || 'all');
  const category = params.category || 'operational';
  // Callers that only carry the destination in extraData (cargo worker /
  // cargo move / captain offer) must still store it as the inbox
  // deep_link, or tapping the notification lands on the generic list
  // and the task looks missing (أحمد عامل التحميل 2026-12-23).
  const rawDeepLink = params.deepLink || params.extraData?.deep_link || 'notifications';
  // Customer notifications must land on the exact page they announce, both
  // from the push and later from the in-app inbox (which only stores
  // deep_link). Encode the target id into deep_link for customer order /
  // chat / trip notifications; other apps keep their plain deep links.
  const deepLink =
    appTarget === 'customer' &&
    (rawDeepLink === 'order' || rawDeepLink === 'order_chat') &&
    params.orderId
      ? `${rawDeepLink}:${params.orderId}`
      : appTarget === 'customer' &&
          (rawDeepLink === 'trip' || rawDeepLink === 'trip_chat') &&
          params.tripId
        ? `${rawDeepLink}:${params.tripId}`
        : rawDeepLink;
  const fcmTopic = `otlobha_${appTarget}_${zoneTarget === 'all' ? 'all' : 'zone'}`;
  const titleClean = String(params.titleAr || '').trim();
  const bodyClean = String(params.bodyAr || '').trim();
  // Urgent order reception: a new merchant order or a captain assignment /
  // ready-for-pickup order must wake the phone like a call. Chat and normal
  // status updates never become urgent. Recipients and order distribution
  // are unchanged; only the push presentation changes.
  const urgentOrder =
    params.urgentOrder ??
    // Cargo driver offers / loading-worker invites carry no product
    // orderId; they are marked urgent explicitly (أنس 2026-12-23: the
    // floating window must reach both) or by their deep link + title.
    (String(params.extraData?.urgent_order || '') === '1' ||
      ((appTarget === 'merchant' || appTarget === 'captain') &&
        (deepLink === 'cargo_worker' || deepLink === 'cargo_move') &&
        (titleClean.includes('مهمة تحميل وتنزيل') ||
          titleClean.includes('أوردر نقل') ||
          titleClean.includes('مهمة نقل أغراض'))) ||
      ((appTarget === 'merchant' || appTarget === 'captain') &&
        Boolean(params.orderId) &&
      !deepLink.toLowerCase().includes('chat') &&
      (titleClean.includes('طلب جديد') ||
        titleClean.includes('مسند إليك') ||
        titleClean.includes('إسناد طلب') ||
        titleClean.includes('جاهز للاستلام') ||
        titleClean.includes('طلب مخصص') ||
        titleClean.includes('طلب مقسم'))));
  const resolvedChannel = urgentOrder
    ? 'otlobha_urgent_orders_channel'
    : params.channelId || resolveChannelId(category, deepLink, appTarget);

  // A captain who switched receiving orders off must not get a new-task
  // invitation by direct token, recipient topic, broadcast topic, inbox
  // row or WebSocket. Updates about a task he already owns, chat and
  // wallet notices are not invitations and still reach him.
  const captainDispatch = isCaptainDispatchNotification({
    targetApp: appTarget,
    category,
    deepLink,
    channelId: resolvedChannel,
    urgentOrder,
    extraData: params.extraData,
  });
  const recipientId = params.recipientId ? String(params.recipientId).trim() : '';
  const recipientOwnsTask =
    captainDispatch && recipientId
      ? captainAlreadyOwnsDispatchTask({
          recipientId,
          orderId: params.orderId,
          tripId: params.tripId,
          parcelId: params.parcelId,
          extraData: params.extraData,
        })
      : false;
  const dispatchServiceKey = captainDispatch
    ? captainDispatchServiceKey({
        deepLink,
        orderId: params.orderId,
        tripId: params.tripId,
        parcelId: params.parcelId,
        extraData: params.extraData,
      })
    : null;
  const captainRecipientIds: string[] | null = !captainDispatch
    ? null
    : recipientId
      ? recipientOwnsTask || captainIsAvailableForDispatch(recipientId, dispatchServiceKey)
        ? [recipientId]
        : []
      : getAvailableCaptainIdsForDispatch(dispatchServiceKey);

  if (captainDispatch && appTarget === 'captain' && captainRecipientIds !== null && captainRecipientIds.length === 0) {
    return {
      id,
      fcm_topic: fcmTopic,
      audience_count: 0,
      fcm_delivery: {
        fcm_enabled: false,
        reason: 'no_available_captains',
        targeted_devices: 0,
        sent_count: 0,
        failed_count: 0,
        deactivated_tokens: 0,
        topic_sent: false,
      },
    };
  }

  const tokens = getActiveTokensForAudience({
    targetApp: appTarget,
    recipientId: params.recipientId,
    targetZone: zoneTarget,
    category,
    // For an owned task the recipient may be busy/offline; his own tokens
    // are fetched by recipientId above. For a new-task invitation only
    // currently-available captains are ever targeted.
    captainRecipientIds:
      captainDispatch && !recipientOwnsTask ? captainRecipientIds : null,
  });

  const audienceCount =
    captainDispatch && appTarget === 'captain'
      ? (captainRecipientIds?.length ?? 0)
      : params.audienceCount !== undefined
        ? params.audienceCount
        : params.recipientId
          ? 1
          : Math.max(tokens.length, 1);

  const insertNotification = db.prepare(
    `INSERT INTO notifications (id, target_app, target_zone, recipient_id, category, title_ar, body_ar, deep_link, fcm_topic, audience_count, is_read, sent_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  );
  if (captainDispatch && appTarget === 'captain' && !recipientId) {
    // One inbox row per available captain instead of a recipient-less row
    // every offline captain could see when opening the app.
    (captainRecipientIds || []).forEach((captainId, index) => {
      insertNotification.run(
        index === 0 ? id : uid('ntf'),
        appTarget,
        zoneTarget,
        captainId,
        category,
        titleClean,
        bodyClean,
        deepLink,
        fcmTopic,
        audienceCount,
        params.sentBy || 'النظام'
      );
    });
  } else {
    insertNotification.run(
      id,
      appTarget,
      zoneTarget,
      params.recipientId || null,
      category,
      titleClean,
      bodyClean,
      deepLink,
      fcmTopic,
      audienceCount,
      params.sentBy || 'النظام'
    );
  }

  // Enforce platform-wide cap: automatically keep only the latest N notifications (default 20)
  pruneNotificationsToLimit();

  try {
    notificationCreatedListener?.({
      id,
      targetApp: appTarget,
      targetZone: zoneTarget,
      recipientId: params.recipientId || null,
      captainRecipientIds: captainDispatch ? captainRecipientIds : null,
      category,
      titleAr: titleClean,
      bodyAr: bodyClean,
      deepLink,
      channelId: resolvedChannel,
      orderId: params.orderId,
      tripId: params.tripId,
      parcelId: params.parcelId,
      status: params.status,
      extraData: {
        ...(params.extraData || {}),
        ...(urgentOrder ? { urgent_order: '1', urgent_timeout_seconds: '90' } : {}),
      },
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[PushService] NotificationCreatedListener error:', err instanceof Error ? err.message : err);
  }

  const overlayData =
    urgentOrder && params.orderId ? urgentOrderOverlayData(String(params.orderId)) : {};
  const pushPayload: PushPayloadInput = {
    title: titleClean,
    body: bodyClean,
    channelId: resolvedChannel,
    category,
    deepLink,
    notificationId: id,
    orderId: params.orderId,
    tripId: params.tripId,
    parcelId: params.parcelId,
    status: params.status,
    targetApp: appTarget,
    urgentOrder,
    extraData: { ...overlayData, ...(params.extraData || {}) },
  };

  const cleanRecipientTopicSegment = params.recipientId
    ? String(params.recipientId).trim().replace(/[^a-zA-Z0-9_.-]/g, '_')
    : '';
  const eagerTargetedRecipientTopic =
    Boolean(cleanRecipientTopicSegment) &&
    (appTarget === 'merchant' || appTarget === 'captain' || appTarget === 'admin') &&
    (appTarget === 'admin'
      ? tokens.length === 0
      : category === 'operational' || category === 'alert' || tokens.length === 0)
      ? appTarget === 'merchant'
        ? `otlobha_merchant_${cleanRecipientTopicSegment}`
        : appTarget === 'captain'
        ? `otlobha_captain_${cleanRecipientTopicSegment}`
        : `otlobha_admin_${cleanRecipientTopicSegment}`
      : null;

  const isCaptainOperationalBroadcast =
    !captainDispatch &&
    !params.recipientId &&
    (appTarget === 'captain' || appTarget === 'all') &&
    category === 'operational';
  const broadcastTopicName =
    appTarget === 'all'
      ? 'otlobha_all'
      : appTarget === 'captain'
      ? 'otlobha_captain_all'
      : appTarget === 'merchant'
      ? 'otlobha_merchant_all'
      : appTarget === 'admin'
      ? 'otlobha_admin_all'
      : 'otlobha_customer_all';
  const eagerBroadcastTopic =
    !captainDispatch &&
    !params.recipientId &&
    (isCaptainOperationalBroadcast || (zoneTarget === 'all' && tokens.length === 0))
      ? broadcastTopicName
      : null;

  // Dispatch direct device tokens AND operational wake-up topics concurrently to avoid sequential latency.
  const [tokensResult, webPushResult, eagerTargetedRes, eagerBroadcastRes] = await Promise.all([
    sendPushToTokens(tokens, pushPayload),
    // Real Web Push to the customer website (أنس 2026-12-24): same
    // audience as the inbox row, deep link opens the exact page.
    sendWebPushToAudience({
      targetApp: appTarget,
      recipientId: params.recipientId,
      targetZone: zoneTarget,
      title: titleClean,
      body: bodyClean,
      deepLink,
      notificationId: id,
      category,
    }).catch((err) => {
      console.warn('[WebPush] send failed:', err instanceof Error ? err.message : err);
      return undefined;
    }),
    eagerTargetedRecipientTopic ? sendPushToTopic(eagerTargetedRecipientTopic, pushPayload) : Promise.resolve(null),
    eagerBroadcastTopic ? sendPushToTopic(eagerBroadcastTopic, pushPayload) : Promise.resolve(null),
  ]);

  let fcmDelivery = tokensResult;

  // Fallback topic dispatch only if non-eager topic wasn't sent yet and all direct token sends failed.
  let targetedRes = eagerTargetedRes;
  let targetedTopicUsed = eagerTargetedRecipientTopic;
  if (
    !targetedRes &&
    Boolean(cleanRecipientTopicSegment) &&
    (appTarget === 'merchant' || appTarget === 'captain' || appTarget === 'admin') &&
    fcmDelivery.sent_count === 0
  ) {
    targetedTopicUsed =
      appTarget === 'merchant'
        ? `otlobha_merchant_${cleanRecipientTopicSegment}`
        : appTarget === 'captain'
        ? `otlobha_captain_${cleanRecipientTopicSegment}`
        : `otlobha_admin_${cleanRecipientTopicSegment}`;
    targetedRes = await sendPushToTopic(targetedTopicUsed, pushPayload);
  }

  if (targetedRes && targetedTopicUsed) {
    if (targetedRes.ok) {
      fcmDelivery = {
        ...fcmDelivery,
        fcm_enabled: true,
        reason: undefined,
        sent_count: Math.max(fcmDelivery.sent_count, 1),
        topic_sent: true,
        topic_name: targetedTopicUsed,
        topic_message_id: targetedRes.messageId,
      };
    } else if (
      targetedRes.errorCode &&
      targetedRes.errorCode !== 'fcm_not_configured' &&
      fcmDelivery.sent_count === 0
    ) {
      fcmDelivery = {
        ...fcmDelivery,
        reason: targetedRes.errorCode,
        topic_sent: false,
        topic_name: targetedTopicUsed,
      };
    }
  }

  let broadcastRes = eagerBroadcastRes;
  let broadcastTopicUsed = eagerBroadcastTopic;
  if (!captainDispatch && !broadcastRes && !params.recipientId && zoneTarget === 'all' && fcmDelivery.sent_count === 0) {
    broadcastTopicUsed = broadcastTopicName;
    broadcastRes = await sendPushToTopic(broadcastTopicUsed, pushPayload);
  }

  if (broadcastRes && broadcastTopicUsed) {
    if (broadcastRes.ok) {
      fcmDelivery = {
        ...fcmDelivery,
        fcm_enabled: true,
        reason: undefined,
        sent_count: Math.max(fcmDelivery.sent_count, 1),
        topic_sent: true,
        topic_name: broadcastTopicUsed,
        topic_message_id: broadcastRes.messageId,
      };
    } else if (broadcastRes.errorCode && broadcastRes.errorCode !== 'fcm_not_configured') {
      fcmDelivery = {
        ...fcmDelivery,
        reason: broadcastRes.errorCode,
        topic_sent: false,
        topic_name: broadcastTopicUsed,
      };
    }
  }

  return {
    id,
    fcm_topic: fcmTopic,
    audience_count: audienceCount,
    fcm_delivery: fcmDelivery,
    web_push_delivery: webPushResult,
  };
}

/**
 * Queues a system push notification and tracks the in-flight promise so Cloud Run
 * does not throttle CPU and kill the FCM HTTPS request before delivery completes.
 */
export function enqueueSystemPushNotification(
  params: Parameters<typeof createAndSendNotification>[0]
): Promise<void> {
  const task = createAndSendNotification(params).then(
    () => undefined,
    (err) => {
      console.error('[FCM] System event push error:', err instanceof Error ? err.message : err);
    }
  );
  pendingPushPromises.add(task);
  task.finally(() => {
    pendingPushPromises.delete(task);
  });
  // Returned so enforcement can await the notice actually being
  // created instead of answering before it exists (SRV-17375: the
  // innocent customer never received the neutral cancellation).
  return task;
}

export interface VerifiedGoogleIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
}

/**
 * Verifies a Firebase Auth ID token (preferred when Firebase Admin is configured)
 * or a standard Google Sign-In OAuth2 ID token via Google's tokeninfo endpoint.
 */
export async function verifyGoogleOrFirebaseToken(idToken: string): Promise<VerifiedGoogleIdentity | null> {
  const cleanToken = String(idToken || '').trim();
  if (!cleanToken) return null;

  const fbApp = ensureFirebaseAdmin();
  if (fbApp) {
    try {
      const decoded = await getAuth(fbApp).verifyIdToken(cleanToken, false);
      const email = String(decoded.email || '').trim().toLowerCase();
      if (email) {
        return {
          uid: decoded.uid,
          email,
          emailVerified: Boolean(decoded.email_verified),
          name: String(decoded.name || '').trim(),
          picture: typeof decoded.picture === 'string' ? decoded.picture : undefined,
        };
      }
    } catch {
      // May be a raw Google OAuth2 ID token rather than a Firebase ID token; fall through to tokeninfo
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(cleanToken)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!resp.ok) return null;
    const payload = (await resp.json()) as Record<string, unknown>;
    const email = String(payload.email || '').trim().toLowerCase();
    const sub = String(payload.sub || '').trim();
    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
    const iss = String(payload.iss || '');
    const validIssuer = iss === 'https://accounts.google.com' || iss === 'accounts.google.com';
    const expSec = Number(payload.exp || 0);
    if (!email || !sub || !validIssuer || !emailVerified || (expSec > 0 && expSec * 1000 < Date.now())) {
      return null;
    }
    const allowedWebClientId = String(
      process.env.GOOGLE_WEB_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || ''
    ).trim();
    const allowedAndroidClientIds = String(process.env.GOOGLE_ANDROID_CLIENT_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const allowedAudiences = [allowedWebClientId, ...allowedAndroidClientIds].filter(Boolean);
    if (allowedAudiences.length > 0 && !allowedAudiences.includes(String(payload.aud || '').trim())) {
      return null;
    }
    return {
      uid: `google_${sub}`,
      email,
      emailVerified: true,
      name: String(payload.name || '').trim(),
      picture: typeof payload.picture === 'string' ? payload.picture : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Verifies a Google OAuth2 access token directly via Google's official OIDC UserInfo endpoint.
 * Used as a secure fallback when Android Google Sign-In returns an accessToken without an idToken
 * (e.g. when google-services.json does not include a Web client_type:3 default_web_client_id).
 */
export async function verifyGoogleAccessToken(accessToken: string): Promise<VerifiedGoogleIdentity | null> {
  const cleanToken = String(accessToken || '').trim();
  if (!cleanToken || cleanToken.length < 20) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${cleanToken}` },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;

    const payload = (await resp.json()) as Record<string, unknown>;
    const email = String(payload.email || '').trim().toLowerCase();
    const sub = String(payload.sub || '').trim();
    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
    if (!email || !sub || !emailVerified) return null;

    return {
      uid: `google_${sub}`,
      email,
      emailVerified: true,
      name: String(payload.name || '').trim(),
      picture: typeof payload.picture === 'string' ? payload.picture : undefined,
    };
  } catch {
    return null;
  }
}

export interface FirebaseAuthDeletionResult {
  attempted: boolean;
  deleted: boolean;
  status: 'deleted' | 'not_found' | 'not_applicable' | 'failed';
  reason?: string;
  error_code?: string;
}

export interface CloudStorageObjectTarget {
  bucket: string;
  objectPath: string;
  sourceUrl: string;
}

export interface CloudStorageDeletionResult {
  attempted: number;
  deleted: number;
  not_found: number;
  failed: Array<{ bucket: string; objectPath: string; reason: string }>;
  status: 'deleted' | 'not_applicable' | 'failed';
  reason?: string;
}

interface ExternalCleanupTestHandlers {
  deleteFirebaseAuth?: (params: { uid?: string | null; email?: string | null }) => Promise<FirebaseAuthDeletionResult>;
  deleteStorageObjects?: (targets: CloudStorageObjectTarget[]) => Promise<CloudStorageDeletionResult>;
}

let externalCleanupTestHandlers: ExternalCleanupTestHandlers | null = null;

export function setExternalCleanupHandlersForTest(handlers: ExternalCleanupTestHandlers | null): void {
  externalCleanupTestHandlers = handlers;
}

let cachedAllowedStorageBuckets: Set<string> | null = null;

export function getAllowedCloudStorageBuckets(): Set<string> {
  if (cachedAllowedStorageBuckets) return cachedAllowedStorageBuckets;
  const buckets = new Set<string>();
  const addBucket = (raw?: string | null) => {
    const clean = String(raw || '')
      .trim()
      .replace(/^gs:\/\//i, '')
      .replace(/\/.*$/, '')
      .toLowerCase();
    if (clean && /^[a-z0-9._-]+$/.test(clean)) {
      buckets.add(clean);
    }
  };

  addBucket(process.env.FIREBASE_STORAGE_BUCKET);
  addBucket(process.env.GCS_MEDIA_BUCKET);
  addBucket(process.env.GCS_UPLOADS_BUCKET);

  const envProjectId = String(
    process.env.FIREBASE_PROJECT_ID || process.env.FCM_PROJECT_ID || initProjectId || ''
  ).trim();
  if (envProjectId) {
    addBucket(`${envProjectId}.appspot.com`);
    addBucket(`${envProjectId}.firebasestorage.app`);
  }

  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        storageBucket?: string;
      };
      if (parsed.storageBucket) addBucket(parsed.storageBucket);
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        addBucket(`${parsed.projectId}.appspot.com`);
        addBucket(`${parsed.projectId}.firebasestorage.app`);
      }
    }
  } catch {
    // ignore unreadable config
  }

  cachedAllowedStorageBuckets = buckets;
  return buckets;
}

/**
 * Extracts a trusted Firebase Storage / GCS object reference from a stored URL or gs:// URI.
 * Strictly validates the bucket against the project's configured storage bucket allowlist
 * to prevent deleting arbitrary external URLs or SSRF.
 */
export function extractCloudStorageTarget(rawUrl: unknown): CloudStorageObjectTarget | null {
  const raw = String(rawUrl || '').trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('/')) return null;

  const allowedBuckets = getAllowedCloudStorageBuckets();
  if (allowedBuckets.size === 0) return null;

  const finalize = (bucketRaw: string, objectPathRaw: string): CloudStorageObjectTarget | null => {
    const bucket = bucketRaw.trim().toLowerCase();
    if (!bucket || !allowedBuckets.has(bucket)) return null;
    let decodedPath = objectPathRaw;
    try {
      decodedPath = decodeURIComponent(objectPathRaw);
    } catch {
      return null;
    }
    const cleanPath = decodedPath.replace(/^\/+/, '').trim();
    if (!cleanPath || cleanPath.includes('\0') || cleanPath.split('/').some((seg) => seg === '..')) {
      return null;
    }
    return { bucket, objectPath: cleanPath, sourceUrl: raw };
  };

  if (raw.toLowerCase().startsWith('gs://')) {
    const rest = raw.slice(5);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0) return null;
    return finalize(rest.slice(0, slashIdx), rest.slice(slashIdx + 1));
  }

  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();

    // https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<encodedPath>?alt=media...
    if (host === 'firebasestorage.googleapis.com') {
      const m = u.pathname.match(/^\/v\d+\/b\/([^/]+)\/o\/(.+)$/i);
      if (m) return finalize(m[1], m[2]);
      return null;
    }

    // https://storage.googleapis.com/<bucket>/<objectPath>
    if (host === 'storage.googleapis.com' || host === 'storage.cloud.google.com') {
      const parts = u.pathname.replace(/^\/+/, '').split('/');
      if (parts.length >= 2) {
        return finalize(parts[0], parts.slice(1).join('/'));
      }
      return null;
    }

    // https://<bucket>.storage.googleapis.com/<objectPath>
    if (host.endsWith('.storage.googleapis.com')) {
      const bucket = host.slice(0, -'.storage.googleapis.com'.length);
      return finalize(bucket, u.pathname.replace(/^\/+/, ''));
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Deletes Firebase Auth identity with strict outcome reporting.
 * Never reports success if Firebase Admin is unconfigured or an external error occurs.
 */
export async function deleteFirebaseAuthUserGuaranteed(params: {
  uid?: string | null;
  email?: string | null;
}): Promise<FirebaseAuthDeletionResult> {
  if (externalCleanupTestHandlers?.deleteFirebaseAuth) {
    return externalCleanupTestHandlers.deleteFirebaseAuth(params);
  }

  const rawUid = String(params.uid || '').trim();
  const rawEmail = String(params.email || '').trim().toLowerCase();
  const hasRealFirebaseUid = Boolean(rawUid && !rawUid.startsWith('google_'));

  if (!hasRealFirebaseUid && !rawEmail) {
    return {
      attempted: false,
      deleted: false,
      status: 'not_applicable',
      reason: 'no_firebase_identifier',
    };
  }

  const fbApp = ensureFirebaseAdmin();
  if (!fbApp) {
    return {
      attempted: false,
      deleted: false,
      status: 'failed',
      error_code: 'firebase_admin_not_configured',
      reason: 'firebase_admin_not_configured',
    };
  }

  const auth = getAuth(fbApp);
  let uidError: { code: string; message: string } | null = null;
  let uidNotFound = false;

  if (hasRealFirebaseUid) {
    try {
      await auth.deleteUser(rawUid);
      return { attempted: true, deleted: true, status: 'deleted' };
    } catch (err: any) {
      const code = String(err?.code || 'unknown');
      if (code === 'auth/user-not-found') {
        uidNotFound = true;
      } else {
        uidError = { code, message: String(err?.message || code) };
      }
    }
  }

  if (rawEmail) {
    try {
      const fbUser = await auth.getUserByEmail(rawEmail);
      if (fbUser?.uid) {
        await auth.deleteUser(fbUser.uid);
        return { attempted: true, deleted: true, status: 'deleted' };
      }
      return { attempted: true, deleted: false, status: 'not_found', reason: 'user_not_found' };
    } catch (err: any) {
      const code = String(err?.code || 'unknown');
      if (code === 'auth/user-not-found') {
        if (uidError) {
          return {
            attempted: true,
            deleted: false,
            status: 'failed',
            error_code: uidError.code,
            reason: uidError.message,
          };
        }
        return { attempted: true, deleted: false, status: 'not_found', reason: 'user_not_found' };
      }
      return {
        attempted: true,
        deleted: false,
        status: 'failed',
        error_code: code,
        reason: String(err?.message || code),
      };
    }
  }

  if (uidNotFound) {
    return { attempted: true, deleted: false, status: 'not_found', reason: 'user_not_found' };
  }

  return {
    attempted: true,
    deleted: false,
    status: 'failed',
    error_code: uidError?.code || 'unknown',
    reason: uidError?.message || 'firebase_auth_delete_failed',
  };
}

/** Backwards-compatible alias */
export const deleteFirebaseAuthUserBestEffort = deleteFirebaseAuthUserGuaranteed;

/**
 * Deletes user-owned objects from Firebase Storage / Google Cloud Storage.
 * Strictly validates buckets and reports failed targets honestly for retry.
 */
export async function deleteCloudStorageObjects(
  targets: CloudStorageObjectTarget[]
): Promise<CloudStorageDeletionResult> {
  if (externalCleanupTestHandlers?.deleteStorageObjects) {
    return externalCleanupTestHandlers.deleteStorageObjects(targets);
  }

  const dedupedMap = new Map<string, CloudStorageObjectTarget>();
  for (const t of targets) {
    if (!t?.bucket || !t?.objectPath) continue;
    dedupedMap.set(`${t.bucket}/${t.objectPath}`, t);
  }
  const uniqueTargets = Array.from(dedupedMap.values());
  if (uniqueTargets.length === 0) {
    return {
      attempted: 0,
      deleted: 0,
      not_found: 0,
      failed: [],
      status: 'not_applicable',
    };
  }

  const allowedBuckets = getAllowedCloudStorageBuckets();
  const fbApp = ensureFirebaseAdmin();
  if (!fbApp) {
    return {
      attempted: uniqueTargets.length,
      deleted: 0,
      not_found: 0,
      failed: uniqueTargets.map((t) => ({
        bucket: t.bucket,
        objectPath: t.objectPath,
        reason: 'firebase_admin_not_configured',
      })),
      status: 'failed',
      reason: 'firebase_admin_not_configured',
    };
  }

  const storage = getStorage(fbApp);
  let deleted = 0;
  let notFound = 0;
  const failed: Array<{ bucket: string; objectPath: string; reason: string }> = [];

  for (const t of uniqueTargets) {
    if (!allowedBuckets.has(t.bucket.toLowerCase())) {
      continue;
    }
    try {
      await storage.bucket(t.bucket).file(t.objectPath).delete({ ignoreNotFound: false });
      deleted += 1;
    } catch (err: any) {
      const code = Number(err?.code || err?.status || 0);
      const msg = String(err?.message || err?.code || 'storage_delete_failed');
      if (code === 404 || msg.toLowerCase().includes('no such object') || msg.toLowerCase().includes('not found')) {
        notFound += 1;
      } else {
        failed.push({
          bucket: t.bucket,
          objectPath: t.objectPath,
          reason: msg.slice(0, 220),
        });
      }
    }
  }

  return {
    attempted: uniqueTargets.length,
    deleted,
    not_found: notFound,
    failed,
    status: failed.length === 0 ? 'deleted' : 'failed',
    reason: failed.length > 0 ? failed[0].reason : undefined,
  };
}


