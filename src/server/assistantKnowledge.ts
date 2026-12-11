import type { Request } from 'express';
import { db } from './db.ts';
import { optionalAuth } from './auth.ts';
import { normalizeArabicText } from './geoService.ts';

export interface LivePlatformSnapshot {
  generatedAtIso: string;
  enabledServiceKeys: string[];
  servicesSummary: string[];
  zonesSummary: string[];
  pricingRulesSummary: string[];
  mainCategoriesSummary: string[];
  storeCategoriesSummary: string[];
  merchantsSummary: string[];
  merchantsTotalCount: number;
  merchantsOpenCount: number;
  dealsAndBannersSummary: string[];
  couponsSummary: string[];
  recipesSummary: string[];
  recipesTotalCount: number;
  homeServicesSummary: string[];
  homeProvidersCount: number;
  ridesSummary: string[];
  cargoSummary: string[];
  travelSummary: string[];
  marketSummary: string[];
  marketTotalCount: number;
  paymentMethodsSummary: string[];
  recentUpdatesSummary: string[];
}

export interface CustomerPersonalContext {
  customerName: string;
  zoneName?: string;
  walletBalance?: number;
  activeItems: string[];
}

export interface AssistantEcosystemContext {
  snapshot: LivePlatformSnapshot;
  queryMatchesSummary: string[];
  customerContext?: CustomerPersonalContext;
}

const SNAPSHOT_TTL_MS = 60_000;
let knowledgeVersion = 0;
let cachedSnapshot: { version: number; expiresAt: number; data: LivePlatformSnapshot } | null = null;

export function invalidateAssistantKnowledgeCache(): void {
  knowledgeVersion++;
  cachedSnapshot = null;
}

function safeAll<T = Record<string, any>>(sql: string, params: unknown[] = []): T[] {
  try {
    return db.prepare(sql).all(...params) as T[];
  } catch {
    return [];
  }
}

function safeGet<T = Record<string, any>>(sql: string, params: unknown[] = []): T | undefined {
  try {
    return db.prepare(sql).get(...params) as T | undefined;
  } catch {
    return undefined;
  }
}

const SERVICE_CODE_TO_AR: Record<string, string> = {
  stores: 'المتاجر والمطاعم',
  pharmacy: 'الصيدليات والروشتة',
  parcels: 'اطلبها أي حاجة (الطرود)',
  rides: 'اطلبها مشوار',
  cargo_move: 'انقل أشيائك (نقل الأثاث والأغراض)',
  home_services: 'اطلبها خدمات (الصنايعية والفنيون)',
  travel: 'حجز السفر (الخاص والجماعي)',
  market: 'سوق اطلبها',
  recipes: 'الوصفات الذكية',
  free_order: 'الطلب النصي الحر',
  wallet: 'محفظة اطلبها',
};

const MERCHANT_TYPE_AR: Record<string, string> = {
  grocery: 'بقالة وسوبر ماركت',
  supermarket: 'سوبر ماركت',
  restaurant: 'مطعم',
  bakery: 'مخبوزات وحلويات',
  fish: 'أسماك ومأكولات بحرية',
  butcher: 'جزارة ودواجن',
  produce: 'خضار وفواكه',
  pharmacy: 'صيدلية',
  drinks: 'مشروبات وكافيه',
  electronics: 'إلكترونيات',
  fashion: 'ملابس',
};

const ORDER_STATUS_AR: Record<string, string> = {
  pending: 'بانتظار مراجعة التاجر',
  accepted: 'مقبول وجاري التجهيز',
  preparing: 'قيد التجهيز',
  ready: 'جاهز للاستلام',
  assigned_to_captain: 'تم تعيين كابتن',
  picked_up: 'في الطريق إليك مع الكابتن',
  in_transit: 'في الطريق إليك',
  delivered: 'تم التوصيل',
  cancelled: 'ملغي',
  searching: 'جاري البحث عن كابتن',
  captain_assigned: 'تم تعيين كابتن',
  arrived: 'الكابتن وصل لموقع الانطلاق',
  in_progress: 'جاري التنفيذ',
  confirmed: 'مؤكد',
};

