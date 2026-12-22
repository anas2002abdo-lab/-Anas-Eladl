import { db } from './db.ts';

export const VEHICLE_SERVICE_KEYS = ['stores', 'parcels', 'rides', 'cargo'] as const;
export type VehicleServiceKey = (typeof VEHICLE_SERVICE_KEYS)[number];

export const VEHICLE_SERVICE_LABELS_AR: Record<VehicleServiceKey, string> = {
  stores: 'توصيل المنتجات',
  parcels: 'الطرود',
  rides: 'المشاوير',
  cargo: 'نقل الأغراض',
};

export const DEFAULT_VEHICLE_TYPE_SERVICES: Record<string, VehicleServiceKey[]> = {
  moto: ['stores', 'parcels', 'rides'],
  tuktuk: ['stores', 'parcels', 'rides'],
  tricycle: ['parcels', 'cargo'],
  quarter_truck: ['cargo'],
  microbus: ['rides', 'cargo'],
  car: ['rides', 'parcels'],
  bicycle: ['stores', 'parcels'],
};

interface SeedVehicleType {
  code: string;
  name_ar: string;
  name_en: string;
  description_ar: string;
  icon_key: string;
  max_passengers: number;
  required_docs: string[];
  routing_profile: string;
  allowed_services: VehicleServiceKey[];
  sort_order: number;
  base_fare: number;
  per_km_rate: number;
  per_min_rate: number;
  min_fare: number;
  commission_rate: number;
}

const ADDITIONAL_PROJECT_VEHICLES: SeedVehicleType[] = [
  {
    code: 'tricycle',
    name_ar: 'التروسيكل',
    name_en: 'Tricycle',
    description_ar: 'تروسيكل لنقل الطرود والأغراض الخفيفة والمتوسطة',
    icon_key: 'tricycle',
    max_passengers: 1,
    required_docs: ['national_id', 'vehicle_front', 'vehicle_back'],
    routing_profile: 'tuktuk',
    allowed_services: ['parcels', 'cargo'],
    sort_order: 4,
    base_fare: 30,
    per_km_rate: 7,
    per_min_rate: 0.75,
    min_fare: 45,
    commission_rate: 15,
  },
  {
    code: 'quarter_truck',
    name_ar: 'الربع نقل',
    name_en: 'Quarter Truck',
    description_ar: 'سيارة ربع نقل لنقل الأثاث والأجهزة والأغراض الثقيلة',
    icon_key: 'truck',
    max_passengers: 2,
    required_docs: ['national_id', 'vehicle_front', 'vehicle_back'],
    routing_profile: 'car',
    allowed_services: ['cargo'],
    sort_order: 5,
    base_fare: 80,
    per_km_rate: 12,
    per_min_rate: 1.0,
    min_fare: 120,
    commission_rate: 15,
  },
  {
    code: 'microbus',
    name_ar: 'الميكروباص',
    name_en: 'Microbus',
    description_ar: 'ميكروباص للمشاوير الجماعية ونقل الأغراض المتوسطة',
    icon_key: 'microbus',
    max_passengers: 14,
    required_docs: ['national_id', 'vehicle_front', 'vehicle_back'],
    routing_profile: 'car',
    allowed_services: ['rides', 'cargo'],
    sort_order: 6,
    base_fare: 35,
    per_km_rate: 8,
    per_min_rate: 1.0,
    min_fare: 50,
    commission_rate: 15,
  },
];

export function normalizeDispatchServiceKey(raw: string): VehicleServiceKey {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'pharmacy' || s === 'products' || s === 'store' || s === 'stores' || s === 'delivery') {
    return 'stores';
  }
  if (s === 'parcel' || s === 'parcels') {
    return 'parcels';
  }
  if (s === 'ride' || s === 'rides' || s === 'trip' || s === 'trips') {
    return 'rides';
  }
  if (s === 'cargo' || s === 'cargo_moving' || s === 'moving' || s === 'furniture') {
    return 'cargo';
  }
  return 'stores';
}

export function normalizeAllowedServices(raw: unknown): VehicleServiceKey[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = raw.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  const seen = new Set<VehicleServiceKey>();
  for (const item of list) {
    const rawStr = String(item || '').trim().toLowerCase();
    if (!rawStr) continue;
    if (
      rawStr === 'stores' ||
      rawStr === 'pharmacy' ||
      rawStr === 'parcels' ||
      rawStr === 'rides' ||
      rawStr === 'cargo'
    ) {
      seen.add(normalizeDispatchServiceKey(rawStr));
    }
  }
  return VEHICLE_SERVICE_KEYS.filter((k) => seen.has(k));
}

