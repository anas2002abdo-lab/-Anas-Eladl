import { db } from './db.ts';
import { getCommissionSettings } from './commissionSystem.ts';
import type { CaptainRecord, DispatchConfig, FinancialModelInput, PricingRule, ServiceZone } from '../shared/types.ts';
import { isCaptainCompatibleWithService } from './vehicleCompatibility.ts';
import { getCaptainWalletBalance } from './captainWalletSystem.ts';

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export interface PriceSimulationInput {
  service_type: 'stores' | 'pharmacy' | 'parcels' | 'rides' | 'market';
  vehicle_type?: 'moto' | 'tuktuk' | 'car';
  zone_id: string;
  distance_km: number;
  waiting_minutes?: number;
  is_express?: boolean;
  basket_or_item_amount?: number;
  apply_peak_override?: number;
}

export function calculateServicePrice(input: PriceSimulationInput) {
  const ruleRow = db
    .prepare(
      `SELECT * FROM pricing_rules
       WHERE service_type = ? AND (vehicle_type = ? OR vehicle_type = 'all') AND is_active = 1
       ORDER BY CASE WHEN vehicle_type = ? THEN 0 ELSE 1 END LIMIT 1`
    )
    .get(input.service_type, input.vehicle_type ?? 'all', input.vehicle_type ?? 'all') as PricingRule | undefined;

  if (!ruleRow) {
    throw new Error('لم يتم العثور على قاعدة تسعير فعالة لهذه الخدمة');
  }

  const zone = db.prepare('SELECT * FROM service_zones WHERE id = ?').get(input.zone_id) as ServiceZone | undefined;
  const remoteFee = input.service_type === 'rides' || input.service_type === 'market' ? 0 : zone?.remote_area_fee ?? 0;
  const peakMultiplier = input.apply_peak_override && input.apply_peak_override > 0 ? input.apply_peak_override : ruleRow.peak_multiplier;
  const basket = Math.max(0, input.basket_or_item_amount ?? 0);

  const commSettings = getCommissionSettings();

  if (input.service_type === 'market') {
    const rawComm = (basket * commSettings.market_commission_pct) / 100;
    return {
      rule_used: ruleRow.title_ar,
      zone_name: zone?.name_ar ?? 'المنزلة',
      item_amount: basket,
      delivery_or_fare_fee: 0,
      remote_area_fee: 0,
      express_fee: 0,
      peak_multiplier: 1,
      customer_total: basket,
      platform_commission: Number(rawComm.toFixed(2)),
      captain_payout: 0,
      merchant_or_seller_payout: Number((basket - rawComm).toFixed(2)),
    };
  }

  if (input.service_type === 'rides') {
    const billableKm = Math.max(0, input.distance_km - ruleRow.base_distance_km);
    const waitingMin = Math.max(0, (input.waiting_minutes ?? 0) - ruleRow.waiting_grace_min);
    const rawFare =
      (ruleRow.base_fee + billableKm * ruleRow.per_km_rate + waitingMin * ruleRow.per_min_waiting_rate) * peakMultiplier;
    const finalFare = Math.max(ruleRow.min_fare, rawFare);
    const platformCommission = (finalFare * commSettings.rides_commission_pct) / 100;
    const captainPayout = finalFare - platformCommission;
    return {
      rule_used: ruleRow.title_ar,
      zone_name: zone?.name_ar ?? 'المنزلة',
      item_amount: 0,
      delivery_or_fare_fee: Number(finalFare.toFixed(2)),
      remote_area_fee: 0,
      express_fee: 0,
      peak_multiplier: peakMultiplier,
      customer_total: Number(finalFare.toFixed(2)),
      platform_commission: Number(platformCommission.toFixed(2)),
      captain_payout: Number(captainPayout.toFixed(2)),
      merchant_or_seller_payout: 0,
    };
  }

  // Stores, Pharmacy, Parcels
  const billableKm = Math.max(0, input.distance_km - ruleRow.base_distance_km);
  const expressFee = input.is_express ? ruleRow.express_fee : 0;
  const rawDelivery = (ruleRow.base_fee + billableKm * ruleRow.per_km_rate + remoteFee + expressFee) * peakMultiplier;
  const deliveryFee = Math.max(ruleRow.min_fare, rawDelivery);

  if (input.service_type === 'parcels') {
    const platformFee = (deliveryFee * commSettings.parcels_commission_pct) / 100;
    const captainPayout = deliveryFee - platformFee;
    return {
      rule_used: ruleRow.title_ar,
      zone_name: zone?.name_ar ?? 'المنزلة',
      item_amount: 0,
      delivery_or_fare_fee: Number(deliveryFee.toFixed(2)),
      remote_area_fee: remoteFee,
      express_fee: expressFee,
      peak_multiplier: peakMultiplier,
      customer_total: Number(deliveryFee.toFixed(2)),
      platform_commission: Number(platformFee.toFixed(2)),
      captain_payout: Number(captainPayout.toFixed(2)),
      merchant_or_seller_payout: 0,
    };
  }

  // Stores & Pharmacy:
  // - Merchant commission applies ONLY to sold products (basket)
  // - Captain commission applies ONLY to delivery fee
  const merchantCommission = (basket * commSettings.default_merchant_commission_pct) / 100;
  const platformDeliveryShare = (deliveryFee * commSettings.captain_delivery_commission_pct) / 100;
  const captainShare = Math.max(0, deliveryFee - platformDeliveryShare);
  const totalPlatformRevenue = merchantCommission + platformDeliveryShare;

  return {
    rule_used: ruleRow.title_ar,
    zone_name: zone?.name_ar ?? 'المنزلة',
    item_amount: basket,
    delivery_or_fare_fee: Number(deliveryFee.toFixed(2)),
    remote_area_fee: remoteFee,
    express_fee: expressFee,
    peak_multiplier: peakMultiplier,
    customer_total: Number((basket + deliveryFee).toFixed(2)),
    platform_commission: Number(totalPlatformRevenue.toFixed(2)),
    captain_payout: Number(captainShare.toFixed(2)),
    merchant_or_seller_payout: Number((basket - merchantCommission).toFixed(2)),
  };
}

