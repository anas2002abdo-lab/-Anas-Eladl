import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { db, hashPassword, normalizePhoneForBan, uid } from './db.ts';
import { assertServiceEnabled } from './serviceControl.ts';
import { getCommissionSettings } from './commissionSystem.ts';
import { ALL_ADMIN_ROLES, isAdminAuth, requireAuth, requireRole } from './auth.ts';
import { isObjectStoragePublicUrl } from './objectStorage.ts';
import {
  extractIdempotencyKey,
  saveIdempotentResponse,
  sendIdempotentReplayIfExists,
} from './idempotency.ts';
import { notifyServiceProviderRequestWhatsApp } from './whatsappService.ts';
import { HOME_SERVICES_CATALOG_135 } from './homeServicesCatalog.ts';

const ALLOWED_IMAGE_MIME_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_PORTFOLIO_PHOTOS = 8;
const MAX_REQUEST_PHOTOS = 4;

const VALID_PROVIDER_STATUSES = new Set(['pending_review', 'approved', 'rejected', 'suspended']);
const VALID_REQUEST_STATUSES = new Set([
  'pending',
  'assigned',
  'accepted',
  'on_the_way',
  'arrived',
  'in_progress',
  'completed',
  'cancelled',
]);

export interface HomeServicesDeps {
  broadcastToRooms?: (rooms: string[], payload: Record<string, unknown>) => void;
  enqueueSystemPushNotification?: (payload: {
    targetApp: 'customer' | 'merchant' | 'captain' | 'admin' | 'all';
    recipientId?: string | null;
    titleAr: string;
    bodyAr: string;
    category?: 'alert' | 'compliance' | 'operational' | 'promo';
    deepLink?: string;
    orderId?: string | null;
    urgentOrder?: boolean;
    extraData?: Record<string, string>;
  }) => unknown;
  recordAuditLog?: (params: {
    actor_name: string;
    actor_role: string;
    action: string;
    entity_type: string;
    entity_id: string;
    details: string;
    reason?: string | null;
  }) => void;
  postDoubleEntryLedger?: (params: {
    idempotency_base: string;
    reference_type: string;
    reference_id: string;
    description_ar: string;
    debit_account_code: string;
    debit_account_type: string;
    credit_account_code: string;
    credit_account_type: string;
    amount: number;
  }) => unknown;
}

const DEFAULT_HOME_SERVICE_CATEGORIES = [
  {
    id: 'hcat_plumbing',
    slug: 'plumbing',
    name_ar: 'السباكة',
    name_en: 'Plumbing',
    icon_key: 'plumbing',
    description_ar: 'تأسيس وصيانة السباكة، كشف التسريبات، تركيب الخلاطات والسخانات والمواتير',
    sort_order: 1,
  },
  {
    id: 'hcat_electrical',
    slug: 'electrical',
    name_ar: 'الكهرباء',
    name_en: 'Electrical',
    icon_key: 'electrical_services',
    description_ar: 'تأسيس كهرباء، إصلاح الأعطال، تركيب اللوحات والمفاتيح والنجف والإنارة',
    sort_order: 2,
  },
  {
    id: 'hcat_carpentry',
    slug: 'carpentry',
    name_ar: 'النجارة',
    name_en: 'Carpentry',
    icon_key: 'carpenter',
    description_ar: 'فك وتركيب الغرف والمطابخ، إصلاح الأبواب والشبابيك والأثاث الخشبي',
    sort_order: 3,
  },
  {
    id: 'hcat_ac',
    slug: 'ac_maintenance',
    name_ar: 'صيانة التكييف',
    name_en: 'AC Maintenance',
    icon_key: 'ac_unit',
    description_ar: 'تنظيف وشحن فريون وتركيب وصيانة جميع أنواع التكييفات',
    sort_order: 4,
  },
  {
    id: 'hcat_appliances',
    slug: 'appliances',
    name_ar: 'صيانة الأجهزة المنزلية',
    name_en: 'Appliance Repair',
    icon_key: 'kitchen',
    description_ar: 'إصلاح الثلاجات والغسالات والبوتاجازات والسخانات والميكروويف',
    sort_order: 5,
  },
  {
    id: 'hcat_painting',
    slug: 'painting',
    name_ar: 'النقاشة والدهانات',
    name_en: 'Painting',
    icon_key: 'format_paint',
    description_ar: 'دهانات داخلية وخارجية، معجون وديكورات حوائط وتجديد الشقق',
    sort_order: 6,
  },
  {
    id: 'hcat_cleaning',
    slug: 'cleaning',
    name_ar: 'التنظيف',
    name_en: 'Cleaning',
    icon_key: 'cleaning_services',
    description_ar: 'تنظيف الشقق والمنازل والمفروشات والسجاد وتنظيف ما بعد التشطيب',
    sort_order: 7,
  },
  {
    id: 'hcat_labor',
    slug: 'general_labor',
    name_ar: 'العمالة والصيانة العامة',
    name_en: 'General Labor & Handyman',
    icon_key: 'handyman',
    description_ar: 'عمالة مساعدة، تركيب ستائر وشاشات، أعمال صيانة منزلية متنوعة',
    sort_order: 8,
  },
];

export const DEFAULT_PROVIDER_CONTRACT = `عقد انضمام مقدم خدمة إلى منصة «اطلبها»

أقر أنا مقدم الخدمة بأن بياناتي المسجلة صحيحة، وأوافق على الآتي:
1. أنفذ الخدمات التي اخترتها بنفسي في التسجيل، وألتزم بالسعر الذي أحدده للعميل بعد موافقته عليه، ولا أتحرك ولا أبدأ التنفيذ قبل موافقته على السعر.
2. أرد على طلب الخدمة خلال 10 دقائق من وصوله إليّ، وعدم الرد في المدة يعد رفضًا ويحوَّل الطلب إلى مقدم خدمة آخر مع إشعار إدارة المنصة.
3. أحافظ على سرية بيانات العميل، ولا أستخدم رقم هاتفه أو عنوانه إلا لتنفيذ الخدمة المطلوبة.
4. أصوّر العمل المنفذ قبل إنهاء الطلب، ولا يُنهى الطلب إلا بصورة العمل ورمز التأكيد (OTP) من العميل.
5. ألتزم بمدة الضمان التي حددتها بنفسي عند التسجيل إن كانت مهنتي تقبل الضمان، وأصلح عيوب تنفيذي خلالها دون مقابل إضافي عن نفس العيب.
6. عمولة المنصة هي النسبة المعلنة في حسابي وقت تنفيذ الخدمة (الافتراضية 10% من سعر الخدمة ما لم تعلن الإدارة غير ذلك)، وتُخصم عند التسوية.
7. للمنصة إيقاف حسابي أو إخفاء خدماتي عند مخالفة هذا العقد أو تكرار شكاوى العملاء، بعد مراجعة الإدارة.
8. موافقتي إلكترونيًا على هذا العقد عند التسجيل تعد إمضاءً إلكترونيًا ملزمًا لي، ويجوز الاحتجاج به والمقاضاة عليه. تعديل الإدارة للعقد يسري على من يسجل بعده فقط، ولا يغيّر نسخة العقد التي وافقت عليها.`;

export function getProviderContract(): { version: number; text: string } {
  initHomeServicesTables();
  const text = db.prepare("SELECT value FROM home_services_settings WHERE key = 'contract_text'").get() as { value: string } | undefined;
  const ver = db.prepare("SELECT value FROM home_services_settings WHERE key = 'contract_version'").get() as { value: string } | undefined;
  return { version: Number(ver?.value || 1), text: String(text?.value || DEFAULT_PROVIDER_CONTRACT) };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export function initHomeServicesTables(): { changed: boolean; seededSections: number; seededServices: number } {
  let seededSections = 0;
  let seededServices = 0;
  let seedChanged = false;
  db.exec(`
    CREATE TABLE IF NOT EXISTS home_service_categories (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL DEFAULT '',
      icon_key TEXT NOT NULL DEFAULT 'handyman',
      description_ar TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS service_providers (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      display_name_ar TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      email TEXT,
      password_hash TEXT NOT NULL,
      category_id TEXT NOT NULL,
      specialties_json TEXT NOT NULL DEFAULT '[]',
      city TEXT NOT NULL DEFAULT 'المنزلة',
      zone_id TEXT,
      zone_name TEXT NOT NULL DEFAULT 'وسط مدينة المنزلة',
      address TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      inspection_fee REAL NOT NULL DEFAULT 50,
      pricing_notes TEXT NOT NULL DEFAULT '',
      price_list_json TEXT NOT NULL DEFAULT '[]',
      working_hours TEXT NOT NULL DEFAULT '9:00 ص - 9:00 م',
      portfolio_photos_json TEXT NOT NULL DEFAULT '[]',
      avatar_url TEXT NOT NULL DEFAULT '',
      national_id TEXT NOT NULL DEFAULT '',
      national_id_photo_url TEXT NOT NULL DEFAULT '',
      approval_status TEXT NOT NULL DEFAULT 'pending_review',
      rejection_reason TEXT,
      admin_notes TEXT,
      is_available INTEGER NOT NULL DEFAULT 1,
      rating_avg REAL NOT NULL DEFAULT 5.0,
      rating_count INTEGER NOT NULL DEFAULT 0,
      completed_jobs_count INTEGER NOT NULL DEFAULT 0,
      token_version INTEGER NOT NULL DEFAULT 0,
      tracking_code TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS service_provider_media (
      id TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      data_url TEXT NOT NULL,
      byte_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS home_service_requests (
      id TEXT PRIMARY KEY,
      request_number TEXT UNIQUE NOT NULL,
      customer_id TEXT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      category_id TEXT NOT NULL,
      category_name_ar TEXT NOT NULL DEFAULT '',
      provider_id TEXT,
      provider_name TEXT,
      provider_phone TEXT,
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      photos_json TEXT NOT NULL DEFAULT '[]',
      completion_photos_json TEXT NOT NULL DEFAULT '[]',
      price_status TEXT NOT NULL DEFAULT '',
      zone_id TEXT,
      address TEXT NOT NULL,
      lat REAL,
      lng REAL,
      preferred_time TEXT NOT NULL DEFAULT 'في أقرب وقت',
      inspection_fee REAL NOT NULL DEFAULT 0,
      quoted_price REAL,
      final_price REAL,
      status TEXT NOT NULL DEFAULT 'pending',
      completion_otp TEXT NOT NULL,
      customer_rating INTEGER,
      customer_review TEXT,
      admin_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_service_providers_status ON service_providers(approval_status, category_id);
    CREATE INDEX IF NOT EXISTS idx_home_service_requests_customer ON home_service_requests(customer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_home_service_requests_provider ON home_service_requests(provider_id, status);
  `);

  // Migration for existing databases: completion photos (craftsman must
  // photograph the finished work before closing the job).
  const hsCols = db.prepare("PRAGMA table_info(home_service_requests)").all() as Array<{ name: string }>;
  if (!hsCols.some((c) => c.name === 'completion_photos_json')) {
    db.exec("ALTER TABLE home_service_requests ADD COLUMN completion_photos_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!hsCols.some((c) => c.name === 'price_status')) {
    db.exec("ALTER TABLE home_service_requests ADD COLUMN price_status TEXT NOT NULL DEFAULT ''");
  }

  const addCol = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  addCol('home_service_categories', 'catalog_kind', "catalog_kind TEXT NOT NULL DEFAULT 'legacy'");
  addCol('service_providers', 'provider_mode', "provider_mode TEXT NOT NULL DEFAULT 'mobile'");
  addCol('service_providers', 'lat', 'lat REAL');
  addCol('service_providers', 'lng', 'lng REAL');
  addCol('service_providers', 'warranty_days', 'warranty_days INTEGER NOT NULL DEFAULT 0');
  addCol('service_providers', 'contract_version', 'contract_version INTEGER NOT NULL DEFAULT 0');
  addCol('service_providers', 'contract_accepted_at', 'contract_accepted_at TEXT');
  addCol('service_providers', 'contract_snapshot', "contract_snapshot TEXT NOT NULL DEFAULT ''");
  for (const [col, ddl] of [
    ['service_id', 'service_id TEXT'],
    ['service_name_ar', "service_name_ar TEXT NOT NULL DEFAULT ''"],
    ['voice_url', "voice_url TEXT NOT NULL DEFAULT ''"],
    ['location_type', "location_type TEXT NOT NULL DEFAULT 'custom'"],
    ['problem_address', "problem_address TEXT NOT NULL DEFAULT ''"],
    ['offered_at', 'offered_at TEXT'],
    ['offer_expires_at', 'offer_expires_at TEXT'],
    ['rejected_provider_ids_json', "rejected_provider_ids_json TEXT NOT NULL DEFAULT '[]'"],
    ['arrived_at', 'arrived_at TEXT'],
    ['warranty_days', 'warranty_days INTEGER NOT NULL DEFAULT 0'],
  ] as const) addCol('home_service_requests', col, ddl);

  db.exec(`
    CREATE TABLE IF NOT EXISTS home_services_catalog (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      icon_key TEXT NOT NULL DEFAULT 'handyman',
      is_active INTEGER NOT NULL DEFAULT 1,
      warranty_allowed INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS service_provider_services (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      UNIQUE (provider_id, service_id)
    );
    CREATE TABLE IF NOT EXISTS home_service_messages (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      sender_id TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL DEFAULT '',
      media_url TEXT NOT NULL DEFAULT '',
      lat REAL,
      lng REAL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_hs_messages_request ON home_service_messages(request_id, created_at);
    CREATE TABLE IF NOT EXISTS home_services_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );
  `);

  // service_provider_services gained a single-column id (provider|service)
  // so Cloud SQL delta sync can track it like every other table; without it
  // a craftsman's chosen jobs lived only in ephemeral local SQLite.
  addCol('service_provider_services', 'id', 'id TEXT');
  db.exec("UPDATE service_provider_services SET id = provider_id || '|' || service_id WHERE id IS NULL OR id = ''");
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sps_id ON service_provider_services(id)');

  // Seed the approved services catalog (134 after removing taxi only;
  // the cars/motorcycles/tuk-tuk section stays visible per أنس).
  const seedSection = db.prepare(`
    INSERT OR IGNORE INTO home_service_categories
      (id, slug, name_ar, name_en, icon_key, description_ar, is_active, sort_order, catalog_kind)
    VALUES (?, ?, ?, '', ?, '', ?, ?, 'services135')
  `);
  const seedService = db.prepare(`
    INSERT OR IGNORE INTO home_services_catalog (id, section_id, name_ar, icon_key, is_active, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const section of HOME_SERVICES_CATALOG_135) {
    seededSections += seedSection.run(section.id, section.slug, section.name_ar, section.icon_key, section.is_active, section.sort_order).changes;
    for (const svc of section.services) {
      seededServices += seedService.run(svc.id, section.id, svc.name_ar, svc.icon_key, section.is_active, svc.sort_order).changes;
    }
  }
  seedChanged = seededSections > 0 || seededServices > 0;
  // One-time icon upgrade: every service gets its own drawing (like the
  // «شغلانة» squares أنس sent) instead of one generic section icon.
  const iconsRow = db.prepare("SELECT value FROM home_services_settings WHERE key = 'services_icons_v2'").get() as { value: string } | undefined;
  if (!iconsRow) {
    const updIcon = db.prepare('UPDATE home_services_catalog SET icon_key = ?, updated_at = datetime(\'now\') WHERE id = ?');
    for (const section of HOME_SERVICES_CATALOG_135) {
      for (const svc of section.services) updIcon.run(svc.icon_key, svc.id);
    }
    db.prepare("INSERT INTO home_services_settings (key, value) VALUES ('services_icons_v2', '1')").run();
  }
  // One-time upgrade for databases seeded while the cars section was
  // hidden: show the section and its services, delete taxi only. The flag
  // keeps later admin show/hide choices from being overridden on restart.
  const carsShownRow = db.prepare("SELECT value FROM home_services_settings WHERE key = 'cars_section_shown_taxi_removed_v1'").get() as { value: string } | undefined;
  if (!carsShownRow) {
    db.prepare("UPDATE home_service_categories SET is_active = 1, updated_at = datetime('now') WHERE id = 'hsec_cars_motorcycles'").run();
    db.prepare("UPDATE home_services_catalog SET is_active = 1, updated_at = datetime('now') WHERE section_id = 'hsec_cars_motorcycles' AND id != 'hsvc_175'").run();
    db.prepare("DELETE FROM service_provider_services WHERE service_id = 'hsvc_175'").run();
    db.prepare("DELETE FROM home_services_catalog WHERE id = 'hsvc_175'").run();
    db.prepare("INSERT INTO home_services_settings (key, value) VALUES ('cars_section_shown_taxi_removed_v1', '1')").run();
  }
  // Rename the cars section to «صيانة السيارات» per أنس (2026-12-22) in
  // databases seeded with the old name. Only the exact old seed name is
  // replaced, so a later admin rename is never overridden on restart.
  db.prepare("UPDATE home_service_categories SET name_ar = 'صيانة السيارات', updated_at = datetime('now') WHERE id = 'hsec_cars_motorcycles' AND name_ar = 'سيارات وموتوسيكلات وتوكتوك'").run();

  // Chat moderation (أنس 2026-12-22): durable warning count per offender.
  // «احنا محترمين مع المحترم وشديدي الحزم مع قلة الأدب والاستهتار» —
  // no suspicious chat, no exchanging numbers, no flirting/profanity,
  // nothing outside the service. Staff warn and suspend firmly without
  // waiting for أنس; a customer's third violation deletes the account
  // and bans the phone (banned_phones + triggers live in db.ts).
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_moderation_warnings (
      id TEXT PRIMARY KEY,
      offender_role TEXT NOT NULL,
      offender_id TEXT NOT NULL,
      phone_normalized TEXT NOT NULL DEFAULT '',
      request_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      category TEXT NOT NULL,
      evidence TEXT NOT NULL DEFAULT '',
      warning_number INTEGER NOT NULL DEFAULT 1,
      action TEXT NOT NULL DEFAULT 'warning',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (request_id, message_id, offender_role)
    );
    CREATE INDEX IF NOT EXISTS idx_chat_warnings_offender
      ON chat_moderation_warnings(offender_role, offender_id);
    CREATE INDEX IF NOT EXISTS idx_chat_warnings_phone
      ON chat_moderation_warnings(phone_normalized);
    CREATE TABLE IF NOT EXISTS banned_phones (
      phone_normalized TEXT PRIMARY KEY,
      reason TEXT NOT NULL DEFAULT '',
      source_customer_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS provider_support_messages (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      is_read_by_admin INTEGER NOT NULL DEFAULT 0,
      is_read_by_provider INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_provider_support_provider
      ON provider_support_messages(provider_id, created_at);
  `);
  // The SRV-35068 incident (2026-12-22) was enforced manually before this
  // system existed: request cancelled, customer warned (warning #1),
  // provider suspended. Seed it once so the count continues honestly.
  const priorReq = db.prepare(
    "SELECT id, customer_id, customer_phone, provider_id, provider_phone FROM home_service_requests WHERE request_number = 'SRV-35068'"
  ).get() as Record<string, any> | undefined;
  if (priorReq) {
    const seedWarning = db.prepare(`
      INSERT OR IGNORE INTO chat_moderation_warnings
        (id, offender_role, offender_id, phone_normalized, request_id, message_id, category, evidence, warning_number, action)
      VALUES (?, ?, ?, ?, ?, 'manual-2026-12-22', ?, ?, 1, ?)
    `);
    if (priorReq.customer_id) {
      seedWarning.run(uid('cmw'), 'customer', String(priorReq.customer_id),
        normalizePhoneForBan(priorReq.customer_phone), String(priorReq.id),
        'تقليل السعر المسجل للتهرب من عمولة المنصة',
        'اتفاق على 150 وكتابة 5 في التطبيق — تحذير يدوي بقرار أنس قبل تفعيل النظام',
        'warning');
    }
    if (priorReq.provider_id) {
      seedWarning.run(uid('cmw'), 'service_provider', String(priorReq.provider_id),
        normalizePhoneForBan(priorReq.provider_phone), String(priorReq.id),
        'تقليل السعر المسجل للتهرب من عمولة المنصة',
        'اتفاق على 150 وكتابة 5 في التطبيق — إيقاف يدوي بقرار أنس قبل تفعيل النظام',
        'provider_suspended');
    }
  }

  // SRV-17375 correction (أنس decision 2026-12-22): the provider's
  // three warnings all came from one incident — two messages a second
  // apart counted separately before incident grouping existed, then
  // the same incident was enforced again after an executor restart.
  // Collapse them to the single first warning, once, and renumber any
  // later warnings for the same offender so the counter stays honest.
  // The suspension itself stands; only the duplicated count is fixed.
  const srv17375Corrected = db.prepare(
    "SELECT value FROM home_services_settings WHERE key = 'srv17375_provider_warning_corrected_v1'"
  ).get() as { value: string } | undefined;
  if (!srv17375Corrected) {
    const incidentReq = db.prepare(
      "SELECT id, provider_id, provider_phone FROM home_service_requests WHERE request_number = 'SRV-17375'"
    ).get() as Record<string, any> | undefined;
    if (incidentReq?.provider_id) {
      const providerId = String(incidentReq.provider_id);
      const incidentWarnings = db.prepare(
        `SELECT id FROM chat_moderation_warnings
         WHERE request_id = ? AND offender_role = 'service_provider' AND offender_id = ?
         ORDER BY created_at ASC, rowid ASC`
      ).all(String(incidentReq.id), providerId) as Array<{ id: string }>;
      if (incidentWarnings.length > 1) {
        const phoneNormalized = normalizePhoneForBan(incidentReq.provider_phone);
        const correctTx = db.transaction(() => {
          const deleteWarning = db.prepare('DELETE FROM chat_moderation_warnings WHERE id = ?');
          for (const extra of incidentWarnings.slice(1)) deleteWarning.run(extra.id);
          const remaining = db.prepare(
            `SELECT id FROM chat_moderation_warnings
             WHERE offender_role = 'service_provider'
               AND (offender_id = ? OR (? != '' AND phone_normalized = ?))
             ORDER BY created_at ASC, rowid ASC`
          ).all(providerId, phoneNormalized, phoneNormalized) as Array<{ id: string }>;
          const renumber = db.prepare(
            'UPDATE chat_moderation_warnings SET warning_number = ? WHERE id = ?'
          );
          remaining.forEach((warning, index) => renumber.run(index + 1, warning.id));
        });
        correctTx();
      }
      db.prepare(
        "INSERT OR REPLACE INTO home_services_settings (key, value) VALUES ('srv17375_provider_warning_corrected_v1', '1')"
      ).run();
    }
  }

  const contractRow = db.prepare("SELECT value FROM home_services_settings WHERE key = 'contract_text'").get() as { value: string } | undefined;
  if (!contractRow) {
    db.prepare("INSERT INTO home_services_settings (key, value) VALUES ('contract_text', ?), ('contract_version', '1')").run(DEFAULT_PROVIDER_CONTRACT);
  }

  const seedCat = db.prepare(`
    INSERT OR IGNORE INTO home_service_categories
      (id, slug, name_ar, name_en, icon_key, description_ar, is_active, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `);
  for (const cat of DEFAULT_HOME_SERVICE_CATEGORIES) {
    if (seedCat.run(cat.id, cat.slug, cat.name_ar, cat.name_en, cat.icon_key, cat.description_ar, cat.sort_order).changes > 0) seedChanged = true;
  }
  return { changed: seedChanged, seededSections, seededServices };
}

function safeJsonArray<T = string>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {
      return [];
    }
  }
  return [];
}

