import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { db, hashPassword, uid } from './db.ts';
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
  'in_progress',
  'completed',
  'cancelled',
]);

export interface HomeServicesDeps {
  broadcastToRooms?: (rooms: string[], payload: Record<string, unknown>) => void;
  enqueueSystemPushNotification?: (payload: {
    targetApp: 'customer' | 'merchant' | 'captain' | 'all';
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

export function initHomeServicesTables() {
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

  const seedCat = db.prepare(`
    INSERT OR IGNORE INTO home_service_categories
      (id, slug, name_ar, name_en, icon_key, description_ar, is_active, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `);
  for (const cat of DEFAULT_HOME_SERVICE_CATEGORIES) {
    seedCat.run(cat.id, cat.slug, cat.name_ar, cat.name_en, cat.icon_key, cat.description_ar, cat.sort_order);
  }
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

    const match = String(row.data_url || '').match(ALLOWED_IMAGE_MIME_RE);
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
    const zoneName = String(req.query.zone || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const clauses = ["p.approval_status = 'approved'"];
    const params: unknown[] = [];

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

    res.json({
      providers: rows.map((r) => serializeServiceProviderRow(r, { includePrivate: false })),
    });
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
      if (!categoryId) {
        return res.status(400).json({ error: 'يرجى اختيار المهنة أو التخصص الرئيسي' });
      }
      const catRow = db
        .prepare('SELECT id, name_ar FROM home_service_categories WHERE id = ? AND is_active = 1')
        .get(categoryId) as { id: string; name_ar: string } | undefined;
      if (!catRow) {
        return res.status(400).json({ error: 'التخصص المختار غير متاح حاليًا' });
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
          approval_status, is_available, tracking_code
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', 1, ?)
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
        trackingCode
      );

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

      db.prepare(`
        UPDATE service_providers
        SET display_name_ar = ?, bio = ?, zone_name = ?, address = ?, working_hours = ?,
            pricing_notes = ?, inspection_fee = ?, is_available = ?, specialties_json = ?,
            price_list_json = ?, portfolio_photos_json = ?, avatar_url = ?, updated_at = datetime('now')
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
        auth.id
      );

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
      const categoryId = String(body.category_id || '').trim();
      const providerIdInput = body.provider_id ? String(body.provider_id).trim() : '';
      const title = String(body.title || '').trim().slice(0, 140);
      const description = String(body.description || '').trim().slice(0, 1500);
      const address = String(body.address || '').trim().slice(0, 400);
      const preferredTime = String(body.preferred_time || 'في أقرب وقت').trim().slice(0, 120);
      const zoneId = body.zone_id ? String(body.zone_id).trim() : null;
      const lat = body.lat != null && Number.isFinite(Number(body.lat)) ? Number(body.lat) : null;
      const lng = body.lng != null && Number.isFinite(Number(body.lng)) ? Number(body.lng) : null;

      if (!categoryId) {
        return res.status(400).json({ error: 'يرجى اختيار نوع الخدمة المطلوبة' });
      }
      if (description.length < 5) {
        return res.status(400).json({ error: 'يرجى كتابة وصف واضح للمشكلة أو الخدمة المطلوبة' });
      }
      if (address.length < 4) {
        return res.status(400).json({ error: 'يرجى كتابة العنوان التفصيلي لتنفيذ الخدمة' });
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

      if (providerIdInput) {
        const prov = db
          .prepare("SELECT id, display_name_ar, phone, inspection_fee FROM service_providers WHERE id = ? AND approval_status = 'approved'")
          .get(providerIdInput) as
          | { id: string; display_name_ar: string; phone: string; inspection_fee: number }
          | undefined;
        if (!prov) {
          return res.status(400).json({ error: 'مقدم الخدمة المختار غير متاح أو غير معتمد بعد' });
        }
        providerId = prov.id;
        providerName = prov.display_name_ar;
        providerPhone = prov.phone;
        inspectionFee = Number(prov.inspection_fee || 0);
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

      const id = uid('hsr');
      const requestNumber = `SRV-${Math.floor(10000 + Math.random() * 90000)}`;
      const completionOtp = String(Math.floor(1000 + Math.random() * 9000));

      db.prepare(`
        INSERT INTO home_service_requests (
          id, request_number, customer_id, customer_name, customer_phone,
          category_id, category_name_ar, provider_id, provider_name, provider_phone,
          title, description, photos_json, zone_id, address, lat, lng,
          preferred_time, inspection_fee, status, completion_otp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        completionOtp
      );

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
        ['on_the_way', 'in_progress', 'completed'].includes(nextStatus) &&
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
        SET status = ?, quoted_price = ?, final_price = ?, price_status = ?, completion_photos_json = ?, completed_at = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(nextStatus, nextQuoted ?? null, nextFinal ?? null, nextPriceStatus, JSON.stringify(completionPhotos), completedAt ?? null, id);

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

    if (body.provider_id !== undefined) {
      const pid = String(body.provider_id || '').trim();
      if (!pid) {
        nextProviderId = null;
        nextProviderName = null;
        nextProviderPhone = null;
        if (nextStatus === 'assigned') nextStatus = 'pending';
      } else {
        const prov = db
          .prepare("SELECT id, display_name_ar, phone FROM service_providers WHERE id = ? AND approval_status = 'approved'")
          .get(pid) as { id: string; display_name_ar: string; phone: string } | undefined;
        if (!prov) {
          return res.status(400).json({ error: 'مقدم الخدمة المختار غير موجود أو غير معتمد بعد' });
        }
        nextProviderId = prov.id;
        nextProviderName = prov.display_name_ar;
        nextProviderPhone = prov.phone;
        if (nextStatus === 'pending') nextStatus = 'assigned';
      }
    }

    if (!VALID_REQUEST_STATUSES.has(nextStatus)) {
      return res.status(400).json({ error: 'حالة الطلب غير صالحة' });
    }

    db.prepare(`
      UPDATE home_service_requests
      SET provider_id = ?, provider_name = ?, provider_phone = ?, status = ?, admin_notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextProviderId, nextProviderName, nextProviderPhone, nextStatus, nextAdminNotes ?? null, id);

    deps.recordAuditLog?.({
      actor_name: auth.fullName,
      actor_role: auth.role,
      action: 'HOME_SERVICE_REQUEST_ASSIGNED',
      entity_type: 'home_service_requests',
      entity_id: id,
      details: `تحديث إسناد طلب الخدمة #${String(existing.request_number)} — الفني: ${nextProviderName || 'غير مسند'} — الحالة: ${nextStatus}`,
    });

    if (nextProviderId) {
      deps.enqueueSystemPushNotification?.({
        targetApp: 'merchant',
        recipientId: nextProviderId,
        titleAr: `تم إسناد طلب خدمة #${String(existing.request_number)} لك`,
        bodyAr: `${String(existing.category_name_ar)} — ${String(existing.address)}`,
        category: 'operational',
        deepLink: 'service_provider_requests',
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
}