function formatApplicableServices(rawJson: unknown): string {
  try {
    const arr = JSON.parse(String(rawJson || '[]'));
    if (!Array.isArray(arr) || arr.length === 0) return 'كل الخدمات';
    return arr.map((k) => SERVICE_CODE_TO_AR[String(k)] || String(k)).join('، ');
  } catch {
    return 'كل الخدمات';
  }
}

export function getLivePlatformSnapshot(): LivePlatformSnapshot {
  const now = Date.now();
  if (
    cachedSnapshot &&
    cachedSnapshot.version === knowledgeVersion &&
    cachedSnapshot.expiresAt > now
  ) {
    return cachedSnapshot.data;
  }

  // 1. Services & availability (ONLY expose currently active/enabled services; paused services are hidden completely)
  const serviceRows = safeAll<Record<string, any>>(
    `SELECT service_key, name_ar, is_enabled, min_order_amount, maintenance_msg_ar, updated_at
     FROM service_configs WHERE service_key != 'wallet' ORDER BY rowid ASC`
  );
  const enabledServiceKeys = serviceRows
    .filter((s) => Number(s.is_enabled) === 1)
    .map((s) => String(s.service_key || '').trim())
    .filter(Boolean);
  const enabledSet = new Set(enabledServiceKeys);
  const isSvcActive = (key: string) => (serviceRows.length === 0 ? true : enabledSet.has(key));

  const servicesSummary = serviceRows
    .filter((s) => Number(s.is_enabled) === 1)
    .map((s) => {
      const minOrd = Number(s.min_order_amount || 0) > 0 ? ` (حد أدنى ${Number(s.min_order_amount)} ج.م)` : '';
      return `${String(s.name_ar || SERVICE_CODE_TO_AR[s.service_key] || s.service_key)}${minOrd}`;
    });

  // 2. Service zones
  const zoneRows = safeAll<Record<string, any>>(
    `SELECT id, name_ar, zone_type, radius_km, remote_area_fee
     FROM service_zones WHERE COALESCE(is_active, 1) = 1 ORDER BY remote_area_fee ASC, name_ar ASC`
  );
  const zonesSummary = zoneRows.map((z) => {
    const fee = Number(z.remote_area_fee || 0);
    return fee > 0 ? `${z.name_ar} (+${fee} ج.م رسوم منطقة بعيدة)` : `${z.name_ar} (توصيل أساسي)`;
  });

  // 3. Pricing rules
  const pricingRows = safeAll<Record<string, any>>(
    `SELECT title_ar, service_type, base_fee, base_distance_km, per_km_rate, min_fare, express_fee
     FROM pricing_rules WHERE COALESCE(is_active, 1) = 1 LIMIT 15`
  );
  const pricingRulesSummary = pricingRows.map((pr) => {
    const parts = [`بداية ${pr.base_fee} ج.م لأول ${pr.base_distance_km} كم`];
    if (Number(pr.per_km_rate || 0) > 0) parts.push(`${pr.per_km_rate} ج.م/كم`);
    if (Number(pr.min_fare || 0) > 0) parts.push(`حد أدنى ${pr.min_fare} ج.م`);
    if (Number(pr.express_fee || 0) > 0) parts.push(`توصيل سريع +${pr.express_fee} ج.م`);
    return `${pr.title_ar}: ${parts.join('، ')}`;
  });

  // 4. Platform main categories & storefront categories
  const mainCatRows = safeAll<Record<string, any>>(
    `SELECT name_ar, description_ar FROM platform_main_categories
     WHERE COALESCE(is_active, 1) = 1 ORDER BY sort_order ASC, name_ar ASC LIMIT 24`
  );
  const mainCategoriesSummary = mainCatRows.map((mc) =>
    mc.description_ar ? `${mc.name_ar} (${String(mc.description_ar).slice(0, 60)})` : String(mc.name_ar)
  );

  const catRows = safeAll<Record<string, any>>(
    `SELECT DISTINCT name_ar FROM categories
     WHERE COALESCE(is_active, 1) = 1 AND COALESCE(scope, 'store') != 'market'
     ORDER BY sort_order ASC LIMIT 28`
  );
  const storeCategoriesSummary = catRows.map((c) => String(c.name_ar || '').trim()).filter(Boolean);

  // 5. Approved merchants summary
  const merchantCountRow = safeGet<{ total: number; open_cnt: number }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN COALESCE(is_open_now, 1) = 1 THEN 1 ELSE 0 END) AS open_cnt
     FROM merchants WHERE verification_status = 'approved'`
  );
  const merchantsTotalCount = Number(merchantCountRow?.total || 0);
  const merchantsOpenCount = Number(merchantCountRow?.open_cnt || 0);

  const merchantRows = safeAll<Record<string, any>>(
    `SELECT business_name_ar, merchant_type, zone_name, is_open_now, supports_free_order, working_hours
     FROM merchants
     WHERE verification_status = 'approved'
     ORDER BY COALESCE(is_open_now, 1) DESC, orders_count DESC
     LIMIT 18`
  );
  const merchantsSummary = merchantRows.map((m) => {
    const typeAr = MERCHANT_TYPE_AR[String(m.merchant_type || '').toLowerCase()] || String(m.merchant_type || 'متجر');
    const stateAr = Number(m.is_open_now ?? 1) === 1 ? 'مفتوح' : 'مغلق حاليًا';
    const freeTag = Number(m.supports_free_order ?? 1) === 1 ? '· يقبل الطلب الحر' : '';
    return `${m.business_name_ar} (${typeAr} - ${m.zone_name || 'المنزلة'} - ${stateAr}${freeTag})`;
  });

  // 6. Active Deals, Banners & Coupons
  const dealRows = safeAll<Record<string, any>>(
    `SELECT d.title_ar, d.subtitle_ar, d.discount_amount, d.discount_percent, d.min_amount, m.business_name_ar
     FROM product_deals d
     LEFT JOIN merchants m ON m.id = d.merchant_id
     WHERE COALESCE(d.is_active, 1) = 1
     ORDER BY d.created_at DESC LIMIT 8`
  );
  const bannerRows = safeAll<Record<string, any>>(
    `SELECT title_ar, subtitle_ar, badge_ar
     FROM storefront_banners WHERE COALESCE(is_active, 1) = 1
     ORDER BY sort_order ASC, created_at DESC LIMIT 6`
  );
  const dealsAndBannersSummary = [
    ...dealRows.map((d) => {
      const disc =
        Number(d.discount_percent || 0) > 0
          ? `خصم ${d.discount_percent}%`
          : Number(d.discount_amount || 0) > 0
          ? `وفر ${d.discount_amount} ج.م`
          : '';
      const store = d.business_name_ar ? ` (${d.business_name_ar})` : '';
      return `عرض: ${d.title_ar}${disc ? ` - ${disc}` : ''}${store}`;
    }),
    ...bannerRows.map((b) => `بانر حالي: ${b.title_ar}${b.subtitle_ar ? ` - ${b.subtitle_ar}` : ''}`),
  ];

  const couponRows = safeAll<Record<string, any>>(
    `SELECT code, discount_type, discount_value, max_discount, min_order_amount, applicable_services_json
     FROM coupons
     WHERE COALESCE(is_active, 1) = 1 AND used_count < usage_limit_total
     ORDER BY discount_value DESC LIMIT 10`
  );
  const couponsSummary = couponRows.map((c) => {
    const val = c.discount_type === 'percentage' ? `${c.discount_value}%` : `${c.discount_value} ج.م`;
    const minAmt = Number(c.min_order_amount || 0) > 0 ? `، حد أدنى ${c.min_order_amount} ج.م` : '';
    const maxDisc = Number(c.max_discount || 0) > 0 ? `، بحد أقصى ${c.max_discount} ج.م` : '';
    const scope = formatApplicableServices(c.applicable_services_json);
    return `كود ${c.code}: خصم ${val}${maxDisc}${minAmt} (على: ${scope})`;
  });

  // 7. Smart Recipes (only if recipes service is enabled)
  const recipesEnabled = isSvcActive('recipes');
  const recipeCountRow = recipesEnabled
    ? safeGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM recipes WHERE COALESCE(is_active, 1) = 1`)
    : undefined;
  const recipesTotalCount = Number(recipeCountRow?.cnt || 0);
  const recipeRows = recipesEnabled
    ? safeAll<Record<string, any>>(
        `SELECT title_ar, category_ar, prep_time_minutes, servings, difficulty_ar
         FROM recipes WHERE COALESCE(is_active, 1) = 1
         ORDER BY sort_order ASC, updated_at DESC LIMIT 8`
      )
    : [];
  const recipesSummary = recipeRows.map(
    (r) => `${r.title_ar} (${r.category_ar} · ${r.prep_time_minutes} دقيقة · ${r.servings} أفراد)`
  );

  // 8. Home Services & Providers (only if home_services is enabled)
  const homeEnabled = isSvcActive('home_services');
  const homeCatRows = homeEnabled
    ? safeAll<Record<string, any>>(
        `SELECT name_ar, description_ar FROM home_service_categories
         WHERE COALESCE(is_active, 1) = 1 ORDER BY sort_order ASC LIMIT 12`
      )
    : [];
  const homeProvidersStats = homeEnabled
    ? safeGet<{ cnt: number; min_fee: number; max_fee: number }>(
        `SELECT COUNT(*) AS cnt, MIN(inspection_fee) AS min_fee, MAX(inspection_fee) AS max_fee
         FROM service_providers WHERE approval_status = 'approved' AND COALESCE(is_available, 1) = 1`
      )
    : undefined;
  const homeProvidersCount = Number(homeProvidersStats?.cnt || 0);
  const homeServicesSummary = homeCatRows.map((hc) => String(hc.name_ar || '').trim()).filter(Boolean);
  if (homeEnabled && homeProvidersCount > 0) {
    homeServicesSummary.push(
      `عدد الفنيين والصنايعية المتاحين الآن: ${homeProvidersCount} (كشف ومعاينة تبدأ من ${Number(homeProvidersStats?.min_fee || 50)} ج.م)`
    );
  }

  // 9. Rides (vehicle types & fares — only if rides is enabled)
  const ridesEnabled = isSvcActive('rides');
  const rideRows = ridesEnabled
    ? safeAll<Record<string, any>>(
        `SELECT vt.name_ar, vt.max_passengers,
                COALESCE(fs.base_fare, 10) AS base_fare,
                COALESCE(fs.per_km_rate, 4) AS per_km_rate,
                COALESCE(fs.min_fare, 15) AS min_fare,
                COALESCE(fs.peak_multiplier, 1) AS peak_multiplier
         FROM ride_vehicle_types vt
         LEFT JOIN ride_fare_settings fs ON fs.vehicle_type = vt.code
         WHERE COALESCE(vt.is_active, 1) = 1
         ORDER BY vt.sort_order ASC LIMIT 8`
      )
    : [];
  const ridesSummary = rideRows.map((rv) => {
    const peak = Number(rv.peak_multiplier || 1) > 1 ? ` · ذروة ×${rv.peak_multiplier}` : '';
    return `${rv.name_ar} (${rv.max_passengers} ركاب): فتح عداد ${rv.base_fare} ج.م + ${rv.per_km_rate} ج.م/كم (حد أدنى ${rv.min_fare} ج.م${peak})`;
  });

  // 10. Cargo Moving (انقل أشيائك — only if parcels is enabled)
  const cargoSummary = isSvcActive('parcels')
    ? [
        'تروسيكل (حتى 450 كجم — كراتين، غسالة، بوتاجاز، مكتب صغير): بداية 55 ج.م + 10 ج.م/كم (حد أدنى 70 ج.م، عامل تحميل اختياري +75 ج.م)',
        'ربع نقل (حتى 1500 كجم — عفش كامل، غرف نوم، ثلاجة كبيرة): بداية 140 ج.م + 18 ج.م/كم (حد أدنى 170 ج.م، عامل تحميل اختياري +90 ج.م)',
      ]
    : [];

  // 11. Intercity Travel (only if travel is enabled)
  const travelRows = isSvcActive('travel')
    ? safeAll<Record<string, any>>(
        `SELECT travel_type, from_city, to_city, departure_time, price, available_seats, car_model
         FROM travel_trips
         WHERE status = 'active' AND available_seats > 0
         ORDER BY created_at DESC LIMIT 8`
      )
    : [];
  const travelSummary = travelRows.map((t) => {
    const kind = t.travel_type === 'private' ? 'رحلة خاصة' : 'سفر جماعي';
    return `${kind}: ${t.from_city} ← ${t.to_city} | الموعد: ${t.departure_time} | السعر: ${t.price} ج.م | مقاعد متاحة: ${t.available_seats}${t.car_model ? ` (${t.car_model})` : ''}`;
  });

  // 12. Otlobha Market (only if market is enabled)
  const marketEnabled = isSvcActive('market');
  const mktCountRow = marketEnabled
    ? safeGet<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM market_listings WHERE moderation_status = 'approved'`)
    : undefined;
  const marketTotalCount = Number(mktCountRow?.cnt || 0);
  const marketRows = marketEnabled
    ? safeAll<Record<string, any>>(
        `SELECT title, price, category_ar, zone_name, condition, is_negotiable
         FROM market_listings WHERE moderation_status = 'approved'
         ORDER BY created_at DESC LIMIT 6`
      )
    : [];
  const marketSummary = marketRows.map(
    (m) =>
      `${m.title} — ${m.price} ج.م (${m.condition === 'new' ? 'جديد' : 'مستعمل'} · ${m.category_ar} · ${m.zone_name}${Number(m.is_negotiable) === 1 ? ' · قابل للتفاوض' : ''})`
  );

  // 13. Payment methods
  const payRow = safeGet<Record<string, any>>(`SELECT * FROM payment_settings LIMIT 1`);
  const paymentMethodsSummary: string[] = [];
  if (payRow) {
    if (Number(payRow.cod_enabled ?? 1) === 1) {
      paymentMethodsSummary.push(`الدفع نقدًا عند الاستلام (حتى ${payRow.cod_max_amount || 5000} ج.م)`);
    }
    if (Number(payRow.network_pos_enabled ?? 1) === 1) {
      paymentMethodsSummary.push(`الفيزا/ماكينة POS مع الكابتن (حد أدنى ${payRow.network_min_amount || 10} ج.م)`);
    }
    if (Number(payRow.wallet_enabled ?? 1) === 1) {
      paymentMethodsSummary.push('محفظة اطلبها');
    }
    if (Number(payRow.vodafone_cash_enabled ?? 0) === 1) {
      paymentMethodsSummary.push('فودافون كاش (إرفاق إيصال التحويل)');
    }
    if (Number(payRow.instapay_enabled ?? 0) === 1) {
      paymentMethodsSummary.push('إنستاباي InstaPay');
    }
    if (Number(payRow.online_card_enabled ?? 0) === 1) {
      paymentMethodsSummary.push('الدفع بالبطاقة أونلاين');
    }
  } else {
    paymentMethodsSummary.push('الدفع نقدًا عند الاستلام، الفيزا مع الكابتن، فودافون كاش، وإنستاباي');
  }

  // 14. Auto-detected Latest Platform Additions & Updates
  const recentUpdatesSummary: string[] = [];

  const latestPromoBroadcasts = safeAll<Record<string, any>>(
    `SELECT title_ar, body_ar, created_at FROM notifications
     WHERE target_app = 'customer' AND recipient_id IS NULL AND category IN ('promo', 'operational')
     ORDER BY created_at DESC LIMIT 4`
  );
  for (const n of latestPromoBroadcasts) {
    recentUpdatesSummary.push(`إشعار/إعلان للمنصة: ${n.title_ar} — ${String(n.body_ar || '').slice(0, 90)}`);
  }

  const latestProducts = safeAll<Record<string, any>>(
    `SELECT p.name_ar, COALESCE(p.sale_price, p.base_price) AS eff_price, m.business_name_ar
     FROM products p
     JOIN merchants m ON m.id = p.merchant_id
     WHERE p.is_available = 1
     ORDER BY p.updated_at DESC, p.created_at DESC LIMIT 5`
  );
  if (latestProducts.length > 0) {
    recentUpdatesSummary.push(
      `أحدث المنتجات المضافة/المحدثة: ${latestProducts
        .map((p) => `${p.name_ar} (${p.eff_price} ج.م - ${p.business_name_ar})`)
        .join('، ')}`
    );
  }

  const latestMainCats = safeAll<Record<string, any>>(
    `SELECT name_ar FROM platform_main_categories
     WHERE COALESCE(is_active, 1) = 1
     ORDER BY updated_at DESC, created_at DESC LIMIT 4`
  );
  if (latestMainCats.length > 0) {
    recentUpdatesSummary.push(
      `أحدث التصنيفات الرئيسية المفعلة: ${latestMainCats.map((c) => c.name_ar).join('، ')}`
    );
  }

  const latestRecipes = safeAll<Record<string, any>>(
    `SELECT title_ar FROM recipes WHERE COALESCE(is_active, 1) = 1 ORDER BY updated_at DESC LIMIT 3`
  );
  if (latestRecipes.length > 0) {
    recentUpdatesSummary.push(
      `أحدث الوصفات المضافة: ${latestRecipes.map((r) => r.title_ar).join('، ')}`
    );
  }

  const recentServiceUpdates = safeAll<Record<string, any>>(
    `SELECT name_ar FROM service_configs WHERE is_enabled = 1 AND service_key != 'wallet' ORDER BY updated_at DESC LIMIT 4`
  );
  if (recentServiceUpdates.length > 0) {
    recentUpdatesSummary.push(
      `خدمات مفعلة حديثًا: ${recentServiceUpdates.map((s) => String(s.name_ar || '')).join('، ')}`
    );
  }

  const snapshot: LivePlatformSnapshot = {
    generatedAtIso: new Date().toISOString(),
    enabledServiceKeys,
    servicesSummary,
    zonesSummary,
    pricingRulesSummary,
    mainCategoriesSummary,
    storeCategoriesSummary,
    merchantsSummary,
    merchantsTotalCount,
    merchantsOpenCount,
    dealsAndBannersSummary,
    couponsSummary,
    recipesSummary,
    recipesTotalCount,
    homeServicesSummary,
    homeProvidersCount,
    ridesSummary,
    cargoSummary,
    travelSummary,
    marketSummary,
    marketTotalCount,
    paymentMethodsSummary,
    recentUpdatesSummary,
  };

  cachedSnapshot = {
    version: knowledgeVersion,
    expiresAt: now + SNAPSHOT_TTL_MS,
    data: snapshot,
  };
  return snapshot;
}

function buildQueryMatches(message: string, tokens: string[]): string[] {
  const norm = normalizeArabicText(message);
  const matches: string[] = [];

  // Match recipes when customer asks about cooking or recipe names
  const recipeTerms = tokens.slice(0, 4);
  const allRecipes = safeAll<Record<string, any>>(
    `SELECT title_ar, category_ar, prep_time_minutes, servings
     FROM recipes WHERE COALESCE(is_active, 1) = 1 LIMIT 50`
  );
  const matchedRecipes = allRecipes.filter((r) => {
    const rn = normalizeArabicText(`${r.title_ar || ''} ${r.category_ar || ''}`);
    return recipeTerms.some((t) => rn.includes(normalizeArabicText(t)));
  });
  if (matchedRecipes.length > 0) {
    matches.push(
      `وصفات مطابقة في قسم الوصفات الذكية: ${matchedRecipes
        .slice(0, 5)
        .map((r) => `${r.title_ar} (${r.prep_time_minutes} دقيقة، ${r.servings} أفراد)`)
        .join(' | ')}`
    );
  }

  // Match home services & providers
  const homeTokens = ['صنايعي', 'فني', 'سباك', 'سباكه', 'كهربا', 'كهربائي', 'تكييف', 'نجار', 'نقاش', 'تنظيف', 'صيانه', 'تصليح', 'غساله', 'ثلاجه'];
  if (homeTokens.some((k) => norm.includes(normalizeArabicText(k))) || tokens.length > 0) {
    const homeCats = safeAll<Record<string, any>>(
      `SELECT id, name_ar FROM home_service_categories WHERE COALESCE(is_active, 1) = 1`
    );
    const matchedCats = homeCats.filter((c) => {
      const cn = normalizeArabicText(c.name_ar || '');
      return tokens.some((t) => cn.includes(normalizeArabicText(t))) || norm.includes(cn);
    });
    if (matchedCats.length > 0) {
      const catIds = matchedCats.map((c) => c.id);
      const ph = catIds.map(() => '?').join(',');
      const providers = safeAll<Record<string, any>>(
        `SELECT display_name_ar, inspection_fee, zone_name, rating_avg
         FROM service_providers
         WHERE approval_status = 'approved' AND COALESCE(is_available, 1) = 1 AND category_id IN (${ph})
         ORDER BY rating_avg DESC LIMIT 5`,
        catIds
      );
      matches.push(
        `أقسام خدمات منزلية مطابقة: ${matchedCats.map((c) => c.name_ar).join('، ')}${
          providers.length > 0
            ? ` — فنيون متاحون: ${providers
                .map((p) => `${p.display_name_ar} (كشف ${p.inspection_fee} ج.م، تقييم ${p.rating_avg})`)
                .join('، ')}`
            : ''
        }`
      );
    }
  }

  // Match travel trips
  const travelCities = safeAll<Record<string, any>>(
    `SELECT travel_type, from_city, to_city, departure_time, price, available_seats, car_model
     FROM travel_trips WHERE status = 'active' AND available_seats > 0 LIMIT 30`
  );
  const matchedTrips = travelCities.filter((t) => {
    const tn = normalizeArabicText(`${t.from_city} ${t.to_city} ${t.car_model || ''}`);
    return tokens.some((tok) => tn.includes(normalizeArabicText(tok)));
  });
  if (matchedTrips.length > 0) {
    matches.push(
      `رحلات سفر مطابقة متاحة للحجز: ${matchedTrips
        .slice(0, 5)
        .map(
          (t) =>
            `${t.from_city} ← ${t.to_city} (${t.travel_type === 'private' ? 'خاص' : 'جماعي'}، ${t.departure_time}، ${t.price} ج.م، ${t.available_seats} مقاعد)`
        )
        .join(' | ')}`
    );
  }

  // Match Otlobha Market listings
  if (tokens.length > 0) {
    const allMkt = safeAll<Record<string, any>>(
      `SELECT title, price, category_ar, zone_name, condition
       FROM market_listings WHERE moderation_status = 'approved'
       ORDER BY created_at DESC LIMIT 40`
    );
    const matchedMkt = allMkt.filter((m) => {
      const mn = normalizeArabicText(`${m.title} ${m.category_ar}`);
      return tokens.some((tok) => mn.includes(normalizeArabicText(tok)));
    });
    if (matchedMkt.length > 0) {
      matches.push(
        `منشورات مطابقة في سوق اطلبها: ${matchedMkt
          .slice(0, 5)
          .map((m) => `${m.title} (${m.price} ج.م - ${m.zone_name})`)
          .join(' | ')}`
      );
    }
  }

  // Match merchants directly by name
  const allMerchants = safeAll<Record<string, any>>(
    `SELECT business_name_ar, merchant_type, zone_name, is_open_now, working_hours
     FROM merchants WHERE verification_status = 'approved' LIMIT 80`
  );
  const matchedMerchants = allMerchants.filter((m) => {
    const mn = normalizeArabicText(m.business_name_ar || '');
    return tokens.some((tok) => tok.length >= 2 && mn.includes(normalizeArabicText(tok)));
  });
  if (matchedMerchants.length > 0) {
    matches.push(
      `متاجر مطابقة في المنصة: ${matchedMerchants
        .slice(0, 6)
        .map(
          (m) =>
            `${m.business_name_ar} (${MERCHANT_TYPE_AR[m.merchant_type] || m.merchant_type} - ${m.zone_name} - ${
              Number(m.is_open_now ?? 1) === 1 ? 'مفتوح الآن' : 'مغلق حاليًا'
            } - ساعات العمل: ${m.working_hours || '09:00 ص - 12:00 م'})`
        )
        .join(' | ')}`
    );
  }

  return matches;
}

function buildCustomerPersonalContext(req: Request): CustomerPersonalContext | undefined {
  const auth = optionalAuth(req);
  if (!auth || auth.role !== 'customer') return undefined;

  const cust = safeGet<Record<string, any>>(
    `SELECT id, full_name, phone, default_zone_id FROM customers WHERE id = ?`,
    [auth.id]
  );
  const zoneRow = cust?.default_zone_id
    ? safeGet<{ name_ar: string }>(`SELECT name_ar FROM service_zones WHERE id = ?`, [cust.default_zone_id])
    : undefined;
  const walletRow = safeGet<{ available_balance: number }>(
    `SELECT available_balance FROM wallets WHERE user_id = ?`,
    [auth.id]
  );

  const activeItems: string[] = [];

  const activeOrders = safeAll<Record<string, any>>(
    `SELECT order_number, merchant_name, status, total_amount
     FROM orders
     WHERE customer_id = ? AND status NOT IN ('delivered', 'cancelled')
     ORDER BY created_at DESC LIMIT 3`,
    [auth.id]
  );
  for (const o of activeOrders) {
    activeItems.push(
      `طلب نشط #${o.order_number} من ${o.merchant_name}: ${ORDER_STATUS_AR[o.status] || o.status} (${o.total_amount} ج.م)`
    );
  }

  const activeTrips = safeAll<Record<string, any>>(
    `SELECT trip_number, vehicle_type, status, estimated_fare
     FROM trips
     WHERE customer_id = ? AND status NOT IN ('completed', 'cancelled')
     ORDER BY created_at DESC LIMIT 2`,
    [auth.id]
  );
  for (const t of activeTrips) {
    activeItems.push(`مشوار نشط #${t.trip_number}: ${ORDER_STATUS_AR[t.status] || t.status} (${t.estimated_fare} ج.م)`);
  }

  const activeParcels = safeAll<Record<string, any>>(
    `SELECT delivery_number, item_category, status, delivery_fee
     FROM deliveries
     WHERE customer_id = ? AND status NOT IN ('delivered', 'cancelled')
     ORDER BY created_at DESC LIMIT 2`,
    [auth.id]
  );
  for (const d of activeParcels) {
    activeItems.push(`طرد نشط #${d.delivery_number} (${d.item_category}): ${ORDER_STATUS_AR[d.status] || d.status}`);
  }

  const activeHomeServices = safeAll<Record<string, any>>(
    `SELECT request_number, category_name_ar, status
     FROM home_service_requests
     WHERE customer_id = ? AND status NOT IN ('completed', 'cancelled')
     ORDER BY created_at DESC LIMIT 2`,
    [auth.id]
  );
  for (const hs of activeHomeServices) {
    activeItems.push(
      `طلب صيانة/فني نشط #${hs.request_number} (${hs.category_name_ar}): ${ORDER_STATUS_AR[hs.status] || hs.status}`
    );
  }

  const activeCargo = safeAll<Record<string, any>>(
    `SELECT request_number, final_vehicle, vehicle_choice, status
     FROM cargo_move_requests
     WHERE customer_id = ? AND status NOT IN ('delivered', 'cancelled')
     ORDER BY created_at DESC LIMIT 2`,
    [auth.id]
  );
  for (const c of activeCargo) {
    activeItems.push(
      `طلب نقل أغراض نشط #${c.request_number}: ${ORDER_STATUS_AR[c.status] || c.status}`
    );
  }

  const activeTravel = safeAll<Record<string, any>>(
    `SELECT b.ticket_number, b.seats_booked, b.status, t.from_city, t.to_city, t.departure_time
     FROM travel_bookings b
     JOIN travel_trips t ON t.id = b.travel_trip_id
     WHERE b.customer_id = ? AND b.status = 'confirmed'
     ORDER BY b.created_at DESC LIMIT 2`,
    [auth.id]
  );
  for (const tb of activeTravel) {
    activeItems.push(
      `حجز سفر مؤكد (${tb.from_city} ← ${tb.to_city} - ${tb.departure_time}، ${tb.seats_booked} مقعد)`
    );
  }

  return {
    customerName: String(cust?.full_name || auth.fullName || 'عميل اطلبها'),
    zoneName: zoneRow?.name_ar,
    walletBalance: walletRow ? Number(walletRow.available_balance || 0) : undefined,
    activeItems,
  };
}

export function buildAssistantEcosystemContext(
  req: Request,
  message: string,
  tokens: string[]
): AssistantEcosystemContext {
  const snapshot = getLivePlatformSnapshot();
  const queryMatchesSummary = buildQueryMatches(message, tokens);
  const customerContext = buildCustomerPersonalContext(req);
  return {
    snapshot,
    queryMatchesSummary,
    customerContext,
  };
}