export const CAPTAIN_GPS_MAX_AGE_MIN = Math.max(
  2,
  Math.min(120, Math.floor(Number(process.env.CAPTAIN_GPS_MAX_AGE_MIN || 15)) || 15)
);

export const CAPTAIN_GPS_DB_PERSIST_INTERVAL_MS = Math.max(
  15_000,
  Math.floor(Number(process.env.CAPTAIN_GPS_DB_PERSIST_INTERVAL_MS || 90_000)) || 90_000
);

export const CAPTAIN_GPS_DB_PERSIST_MIN_DISTANCE_KM = Math.max(
  0.02,
  Number(process.env.CAPTAIN_GPS_DB_PERSIST_MIN_DISTANCE_KM || 0.08) || 0.08
);

export interface CaptainLocationSnapshot {
  lat: number;
  lng: number;
  updated_at: string; // ISO UTC string
  updated_at_ms: number;
  last_db_persisted_at_ms: number;
  last_db_lat: number;
  last_db_lng: number;
}

// In-memory latest valid captain locations to avoid repetitive DB writes while keeping dispatch fresh
const captainFreshLocationMap = new Map<string, CaptainLocationSnapshot>();

export function isValidGpsCoord(lat: unknown, lng: unknown): boolean {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return false;
  if (Math.abs(nLat) < 0.0001 && Math.abs(nLng) < 0.0001) return false;
  return true;
}

export function parseUtcTimestampMs(raw: unknown): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const normalized = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

