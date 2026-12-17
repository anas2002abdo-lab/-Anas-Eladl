import crypto from 'crypto';
import type { Request, Response, Express } from 'express';
import { db, uid, recordAuditLog, postDoubleEntryLedger } from './db.ts';
import { assertServiceEnabled } from './serviceControl.ts';
import { requireAuth, optionalAuth, requireRole, ALL_ADMIN_ROLES, validateAuthConfiguration } from './auth.ts';
import {
  extractIdempotencyKey,
  saveIdempotentResponse,
  sendIdempotentReplayIfExists,
} from './idempotency.ts';
import { pruneNotificationsToLimit } from './pushService.ts';
import { notifyCaptainTaskWhatsApp } from './whatsappService.ts';

const MAX_SEATS_PER_CUSTOMER_PER_TRIP = 3;
const MIN_CANCEL_BEFORE_DEPARTURE_HOURS = 3;
const MIN_CANCEL_BEFORE_DEPARTURE_MS = MIN_CANCEL_BEFORE_DEPARTURE_HOURS * 60 * 60 * 1000;

function generateTicketNumber(): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `OTL-TRV-${token}`;
}

function sanitizePaymentProofImage(raw: unknown, maxLen = 6_000_000): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return '';
  if (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed) ||
    /^https?:\/\/[^\s<>"']+$/i.test(trimmed) ||
    /^\/(uploads|assets)\/[^\s<>"']+$/i.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

function getPaymentMethodLabelAr(method: unknown): string {
  const m = String(method || 'cash').trim().toLowerCase();
  if (m === 'vodafone_cash') return 'فودافون كاش';
  if (m === 'instapay') return 'إنستا باي (InstaPay)';
  return 'الدفع عند الوصول (كاش)';
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function signTravelTicketDownload(bookingId: string, expSec: number): string {
  const { accessSecret } = validateAuthConfiguration();
  return crypto
    .createHmac('sha256', accessSecret)
    .update(`travel_ticket:${bookingId}:${expSec}`)
    .digest('base64url');
}

function verifyTravelTicketDownload(bookingId: string, expRaw: unknown, sigRaw: unknown): boolean {
  const expSec = Number(expRaw);
  const sig = String(sigRaw || '').trim();
  if (!Number.isFinite(expSec) || !sig || Math.floor(Date.now() / 1000) > expSec) {
    return false;
  }
  const expected = signTravelTicketDownload(bookingId, expSec);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseDepartureIso(input: unknown, durationMinutesRaw?: unknown): string | null {
  const durationMin = Number(durationMinutesRaw);
  if (Number.isFinite(durationMin) && durationMin >= 5 && durationMin <= 60 * 24 * 30) {
    return new Date(Date.now() + Math.round(durationMin) * 60_000).toISOString();
  }
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function formatDepartureLabel(iso: string | null, fallbackText: string): string {
  if (fallbackText.trim()) return fallbackText.trim();
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
}

function computeRemainingSeconds(departureAt: unknown): number | null {
  const raw = String(departureAt ?? '').trim();
  if (!raw) return null;
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.floor((ts - Date.now()) / 1000));
}

function evaluateCustomerCancelEligibility(departureAt: unknown, bookingStatus: unknown): {
  can_cancel: boolean;
  cancel_deadline_at: string | null;
  remaining_seconds_to_cancel: number | null;
  reason_ar: string;
} {
  const status = String(bookingStatus || 'confirmed').trim().toLowerCase();
  if (status !== 'confirmed') {
    return {
      can_cancel: false,
      cancel_deadline_at: null,
      remaining_seconds_to_cancel: 0,
      reason_ar: status === 'cancelled_by_captain' ? 'تم إلغاء الحجز من قِبل السائق' : 'التذكرة ملغاة بالفعل',
    };
  }
  const raw = String(departureAt ?? '').trim();
  if (!raw) {
    return {
      can_cancel: true,
      cancel_deadline_at: null,
      remaining_seconds_to_cancel: null,
      reason_ar: 'متاح الإلغاء قبل موعد الانطلاق بـ 3 ساعات',
    };
  }
  const depMs = Date.parse(raw);
  if (!Number.isFinite(depMs)) {
    return {
      can_cancel: true,
      cancel_deadline_at: null,
      remaining_seconds_to_cancel: null,
      reason_ar: 'متاح الإلغاء قبل موعد الانطلاق بـ 3 ساعات',
    };
  }
  const deadlineMs = depMs - MIN_CANCEL_BEFORE_DEPARTURE_MS;
  const cancelDeadlineIso = new Date(deadlineMs).toISOString();
  const diffMs = deadlineMs - Date.now();
  if (diffMs <= 0) {
    return {
      can_cancel: false,
      cancel_deadline_at: cancelDeadlineIso,
      remaining_seconds_to_cancel: 0,
      reason_ar: 'لا يمكن إلغاء التذكرة لأن المتبقي على موعد الانطلاق أقل من 3 ساعات',
    };
  }
  return {
    can_cancel: true,
    cancel_deadline_at: cancelDeadlineIso,
    remaining_seconds_to_cancel: Math.floor(diffMs / 1000),
    reason_ar: 'متاح إلغاء التذكرة (قبل موعد الانطلاق بـ 3 ساعات على الأقل)',
  };
}

export function getTravelCommissionRate(): number {
  try {
    const cs = db
      .prepare("SELECT travel_commission_pct FROM commission_settings WHERE id = 'default'")
      .get() as { travel_commission_pct?: number } | undefined;
    if (cs && Number.isFinite(Number(cs.travel_commission_pct))) {
      return Math.max(0, Math.min(100, Number(cs.travel_commission_pct)));
    }
    const rule = db
      .prepare("SELECT commission_rate FROM pricing_rules WHERE id = 'pr_travel' OR service_type = 'travel' ORDER BY updated_at DESC LIMIT 1")
      .get() as { commission_rate?: number } | undefined;
    if (rule && Number.isFinite(Number(rule.commission_rate))) {
      return Math.max(0, Math.min(100, Number(rule.commission_rate)));
    }
    const fmRow = db
      .prepare("SELECT config_json FROM financial_model_settings WHERE id = 'default'")
      .get() as { config_json?: string } | undefined;
    if (fmRow?.config_json) {
      const parsed = JSON.parse(fmRow.config_json) as { travel_commission_pct?: number };
      if (Number.isFinite(Number(parsed.travel_commission_pct))) {
        return Math.max(0, Math.min(100, Number(parsed.travel_commission_pct)));
      }
    }
  } catch {
    // ignore if tables not initialized yet
  }
  return 10;
}

export function setTravelCommissionRate(
  rawRate: number,
  actor?: { name?: string; role?: string; reason?: string }
): number {
  const rate = Math.max(0, Math.min(100, Number(Number(rawRate).toFixed(2))));
  const captainShare = Math.max(0, Number((100 - rate).toFixed(2)));

  try {
    db.prepare(`
      UPDATE commission_settings
      SET travel_commission_pct = ?, updated_by = ?, updated_at = datetime('now')
      WHERE id = 'default'
    `).run(rate, actor?.name || 'admin');
  } catch {
    // ignore if commission_settings not initialized yet
  }

  const existingRule = db
    .prepare("SELECT id FROM pricing_rules WHERE id = 'pr_travel' OR service_type = 'travel' LIMIT 1")
    .get() as { id?: string } | undefined;

  if (existingRule?.id) {
    db.prepare(`
      UPDATE pricing_rules
      SET commission_rate = ?, captain_delivery_share_pct = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(rate, captainShare, existingRule.id);
  } else {
    db.prepare(`
      INSERT OR REPLACE INTO pricing_rules (
        id, rule_code, title_ar, title_en, service_type, vehicle_type, base_fee, base_distance_km,
        per_km_rate, per_min_waiting_rate, waiting_grace_min, min_fare, express_fee, peak_multiplier,
        cancellation_fee, commission_rate, captain_delivery_share_pct, min_commission, max_commission, is_active
      ) VALUES (
        'pr_travel', 'travel_intercity', 'عمولة حجز السفر بين المحافظات (خاص وعام)',
        'Intercity Travel Booking Commission', 'travel', 'car', 0, 0, 0, 0, 0, 0, 0, 1.0, 0, ?, ?, 0, 1000, 1
      )
    `).run(rate, captainShare);
  }

  try {
    const fmRow = db
      .prepare("SELECT config_json FROM financial_model_settings WHERE id = 'default'")
      .get() as { config_json?: string } | undefined;
    if (fmRow?.config_json) {
      const parsed = JSON.parse(fmRow.config_json);
      parsed.travel_commission_pct = rate;
      db.prepare("UPDATE financial_model_settings SET config_json = ?, updated_at = datetime('now') WHERE id = 'default'").run(
        JSON.stringify(parsed)
      );
    }
  } catch {
    // ignore if financial_model_settings not ready
  }

  try {
    recordAuditLog({
      actor_name: actor?.name || 'مسؤول المنصة',
      actor_role: actor?.role || 'super_admin',
      action: 'TRAVEL_COMMISSION_UPDATED',
      entity_type: 'pricing_rules',
      entity_id: 'pr_travel',
      reason: actor?.reason || 'تعديل نسبة عمولة المنصة على حجز السفر من لوحة التحكم',
      details: `تحديث نسبة عمولة المنصة لخدمة حجز السفر إلى ${rate}% (صافي حصة الكابتن ${captainShare}%)`,
    });
  } catch {
    // ignore audit log errors
  }

  return rate;
}

export function expireElapsedTravelTrips(): void {
  const nowIso = new Date().toISOString();
  try {
    db.prepare(`
      UPDATE travel_trips
      SET status = 'expired', ended_reason = 'expired'
      WHERE status = 'active'
        AND departure_at IS NOT NULL
        AND departure_at != ''
        AND departure_at <= ?
    `).run(nowIso);

    db.prepare(`
      UPDATE travel_trips
      SET status = 'full', ended_reason = 'full'
      WHERE status = 'active'
        AND available_seats <= 0
    `).run();
  } catch {
    // ignore if table not initialized yet
  }
}

export function initTravelSchema(): void {
  const capCols = db.prepare("PRAGMA table_info('captains')").all() as Array<{ name: string }>;
  const hasPrivate = capCols.some((c) => c.name === 'can_publish_private_travel');
  const hasPublic = capCols.some((c) => c.name === 'can_publish_public_travel');

  if (!hasPrivate) {
    db.exec("ALTER TABLE captains ADD COLUMN can_publish_private_travel INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasPublic) {
    db.exec("ALTER TABLE captains ADD COLUMN can_publish_public_travel INTEGER NOT NULL DEFAULT 0");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS travel_trips (
      id TEXT PRIMARY KEY,
      captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
      travel_type TEXT NOT NULL CHECK(travel_type IN ('private', 'public')),
      from_city TEXT NOT NULL,
      to_city TEXT NOT NULL,
      pickup_location TEXT NOT NULL DEFAULT '',
      departure_time TEXT NOT NULL,
      departure_at TEXT,
      price REAL NOT NULL,
      available_seats INTEGER NOT NULL DEFAULT 4,
      total_seats INTEGER NOT NULL DEFAULT 4,
      car_model TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      ended_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS travel_bookings (
      id TEXT PRIMARY KEY,
      ticket_number TEXT NOT NULL DEFAULT '',
      travel_trip_id TEXT NOT NULL REFERENCES travel_trips(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      seats_booked INTEGER NOT NULL DEFAULT 1,
      total_price REAL NOT NULL,
      commission_rate REAL NOT NULL DEFAULT 10,
      commission_amount REAL NOT NULL DEFAULT 0,
      captain_net_amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      payment_status TEXT NOT NULL DEFAULT 'pending',
      payment_proof_image_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'confirmed',
      cancelled_by TEXT NOT NULL DEFAULT '',
      cancel_reason TEXT NOT NULL DEFAULT '',
      cancelled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_travel_trips_type_status ON travel_trips(travel_type, status);
    CREATE INDEX IF NOT EXISTS idx_travel_bookings_customer ON travel_bookings(customer_id);
    CREATE INDEX IF NOT EXISTS idx_travel_bookings_trip ON travel_bookings(travel_trip_id);
  `);

  // Backward-compatible migrations for existing SQLite databases
  const tripCols = db.prepare("PRAGMA table_info('travel_trips')").all() as Array<{ name: string }>;
  if (!tripCols.some((c) => c.name === 'pickup_location')) {
    db.exec("ALTER TABLE travel_trips ADD COLUMN pickup_location TEXT NOT NULL DEFAULT ''");
  }
  if (!tripCols.some((c) => c.name === 'departure_at')) {
    db.exec("ALTER TABLE travel_trips ADD COLUMN departure_at TEXT");
  }
  if (!tripCols.some((c) => c.name === 'ended_reason')) {
    db.exec("ALTER TABLE travel_trips ADD COLUMN ended_reason TEXT NOT NULL DEFAULT ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_travel_trips_departure_at ON travel_trips(departure_at)');

  const bookingCols = db.prepare("PRAGMA table_info('travel_bookings')").all() as Array<{ name: string }>;
  const ensureBookingCol = (colName: string, ddl: string) => {
    if (!bookingCols.some((c) => c.name === colName)) {
      db.exec(`ALTER TABLE travel_bookings ADD COLUMN ${ddl}`);
    }
  };
  ensureBookingCol('ticket_number', "ticket_number TEXT NOT NULL DEFAULT ''");
  ensureBookingCol('customer_name', "customer_name TEXT NOT NULL DEFAULT ''");
  ensureBookingCol('customer_phone', "customer_phone TEXT NOT NULL DEFAULT ''");
  ensureBookingCol('commission_rate', 'commission_rate REAL NOT NULL DEFAULT 10');
  ensureBookingCol('commission_amount', 'commission_amount REAL NOT NULL DEFAULT 0');
  ensureBookingCol('captain_net_amount', 'captain_net_amount REAL NOT NULL DEFAULT 0');
  ensureBookingCol('payment_method', "payment_method TEXT NOT NULL DEFAULT 'cash'");
  ensureBookingCol('payment_status', "payment_status TEXT NOT NULL DEFAULT 'pending'");
  ensureBookingCol('payment_proof_image_url', "payment_proof_image_url TEXT NOT NULL DEFAULT ''");
  ensureBookingCol('cancelled_by', "cancelled_by TEXT NOT NULL DEFAULT ''");
  ensureBookingCol('cancel_reason', "cancel_reason TEXT NOT NULL DEFAULT ''");
  ensureBookingCol('cancelled_at', 'cancelled_at TEXT');

  // Ensure pr_travel rule exists in pricing_rules so it is always editable in the dashboard
  try {
    db.prepare(`
      INSERT OR IGNORE INTO pricing_rules (
        id, rule_code, title_ar, title_en, service_type, vehicle_type, base_fee, base_distance_km,
        per_km_rate, per_min_waiting_rate, waiting_grace_min, min_fare, express_fee, peak_multiplier,
        cancellation_fee, commission_rate, captain_delivery_share_pct, min_commission, max_commission, is_active
      ) VALUES (
        'pr_travel', 'travel_intercity', 'عمولة حجز السفر بين المحافظات (خاص وعام)',
        'Intercity Travel Booking Commission', 'travel', 'car', 0, 0, 0, 0, 0, 0, 0, 1.0, 0, 10, 90, 0, 1000, 1
      )
    `).run();
  } catch {
    // ignore if pricing_rules table not initialized yet
  }
}

export function registerTravelRoutes(app: Express): void {
  initTravelSchema();

  // 0. Public & Admin Travel Commission & Cancellation Policy Settings
  app.get('/api/travel-settings', (_req: Request, res: Response) => {
    try {
      const rate = getTravelCommissionRate();
      res.json({
        ok: true,
        commission_rate: rate,
        captain_share_pct: Math.max(0, Number((100 - rate).toFixed(2))),
        cancel_before_departure_hours: MIN_CANCEL_BEFORE_DEPARTURE_HOURS,
        max_seats_per_booking: MAX_SEATS_PER_CUSTOMER_PER_TRIP,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب إعدادات حجز السفر' });
    }
  });

  const handleUpdateTravelSettings = (req: Request, res: Response) => {
    try {
      const rawRate = Number(req.body?.commission_rate ?? req.body?.travel_commission_pct);
      if (!Number.isFinite(rawRate) || rawRate < 0 || rawRate > 100) {
        return res.status(400).json({ error: 'يرجى إدخال نسبة عمولة صحيحة بين 0% و 100%' });
      }
      const updatedRate = setTravelCommissionRate(rawRate, {
        name: req.auth?.fullName,
        role: req.auth?.role,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
      });
      res.json({
        ok: true,
        commission_rate: updatedRate,
        captain_share_pct: Math.max(0, Number((100 - updatedRate).toFixed(2))),
        cancel_before_departure_hours: MIN_CANCEL_BEFORE_DEPARTURE_HOURS,
        max_seats_per_booking: MAX_SEATS_PER_CUSTOMER_PER_TRIP,
        message: `تم تحديث نسبة عمولة المنصة على حجز السفر إلى ${updatedRate}% بنجاح`,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث نسبة عمولة السفر' });
    }
  };

  app.put('/api/admin/travel-settings', requireAuth, requireRole(...ALL_ADMIN_ROLES), handleUpdateTravelSettings);
  app.patch('/api/admin/travel-settings', requireAuth, requireRole(...ALL_ADMIN_ROLES), handleUpdateTravelSettings);

  // 1. List active, unexpired, available travel trips (for customers & guests)
  app.get('/api/travel-trips', (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const auth = optionalAuth(req);
      const travelType = String(req.query.travel_type || '').trim().toLowerCase();
      const fromCity = String(req.query.from || '').trim();
      const toCity = String(req.query.to || '').trim();
      const nowIso = new Date().toISOString();
      const commissionRate = getTravelCommissionRate();

      const clauses = [
        "t.status = 'active'",
        't.available_seats > 0',
        "(t.departure_at IS NULL OR t.departure_at = '' OR t.departure_at > ?)",
      ];
      const params: unknown[] = [nowIso];

      if (travelType === 'private' || travelType === 'public') {
        clauses.push('t.travel_type = ?');
        params.push(travelType);
      }
      if (fromCity) {
        clauses.push('(LOWER(t.from_city) LIKE LOWER(?) OR LOWER(t.pickup_location) LIKE LOWER(?))');
        params.push(`%${fromCity}%`, `%${fromCity}%`);
      }
      if (toCity) {
        clauses.push('LOWER(t.to_city) LIKE LOWER(?)');
        params.push(`%${toCity}%`);
      }

      const where = `WHERE ${clauses.join(' AND ')}`;
      const rows = db
        .prepare(`
          SELECT t.*, c.full_name as captain_name, c.phone as captain_phone, c.rating_avg as captain_rating, c.vehicle_type, c.vehicle_model, c.plate_number, c.avatar_url as captain_avatar
          FROM travel_trips t
          JOIN captains c ON c.id = t.captain_id
          ${where}
          ORDER BY COALESCE(NULLIF(t.departure_at, ''), t.departure_time) ASC
          LIMIT 100
        `)
        .all(...params) as Array<Record<string, any>>;

      res.json({
        ok: true,
        max_seats_per_booking: MAX_SEATS_PER_CUSTOMER_PER_TRIP,
        cancel_before_departure_hours: MIN_CANCEL_BEFORE_DEPARTURE_HOURS,
        platform_commission_rate: commissionRate,
        travel_trips: rows.map((r) => {
          const safePhone = auth ? r.captain_phone : null;
          const totalSeats = Number(r.total_seats || 0);
          const availSeats = Number(r.available_seats || 0);
          return {
            ...r,
            pickup_location: String(r.pickup_location || r.from_city || ''),
            departure_at: r.departure_at || null,
            remaining_seconds: computeRemainingSeconds(r.departure_at),
            price: Number(r.price || 0),
            available_seats: availSeats,
            total_seats: totalSeats,
            booked_seats: Math.max(0, totalSeats - availSeats),
            max_bookable_seats: Math.min(MAX_SEATS_PER_CUSTOMER_PER_TRIP, Math.max(0, availSeats)),
            captain_phone: safePhone,
            car_model: String(r.car_model || r.vehicle_model || ''),
            captain: {
              id: r.captain_id,
              name: r.captain_name,
              phone: safePhone,
              rating: Number(r.captain_rating || 5.0),
              vehicle_type: r.vehicle_type,
              vehicle_model: r.vehicle_model,
              plate_number: r.plate_number,
              avatar_url: r.captain_avatar,
            },
          };
        }),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب رحلات السفر' });
    }
  });

  // 2. Captain publishes/announces a timed travel trip
  app.post('/api/captain/travel-trips', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const captainId = req.auth!.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const travelType = String(body.travel_type || 'public').trim().toLowerCase();
      const fromCity = String(body.from_city || '').trim();
      const toCity = String(body.to_city || '').trim();
      const pickupLocation = String(body.pickup_location || '').trim();
      const rawDepartureTime = String(body.departure_time || '').trim();
      const departureAt = parseDepartureIso(body.departure_at ?? body.departure_time, body.duration_minutes);
      const price = Number(body.price || 0);
      const totalSeats = Math.trunc(Number(body.total_seats || 4));
      const carModel = String(body.car_model || '').trim();
      const notes = String(body.notes || '').trim();

      if (!fromCity || !toCity) {
        return res.status(400).json({ error: 'يرجى تحديد مدينة الانطلاق ومدينة الوصول' });
      }
      if (!pickupLocation) {
        return res.status(400).json({ error: 'يرجى تحديد مكان التواجد ونقطة التجمع للركاب' });
      }
      if (!departureAt && !rawDepartureTime) {
        return res.status(400).json({ error: 'يرجى تحديد موعد انطلاق الرحلة (موعد انتهاء الإعلان)' });
      }
      if (departureAt && Date.parse(departureAt) <= Date.now() + 60_000) {
        return res.status(400).json({ error: 'يجب أن يكون موعد الانطلاق في وقت قادم (بعد دقيقة على الأقل من الآن)' });
      }
      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({ error: 'يرجى إدخال أجرة صحيحة للفرد' });
      }
      if (!Number.isInteger(totalSeats) || totalSeats < 1 || totalSeats > 50) {
        return res.status(400).json({ error: 'يرجى إدخال عدد مقاعد متاحة صحيح (من 1 إلى 50)' });
      }
      if (travelType !== 'private' && travelType !== 'public') {
        return res.status(400).json({ error: 'نوع رحلة السفر غير صالح (يجب أن يكون خاص أو عام)' });
      }

      const captain = db.prepare('SELECT * FROM captains WHERE id = ?').get(captainId) as Record<string, any> | undefined;
      if (!captain) {
        return res.status(404).json({ error: 'بيانات الطيار غير موجودة' });
      }

      const canPrivate = Number(captain.can_publish_private_travel || 0) === 1;
      const canPublic = Number(captain.can_publish_public_travel || 0) === 1;

      if (travelType === 'private' && !canPrivate) {
        return res.status(403).json({ error: 'حسابك غير مصرح له بنشر رحلات سفر خاصة. يرجى مراجعة الإدارة.' });
      }
      if (travelType === 'public' && !canPublic) {
        return res.status(403).json({ error: 'حسابك غير مصرح له بنشر رحلات سفر عامة. يرجى مراجعة الإدارة.' });
      }

      const departureLabel = formatDepartureLabel(departureAt, rawDepartureTime);
      const tripId = uid('trv');
      db.prepare(`
        INSERT INTO travel_trips (
          id, captain_id, travel_type, from_city, to_city, pickup_location,
          departure_time, departure_at, price, available_seats, total_seats,
          car_model, notes, status, ended_reason
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '')
      `).run(
        tripId,
        captainId,
        travelType,
        fromCity,
        toCity,
        pickupLocation,
        departureLabel,
        departureAt,
        price,
        totalSeats,
        totalSeats,
        carModel || captain.vehicle_model || '',
        notes
      );

      const created = db.prepare('SELECT * FROM travel_trips WHERE id = ?').get(tripId) as Record<string, any>;
      res.status(201).json({
        ok: true,
        message: 'تم نشر إعلان السفر بنجاح وسيتم إغلاقه تلقائيًا عند موعد الانطلاق أو اكتمال المقاعد',
        travel_trip: {
          ...created,
          remaining_seconds: computeRemainingSeconds(created?.departure_at),
          booked_seats: 0,
          bookings: [],
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر نشر إعلان السفر' });
    }
  });

  // 3. Captain lists own travel trips + booked passengers + permissions + commission summary
  app.get('/api/captain/travel-trips', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const captainId = req.auth!.id;
      const commissionRate = getTravelCommissionRate();
      const captain = db
        .prepare('SELECT id, full_name, vehicle_model, plate_number, can_publish_private_travel, can_publish_public_travel FROM captains WHERE id = ?')
        .get(captainId) as Record<string, any> | undefined;

      const trips = db
        .prepare('SELECT * FROM travel_trips WHERE captain_id = ? ORDER BY created_at DESC LIMIT 60')
        .all(captainId) as Array<Record<string, any>>;

      const tripIds = trips.map((t) => String(t.id));
      const bookingsByTrip = new Map<string, Array<Record<string, any>>>();
      if (tripIds.length > 0) {
        const placeholders = tripIds.map(() => '?').join(',');
        const bookingRows = db
          .prepare(`
            SELECT b.*,
              COALESCE(NULLIF(b.customer_name, ''), cu.full_name, 'عميل اطلبها') as passenger_name,
              COALESCE(NULLIF(b.customer_phone, ''), cu.phone, '') as passenger_phone
            FROM travel_bookings b
            LEFT JOIN customers cu ON cu.id = b.customer_id
            WHERE b.travel_trip_id IN (${placeholders})
            ORDER BY CASE WHEN b.status = 'confirmed' THEN 0 ELSE 1 END, b.created_at DESC
          `)
          .all(...tripIds) as Array<Record<string, any>>;

        for (const row of bookingRows) {
          const tid = String(row.travel_trip_id);
          const list = bookingsByTrip.get(tid) || [];
          const totalPrice = Number(row.total_price || 0);
          const commRate = Number(row.commission_rate ?? commissionRate);
          const commAmt = Number(row.commission_amount ?? ((totalPrice * commRate) / 100).toFixed(2));
          const netAmt = Number(row.captain_net_amount ?? Math.max(0, totalPrice - commAmt).toFixed(2));
          list.push({
            id: row.id,
            ticket_number: row.ticket_number || `OTL-TRV-${String(row.id).slice(-6).toUpperCase()}`,
            travel_trip_id: tid,
            customer_id: row.customer_id,
            customer_name: row.passenger_name,
            customer_phone: row.passenger_phone,
            seats_booked: Number(row.seats_booked || 1),
            total_price: totalPrice,
            commission_rate: commRate,
            commission_amount: commAmt,
            captain_net_amount: netAmt,
            payment_method: String(row.payment_method || 'cash'),
            payment_method_label_ar: getPaymentMethodLabelAr(row.payment_method),
            payment_status: String(row.payment_status || 'pending'),
            payment_proof_image_url: String(row.payment_proof_image_url || ''),
            status: row.status,
            cancelled_by: row.cancelled_by || '',
            cancel_reason: row.cancel_reason || '',
            cancelled_at: row.cancelled_at || null,
            created_at: row.created_at,
          });
          bookingsByTrip.set(tid, list);
        }
      }

      res.json({
        ok: true,
        platform_commission_rate: commissionRate,
        permissions: {
          can_publish_private_travel: Boolean(Number(captain?.can_publish_private_travel || 0)),
          can_publish_public_travel: Boolean(Number(captain?.can_publish_public_travel || 0)),
        },
        travel_trips: trips.map((t) => {
          const totalSeats = Number(t.total_seats || 0);
          const availSeats = Number(t.available_seats || 0);
          const allBookings = bookingsByTrip.get(String(t.id)) || [];
          const confirmedBookings = allBookings.filter((b) => b.status === 'confirmed');
          const grossRev = confirmedBookings.reduce((acc, b) => acc + Number(b.total_price || 0), 0);
          const commTotal = confirmedBookings.reduce((acc, b) => acc + Number(b.commission_amount || 0), 0);
          const captainNetTotal = confirmedBookings.reduce((acc, b) => acc + Number(b.captain_net_amount || 0), 0);
          return {
            ...t,
            pickup_location: String(t.pickup_location || t.from_city || ''),
            price: Number(t.price || 0),
            total_seats: totalSeats,
            available_seats: availSeats,
            booked_seats: Math.max(0, totalSeats - availSeats),
            remaining_seconds: t.status === 'active' ? computeRemainingSeconds(t.departure_at) : 0,
            platform_commission_rate: commissionRate,
            total_gross_revenue: Number(grossRev.toFixed(2)),
            total_platform_commission: Number(commTotal.toFixed(2)),
            total_captain_net: Number(captainNetTotal.toFixed(2)),
            bookings: allBookings,
          };
        }),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب إعلانات السفر' });
    }
  });

  // 4. Captain updates / ends a travel announcement early
  app.patch('/api/captain/travel-trips/:id/status', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const captainId = req.auth!.id;
      const tripId = req.params.id;
      const requestedStatus = String(req.body?.status || '').trim().toLowerCase();

      if (!['active', 'completed', 'cancelled', 'ended'].includes(requestedStatus)) {
        return res.status(400).json({ error: 'حالة الإعلان غير صالحة' });
      }

      const trip = db
        .prepare('SELECT * FROM travel_trips WHERE id = ? AND captain_id = ?')
        .get(tripId, captainId) as Record<string, any> | undefined;
      if (!trip) {
        return res.status(404).json({ error: 'إعلان السفر غير موجود أو لا تملك صلاحية تعديله' });
      }

      const finalStatus = requestedStatus === 'ended' ? 'ended' : requestedStatus;
      const endedReason =
        finalStatus === 'ended' || finalStatus === 'cancelled' || finalStatus === 'completed'
          ? 'ended_by_captain'
          : '';

      db.prepare('UPDATE travel_trips SET status = ?, ended_reason = ? WHERE id = ?').run(
        finalStatus,
        endedReason,
        tripId
      );

      const updated = db.prepare('SELECT * FROM travel_trips WHERE id = ?').get(tripId);
      res.json({
        ok: true,
        travel_trip: updated,
        message:
          finalStatus === 'ended' || finalStatus === 'cancelled'
            ? 'تم إنهاء إعلان السفر وإيقاف استقبال حجوزات جديدة بنجاح'
            : 'تم تحديث حالة إعلان السفر بنجاح',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة إعلان السفر' });
    }
  });

  // 4b. Captain removes / cancels a passenger booking from the bus / trip
  const handleCaptainRemoveBooking = (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const actorId = req.auth!.id;
      const actorRole = req.auth!.role;
      const bookingId = String(req.params.bookingId || req.params.id || '').trim();
      const cancelReason = String(req.body?.reason || 'تم إلغاء الحجز ومسح الراكب من الرحلة بواسطة السائق').trim();

      if (!bookingId) {
        return res.status(400).json({ error: 'معرف الحجز مطلوب' });
      }

      const row = db
        .prepare(`
          SELECT b.*, t.captain_id, t.from_city, t.to_city, t.departure_time, t.departure_at, t.total_seats, t.status as trip_status
          FROM travel_bookings b
          JOIN travel_trips t ON t.id = b.travel_trip_id
          WHERE b.id = ?
        `)
        .get(bookingId) as Record<string, any> | undefined;

      if (!row) {
        return res.status(404).json({ error: 'حجز الراكب غير موجود' });
      }

      if (actorRole === 'captain' && String(row.captain_id) !== actorId) {
        return res.status(403).json({ error: 'لا تملك صلاحية إلغاء حجز راكب في رحلة لا تخصك' });
      }

      if (String(row.status) !== 'confirmed') {
        return res.status(400).json({ error: 'هذا الحجز ملغي أو تم مسحه بالفعل' });
      }

      const seatsToRestore = Math.max(1, Number(row.seats_booked || 1));
      const nowIso = new Date().toISOString();
      const tripId = String(row.travel_trip_id);
      const commAmt = Number(row.commission_amount || 0);

      db.transaction(() => {
        db.prepare(`
          UPDATE travel_bookings
          SET status = 'cancelled_by_captain',
              cancelled_by = 'captain',
              cancel_reason = ?,
              cancelled_at = ?
          WHERE id = ?
        `).run(cancelReason, nowIso, bookingId);

        db.prepare(`
          UPDATE travel_trips
          SET available_seats = MIN(total_seats, available_seats + ?),
              status = CASE
                WHEN status = 'full' AND (departure_at IS NULL OR departure_at = '' OR departure_at > ?) THEN 'active'
                ELSE status
              END,
              ended_reason = CASE
                WHEN status = 'full' AND (departure_at IS NULL OR departure_at = '' OR departure_at > ?) THEN ''
                ELSE ended_reason
              END
          WHERE id = ?
        `).run(seatsToRestore, nowIso, nowIso, tripId);

        if (commAmt > 0) {
          try {
            postDoubleEntryLedger({
              idempotency_base: `travel_booking_comm_rev_${bookingId}`,
              reference_type: 'travel_booking_reversal',
              reference_id: bookingId,
              description_ar: `عكس عمولة تذكرة سفر ملغاة من السائق #${String(row.ticket_number || bookingId)}`,
              debit_account_code: 'PLATFORM_REVENUE_TRAVEL',
              debit_account_type: 'platform_revenue',
              credit_account_code: `CASH_CAPTAIN_${String(row.captain_id)}`,
              credit_account_type: 'cash_clearing',
              amount: commAmt,
            });
          } catch {
            // ignore duplicate or zero ledger reversal
          }
        }

        try {
          db.prepare(`
            INSERT INTO notifications (
              id, target_app, target_zone, recipient_id, category,
              title_ar, body_ar, deep_link, fcm_topic, audience_count, is_read, sent_by
            ) VALUES (?, 'customer', 'all', ?, 'operational', ?, ?, '/rides/travel', 'customer_all', 1, 0, ?)
          `).run(
            uid('ntf'),
            String(row.customer_id),
            'تم إلغاء حجز رحلة السفر من قِبل السائق',
            `قام السائق بإلغاء حجزك (${row.ticket_number || ''}) على رحلة ${row.from_city} ← ${row.to_city}. السبب: ${cancelReason}`,
            req.auth?.fullName || 'سائق اطلبها'
          );
          pruneNotificationsToLimit();
        } catch {
          // ignore notification table error
        }
      })();

      res.json({
        ok: true,
        booking_id: bookingId,
        restored_seats: seatsToRestore,
        message: 'تم إلغاء حجز الراكب ومسحه من الباص/الرحلة وإعادة المقاعد المتاحة بنجاح',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إلغاء حجز الراكب' });
    }
  };

  app.post(
    '/api/captain/travel-trips/:tripId/bookings/:bookingId/remove',
    requireAuth,
    requireRole('captain', ...ALL_ADMIN_ROLES),
    handleCaptainRemoveBooking
  );
  app.post(
    '/api/captain/travel-bookings/:bookingId/cancel',
    requireAuth,
    requireRole('captain', ...ALL_ADMIN_ROLES),
    handleCaptainRemoveBooking
  );
  app.delete(
    '/api/captain/travel-bookings/:bookingId',
    requireAuth,
    requireRole('captain', ...ALL_ADMIN_ROLES),
    handleCaptainRemoveBooking
  );

  // 5. Customer books seats on a travel trip (max 3 seats per customer per trip) with payment methods (cash, instapay, vodafone_cash)
  app.post('/api/travel-trips/:id/book', requireAuth, requireRole('customer', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      if (!assertServiceEnabled(res, 'travel')) return;
      expireElapsedTravelTrips();
      const customerId = req.auth!.id;
      const tripId = req.params.id;
      const idempotencyKey = extractIdempotencyKey(req);
      const idempotencyScope = `POST:/api/travel-trips/${tripId}/book`;
      if (sendIdempotentReplayIfExists(req, res, idempotencyScope, customerId)) return;
      const rawSeats = Number(req.body?.seats_booked ?? 1);
      if (!Number.isInteger(rawSeats) || rawSeats < 1 || rawSeats > MAX_SEATS_PER_CUSTOMER_PER_TRIP) {
        return res.status(400).json({
          error: `يمكنك الحجز لـ 1 حتى ${MAX_SEATS_PER_CUSTOMER_PER_TRIP} أفراد كحد أقصى فقط`,
        });
      }
      const seatsRequested = rawSeats;

      const rawPaymentMethod = String(req.body?.payment_method || 'cash').trim().toLowerCase();
      const paymentMethod =
        rawPaymentMethod === 'vodafone_cash'
          ? 'vodafone_cash'
          : rawPaymentMethod === 'instapay'
            ? 'instapay'
            : 'cash';
      const paymentProofUrl = sanitizePaymentProofImage(req.body?.payment_proof_image_url);

      if ((paymentMethod === 'vodafone_cash' || paymentMethod === 'instapay') && !paymentProofUrl) {
        return res.status(400).json({
          error:
            paymentMethod === 'vodafone_cash'
              ? 'يجب إرفاق صورة إيصال تحويل فودافون كاش أولاً قبل تأكيد حجز التذكرة'
              : 'يجب إرفاق صورة إيصال تحويل إنستا باي أولاً قبل تأكيد حجز التذكرة',
        });
      }

      const paymentStatus =
        paymentMethod === 'vodafone_cash' || paymentMethod === 'instapay' ? 'paid_review' : 'pending';

      const trip = db
        .prepare(`
          SELECT t.*, c.full_name as captain_name, c.phone as captain_phone, c.vehicle_type, c.vehicle_model, c.plate_number
          FROM travel_trips t
          JOIN captains c ON c.id = t.captain_id
          WHERE t.id = ?
        `)
        .get(tripId) as Record<string, any> | undefined;

      if (!trip) {
        return res.status(404).json({ error: 'رحلة السفر غير موجودة' });
      }
      if (trip.status !== 'active') {
        const msg =
          trip.status === 'full'
            ? 'اكتمل عدد الركاب المحدد لهذه الرحلة وانتهى الإعلان'
            : trip.status === 'expired'
              ? 'انتهى موعد انطلاق هذه الرحلة ولم يعد الحجز متاحًا'
              : 'تم إنهاء إعلان هذه الرحلة من قِبل السائق';
        return res.status(409).json({ error: msg });
      }
      if (trip.departure_at && Date.parse(String(trip.departure_at)) <= Date.now()) {
        db.prepare("UPDATE travel_trips SET status = 'expired', ended_reason = 'expired' WHERE id = ?").run(tripId);
        return res.status(409).json({ error: 'انتهى موعد انطلاق هذه الرحلة ولم يعد الحجز متاحًا' });
      }

      // Enforce total cap of 3 confirmed seats per customer on the same trip
      const existingSeatsRow = db
        .prepare(`
          SELECT COALESCE(SUM(seats_booked), 0) as total
          FROM travel_bookings
          WHERE travel_trip_id = ? AND customer_id = ? AND status = 'confirmed'
        `)
        .get(tripId, customerId) as { total?: number } | undefined;
      const alreadyBooked = Number(existingSeatsRow?.total || 0);
      if (alreadyBooked + seatsRequested > MAX_SEATS_PER_CUSTOMER_PER_TRIP) {
        const remainingAllowed = Math.max(0, MAX_SEATS_PER_CUSTOMER_PER_TRIP - alreadyBooked);
        return res.status(400).json({
          error:
            remainingAllowed > 0
              ? `لقد حجزت ${alreadyBooked} مقعدًا بالفعل في هذه الرحلة، ويمكنك حجز ${remainingAllowed} مقعدًا إضافيًا فقط (الحد الأقصى 3 أفراد)`
              : 'لقد وصلت للحد الأقصى المسموح به للحجز في هذه الرحلة (3 أفراد كحد أقصى)',
        });
      }

      const customerRow = db
        .prepare('SELECT id, full_name, phone FROM customers WHERE id = ?')
        .get(customerId) as Record<string, any> | undefined;
      const customerName = String(customerRow?.full_name || req.auth!.fullName || 'عميل اطلبها');
      const customerPhone = String(customerRow?.phone || '');

      const totalPrice = Number((Number(trip.price) * seatsRequested).toFixed(2));
      const commissionRate = getTravelCommissionRate();
      const commissionAmount = Number(((totalPrice * commissionRate) / 100).toFixed(2));
      const captainNetAmount = Number(Math.max(0, totalPrice - commissionAmount).toFixed(2));
      const bookingId = uid('tbk');
      const ticketNumber = generateTicketNumber();

      const booked = db.transaction(() => {
        const deduct = db.prepare(`
          UPDATE travel_trips
          SET available_seats = available_seats - ?,
              status = CASE WHEN available_seats - ? <= 0 THEN 'full' ELSE status END,
              ended_reason = CASE WHEN available_seats - ? <= 0 THEN 'full' ELSE ended_reason END
          WHERE id = ? AND status = 'active' AND available_seats >= ?
        `).run(seatsRequested, seatsRequested, seatsRequested, tripId, seatsRequested);

        if (deduct.changes === 0) {
          return false;
        }

        db.prepare(`
          INSERT INTO travel_bookings (
            id, ticket_number, travel_trip_id, customer_id, customer_name, customer_phone,
            seats_booked, total_price, commission_rate, commission_amount, captain_net_amount,
            payment_method, payment_status, payment_proof_image_url, status
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')
        `).run(
          bookingId,
          ticketNumber,
          tripId,
          customerId,
          customerName,
          customerPhone,
          seatsRequested,
          totalPrice,
          commissionRate,
          commissionAmount,
          captainNetAmount,
          paymentMethod,
          paymentStatus,
          paymentProofUrl
        );

        if (commissionAmount > 0) {
          try {
            postDoubleEntryLedger({
              idempotency_base: `travel_booking_comm_${bookingId}`,
              reference_type: 'travel_booking',
              reference_id: bookingId,
              description_ar: `عمولة حجز تذكرة سفر #${ticketNumber} (${trip.from_city} ← ${trip.to_city} · ${commissionRate}%)`,
              debit_account_code: `CASH_CAPTAIN_${String(trip.captain_id)}`,
              debit_account_type: 'cash_clearing',
              credit_account_code: 'PLATFORM_REVENUE_TRAVEL',
              credit_account_type: 'platform_revenue',
              amount: commissionAmount,
            });
          } catch {
            // ignore duplicate ledger entry
          }
        }

        try {
          db.prepare(`
            INSERT INTO notifications (
              id, target_app, target_zone, recipient_id, category,
              title_ar, body_ar, deep_link, fcm_topic, audience_count, is_read, sent_by
            ) VALUES (?, 'captain', 'all', ?, 'operational', ?, ?, '/captain/travel', 'captain_all', 1, 0, ?)
          `).run(
            uid('ntf'),
            String(trip.captain_id),
            'حجز مقعد سفر جديد في رحلتك',
            `قام ${customerName} بحجز ${seatsRequested} فرد على رحلة ${trip.from_city} ← ${trip.to_city} (${getPaymentMethodLabelAr(paymentMethod)}) — رقم التذكرة: ${ticketNumber}`,
            customerName
          );
          pruneNotificationsToLimit();
        } catch {
          // ignore notification error
        }

        return true;
      })();

      if (!booked) {
        return res.status(409).json({ error: 'عدد المقاعد المتاحة لا يكفي لحجزك أو اكتمل عدد الركاب للتو' });
      }

      if (trip.captain_id) {
        notifyCaptainTaskWhatsApp({
          captainId: String(trip.captain_id),
          eventType: 'travel_booking_captain',
          referenceType: 'travel_booking',
          referenceId: bookingId,
          referenceNumber: ticketNumber,
          serviceNameAr: `حجز سفر (${String(trip.from_city)} ← ${String(trip.to_city)})`,
          pickupAddress: String(trip.pickup_location || trip.from_city || ''),
          dropoffAddress: String(trip.to_city || ''),
          totalAmount: Number(totalPrice || 0),
          detailsAr: `العميل: ${customerName} · ${seatsRequested} مقعد · الدفع: ${getPaymentMethodLabelAr(paymentMethod)}`,
          allowBusy: true,
        });
      }

      const booking = db.prepare('SELECT * FROM travel_bookings WHERE id = ?').get(bookingId) as Record<string, any>;
      const cancelEligibility = evaluateCustomerCancelEligibility(trip.departure_at, 'confirmed');
      const ticket = {
        ...booking,
        ticket_number: booking.ticket_number || ticketNumber,
        customer_name: customerName,
        customer_phone: customerPhone,
        travel_type: trip.travel_type,
        from_city: trip.from_city,
        to_city: trip.to_city,
        pickup_location: trip.pickup_location || trip.from_city,
        departure_time: trip.departure_time,
        departure_at: trip.departure_at || null,
        unit_price: Number(trip.price || 0),
        commission_rate: commissionRate,
        commission_amount: commissionAmount,
        captain_net_amount: captainNetAmount,
        payment_method: paymentMethod,
        payment_method_label_ar: getPaymentMethodLabelAr(paymentMethod),
        payment_status: paymentStatus,
        payment_proof_image_url: paymentProofUrl,
        car_model: trip.car_model || trip.vehicle_model || '',
        vehicle_type: trip.vehicle_type || '',
        plate_number: trip.plate_number || '',
        notes: trip.notes || '',
        captain_name: trip.captain_name || '',
        captain_phone: trip.captain_phone || '',
        can_customer_cancel: cancelEligibility.can_cancel,
        cancel_deadline_at: cancelEligibility.cancel_deadline_at,
        remaining_seconds_to_cancel: cancelEligibility.remaining_seconds_to_cancel,
        cancel_eligibility_reason_ar: cancelEligibility.reason_ar,
      };

      const bookingResponsePayload = {
        ok: true,
        booking: ticket,
        ticket,
        message: 'تم تأكيد حجز رحلة السفر وإصدار التذكرة بنجاح',
      };
      if (idempotencyKey) {
        saveIdempotentResponse({
          idempotencyKey,
          scope: idempotencyScope,
          actorId: customerId,
          statusCode: 201,
          body: bookingResponsePayload,
        });
      }
      res.status(201).json(bookingResponsePayload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إتمام الحجز' });
    }
  });

  // 6. Customer lists own travel bookings / tickets
  app.get('/api/customer/travel-bookings', requireAuth, requireRole('customer', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const customerId = req.auth!.id;
      const defaultCommRate = getTravelCommissionRate();
      const bookings = db
        .prepare(`
          SELECT b.*,
            COALESCE(NULLIF(b.customer_name, ''), cu.full_name, 'عميل اطلبها') as resolved_customer_name,
            COALESCE(NULLIF(b.customer_phone, ''), cu.phone, '') as resolved_customer_phone,
            t.travel_type, t.from_city, t.to_city, t.pickup_location, t.departure_time, t.departure_at,
            t.price as unit_price, t.car_model, t.notes, t.status as trip_status,
            c.full_name as captain_name, c.phone as captain_phone, c.vehicle_type, c.vehicle_model, c.plate_number
          FROM travel_bookings b
          JOIN travel_trips t ON t.id = b.travel_trip_id
          JOIN captains c ON c.id = t.captain_id
          LEFT JOIN customers cu ON cu.id = b.customer_id
          WHERE b.customer_id = ?
          ORDER BY b.created_at DESC
        `)
        .all(customerId) as Array<Record<string, any>>;

      res.json({
        ok: true,
        cancel_before_departure_hours: MIN_CANCEL_BEFORE_DEPARTURE_HOURS,
        bookings: bookings.map((b) => {
          const totalPrice = Number(b.total_price || 0);
          const commRate = Number(b.commission_rate ?? defaultCommRate);
          const commAmt = Number(b.commission_amount ?? ((totalPrice * commRate) / 100).toFixed(2));
          const netAmt = Number(b.captain_net_amount ?? Math.max(0, totalPrice - commAmt).toFixed(2));
          const cancelInfo = evaluateCustomerCancelEligibility(b.departure_at, b.status);
          return {
            ...b,
            ticket_number: b.ticket_number || `OTL-TRV-${String(b.id).slice(-6).toUpperCase()}`,
            customer_name: b.resolved_customer_name,
            customer_phone: b.resolved_customer_phone,
            pickup_location: b.pickup_location || b.from_city,
            car_model: b.car_model || b.vehicle_model || '',
            unit_price: Number(b.unit_price || 0),
            seats_booked: Number(b.seats_booked || 1),
            total_price: totalPrice,
            commission_rate: commRate,
            commission_amount: commAmt,
            captain_net_amount: netAmt,
            payment_method: String(b.payment_method || 'cash'),
            payment_method_label_ar: getPaymentMethodLabelAr(b.payment_method),
            payment_status: String(b.payment_status || 'pending'),
            payment_proof_image_url: String(b.payment_proof_image_url || ''),
            can_customer_cancel: cancelInfo.can_cancel,
            cancel_deadline_at: cancelInfo.cancel_deadline_at,
            remaining_seconds_to_cancel: cancelInfo.remaining_seconds_to_cancel,
            cancel_eligibility_reason_ar: cancelInfo.reason_ar,
          };
        }),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب حجوزات السفر' });
    }
  });

  // 6b. Customer cancels their own travel booking (allowed up to 3 hours before departure_at)
  const handleCustomerCancelBooking = (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const actorId = req.auth!.id;
      const actorRole = req.auth!.role;
      const bookingId = String(req.params.id || '').trim();
      const cancelReason = String(req.body?.reason || 'إلغاء الحجز من قِبل العميل قبل الموعد بـ 3 ساعات').trim();

      const row = db
        .prepare(`
          SELECT b.*, t.captain_id, t.from_city, t.to_city, t.departure_time, t.departure_at, t.total_seats, t.status as trip_status
          FROM travel_bookings b
          JOIN travel_trips t ON t.id = b.travel_trip_id
          WHERE b.id = ?
        `)
        .get(bookingId) as Record<string, any> | undefined;

      if (!row) {
        return res.status(404).json({ error: 'تذكرة الحجز غير موجودة' });
      }

      if (actorRole === 'customer' && String(row.customer_id) !== actorId) {
        return res.status(403).json({ error: 'لا تملك صلاحية إلغاء هذه التذكرة' });
      }

      if (String(row.status) !== 'confirmed') {
        return res.status(400).json({ error: 'هذه التذكرة ملغاة بالفعل' });
      }

      // Enforce 3-hour pre-departure cancellation window for customers
      const eligibility = evaluateCustomerCancelEligibility(row.departure_at, row.status);
      if (!eligibility.can_cancel && actorRole === 'customer') {
        return res.status(400).json({
          error: 'عذراً، لا يمكن إلغاء التذكرة إلا قبل موعد انطلاق الرحلة بـ 3 ساعات على الأقل',
        });
      }

      const seatsToRestore = Math.max(1, Number(row.seats_booked || 1));
      const nowIso = new Date().toISOString();
      const tripId = String(row.travel_trip_id);
      const commAmt = Number(row.commission_amount || 0);

      db.transaction(() => {
        db.prepare(`
          UPDATE travel_bookings
          SET status = 'cancelled_by_customer',
              cancelled_by = 'customer',
              cancel_reason = ?,
              cancelled_at = ?
          WHERE id = ?
        `).run(cancelReason, nowIso, bookingId);

        db.prepare(`
          UPDATE travel_trips
          SET available_seats = MIN(total_seats, available_seats + ?),
              status = CASE
                WHEN status = 'full' AND (departure_at IS NULL OR departure_at = '' OR departure_at > ?) THEN 'active'
                ELSE status
              END,
              ended_reason = CASE
                WHEN status = 'full' AND (departure_at IS NULL OR departure_at = '' OR departure_at > ?) THEN ''
                ELSE ended_reason
              END
          WHERE id = ?
        `).run(seatsToRestore, nowIso, nowIso, tripId);

        if (commAmt > 0) {
          try {
            postDoubleEntryLedger({
              idempotency_base: `travel_booking_comm_rev_${bookingId}`,
              reference_type: 'travel_booking_reversal',
              reference_id: bookingId,
              description_ar: `عكس عمولة تذكرة سفر ملغاة من العميل #${String(row.ticket_number || bookingId)}`,
              debit_account_code: 'PLATFORM_REVENUE_TRAVEL',
              debit_account_type: 'platform_revenue',
              credit_account_code: `CASH_CAPTAIN_${String(row.captain_id)}`,
              credit_account_type: 'cash_clearing',
              amount: commAmt,
            });
          } catch {
            // ignore duplicate ledger reversal
          }
        }

        try {
          db.prepare(`
            INSERT INTO notifications (
              id, target_app, target_zone, recipient_id, category,
              title_ar, body_ar, deep_link, fcm_topic, audience_count, is_read, sent_by
            ) VALUES (?, 'captain', 'all', ?, 'operational', ?, ?, '/captain/travel', 'captain_all', 1, 0, ?)
          `).run(
            uid('ntf'),
            String(row.captain_id),
            'إلغاء حجز مقعد سفر من العميل',
            `قام العميل ${row.customer_name || ''} بإلغاء حجزه (${seatsToRestore} فرد — تذكرة ${row.ticket_number || ''}) على رحلة ${row.from_city} ← ${row.to_city} قبل الموعد بـ 3 ساعات، وعادت المقاعد متاحة للحجز.`,
            row.customer_name || 'عميل اطلبها'
          );
          pruneNotificationsToLimit();
        } catch {
          // ignore notification error
        }
      })();

      res.json({
        ok: true,
        booking_id: bookingId,
        restored_seats: seatsToRestore,
        message: 'تم إلغاء حجز التذكرة بنجاح وإعادة المقاعد المتاحة للرحلة',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إلغاء التذكرة' });
    }
  };

  app.post(
    '/api/customer/travel-bookings/:id/cancel',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    handleCustomerCancelBooking
  );
  app.patch(
    '/api/customer/travel-bookings/:id/cancel',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    handleCustomerCancelBooking
  );

  // 6c. Issue signed travel ticket download link for customer mobile/web
  app.get(
    '/api/customer/travel-bookings/:id/ticket-link',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      try {
        const bookingId = String(req.params.id || '').trim();
        const row = db
          .prepare('SELECT id, customer_id, ticket_number FROM travel_bookings WHERE id = ?')
          .get(bookingId) as { id: string; customer_id: string; ticket_number?: string } | undefined;

        if (!row) {
          return res.status(404).json({ error: 'تذكرة الحجز غير موجودة' });
        }
        if (req.auth!.role === 'customer' && String(row.customer_id) !== req.auth!.id) {
          return res.status(403).json({ error: 'لا تملك صلاحية تحميل هذه التذكرة' });
        }

        const expSec = Math.floor(Date.now() / 1000) + 30 * 60;
        const sig = signTravelTicketDownload(bookingId, expSec);
        const encId = encodeURIComponent(bookingId);
        const basePath = `/api/travel-tickets/${encId}/download?exp=${expSec}&sig=${encodeURIComponent(sig)}`;

        res.json({
          ok: true,
          ticket_number: row.ticket_number || `OTL-TRV-${bookingId.slice(-6).toUpperCase()}`,
          download_url: `${basePath}&auto=1`,
          view_url: basePath,
          html_attachment_url: `${basePath}&attachment=1`,
          expires_at: new Date(expSec * 1000).toISOString(),
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء رابط تنزيل التذكرة' });
      }
    }
  );

  // 6d. Downloadable & Printable Official E-Ticket endpoint (with auto PNG download for mobile/web)
  app.get('/api/travel-tickets/:id/download', (req: Request, res: Response) => {
    try {
      const bookingId = String(req.params.id || '').trim();
      const auth = optionalAuth(req);
      const sigValid = verifyTravelTicketDownload(bookingId, req.query.exp, req.query.sig);

      if (!sigValid && !auth) {
        return res.status(403).send('رابط التذكرة منتهي الصلاحية أو غير مصرح به');
      }

      const row = db
        .prepare(`
          SELECT b.*,
                 COALESCE(NULLIF(b.customer_name, ''), cu.full_name, 'عميل اطلبها') as resolved_customer_name,
                 COALESCE(NULLIF(b.customer_phone, ''), cu.phone, '') as resolved_customer_phone,
                 t.captain_id, t.travel_type, t.from_city, t.to_city, t.pickup_location,
                 t.departure_time, t.departure_at, t.price as unit_price, t.car_model,
                 c.full_name as captain_name, c.phone as captain_phone,
                 c.vehicle_type, c.plate_number
          FROM travel_bookings b
          JOIN travel_trips t ON t.id = b.travel_trip_id
          JOIN captains c ON c.id = t.captain_id
          LEFT JOIN customers cu ON cu.id = b.customer_id
          WHERE b.id = ?
        `)
        .get(bookingId) as Record<string, any> | undefined;

      if (!row) {
        return res.status(404).send('التذكرة غير موجودة');
      }

      const authAllowed =
        Boolean(auth) &&
        ((ALL_ADMIN_ROLES as readonly string[]).includes(auth!.role) ||
          (auth!.role === 'customer' && String(row.customer_id) === auth!.id) ||
          (auth!.role === 'captain' && String(row.captain_id) === auth!.id));

      if (!sigValid && !authAllowed) {
        return res.status(403).send('رابط التذكرة منتهي الصلاحية أو غير مصرح به');
      }

      const ticketNo = String(row.ticket_number || `OTL-TRV-${bookingId.slice(-6).toUpperCase()}`);
      const isPrivate = String(row.travel_type) === 'private';
      const statusStr = String(row.status || 'confirmed');
      const statusLabel =
        statusStr === 'confirmed'
          ? 'حجز مؤكد ✓'
          : statusStr === 'cancelled_by_captain'
            ? 'ملغاة من السائق'
            : 'ملغاة من العميل';
      const statusColor = statusStr === 'confirmed' ? '#10b981' : '#dc2626';
      const autoDownload = String(req.query.auto || '') === '1';
      const attachmentMode = String(req.query.attachment || '') === '1';

      const ticketData = {
        ticket_number: ticketNo,
        travel_type_label: isPrivate ? 'تذكرة سفر خاصة' : 'تذكرة سفر عامة',
        status_label: statusLabel,
        is_confirmed: statusStr === 'confirmed',
        from_city: String(row.from_city || ''),
        to_city: String(row.to_city || ''),
        pickup_location: String(row.pickup_location || row.from_city || ''),
        departure_time: String(row.departure_time || ''),
        customer_name: String(row.resolved_customer_name || 'عميل اطلبها'),
        customer_phone: String(row.resolved_customer_phone || ''),
        seats_booked: Number(row.seats_booked || 1),
        payment_method_label: getPaymentMethodLabelAr(row.payment_method),
        total_price: Number(row.total_price || 0),
        captain_name: String(row.captain_name || 'سائق اطلبها'),
        captain_phone: String(row.captain_phone || ''),
        vehicle_label: `${String(row.car_model || row.vehicle_type || 'سيارة مجهزة')}${
          row.plate_number ? ` (${String(row.plate_number)})` : ''
        }`,
      };

      const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>تذكرة سفر اطلبها — ${escapeHtml(ticketNo)}</title>
  <style>
    * { box-sizing: border-box; font-family: Tahoma, 'Segoe UI', Arial, sans-serif; }
    body { margin: 0; background: #f1f5f9; color: #0f172a; padding: 18px; display: flex; flex-direction: column; align-items: center; min-height: 100vh; }
    .actions { width: 100%; max-width: 440px; display: flex; gap: 8px; margin-bottom: 14px; }
    .btn { flex: 1; border: 0; border-radius: 12px; padding: 12px 14px; font-weight: 800; font-size: 13px; cursor: pointer; text-align: center; }
    .btn-primary { background: #4f46e5; color: #fff; }
    .btn-secondary { background: #059669; color: #fff; }
    .card { width: 100%; max-width: 440px; background: #fff; border-radius: 24px; overflow: hidden; box-shadow: 0 18px 40px rgba(15,23,42,.12); border: 1px solid #e2e8f0; }
    .hdr { background: linear-gradient(135deg, #4338ca, #312e81); color: #fff; padding: 20px; text-align: center; }
    .badges { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
    .badge { padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 800; background: rgba(255,255,255,.16); }
    .badge-status { background: ${statusColor}; color: #fff; }
    .ticket-no { font-size: 22px; font-weight: 900; letter-spacing: 1px; margin: 6px 0 12px; }
    .route { background: rgba(255,255,255,.14); border-radius: 14px; padding: 10px 14px; font-size: 17px; font-weight: 800; }
    .body { padding: 18px 20px; font-size: 13px; }
    .sec-title { font-weight: 800; color: #4338ca; margin: 12px 0 6px; font-size: 13px; }
    .row { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; }
    .lbl { color: #64748b; }
    .val { font-weight: 700; color: #0f172a; text-align: left; }
    .price { font-size: 16px; font-weight: 900; color: #4338ca; }
    .sep { border-top: 1px dashed #cbd5e1; margin: 12px 0; }
    .ftr { background: #f8fafc; text-align: center; padding: 12px; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; }
    @media print { body { background: #fff; padding: 0; } .actions { display: none; } .card { box-shadow: none; } }
  </style>
</head>
<body>
  <div class="actions">
    <button type="button" class="btn btn-primary" onclick="downloadTicketPng()">⬇ تنزيل التذكرة كصورة (PNG)</button>
    <button type="button" class="btn btn-secondary" onclick="window.print()">طباعة / PDF</button>
  </div>
  <div class="card">
    <div class="hdr">
      <div class="badges">
        <span class="badge">${escapeHtml(ticketData.travel_type_label)}</span>
        <span class="badge badge-status">${escapeHtml(ticketData.status_label)}</span>
      </div>
      <div style="font-size:12px;opacity:.85">تذكرة رحلة سفر رسمية — منصة اطلبها</div>
      <div class="ticket-no">${escapeHtml(ticketData.ticket_number)}</div>
      <div class="route">${escapeHtml(ticketData.from_city)} ← ${escapeHtml(ticketData.to_city)}</div>
    </div>
    <div class="body">
      <div class="sec-title">بيانات الراكب (الحاجز)</div>
      <div class="row"><span class="lbl">الاسم:</span><span class="val">${escapeHtml(ticketData.customer_name)}</span></div>
      ${ticketData.customer_phone ? `<div class="row"><span class="lbl">الهاتف:</span><span class="val">${escapeHtml(ticketData.customer_phone)}</span></div>` : ''}
      <div class="row"><span class="lbl">عدد الأفراد:</span><span class="val">${escapeHtml(ticketData.seats_booked)} فرد</span></div>
      <div class="row"><span class="lbl">طريقة الدفع:</span><span class="val">${escapeHtml(ticketData.payment_method_label)}</span></div>
      <div class="row"><span class="lbl">إجمالي الأجرة:</span><span class="val price">${escapeHtml(ticketData.total_price)} ج.م</span></div>
      <div class="sep"></div>
      <div class="sec-title">تفاصيل الرحلة المحجوزة</div>
      <div class="row"><span class="lbl">مكان التواجد:</span><span class="val">${escapeHtml(ticketData.pickup_location)}</span></div>
      <div class="row"><span class="lbl">موعد الانطلاق:</span><span class="val">${escapeHtml(ticketData.departure_time)}</span></div>
      <div class="sep"></div>
      <div class="sec-title">بيانات السائق والمركبة</div>
      <div class="row"><span class="lbl">السائق:</span><span class="val">${escapeHtml(ticketData.captain_name)}</span></div>
      ${ticketData.captain_phone ? `<div class="row"><span class="lbl">هاتف السائق:</span><span class="val">${escapeHtml(ticketData.captain_phone)}</span></div>` : ''}
      <div class="row"><span class="lbl">المركبة:</span><span class="val">${escapeHtml(ticketData.vehicle_label)}</span></div>
    </div>
    <div class="ftr">تذكرة صادرة إلكترونيًا من منصة اطلبها · يرجى إبرازها للسائق عند التجمع</div>
  </div>
  <script>
    const TICKET = ${JSON.stringify(ticketData).replace(/</g, '\\u003c')};
    function drawTicketPng() {
      const c = document.createElement('canvas');
      c.width = 900; c.height = 1220;
      const ctx = c.getContext('2d');
      ctx.direction = 'rtl';
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, c.width, c.height);
      const grad = ctx.createLinearGradient(0, 0, 900, 320);
      grad.addColorStop(0, '#4338ca'); grad.addColorStop(1, '#312e81');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 900, 330);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
      ctx.font = 'bold 24px Tahoma, Arial, sans-serif';
      ctx.fillText('تذكرة رحلة سفر رسمية — منصة اطلبها', 450, 72);
      ctx.font = '900 44px Tahoma, Arial, sans-serif';
      ctx.fillText(TICKET.ticket_number, 450, 145);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(90, 185, 720, 74);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 30px Tahoma, Arial, sans-serif';
      ctx.fillText(TICKET.from_city + '  ←  ' + TICKET.to_city, 450, 233);
      ctx.fillStyle = TICKET.is_confirmed ? '#10b981' : '#dc2626';
      ctx.fillRect(310, 275, 280, 38);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px Tahoma, Arial, sans-serif';
      ctx.fillText(TICKET.travel_type_label + ' · ' + TICKET.status_label, 450, 301);

      let y = 395;
      function drawSection(title, rows) {
        ctx.fillStyle = '#4338ca'; ctx.textAlign = 'right';
        ctx.font = 'bold 24px Tahoma, Arial, sans-serif';
        ctx.fillText(title, 840, y); y += 44;
        for (const [k, v] of rows) {
          ctx.fillStyle = '#64748b'; ctx.textAlign = 'right';
          ctx.font = '22px Tahoma, Arial, sans-serif';
          ctx.fillText(k + ':', 840, y);
          ctx.fillStyle = '#0f172a'; ctx.textAlign = 'left';
          ctx.font = 'bold 22px Tahoma, Arial, sans-serif';
          ctx.fillText(String(v || ''), 60, y);
          y += 42;
        }
        ctx.strokeStyle = '#cbd5e1'; ctx.setLineDash([8, 6]);
        ctx.beginPath(); ctx.moveTo(60, y); ctx.lineTo(840, y); ctx.stroke();
        ctx.setLineDash([]); y += 44;
      }
      drawSection('بيانات الراكب (الحاجز)', [
        ['الاسم', TICKET.customer_name],
        ...(TICKET.customer_phone ? [['رقم الهاتف', TICKET.customer_phone]] : []),
        ['عدد الأفراد', TICKET.seats_booked + ' فرد'],
        ['طريقة الدفع', TICKET.payment_method_label],
        ['إجمالي الأجرة', TICKET.total_price + ' ج.م'],
      ]);
      drawSection('تفاصيل الرحلة المحجوزة', [
        ['مكان التواجد', TICKET.pickup_location],
        ['موعد الانطلاق', TICKET.departure_time],
      ]);
      drawSection('بيانات السائق والمركبة', [
        ['السائق', TICKET.captain_name],
        ...(TICKET.captain_phone ? [['هاتف السائق', TICKET.captain_phone]] : []),
        ['المركبة', TICKET.vehicle_label],
      ]);
      ctx.fillStyle = '#64748b'; ctx.textAlign = 'center';
      ctx.font = '18px Tahoma, Arial, sans-serif';
      ctx.fillText('تذكرة إلكترونية صادرة من منصة اطلبها — يرجى إبرازها للسائق', 450, 1175);
      return c;
    }
    function downloadTicketPng() {
      const c = drawTicketPng();
      c.toBlob(function(blob) {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Otlobha-Ticket-' + TICKET.ticket_number.replace(/[^A-Za-z0-9_-]/g, '') + '.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function() { URL.revokeObjectURL(url); }, 2000);
      }, 'image/png');
    }
    ${autoDownload ? 'window.addEventListener("load", function(){ setTimeout(downloadTicketPng, 250); });' : ''}
  </script>
</body>
</html>`;

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (attachmentMode) {
        const safeName = ticketNo.replace(/[^A-Za-z0-9_-]/g, '') || bookingId;
        res.setHeader('Content-Disposition', `attachment; filename="Otlobha-Ticket-${safeName}.html"`);
      }
      res.send(html);
    } catch (err) {
      res.status(500).send(err instanceof Error ? err.message : 'تعذر تحميل التذكرة');
    }
  });

  // 7. Admin updates captain travel publishing permissions
  app.patch('/api/admin/captains/:id/travel-permissions', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      const captainId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const canPrivate = Number(body.can_publish_private_travel ? 1 : 0);
      const canPublic = Number(body.can_publish_public_travel ? 1 : 0);

      const captain = db.prepare('SELECT id FROM captains WHERE id = ?').get(captainId);
      if (!captain) {
        return res.status(404).json({ error: 'الكابتن غير موجود' });
      }

      db.prepare(`
        UPDATE captains SET can_publish_private_travel = ?, can_publish_public_travel = ? WHERE id = ?
      `).run(canPrivate, canPublic, captainId);

      const updated = db
        .prepare('SELECT id, full_name, can_publish_private_travel, can_publish_public_travel FROM captains WHERE id = ?')
        .get(captainId) as Record<string, any>;
      res.json({
        ok: true,
        captain: {
          ...updated,
          can_publish_private_travel: Boolean(Number(updated.can_publish_private_travel || 0)),
          can_publish_public_travel: Boolean(Number(updated.can_publish_public_travel || 0)),
        },
        message: 'تم تحديث صلاحيات نشر رحلات السفر بنجاح',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث صلاحيات السفر' });
    }
  });
}
