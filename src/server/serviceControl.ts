import type { Response } from 'express';
import { db } from './db.ts';

export const DEFAULT_SERVICE_PAUSED_MSG_AR =
  'الخدمة متوقفة مؤقتاً، نأسف على إزعاجكم، سيتم الإصلاح في أقرب وقت';

export interface CanonicalServiceDefinition {
  service_key: string;
  name_ar: string;
  name_en: string;
  is_enabled: number;
  requires_license: number;
  license_ready: number;
  min_order_amount: number;
  maintenance_msg_ar: string;
  category_order: number;
}

/**
 * Complete catalog of all Otlobha platform services controllable from the unified
 * Admin Services Control page.
 */
export const CANONICAL_PLATFORM_SERVICES: CanonicalServiceDefinition[] = [
  {
    service_key: 'stores',
    name_ar: 'اطلبها – المتاجر والطلبات اليومية',
    name_en: 'Otlobha Stores & Daily Orders',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 30,
    maintenance_msg_ar: '',
    category_order: 1,
  },
  {
    service_key: 'pharmacy',
    name_ar: 'اطلبها صيدلية (فارما)',
    name_en: 'Otlobha Pharmacy',
    is_enabled: 1,
    requires_license: 1,
    license_ready: 1,
    min_order_amount: 20,
    maintenance_msg_ar: '',
    category_order: 2,
  },
  {
    service_key: 'rides',
    name_ar: 'اطلبها مشوار (المشاوير)',
    name_en: 'Otlobha Rides',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 15,
    maintenance_msg_ar: '',
    category_order: 3,
  },
  {
    service_key: 'parcels',
    name_ar: 'اطلبها طرود وانقل أشيائك',
    name_en: 'Otlobha Parcels & Moving',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 15,
    maintenance_msg_ar: '',
    category_order: 4,
  },
  {
    service_key: 'home_services',
    name_ar: 'اطلبها خدمات والصنايعية',
    name_en: 'Otlobha Home Services & Craftsmen',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 0,
    maintenance_msg_ar: '',
    category_order: 5,
  },
  {
    service_key: 'market',
    name_ar: 'السوق المفتوح (سوق اطلبها)',
    name_en: 'Otlobha Open Market',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 0,
    maintenance_msg_ar: '',
    category_order: 6,
  },
  {
    service_key: 'travel',
    name_ar: 'اطلبها سفر (حجز السفر والرحلات)',
    name_en: 'Otlobha Travel Booking',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 0,
    maintenance_msg_ar: '',
    category_order: 7,
  },
  {
    service_key: 'recipes',
    name_ar: 'الوصفات الذكية',
    name_en: 'Smart Recipes',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 0,
    maintenance_msg_ar: '',
    category_order: 8,
  },
  {
    service_key: 'free_order',
    name_ar: 'الطلب النصي الحر لأي محل',
    name_en: 'Free Text Order',
    is_enabled: 1,
    requires_license: 0,
    license_ready: 1,
    min_order_amount: 0,
    maintenance_msg_ar: '',
    category_order: 9,
  },
];

const ORDER_MAP = new Map(CANONICAL_PLATFORM_SERVICES.map((s) => [s.service_key, s.category_order]));

/**
 * Ensures all platform services exist in service_configs without overwriting
 * existing admin customizations (names, pause state, maintenance message).
 * Also keeps the legacy customer 'wallet' flag disabled because wallet is
 * active exclusively for captains.
 */
