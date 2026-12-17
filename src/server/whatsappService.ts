import type { Express, Request, Response } from 'express';
import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  fetchLatestBaileysVersion,
  initAuthCreds,
  makeCacheableSignalKeyStore,
  proto,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataSet,
  type SignalDataTypeMap,
  type WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { db, recordAuditLog, uid } from './db.ts';
import { ALL_ADMIN_ROLES, requireAuth, requireRole } from './auth.ts';
import { isCloudSqlConfigured } from '../db/index.ts';
import { syncChangesToCloudSql } from './cloudSqlPersistence.ts';
import { isCaptainCompatibleWithService } from './vehicleCompatibility.ts';

export type WhatsappTransportMode = 'baileys_qr' | 'meta_cloud_api' | 'webhook_gateway';
export type WhatsappConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'pairing_code_ready'
  | 'connected'
  | 'logged_out'
  | 'error';

export interface WhatsappSettingsRecord {
  id: string;
  is_enabled: boolean;
  transport_mode: WhatsappTransportMode;
  sender_phone: string;
  default_country_code: string;
  respect_provider_availability: boolean;
  notify_merchants: boolean;
  notify_captains: boolean;
  notify_service_providers: boolean;
  broadcast_unassigned_captains: boolean;
  max_broadcast_recipients: number;
  meta_phone_number_id: string;
  meta_access_token: string;
  meta_template_name: string;
  meta_language: string;
  gateway_url: string;
  gateway_token: string;
  merchant_template_ar: string;
  captain_template_ar: string;
  service_provider_template_ar: string;
  updated_by: string;
  updated_at: string;
}

const DEFAULT_MERCHANT_TEMPLATE =
  '🔔 *طلب جديد في اطلبها #{order_number}*\n' +
  'مرحبًا {provider_name}،\n' +
  'وصلك طلب جديد من العميل: {customer_name}\n' +
  '📍 المنطقة: {zone_name}\n' +
  '💰 القيمة: {total} ج.م\n' +
  '💳 الدفع: {payment_method}\n' +
  '📦 التفاصيل: {details}\n\n' +
  'يرجى فتح تطبيق التاجر لمراجعة الطلب والبدء في التجهيز.';

const DEFAULT_CAPTAIN_TEMPLATE =
  '🛵 *مهمة / طلب جديد #{order_number}*\n' +
  'أهلاً كابتن {provider_name}،\n' +
  '📌 الخدمة: {service_name}\n' +
  '📍 من: {pickup_address}\n' +
  '🏁 إلى: {dropoff_address}\n' +
  '💰 القيمة: {total} ج.م\n' +
  '📝 التفاصيل: {details}\n\n' +
  'يرجى فتح تطبيق الكابتن الآن لمتابعة التنفيذ.';

const DEFAULT_SERVICE_PROVIDER_TEMPLATE =
  '🛠️ *طلب خدمة جديد #{order_number}*\n' +
  'أهلاً {provider_name}،\n' +
  '📌 التخصص: {service_name}\n' +
  '👤 العميل: {customer_name}\n' +
  '📍 العنوان: {address}\n' +
  '⏰ الموعد المفضل: {preferred_time}\n' +
  '📝 الوصف: {details}\n\n' +
  'يرجى فتح التطبيق للرد على الطلب والتواصل مع العميل.';

const MAX_LOG_ROWS = 250;

const silentLogger = {
  level: 'silent',
  child() {
    return silentLogger;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  fatal() {},
};

let tablesInitialized = false;
let activeSocket: WASocket | null = null;
let connectionStatus: WhatsappConnectionStatus = 'disconnected';
let lastQrRaw: string | null = null;
let lastQrDataUrl: string | null = null;
let lastPairingCode: string | null = null;
let lastConnectedJid: string | null = null;
let lastConnectedPhone: string | null = null;
let lastErrorMessage: string | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
let cloudSyncTimer: ReturnType<typeof setTimeout> | null = null;
let manualDisconnectRequested = false;
let activeConnectPromise: Promise<{
  status: WhatsappConnectionStatus;
  qr_data_url: string | null;
  pairing_code: string | null;
  connected_phone: string | null;
  error: string | null;
}> | null = null;

function scheduleCloudSync(reason: string): void {
  if (!isCloudSqlConfigured()) return;
  if (cloudSyncTimer) clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    cloudSyncTimer = null;
    syncChangesToCloudSql(db, reason).catch(() => {});
  }, 1500);
  if (typeof cloudSyncTimer.unref === 'function') {
    cloudSyncTimer.unref();
  }
}