// Plate / vehicle registration / driving licence / insurance documents are
// not required for captain registration (many local tuk-tuks, motorcycles
// and tricycles are unlicensed), so they are stripped from the required-docs
// lists of already-seeded vehicle types too.
const OPTIONAL_VEHICLE_DOCS = new Set([
  'vehicle_plate',
  'vehicle_license',
  'driver_license',
  'driving_license',
  'insurance_doc',
  'رخصة القيادة السارية',
  'رخصة قيادة دراجة نارية',
  'رخصة القيادة',
  'استمارة المركبة',
  'استمارة الدراجة',
  'تصريح/استمارة المركبة',
  'وثيقة التأمين',
]);

export function stripOptionalVehicleDocs(docs: unknown): string[] {
  if (!Array.isArray(docs)) return [];
  const out: string[] = [];
  for (const doc of docs) {
    const label = String(doc || '').trim();
    if (!label || OPTIONAL_VEHICLE_DOCS.has(label)) continue;
    out.push(label === 'صور السيارة واللوحة' ? 'صور السيارة' : label);
  }
  return [...new Set(out)];
}

export function initVehicleCompatibilitySchema() {
  const cols = db.prepare('PRAGMA table_info(ride_vehicle_types)').all() as Array<{ name: string }>;
  const hasAllowedServices = cols.some((c) => c.name === 'allowed_services_json');
  if (!hasAllowedServices) {
    db.exec("ALTER TABLE ride_vehicle_types ADD COLUMN allowed_services_json TEXT NOT NULL DEFAULT ''");
  }

  // Populate defaults ONLY for rows where allowed_services_json is still empty (preserves all admin edits!)
  const existingRows = db
    .prepare('SELECT code, allowed_services_json FROM ride_vehicle_types')
    .all() as Array<{ code: string; allowed_services_json?: string | null }>;
  const updateDefaultStmt = db.prepare(
    'UPDATE ride_vehicle_types SET allowed_services_json = ? WHERE code = ?'
  );
  for (const row of existingRows) {
    const raw = String(row.allowed_services_json || '').trim();
    if (!raw) {
      const defaults = DEFAULT_VEHICLE_TYPE_SERVICES[String(row.code)] || ['rides'];
      updateDefaultStmt.run(JSON.stringify(defaults), row.code);
    }
  }

  // Remove the now-optional vehicle documents from existing required-docs lists
  const docRows = db
    .prepare('SELECT code, required_docs_json FROM ride_vehicle_types')
    .all() as Array<{ code: string; required_docs_json?: string | null }>;
  const updateDocsStmt = db.prepare('UPDATE ride_vehicle_types SET required_docs_json = ? WHERE code = ?');
  for (const row of docRows) {
    let parsed: unknown = [];
    try {
      parsed = JSON.parse(String(row.required_docs_json || '[]'));
    } catch {
      parsed = [];
    }
    const cleaned = stripOptionalVehicleDocs(parsed);
    if (JSON.stringify(cleaned) !== JSON.stringify(parsed)) {
      updateDocsStmt.run(JSON.stringify(cleaned), row.code);
    }
  }

  // Update car Arabic display name only if it's still generic? No — preserve admin edits!
  // Seed additional project vehicle types idempotently (INSERT OR IGNORE never touches existing rows)
  const insertVehicle = db.prepare(`
    INSERT OR IGNORE INTO ride_vehicle_types
      (code, name_ar, name_en, description_ar, icon_key, max_passengers, required_docs_json, routing_profile, is_active, available_zones_json, allowed_services_json, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, '["all"]', ?, ?)
  `);
  const insertFare = db.prepare(`
    INSERT OR IGNORE INTO ride_fare_settings
      (id, vehicle_type, base_fare, per_km_rate, per_min_rate, min_fare, commission_rate, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'system')
  `);

  for (const v of ADDITIONAL_PROJECT_VEHICLES) {
    insertVehicle.run(
      v.code,
      v.name_ar,
      v.name_en,
      v.description_ar,
      v.icon_key,
      v.max_passengers,
      JSON.stringify(v.required_docs),
      v.routing_profile,
      JSON.stringify(v.allowed_services),
      v.sort_order
    );
    insertFare.run(
      `rfs_${v.code}`,
      v.code,
      v.base_fare,
      v.per_km_rate,
      v.per_min_rate,
      v.min_fare,
      v.commission_rate
    );
  }
}

export interface VehicleCompatibilityConfig {
  exists: boolean;
  code: string;
  name_ar: string;
  is_active: boolean;
  allowed_services: VehicleServiceKey[];
}

