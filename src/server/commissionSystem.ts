import type { Express, Request, Response } from 'express';
import { db } from './db.ts';
import { requireAuth, requirePermission } from './auth.ts';

export interface PlatformCommissionSettings {
  id: string;
  /** Captain delivery commission % applied ONLY to delivery_fee on store/restaurant/pharmacy orders */
  captain_delivery_commission_pct: number;
  /** Default commission % for newly registered merchants (applied ONLY to product subtotal) */
  default_merchant_commission_pct: number;
  /** Parcels ("اطلبها أي حاجة") commission % applied to full service fee */
  parcels_commission_pct: number;
  /** Rides ("اطلبها مشوار") commission % applied to full ride fare */
  rides_commission_pct: number;
  /** Intercity Travel ("حجز للسفر") commission % applied to full booking value */
  travel_commission_pct: number;
  /** Cargo Moving ("انقل أشيائك") commission % applied to full moving service price */
  cargo_commission_pct: number;
  /** Home Services ("اطلبها خدمات") commission % applied to full service price */
  home_services_commission_pct: number;
  /** Local Market commission % applied to full sold listing price */
  market_commission_pct: number;
  updated_by: string;
  updated_at: string;
}

export interface CommissionSystemDeps {
  recordAuditLog?: (params: {
    actor_name?: string;
    actor_role?: string;
    action: string;
    entity_type: string;
    entity_id: string;
    reason?: string | null;
    details: string;
  }) => void;
}

const clampPct = (val: unknown, fallback: number): number => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.max(0, Math.min(100, n)).toFixed(2));
};

let schemaInitialized = false;