export function getCaptainLocationFreshness(
  updatedAt: unknown,
  maxAgeMin = CAPTAIN_GPS_MAX_AGE_MIN,
  nowMs = Date.now()
): { fresh: boolean; ageSec: number | null; ageMin: number | null } {
  const ts = parseUtcTimestampMs(updatedAt);
  if (ts === null) return { fresh: false, ageSec: null, ageMin: null };
  const ageSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  const ageMin = Number((ageSec / 60).toFixed(1));
  return {
    fresh: ageSec <= maxAgeMin * 60,
    ageSec,
    ageMin,
  };
}

export function recordCaptainLocationInMemory(params: {
  captainId: string;
  lat: number;
  lng: number;
  forcePersist?: boolean;
  dbLat?: number | null;
  dbLng?: number | null;
  dbUpdatedAt?: string | null;
}): {
  shouldPersistToDb: boolean;
  updatedAtIso: string;
  movedKm: number;
} {
  const nowMs = Date.now();
  const updatedAtIso = new Date(nowMs).toISOString();
  const existing = captainFreshLocationMap.get(params.captainId);

  const refDbLat = existing
    ? existing.last_db_lat
    : isValidGpsCoord(params.dbLat, params.dbLng)
      ? Number(params.dbLat)
      : NaN;
  const refDbLng = existing
    ? existing.last_db_lng
    : isValidGpsCoord(params.dbLat, params.dbLng)
      ? Number(params.dbLng)
      : NaN;
  const refDbMs = existing
    ? existing.last_db_persisted_at_ms
    : parseUtcTimestampMs(params.dbUpdatedAt) ?? 0;

  const movedKm =
    Number.isFinite(refDbLat) && Number.isFinite(refDbLng)
      ? haversineKm(refDbLat, refDbLng, params.lat, params.lng)
      : 999;

  const elapsedMs = nowMs - refDbMs;
  const shouldPersistToDb =
    Boolean(params.forcePersist) ||
    !refDbMs ||
    movedKm >= CAPTAIN_GPS_DB_PERSIST_MIN_DISTANCE_KM ||
    elapsedMs >= CAPTAIN_GPS_DB_PERSIST_INTERVAL_MS;

  captainFreshLocationMap.set(params.captainId, {
    lat: params.lat,
    lng: params.lng,
    updated_at: updatedAtIso,
    updated_at_ms: nowMs,
    last_db_persisted_at_ms: shouldPersistToDb ? nowMs : refDbMs,
    last_db_lat: shouldPersistToDb ? params.lat : Number.isFinite(refDbLat) ? refDbLat : params.lat,
    last_db_lng: shouldPersistToDb ? params.lng : Number.isFinite(refDbLng) ? refDbLng : params.lng,
  });

  // Cap map size cleanly in case of very large captain fleets
  if (captainFreshLocationMap.size > 15_000) {
    const oldestKey = captainFreshLocationMap.keys().next().value;
    if (oldestKey) captainFreshLocationMap.delete(oldestKey);
  }

  return { shouldPersistToDb, updatedAtIso, movedKm };
}

export function resolveCaptainEffectiveLocation(captain: {
  id: string;
  lat?: unknown;
  lng?: unknown;
  location_updated_at?: unknown;
}): { lat: number | null; lng: number | null; updated_at: string | null } {
  const mem = captainFreshLocationMap.get(String(captain.id));
  const dbTs = parseUtcTimestampMs(captain.location_updated_at) ?? 0;
  if (mem && mem.updated_at_ms >= dbTs && isValidGpsCoord(mem.lat, mem.lng)) {
    return { lat: mem.lat, lng: mem.lng, updated_at: mem.updated_at };
  }
  if (isValidGpsCoord(captain.lat, captain.lng)) {
    return {
      lat: Number(captain.lat),
      lng: Number(captain.lng),
      updated_at: captain.location_updated_at ? String(captain.location_updated_at) : null,
    };
  }
  return { lat: null, lng: null, updated_at: null };
}