function persistSingleServiceImage(rawVal: unknown, fieldLabel: string): string {
  const val = String(rawVal || '').trim();
  if (!val) return '';
  if (/^\/api\/public\/service-media\/sp_[a-f0-9]{16,32}$/i.test(val) || isObjectStoragePublicUrl(val)) {
    return val;
  }
  const match = val.match(ALLOWED_IMAGE_MIME_RE);
  if (!match) {
    throw new Error(`صيغة ${fieldLabel} غير مدعومة — يرجى رفع صور بصيغة JPG أو PNG أو WEBP فقط`);
  }
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Clean = match[2].replace(/\s+/g, '');
  const byteSize = Math.floor((base64Clean.length * 3) / 4);
  if (byteSize === 0 || byteSize > MAX_PHOTO_BYTES) {
    throw new Error(`حجم ${fieldLabel} يتجاوز الحد المسموح (5 ميجابايت)`);
  }
  const mediaId = `sp_${crypto.randomBytes(10).toString('hex')}`;
  const normalizedDataUrl = `data:${mimeType};base64,${base64Clean}`;
  db.prepare(
    'INSERT INTO service_provider_media (id, mime_type, data_url, byte_size) VALUES (?, ?, ?, ?)'
  ).run(mediaId, mimeType, normalizedDataUrl, byteSize);
  return `/api/public/service-media/${mediaId}`;
}

function persistServicePhotosArray(rawPhotos: unknown, maxCount: number, fieldLabel: string): string[] {
  if (!Array.isArray(rawPhotos) || rawPhotos.length === 0) return [];
  if (rawPhotos.length > maxCount) {
    throw new Error(`الحد الأقصى لعدد ${fieldLabel} هو ${maxCount} صور فقط`);
  }
  const urls: string[] = [];
  for (const item of rawPhotos) {
    const saved = persistSingleServiceImage(item, fieldLabel);
    if (saved) urls.push(saved);
  }
  return urls;
}

const ALLOWED_AUDIO_MIME_RE = /^data:(audio\/(?:mpeg|mp3|mp4|m4a|x-m4a|aac|ogg|webm|wav));base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
function persistServiceAudio(rawVal: unknown): string {
  const val = String(rawVal || '').trim();
  if (!val) return '';
  if (/^\/api\/public\/service-media\/sp_[a-f0-9]{16,32}$/i.test(val)) return val;
  const match = val.match(ALLOWED_AUDIO_MIME_RE);
  if (!match) throw new Error('صيغة الريكورد غير مدعومة');
  const mimeType = match[1].toLowerCase();
  const base64Clean = match[2].replace(/\s+/g, '');
  const byteSize = Math.floor((base64Clean.length * 3) / 4);
  if (byteSize === 0 || byteSize > MAX_AUDIO_BYTES) throw new Error('حجم الريكورد يتجاوز الحد المسموح');
  const mediaId = `sp_${crypto.randomBytes(10).toString('hex')}`;
  db.prepare('INSERT INTO service_provider_media (id, mime_type, data_url, byte_size) VALUES (?, ?, ?, ?)').run(
    mediaId, mimeType, `data:${mimeType};base64,${base64Clean}`, byteSize
  );
  return `/api/public/service-media/${mediaId}`;
}