export function ensureAllPlatformServicesSeeded(): { inserted: number; changed: boolean } {
  const insertIgnore = db.prepare(`
    INSERT OR IGNORE INTO service_configs
      (service_key, name_ar, name_en, is_enabled, requires_license, license_ready, min_order_amount, maintenance_msg_ar)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let inserted = 0;
  for (const s of CANONICAL_PLATFORM_SERVICES) {
    const res = insertIgnore.run(
      s.service_key,
      s.name_ar,
      s.name_en,
      s.is_enabled,
      s.requires_license,
      s.license_ready,
      s.min_order_amount,
      s.maintenance_msg_ar
    );
    inserted += Number(res.changes || 0);
  }
  // Ensure customer-facing open wallet remains disabled (wallet is Captain-only)
  const walletUpdate = db.prepare(`
    UPDATE service_configs
    SET is_enabled = 0,
        name_ar = 'محفظة الطيارين (خاصة بالكباتن فقط)',
        maintenance_msg_ar = 'المحفظة مفعّلة للطيارين فقط لشحن الرصيد وخصم عمولات الطلبات',
        updated_at = datetime('now')
    WHERE service_key = 'wallet' AND is_enabled != 0
  `).run();
  const changed = inserted > 0 || Number(walletUpdate.changes || 0) > 0;
  return { inserted, changed };
}

export function listAllServicesOrdered(): Array<Record<string, unknown>> {
  let rows = db.prepare('SELECT * FROM service_configs').all() as Array<Record<string, unknown>>;
  const existingKeys = new Set(rows.map((r) => String(r.service_key || '')));
  const hasMissingCanonical = CANONICAL_PLATFORM_SERVICES.some((s) => !existingKeys.has(s.service_key));
  if (hasMissingCanonical) {
    ensureAllPlatformServicesSeeded();
    rows = db.prepare('SELECT * FROM service_configs').all() as Array<Record<string, unknown>>;
  }
  return rows
    .filter((r) => String(r.service_key) !== 'wallet')
    .map((r) => ({
      ...r,
      service_key: String(r.service_key || ''),
      is_enabled: Boolean(r.is_enabled),
      requires_license: Boolean(r.requires_license),
      license_ready: Boolean(r.license_ready),
      maintenance_msg_ar:
        String(r.maintenance_msg_ar || '').trim() ||
        (!r.is_enabled ? DEFAULT_SERVICE_PAUSED_MSG_AR : ''),
    }))
    .sort((a, b) => {
      const oa = ORDER_MAP.get(a.service_key) ?? 99;
      const ob = ORDER_MAP.get(b.service_key) ?? 99;
      if (oa !== ob) return oa - ob;
      return a.service_key.localeCompare(b.service_key);
    });
}

export function getServicePauseState(serviceKey: string): {
  paused: boolean;
  service_key: string;
  name_ar: string;
  message: string;
} {
  let row = db
    .prepare('SELECT service_key, name_ar, is_enabled, maintenance_msg_ar FROM service_configs WHERE service_key = ?')
    .get(serviceKey) as
    | { service_key: string; name_ar: string; is_enabled: number; maintenance_msg_ar?: string }
    | undefined;
  if (!row && ORDER_MAP.has(serviceKey)) {
    ensureAllPlatformServicesSeeded();
    row = db
      .prepare('SELECT service_key, name_ar, is_enabled, maintenance_msg_ar FROM service_configs WHERE service_key = ?')
      .get(serviceKey) as
      | { service_key: string; name_ar: string; is_enabled: number; maintenance_msg_ar?: string }
      | undefined;
  }
  if (!row) {
    return {
      paused: false,
      service_key: serviceKey,
      name_ar: serviceKey,
      message: '',
    };
  }
  const paused = !Boolean(row.is_enabled);
  const customMsg = String(row.maintenance_msg_ar || '').trim();
  return {
    paused,
    service_key: row.service_key,
    name_ar: row.name_ar,
    message: paused ? customMsg || DEFAULT_SERVICE_PAUSED_MSG_AR : '',
  };
}

/**
 * Checks if a service is paused; if paused, sends HTTP 503 with the exact
 * temporary-maintenance Arabic message and returns false.
 */
export function assertServiceEnabled(res: Response, serviceKey: string): boolean {
  const state = getServicePauseState(serviceKey);
  if (state.paused) {
    res.status(503).json({
      error: state.message || DEFAULT_SERVICE_PAUSED_MSG_AR,
      service_paused: true,
      service_key: state.service_key,
      service_name_ar: state.name_ar,
    });
    return false;
  }
  return true;
}