export function estimateEtaMinutes(distanceKm: number, vehicleType = 'moto'): number {
  const vt = String(vehicleType || 'moto').toLowerCase();
  const avgSpeedKmh = vt === 'car' ? 28 : vt === 'tuktuk' ? 20 : 25;
  const roadFactor = 1.25;
  const travelMin = ((Math.max(0, distanceKm) * roadFactor) / avgSpeedKmh) * 60;
  return Math.max(2, Math.min(120, Math.round(travelMin + 2)));
}

export function computeOrderEtaSummary(params: {
  orderStatus: string;
  captainId?: string | null;
  captainLat?: unknown;
  captainLng?: unknown;
  captainLocationUpdatedAt?: unknown;
  captainVehicleType?: string | null;
  merchantLat?: unknown;
  merchantLng?: unknown;
  customerLat?: unknown;
  customerLng?: unknown;
  maxLocationAgeMin?: number;
}): {
  tracking_mode: 'eta_only';
  is_approximate: true;
  captain_assigned: boolean;
  location_fresh: boolean;
  eta_to_store_min: number | null;
  eta_to_customer_min: number | null;
  eta_min: number | null;
  distance_to_store_km: number | null;
  distance_to_customer_km: number | null;
  note_ar: string;
  updated_at: string | null;
} {
  const status = String(params.orderStatus || '').toLowerCase();
  const captainAssigned = Boolean(params.captainId);
  const noteAr = 'الوقت المعروض تقديري وقد يتغير حسب ظروف الطريق والتجهيز.';

  const eff = captainAssigned
    ? resolveCaptainEffectiveLocation({
        id: String(params.captainId),
        lat: params.captainLat,
        lng: params.captainLng,
        location_updated_at: params.captainLocationUpdatedAt,
      })
    : { lat: null, lng: null, updated_at: null };

  const freshness = getCaptainLocationFreshness(eff.updated_at, params.maxLocationAgeMin ?? CAPTAIN_GPS_MAX_AGE_MIN);
  const hasMer = isValidGpsCoord(params.merchantLat, params.merchantLng);
  const hasCust = isValidGpsCoord(params.customerLat, params.customerLng);
  // Use the captain's last known position for the customer ETA whenever it is
  // plausible for the service area, even if the last GPS fix is older than the
  // dispatch freshness window; a stale-but-nearby fix still tracks the captain
  // getting closer, while an implausibly far fix (e.g. an old location in
  // another city) is ignored so it never produces a nonsense ETA.
  const capDistToCust =
    eff.lat !== null && eff.lng !== null && hasCust
      ? haversineKm(eff.lat, eff.lng, Number(params.customerLat), Number(params.customerLng))
      : null;
  const capDistToMer =
    eff.lat !== null && eff.lng !== null && hasMer
      ? haversineKm(eff.lat, eff.lng, Number(params.merchantLat), Number(params.merchantLng))
      : null;
  const MAX_PLAUSIBLE_CAPTAIN_DISTANCE_KM = 60;
  const hasCap =
    eff.lat !== null &&
    eff.lng !== null &&
    ((capDistToCust !== null && capDistToCust <= MAX_PLAUSIBLE_CAPTAIN_DISTANCE_KM) ||
      (capDistToMer !== null && capDistToMer <= MAX_PLAUSIBLE_CAPTAIN_DISTANCE_KM));
  const vType = params.captainVehicleType || 'moto';

  let distToStore: number | null = null;
  let etaToStore: number | null = null;
  let distToCustomer: number | null = null;
  let etaToCustomer: number | null = null;

  const isPickedUpOrLater = ['picked_up', 'on_the_way', 'delivering', 'delivered'].includes(status);
  const isFinished = ['delivered', 'cancelled', 'refunded'].includes(status);

  if (!isFinished) {
    if (!isPickedUpOrLater && hasCap && hasMer) {
      distToStore = haversineKm(eff.lat!, eff.lng!, Number(params.merchantLat), Number(params.merchantLng));
      etaToStore = estimateEtaMinutes(distToStore, vType);
    }
    if (isPickedUpOrLater && hasCap && hasCust) {
      // Captain -> customer distance: shrinks as the captain approaches.
      distToCustomer = capDistToCust;
      etaToCustomer = estimateEtaMinutes(distToCustomer!, vType);
    } else if (isPickedUpOrLater && hasMer && hasCust) {
      // No usable captain fix yet: estimate the remaining leg from the store
      // so the customer sees minutes instead of a stuck "calculating" label;
      // it switches to the live captain distance once a fix arrives.
      distToCustomer = haversineKm(
        Number(params.merchantLat),
        Number(params.merchantLng),
        Number(params.customerLat),
        Number(params.customerLng)
      );
      etaToCustomer = estimateEtaMinutes(distToCustomer, vType);
    } else if (!isPickedUpOrLater && hasMer && hasCust) {
      distToCustomer = haversineKm(
        Number(params.merchantLat),
        Number(params.merchantLng),
        Number(params.customerLat),
        Number(params.customerLng)
      );
      const legToCust = estimateEtaMinutes(distToCustomer, vType);
      etaToCustomer = etaToStore !== null ? etaToStore + legToCust : legToCust;
    } else if (hasCap && hasCust) {
      distToCustomer = haversineKm(eff.lat!, eff.lng!, Number(params.customerLat), Number(params.customerLng));
      etaToCustomer = estimateEtaMinutes(distToCustomer, vType);
    }
  }

  return {
    tracking_mode: 'eta_only',
    is_approximate: true,
    captain_assigned: captainAssigned,
    location_fresh: hasCap && freshness.fresh,
    eta_to_store_min: etaToStore,
    eta_to_customer_min: etaToCustomer,
    // Headline ETA is arrival at the customer (store leg + customer leg before pickup).
    eta_min: etaToCustomer ?? etaToStore,
    distance_to_store_km: distToStore,
    distance_to_customer_km: distToCustomer,
    note_ar: noteAr,
    updated_at: eff.updated_at,
  };
}