export function providerServiceIds(providerId: string): string[] {
  const rows = db.prepare('SELECT service_id FROM service_provider_services WHERE provider_id = ?').all(providerId) as Array<{ service_id: string }>;
  return rows.map((r) => String(r.service_id));
}
export function syncProviderServices(providerId: string, serviceIds: string[]) {
  db.prepare('DELETE FROM service_provider_services WHERE provider_id = ?').run(providerId);
  const ins = db.prepare('INSERT OR IGNORE INTO service_provider_services (id, provider_id, service_id) VALUES (?, ?, ?)');
  for (const id of serviceIds) ins.run(`${providerId}|${id}`, providerId, id);
}
function validCatalogServiceIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = Array.from(new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))).slice(0, 135);
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id FROM home_services_catalog WHERE id IN (${marks}) AND is_active = 1`).all(...ids) as Array<{ id: string }>;
  const ok = new Set(rows.map((r) => String(r.id)));
  return ids.filter((id) => ok.has(id));
}

function normalizePriceList(raw: unknown): Array<{ title: string; price: number }> {
  const arr = safeJsonArray<Record<string, unknown>>(raw);
  const out: Array<{ title: string; price: number }> = [];
  for (const item of arr.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const title = String(item.title || item.name || '').trim().slice(0, 120);
    const price = Number(item.price || 0);
    if (title && Number.isFinite(price) && price >= 0) {
      out.push({ title, price: Number(price.toFixed(2)) });
    }
  }
  return out;
}

export function serializeServiceProviderRow(
  row: Record<string, any>,
  opts: { includePrivate?: boolean } = {}
) {
  const cat = db
    .prepare('SELECT id, slug, name_ar, name_en, icon_key FROM home_service_categories WHERE id = ?')
    .get(String(row.category_id || '')) as Record<string, any> | undefined;

  const base: Record<string, unknown> = {
    id: String(row.id),
    account_type: 'service_provider',
    full_name: String(row.full_name || ''),
    display_name_ar: String(row.display_name_ar || row.full_name || ''),
    business_name_ar: String(row.display_name_ar || row.full_name || ''),
    owner_name: String(row.full_name || ''),
    phone: String(row.phone || ''),
    category_id: String(row.category_id || ''),
    category_name_ar: cat ? String(cat.name_ar) : 'خدمات عامة',
    category_icon: cat ? String(cat.icon_key) : 'handyman',
    specialties: safeJsonArray<string>(row.specialties_json),
    city: String(row.city || 'المنزلة'),
    zone_id: row.zone_id ? String(row.zone_id) : null,
    zone_name: String(row.zone_name || 'وسط مدينة المنزلة'),
    address: String(row.address || ''),
    bio: String(row.bio || ''),
    inspection_fee: Number(row.inspection_fee || 0),
    pricing_notes: String(row.pricing_notes || ''),
    price_list: normalizePriceList(row.price_list_json),
    working_hours: String(row.working_hours || '9:00 ص - 9:00 م'),
    portfolio_photos: safeJsonArray<string>(row.portfolio_photos_json),
    avatar_url: String(row.avatar_url || ''),
    approval_status: String(row.approval_status || 'pending_review'),
    is_available: Number(row.is_available) === 1,
    rating_avg: Number(Number(row.rating_avg || 5).toFixed(2)),
    rating_count: Number(row.rating_count || 0),
    completed_jobs_count: Number(row.completed_jobs_count || 0),
    provider_mode: String(row.provider_mode || 'mobile'),
    is_mobile: String(row.provider_mode || 'mobile') !== 'fixed',
    lat: row.lat != null ? Number(row.lat) : null,
    lng: row.lng != null ? Number(row.lng) : null,
    warranty_days: Number(row.warranty_days || 0),
    service_ids: providerServiceIds(String(row.id)),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };

  if (opts.includePrivate) {
    base.email = row.email ? String(row.email) : null;
    base.national_id = String(row.national_id || '');
    base.national_id_photo_url = String(row.national_id_photo_url || '');
    base.rejection_reason = row.rejection_reason ? String(row.rejection_reason) : null;
    base.admin_notes = row.admin_notes ? String(row.admin_notes) : null;
    base.tracking_code = String(row.tracking_code || '');
    base.contract_version = Number(row.contract_version || 0);
    base.contract_accepted_at = row.contract_accepted_at ? String(row.contract_accepted_at) : null;
    // Durable chat-moderation warning count, visible to admin so a
    // corrected counter can be verified live (SRV-17375).
    try {
      const phoneNormalized = normalizePhoneForBan(row.phone);
      const warningCount = db.prepare(
        `SELECT COUNT(*) c FROM chat_moderation_warnings
         WHERE offender_role = 'service_provider'
           AND (offender_id = ? OR (? != '' AND phone_normalized = ?))`
      ).get(String(row.id), phoneNormalized, phoneNormalized) as { c: number };
      base.chat_warning_count = Number(warningCount.c || 0);
    } catch {
      base.chat_warning_count = 0;
    }
  }

  return base;
}

function serializeServiceRequestRow(
  row: Record<string, any>,
  opts: { includeOtp?: boolean; hideCustomerPhone?: boolean } = {}
) {
  return {
    id: String(row.id),
    request_number: String(row.request_number || ''),
    customer_id: row.customer_id ? String(row.customer_id) : null,
    customer_name: String(row.customer_name || ''),
    customer_phone: opts.hideCustomerPhone ? '' : String(row.customer_phone || ''),
    category_id: String(row.category_id || ''),
    category_name_ar: String(row.category_name_ar || ''),
    provider_id: row.provider_id ? String(row.provider_id) : null,
    provider_name: row.provider_name ? String(row.provider_name) : null,
    provider_phone: row.provider_phone ? String(row.provider_phone) : null,
    title: String(row.title || ''),
    description: String(row.description || ''),
    photos: safeJsonArray<string>(row.photos_json),
    completion_photos: safeJsonArray<string>(row.completion_photos_json),
    zone_id: row.zone_id ? String(row.zone_id) : null,
    address: String(row.address || ''),
    lat: row.lat != null ? Number(row.lat) : null,
    lng: row.lng != null ? Number(row.lng) : null,
    preferred_time: String(row.preferred_time || 'في أقرب وقت'),
    inspection_fee: Number(row.inspection_fee || 0),
    quoted_price: row.quoted_price != null ? Number(row.quoted_price) : null,
    final_price: row.final_price != null ? Number(row.final_price) : null,
    price_status: String(row.price_status || ''),
    service_id: row.service_id ? String(row.service_id) : null,
    service_name_ar: String(row.service_name_ar || ''),
    voice_url: String(row.voice_url || ''),
    location_type: String(row.location_type || 'custom'),
    problem_address: String(row.problem_address || ''),
    rejected_provider_ids: safeJsonArray<string>(row.rejected_provider_ids_json),
    offered_at: row.offered_at ? String(row.offered_at) : null,
    offer_expires_at: row.offer_expires_at ? String(row.offer_expires_at) : null,
    arrived_at: row.arrived_at ? String(row.arrived_at) : null,
    warranty_days: Number(row.warranty_days || 0),
    status: String(row.status || 'pending'),
    ...(opts.includeOtp ? { completion_otp: String(row.completion_otp || '') } : {}),
    customer_rating: row.customer_rating != null ? Number(row.customer_rating) : null,
    customer_review: row.customer_review ? String(row.customer_review) : null,
    admin_notes: row.admin_notes ? String(row.admin_notes) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
    completed_at: row.completed_at ? String(row.completed_at) : null,
  };
}

export function registerHomeServicesRoutes(app: Express, deps: HomeServicesDeps = {}) {
  initHomeServicesTables();

  // 1. Public safe media serving (validated MIME & ID, nosniff)
  app.get('/api/public/service-media/:mediaId', (req: Request, res: Response) => {
    const mediaId = String(req.params.mediaId || '').trim();
    if (!/^sp_[a-f0-9]{16,32}$/i.test(mediaId)) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(400).json({ error: 'معرّف الصورة غير صالح' });
    }
    const row = db
      .prepare('SELECT mime_type, data_url FROM service_provider_media WHERE id = ?')
      .get(mediaId) as { mime_type: string; data_url: string } | undefined;
    if (!row) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({ error: 'الصورة غير موجودة' });
    }

    const match = String(row.data_url || '').match(ALLOWED_IMAGE_MIME_RE) || String(row.data_url || '').match(ALLOWED_AUDIO_MIME_RE);
    if (!match) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(400).json({ error: 'محتوى الصورة غير صالح' });
    }
    const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    return res.send(buf);
  });

  // --- Services catalog (135) helpers: chat, offer expiry, reassignment ---
  const insertServiceMessage = (params: {
    requestId: string; senderRole: string; senderId?: string; senderName?: string;
    type?: string; body?: string; mediaUrl?: string; lat?: number | null; lng?: number | null;
    metadata?: Record<string, unknown>;
  }) => {
    const id = uid('hsm');
    db.prepare(`INSERT INTO home_service_messages
      (id, request_id, sender_role, sender_id, sender_name, type, body, media_url, lat, lng, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, params.requestId, params.senderRole, params.senderId || '', params.senderName || '',
      params.type || 'text', params.body || '', params.mediaUrl || '',
      params.lat ?? null, params.lng ?? null, JSON.stringify(params.metadata || {})
    );
    return id;
  };

  const nearestProviderForService = (serviceId: string, lat: number | null, lng: number | null, excludeIds: string[]) => {
    const rows = db.prepare(`
      SELECT p.* FROM service_providers p
      JOIN service_provider_services ps ON ps.provider_id = p.id AND ps.service_id = ?
      WHERE p.approval_status = 'approved' AND p.is_available = 1
    `).all(serviceId) as Array<Record<string, any>>;
    const candidates = rows.filter((r) => !excludeIds.includes(String(r.id)));
    candidates.sort((a, b) => {
      const da = lat != null && lng != null && a.lat != null && a.lng != null ? haversineKm(lat, lng, Number(a.lat), Number(a.lng)) : 1e9;
      const dbb = lat != null && lng != null && b.lat != null && b.lng != null ? haversineKm(lat, lng, Number(b.lat), Number(b.lng)) : 1e9;
      return da - dbb || Number(b.rating_avg || 0) - Number(a.rating_avg || 0);
    });
    return candidates[0] || null;
  };

  // Provider refused (or 10 minutes passed): admin is notified and the
  // request moves to the next nearest provider of the same service (أنس).
  const reassignAfterRefusal = (row: Record<string, any>, reasonAr: string) => {
    const rejected: string[] = safeJsonArray<string>(row.rejected_provider_ids_json);
    if (row.provider_id && !rejected.includes(String(row.provider_id))) rejected.push(String(row.provider_id));
    const serviceId = String(row.service_id || '');
    const next = serviceId
      ? nearestProviderForService(serviceId, row.lat != null ? Number(row.lat) : null, row.lng != null ? Number(row.lng) : null, rejected)
      : null;
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
    if (next) {
      db.prepare(`UPDATE home_service_requests SET provider_id = ?, provider_name = ?, provider_phone = ?,
        status = 'assigned', quoted_price = NULL, price_status = '', rejected_provider_ids_json = ?,
        offered_at = ?, offer_expires_at = ?, warranty_days = ?, updated_at = datetime('now') WHERE id = ?`).run(
        String(next.id), String(next.display_name_ar), String(next.phone), JSON.stringify(rejected),
        now.toISOString(), expires, Number(next.warranty_days || 0), String(row.id)
      );
      deps.enqueueSystemPushNotification?.({
        targetApp: 'merchant', recipientId: String(next.id),
        titleAr: `طلب خدمة جديد #${String(row.request_number)}`,
        bodyAr: `${String(row.service_name_ar || row.category_name_ar)} — ${String(row.address)}`,
        category: 'operational', deepLink: 'service_provider_requests', orderId: String(row.id), urgentOrder: true,
        extraData: { order_number: String(row.request_number), zone_name: String(row.address), items_count: '', payment_method: String(row.service_name_ar || row.category_name_ar), service_request_id: String(row.id) },
      });
    } else {
      db.prepare(`UPDATE home_service_requests SET provider_id = NULL, provider_name = NULL, provider_phone = NULL,
        status = 'pending', quoted_price = NULL, price_status = '', rejected_provider_ids_json = ?,
        offer_expires_at = NULL, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(rejected), String(row.id));
      if (row.customer_id) {
        deps.enqueueSystemPushNotification?.({
          targetApp: 'customer', recipientId: String(row.customer_id),
          titleAr: `طلب الخدمة #${String(row.request_number)}`,
          bodyAr: 'مفيش فني متاح دلوقتي لخدمتك، الإدارة بتتابع طلبك',
          category: 'operational', deepLink: 'home_services', extraData: { service_request_id: String(row.id) },
        });
      }
    }
    deps.broadcastToRooms?.(['admin:all'], {
      type: 'home_service_provider_refused', request_id: String(row.id),
      request_number: String(row.request_number), reason: reasonAr,
      reassigned_provider_id: next ? String(next.id) : null,
    });
    deps.enqueueSystemPushNotification?.({
      targetApp: 'admin', recipientId: null,
      titleAr: `فني متاح رفض طلب خدمة #${String(row.request_number)}`,
      bodyAr: next ? `${reasonAr} — اتحول الطلب لفني تاني` : `${reasonAr} — مفيش فني تاني متاح`,
      category: 'alert', deepLink: 'home_services_admin', extraData: { service_request_id: String(row.id) },
    });
    insertServiceMessage({
      requestId: String(row.id), senderRole: 'system', senderName: 'اطلبها', type: 'system',
      body: next ? 'اتحول طلبك لفني تاني من نفس الخدمة' : 'مفيش فني متاح دلوقتي، الإدارة بتتابع طلبك',
    });
    return next;
  };

  const expireStaleOffers = () => {
    try {
      const stale = db.prepare(`SELECT * FROM home_service_requests
        WHERE status = 'assigned' AND provider_id IS NOT NULL AND offer_expires_at IS NOT NULL
          AND offer_expires_at < ?`).all(new Date().toISOString()) as Array<Record<string, any>>;
      for (const row of stale) reassignAfterRefusal(row, 'عدت 10 دقايق من غير قبول الفني');
    } catch { /* sweep must never break requests */ }
  };
  const sweepTimer = setInterval(expireStaleOffers, 60 * 1000);
  if (typeof (sweepTimer as any)?.unref === 'function') (sweepTimer as any).unref();

  const catalogPayload = (opts: { activeOnly: boolean; q?: string; lat?: number | null; lng?: number | null }) => {
    const sections = db.prepare(`SELECT * FROM home_service_categories WHERE catalog_kind = 'services135'
      ${opts.activeOnly ? 'AND is_active = 1' : ''} ORDER BY sort_order ASC`).all() as Array<Record<string, any>>;
    return sections.map((sec) => {
      let services = db.prepare(`SELECT * FROM home_services_catalog WHERE section_id = ?
        ${opts.activeOnly ? 'AND is_active = 1' : ''} ORDER BY sort_order ASC`).all(String(sec.id)) as Array<Record<string, any>>;
      if (opts.q) services = services.filter((x) => String(x.name_ar).includes(opts.q!));
      const mapped = services.map((svc) => {
        const provs = db.prepare(`SELECT p.lat, p.lng FROM service_providers p
          JOIN service_provider_services ps ON ps.provider_id = p.id AND ps.service_id = ?
          WHERE p.approval_status = 'approved' AND p.is_available = 1`).all(String(svc.id)) as Array<Record<string, any>>;
        let nearest: number | null = null;
        if (opts.lat != null && opts.lng != null) {
          for (const pr of provs) {
            if (pr.lat != null && pr.lng != null) {
              const d = haversineKm(opts.lat, opts.lng, Number(pr.lat), Number(pr.lng));
              if (nearest == null || d < nearest) nearest = d;
            }
          }
        }
        return {
          id: String(svc.id), name_ar: String(svc.name_ar), icon_key: String(svc.icon_key || sec.icon_key),
          section_id: String(sec.id), is_active: Number(svc.is_active) === 1,
          warranty_allowed: Number(svc.warranty_allowed) === 1,
          sort_order: Number(svc.sort_order || 10),
          providers_count: provs.length, nearest_distance_km: nearest,
        };
      });
      return {
        id: String(sec.id), slug: String(sec.slug), name_ar: String(sec.name_ar),
        icon_key: String(sec.icon_key || 'handyman'), is_active: Number(sec.is_active) === 1,
        sort_order: Number(sec.sort_order || 10), services: mapped,
      };
    }).filter((sec) => !opts.activeOnly || sec.services.length > 0);
  };

  // Customer catalog: every admin-active service shows, even with no provider yet;
  // أنس controls visibility himself from admin (2026-12-22).
  app.get('/api/home-services/catalog', (req: Request, res: Response) => {
    expireStaleOffers();
    const lat = req.query.lat != null && Number.isFinite(Number(req.query.lat)) ? Number(req.query.lat) : null;
    const lng = req.query.lng != null && Number.isFinite(Number(req.query.lng)) ? Number(req.query.lng) : null;
    res.json({ sections: catalogPayload({ activeOnly: true, q: String(req.query.q || '').trim(), lat, lng }) });
  });
  // Full catalog for provider registration search / choosing jobs.
  // Flat `services` list too: the merchant app reads it directly, and without
  // it registration showed «قائمة الخدمات مش متاحة» with a full catalog.
  app.get('/api/home-services/catalog/all', (req: Request, res: Response) => {
    const sections = catalogPayload({ activeOnly: false, q: String(req.query.q || '').trim() });
    res.json({ sections, services: sections.flatMap((s: any) => s.services) });
  });
  app.get('/api/home-services/contract', (_req: Request, res: Response) => {
    res.json(getProviderContract());
  });

  // 2. Public categories (active only) with approved provider counts
  app.get('/api/home-services/categories', (_req: Request, res: Response) => {
    const rows = db
      .prepare(`
        SELECT c.*,
               (SELECT COUNT(*) FROM service_providers p WHERE p.category_id = c.id AND p.approval_status = 'approved') as approved_providers_count
        FROM home_service_categories c
        WHERE c.is_active = 1
        ORDER BY c.sort_order ASC, c.created_at ASC
      `)
      .all() as Array<Record<string, any>>;

    res.json({
      categories: rows.map((r) => ({
        id: String(r.id),
        slug: String(r.slug),
        name_ar: String(r.name_ar),
        name_en: String(r.name_en || ''),
        icon_key: String(r.icon_key || 'handyman'),
        description_ar: String(r.description_ar || ''),
        is_active: Number(r.is_active) === 1,
        sort_order: Number(r.sort_order || 10),
        approved_providers_count: Number(r.approved_providers_count || 0),
      })),
    });
  });

  // 3. Public approved providers list (NEVER leaks pending/rejected/suspended providers!)
  app.get('/api/home-services/providers', (req: Request, res: Response) => {
    const categoryId = String(req.query.category_id || '').trim();
    const serviceId = String(req.query.service_id || '').trim();
    const zoneName = String(req.query.zone || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const qLat = req.query.lat != null && Number.isFinite(Number(req.query.lat)) ? Number(req.query.lat) : null;
    const qLng = req.query.lng != null && Number.isFinite(Number(req.query.lng)) ? Number(req.query.lng) : null;

    const clauses = ["p.approval_status = 'approved'"];
    const params: unknown[] = [];
    if (serviceId) {
      // Only available providers of this exact service, nearest first (أنس).
      clauses.push('p.is_available = 1');
      clauses.push('EXISTS (SELECT 1 FROM service_provider_services ps WHERE ps.provider_id = p.id AND ps.service_id = ?)');
      params.push(serviceId);
    }

    if (categoryId && categoryId !== 'all') {
      clauses.push('p.category_id = ?');
      params.push(categoryId);
    }
    if (zoneName && zoneName !== 'all') {
      clauses.push('p.zone_name LIKE ?');
      params.push(`%${zoneName}%`);
    }
    if (q) {
      clauses.push(
        '(LOWER(p.display_name_ar) LIKE ? OR LOWER(p.full_name) LIKE ? OR LOWER(p.specialties_json) LIKE ? OR LOWER(p.bio) LIKE ?)'
      );
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }

    const rows = db
      .prepare(`
        SELECT p.*
        FROM service_providers p
        WHERE ${clauses.join(' AND ')}
        ORDER BY p.is_available DESC, p.rating_avg DESC, p.completed_jobs_count DESC, p.created_at DESC
        LIMIT 100
      `)
      .all(...params) as Array<Record<string, any>>;

    const providers = rows.map((r) => ({
      ...serializeServiceProviderRow(r, { includePrivate: false }),
      distance_km:
        qLat != null && qLng != null && r.lat != null && r.lng != null
          ? haversineKm(qLat, qLng, Number(r.lat), Number(r.lng))
          : null,
    }));
    if (qLat != null && qLng != null) {
      providers.sort((a: any, b: any) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9));
    }
    res.json({ providers });
  });

  // 4. Public single approved provider profile + recent reviews
  app.get('/api/home-services/providers/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const row = db
      .prepare("SELECT * FROM service_providers WHERE id = ? AND approval_status = 'approved'")
      .get(id) as Record<string, any> | undefined;
    if (!row) {
      return res.status(404).json({ error: 'مقدم الخدمة غير موجود أو غير معتمد بعد' });
    }
    const reviews = db
      .prepare(`
        SELECT id, customer_name, customer_rating, customer_review, completed_at
        FROM home_service_requests
        WHERE provider_id = ? AND customer_rating IS NOT NULL
        ORDER BY completed_at DESC
        LIMIT 15
      `)
      .all(id);
    res.json({
      provider: serializeServiceProviderRow(row, { includePrivate: false }),
      reviews,
    });
  });

  // 5. Provider self-registration («صنايعي / مقدم خدمة» inside Merchant App)
  app.post('/api/service-providers/register', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const fullName = String(body.full_name || body.owner_name || '').trim();
      const displayName = String(body.display_name_ar || fullName).trim();
      const phone = String(body.phone || '').trim().replace(/\s+/g, '');
      const emailRaw = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const categoryId = String(body.category_id || '').trim();
      const city = String(body.city || 'المنزلة').trim();
      const zoneId = body.zone_id ? String(body.zone_id).trim() : null;
      const zoneName = String(body.zone_name || 'وسط مدينة المنزلة').trim();
      const address = String(body.address || '').trim();
      const bio = String(body.bio || '').trim().slice(0, 1000);
      const workingHours = String(body.working_hours || '9:00 ص - 9:00 م').trim().slice(0, 160);
      const pricingNotes = String(body.pricing_notes || '').trim().slice(0, 800);
      const nationalId = String(body.national_id || '').trim().slice(0, 30);
      const inspectionFeeRaw = Number(body.inspection_fee ?? 50);
      const inspectionFee =
        Number.isFinite(inspectionFeeRaw) && inspectionFeeRaw >= 0 ? Number(inspectionFeeRaw.toFixed(2)) : 50;

      if (fullName.length < 3) {
        return res.status(400).json({ error: 'يرجى إدخال الاسم الكامل بشكل صحيح (3 أحرف على الأقل)' });
      }
      if (!/^01[0125]\d{8}$/.test(phone) && !/^\+?\d{10,15}$/.test(phone)) {
        return res.status(400).json({ error: 'يرجى إدخال رقم هاتف مصري صحيح' });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'كلمة المرور يجب ألا تقل عن 6 أحرف' });
      }
      // Contract first: no registration without reading + approving it;
      // approval is an electronic signature (أنس).
      const contract = getProviderContract();
      if (body.contract_accepted !== true || Number(body.contract_version || 0) !== contract.version) {
        return res.status(400).json({ error: 'لازم تقرأ عقد مقدم الخدمة وتوافق عليه الأول، وموافقتك تعد إمضاءً إلكترونيًا' });
      }
      const serviceIds = validCatalogServiceIds(body.service_ids);
      let effectiveCategoryId = categoryId;
      if (serviceIds.length > 0) {
        const firstSvc = db.prepare('SELECT section_id FROM home_services_catalog WHERE id = ?').get(serviceIds[0]) as { section_id: string } | undefined;
        if (firstSvc) effectiveCategoryId = String(firstSvc.section_id);
      }
      if (!effectiveCategoryId) {
        return res.status(400).json({ error: 'ابحث في الخدمات واختار وظيفة واحدة على الأقل' });
      }
      const catRow = db
        .prepare('SELECT id, name_ar FROM home_service_categories WHERE id = ? AND is_active = 1')
        .get(effectiveCategoryId) as { id: string; name_ar: string } | undefined;
      if (!catRow) {
        return res.status(400).json({ error: 'التخصص المختار غير متاح حاليًا' });
      }
      const providerMode = String(body.provider_mode || 'mobile') === 'fixed' ? 'fixed' : 'mobile';
      const providerLat = body.lat != null && Number.isFinite(Number(body.lat)) ? Number(body.lat) : null;
      const providerLng = body.lng != null && Number.isFinite(Number(body.lng)) ? Number(body.lng) : null;
      // No location capture at registration (أنس): fixed providers register without coordinates.
      // Warranty: the provider sets it himself; some professions may not allow it.
      let warrantyDays = Math.max(0, Math.min(3650, Math.round(Number(body.warranty_days || 0)) || 0));
      if (warrantyDays > 0 && serviceIds.length > 0) {
        const marks = serviceIds.map(() => '?').join(',');
        const allowed = db.prepare(`SELECT COUNT(*) AS c FROM home_services_catalog WHERE id IN (${marks}) AND warranty_allowed = 1`).get(...serviceIds) as { c: number };
        if (Number(allowed.c) === 0) warrantyDays = 0;
      }

      const dupPhone = db.prepare('SELECT id FROM service_providers WHERE phone = ?').get(phone);
      if (dupPhone) {
        return res.status(409).json({ error: 'رقم الهاتف مسجل بالفعل كمقدم خدمة في اطلبها' });
      }
      if (emailRaw) {
        const dupEmail = db
          .prepare('SELECT id FROM service_providers WHERE LOWER(email) = LOWER(?)')
          .get(emailRaw);
        if (dupEmail) {
          return res.status(409).json({ error: 'البريد الإلكتروني مسجل بالفعل كمقدم خدمة' });
        }
      }

      // Specialties array (can be array or comma-separated string)
      let specialties: string[] = [];
      if (Array.isArray(body.specialties)) {
        specialties = body.specialties.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 15);
      } else if (typeof body.specialties === 'string' && body.specialties.trim()) {
        specialties = body.specialties
          .split(/[،,\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 15);
      }

      const priceList = normalizePriceList(body.price_list);
      const portfolioPhotos = persistServicePhotosArray(
        body.portfolio_photos,
        MAX_PORTFOLIO_PHOTOS,
        'صور الأعمال'
      );
      const avatarUrl = body.avatar_data_url
        ? persistSingleServiceImage(body.avatar_data_url, 'الصورة الشخصية')
        : '';
      const nationalIdPhotoUrl = body.national_id_photo_data_url
        ? persistSingleServiceImage(body.national_id_photo_data_url, 'صورة البطاقة')
        : '';

      const id = uid('spv');
      const trackingCode = `PRV-${Math.floor(100000 + Math.random() * 900000)}`;
      const pwHash = hashPassword(password);

      db.prepare(`
        INSERT INTO service_providers (
          id, full_name, display_name_ar, phone, email, password_hash,
          category_id, specialties_json, city, zone_id, zone_name, address,
          bio, inspection_fee, pricing_notes, price_list_json, working_hours,
          portfolio_photos_json, avatar_url, national_id, national_id_photo_url,
          approval_status, is_available, tracking_code,
          provider_mode, lat, lng, warranty_days, contract_version, contract_accepted_at, contract_snapshot
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', 1, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      `).run(
        id,
        fullName,
        displayName,
        phone,
        emailRaw || null,
        pwHash,
        catRow.id,
        JSON.stringify(specialties),
        city,
        zoneId,
        zoneName,
        address,
        bio,
        inspectionFee,
        pricingNotes,
        JSON.stringify(priceList),
        workingHours,
        JSON.stringify(portfolioPhotos),
        avatarUrl,
        nationalId,
        nationalIdPhotoUrl,
        trackingCode,
        providerMode,
        providerLat,
        providerLng,
        warrantyDays,
        contract.version,
        contract.text
      );
      if (serviceIds.length > 0) syncProviderServices(id, serviceIds);

      deps.recordAuditLog?.({
        actor_name: fullName,
        actor_role: 'service_provider',
        action: 'SERVICE_PROVIDER_REGISTERED',
        entity_type: 'service_providers',
        entity_id: id,
        details: `تسجيل صنايعي / مقدم خدمة جديد: ${displayName} — التخصص: ${catRow.name_ar} (${phone}) — بانتظار موافقة الإدارة`,
      });

      deps.broadcastToRooms?.(['admin:all'], {
        type: 'service_provider_registered',
        provider_id: id,
        display_name_ar: displayName,
        category_name_ar: catRow.name_ar,
      });

      const created = db.prepare('SELECT * FROM service_providers WHERE id = ?').get(id) as Record<string, any>;
      return res.status(201).json({
        ok: true,
        tracking_code: trackingCode,
        approval_status: 'pending_review',
        message: 'تم إرسال طلب تسجيلك كصنايعي / مقدم خدمة بنجاح! سيقوم فريق الإدارة بمراجعته وتفعيله قبل ظهوره للعملاء.',
        provider: serializeServiceProviderRow(created, { includePrivate: true }),
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تسجيل مقدم الخدمة' });
    }
  });

  // 6. Track provider application status (by phone or tracking code)
  app.post('/api/service-providers/track', (req: Request, res: Response) => {
    const query = String(req.body?.query || req.body?.phone || req.body?.tracking_code || '').trim();
    if (!query) return res.status(400).json({ error: 'أدخل رقم الهاتف أو كود المتابعة' });
    const row = db
      .prepare('SELECT * FROM service_providers WHERE phone = ? OR UPPER(tracking_code) = UPPER(?) LIMIT 1')
      .get(query, query) as Record<string, any> | undefined;
    if (!row) return res.status(404).json({ error: 'لم يتم العثور على طلب تسجيل مطابق' });
    return res.json({
      provider: {
        id: String(row.id),
        display_name_ar: String(row.display_name_ar),
        approval_status: String(row.approval_status),
        rejection_reason: row.rejection_reason ? String(row.rejection_reason) : null,
        tracking_code: String(row.tracking_code || ''),
        created_at: String(row.created_at || ''),
      },
    });
  });

  // 7. Authenticated Provider Profile (GET / PUT)
  app.get('/api/service-providers/me', requireAuth, requireRole('service_provider'), (req: Request, res: Response) => {
    const auth = req.auth!;
    const row = db.prepare('SELECT * FROM service_providers WHERE id = ?').get(auth.id) as Record<string, any> | undefined;
    if (!row) return res.status(404).json({ error: 'حساب مقدم الخدمة غير موجود' });
    return res.json({ provider: serializeServiceProviderRow(row, { includePrivate: true }) });
  });

  app.put('/api/service-providers/me', requireAuth, requireRole('service_provider'), (req: Request, res: Response) => {
    try {
      const auth = req.auth!;
      const existing = db.prepare('SELECT * FROM service_providers WHERE id = ?').get(auth.id) as Record<string, any> | undefined;
      if (!existing) return res.status(404).json({ error: 'حساب مقدم الخدمة غير موجود' });

      const body = (req.body || {}) as Record<string, unknown>;
      const nextDisplayName = body.display_name_ar !== undefined ? String(body.display_name_ar).trim() : String(existing.display_name_ar);
      const nextBio = body.bio !== undefined ? String(body.bio).trim().slice(0, 1000) : String(existing.bio || '');
      const nextZoneName = body.zone_name !== undefined ? String(body.zone_name).trim() : String(existing.zone_name || '');
      const nextAddress = body.address !== undefined ? String(body.address).trim() : String(existing.address || '');
      const nextWorkingHours = body.working_hours !== undefined ? String(body.working_hours).trim().slice(0, 160) : String(existing.working_hours || '');
      const nextPricingNotes = body.pricing_notes !== undefined ? String(body.pricing_notes).trim().slice(0, 800) : String(existing.pricing_notes || '');
      const nextInspectionFee =
        body.inspection_fee !== undefined && Number.isFinite(Number(body.inspection_fee)) && Number(body.inspection_fee) >= 0
          ? Number(Number(body.inspection_fee).toFixed(2))
          : Number(existing.inspection_fee || 0);
      const nextIsAvailable =
        body.is_available !== undefined ? (body.is_available ? 1 : 0) : Number(existing.is_available);

      let nextSpecialtiesJson = String(existing.specialties_json || '[]');
      if (body.specialties !== undefined) {
        const list = Array.isArray(body.specialties)
          ? body.specialties.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 15)
          : String(body.specialties || '')
              .split(/[،,\n]+/)
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 15);
        nextSpecialtiesJson = JSON.stringify(list);
      }

      const nextPriceListJson =
        body.price_list !== undefined
          ? JSON.stringify(normalizePriceList(body.price_list))
          : String(existing.price_list_json || '[]');

      const nextPortfolioJson =
        body.portfolio_photos !== undefined
          ? JSON.stringify(persistServicePhotosArray(body.portfolio_photos, MAX_PORTFOLIO_PHOTOS, 'صور الأعمال'))
          : String(existing.portfolio_photos_json || '[]');

      const nextAvatarUrl =
        body.avatar_data_url !== undefined
          ? persistSingleServiceImage(body.avatar_data_url, 'الصورة الشخصية')
          : String(existing.avatar_url || '');

      const nextMode = body.provider_mode !== undefined
        ? (String(body.provider_mode) === 'fixed' ? 'fixed' : 'mobile')
        : String(existing.provider_mode || 'mobile');
      const nextLat = body.lat !== undefined && body.lat != null && Number.isFinite(Number(body.lat)) ? Number(body.lat) : (existing.lat != null ? Number(existing.lat) : null);
      const nextLng = body.lng !== undefined && body.lng != null && Number.isFinite(Number(body.lng)) ? Number(body.lng) : (existing.lng != null ? Number(existing.lng) : null);
      const nextWarranty = body.warranty_days !== undefined
        ? Math.max(0, Math.min(3650, Math.round(Number(body.warranty_days || 0)) || 0))
        : Number(existing.warranty_days || 0);
      const nextServiceIds = body.service_ids !== undefined ? validCatalogServiceIds(body.service_ids) : null;
      if (body.service_ids !== undefined && (!nextServiceIds || nextServiceIds.length === 0)) {
        return res.status(400).json({ error: 'اختار وظيفة واحدة على الأقل من الخدمات' });
      }

      db.prepare(`
        UPDATE service_providers
        SET display_name_ar = ?, bio = ?, zone_name = ?, address = ?, working_hours = ?,
            pricing_notes = ?, inspection_fee = ?, is_available = ?, specialties_json = ?,
            price_list_json = ?, portfolio_photos_json = ?, avatar_url = ?,
            provider_mode = ?, lat = ?, lng = ?, warranty_days = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        nextDisplayName || String(existing.display_name_ar),
        nextBio,
        nextZoneName,
        nextAddress,
        nextWorkingHours,
        nextPricingNotes,
        nextInspectionFee,
        nextIsAvailable,
        nextSpecialtiesJson,
        nextPriceListJson,
        nextPortfolioJson,
        nextAvatarUrl,
        nextMode,
        nextLat,
        nextLng,
        nextWarranty,
        auth.id
      );
      if (nextServiceIds) syncProviderServices(auth.id, nextServiceIds);

      const updated = db.prepare('SELECT * FROM service_providers WHERE id = ?').get(auth.id) as Record<string, any>;
      return res.json({ ok: true, provider: serializeServiceProviderRow(updated, { includePrivate: true }) });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث بيانات مقدم الخدمة' });
    }
  });

  // 8. Customer creates a Home Service Request («اطلبها خدمات»)
  app.post('/api/home-services/requests', requireAuth, requireRole('customer', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      if (!assertServiceEnabled(res, 'home_services')) return;
      const auth = req.auth!;
      const idempotencyKey = extractIdempotencyKey(req);
      const idempotencyScope = 'POST:/api/home-services/requests';
      if (sendIdempotentReplayIfExists(req, res, idempotencyScope, auth.id)) return;
      const body = (req.body || {}) as Record<string, unknown>;
      let categoryId = String(body.category_id || '').trim();
      const serviceIdInput = String(body.service_id || '').trim();
      const providerIdInput = body.provider_id ? String(body.provider_id).trim() : '';
      const title = String(body.title || '').trim().slice(0, 140);
      const description = String(body.description || '').trim().slice(0, 1500);
      // Location question (أنس): current place -> coordinates go to provider;
      // otherwise the customer writes the exact problem place.
      const locationType = String(body.location_type || '') === 'current' ? 'current' : 'custom';
      const problemAddress = String(body.problem_address || '').trim().slice(0, 400);
      const address = (locationType === 'custom' && problemAddress
        ? problemAddress
        : String(body.address || '').trim()).slice(0, 400) || (locationType === 'current' ? 'موقع العميل الحالي' : '');
      const preferredTime = String(body.preferred_time || 'في أقرب وقت').trim().slice(0, 120);
      const zoneId = body.zone_id ? String(body.zone_id).trim() : null;
      const lat = body.lat != null && Number.isFinite(Number(body.lat)) ? Number(body.lat) : null;
      const lng = body.lng != null && Number.isFinite(Number(body.lng)) ? Number(body.lng) : null;

      let serviceRow: { id: string; name_ar: string; section_id: string } | undefined;
      if (serviceIdInput) {
        serviceRow = db.prepare(`SELECT c.id, c.name_ar, c.section_id FROM home_services_catalog c
          JOIN home_service_categories sec ON sec.id = c.section_id AND sec.is_active = 1
          WHERE c.id = ? AND c.is_active = 1`).get(serviceIdInput) as typeof serviceRow;
        if (!serviceRow) return res.status(400).json({ error: 'الخدمة المختارة غير متاحة حاليًا' });
        categoryId = String(serviceRow.section_id);
      }
      if (!categoryId) {
        return res.status(400).json({ error: 'يرجى اختيار نوع الخدمة المطلوبة' });
      }
      if (description.length < 5 && !body.voice_data_url) {
        return res.status(400).json({ error: 'اشرح المشكلة كتابة أو بالريكورد' });
      }
      if (locationType === 'current' && (lat == null || lng == null)) {
        return res.status(400).json({ error: 'فعّل موقعك الحالي أو اكتب مكان المشكلة بالظبط' });
      }
      if (locationType === 'custom' && address.length < 4) {
        return res.status(400).json({ error: 'اكتب مكان المشكلة بالظبط' });
      }

      const cat = db
        .prepare('SELECT id, name_ar FROM home_service_categories WHERE id = ? AND is_active = 1')
        .get(categoryId) as { id: string; name_ar: string } | undefined;
      if (!cat) {
        return res.status(400).json({ error: 'القسم المختار غير متاح حاليًا' });
      }

      let providerId: string | null = null;
      let providerName: string | null = null;
      let providerPhone: string | null = null;
      let inspectionFee = 0;
      let initialStatus = 'pending';
      let warrantyDaysSnapshot = 0;

      if (providerIdInput) {
        const prov = db
          .prepare("SELECT id, display_name_ar, phone, inspection_fee, warranty_days, is_available FROM service_providers WHERE id = ? AND approval_status = 'approved'")
          .get(providerIdInput) as
          | { id: string; display_name_ar: string; phone: string; inspection_fee: number; warranty_days: number; is_available: number }
          | undefined;
        if (!prov || Number(prov.is_available) !== 1) {
          return res.status(400).json({ error: 'مقدم الخدمة المختار غير متاح دلوقتي' });
        }
        if (serviceRow && !providerServiceIds(prov.id).includes(serviceRow.id)) {
          return res.status(400).json({ error: 'مقدم الخدمة ده مش بيقدم الخدمة المختارة' });
        }
        providerId = prov.id;
        providerName = prov.display_name_ar;
        providerPhone = prov.phone;
        inspectionFee = Number(prov.inspection_fee || 0);
        warrantyDaysSnapshot = Number(prov.warranty_days || 0);
        initialStatus = 'assigned';
      }

      let customerId: string | null = null;
      let customerName = String(body.customer_name || '').trim();
      let customerPhone = String(body.customer_phone || '').trim();

      if (auth.role === 'customer') {
        customerId = auth.id;
        const cust = db
          .prepare('SELECT full_name, phone FROM customers WHERE id = ?')
          .get(auth.id) as { full_name?: string; phone?: string | null } | undefined;
        if (!customerName) customerName = String(cust?.full_name || auth.fullName || 'عميل اطلبها');
        if (!customerPhone) customerPhone = String(cust?.phone || '');
      } else {
        customerId = body.customer_id ? String(body.customer_id) : null;
        if (!customerName) customerName = auth.fullName || 'طلب إداري';
      }
      if (!customerPhone) {
        return res.status(400).json({ error: 'يرجى إدخال رقم هاتف للتواصل مع الفني' });
      }

      const savedPhotos = persistServicePhotosArray(body.photos, MAX_REQUEST_PHOTOS, 'صور الطلب');
      const savedVoice = body.voice_data_url ? persistServiceAudio(body.voice_data_url) : '';
      const offeredAt = providerId ? new Date() : null;
      const offerExpiresAt = offeredAt ? new Date(offeredAt.getTime() + 10 * 60 * 1000) : null;

      const id = uid('hsr');
      const requestNumber = `SRV-${Math.floor(10000 + Math.random() * 90000)}`;
      const completionOtp = String(Math.floor(1000 + Math.random() * 9000));

      db.prepare(`
        INSERT INTO home_service_requests (
          id, request_number, customer_id, customer_name, customer_phone,
          category_id, category_name_ar, provider_id, provider_name, provider_phone,
          title, description, photos_json, zone_id, address, lat, lng,
          preferred_time, inspection_fee, status, completion_otp,
          service_id, service_name_ar, voice_url, location_type, problem_address,
          offered_at, offer_expires_at, warranty_days
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        requestNumber,
        customerId,
        customerName,
        customerPhone,
        cat.id,
        cat.name_ar,
        providerId,
        providerName,
        providerPhone,
        title || `طلب ${cat.name_ar}`,
        description,
        JSON.stringify(savedPhotos),
        zoneId,
        address,
        lat,
        lng,
        preferredTime,
        inspectionFee,
        initialStatus,
        completionOtp,
        serviceRow ? serviceRow.id : null,
        serviceRow ? serviceRow.name_ar : '',
        savedVoice,
        locationType,
        problemAddress,
        offeredAt ? offeredAt.toISOString() : null,
        offerExpiresAt ? offerExpiresAt.toISOString() : null,
        warrantyDaysSnapshot
      );
      // Chat opens with the customer's explanation (text / record / photos).
      if (description) insertServiceMessage({ requestId: id, senderRole: 'customer', senderId: customerId || '', senderName: customerName, type: 'text', body: description });
      if (savedVoice) insertServiceMessage({ requestId: id, senderRole: 'customer', senderId: customerId || '', senderName: customerName, type: 'voice', mediaUrl: savedVoice });
      for (const photo of savedPhotos) insertServiceMessage({ requestId: id, senderRole: 'customer', senderId: customerId || '', senderName: customerName, type: 'image', mediaUrl: photo });

      deps.recordAuditLog?.({
        actor_name: customerName,
        actor_role: auth.role,
        action: 'HOME_SERVICE_REQUEST_CREATED',
        entity_type: 'home_service_requests',
        entity_id: id,
        details: `طلب خدمة جديد #${requestNumber} (${cat.name_ar})${providerName ? ` — المسند إلى: ${providerName}` : ' — بانتظار الإسناد'}`,
      });

      const targetRooms = ['admin:all'];
      if (providerId) targetRooms.push(`service_provider:${providerId}`);
      deps.broadcastToRooms?.(targetRooms, {
        type: 'home_service_request_created',
        request_id: id,
        request_number: requestNumber,
        category_name_ar: cat.name_ar,
        provider_id: providerId,
      });

      if (providerId) {
        // Urgent like a merchant/captain order: floating «اسحب لفتح الطلب»
        // window for the craftsman, not a plain notification (أنس).
        deps.enqueueSystemPushNotification?.({
          targetApp: 'merchant',
          recipientId: providerId,
          titleAr: `طلب خدمة جديد #${requestNumber}`,
          bodyAr: `${cat.name_ar} — ${address}`,
          category: 'operational',
          deepLink: 'service_provider_requests',
          orderId: id,
          urgentOrder: true,
          extraData: {
            order_number: requestNumber,
            zone_name: address,
            items_count: '',
            payment_method: cat.name_ar,
            service_request_id: id,
          },
        });
      }

      notifyServiceProviderRequestWhatsApp({
        providerId,
        categoryId: cat.id,
        eventType: providerId ? 'service_provider_assigned' : 'service_provider_open_request',
        referenceId: id,
        referenceNumber: requestNumber,
        categoryNameAr: cat.name_ar,
        customerName,
        address,
        preferredTime,
        description,
      });

      const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any>;
      const serviceReqPayload = {
        ok: true,
        request: serializeServiceRequestRow(row, { includeOtp: true }),
      };
      if (idempotencyKey) {
        saveIdempotentResponse({
          idempotencyKey,
          scope: idempotencyScope,
          actorId: auth.id,
          statusCode: 201,
          body: serviceReqPayload,
        });
      }
      return res.status(201).json(serviceReqPayload);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء طلب الخدمة' });
    }
  });

  // 9. List Home Service Requests (strictly scoped by role!)
  app.get('/api/home-services/requests', requireAuth, (req: Request, res: Response) => {
    expireStaleOffers();
    const auth = req.auth!;
    const statusFilter = String(req.query.status || '').trim();
    const categoryFilter = String(req.query.category_id || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (isAdminAuth(auth)) {
      // Admin sees all requests
    } else if (auth.role === 'customer') {
      clauses.push('customer_id = ?');
      params.push(auth.id);
    } else if (auth.role === 'service_provider') {
      clauses.push('provider_id = ?');
      params.push(auth.id);
    } else {
      return res.status(403).json({ error: 'غير مصرح بعرض طلبات الخدمات' });
    }

    if (statusFilter && statusFilter !== 'all') {
      clauses.push('status = ?');
      params.push(statusFilter);
    }
    if (categoryFilter && categoryFilter !== 'all') {
      clauses.push('category_id = ?');
      params.push(categoryFilter);
    }
    if (q) {
      clauses.push(
        '(LOWER(request_number) LIKE ? OR LOWER(customer_name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(address) LIKE ? OR LOWER(COALESCE(provider_name, \'\')) LIKE ?)'
      );
      const like = `%${q}%`;
      params.push(like, like, like, like, like);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM home_service_requests ${where} ORDER BY created_at DESC LIMIT 100`)
      .all(...params) as Array<Record<string, any>>;

    const includeOtp = auth.role === 'customer' || isAdminAuth(auth);
    res.json({
      requests: rows.map((r) =>
        serializeServiceRequestRow(r, {
          includeOtp,
          // Customer phone only reaches the craftsman after he accepts (أنس).
          hideCustomerPhone:
            auth.role === 'service_provider' &&
            ['pending', 'assigned'].includes(String(r.status || '')),
        })
      ),
    });
  });

  // 10. Provider or Admin updates request status / price / OTP completion
  app.patch(
    '/api/home-services/requests/:id/status',
    requireAuth,
    requireRole('service_provider', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!row) return res.status(404).json({ error: 'طلب الخدمة غير موجود' });

      if (auth.role === 'service_provider' && String(row.provider_id || '') !== auth.id) {
        return res.status(403).json({ error: 'هذا الطلب غير مسند إلى حسابك' });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const nextStatus = body.status !== undefined ? String(body.status).trim() : String(row.status);
      if (!VALID_REQUEST_STATUSES.has(nextStatus)) {
        return res.status(400).json({ error: 'حالة الطلب غير صالحة' });
      }

      let completionPhotos: string[] = safeJsonArray<string>(row.completion_photos_json);
      if (nextStatus === 'completed' && auth.role === 'service_provider') {
        const otpInput = String(body.completion_otp || body.otp || '').trim();
        if (otpInput !== String(row.completion_otp || '')) {
          return res.status(400).json({ error: 'رمز تأكيد الإتمام (OTP) غير صحيح — اطلبه من العميل بعد انتهاء العمل' });
        }
        // The craftsman must photograph the finished work to close the job;
        // OTP stays as it is, the photo is required on top of it (أنس).
        const rawCompletion = Array.isArray(body.completion_photos)
          ? body.completion_photos
          : body.completion_photo
            ? [body.completion_photo]
            : [];
        try {
          completionPhotos = persistServicePhotosArray(rawCompletion, MAX_REQUEST_PHOTOS, 'صور إتمام الشغل');
        } catch (err) {
          return res.status(400).json({ error: err instanceof Error ? err.message : 'صورة إتمام الشغل غير صالحة' });
        }
        if (completionPhotos.length === 0) {
          return res.status(400).json({ error: 'صوّر الشغل اللي عملته الأول عشان تنهي الوظيفة' });
        }
      }

      const nextQuoted =
        body.quoted_price !== undefined && body.quoted_price !== null && String(body.quoted_price) !== ''
          ? Number(body.quoted_price)
          : row.quoted_price;
      const nextFinal =
        body.final_price !== undefined && body.final_price !== null && String(body.final_price) !== ''
          ? Number(body.final_price)
          : nextStatus === 'completed' && row.final_price == null
          ? nextQuoted ?? Number(row.inspection_fee || 0)
          : row.final_price;

      // Clear price first: the craftsman cannot head out / start / finish
      // until he set a price and the customer approved it (أنس).
      if (
        auth.role === 'service_provider' &&
        ['on_the_way',
  'arrived', 'in_progress', 'completed'].includes(nextStatus) &&
        String(row.status) !== nextStatus
      ) {
        const effectiveQuoted = nextQuoted ?? row.quoted_price;
        if (effectiveQuoted == null || String(row.price_status || '') !== 'approved') {
          return res.status(400).json({
            error: 'حدد سعر الخدمة الأول واستنى موافقة العميل على السعر قبل ما تتحرك',
          });
        }
      }
      const quotedChanged =
        nextQuoted != null && Number(nextQuoted) !== Number(row.quoted_price ?? NaN);
      const nextPriceStatus = quotedChanged
        ? 'pending_approval'
        : String(row.price_status || '');
      const wasCompleted = String(row.status) === 'completed';
      const completedAt = nextStatus === 'completed' ? new Date().toISOString() : row.completed_at;

      db.prepare(`
        UPDATE home_service_requests
        SET status = ?, quoted_price = ?, final_price = ?, price_status = ?, completion_photos_json = ?, completed_at = ?,
            arrived_at = CASE WHEN ? = 'arrived' THEN datetime('now') ELSE arrived_at END,
            offer_expires_at = CASE WHEN ? IN ('accepted','on_the_way','arrived','in_progress','completed','cancelled') THEN NULL ELSE offer_expires_at END,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(nextStatus, nextQuoted ?? null, nextFinal ?? null, nextPriceStatus, JSON.stringify(completionPhotos), completedAt ?? null, nextStatus, nextStatus, id);
      if (nextStatus === 'completed' && !wasCompleted) {
        const total = Number(nextFinal ?? nextQuoted ?? row.inspection_fee ?? 0);
        insertServiceMessage({
          requestId: id, senderRole: 'system', senderName: 'اطلبها', type: 'invoice',
          body: `فاتورة خدمة ${String(row.service_name_ar || row.category_name_ar)} — الإجمالي ${total} ج.م${Number(row.warranty_days || 0) > 0 ? ` — الضمان ${Number(row.warranty_days)} يوم من النهاردة` : ''}`,
          metadata: { total, request_number: String(row.request_number), warranty_days: Number(row.warranty_days || 0) },
        });
      }

      if (nextStatus === 'completed' && !wasCompleted && row.provider_id) {
        db.prepare(
          'UPDATE service_providers SET completed_jobs_count = completed_jobs_count + 1, updated_at = datetime(\'now\') WHERE id = ?'
        ).run(String(row.provider_id));
        const serviceAmount = Number(nextFinal ?? nextQuoted ?? row.inspection_fee ?? 0);
        const hsPct = getCommissionSettings().home_services_commission_pct;
        const hsComm = Number(((serviceAmount * hsPct) / 100).toFixed(2));
        if (hsComm > 0) {
          deps.postDoubleEntryLedger?.({
            idempotency_base: `home_service_completed_${id}`,
            reference_type: 'home_service_request',
            reference_id: id,
            description_ar: `عمولة خدمة منزلية مكتملة #${String(row.request_number)} (${hsPct}% من كامل الخدمة ${serviceAmount} ج.م)`,
            debit_account_code: `PROVIDER_SETTLEMENT_${String(row.provider_id)}`,
            debit_account_type: 'merchant_payable',
            credit_account_code: 'PLATFORM_REVENUE_HOME_SERVICES',
            credit_account_type: 'platform_revenue',
            amount: hsComm,
          });
        }
      }

      deps.recordAuditLog?.({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'HOME_SERVICE_REQUEST_STATUS_UPDATED',
        entity_type: 'home_service_requests',
        entity_id: id,
        details: `تحديث حالة طلب الخدمة #${String(row.request_number)} إلى ${nextStatus}`,
      });

      // Clear price: whenever the craftsman sets/changes the service price,
      // the customer is notified with the amount (أنس).
      const priceChanged =
        (nextQuoted != null && Number(nextQuoted) !== Number(row.quoted_price ?? NaN)) ||
        (nextFinal != null && Number(nextFinal) !== Number(row.final_price ?? NaN));
      if (priceChanged && row.customer_id) {
        const amount = Number(nextFinal ?? nextQuoted ?? 0);
        deps.enqueueSystemPushNotification?.({
          targetApp: 'customer',
          recipientId: String(row.customer_id),
          titleAr: `تم تحديد سعر الخدمة #${String(row.request_number)}`,
          bodyAr: `سعر خدمة ${String(row.category_name_ar || '')} بقى ${amount} ج.م — وافق أو ارفض من التطبيق`,
          category: 'operational',
          deepLink: 'home_services',
          extraData: { service_request_id: id, service_price: String(amount) },
        });
      }

      if (row.customer_id) {
        const statusArMap: Record<string, string> = {
          accepted: 'قبل الفني طلبك وجاري التنسيق',
          on_the_way: 'الفني في طريقه إلى موقعك الآن',
          arrived: 'الفني وصل عندك دلوقتي',
          in_progress: 'بدأ الفني تنفيذ الخدمة الآن',
          completed: 'تم إتمام الخدمة بنجاح',
          cancelled: 'تم إلغاء طلب الخدمة',
        };
        if (statusArMap[nextStatus]) {
          deps.enqueueSystemPushNotification?.({
            targetApp: 'customer',
            recipientId: String(row.customer_id),
            titleAr: `تحديث طلب الخدمة #${String(row.request_number)}`,
            bodyAr: statusArMap[nextStatus],
            category: 'operational',
            deepLink: 'home_services',
          });
        }
      }

      const updated = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any>;
      return res.json({
        ok: true,
        request: serializeServiceRequestRow(updated, { includeOtp: isAdminAuth(auth) }),
      });
    }
  );

  // 10a. Provider rejects: admin notified, request moves to next provider.
  app.post('/api/home-services/requests/:id/reject', requireAuth, requireRole('service_provider', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!row) return res.status(404).json({ error: 'طلب الخدمة غير موجود' });
    if (auth.role === 'service_provider' && String(row.provider_id || '') !== auth.id) {
      return res.status(403).json({ error: 'هذا الطلب غير مسند إلى حسابك' });
    }
    if (!['assigned', 'pending'].includes(String(row.status))) {
      return res.status(400).json({ error: 'لا يمكن رفض الطلب بعد قبوله أو بدء تنفيذه' });
    }
    const next = reassignAfterRefusal(row, 'الفني المتاح رفض الطلب');
    const updated = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any>;
    return res.json({ ok: true, reassigned: Boolean(next), request: serializeServiceRequestRow(updated, {}) });
  });

  // 10a2. Service chat: text, photos, customer-only voice records,
  // fixed-provider coordinates button, invoice, emergency button (أنس).
  // Open until the
  // job is closed with work photo + OTP; then read-only (admin may step in).
  const loadChatRequest = (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!row) { res.status(404).json({ error: 'طلب الخدمة غير موجود' }); return null; }
    const allowed = isAdminAuth(auth)
      || (auth.role === 'customer' && String(row.customer_id || '') === auth.id)
      || (auth.role === 'service_provider' && String(row.provider_id || '') === auth.id)
      || (auth.role === 'service_provider' && safeJsonArray<string>(row.rejected_provider_ids_json).includes(auth.id));
    if (!allowed) { res.status(403).json({ error: 'غير مصرح لك بفتح شات الطلب ده' }); return null; }
    return row;
  };

  app.get('/api/home-services/requests/:id/messages', requireAuth, (req: Request, res: Response) => {
    const row = loadChatRequest(req, res);
    if (!row) return;
    const rows = db.prepare('SELECT * FROM home_service_messages WHERE request_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 300')
      .all(String(row.id)) as Array<Record<string, any>>;
    res.json({
      messages: rows.map((m) => ({
        id: String(m.id), request_id: String(m.request_id), sender_role: String(m.sender_role),
        sender_id: String(m.sender_id || ''), sender_name: String(m.sender_name || ''),
        type: String(m.type || 'text'), body: String(m.body || ''), media_url: String(m.media_url || ''),
        lat: m.lat != null ? Number(m.lat) : null, lng: m.lng != null ? Number(m.lng) : null,
        metadata: (() => { try { return JSON.parse(String(m.metadata_json || '{}')); } catch { return {}; } })(),
        created_at: String(m.created_at || ''),
      })),
      chat_open: String(row.status) !== 'completed' && String(row.status) !== 'cancelled',
    });
  });

  app.post('/api/home-services/requests/:id/messages', requireAuth, (req: Request, res: Response) => {
    try {
      const auth = req.auth!;
      const row = loadChatRequest(req, res);
      if (!row) return;
      const closed = ['completed', 'cancelled'].includes(String(row.status));
      if (closed && !isAdminAuth(auth)) {
        return res.status(400).json({ error: 'الشات اتقفل بعد إنهاء الشغل بصورته ورمز التأكيد' });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const type = String(body.type || 'text').trim();
      if (!['text', 'image', 'voice', 'location', 'invoice', 'emergency'].includes(type)) {
        return res.status(400).json({ error: 'نوع الرسالة غير صالح' });
      }
      // Voice records are customer-only (أنس 2026-12-22): the provider
      // replies in text/photos so شادي can monitor every provider word.
      if (type === 'voice' && auth.role !== 'customer') {
        return res.status(403).json({ error: 'الريكورد للعميل بس — رد على العميل كتابة أو بصورة' });
      }
      let mediaUrl = '';
      let lat: number | null = null;
      let lng: number | null = null;
      let text = String(body.body || '').trim().slice(0, 2000);
      const metadata: Record<string, unknown> = {};
      if (type === 'image') mediaUrl = persistSingleServiceImage(body.media_data_url || body.media_url, 'صورة الشات');
      if (type === 'voice') mediaUrl = persistServiceAudio(body.media_data_url || body.media_url);
      if ((type === 'image' || type === 'voice') && !mediaUrl) {
        return res.status(400).json({ error: type === 'image' ? 'ابعت الصورة الأول' : 'سجل الريكورد الأول' });
      }
      if (type === 'location') {
        if (auth.role !== 'service_provider') return res.status(403).json({ error: 'زرار الإحداثيات للمقدم الثابت بس' });
        const prov = db.prepare('SELECT provider_mode, lat, lng FROM service_providers WHERE id = ?').get(auth.id) as Record<string, any> | undefined;
        if (!prov || String(prov.provider_mode) !== 'fixed' || prov.lat == null || prov.lng == null) {
          return res.status(400).json({ error: 'زرار الإحداثيات للمقدم الثابت اللي محدد مكانه بس' });
        }
        lat = Number(prov.lat); lng = Number(prov.lng);
        text = text || 'إحداثيات مكاني — اضغط للوصول على جوجل ماب';
        metadata.google_maps_url = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
      }
      if (type === 'invoice') {
        if (auth.role !== 'service_provider' && !isAdminAuth(auth)) return res.status(403).json({ error: 'الفاتورة من مقدم الخدمة' });
        const total = Number(body.total ?? row.final_price ?? row.quoted_price ?? 0);
        metadata.total = total;
        metadata.request_number = String(row.request_number);
        text = text || `فاتورة خدمة ${String(row.service_name_ar || row.category_name_ar)} — الإجمالي ${total} ج.م`;
      }
      if (type === 'emergency') {
        if (auth.role !== 'customer') return res.status(403).json({ error: 'زرار الطوارئ للعميل' });
        text = text || 'طوارئ: العميل بيطلب تدخل الإدارة فورًا';
      }
      if (type === 'text' && !text) return res.status(400).json({ error: 'اكتب رسالتك الأول' });
      const msgId = insertServiceMessage({
        requestId: String(row.id), senderRole: auth.role, senderId: auth.id,
        senderName: auth.fullName || '', type, body: text, mediaUrl, lat, lng, metadata,
      });
      if (type === 'emergency') {
        deps.broadcastToRooms?.(['admin:all'], { type: 'home_service_emergency', request_id: String(row.id), request_number: String(row.request_number) });
        deps.enqueueSystemPushNotification?.({
          targetApp: 'admin', recipientId: null, category: 'alert',
          titleAr: `طوارئ في طلب خدمة #${String(row.request_number)}`,
          bodyAr: `${String(row.customer_name)} بيطلب تدخل الإدارة فورًا`,
          deepLink: 'home_services_admin', extraData: { service_request_id: String(row.id) },
        });
      }
      const otherIsCustomer = auth.role === 'service_provider';
      const recipientId = otherIsCustomer ? (row.customer_id ? String(row.customer_id) : null)
        : auth.role === 'customer' && row.provider_id ? String(row.provider_id) : null;
      // Emergency goes to admin only (أنس): no generic chat push to the provider.
      if (recipientId && type !== 'emergency') {
        deps.enqueueSystemPushNotification?.({
          targetApp: otherIsCustomer ? 'customer' : 'merchant', recipientId,
          titleAr: `رسالة في طلب الخدمة #${String(row.request_number)}`,
          bodyAr: type === 'voice' ? 'وصلك ريكورد جديد' : type === 'image' ? 'وصلتك صورة جديدة' : text.slice(0, 120),
          category: 'operational', deepLink: otherIsCustomer ? 'home_services' : 'service_provider_requests',
          extraData: { service_request_id: String(row.id) },
        });
      }
      return res.status(201).json({ ok: true, message_id: msgId });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرسال الرسالة' });
    }
  });

  // 10b. Customer approves / rejects the craftsman's price
  app.patch(
    '/api/home-services/requests/:id/price-decision',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!row) return res.status(404).json({ error: 'طلب الخدمة غير موجود' });
      if (auth.role === 'customer' && String(row.customer_id || '') !== auth.id) {
        return res.status(403).json({ error: 'غير مصرح لك بتعديل هذا الطلب' });
      }
      const decision = String(req.body?.decision || '').trim();
      if (decision !== 'approve' && decision !== 'reject') {
        return res.status(400).json({ error: 'حدد الموافقة أو الرفض على السعر' });
      }
      if (String(row.price_status || '') !== 'pending_approval') {
        return res.status(400).json({ error: 'مفيش سعر بانتظار موافقتك على الطلب ده' });
      }
      const nextPriceStatus = decision === 'approve' ? 'approved' : 'rejected';
      db.prepare(
        "UPDATE home_service_requests SET price_status = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(nextPriceStatus, id);
      if (row.provider_id) {
        deps.enqueueSystemPushNotification?.({
          targetApp: 'merchant',
          recipientId: String(row.provider_id),
          titleAr: decision === 'approve' ? 'العميل وافق على السعر ✅' : 'العميل رفض السعر',
          bodyAr:
            decision === 'approve'
              ? `طلب #${String(row.request_number)}: العميل وافق على سعر ${Number(row.quoted_price ?? 0)} ج.م، تقدر تتحرك`
              : `طلب #${String(row.request_number)}: العميل رفض سعر ${Number(row.quoted_price ?? 0)} ج.م، حدد سعر جديد`,
          category: 'operational',
          deepLink: 'service_provider_requests',
          extraData: { service_request_id: id, price_status: nextPriceStatus },
        });
      }
      const updated = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any>;
      return res.json({ ok: true, request: serializeServiceRequestRow(updated, { includeOtp: true }) });
    }
  );

  // 11. Customer confirms completion & rates provider
  app.patch(
    '/api/home-services/requests/:id/confirm-complete',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!row) return res.status(404).json({ error: 'طلب الخدمة غير موجود' });
      if (auth.role === 'customer' && String(row.customer_id || '') !== auth.id) {
        return res.status(403).json({ error: 'غير مصرح لك بتعديل هذا الطلب' });
      }
      if (String(row.status) === 'cancelled') {
        return res.status(400).json({ error: 'لا يمكن تأكيد إتمام طلب ملغي' });
      }

      const ratingRaw = req.body?.rating !== undefined ? Number(req.body.rating) : null;
      const rating = ratingRaw !== null && Number.isFinite(ratingRaw) ? Math.min(5, Math.max(1, Math.round(ratingRaw))) : row.customer_rating;
      const review = req.body?.review !== undefined ? String(req.body.review).trim().slice(0, 600) : row.customer_review;
      const wasCompleted = String(row.status) === 'completed';

      db.prepare(`
        UPDATE home_service_requests
        SET status = 'completed',
            customer_rating = ?,
            customer_review = ?,
            completed_at = COALESCE(completed_at, datetime('now')),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(rating ?? null, review ?? null, id);

      if (row.provider_id) {
        const pid = String(row.provider_id);
        if (!wasCompleted) {
          db.prepare('UPDATE service_providers SET completed_jobs_count = completed_jobs_count + 1 WHERE id = ?').run(pid);
          const serviceAmount = Number(row.final_price ?? row.quoted_price ?? row.inspection_fee ?? 0);
          const hsPct = getCommissionSettings().home_services_commission_pct;
          const hsComm = Number(((serviceAmount * hsPct) / 100).toFixed(2));
          if (hsComm > 0) {
            deps.postDoubleEntryLedger?.({
              idempotency_base: `home_service_completed_${id}`,
              reference_type: 'home_service_request',
              reference_id: id,
              description_ar: `عمولة خدمة منزلية مكتملة #${String(row.request_number)} (${hsPct}% من كامل الخدمة ${serviceAmount} ج.م)`,
              debit_account_code: `PROVIDER_SETTLEMENT_${pid}`,
              debit_account_type: 'merchant_payable',
              credit_account_code: 'PLATFORM_REVENUE_HOME_SERVICES',
              credit_account_type: 'platform_revenue',
              amount: hsComm,
            });
          }
        }
        const stats = db
          .prepare('SELECT AVG(customer_rating) as avg_r, COUNT(customer_rating) as cnt FROM home_service_requests WHERE provider_id = ? AND customer_rating IS NOT NULL')
          .get(pid) as { avg_r?: number | null; cnt?: number } | undefined;
        if (stats && Number(stats.cnt || 0) > 0) {
          db.prepare('UPDATE service_providers SET rating_avg = ?, rating_count = ?, updated_at = datetime(\'now\') WHERE id = ?').run(
            Number(Number(stats.avg_r || 5).toFixed(2)),
            Number(stats.cnt || 0),
            pid
          );
        }
      }

      const updated = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any>;
      return res.json({
        ok: true,
        request: serializeServiceRequestRow(updated, { includeOtp: true }),
      });
    }
  );

  // 12. Customer or Admin cancels request
  app.patch(
    '/api/home-services/requests/:id/cancel',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!row) return res.status(404).json({ error: 'طلب الخدمة غير موجود' });
      if (auth.role === 'customer') {
        if (String(row.customer_id || '') !== auth.id) {
          return res.status(403).json({ error: 'غير مصرح لك بإلغاء هذا الطلب' });
        }
        if (!['pending', 'assigned', 'accepted'].includes(String(row.status))) {
          return res.status(400).json({ error: 'لا يمكن إلغاء الطلب بعد بدء التنفيذ أو الإتمام' });
        }
      }
      db.prepare("UPDATE home_service_requests SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?").run(id);
      const updated = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any>;
      return res.json({ ok: true, request: serializeServiceRequestRow(updated, { includeOtp: true }) });
    }
  );


  // Chat-moderation enforcement (أنس 2026-12-22 permanent rule): staff
  // act firmly without waiting for أنس — «احنا محترمين مع المحترم
  // وشديدي الحزم مع قلة الأدب والاستهتار». One verified violation =
  // request cancelled + offender warned; a provider is suspended; a
  // customer warned twice is deleted and phone-banned on the third.
  // Idempotent per (request, message, offender): replays never recount.
  app.post(
    '/api/admin/home-services/requests/:id/chat-moderation/enforce',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const offenderRole = String(req.body?.offender_role || '').trim();
      const messageId = String(req.body?.message_id || '').trim();
      const category = String(req.body?.category || '').trim().slice(0, 200);
      const evidence = String(req.body?.evidence || '').trim().slice(0, 500);
      if (!['customer', 'service_provider'].includes(offenderRole) || !messageId || !category) {
        return res.status(400).json({ error: 'بيانات مخالفة الشات ناقصة' });
      }
      const row = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!row) return res.status(404).json({ error: 'طلب الخدمة غير موجود' });
      const msg = db.prepare('SELECT * FROM home_service_messages WHERE id = ? AND request_id = ?').get(messageId, id) as Record<string, any> | undefined;
      if (!msg) return res.status(404).json({ error: 'رسالة الشات غير موجودة في هذا الطلب' });
      if (String(msg.sender_role || '') !== offenderRole) {
        return res.status(400).json({ error: 'مرسل الرسالة لا يطابق المخالف المبلغ عنه' });
      }
      const offenderId = offenderRole === 'customer'
        ? String(row.customer_id || '')
        : String(row.provider_id || '');
      if (!offenderId) return res.status(400).json({ error: 'المخالف غير مرتبط بهذا الطلب' });
      if (msg.sender_id && String(msg.sender_id) !== offenderId) {
        return res.status(400).json({ error: 'مرسل الرسالة لا يطابق طرف الطلب' });
      }

      const existing = db.prepare(
        'SELECT * FROM chat_moderation_warnings WHERE request_id = ? AND message_id = ? AND offender_role = ?'
      ).get(id, messageId, offenderRole) as Record<string, any> | undefined;
      if (existing) {
        return res.json({
          ok: true, already_enforced: true,
          warning_number: Number(existing.warning_number || 1),
          action: String(existing.action || 'warning'),
          request_status: String(row.status || ''),
        });
      }
      // One incident, one warning (SRV-17375: two provider messages
      // a second apart counted as warnings 1 and 2). A message that
      // already existed before the first enforcement on this
      // request/offender belongs to that same incident; a message
      // sent after enforcement is a new violation and counts.
      const offenderIdForIncident = offenderRole === 'customer'
        ? String(row.customer_id || '')
        : String(row.provider_id || '');
      const incident = offenderIdForIncident ? db.prepare(
        `SELECT * FROM chat_moderation_warnings
         WHERE request_id = ? AND offender_role = ? AND offender_id = ?
         ORDER BY created_at DESC LIMIT 1`
      ).get(id, offenderRole, offenderIdForIncident) as Record<string, any> | undefined : undefined;
      const msgAt = String(msg.created_at || '').replace('T', ' ');
      const incidentAt = String(incident?.created_at || '').replace('T', ' ');
      if (incident && msgAt && incidentAt && msgAt < incidentAt) {
        return res.json({
          ok: true, already_enforced: true, incident_grouped: true,
          warning_number: Number(incident.warning_number || 1),
          action: String(incident.action || 'warning'),
          request_status: String(row.status || ''),
        });
      }

      const customerRow = offenderRole === 'customer'
        ? db.prepare('SELECT * FROM customers WHERE id = ?').get(offenderId) as Record<string, any> | undefined
        : undefined;
      const rawPhone = offenderRole === 'customer'
        ? String(customerRow?.phone || row.customer_phone || '')
        : String(row.provider_phone || '');
      const phoneNormalized = normalizePhoneForBan(rawPhone);
      const prior = db.prepare(
        `SELECT COUNT(*) c FROM chat_moderation_warnings
         WHERE offender_role = ? AND (offender_id = ? OR (? != '' AND phone_normalized = ?))`
      ).get(offenderRole, offenderId, phoneNormalized, phoneNormalized) as { c: number };
      const warningNumber = Number(prior.c || 0) + 1;
      const action = offenderRole === 'service_provider'
        ? 'provider_suspended'
        : warningNumber >= 3
          ? 'account_deleted_phone_banned'
          : 'warning';
      const requestNumber = String(row.request_number || id);
      const wasActive = !['completed', 'cancelled'].includes(String(row.status || ''));

      const enforceTx = db.transaction(() => {
        db.prepare(`
          INSERT INTO chat_moderation_warnings
            (id, offender_role, offender_id, phone_normalized, request_id, message_id, category, evidence, warning_number, action)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(uid('cmw'), offenderRole, offenderId, phoneNormalized, id, messageId,
          category, evidence || String(msg.body || '').slice(0, 500), warningNumber, action);
        if (wasActive) {
          db.prepare(
            "UPDATE home_service_requests SET status = 'cancelled', offer_expires_at = NULL, updated_at = datetime('now') WHERE id = ?"
          ).run(id);
        }
        if (offenderRole === 'service_provider') {
          db.prepare(
            `UPDATE service_providers
             SET approval_status = 'suspended', is_available = 0,
                 token_version = COALESCE(token_version, 0) + 1,
                 rejection_reason = ?, updated_at = datetime('now')
             WHERE id = ?`
          ).run(`إيقاف بسبب مخالفة شات: ${category}`, offenderId);
          db.prepare("DELETE FROM user_sessions WHERE user_id = ? AND user_role = 'service_provider'").run(offenderId);
        }
        if (action === 'account_deleted_phone_banned') {
          const phones = [rawPhone, String(customerRow?.secondary_phone || '')]
            .map(normalizePhoneForBan).filter(Boolean);
          for (const phone of [...new Set(phones)]) {
            db.prepare(
              `INSERT INTO banned_phones (phone_normalized, reason, source_customer_id)
               VALUES (?, ?, ?)
               ON CONFLICT(phone_normalized) DO UPDATE SET reason = excluded.reason`
            ).run(phone, `مخالفة شات ثالثة: ${category}`, offenderId);
          }
          db.prepare("DELETE FROM user_sessions WHERE user_id = ? AND user_role = 'customer'").run(offenderId);
          try { db.prepare('DELETE FROM push_device_tokens WHERE user_id = ?').run(offenderId); } catch { /* table optional */ }
          const deleted = db.prepare('DELETE FROM customers WHERE id = ?').run(offenderId);
          if (!deleted.changes) {
            db.prepare(
              "UPDATE customers SET status = 'suspended', password_hash = '', token_version = COALESCE(token_version, 0) + 1 WHERE id = ?"
            ).run(offenderId);
          }
        }
      });
      enforceTx();

      // Firm, respectful notices. Awaited below so the neutral
      // cancellation notice to the innocent party actually exists
      // before we answer (SRV-17375: it never arrived).
      const notices: Promise<unknown>[] = [];
      const notify = (payload: any) => {
        const sent = deps.enqueueSystemPushNotification?.(payload);
        if (sent && typeof (sent as any).then === 'function') {
          notices.push(Promise.resolve(sent as any).catch(() => undefined));
        }
      };
      // The offender hears the consequence and the next one; the
      // other party only hears the request is cancelled.
      const firmLine = 'التعامل عندنا له حدود واضحة، وتجاوزها له نتيجة مباشرة من غير تهاون.';
      if (offenderRole === 'customer') {
        notify({
          targetApp: 'customer', recipientId: offenderId,
          titleAr: action === 'account_deleted_phone_banned'
            ? 'تم مسح حسابك وحظر رقم هاتفك'
            : `تحذير رسمي ${warningNumber} من 2 — مخالفة في شات الخدمة`,
          bodyAr: action === 'account_deleted_phone_banned'
            ? `دي المخالفة التالتة (${category}) في طلب #${requestNumber}. تم إلغاء الطلب ومسح حسابك وحظر رقم هاتفك من دخول منصة اطلبها. ${firmLine}`
            : `رصدنا مخالفة (${category}) في شات طلب #${requestNumber} واتلغى الطلب فورًا. ده التحذير ${warningNumber}؛ ${warningNumber === 1 ? 'لو اتكررت هيبقى تحذير تاني، والتالتة مسح حساب وحظر هاتف' : 'المخالفة الجاية هي التالتة: مسح حساب وحظر رقم الهاتف من المنصة'}. ممنوع تبادل الأرقام أو المغازلات أو قلة الأدب أو أي كلام خارج الخدمة. ${firmLine}`,
          category: 'compliance', deepLink: 'service_requests', orderId: id,
        });
        if (row.provider_id) {
          notify({
            targetApp: 'merchant', recipientId: String(row.provider_id),
            titleAr: `اتلغى طلب الخدمة #${requestNumber}`,
            bodyAr: 'اتلغى الطلب بقرار إدارة بسبب مخالفة قواعد الشات من الطرف الآخر. شكرًا لالتزامك.',
            category: 'operational', deepLink: 'service_provider_requests', orderId: id,
          });
        }
      } else {
        notify({
          targetApp: 'merchant', recipientId: offenderId,
          titleAr: 'تم إيقاف حسابك — مخالفة في شات الخدمة',
          bodyAr: `رصدنا مخالفة (${category}) في شات طلب #${requestNumber}، واتلغى الطلب واتوقف حسابك فورًا. توجه إلى مقر اطلبها فورًا لمراجعة الإيقاف، وإلا سيتم اتخاذ إجراء قانوني. ممنوع تبادل الأرقام أو المغازلات أو قلة الأدب أو أي كلام خارج الخدمة. ${firmLine}`,
          category: 'compliance', deepLink: 'service_provider_requests', orderId: id,
        });
        if (row.customer_id) {
          notify({
            targetApp: 'customer', recipientId: String(row.customer_id),
            titleAr: `اتلغى طلب الخدمة #${requestNumber}`,
            bodyAr: 'اتلغى الطلب بقرار إدارة بسبب مخالفة مقدم الخدمة لقواعد الشات، وتم إيقاف حسابه. تقدر تطلب فني تاني من التطبيق، وإحنا تحت أمر حضرتك.',
            category: 'operational', deepLink: 'service_requests', orderId: id,
          });
        }
      }

      await Promise.allSettled(notices);

      deps.recordAuditLog?.({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'CHAT_MODERATION_ENFORCED',
        entity_type: 'home_service_requests',
        entity_id: id,
        details: `مخالفة شات (${category}) من ${offenderRole} في طلب #${requestNumber} — تحذير رقم ${warningNumber} — الإجراء: ${action}`,
        reason: category,
      });

      return res.json({
        ok: true, already_enforced: false,
        warning_number: warningNumber, action,
        request_status: wasActive ? 'cancelled' : String(row.status || ''),
      });
    }
  );


  // Provider support channel (أنس 2026-12-22): one direct thread
  // between إدارة اطلبها and each craftsman/provider, separate from
  // the customer chat on a request. Shady watches it from the
  // executor; admin replies from the dashboard services section.
  app.get('/api/service-provider/support/messages', requireAuth, requireRole('service_provider'), (req: Request, res: Response) => {
    const auth = req.auth!;
    const messages = db.prepare(
      'SELECT * FROM provider_support_messages WHERE provider_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 300'
    ).all(auth.id);
    db.prepare(
      "UPDATE provider_support_messages SET is_read_by_provider = 1 WHERE provider_id = ? AND sender_role = 'admin'"
    ).run(auth.id);
    return res.json({ ok: true, messages });
  });

  app.post('/api/service-provider/support/messages', requireAuth, requireRole('service_provider'), (req: Request, res: Response) => {
    const auth = req.auth!;
    const body = String(req.body?.body || '').trim().slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'اكتب رسالتك للإدارة الأول' });
    const provider = db.prepare(
      'SELECT display_name_ar, full_name FROM service_providers WHERE id = ?'
    ).get(auth.id) as Record<string, any> | undefined;
    const name = String(provider?.display_name_ar || provider?.full_name || auth.fullName || 'مقدم خدمة');
    const id = uid('psm');
    db.prepare(
      `INSERT INTO provider_support_messages
         (id, provider_id, sender_role, sender_name, body, is_read_by_provider)
       VALUES (?, ?, 'service_provider', ?, ?, 1)`
    ).run(id, auth.id, name, body);
    deps.enqueueSystemPushNotification?.({
      targetApp: 'admin', recipientId: null,
      titleAr: `رسالة دعم من الصنايعي ${name}`,
      bodyAr: body.slice(0, 140),
      category: 'operational', deepLink: 'provider_support',
      extraData: { provider_id: String(auth.id) },
    });
    const message = db.prepare('SELECT * FROM provider_support_messages WHERE id = ?').get(id);
    return res.status(201).json({ ok: true, message });
  });

  app.get('/api/admin/home-services/provider-support/threads', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req: Request, res: Response) => {
    const threads = db.prepare(
      `SELECT p.id AS provider_id, p.display_name_ar, p.full_name, p.phone,
              p.approval_status,
              (SELECT COUNT(*) FROM provider_support_messages m
                WHERE m.provider_id = p.id AND m.sender_role = 'service_provider'
                  AND m.is_read_by_admin = 0) AS unread_count,
              (SELECT m.body FROM provider_support_messages m
                WHERE m.provider_id = p.id
                ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_body,
              (SELECT m.sender_role FROM provider_support_messages m
                WHERE m.provider_id = p.id
                ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_sender_role,
              (SELECT m.created_at FROM provider_support_messages m
                WHERE m.provider_id = p.id
                ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_at
       FROM service_providers p
       WHERE EXISTS (SELECT 1 FROM provider_support_messages m WHERE m.provider_id = p.id)
       ORDER BY last_at DESC`
    ).all();
    return res.json({ ok: true, threads });
  });

  app.get('/api/admin/home-services/provider-support/:providerId/messages', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const providerId = String(req.params.providerId || '').trim();
    const provider = db.prepare(
      'SELECT id, display_name_ar, full_name, phone, approval_status FROM service_providers WHERE id = ?'
    ).get(providerId) as Record<string, any> | undefined;
    if (!provider) return res.status(404).json({ error: 'مقدم الخدمة غير موجود' });
    const messages = db.prepare(
      'SELECT * FROM provider_support_messages WHERE provider_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 300'
    ).all(providerId);
    db.prepare(
      "UPDATE provider_support_messages SET is_read_by_admin = 1 WHERE provider_id = ? AND sender_role = 'service_provider'"
    ).run(providerId);
    return res.json({ ok: true, provider, messages });
  });

  app.post('/api/admin/home-services/provider-support/:providerId/messages', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const providerId = String(req.params.providerId || '').trim();
    const body = String(req.body?.body || '').trim().slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'اكتب الرد الأول' });
    const provider = db.prepare(
      'SELECT id, display_name_ar, full_name FROM service_providers WHERE id = ?'
    ).get(providerId) as Record<string, any> | undefined;
    if (!provider) return res.status(404).json({ error: 'مقدم الخدمة غير موجود' });
    const id = uid('psm');
    db.prepare(
      `INSERT INTO provider_support_messages
         (id, provider_id, sender_role, sender_name, body, is_read_by_admin)
       VALUES (?, ?, 'admin', ?, ?, 1)`
    ).run(id, providerId, `إدارة اطلبها (${auth.fullName})`, body);
    deps.enqueueSystemPushNotification?.({
      targetApp: 'merchant', recipientId: providerId,
      titleAr: 'رد من إدارة اطلبها',
      bodyAr: body.slice(0, 140),
      category: 'operational', deepLink: 'provider_support',
    });
    const message = db.prepare('SELECT * FROM provider_support_messages WHERE id = ?').get(id);
    return res.status(201).json({ ok: true, message });
  });

  // =========================================================================
  // ADMIN MANAGEMENT ENDPOINTS (Categories, Provider Approvals, Request Assignment)
  // =========================================================================
  app.get('/api/admin/home-services/categories', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req: Request, res: Response) => {
    const rows = db
      .prepare(`
        SELECT c.*,
               (SELECT COUNT(*) FROM service_providers p WHERE p.category_id = c.id) as total_providers,
               (SELECT COUNT(*) FROM service_providers p WHERE p.category_id = c.id AND p.approval_status = 'approved') as approved_providers,
               (SELECT COUNT(*) FROM home_service_requests r WHERE r.category_id = c.id) as total_requests
        FROM home_service_categories c
        ORDER BY c.sort_order ASC, c.created_at ASC
      `)
      .all() as Array<Record<string, any>>;

    res.json({
      categories: rows.map((r) => ({
        ...r,
        is_active: Number(r.is_active) === 1,
        total_providers: Number(r.total_providers || 0),
        approved_providers: Number(r.approved_providers || 0),
        total_requests: Number(r.total_requests || 0),
      })),
    });
  });

  app.post('/api/admin/home-services/categories', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const nameAr = String(req.body?.name_ar || '').trim();
    const nameEn = String(req.body?.name_en || '').trim();
    const rawSlug = String(req.body?.slug || nameEn || `cat_${Date.now()}`)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const iconKey = String(req.body?.icon_key || 'handyman').trim();
    const descriptionAr = String(req.body?.description_ar || '').trim();
    const sortOrder = Number(req.body?.sort_order ?? 20);

    if (nameAr.length < 2) {
      return res.status(400).json({ error: 'يرجى إدخال اسم التخصص بالعربية' });
    }
    const slug = rawSlug || `srv_${Date.now()}`;
    const dup = db.prepare('SELECT id FROM home_service_categories WHERE slug = ?').get(slug);
    if (dup) {
      return res.status(409).json({ error: 'رمز التخصص (slug) مستخدم بالفعل' });
    }
    const id = uid('hcat');
    db.prepare(`
      INSERT INTO home_service_categories (id, slug, name_ar, name_en, icon_key, description_ar, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(id, slug, nameAr, nameEn || slug, iconKey, descriptionAr, Number.isFinite(sortOrder) ? sortOrder : 20);

    deps.recordAuditLog?.({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'HOME_SERVICE_CATEGORY_CREATED',
      entity_type: 'home_service_categories',
      entity_id: id,
      details: `إضافة تخصص جديد في اطلبها خدمات: ${nameAr}`,
    });

    const created = db.prepare('SELECT * FROM home_service_categories WHERE id = ?').get(id);
    return res.status(201).json({ ok: true, category: created });
  });

  app.patch('/api/admin/home-services/categories/:id', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM home_service_categories WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) return res.status(404).json({ error: 'التخصص غير موجود' });

    const nextNameAr = req.body?.name_ar !== undefined ? String(req.body.name_ar).trim() : String(existing.name_ar);
    const nextNameEn = req.body?.name_en !== undefined ? String(req.body.name_en).trim() : String(existing.name_en);
    const nextIcon = req.body?.icon_key !== undefined ? String(req.body.icon_key).trim() : String(existing.icon_key);
    const nextDesc = req.body?.description_ar !== undefined ? String(req.body.description_ar).trim() : String(existing.description_ar);
    const nextActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active);
    const nextSort = req.body?.sort_order !== undefined && Number.isFinite(Number(req.body.sort_order)) ? Number(req.body.sort_order) : Number(existing.sort_order);

    db.prepare(`
      UPDATE home_service_categories
      SET name_ar = ?, name_en = ?, icon_key = ?, description_ar = ?, is_active = ?, sort_order = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextNameAr, nextNameEn, nextIcon, nextDesc, nextActive, nextSort, id);

    deps.recordAuditLog?.({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'HOME_SERVICE_CATEGORY_UPDATED',
      entity_type: 'home_service_categories',
      entity_id: id,
      details: `تحديث تخصص ${nextNameAr} — الحالة: ${nextActive ? 'مفعّل' : 'موقوف'}`,
    });

    res.json({ ok: true });
  });

  app.get('/api/admin/home-services/providers', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const statusFilter = String(req.query.status || '').trim();
    const categoryFilter = String(req.query.category_id || '').trim();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (statusFilter && statusFilter !== 'all') {
      clauses.push('approval_status = ?');
      params.push(statusFilter);
    }
    if (categoryFilter && categoryFilter !== 'all') {
      clauses.push('category_id = ?');
      params.push(categoryFilter);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM service_providers ${where} ORDER BY CASE WHEN approval_status = 'pending_review' THEN 0 ELSE 1 END, created_at DESC LIMIT 200`)
      .all(...params) as Array<Record<string, any>>;

    res.json({
      providers: rows.map((r) => serializeServiceProviderRow(r, { includePrivate: true })),
    });
  });

  app.patch('/api/admin/home-services/providers/:id/review', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM service_providers WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) return res.status(404).json({ error: 'مقدم الخدمة غير موجود' });

    const nextStatus = String(req.body?.approval_status || '').trim();
    if (!VALID_PROVIDER_STATUSES.has(nextStatus)) {
      return res.status(400).json({ error: 'حالة الاعتماد غير صالحة' });
    }
    const rejectionReason =
      req.body?.rejection_reason !== undefined ? String(req.body.rejection_reason).trim().slice(0, 400) : existing.rejection_reason;
    const adminNotes =
      req.body?.admin_notes !== undefined ? String(req.body.admin_notes).trim().slice(0, 500) : existing.admin_notes;

    if (nextStatus === 'rejected' && !String(rejectionReason || '').trim()) {
      return res.status(400).json({ error: 'يرجى كتابة سبب الرفض ليظهر لمقدم الخدمة' });
    }

    db.prepare(`
      UPDATE service_providers
      SET approval_status = ?, rejection_reason = ?, admin_notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextStatus, nextStatus === 'approved' ? null : rejectionReason || null, adminNotes || null, id);

    deps.recordAuditLog?.({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'SERVICE_PROVIDER_REVIEWED',
      entity_type: 'service_providers',
      entity_id: id,
      details: `تحديث حالة مقدم الخدمة ${String(existing.display_name_ar)} إلى (${nextStatus})`,
      reason: rejectionReason || null,
    });

    const updated = db.prepare('SELECT * FROM service_providers WHERE id = ?').get(id) as Record<string, any>;
    return res.json({
      ok: true,
      provider: serializeServiceProviderRow(updated, { includePrivate: true }),
    });
  });

  app.patch('/api/admin/home-services/requests/:id/assign', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) return res.status(404).json({ error: 'طلب الخدمة غير موجود' });

    const body = (req.body || {}) as Record<string, unknown>;
    let nextProviderId = existing.provider_id ? String(existing.provider_id) : null;
    let nextProviderName = existing.provider_name ? String(existing.provider_name) : null;
    let nextProviderPhone = existing.provider_phone ? String(existing.provider_phone) : null;
    let nextStatus = body.status !== undefined ? String(body.status).trim() : String(existing.status);
    const nextAdminNotes = body.admin_notes !== undefined ? String(body.admin_notes).trim().slice(0, 500) : existing.admin_notes;
    // Offer window (شادي/أنس assignment): a newly assigned provider gets
    // the same 10 minutes to accept as a customer-chosen one; refusal or
    // expiry then moves the request to the next provider automatically.
    let nextOfferedAt: string | null = existing.offered_at ? String(existing.offered_at) : null;
    let nextOfferExpiresAt: string | null = existing.offer_expires_at ? String(existing.offer_expires_at) : null;
    let nextWarrantyDays = Number(existing.warranty_days || 0);
    let providerChanged = false;

    if (body.provider_id !== undefined) {
      const pid = String(body.provider_id || '').trim();
      if (!pid) {
        providerChanged = nextProviderId !== null;
        nextProviderId = null;
        nextProviderName = null;
        nextProviderPhone = null;
        nextOfferedAt = null;
        nextOfferExpiresAt = null;
        if (nextStatus === 'assigned') nextStatus = 'pending';
      } else {
        const prov = db
          .prepare("SELECT id, display_name_ar, phone, warranty_days FROM service_providers WHERE id = ? AND approval_status = 'approved'")
          .get(pid) as { id: string; display_name_ar: string; phone: string; warranty_days: number } | undefined;
        if (!prov) {
          return res.status(400).json({ error: 'مقدم الخدمة المختار غير موجود أو غير معتمد بعد' });
        }
        providerChanged = nextProviderId !== prov.id;
        nextProviderId = prov.id;
        nextProviderName = prov.display_name_ar;
        nextProviderPhone = prov.phone;
        nextWarrantyDays = Number(prov.warranty_days || 0);
        if (nextStatus === 'pending') nextStatus = 'assigned';
        if (providerChanged && nextStatus === 'assigned') {
          const offeredAt = new Date();
          nextOfferedAt = offeredAt.toISOString();
          nextOfferExpiresAt = new Date(offeredAt.getTime() + 10 * 60 * 1000).toISOString();
        }
      }
    }

    if (!VALID_REQUEST_STATUSES.has(nextStatus)) {
      return res.status(400).json({ error: 'حالة الطلب غير صالحة' });
    }
    if (nextStatus !== 'assigned') {
      nextOfferedAt = null;
      nextOfferExpiresAt = null;
    }

    db.prepare(`
      UPDATE home_service_requests
      SET provider_id = ?, provider_name = ?, provider_phone = ?, status = ?, admin_notes = ?,
          offered_at = ?, offer_expires_at = ?, warranty_days = ?,
          quoted_price = CASE WHEN ? THEN NULL ELSE quoted_price END,
          price_status = CASE WHEN ? THEN '' ELSE price_status END,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(nextProviderId, nextProviderName, nextProviderPhone, nextStatus, nextAdminNotes ?? null,
      nextOfferedAt, nextOfferExpiresAt, nextWarrantyDays,
      providerChanged ? 1 : 0, providerChanged ? 1 : 0, id);

    deps.recordAuditLog?.({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'HOME_SERVICE_REQUEST_ASSIGNED',
      entity_type: 'home_service_requests',
      entity_id: id,
      details: `تحديث إسناد طلب الخدمة #${String(existing.request_number)} — الفني: ${nextProviderName || 'غير مسند'} — الحالة: ${nextStatus}`,
    });

    if (nextProviderId && providerChanged && nextStatus === 'assigned') {
      deps.enqueueSystemPushNotification?.({
        targetApp: 'merchant',
        recipientId: nextProviderId,
        titleAr: `طلب خدمة جديد #${String(existing.request_number)}`,
        bodyAr: `${String(existing.service_name_ar || existing.category_name_ar)} — ${String(existing.address)}`,
        category: 'operational',
        deepLink: 'service_provider_requests',
        orderId: id,
        urgentOrder: true,
        extraData: {
          order_number: String(existing.request_number),
          zone_name: String(existing.address),
          items_count: '',
          payment_method: String(existing.service_name_ar || existing.category_name_ar),
          service_request_id: id,
        },
      });
      notifyServiceProviderRequestWhatsApp({
        providerId: nextProviderId,
        categoryId: String(existing.category_id),
        eventType: 'service_provider_assigned',
        referenceId: id,
        referenceNumber: String(existing.request_number),
        categoryNameAr: String(existing.category_name_ar),
        customerName: String(existing.customer_name),
        address: String(existing.address),
        preferredTime: String(existing.preferred_time || ''),
        description: String(existing.description || ''),
      });
    }

    const updated = db.prepare('SELECT * FROM home_service_requests WHERE id = ?').get(id) as Record<string, any>;
    return res.json({
      ok: true,
      request: serializeServiceRequestRow(updated, { includeOtp: true }),
    });
  });
  // Admin: 135 catalog sections/services show-hide-add + warranty toggle,
  // and the provider contract (edits apply to new registrants only).
  app.get('/api/admin/home-services/catalog', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req: Request, res: Response) => {
    res.json({ sections: catalogPayload({ activeOnly: false }), contract: getProviderContract() });
  });
  // Admin catalog lists the web admin actually calls (sections + flat
  // services). Without these GETs the admin tab silently showed 0/0
  // while the customer catalog was seeded fine (أنس screenshot).
  app.get('/api/admin/home-services/catalog/sections', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req: Request, res: Response) => {
    const sections = catalogPayload({ activeOnly: false }).map(({ services: _services, ...sec }) => sec);
    res.json({ sections });
  });
  app.get('/api/admin/home-services/catalog/services', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req: Request, res: Response) => {
    const services = catalogPayload({ activeOnly: false }).flatMap((sec) => sec.services);
    res.json({ services });
  });
  app.post('/api/admin/home-services/catalog/sections', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const nameAr = String(req.body?.name_ar || '').trim();
    if (nameAr.length < 2) return res.status(400).json({ error: 'اكتب اسم القسم' });
    const id = uid('hsec');
    const slug = `section_${Date.now()}`;
    db.prepare(`INSERT INTO home_service_categories (id, slug, name_ar, name_en, icon_key, description_ar, is_active, sort_order, catalog_kind)
      VALUES (?, ?, ?, '', ?, '', 1, ?, 'services135')`).run(
      id, slug, nameAr, String(req.body?.icon_key || 'handyman'), Number(req.body?.sort_order ?? 50));
    return res.status(201).json({ ok: true, section: { id, name_ar: nameAr } });
  });
  app.patch('/api/admin/home-services/catalog/sections/:id', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const existing = db.prepare("SELECT * FROM home_service_categories WHERE id = ? AND catalog_kind = 'services135'").get(id) as Record<string, any> | undefined;
    if (!existing) return res.status(404).json({ error: 'القسم غير موجود' });
    db.prepare(`UPDATE home_service_categories SET name_ar = ?, icon_key = ?, is_active = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`).run(
      req.body?.name_ar !== undefined ? String(req.body.name_ar).trim() || String(existing.name_ar) : String(existing.name_ar),
      req.body?.icon_key !== undefined ? String(req.body.icon_key) : String(existing.icon_key),
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active),
      req.body?.sort_order !== undefined && Number.isFinite(Number(req.body.sort_order)) ? Number(req.body.sort_order) : Number(existing.sort_order),
      id);
    return res.json({ ok: true });
  });
  app.post('/api/admin/home-services/catalog/services', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const nameAr = String(req.body?.name_ar || '').trim();
    const sectionId = String(req.body?.section_id || req.body?.category_id || '').trim();
    if (nameAr.length < 2 || !sectionId) return res.status(400).json({ error: 'اكتب اسم الخدمة واختار قسمها' });
    const sec = db.prepare("SELECT id, icon_key FROM home_service_categories WHERE id = ? AND catalog_kind = 'services135'").get(sectionId) as Record<string, any> | undefined;
    if (!sec) return res.status(400).json({ error: 'القسم غير موجود' });
    const id = uid('hsvc');
    db.prepare(`INSERT INTO home_services_catalog (id, section_id, name_ar, icon_key, is_active, warranty_allowed, sort_order)
      VALUES (?, ?, ?, ?, 1, ?, ?)`).run(id, sectionId, nameAr,
      String(req.body?.icon_key || sec.icon_key || 'handyman'),
      req.body?.warranty_allowed === false ? 0 : 1, Number(req.body?.sort_order ?? 50));
    return res.status(201).json({ ok: true, service: { id, name_ar: nameAr, section_id: sectionId } });
  });
  app.patch('/api/admin/home-services/catalog/services/:id', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM home_services_catalog WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) return res.status(404).json({ error: 'الخدمة غير موجودة' });
    const nextSection = String(req.body?.section_id || req.body?.category_id || existing.section_id);
    db.prepare(`UPDATE home_services_catalog SET name_ar = ?, section_id = ?, icon_key = ?, is_active = ?, warranty_allowed = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`).run(
      req.body?.name_ar !== undefined ? String(req.body.name_ar).trim() || String(existing.name_ar) : String(existing.name_ar),
      nextSection,
      req.body?.icon_key !== undefined ? String(req.body.icon_key) : String(existing.icon_key),
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active),
      req.body?.warranty_allowed !== undefined ? (req.body.warranty_allowed ? 1 : 0) : Number(existing.warranty_allowed),
      req.body?.sort_order !== undefined && Number.isFinite(Number(req.body.sort_order)) ? Number(req.body.sort_order) : Number(existing.sort_order),
      id);
    return res.json({ ok: true });
  });
  app.get('/api/admin/home-services/contract', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req: Request, res: Response) => {
    res.json(getProviderContract());
  });
  app.put('/api/admin/home-services/contract', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const text = String(req.body?.text || '').trim();
    if (text.length < 50) return res.status(400).json({ error: 'نص العقد قصير جدًا' });
    const current = getProviderContract();
    const nextVersion = current.version + 1;
    // New version binds only providers who register after this edit; the
    // snapshot each existing provider approved stays untouched (أنس).
    db.prepare("INSERT INTO home_services_settings (key, value) VALUES ('contract_text', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(text);
    db.prepare("INSERT INTO home_services_settings (key, value) VALUES ('contract_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(nextVersion));
    deps.recordAuditLog?.({
      actor_name: req.auth!.fullName, actor_role: req.auth!.role,
      action: 'HOME_SERVICES_CONTRACT_UPDATED', entity_type: 'home_services_settings',
      entity_id: 'contract', details: `تعديل عقد مقدم الخدمة إلى النسخة ${nextVersion} — يسري على من يسجل بعده فقط`,
    });
    return res.json({ ok: true, version: nextVersion, text });
  });
}