export function initWhatsappTables(): void {
  if (tablesInitialized) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS whatsapp_settings (
      id TEXT PRIMARY KEY,
      is_enabled INTEGER NOT NULL DEFAULT 0,
      transport_mode TEXT NOT NULL DEFAULT 'baileys_qr',
      sender_phone TEXT NOT NULL DEFAULT '',
      default_country_code TEXT NOT NULL DEFAULT '20',
      respect_provider_availability INTEGER NOT NULL DEFAULT 1,
      notify_merchants INTEGER NOT NULL DEFAULT 1,
      notify_captains INTEGER NOT NULL DEFAULT 1,
      notify_service_providers INTEGER NOT NULL DEFAULT 1,
      broadcast_unassigned_captains INTEGER NOT NULL DEFAULT 1,
      max_broadcast_recipients INTEGER NOT NULL DEFAULT 8,
      meta_phone_number_id TEXT NOT NULL DEFAULT '',
      meta_access_token TEXT NOT NULL DEFAULT '',
      meta_template_name TEXT NOT NULL DEFAULT '',
      meta_language TEXT NOT NULL DEFAULT 'ar',
      gateway_url TEXT NOT NULL DEFAULT '',
      gateway_token TEXT NOT NULL DEFAULT '',
      merchant_template_ar TEXT NOT NULL DEFAULT '',
      captain_template_ar TEXT NOT NULL DEFAULT '',
      service_provider_template_ar TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_auth_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_message_logs (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      recipient_role TEXT NOT NULL,
      recipient_id TEXT,
      recipient_name TEXT NOT NULL DEFAULT '',
      recipient_phone TEXT NOT NULL DEFAULT '',
      sender_phone TEXT NOT NULL DEFAULT '',
      reference_type TEXT NOT NULL DEFAULT '',
      reference_id TEXT NOT NULL DEFAULT '',
      reference_number TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'sent',
      error_message TEXT NOT NULL DEFAULT '',
      transport_mode TEXT NOT NULL DEFAULT 'baileys_qr',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_wa_logs_created ON whatsapp_message_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_logs_ref ON whatsapp_message_logs(reference_type, reference_id);
  `);

  db.prepare(`
    INSERT OR IGNORE INTO whatsapp_settings (
      id, is_enabled, transport_mode, sender_phone, default_country_code,
      respect_provider_availability, notify_merchants, notify_captains, notify_service_providers,
      broadcast_unassigned_captains, max_broadcast_recipients,
      merchant_template_ar, captain_template_ar, service_provider_template_ar, updated_at
    ) VALUES (
      'default', 0, 'baileys_qr', '', '20',
      1, 1, 1, 1,
      1, 8,
      ?, ?, ?, datetime('now')
    )
  `).run(DEFAULT_MERCHANT_TEMPLATE, DEFAULT_CAPTAIN_TEMPLATE, DEFAULT_SERVICE_PROVIDER_TEMPLATE);

  tablesInitialized = true;
}

export function getWhatsappSettings(): WhatsappSettingsRecord {
  initWhatsappTables();
  const row = db.prepare("SELECT * FROM whatsapp_settings WHERE id = 'default'").get() as
    | Record<string, unknown>
    | undefined;
  const rawMode = String(row?.transport_mode || 'baileys_qr');
  const transportMode: WhatsappTransportMode =
    rawMode === 'meta_cloud_api' || rawMode === 'webhook_gateway' ? rawMode : 'baileys_qr';

  return {
    id: 'default',
    is_enabled: Number(row?.is_enabled || 0) === 1,
    transport_mode: transportMode,
    sender_phone: String(row?.sender_phone || ''),
    default_country_code: String(row?.default_country_code || '20').replace(/\D/g, '') || '20',
    respect_provider_availability: row?.respect_provider_availability === undefined ? true : Number(row.respect_provider_availability) === 1,
    notify_merchants: row?.notify_merchants === undefined ? true : Number(row.notify_merchants) === 1,
    notify_captains: row?.notify_captains === undefined ? true : Number(row.notify_captains) === 1,
    notify_service_providers: row?.notify_service_providers === undefined ? true : Number(row.notify_service_providers) === 1,
    broadcast_unassigned_captains: row?.broadcast_unassigned_captains === undefined ? true : Number(row.broadcast_unassigned_captains) === 1,
    max_broadcast_recipients: Math.max(1, Math.min(30, Number(row?.max_broadcast_recipients ?? 8) || 8)),
    meta_phone_number_id: String(row?.meta_phone_number_id || ''),
    meta_access_token: String(row?.meta_access_token || ''),
    meta_template_name: String(row?.meta_template_name || ''),
    meta_language: String(row?.meta_language || 'ar'),
    gateway_url: String(row?.gateway_url || ''),
    gateway_token: String(row?.gateway_token || ''),
    merchant_template_ar: String(row?.merchant_template_ar || '') || DEFAULT_MERCHANT_TEMPLATE,
    captain_template_ar: String(row?.captain_template_ar || '') || DEFAULT_CAPTAIN_TEMPLATE,
    service_provider_template_ar: String(row?.service_provider_template_ar || '') || DEFAULT_SERVICE_PROVIDER_TEMPLATE,
    updated_by: String(row?.updated_by || ''),
    updated_at: String(row?.updated_at || ''),
  };
}

export function normalizeWhatsappDigits(rawPhone: string | null | undefined, defaultCountryCode = '20'): string {
  const cc = String(defaultCountryCode || '20').replace(/\D/g, '') || '20';
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0')) {
    digits = cc + digits.slice(1);
  } else if (digits.length === 10 && digits.startsWith('1') && cc === '20') {
    digits = cc + digits;
  }
  if (digits.length < 10 || digits.length > 15) return '';
  return digits;
}

function renderTemplate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => {
    const val = vars[key];
    if (val === undefined || val === null || String(val).trim() === '') return '—';
    return String(val).trim();
  });
}

function recordWhatsappLog(params: {
  eventType: string;
  recipientRole: 'merchant' | 'captain' | 'service_provider' | 'test';
  recipientId?: string | null;
  recipientName?: string;
  recipientPhone?: string;
  senderPhone?: string;
  referenceType?: string;
  referenceId?: string;
  referenceNumber?: string;
  messageText?: string;
  status: 'sent' | 'failed' | 'skipped_unavailable' | 'skipped_disabled';
  errorMessage?: string;
  transportMode: WhatsappTransportMode;
}): void {
  try {
    initWhatsappTables();
    db.prepare(`
      INSERT INTO whatsapp_message_logs (
        id, event_type, recipient_role, recipient_id, recipient_name,
        recipient_phone, sender_phone, reference_type, reference_id, reference_number,
        message_text, status, error_message, transport_mode, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(
      uid('walog'),
      params.eventType,
      params.recipientRole,
      params.recipientId || null,
      String(params.recipientName || '').slice(0, 120),
      String(params.recipientPhone || '').slice(0, 32),
      String(params.senderPhone || '').slice(0, 32),
      String(params.referenceType || '').slice(0, 48),
      String(params.referenceId || '').slice(0, 80),
      String(params.referenceNumber || '').slice(0, 48),
      String(params.messageText || '').slice(0, 1500),
      params.status,
      String(params.errorMessage || '').slice(0, 500),
      params.transportMode
    );

    // Auto-prune logs to keep only latest MAX_LOG_ROWS rows
    db.prepare(`
      DELETE FROM whatsapp_message_logs
      WHERE id NOT IN (
        SELECT id FROM whatsapp_message_logs ORDER BY created_at DESC, rowid DESC LIMIT ?
      )
    `).run(MAX_LOG_ROWS);

    scheduleCloudSync('whatsapp:log');
  } catch (err) {
    console.warn('[WhatsApp] Log write warning:', err instanceof Error ? err.message : err);
  }
}

function alreadySentForReference(referenceType: string, referenceId: string, recipientPhone: string, eventType: string): boolean {
  if (!referenceId || !recipientPhone) return false;
  try {
    const row = db
      .prepare(
        `SELECT id FROM whatsapp_message_logs
         WHERE reference_type = ? AND reference_id = ? AND recipient_phone = ? AND event_type = ? AND status = 'sent'
         LIMIT 1`
      )
      .get(referenceType, referenceId, recipientPhone, eventType) as { id?: string } | undefined;
    return Boolean(row?.id);
  } catch {
    return false;
  }
}

// =========================================================================
// Baileys SQLite + Cloud SQL Persistent Auth State
// =========================================================================
async function useDatabaseAuthState(): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
}> {
  initWhatsappTables();

  const readKey = (dbKey: string): unknown => {
    const row = db
      .prepare('SELECT value_json FROM whatsapp_auth_state WHERE key = ?')
      .get(dbKey) as { value_json?: string } | undefined;
    if (!row?.value_json) return null;
    try {
      return JSON.parse(row.value_json, BufferJSON.reviver);
    } catch {
      return null;
    }
  };

  const writeKey = (dbKey: string, val: unknown): void => {
    const serialized = JSON.stringify(val, BufferJSON.replacer);
    db.prepare(`
      INSERT INTO whatsapp_auth_state (key, value_json, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')
    `).run(dbKey, serialized);
  };

  const deleteKey = (dbKey: string): void => {
    db.prepare('DELETE FROM whatsapp_auth_state WHERE key = ?').run(dbKey);
  };

  const creds = ((readKey('creds') as AuthenticationCreds | null) || initAuthCreds()) as AuthenticationCreds;

  const rawKeyStore = {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
      const data: { [id: string]: SignalDataTypeMap[T] } = {};
      for (const id of ids) {
        let value = readKey(`${String(type)}:${id}`);
        if (type === 'app-state-sync-key' && value) {
          value = proto.Message.AppStateSyncKeyData.fromObject(value as Record<string, unknown>);
        }
        if (value !== null && value !== undefined) {
          data[id] = value as SignalDataTypeMap[T];
        }
      }
      return data;
    },
    set: async (data: SignalDataSet) => {
      const tx = db.transaction(() => {
        for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
          const bucket = data[category];
          if (!bucket) continue;
          for (const id of Object.keys(bucket)) {
            const val = bucket[id];
            const dbKey = `${String(category)}:${id}`;
            if (val !== null && val !== undefined) {
              writeKey(dbKey, val);
            } else {
              deleteKey(dbKey);
            }
          }
        }
      });
      tx();
      scheduleCloudSync('whatsapp:auth_keys');
    },
    clear: async () => {
      db.prepare("DELETE FROM whatsapp_auth_state WHERE key != 'creds'").run();
      scheduleCloudSync('whatsapp:auth_clear');
    },
    list: async function* <T extends keyof SignalDataTypeMap>(type: T) {
      const prefix = `${String(type)}:`;
      const rows = db
        .prepare('SELECT key, value_json FROM whatsapp_auth_state WHERE key LIKE ?')
        .all(`${prefix}%`) as Array<{ key: string; value_json: string }>;
      for (const r of rows) {
        try {
          let val = JSON.parse(r.value_json, BufferJSON.reviver);
          if (type === 'app-state-sync-key' && val) {
            val = proto.Message.AppStateSyncKeyData.fromObject(val as Record<string, unknown>);
          }
          if (val !== null && val !== undefined) {
            yield [r.key.slice(prefix.length), val as SignalDataTypeMap[T]] as const;
          }
        } catch {
          // skip corrupt row
        }
      }
    },
    listIds: async function* <T extends keyof SignalDataTypeMap>(type: T) {
      const prefix = `${String(type)}:`;
      const rows = db
        .prepare('SELECT key FROM whatsapp_auth_state WHERE key LIKE ?')
        .all(`${prefix}%`) as Array<{ key: string }>;
      for (const r of rows) {
        yield r.key.slice(prefix.length);
      }
    },
  };

  return {
    state: {
      creds,
      keys: makeCacheableSignalKeyStore(rawKeyStore, silentLogger),
    },
    saveCreds: async () => {
      writeKey('creds', creds);
      scheduleCloudSync('whatsapp:auth_creds');
    },
  };
}