export function ensureCommissionSchema(): void {
  if (schemaInitialized) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS commission_settings (
      id TEXT PRIMARY KEY,
      captain_delivery_commission_pct REAL NOT NULL DEFAULT 15,
      default_merchant_commission_pct REAL NOT NULL DEFAULT 5,
      parcels_commission_pct REAL NOT NULL DEFAULT 20,
      rides_commission_pct REAL NOT NULL DEFAULT 12,
      travel_commission_pct REAL NOT NULL DEFAULT 10,
      cargo_commission_pct REAL NOT NULL DEFAULT 15,
      home_services_commission_pct REAL NOT NULL DEFAULT 10,
      market_commission_pct REAL NOT NULL DEFAULT 5,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const existing = db.prepare("SELECT id FROM commission_settings WHERE id = 'default'").get();
  if (!existing) {
    // Seed smoothly from existing pricing_rules / ride_fare_settings where available
    let captainDeliveryPct = 15;
    let parcelsPct = 20;
    let ridesPct = 12;
    let travelPct = 10;
    let marketPct = 5;

    try {
      const storeRule = db
        .prepare("SELECT captain_delivery_share_pct FROM pricing_rules WHERE service_type = 'stores' LIMIT 1")
        .get() as { captain_delivery_share_pct?: number } | undefined;
      if (storeRule && Number.isFinite(Number(storeRule.captain_delivery_share_pct))) {
        captainDeliveryPct = clampPct(100 - Number(storeRule.captain_delivery_share_pct), 15);
      }
      const parcelRule = db
        .prepare("SELECT commission_rate FROM pricing_rules WHERE service_type = 'parcels' LIMIT 1")
        .get() as { commission_rate?: number } | undefined;
      if (parcelRule && Number.isFinite(Number(parcelRule.commission_rate))) {
        parcelsPct = clampPct(parcelRule.commission_rate, 20);
      }
      const travelRule = db
        .prepare("SELECT commission_rate FROM pricing_rules WHERE service_type = 'travel' LIMIT 1")
        .get() as { commission_rate?: number } | undefined;
      if (travelRule && Number.isFinite(Number(travelRule.commission_rate))) {
        travelPct = clampPct(travelRule.commission_rate, 10);
      }
      const marketRule = db
        .prepare("SELECT commission_rate FROM pricing_rules WHERE service_type = 'market' LIMIT 1")
        .get() as { commission_rate?: number } | undefined;
      if (marketRule && Number.isFinite(Number(marketRule.commission_rate))) {
        marketPct = clampPct(marketRule.commission_rate, 5);
      }
      const rideFare = db
        .prepare('SELECT commission_rate FROM ride_fare_settings LIMIT 1')
        .get() as { commission_rate?: number } | undefined;
      if (rideFare && Number.isFinite(Number(rideFare.commission_rate))) {
        ridesPct = clampPct(rideFare.commission_rate, 12);
      }
    } catch {
      // Fallback to sensible defaults if optional tables are not yet created
    }

    db.prepare(`
      INSERT INTO commission_settings (
        id,
        captain_delivery_commission_pct,
        default_merchant_commission_pct,
        parcels_commission_pct,
        rides_commission_pct,
        travel_commission_pct,
        cargo_commission_pct,
        home_services_commission_pct,
        market_commission_pct,
        updated_by
      ) VALUES ('default', ?, 5, ?, ?, ?, 15, 10, ?, 'system')
    `).run(captainDeliveryPct, parcelsPct, ridesPct, travelPct, marketPct);
  }

  schemaInitialized = true;
}

export function getCommissionSettings(): PlatformCommissionSettings {
  ensureCommissionSchema();
  const row = db
    .prepare("SELECT * FROM commission_settings WHERE id = 'default'")
    .get() as Record<string, unknown> | undefined;

  return {
    id: 'default',
    captain_delivery_commission_pct: clampPct(row?.captain_delivery_commission_pct, 15),
    default_merchant_commission_pct: clampPct(row?.default_merchant_commission_pct, 5),
    parcels_commission_pct: clampPct(row?.parcels_commission_pct, 20),
    rides_commission_pct: clampPct(row?.rides_commission_pct, 12),
    travel_commission_pct: clampPct(row?.travel_commission_pct, 10),
    cargo_commission_pct: clampPct(row?.cargo_commission_pct, 15),
    home_services_commission_pct: clampPct(row?.home_services_commission_pct, 10),
    market_commission_pct: clampPct(row?.market_commission_pct, 5),
    updated_by: String(row?.updated_by || 'system'),
    updated_at: String(row?.updated_at || new Date().toISOString()),
  };
}

/**
 * Keeps legacy pricing_rules, ride_fare_settings, and financial_model_settings
 * in sync so every subsystem (pricing simulator, rides, travel, parcels, market)
 * reads the exact same unified commission percentages.
 */
function syncCommissionSettingsToSubsystems(settings: PlatformCommissionSettings, actorName: string): void {
  const captainSharePct = Number(Math.max(0, 100 - settings.captain_delivery_commission_pct).toFixed(2));

  try {
    db.prepare(`
      UPDATE pricing_rules
      SET commission_rate = ?, captain_delivery_share_pct = ?, updated_at = datetime('now')
      WHERE service_type IN ('stores', 'pharmacy')
    `).run(settings.default_merchant_commission_pct, captainSharePct);

    db.prepare(`
      UPDATE pricing_rules
      SET commission_rate = ?, captain_delivery_share_pct = ?, updated_at = datetime('now')
      WHERE service_type = 'parcels'
    `).run(settings.parcels_commission_pct, Number((100 - settings.parcels_commission_pct).toFixed(2)));

    db.prepare(`
      UPDATE pricing_rules
      SET commission_rate = ?, captain_delivery_share_pct = ?, updated_at = datetime('now')
      WHERE service_type = 'rides'
    `).run(settings.rides_commission_pct, Number((100 - settings.rides_commission_pct).toFixed(2)));

    db.prepare(`
      UPDATE pricing_rules
      SET commission_rate = ?, captain_delivery_share_pct = ?, updated_at = datetime('now')
      WHERE service_type = 'travel' OR id = 'pr_travel'
    `).run(settings.travel_commission_pct, Number((100 - settings.travel_commission_pct).toFixed(2)));

    db.prepare(`
      UPDATE pricing_rules
      SET commission_rate = ?, updated_at = datetime('now')
      WHERE service_type = 'market'
    `).run(settings.market_commission_pct);
  } catch {
    // pricing_rules might not exist in isolated test runs
  }

  try {
    db.prepare(`
      UPDATE ride_fare_settings
      SET commission_rate = ?, updated_by = ?, updated_at = datetime('now')
    `).run(settings.rides_commission_pct, actorName);
  } catch {
    // ride_fare_settings might not exist yet
  }

  try {
    const fmRow = db
      .prepare("SELECT config_json FROM financial_model_settings WHERE id = 'default'")
      .get() as { config_json?: string } | undefined;
    if (fmRow?.config_json) {
      const parsed = JSON.parse(fmRow.config_json);
      parsed.store_commission_pct = settings.default_merchant_commission_pct;
      parsed.parcel_commission_pct = settings.parcels_commission_pct;
      parsed.ride_commission_pct = settings.rides_commission_pct;
      parsed.travel_commission_pct = settings.travel_commission_pct;
      parsed.market_commission_pct = settings.market_commission_pct;
      db.prepare("UPDATE financial_model_settings SET config_json = ?, updated_at = datetime('now') WHERE id = 'default'").run(
        JSON.stringify(parsed)
      );
    }
  } catch {
    // ignore if financial_model_settings not initialized
  }
}

export function registerCommissionRoutes(app: Express, deps: CommissionSystemDeps = {}): void {
  ensureCommissionSchema();

  // 1. Fetch unified commission settings + per-merchant custom commission list
  app.get(
    '/api/admin/commissions',
    requireAuth,
    requirePermission('pricing.manage', 'ledger.view', 'merchants.verify'),
    (_req: Request, res: Response) => {
      const settings = getCommissionSettings();
      const merchants = db
        .prepare(`
          SELECT
            id,
            business_name_ar,
            business_name_en,
            merchant_type,
            zone_name,
            commission_rate,
            verification_status,
            orders_count
          FROM merchants
          ORDER BY business_name_ar ASC
        `)
        .all() as Array<Record<string, unknown>>;

      let rideVehicles: Array<Record<string, unknown>> = [];
      try {
        rideVehicles = db
          .prepare('SELECT vehicle_type, commission_rate, is_active FROM ride_fare_settings ORDER BY vehicle_type ASC')
          .all() as Array<Record<string, unknown>>;
      } catch {
        rideVehicles = [];
      }

      res.json({
        settings,
        merchants: merchants.map((m) => ({
          id: String(m.id),
          business_name_ar: String(m.business_name_ar || ''),
          business_name_en: String(m.business_name_en || ''),
          merchant_type: String(m.merchant_type || 'store'),
          zone_name: String(m.zone_name || ''),
          commission_rate: clampPct(m.commission_rate, settings.default_merchant_commission_pct),
          verification_status: String(m.verification_status || 'pending'),
          orders_count: Number(m.orders_count || 0),
        })),
        ride_vehicles: rideVehicles,
      });
    }
  );

  // 2. Update unified platform commission percentages (Captain delivery + Parcels + Rides + Travel + Cargo + Home Services + Market + Default Merchant)
  app.put(
    '/api/admin/commissions',
    requireAuth,
    requirePermission('pricing.manage'),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const current = getCommissionSettings();
      const body = (req.body || {}) as Record<string, unknown>;

      const next: PlatformCommissionSettings = {
        id: 'default',
        captain_delivery_commission_pct:
          body.captain_delivery_commission_pct !== undefined
            ? clampPct(body.captain_delivery_commission_pct, current.captain_delivery_commission_pct)
            : current.captain_delivery_commission_pct,
        default_merchant_commission_pct:
          body.default_merchant_commission_pct !== undefined
            ? clampPct(body.default_merchant_commission_pct, current.default_merchant_commission_pct)
            : current.default_merchant_commission_pct,
        parcels_commission_pct:
          body.parcels_commission_pct !== undefined
            ? clampPct(body.parcels_commission_pct, current.parcels_commission_pct)
            : current.parcels_commission_pct,
        rides_commission_pct:
          body.rides_commission_pct !== undefined
            ? clampPct(body.rides_commission_pct, current.rides_commission_pct)
            : current.rides_commission_pct,
        travel_commission_pct:
          body.travel_commission_pct !== undefined
            ? clampPct(body.travel_commission_pct, current.travel_commission_pct)
            : current.travel_commission_pct,
        cargo_commission_pct:
          body.cargo_commission_pct !== undefined
            ? clampPct(body.cargo_commission_pct, current.cargo_commission_pct)
            : current.cargo_commission_pct,
        home_services_commission_pct:
          body.home_services_commission_pct !== undefined
            ? clampPct(body.home_services_commission_pct, current.home_services_commission_pct)
            : current.home_services_commission_pct,
        market_commission_pct:
          body.market_commission_pct !== undefined
            ? clampPct(body.market_commission_pct, current.market_commission_pct)
            : current.market_commission_pct,
        updated_by: auth.fullName || auth.role,
        updated_at: new Date().toISOString(),
      };

      const tx = db.transaction(() => {
        db.prepare(`
          UPDATE commission_settings SET
            captain_delivery_commission_pct = ?,
            default_merchant_commission_pct = ?,
            parcels_commission_pct = ?,
            rides_commission_pct = ?,
            travel_commission_pct = ?,
            cargo_commission_pct = ?,
            home_services_commission_pct = ?,
            market_commission_pct = ?,
            updated_by = ?,
            updated_at = datetime('now')
          WHERE id = 'default'
        `).run(
          next.captain_delivery_commission_pct,
          next.default_merchant_commission_pct,
          next.parcels_commission_pct,
          next.rides_commission_pct,
          next.travel_commission_pct,
          next.cargo_commission_pct,
          next.home_services_commission_pct,
          next.market_commission_pct,
          next.updated_by
        );

        syncCommissionSettingsToSubsystems(next, next.updated_by);
      });
      tx();

      deps.recordAuditLog?.({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'COMMISSION_SETTINGS_UPDATED',
        entity_type: 'commission_settings',
        entity_id: 'default',
        reason: typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'تحديث نسب العمولات الرسمية',
        details: `الطيار (من التوصيل فقط): ${next.captain_delivery_commission_pct}% | افتراضي التجار: ${next.default_merchant_commission_pct}% | الطرود: ${next.parcels_commission_pct}% | المشاوير: ${next.rides_commission_pct}% | السفر: ${next.travel_commission_pct}% | انقل أشيائك: ${next.cargo_commission_pct}% | الخدمات المنزلية: ${next.home_services_commission_pct}% | السوق: ${next.market_commission_pct}%`,
      });

      res.json({ ok: true, settings: getCommissionSettings() });
    }
  );

  // 3. Update custom commission rate for an individual merchant (applied ONLY to sold products subtotal)
  app.patch(
    '/api/admin/commissions/merchants/:id',
    requireAuth,
    requirePermission('pricing.manage', 'merchants.verify'),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const merchant = db
        .prepare('SELECT id, business_name_ar, commission_rate FROM merchants WHERE id = ?')
        .get(id) as { id: string; business_name_ar: string; commission_rate: number } | undefined;
      if (!merchant) return res.status(404).json({ error: 'التاجر غير موجود' });

      const raw = Number(req.body?.commission_rate);
      if (!Number.isFinite(raw) || raw < 0 || raw > 100) {
        return res.status(400).json({ error: 'يجب إدخال نسبة عمولة صحيحة بين 0% و 100%' });
      }
      const nextRate = Number(raw.toFixed(2));

      db.prepare('UPDATE merchants SET commission_rate = ? WHERE id = ?').run(nextRate, id);

      deps.recordAuditLog?.({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'MERCHANT_COMMISSION_UPDATED',
        entity_type: 'merchants',
        entity_id: id,
        reason: typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'تخصيص عمولة التاجر على المنتجات المباعة',
        details: `تعديل عمولة التاجر (${merchant.business_name_ar}) من ${merchant.commission_rate}% إلى ${nextRate}% (على المنتجات فقط)`,
      });

      res.json({ ok: true, merchant_id: id, commission_rate: nextRate });
    }
  );

  // 4. Optional bulk update for merchants by type (e.g. all restaurants / stores / pharmacies)
  app.patch(
    '/api/admin/commissions/merchants-bulk',
    requireAuth,
    requirePermission('pricing.manage'),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const raw = Number(req.body?.commission_rate);
      if (!Number.isFinite(raw) || raw < 0 || raw > 100) {
        return res.status(400).json({ error: 'يجب إدخال نسبة عمولة صحيحة بين 0% و 100%' });
      }
      const nextRate = Number(raw.toFixed(2));
      const merchantType = String(req.body?.merchant_type || 'all').trim();

      let info: { changes: number };
      if (merchantType === 'all') {
        info = db.prepare('UPDATE merchants SET commission_rate = ?').run(nextRate);
      } else {
        info = db.prepare('UPDATE merchants SET commission_rate = ? WHERE merchant_type = ?').run(nextRate, merchantType);
      }

      deps.recordAuditLog?.({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'MERCHANTS_COMMISSION_BULK_UPDATED',
        entity_type: 'merchants',
        entity_id: merchantType,
        reason: 'تطبيق نسبة عمولة جماعية على التجار',
        details: `تطبيق عمولة ${nextRate}% على التجار (${merchantType}) — عدد المتأثرين: ${info.changes}`,
      });

      res.json({ ok: true, updated_count: info.changes, commission_rate: nextRate, merchant_type: merchantType });
    }
  );
}