export function getVehicleTypeCompatibility(vehicleType: string): VehicleCompatibilityConfig {
  const code = String(vehicleType || '').trim().toLowerCase();
  if (!code) {
    return {
      exists: false,
      code: '',
      name_ar: 'مركبة غير محددة',
      is_active: false,
      allowed_services: [],
    };
  }
  let row:
    | { code: string; name_ar?: string; is_active?: number; allowed_services_json?: string }
    | undefined;
  try {
    row = db
      .prepare('SELECT code, name_ar, is_active, allowed_services_json FROM ride_vehicle_types WHERE code = ?')
      .get(code) as typeof row;
  } catch {
    // Vehicle matrix not initialized yet (early boot / isolated tests):
    // fall through to the built-in defaults below instead of throwing.
    row = undefined;
  }

  if (!row) {
    const fallback = DEFAULT_VEHICLE_TYPE_SERVICES[code] || [];
    return {
      exists: false,
      code,
      name_ar: code,
      is_active: fallback.length > 0,
      allowed_services: fallback,
    };
  }

  let parsedServices: VehicleServiceKey[] = [];
  const rawJson = String(row.allowed_services_json || '').trim();
  if (rawJson) {
    parsedServices = normalizeAllowedServices(rawJson);
  } else {
    parsedServices = DEFAULT_VEHICLE_TYPE_SERVICES[code] || [];
  }

  return {
    exists: true,
    code: String(row.code),
    name_ar: String(row.name_ar || code),
    is_active: Number(row.is_active) === 1,
    allowed_services: parsedServices,
  };
}

export function isVehicleCompatibleWithService(
  vehicleType: string,
  serviceType: string
): {
  compatible: boolean;
  reason?: string;
  vehicle_name_ar: string;
  allowed_services: VehicleServiceKey[];
} {
  const normalizedService = normalizeDispatchServiceKey(serviceType);
  const serviceLabel = VEHICLE_SERVICE_LABELS_AR[normalizedService];
  const cfg = getVehicleTypeCompatibility(vehicleType);

  if (!cfg.is_active) {
    return {
      compatible: false,
      reason: `فئة المركبة (${cfg.name_ar}) غير مفعلة حاليًا من إعدادات الإدارة`,
      vehicle_name_ar: cfg.name_ar,
      allowed_services: cfg.allowed_services,
    };
  }

  if (!cfg.allowed_services.includes(normalizedService)) {
    return {
      compatible: false,
      reason: `مركبة الطيار (${cfg.name_ar}) غير مصرح لها بتنفيذ خدمة «${serviceLabel}» حسب إعدادات توافق المركبات`,
      vehicle_name_ar: cfg.name_ar,
      allowed_services: cfg.allowed_services,
    };
  }

  return {
    compatible: true,
    vehicle_name_ar: cfg.name_ar,
    allowed_services: cfg.allowed_services,
  };
}

export function isCaptainCompatibleWithService(
  captain: Record<string, any>,
  serviceType: string
): {
  compatible: boolean;
  reason?: string;
  vehicle_allowed_services: VehicleServiceKey[];
  captain_allowed_services: VehicleServiceKey[];
} {
  const normalizedService = normalizeDispatchServiceKey(serviceType);
  const serviceLabel = VEHICLE_SERVICE_LABELS_AR[normalizedService];
  const vehicleType = String(captain.vehicle_type || '').trim().toLowerCase();

  // 1. Check vehicle-level compatibility from Admin Vehicle Matrix
  const vehicleCheck = isVehicleCompatibleWithService(vehicleType, normalizedService);
  const captainAllowed = normalizeAllowedServices(captain.allowed_services_json);

  if (!vehicleCheck.compatible) {
    return {
      compatible: false,
      reason: vehicleCheck.reason,
      vehicle_allowed_services: vehicleCheck.allowed_services,
      captain_allowed_services: captainAllowed,
    };
  }

  // 2. Check captain's own approved services
  if (!captainAllowed.includes(normalizedService)) {
    return {
      compatible: false,
      reason: `حساب الطيار غير مفعل لاستقبال طلبات «${serviceLabel}»`,
      vehicle_allowed_services: vehicleCheck.allowed_services,
      captain_allowed_services: captainAllowed,
    };
  }

  // 3. For rides, keep strict ride eligibility flag enforcement
  if (normalizedService === 'rides' && Number(captain.is_eligible_for_rides || 0) !== 1) {
    return {
      compatible: false,
      reason: 'الطيار غير مؤهل أو غير مرخص لخدمة المشاوير',
      vehicle_allowed_services: vehicleCheck.allowed_services,
      captain_allowed_services: captainAllowed,
    };
  }

  return {
    compatible: true,
    vehicle_allowed_services: vehicleCheck.allowed_services,
    captain_allowed_services: captainAllowed,
  };
}

export function listCompatibleVehicleCodesForService(serviceType: string): string[] {
  const normalizedService = normalizeDispatchServiceKey(serviceType);
  const rows = db
    .prepare('SELECT code, is_active, allowed_services_json FROM ride_vehicle_types WHERE is_active = 1 ORDER BY sort_order ASC')
    .all() as Array<{ code: string; is_active: number; allowed_services_json?: string }>;
  return rows
    .filter((r) => {
      const allowed = String(r.allowed_services_json || '').trim()
        ? normalizeAllowedServices(r.allowed_services_json)
        : DEFAULT_VEHICLE_TYPE_SERVICES[String(r.code)] || [];
      return allowed.includes(normalizedService);
    })
    .map((r) => String(r.code));
}