function hasStoredBaileysSession(): boolean {
  try {
    initWhatsappTables();
    const row = db
      .prepare("SELECT value_json FROM whatsapp_auth_state WHERE key = 'creds'")
      .get() as { value_json?: string } | undefined;
    if (!row?.value_json) return false;
    const parsed = JSON.parse(row.value_json) as { registered?: boolean; me?: { id?: string } };
    return Boolean(parsed?.registered === true && parsed?.me?.id);
  } catch {
    return false;
  }
}

function clearStoredBaileysAuth(): void {
  try {
    initWhatsappTables();
    db.prepare('DELETE FROM whatsapp_auth_state').run();
    scheduleCloudSync('whatsapp:auth_wipe');
  } catch {
    // ignore
  }
}

function closeActiveSocketOnly(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (activeSocket) {
    try {
      activeSocket.ev.removeAllListeners('connection.update');
      activeSocket.ev.removeAllListeners('creds.update');
      activeSocket.end(undefined);
    } catch {
      // ignore close errors
    }
    activeSocket = null;
  }
}

export async function startBaileysConnection(options?: {
  mode?: 'qr' | 'pairing_code';
  phone?: string;
  forceFresh?: boolean;
}): Promise<{
  status: WhatsappConnectionStatus;
  qr_data_url: string | null;
  pairing_code: string | null;
  connected_phone: string | null;
  error: string | null;
}> {
  const mode = options?.mode || 'qr';
  const settings = getWhatsappSettings();
  const pairingDigits = normalizeWhatsappDigits(
    options?.phone || settings.sender_phone,
    settings.default_country_code
  );

  if (mode === 'pairing_code' && !pairingDigits) {
    throw new Error('يرجى إدخال رقم الواتساب المرسل بشكل صحيح أولاً لطلب كود الربط.');
  }

  if (activeConnectPromise && !options?.forceFresh) {
    return activeConnectPromise;
  }

  const runConnect = async () => {
    if (options?.forceFresh) {
      clearStoredBaileysAuth();
    }

    manualDisconnectRequested = false;
    closeActiveSocketOnly();
    connectionStatus = 'connecting';
    lastQrRaw = null;
    lastQrDataUrl = null;
    lastPairingCode = null;
    lastErrorMessage = null;

    const { state, saveCreds } = await useDatabaseAuthState();
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: silentLogger,
      printQRInTerminal: false,
      browser: Browsers.ubuntu('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
    });

    activeSocket = sock;

    let resolveHandshake: (() => void) | null = null;
    const handshakeReady = new Promise<void>((resolve) => {
      resolveHandshake = resolve;
    });
    const markHandshakeReady = () => {
      if (resolveHandshake) {
        const fn = resolveHandshake;
        resolveHandshake = null;
        fn();
      }
    };

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds();
      } catch {
        // ignore
      }
    });

    sock.ev.on('connection.update', async (update) => {
      if (activeSocket !== sock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        markHandshakeReady();
        if (mode === 'qr') {
          lastQrRaw = qr;
          lastPairingCode = null;
          connectionStatus = 'qr_ready';
          try {
            lastQrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
          } catch {
            lastQrDataUrl = null;
          }
        }
      }

      if (connection === 'open') {
        markHandshakeReady();
        reconnectAttempts = 0;
        connectionStatus = 'connected';
        lastQrRaw = null;
        lastQrDataUrl = null;
        lastPairingCode = null;
        lastErrorMessage = null;
        const rawJid = String(sock.user?.id || state.creds.me?.id || '');
        lastConnectedJid = rawJid || null;
        const cleanDigits = rawJid.split(':')[0].split('@')[0].replace(/\D/g, '');
        if (cleanDigits) {
          lastConnectedPhone = cleanDigits;
        }
        // Automatically enable automatic WhatsApp alerts & store sender phone on successful link
        try {
          db.prepare(
            `UPDATE whatsapp_settings
             SET is_enabled = 1,
                 transport_mode = 'baileys_qr',
                 sender_phone = CASE WHEN ? != '' THEN ? ELSE sender_phone END,
                 updated_at = datetime('now')
             WHERE id = 'default'`
          ).run(cleanDigits, cleanDigits);
          await saveCreds();
          if (isCloudSqlConfigured()) {
            await syncChangesToCloudSql(db, 'whatsapp:connected_open').catch(() => {});
          }
        } catch {
          // ignore
        }
      }

      if (connection === 'close') {
        markHandshakeReady();
        const errObj = lastDisconnect?.error as { output?: { statusCode?: number }; message?: string } | undefined;
        const statusCode = Number(errObj?.output?.statusCode || 0);
        const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        activeSocket = null;

        if (manualDisconnectRequested) {
          connectionStatus = 'disconnected';
          return;
        }

        if (isLoggedOut) {
          clearStoredBaileysAuth();
          lastConnectedJid = null;
          lastConnectedPhone = null;
          lastQrDataUrl = null;
          lastPairingCode = null;
          connectionStatus = 'logged_out';
          lastErrorMessage = 'تم تسجيل الخروج من جلسة الواتساب — يرجى إعادة ربط الرقم من جديد.';
          return;
        }

        if (reconnectAttempts < 6 && (hasStoredBaileysSession() || statusCode === DisconnectReason.restartRequired)) {
          reconnectAttempts += 1;
          const delayMs = Math.min(12000, reconnectAttempts * 2000);
          connectionStatus = 'connecting';
          lastErrorMessage = errObj?.message
            ? `إعادة محاولة الاتصال (${errObj.message})...`
            : 'جاري إعادة الاتصال بالواتساب...';
          reconnectTimer = setTimeout(() => {
            void startBaileysConnection({ mode: 'qr' }).catch((e) => {
              connectionStatus = 'error';
              lastErrorMessage = e instanceof Error ? e.message : 'تعذر إعادة الاتصال بالواتساب';
            });
          }, delayMs);
          if (typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
        } else {
          connectionStatus = 'error';
          lastErrorMessage = errObj?.message || 'انقطع الاتصال بالواتساب، يرجى إعادة المحاولة.';
        }
      }
    });

    const getLiveStatus = (): WhatsappConnectionStatus => connectionStatus;

    if (mode === 'pairing_code' && !state.creds.registered) {
      // Wait for Baileys WebSocket & Noise registration handshake to reach QR/ready state (up to 12s)
      await Promise.race([
        handshakeReady,
        new Promise<void>((resolve) => setTimeout(resolve, 12000)),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (activeSocket === sock && getLiveStatus() !== 'connected' && getLiveStatus() !== 'error') {
        try {
          const code = await sock.requestPairingCode(pairingDigits);
          lastPairingCode = code;
          lastQrRaw = null;
          lastQrDataUrl = null;
          connectionStatus = 'pairing_code_ready';
        } catch (err) {
          connectionStatus = 'error';
          lastErrorMessage = err instanceof Error ? err.message : 'تعذر إصدار كود الربط';
          throw new Error(lastErrorMessage);
        }
      } else if (getLiveStatus() === 'error') {
        throw new Error(lastErrorMessage || 'انقطع الاتصال بالواتساب قبل إصدار كود الربط');
      }
    } else if (mode === 'qr') {
      const startWait = Date.now();
      while (Date.now() - startWait < 9000) {
        const liveStatus = getLiveStatus();
        if (lastQrDataUrl || liveStatus === 'connected' || liveStatus === 'error') break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }

    return {
      status: connectionStatus,
      qr_data_url: lastQrDataUrl,
      pairing_code: lastPairingCode,
      connected_phone: lastConnectedPhone,
      error: lastErrorMessage,
    };
  };

  const p = runConnect().finally(() => {
    if (activeConnectPromise === p) {
      activeConnectPromise = null;
    }
  });
  activeConnectPromise = p;
  return p;
}

async function ensureBaileysConnected(waitMs = 12000): Promise<boolean> {
  if (activeSocket && connectionStatus === 'connected') return true;
  if (activeConnectPromise) {
    await Promise.race([activeConnectPromise.catch(() => null), new Promise((r) => setTimeout(r, waitMs))]);
  } else if (hasStoredBaileysSession() && connectionStatus !== 'logged_out') {
    const connP = startBaileysConnection({ mode: 'qr' }).catch(() => null);
    await Promise.race([connP, new Promise((r) => setTimeout(r, waitMs))]);
  }
  const deadline = Date.now() + 4000;
  while (connectionStatus === 'connecting' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
  }
  return Boolean(activeSocket && connectionStatus === 'connected');
}

export async function disconnectBaileys(clearAuth = false): Promise<void> {
  manualDisconnectRequested = true;
  if (clearAuth && activeSocket) {
    try {
      await activeSocket.logout();
    } catch {
      // ignore logout error if socket already closed
    }
  }
  closeActiveSocketOnly();
  lastQrRaw = null;
  lastQrDataUrl = null;
  lastPairingCode = null;
  lastErrorMessage = null;
  connectionStatus = 'disconnected';
  if (clearAuth) {
    clearStoredBaileysAuth();
    lastConnectedJid = null;
    lastConnectedPhone = null;
  }
}

export function resumeWhatsappSessionOnBoot(): void {
  try {
    const settings = getWhatsappSettings();
    if (
      settings.transport_mode === 'baileys_qr' &&
      hasStoredBaileysSession() &&
      !activeSocket
    ) {
      void startBaileysConnection({ mode: 'qr' }).catch((err) => {
        console.warn('[WhatsApp] Auto-resume warning:', err instanceof Error ? err.message : err);
      });
    }
  } catch {
    // ignore startup errors before DB ready
  }
}

// =========================================================================
// Unified Sender Transport (Baileys / Meta Cloud API / Webhook Gateway)
// =========================================================================
async function deliverRawWhatsappText(params: {
  recipientDigits: string;
  text: string;
  settings: WhatsappSettingsRecord;
}): Promise<{ ok: boolean; error?: string }> {
  const { recipientDigits, text, settings } = params;

  if (settings.transport_mode === 'baileys_qr') {
    const ready = await ensureBaileysConnected(12000);
    if (!ready || !activeSocket || connectionStatus !== 'connected') {
      return {
        ok: false,
        error: 'رقم الواتساب المرسل غير متصل حاليًا — يرجى ربط الرقم بالـ QR أو كود الهاتف من لوحة تحكم الواتساب',
      };
    }

    try {
      let targetJid = `${recipientDigits}@s.whatsapp.net`;
      try {
        const checks = await activeSocket.onWhatsApp(recipientDigits);
        const hit = Array.isArray(checks) ? checks[0] : null;
        if (hit && hit.exists === false) {
          return { ok: false, error: `الرقم ${recipientDigits} غير مسجل على واتساب` };
        }
        if (hit?.jid) targetJid = hit.jid;
      } catch {
        // Fallback directly to standard JID
      }
      await activeSocket.sendMessage(targetJid, { text });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'فشل إرسال رسالة الواتساب عبر الجلسة المرتبطة',
      };
    }
  }

  if (settings.transport_mode === 'meta_cloud_api') {
    if (!settings.meta_phone_number_id || !settings.meta_access_token) {
      return {
        ok: false,
        error: 'بيانات Meta WhatsApp Cloud API غير مكتملة (Phone Number ID أو Access Token)',
      };
    }
    try {
      const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(settings.meta_phone_number_id)}/messages`;
      const bodyPayload = settings.meta_template_name.trim()
        ? {
            messaging_product: 'whatsapp',
            to: recipientDigits,
            type: 'template',
            template: {
              name: settings.meta_template_name.trim(),
              language: { code: settings.meta_language.trim() || 'ar' },
              components: [
                {
                  type: 'body',
                  parameters: [{ type: 'text', text: text.slice(0, 900) }],
                },
              ],
            },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipientDigits,
            type: 'text',
            text: { preview_url: false, body: text },
          };

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.meta_access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return { ok: false, error: `Meta API (${resp.status}): ${errText.slice(0, 220)}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'فشل الاتصال بـ Meta Cloud API' };
    }
  }

  // webhook_gateway
  if (!settings.gateway_url.trim()) {
    return { ok: false, error: 'رابط بوابة الواتساب الخارجية غير مضبوط' };
  }
  try {
    const resp = await fetch(settings.gateway_url.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(settings.gateway_token.trim()
          ? {
              Authorization: `Bearer ${settings.gateway_token.trim()}`,
              'X-API-Key': settings.gateway_token.trim(),
            }
          : {}),
      },
      body: JSON.stringify({
        sender: normalizeWhatsappDigits(settings.sender_phone, settings.default_country_code) || settings.sender_phone,
        to: recipientDigits,
        phone: recipientDigits,
        message: text,
        body: text,
        token: settings.gateway_token.trim() || undefined,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { ok: false, error: `Gateway (${resp.status}): ${errText.slice(0, 220)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'فشل الإرسال عبر البوابة الخارجية' };
  }
}

const pendingWhatsappTasks = new Set<Promise<void>>();

export function enqueueWhatsappTask(task: Promise<void>): void {
  pendingWhatsappTasks.add(task);
  task
    .catch((err) => {
      console.warn('[WhatsApp] Async alert error:', err instanceof Error ? err.message : err);
    })
    .finally(() => {
      pendingWhatsappTasks.delete(task);
    });
}

// =========================================================================
// Provider Event Dispatchers (Merchants, Captains, Service Providers)
// =========================================================================
export function notifyMerchantNewOrderWhatsApp(input: {
  merchantId: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerPhone?: string;
  zoneName?: string;
  totalAmount: number;
  itemsSummary?: string;
  paymentMethod?: string;
}): void {
  enqueueWhatsappTask(
    (async () => {
      const settings = getWhatsappSettings();
      if (!settings.notify_merchants) return;

      const merchant = db
        .prepare(
          'SELECT id, business_name_ar, phone, whatsapp_phone, is_open_now, verification_status FROM merchants WHERE id = ?'
        )
        .get(String(input.merchantId)) as
        | {
            id: string;
            business_name_ar: string;
            phone: string;
            whatsapp_phone: string;
            is_open_now: number;
            verification_status: string;
          }
        | undefined;

      if (!merchant || merchant.verification_status !== 'approved') return;

      const rawPhone = merchant.whatsapp_phone?.trim() || merchant.phone?.trim() || '';
      const digits = normalizeWhatsappDigits(rawPhone, settings.default_country_code);
      if (!digits) {
        recordWhatsappLog({
          eventType: 'merchant_new_order',
          recipientRole: 'merchant',
          recipientId: merchant.id,
          recipientName: merchant.business_name_ar,
          recipientPhone: rawPhone || '-',
          senderPhone: settings.sender_phone,
          referenceType: 'order',
          referenceId: input.orderId,
          referenceNumber: input.orderNumber,
          status: 'failed',
          errorMessage: 'تعذر الإرسال — رقم هاتف/واتساب المتجر غير مسجل أو غير صالح',
          transportMode: settings.transport_mode,
        });
        return;
      }

      if (!settings.is_enabled) {
        recordWhatsappLog({
          eventType: 'merchant_new_order',
          recipientRole: 'merchant',
          recipientId: merchant.id,
          recipientName: merchant.business_name_ar,
          recipientPhone: digits,
          senderPhone: settings.sender_phone,
          referenceType: 'order',
          referenceId: input.orderId,
          referenceNumber: input.orderNumber,
          status: 'skipped_disabled',
          errorMessage: 'تم التخطي — نظام إشعارات الواتساب التلقائية متوقف حاليًا (فعّله من لوحة التحكم)',
          transportMode: settings.transport_mode,
        });
        return;
      }

      if (settings.respect_provider_availability && Number(merchant.is_open_now ?? 1) !== 1) {
        recordWhatsappLog({
          eventType: 'merchant_new_order',
          recipientRole: 'merchant',
          recipientId: merchant.id,
          recipientName: merchant.business_name_ar,
          recipientPhone: digits,
          senderPhone: settings.sender_phone,
          referenceType: 'order',
          referenceId: input.orderId,
          referenceNumber: input.orderNumber,
          status: 'skipped_unavailable',
          errorMessage: 'تم التخطي — التاجر مفعل وضعه «مغلق الآن»',
          transportMode: settings.transport_mode,
        });
        return;
      }

      if (alreadySentForReference('order', input.orderId, digits, 'merchant_new_order')) return;

      const text = renderTemplate(settings.merchant_template_ar, {
        order_number: input.orderNumber,
        provider_name: merchant.business_name_ar,
        customer_name: input.customerName || 'عميل اطلبها',
        zone_name: input.zoneName || 'المنزلة',
        total: input.totalAmount,
        payment_method: input.paymentMethod || 'كاش عند الاستلام',
        details: input.itemsSummary || 'راجع تفاصيل الطلب من تطبيق التاجر',
      });

      const res = await deliverRawWhatsappText({ recipientDigits: digits, text, settings });
      recordWhatsappLog({
        eventType: 'merchant_new_order',
        recipientRole: 'merchant',
        recipientId: merchant.id,
        recipientName: merchant.business_name_ar,
        recipientPhone: digits,
        senderPhone: settings.sender_phone,
        referenceType: 'order',
        referenceId: input.orderId,
        referenceNumber: input.orderNumber,
        messageText: text,
        status: res.ok ? 'sent' : 'failed',
        errorMessage: res.error || '',
        transportMode: settings.transport_mode,
      });
    })()
  );
}

export function notifyCaptainTaskWhatsApp(input: {
  captainId: string;
  eventType: string;
  referenceType: 'order' | 'trip' | 'parcel' | 'cargo_move' | 'travel_booking';
  referenceId: string;
  referenceNumber: string;
  serviceNameAr: string;
  pickupAddress?: string;
  dropoffAddress?: string;
  totalAmount?: number;
  detailsAr?: string;
  allowBusy?: boolean;
}): void {
  enqueueWhatsappTask(
    (async () => {
      const settings = getWhatsappSettings();
      if (!settings.notify_captains) return;

      const cap = db
        .prepare('SELECT id, full_name, phone, availability_status, verification_status FROM captains WHERE id = ?')
        .get(String(input.captainId)) as
        | {
            id: string;
            full_name: string;
            phone: string;
            availability_status: string;
            verification_status: string;
          }
        | undefined;

      if (!cap || cap.verification_status !== 'approved') return;

      const digits = normalizeWhatsappDigits(cap.phone, settings.default_country_code);
      if (!digits) {
        recordWhatsappLog({
          eventType: input.eventType,
          recipientRole: 'captain',
          recipientId: cap.id,
          recipientName: cap.full_name,
          recipientPhone: cap.phone || '-',
          senderPhone: settings.sender_phone,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          referenceNumber: input.referenceNumber,
          status: 'failed',
          errorMessage: 'تعذر الإرسال — رقم هاتف الكابتن غير صالح',
          transportMode: settings.transport_mode,
        });
        return;
      }

      if (!settings.is_enabled) {
        recordWhatsappLog({
          eventType: input.eventType,
          recipientRole: 'captain',
          recipientId: cap.id,
          recipientName: cap.full_name,
          recipientPhone: digits,
          senderPhone: settings.sender_phone,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          referenceNumber: input.referenceNumber,
          status: 'skipped_disabled',
          errorMessage: 'تم التخطي — نظام إشعارات الواتساب التلقائية متوقف حاليًا (فعّله من لوحة التحكم)',
          transportMode: settings.transport_mode,
        });
        return;
      }

      const avail = String(cap.availability_status || 'offline').toLowerCase();
      if (settings.respect_provider_availability) {
        if (avail === 'offline' || (avail === 'busy' && !input.allowBusy)) {
          recordWhatsappLog({
            eventType: input.eventType,
            recipientRole: 'captain',
            recipientId: cap.id,
            recipientName: cap.full_name,
            recipientPhone: digits,
            senderPhone: settings.sender_phone,
            referenceType: input.referenceType,
            referenceId: input.referenceId,
            referenceNumber: input.referenceNumber,
            status: 'skipped_unavailable',
            errorMessage: `تم التخطي — حالة الكابتن (${avail === 'offline' ? 'غير متاح / مغلق' : 'مشغول'})`,
            transportMode: settings.transport_mode,
          });
          return;
        }
      }

      if (alreadySentForReference(input.referenceType, input.referenceId, digits, input.eventType)) return;

      const text = renderTemplate(settings.captain_template_ar, {
        order_number: input.referenceNumber,
        provider_name: cap.full_name,
        service_name: input.serviceNameAr,
        pickup_address: input.pickupAddress || 'حسب تفاصيل الطلب',
        dropoff_address: input.dropoffAddress || 'حسب موقع العميل',
        total: input.totalAmount ?? 0,
        details: input.detailsAr || '',
      });

      const res = await deliverRawWhatsappText({ recipientDigits: digits, text, settings });
      recordWhatsappLog({
        eventType: input.eventType,
        recipientRole: 'captain',
        recipientId: cap.id,
        recipientName: cap.full_name,
        recipientPhone: digits,
        senderPhone: settings.sender_phone,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        referenceNumber: input.referenceNumber,
        messageText: text,
        status: res.ok ? 'sent' : 'failed',
        errorMessage: res.error || '',
        transportMode: settings.transport_mode,
      });
    })()
  );
}

export function broadcastOpenTaskToAvailableCaptainsWhatsApp(input: {
  eventType: string;
  referenceType: 'order' | 'trip' | 'parcel' | 'cargo_move';
  referenceId: string;
  referenceNumber: string;
  serviceType: 'stores' | 'pharmacy' | 'rides' | 'parcels' | 'cargo_moving';
  serviceNameAr: string;
  requiredVehicle?: string;
  allowedCaptainIds?: string[];
  pickupAddress?: string;
  dropoffAddress?: string;
  totalAmount?: number;
  detailsAr?: string;
}): void {
  enqueueWhatsappTask(
    (async () => {
      const settings = getWhatsappSettings();
      if (!settings.notify_captains || !settings.broadcast_unassigned_captains) return;

      const captains = db
        .prepare(
          `SELECT id, full_name, phone, vehicle_type, allowed_services_json, availability_status
           FROM captains
           WHERE verification_status = 'approved' AND availability_status = 'available'
           ORDER BY rating_avg DESC, completed_count DESC`
        )
        .all() as Array<{
        id: string;
        full_name: string;
        phone: string;
        vehicle_type: string;
        allowed_services_json: string;
        availability_status: string;
      }>;

      const eligible: typeof captains = [];
      for (const cap of captains) {
        if (input.allowedCaptainIds && input.allowedCaptainIds.length > 0 && !input.allowedCaptainIds.includes(cap.id)) {
          continue;
        }
        if (input.requiredVehicle && String(cap.vehicle_type) !== String(input.requiredVehicle)) {
          continue;
        }
        const compat = isCaptainCompatibleWithService(
          { vehicle_type: cap.vehicle_type, allowed_services_json: cap.allowed_services_json },
          input.serviceType
        );
        if (!compat.compatible) continue;
        eligible.push(cap);
        if (eligible.length >= settings.max_broadcast_recipients) break;
      }

      if (!settings.is_enabled) {
        const firstCap = eligible[0];
        if (firstCap) {
          const digits = normalizeWhatsappDigits(firstCap.phone, settings.default_country_code) || firstCap.phone || '-';
          recordWhatsappLog({
            eventType: input.eventType,
            recipientRole: 'captain',
            recipientId: firstCap.id,
            recipientName: `${firstCap.full_name} (بث ${eligible.length} كباتن)`,
            recipientPhone: digits,
            senderPhone: settings.sender_phone,
            referenceType: input.referenceType,
            referenceId: input.referenceId,
            referenceNumber: input.referenceNumber,
            status: 'skipped_disabled',
            errorMessage: 'تم التخطي — نظام إشعارات الواتساب التلقائية متوقف حاليًا (فعّله من لوحة التحكم)',
            transportMode: settings.transport_mode,
          });
        }
        return;
      }

      for (const cap of eligible) {
        const digits = normalizeWhatsappDigits(cap.phone, settings.default_country_code);
        if (!digits) continue;
        if (alreadySentForReference(input.referenceType, input.referenceId, digits, input.eventType)) continue;

        const text = renderTemplate(settings.captain_template_ar, {
          order_number: input.referenceNumber,
          provider_name: cap.full_name,
          service_name: input.serviceNameAr,
          pickup_address: input.pickupAddress || 'حسب تفاصيل الطلب',
          dropoff_address: input.dropoffAddress || 'حسب موقع العميل',
          total: input.totalAmount ?? 0,
          details: input.detailsAr || '',
        });

        const res = await deliverRawWhatsappText({ recipientDigits: digits, text, settings });
        recordWhatsappLog({
          eventType: input.eventType,
          recipientRole: 'captain',
          recipientId: cap.id,
          recipientName: cap.full_name,
          recipientPhone: digits,
          senderPhone: settings.sender_phone,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          referenceNumber: input.referenceNumber,
          messageText: text,
          status: res.ok ? 'sent' : 'failed',
          errorMessage: res.error || '',
          transportMode: settings.transport_mode,
        });
      }
    })()
  );
}

export function notifyServiceProviderRequestWhatsApp(input: {
  providerId?: string | null;
  categoryId: string;
  eventType: 'service_provider_assigned' | 'service_provider_open_request';
  referenceId: string;
  referenceNumber: string;
  categoryNameAr: string;
  customerName: string;
  address: string;
  preferredTime?: string;
  description?: string;
}): void {
  enqueueWhatsappTask(
    (async () => {
      const settings = getWhatsappSettings();
      if (!settings.notify_service_providers) return;

      if (input.providerId) {
        const prov = db
          .prepare('SELECT id, display_name_ar, phone, is_available, approval_status FROM service_providers WHERE id = ?')
          .get(String(input.providerId)) as
          | {
              id: string;
              display_name_ar: string;
              phone: string;
              is_available: number;
              approval_status: string;
            }
          | undefined;

        if (!prov || prov.approval_status !== 'approved') return;
        const digits = normalizeWhatsappDigits(prov.phone, settings.default_country_code);
        if (!digits) {
          recordWhatsappLog({
            eventType: input.eventType,
            recipientRole: 'service_provider',
            recipientId: prov.id,
            recipientName: prov.display_name_ar,
            recipientPhone: prov.phone || '-',
            senderPhone: settings.sender_phone,
            referenceType: 'home_service_request',
            referenceId: input.referenceId,
            referenceNumber: input.referenceNumber,
            status: 'failed',
            errorMessage: 'تعذر الإرسال — رقم هاتف مقدم الخدمة غير صالح',
            transportMode: settings.transport_mode,
          });
          return;
        }

        if (!settings.is_enabled) {
          recordWhatsappLog({
            eventType: input.eventType,
            recipientRole: 'service_provider',
            recipientId: prov.id,
            recipientName: prov.display_name_ar,
            recipientPhone: digits,
            senderPhone: settings.sender_phone,
            referenceType: 'home_service_request',
            referenceId: input.referenceId,
            referenceNumber: input.referenceNumber,
            status: 'skipped_disabled',
            errorMessage: 'تم التخطي — نظام إشعارات الواتساب التلقائية متوقف حاليًا (فعّله من لوحة التحكم)',
            transportMode: settings.transport_mode,
          });
          return;
        }

        if (settings.respect_provider_availability && Number(prov.is_available ?? 1) !== 1) {
          recordWhatsappLog({
            eventType: input.eventType,
            recipientRole: 'service_provider',
            recipientId: prov.id,
            recipientName: prov.display_name_ar,
            recipientPhone: digits,
            senderPhone: settings.sender_phone,
            referenceType: 'home_service_request',
            referenceId: input.referenceId,
            referenceNumber: input.referenceNumber,
            status: 'skipped_unavailable',
            errorMessage: 'تم التخطي — مقدم الخدمة مفعل وضعه «غير متاح»',
            transportMode: settings.transport_mode,
          });
          return;
        }

        if (alreadySentForReference('home_service_request', input.referenceId, digits, input.eventType)) return;

        const text = renderTemplate(settings.service_provider_template_ar, {
          order_number: input.referenceNumber,
          provider_name: prov.display_name_ar,
          service_name: input.categoryNameAr,
          customer_name: input.customerName || 'عميل اطلبها',
          address: input.address,
          preferred_time: input.preferredTime || 'في أقرب وقت',
          details: input.description || 'راجع تفاصيل الطلب في التطبيق',
        });

        const res = await deliverRawWhatsappText({ recipientDigits: digits, text, settings });
        recordWhatsappLog({
          eventType: input.eventType,
          recipientRole: 'service_provider',
          recipientId: prov.id,
          recipientName: prov.display_name_ar,
          recipientPhone: digits,
          senderPhone: settings.sender_phone,
          referenceType: 'home_service_request',
          referenceId: input.referenceId,
          referenceNumber: input.referenceNumber,
          messageText: text,
          status: res.ok ? 'sent' : 'failed',
          errorMessage: res.error || '',
          transportMode: settings.transport_mode,
        });
        return;
      }

      // Open category request: notify available providers in this category
      const providers = db
        .prepare(
          `SELECT id, display_name_ar, phone, is_available
           FROM service_providers
           WHERE approval_status = 'approved' AND category_id = ? AND is_available = 1
           ORDER BY rating_avg DESC, completed_jobs_count DESC
           LIMIT ?`
        )
        .all(input.categoryId, settings.max_broadcast_recipients) as Array<{
        id: string;
        display_name_ar: string;
        phone: string;
        is_available: number;
      }>;

      if (!settings.is_enabled) {
        const firstProv = providers[0];
        if (firstProv) {
          const digits = normalizeWhatsappDigits(firstProv.phone, settings.default_country_code) || firstProv.phone || '-';
          recordWhatsappLog({
            eventType: input.eventType,
            recipientRole: 'service_provider',
            recipientId: firstProv.id,
            recipientName: `${firstProv.display_name_ar} (تخصص ${input.categoryNameAr})`,
            recipientPhone: digits,
            senderPhone: settings.sender_phone,
            referenceType: 'home_service_request',
            referenceId: input.referenceId,
            referenceNumber: input.referenceNumber,
            status: 'skipped_disabled',
            errorMessage: 'تم التخطي — نظام إشعارات الواتساب التلقائية متوقف حاليًا (فعّله من لوحة التحكم)',
            transportMode: settings.transport_mode,
          });
        }
        return;
      }

      for (const prov of providers) {
        const digits = normalizeWhatsappDigits(prov.phone, settings.default_country_code);
        if (!digits) {
          recordWhatsappLog({
            eventType: input.eventType,
            recipientRole: 'service_provider',
            recipientId: prov.id,
            recipientName: prov.display_name_ar,
            recipientPhone: prov.phone || '-',
            senderPhone: settings.sender_phone,
            referenceType: 'home_service_request',
            referenceId: input.referenceId,
            referenceNumber: input.referenceNumber,
            status: 'failed',
            errorMessage: 'تعذر الإرسال — رقم هاتف مقدم الخدمة غير صالح',
            transportMode: settings.transport_mode,
          });
          continue;
        }
        if (alreadySentForReference('home_service_request', input.referenceId, digits, input.eventType)) continue;

        const text = renderTemplate(settings.service_provider_template_ar, {
          order_number: input.referenceNumber,
          provider_name: prov.display_name_ar,
          service_name: input.categoryNameAr,
          customer_name: input.customerName || 'عميل اطلبها',
          address: input.address,
          preferred_time: input.preferredTime || 'في أقرب وقت',
          details: input.description || 'طلب خدمة متاح في تخصصك — افتح التطبيق الآن',
        });

        const res = await deliverRawWhatsappText({ recipientDigits: digits, text, settings });
        recordWhatsappLog({
          eventType: input.eventType,
          recipientRole: 'service_provider',
          recipientId: prov.id,
          recipientName: prov.display_name_ar,
          recipientPhone: digits,
          senderPhone: settings.sender_phone,
          referenceType: 'home_service_request',
          referenceId: input.referenceId,
          referenceNumber: input.referenceNumber,
          messageText: text,
          status: res.ok ? 'sent' : 'failed',
          errorMessage: res.error || '',
          transportMode: settings.transport_mode,
        });
      }
    })()
  );
}

// =========================================================================
// Admin Control Panel API Endpoints
// =========================================================================
export function registerWhatsappRoutes(app: Express): void {
  initWhatsappTables();

  app.get('/api/admin/whatsapp/status', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const settings = getWhatsappSettings();
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 50) || 50));
    const logs = db
      .prepare('SELECT * FROM whatsapp_message_logs ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;

    const stats = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END), 0) as sent_count,
           COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) as failed_count,
           COALESCE(SUM(CASE WHEN status IN ('skipped_unavailable', 'skipped_disabled') THEN 1 ELSE 0 END), 0) as skipped_count
         FROM whatsapp_message_logs`
      )
      .get() as { total: number; sent_count: number; failed_count: number; skipped_count: number };

    res.json({
      ok: true,
      settings: {
        ...settings,
        meta_access_token_masked: settings.meta_access_token
          ? `${settings.meta_access_token.slice(0, 6)}••••${settings.meta_access_token.slice(-4)}`
          : '',
        gateway_token_masked: settings.gateway_token
          ? `${settings.gateway_token.slice(0, 4)}••••`
          : '',
      },
      connection: {
        status: connectionStatus,
        has_saved_session: hasStoredBaileysSession(),
        connected_phone: lastConnectedPhone,
        connected_jid: lastConnectedJid,
        qr_data_url: lastQrDataUrl,
        qr_raw_present: Boolean(lastQrRaw),
        pairing_code: lastPairingCode,
        error: lastErrorMessage,
      },
      stats,
      logs,
    });
  });

  app.put('/api/admin/whatsapp/settings', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const current = getWhatsappSettings();
    const body = (req.body || {}) as Record<string, unknown>;

    const rawMode = String(body.transport_mode ?? current.transport_mode).trim();
    const transportMode: WhatsappTransportMode =
      rawMode === 'meta_cloud_api' || rawMode === 'webhook_gateway' ? rawMode : 'baileys_qr';

    const senderPhoneRaw =
      body.sender_phone !== undefined ? String(body.sender_phone).trim() : current.sender_phone;
    const defaultCc =
      body.default_country_code !== undefined
        ? String(body.default_country_code).replace(/\D/g, '').slice(0, 4) || '20'
        : current.default_country_code;

    const isEnabled = body.is_enabled !== undefined ? Boolean(body.is_enabled) : current.is_enabled;
    const respectAvail =
      body.respect_provider_availability !== undefined
        ? Boolean(body.respect_provider_availability)
        : current.respect_provider_availability;
    const notifyMerchants =
      body.notify_merchants !== undefined ? Boolean(body.notify_merchants) : current.notify_merchants;
    const notifyCaptains =
      body.notify_captains !== undefined ? Boolean(body.notify_captains) : current.notify_captains;
    const notifyProviders =
      body.notify_service_providers !== undefined
        ? Boolean(body.notify_service_providers)
        : current.notify_service_providers;
    const broadcastOpen =
      body.broadcast_unassigned_captains !== undefined
        ? Boolean(body.broadcast_unassigned_captains)
        : current.broadcast_unassigned_captains;
    const maxBroadcast =
      body.max_broadcast_recipients !== undefined
        ? Math.max(1, Math.min(30, Math.round(Number(body.max_broadcast_recipients) || 8)))
        : current.max_broadcast_recipients;

    const nextMetaToken =
      body.meta_access_token !== undefined && !String(body.meta_access_token).includes('••••')
        ? String(body.meta_access_token).trim()
        : current.meta_access_token;
    const nextGatewayToken =
      body.gateway_token !== undefined && !String(body.gateway_token).includes('••••')
        ? String(body.gateway_token).trim()
        : current.gateway_token;

    db.prepare(`
      UPDATE whatsapp_settings SET
        is_enabled = ?,
        transport_mode = ?,
        sender_phone = ?,
        default_country_code = ?,
        respect_provider_availability = ?,
        notify_merchants = ?,
        notify_captains = ?,
        notify_service_providers = ?,
        broadcast_unassigned_captains = ?,
        max_broadcast_recipients = ?,
        meta_phone_number_id = ?,
        meta_access_token = ?,
        meta_template_name = ?,
        meta_language = ?,
        gateway_url = ?,
        gateway_token = ?,
        merchant_template_ar = ?,
        captain_template_ar = ?,
        service_provider_template_ar = ?,
        updated_by = ?,
        updated_at = datetime('now')
      WHERE id = 'default'
    `).run(
      isEnabled ? 1 : 0,
      transportMode,
      senderPhoneRaw,
      defaultCc,
      respectAvail ? 1 : 0,
      notifyMerchants ? 1 : 0,
      notifyCaptains ? 1 : 0,
      notifyProviders ? 1 : 0,
      broadcastOpen ? 1 : 0,
      maxBroadcast,
      body.meta_phone_number_id !== undefined
        ? String(body.meta_phone_number_id).trim()
        : current.meta_phone_number_id,
      nextMetaToken,
      body.meta_template_name !== undefined
        ? String(body.meta_template_name).trim()
        : current.meta_template_name,
      body.meta_language !== undefined
        ? String(body.meta_language).trim() || 'ar'
        : current.meta_language,
      body.gateway_url !== undefined ? String(body.gateway_url).trim() : current.gateway_url,
      nextGatewayToken,
      body.merchant_template_ar !== undefined
        ? String(body.merchant_template_ar).trim() || DEFAULT_MERCHANT_TEMPLATE
        : current.merchant_template_ar,
      body.captain_template_ar !== undefined
        ? String(body.captain_template_ar).trim() || DEFAULT_CAPTAIN_TEMPLATE
        : current.captain_template_ar,
      body.service_provider_template_ar !== undefined
        ? String(body.service_provider_template_ar).trim() || DEFAULT_SERVICE_PROVIDER_TEMPLATE
        : current.service_provider_template_ar,
      auth.fullName
    );

    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'WHATSAPP_SETTINGS_UPDATED',
      entity_type: 'whatsapp_settings',
      entity_id: 'default',
      details: `تحديث إعدادات إشعارات الواتساب (${isEnabled ? 'مفعّل' : 'موقوف'} · ${transportMode} · الرقم المرسل: ${senderPhoneRaw || 'غير محدد'})`,
    });

    const updated = getWhatsappSettings();
    res.json({ ok: true, settings: updated });
  });

  app.post('/api/admin/whatsapp/connect', requireAuth, requireRole(...ALL_ADMIN_ROLES), async (req: Request, res: Response) => {
    const auth = req.auth!;
    const mode = req.body?.mode === 'pairing_code' ? 'pairing_code' : 'qr';
    const phone = req.body?.phone ? String(req.body.phone).trim() : undefined;
    const forceFresh = Boolean(req.body?.force_fresh);

    if (phone) {
      db.prepare("UPDATE whatsapp_settings SET sender_phone = ?, updated_at = datetime('now') WHERE id = 'default'").run(
        phone
      );
    }

    try {
      const result = await startBaileysConnection({ mode, phone, forceFresh });
      recordAuditLog({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'WHATSAPP_CONNECT_INITIATED',
        entity_type: 'whatsapp_auth_state',
        entity_id: 'default',
        details: `بدء ربط رقم الواتساب المرسل (${mode === 'pairing_code' ? 'كود الهاتف' : 'QR Code'})`,
      });
      res.json({ ok: true, connection: result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر بدء ربط رقم الواتساب' });
    }
  });

  app.post('/api/admin/whatsapp/disconnect', requireAuth, requireRole(...ALL_ADMIN_ROLES), async (req: Request, res: Response) => {
    const auth = req.auth!;
    const clearAuth = Boolean(req.body?.clear_auth);
    await disconnectBaileys(clearAuth);
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'WHATSAPP_DISCONNECTED',
      entity_type: 'whatsapp_auth_state',
      entity_id: 'default',
      details: clearAuth ? 'فصل وتسجيل خروج رقم الواتساب المرسل نهائيًا' : 'إيقاف اتصال الواتساب مؤقتًا',
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/whatsapp/test', requireAuth, requireRole(...ALL_ADMIN_ROLES), async (req: Request, res: Response) => {
    const settings = getWhatsappSettings();
    const rawPhone = String(req.body?.phone || '').trim();
    const digits = normalizeWhatsappDigits(rawPhone, settings.default_country_code);
    if (!digits) {
      return res.status(400).json({ error: 'يرجى إدخال رقم واتساب صحيح لإرسال الرسالة التجريبية' });
    }
    const text =
      String(req.body?.message || '').trim() ||
      '✅ رسالة تجريبية من منصة *اطلبها* — تم ربط نظام إشعارات الواتساب التلقائية بنجاح!';

    const result = await deliverRawWhatsappText({
      recipientDigits: digits,
      text,
      settings,
    });

    recordWhatsappLog({
      eventType: 'admin_test_message',
      recipientRole: 'test',
      recipientName: 'اختبار الإدارة',
      recipientPhone: digits,
      senderPhone: settings.sender_phone,
      referenceType: 'test',
      referenceId: uid('tst'),
      referenceNumber: 'TEST',
      messageText: text,
      status: result.ok ? 'sent' : 'failed',
      errorMessage: result.error || '',
      transportMode: settings.transport_mode,
    });

    if (!result.ok) {
      return res.status(400).json({ error: result.error || 'تعذر إرسال الرسالة التجريبية' });
    }
    res.json({ ok: true, sent_to: digits });
  });

  app.post('/api/admin/whatsapp/retry/:id', requireAuth, requireRole(...ALL_ADMIN_ROLES), async (req: Request, res: Response) => {
    const logId = String(req.params.id || '').trim();
    const logRow = db
      .prepare('SELECT * FROM whatsapp_message_logs WHERE id = ?')
      .get(logId) as Record<string, unknown> | undefined;
    if (!logRow) {
      return res.status(404).json({ error: 'سجل الرسالة غير موجود' });
    }
    const settings = getWhatsappSettings();
    const digits = normalizeWhatsappDigits(String(logRow.recipient_phone || ''), settings.default_country_code);
    if (!digits) {
      return res.status(400).json({ error: 'رقم الهاتف المسجل في هذا السجل غير صالح' });
    }
    const text =
      String(logRow.message_text || '').trim() ||
      `🔔 إشعار بخصوص الطلب #${String(logRow.reference_number || logRow.reference_id || '')} من منصة اطلبها — يرجى فتح التطبيق للمتابعة.`;

    const result = await deliverRawWhatsappText({ recipientDigits: digits, text, settings });
    if (result.ok) {
      db.prepare(
        "UPDATE whatsapp_message_logs SET status = 'sent', error_message = '', sender_phone = ?, transport_mode = ?, message_text = ? WHERE id = ?"
      ).run(settings.sender_phone, settings.transport_mode, text, logId);
      scheduleCloudSync('whatsapp:retry_sent');
      return res.json({ ok: true, sent_to: digits });
    }
    db.prepare(
      "UPDATE whatsapp_message_logs SET status = 'failed', error_message = ?, sender_phone = ?, transport_mode = ? WHERE id = ?"
    ).run(result.error || 'فشل إعادة الإرسال', settings.sender_phone, settings.transport_mode, logId);
    scheduleCloudSync('whatsapp:retry_failed');
    return res.status(400).json({ error: result.error || 'فشل إعادة الإرسال' });
  });

  app.delete('/api/admin/whatsapp/logs', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    db.prepare('DELETE FROM whatsapp_message_logs').run();
    recordAuditLog({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'WHATSAPP_LOGS_CLEARED',
      entity_type: 'whatsapp_message_logs',
      entity_id: 'all',
      details: 'مسح سجل رسائل الواتساب التلقائية من لوحة التحكم',
    });
    res.json({ ok: true });
  });
}