export function normalizeZoneName(raw: unknown): string {
  return String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[\u064b-\u0652]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function runSmartDispatch(params: {
  service_type: 'stores' | 'pharmacy' | 'parcels' | 'rides' | 'cargo';
  required_vehicle?: string;
  pickup_lat: number;
  pickup_lng: number;
  // Accepted for call-site compatibility only. Anas's rule (2026-12-20):
  // all captains are based in Manzala and deliver anywhere at the app's
  // zone pricing (العزيزة، الطوابرة، المطرية، ...), so neither the
  // delivery zone nor the captain's registered zone may restrict
  // assignment. This value must never be used as an eligibility filter.
  pickup_zone_name?: string;
  prefer_nearest?: boolean;
  max_location_age_min?: number;
  require_fresh_location?: boolean;
  exclude_captain_ids?: string[];
  allowed_captain_ids?: string[];
}) {
  const config = db.prepare('SELECT * FROM dispatch_config WHERE id = ?').get('default') as DispatchConfig & {
    priority_mode?: string;
  };
  const rows = db.prepare('SELECT * FROM captains').all() as Array<
    Omit<CaptainRecord, 'allowed_services' | 'documents' | 'is_eligible_for_rides'> & {
      allowed_services_json: string;
      is_eligible_for_rides: number;
      location_updated_at?: string | null;
    }
  >;

  const busyRideCaptainIds = new Set<string>(
    (
      db
        .prepare(
          `SELECT DISTINCT captain_id FROM trips
           WHERE captain_id IS NOT NULL
             AND status IN ('accepted', 'captain_accepted', 'arrived', 'captain_arrived', 'in_progress')`
        )
        .all() as Array<{ captain_id: string }>
    ).map((r) => String(r.captain_id))
  );
  const manualExcludedIds = new Set<string>((params.exclude_captain_ids || []).map((id) => String(id)));
  const hasAllowedFilter = params.allowed_captain_ids !== undefined;
  const allowedCaptainIds = hasAllowedFilter
    ? new Set<string>((params.allowed_captain_ids || []).map((id) => String(id).trim()).filter(Boolean))
    : null;
  const maxAgeMin = params.max_location_age_min ?? CAPTAIN_GPS_MAX_AGE_MIN;
  const requireFresh = params.require_fresh_location !== false;

  const excluded: Array<{ captain_id: string; captain_name: string; code: string; reason: string }> = [];
  const exclude = (c: (typeof rows)[number], code: string, reason: string) =>
    excluded.push({ captain_id: String(c.id), captain_name: c.full_name, code, reason });
  const staleCaptainIds: string[] = [];
  // Captains who passed every eligibility check (approved, available,
  // financially eligible, service-compatible) but whose recorded GPS is
  // missing, stale, or implausibly far away. If no location-valid
  // candidate exists, any such captain takes the order regardless of
  // the delivery zone or his registered zone: captains are based in
  // Manzala and deliver to every zone at the app's pricing.
  const candidates: Array<{
    captain_id: string;
    full_name: string;
    vehicle_type: string;
    plate_number: string;
    distance_km: number;
    eta_to_pickup_min: number;
    location_age_sec: number | null;
    location_fresh: boolean;
    acceptance_rate: number;
    rating_avg: number;
    idle_minutes: number;
    cash_on_hand: number;
    cash_limit: number;
    score: number;
    fallback_reason?: string;
  }> = [];
  const eligibleFallbackCandidates: typeof candidates = [];
  const pushEligibleFallback = (
    c: (typeof rows)[number],
    distanceKm: number,
    locationAgeSec: number | null,
    reason: string
  ) => {
    eligibleFallbackCandidates.push({
      captain_id: c.id,
      full_name: c.full_name,
      vehicle_type: c.vehicle_type,
      plate_number: c.plate_number,
      distance_km: distanceKm,
      eta_to_pickup_min: estimateEtaMinutes(Math.min(distanceKm, config.max_radius_km), c.vehicle_type),
      location_age_sec: locationAgeSec,
      location_fresh: false,
      acceptance_rate: c.acceptance_rate,
      rating_avg: c.rating_avg,
      idle_minutes: c.idle_minutes,
      cash_on_hand: c.cash_on_hand,
      cash_limit: c.cash_limit,
      score: 0,
      fallback_reason: reason,
    });
  };

  for (const c of rows) {
    if (allowedCaptainIds && !allowedCaptainIds.has(String(c.id))) {
      exclude(c, 'dedicated_captains_only', 'المتجر مخصص لطيارين محددين فقط');
      continue;
    }
    if (manualExcludedIds.has(String(c.id))) {
      exclude(c, 'excluded_previous_attempt', 'تم استبعاده في محاولة ترشيح سابقة');
      continue;
    }
    if (c.verification_status !== 'approved') {
      exclude(c, 'not_approved', `الحساب غير معتمد (${c.verification_status})`);
      continue;
    }
    if (c.availability_status !== 'available') {
      exclude(c, 'not_available', `الحالة ليست متاح (${c.availability_status})`);
      continue;
    }
    if (busyRideCaptainIds.has(String(c.id))) {
      exclude(c, 'busy_ride', 'مشغول حاليًا في مشوار نشط');
      continue;
    }
    const compat = isCaptainCompatibleWithService(c, params.service_type);
    if (!compat.compatible) {
      exclude(
        c,
        'service_incompatible',
        compat.reason || `المركبة أو الحساب غير متوافق مع خدمة ${params.service_type}`
      );
      continue;
    }
    if (params.required_vehicle && String(c.vehicle_type) !== String(params.required_vehicle)) {
      exclude(c, 'vehicle_mismatch', `نوع المركبة (${c.vehicle_type}) لا يطابق المطلوب`);
      continue;
    }
    if (c.cash_on_hand >= c.cash_limit) {
      exclude(
        c,
        'cash_cap_reached',
        `تجاوز السقف النقدي المسموح: معاه ${c.cash_on_hand} ج.م والسقف ${c.cash_limit} ج.م — لازم يسوي قبل طلبات جديدة`
      );
      continue;
    }
    const walletBalance = getCaptainWalletBalance(String(c.id));
    if (walletBalance <= 0) {
      exclude(
        c,
        'wallet_zero_balance',
        `رصيد المحفظة ${walletBalance} ج.م — متوقف عن استقبال الطلبات لحين الشحن`
      );
      continue;
    }

    const effLoc = resolveCaptainEffectiveLocation(c);
    if (effLoc.lat === null || effLoc.lng === null) {
      staleCaptainIds.push(String(c.id));
      pushEligibleFallback(c, config.max_radius_km, null, 'موقع غير متوفر، أُسند لأنه متاح ومؤهل');
      continue;
    }

    const freshness = getCaptainLocationFreshness(effLoc.updated_at, maxAgeMin);
    if (requireFresh && !freshness.fresh) {
      staleCaptainIds.push(String(c.id));
      pushEligibleFallback(
        c,
        haversineKm(params.pickup_lat, params.pickup_lng, effLoc.lat, effLoc.lng),
        freshness.ageSec,
        'موقع قديم، أُسند لأنه متاح ومؤهل مهما كانت منطقة التوصيل'
      );
      continue;
    }

    const distanceKm = haversineKm(params.pickup_lat, params.pickup_lng, effLoc.lat, effLoc.lng);
    if (distanceKm > config.max_radius_km) {
      pushEligibleFallback(c, distanceKm, freshness.ageSec, 'موقع مسجل بعيد، أُسند لأنه متاح ومؤهل مهما كانت منطقة التوصيل');
      continue;
    }

    const proximityScore = Math.max(0, 1 - distanceKm / config.max_radius_km);
    const acceptanceScore = Math.min(1, c.acceptance_rate / 100);
    const ratingScore = Math.min(1, c.rating_avg / 5);
    const idleScore = Math.min(1, c.idle_minutes / 60);

    const totalScore =
      proximityScore * config.weight_proximity +
      acceptanceScore * config.weight_acceptance +
      ratingScore * config.weight_rating +
      idleScore * config.weight_idle_time;

    candidates.push({
      captain_id: c.id,
      full_name: c.full_name,
      vehicle_type: c.vehicle_type,
      plate_number: c.plate_number,
      distance_km: distanceKm,
      eta_to_pickup_min: estimateEtaMinutes(distanceKm, c.vehicle_type),
      location_age_sec: freshness.ageSec,
      location_fresh: freshness.fresh,
      acceptance_rate: c.acceptance_rate,
      rating_avg: c.rating_avg,
      idle_minutes: c.idle_minutes,
      cash_on_hand: c.cash_on_hand,
      cash_limit: c.cash_limit,
      score: Number((totalScore * 100).toFixed(1)),
    });
  }

  const prioritizeNearest = Boolean(params.prefer_nearest) || String(config.priority_mode || '') === 'nearest';
  candidates.sort((a, b) => {
    if (prioritizeNearest && a.distance_km !== b.distance_km) {
      return a.distance_km - b.distance_km;
    }
    if (b.score !== a.score) return b.score - a.score;
    return a.distance_km - b.distance_km;
  });
  if (candidates.length === 0 && eligibleFallbackCandidates.length > 0) {
    eligibleFallbackCandidates.sort(
      (a, b) => b.idle_minutes - a.idle_minutes || b.rating_avg - a.rating_avg || b.acceptance_rate - a.acceptance_rate
    );
    candidates.push(eligibleFallbackCandidates[0]);
  }
  return {
    config,
    winner: candidates[0] ?? null,
    candidates,
    excluded,
    stale_captain_ids: staleCaptainIds,
  };
}

export function calculateFinancialModel(input: FinancialModelInput) {
  const sShare = input.store_share_pct / 100;
  const pShare = input.parcel_share_pct / 100;
  const rShare = input.ride_share_pct / 100;
  const mShare = input.market_share_pct / 100;

  const storeGmvUnit = input.avg_store_basket + input.avg_delivery_fee;
  const storeRevUnit =
    (input.avg_store_basket * input.store_commission_pct) / 100 +
    (input.avg_delivery_fee * input.platform_delivery_share_pct) / 100;
  const storeMerchantUnit = input.avg_store_basket * (1 - input.store_commission_pct / 100);
  const storeCaptainUnit = input.avg_delivery_fee * (1 - input.platform_delivery_share_pct / 100);

  const parcelRevUnit = (input.avg_parcel_fee * input.parcel_commission_pct) / 100;
  const parcelCaptainUnit = input.avg_parcel_fee - parcelRevUnit;

  const rideRevUnit = (input.avg_ride_fare * input.ride_commission_pct) / 100;
  const rideCaptainUnit = input.avg_ride_fare - rideRevUnit;

  const marketRevUnit = (input.avg_market_price * input.market_commission_pct) / 100;
  const marketSellerUnit = input.avg_market_price - marketRevUnit;

  const blendedGmv =
    sShare * storeGmvUnit + pShare * input.avg_parcel_fee + rShare * input.avg_ride_fare + mShare * input.avg_market_price;
  const blendedRev = sShare * storeRevUnit + pShare * parcelRevUnit + rShare * rideRevUnit + mShare * marketRevUnit;
  const blendedMerchantPayable = sShare * storeMerchantUnit + mShare * marketSellerUnit;
  const blendedCaptainPayable = sShare * storeCaptainUnit + pShare * parcelCaptainUnit + rShare * rideCaptainUnit;
  const contributionPerTx = blendedRev - input.variable_cost_per_tx;

  const buildScenario = (label: 'conservative' | 'moderate' | 'optimistic', orders: number, fixedCost: number) => {
    const gmv = orders * blendedGmv;
    const revenue = orders * blendedRev;
    const variableCosts = orders * input.variable_cost_per_tx;
    const contributionMargin = revenue - variableCosts;
    const netProfit = contributionMargin - fixedCost;
    const breakEvenOrders = contributionPerTx > 0 ? Math.ceil(fixedCost / contributionPerTx) : 0;

    return {
      scenario: label,
      orders,
      gmv: Number(gmv.toFixed(0)),
      merchant_payables: Number((orders * blendedMerchantPayable).toFixed(0)),
      captain_payables: Number((orders * blendedCaptainPayable).toFixed(0)),
      platform_revenue: Number(revenue.toFixed(0)),
      variable_costs: Number(variableCosts.toFixed(0)),
      contribution_margin: Number(contributionMargin.toFixed(0)),
      fixed_costs: Number(fixedCost.toFixed(0)),
      break_even_orders: breakEvenOrders,
      net_profit: Number(netProfit.toFixed(0)),
    };
  };

  return {
    unit_economics: {
      blended_gmv: Number(blendedGmv.toFixed(2)),
      blended_platform_revenue: Number(blendedRev.toFixed(2)),
      variable_cost_per_tx: input.variable_cost_per_tx,
      contribution_margin_per_tx: Number(contributionPerTx.toFixed(2)),
    },
    scenarios: [
      buildScenario('conservative', input.monthly_orders_conservative, input.fixed_cost_conservative),
      buildScenario('moderate', input.monthly_orders_moderate, input.fixed_cost_moderate),
      buildScenario('optimistic', input.monthly_orders_optimistic, input.fixed_cost_optimistic),
    ],
  };
}
