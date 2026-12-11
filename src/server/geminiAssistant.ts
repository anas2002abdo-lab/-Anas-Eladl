import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AssistantEcosystemContext } from './assistantKnowledge.ts';

export const OTLOBHA_ASSISTANT_MODEL = 'gemini-3.5-flash-lite';
export const OTLOBHA_ASSISTANT_FALLBACK_MODEL = 'gemini-4-hydrogen';

const PRIMARY_ATTEMPT_TIMEOUT_MS = 8_500;
const FALLBACK_ATTEMPT_TIMEOUT_MS = 8_500;
const FAST_RESCUE_TIMEOUT_MS = 6_500;
const TOTAL_REQUEST_BUDGET_MS = 22_000;
const MODEL_OVERLOAD_COOLDOWN_MS = 12_000;
const MODEL_QUOTA_COOLDOWN_MS = 60_000;

interface ModelCandidate {
  model: string;
  thinkingLevel?: ThinkingLevel;
  timeoutMs: number;
}

const ASSISTANT_MODEL_CANDIDATES: ModelCandidate[] = [
  { model: OTLOBHA_ASSISTANT_MODEL, thinkingLevel: ThinkingLevel.LOW, timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS },
  { model: OTLOBHA_ASSISTANT_FALLBACK_MODEL, thinkingLevel: ThinkingLevel.LOW, timeoutMs: FALLBACK_ATTEMPT_TIMEOUT_MS },
  { model: OTLOBHA_ASSISTANT_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: FAST_RESCUE_TIMEOUT_MS },
];

// Circuit breaker: deprioritize models returning 503 (12s), 429 (60s), or 404 (10m)
const modelCooldownUntil = new Map<string, number>();

export type AssistantSuggestedService =
  | ''
  | 'stores'
  | 'pharmacy'
  | 'recipes'
  | 'rides'
  | 'parcels'
  | 'cargo_move'
  | 'home_services'
  | 'travel'
  | 'market'
  | 'free_order'
  | 'offers'
  | 'wallet'
  | 'orders'
  | 'support';

export interface AssistantHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantCatalogProductSummary {
  id: string;
  name_ar: string;
  brand?: string;
  size_label?: string;
  category_name?: string;
  merchant_name?: string;
  effective_price: number;
  base_price: number;
  is_offer: boolean;
  stores_count?: number;
}

export interface AssistantRunInput {
  message: string;
  history?: AssistantHistoryTurn[];
  catalogProducts: AssistantCatalogProductSummary[];
  categoryNames: string[];
  merchantNames: string[];
  zoneName?: string;
  ecosystemContext?: AssistantEcosystemContext;
}

export interface AssistantRunOutput {
  reply_ar: string;
  search_keywords: string[];
  suggested_product_ids: string[];
  suggested_service: AssistantSuggestedService;
  quick_prompts: string[];
  model: string;
}

export interface AssistantAttemptDiagnostic {
  model: string;
  status: number;
  ms: number;
  reason: string;
}

export class GeminiAssistantError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly attempts?: AssistantAttemptDiagnostic[];

  constructor(
    message: string,
    statusCode = 502,
    code = 'GEMINI_UPSTREAM_ERROR',
    attempts?: AssistantAttemptDiagnostic[]
  ) {
    super(message);
    this.name = 'GeminiAssistantError';
    this.statusCode = statusCode;
    this.code = code;
    this.attempts = attempts;
  }
}

let cachedClientKey = '';
let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiAssistantError(
      'مفتاح خدمة الذكاء الاصطناعي غير مضبوط على الخادم. يرجى التأكد من إعداد GEMINI_API_KEY في لوحة الإعدادات (Settings > Secrets).',
      503,
      'API_KEY_MISSING'
    );
  }
  if (!cachedClient || cachedClientKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedClientKey = apiKey;
  }
  return cachedClient;
}

function classifyGeminiError(
  err: unknown,
  attempts?: AssistantAttemptDiagnostic[]
): GeminiAssistantError {
  if (err instanceof GeminiAssistantError) {
    return attempts && !err.attempts
      ? new GeminiAssistantError(err.message, err.statusCode, err.code, attempts)
      : err;
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : JSON.stringify(err ?? '');
  const status = Number((err as any)?.status || (err as any)?.statusCode || 0);
  const upper = rawMsg.toUpperCase();

  if (
    status === 401 ||
    status === 403 ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID')
  ) {
    return new GeminiAssistantError(
      'تعذر المصادقة مع خدمة الذكاء الاصطناعي. يرجى مراجعة مفتاح GEMINI_API_KEY في إعدادات الخادم (Settings > Secrets).',
      503,
      'API_KEY_INVALID',
      attempts
    );
  }

  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) {
    return new GeminiAssistantError(
      'تم تجاوز الحد المسموح لطلبات المساعد الذكي حاليًا. يرجى المحاولة بعد لحظات.',
      429,
      'RESOURCE_EXHAUSTED',
      attempts
    );
  }

  if (status === 404 || upper.includes('NOT_FOUND') || upper.includes('IS NOT FOUND')) {
    return new GeminiAssistantError(
      'نموذج الذكاء الاصطناعي المطلوب غير متاح حاليًا على الخادم.',
      502,
      'MODEL_NOT_FOUND',
      attempts
    );
  }

  if (upper.includes('TIMEOUT') || upper.includes('ABORT')) {
    return new GeminiAssistantError(
      'استغرق الاتصال بخدمة الذكاء الاصطناعي وقتًا أطول من المعتاد. يرجى المحاولة مرة أخرى.',
      504,
      'UPSTREAM_TIMEOUT',
      attempts
    );
  }

  if (status === 400 || upper.includes('INVALID_ARGUMENT')) {
    return new GeminiAssistantError(
      'تعذر معالجة صيغة الطلب. جرّب إعادة صياغة سؤالك بشكل مختصر.',
      400,
      'INVALID_ARGUMENT',
      attempts
    );
  }

  if (
    status === 503 ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED') ||
    upper.includes('UNAVAILABLE')
  ) {
    return new GeminiAssistantError(
      'تشهد خدمة المساعد الذكي ضغطًا مؤقتًا الآن. يرجى الضغط على إعادة المحاولة خلال ثوانٍ.',
      503,
      'UPSTREAM_HIGH_DEMAND',
      attempts
    );
  }

  return new GeminiAssistantError(
    'تعذر الاتصال بخدمة المساعد الذكي حاليًا. يرجى المحاولة مرة أخرى خلال لحظات.',
    502,
    'UPSTREAM_UNAVAILABLE',
    attempts
  );
}

function parseJsonResponseText(raw: string): Record<string, any> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // fall through
      }
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    return null;
  }
}

const ALLOWED_SERVICES = new Set<string>([
  '',
  'stores',
  'pharmacy',
  'recipes',
  'rides',
  'parcels',
  'cargo_move',
  'home_services',
  'travel',
  'market',
  'free_order',
  'offers',
  'wallet',
  'orders',
  'support',
]);

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`GEMINI_TIMEOUT_${ms}MS`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatListSection(title: string, items: string[], fallback?: string): string {
  if (items.length > 0) {
    return `${title}:\n- ${items.join('\n- ')}`;
  }
  return fallback ? `${title}: ${fallback}` : '';
}

export async function runOtlobhaGeminiAssistant(
  input: AssistantRunInput
): Promise<AssistantRunOutput> {
  const ai = getGeminiClient();

  const catalogBlock =
    input.catalogProducts.length > 0
      ? input.catalogProducts
          .slice(0, 8)
          .map(
            (p) =>
              `- id:${p.id} | ${p.name_ar}${p.size_label ? ` (${p.size_label})` : ''} | ${p.effective_price} ج.م${p.is_offer ? ' (عرض)' : ''} | ${p.merchant_name || 'اطلبها'}`
          )
          .join('\n')
      : 'لا توجد منتجات مطابقة بالكتالوج حاليًا.';

  const snap = input.ecosystemContext?.snapshot;
  const queryMatches = input.ecosystemContext?.queryMatchesSummary || [];
  const cust = input.ecosystemContext?.customerContext;

  const enabledServicesSet = new Set<string>(
    snap?.enabledServiceKeys && snap.enabledServiceKeys.length > 0
      ? snap.enabledServiceKeys
      : ['stores', 'pharmacy', 'rides', 'parcels', 'home_services', 'market', 'travel', 'recipes', 'free_order']
  );
  const isSvcOn = (k: string) => {
    if (k === 'cargo_move') return enabledServicesSet.has('parcels');
    if (k === 'offers' || k === 'orders' || k === 'support') return true;
    if (k === 'wallet') return false;
    return enabledServicesSet.has(k);
  };

  // Detect topic intent to keep prompt compact & fast while preserving full accuracy
  const msgLower = input.message.toLowerCase();
  const isOverview =
    /جديد|تحديث|خدمات|متاح|تطبيق|اطلبها|بتقدم|ايه عندك|إيه عندك|ازاي|إزاي|مساعد/.test(msgLower) ||
    msgLower.length <= 18;
  const asksZonesOrPricing =
    isOverview || /توصيل|رسوم|مناطق|قرى|قري|المنزلة|منطقة|سعر|بكام|كم|دليفري/.test(msgLower);
  const asksStoresOrOffers =
    isOverview ||
    /متجر|متاجر|مطعم|مطاعم|محل|سوبر|بقال|عرض|عروض|خصم|كوبون|منتج|ارخص|أرخص|سعر|شراء|اكل|أكل|دواء|صيدل/.test(
      msgLower
    );
  const asksRecipes = /وصف|طبخ|اكلة|أكلة|غداء|عشاء|فطار|مقادير|مطبخ/.test(msgLower);
  const asksRides = /مشوار|مشاوير|توصيل|تاكسي|توكتوك|توك توك|موتوسيكل|عربية|رحلة/.test(msgLower);
  const asksCargo = /نقل|عفش|اثاث|أثاث|تروسيكل|ربع نقل|اغراض|أغراض|طرود|طرد|شحن/.test(msgLower);
  const asksHome = /صنايع|فني|سباك|كهرب|نجار|تكييف|صيان|تنظيف|نقاش|جهاز/.test(msgLower);
  const asksTravel = /سفر|محافظ|القاهر|المنصور|مقعد|ميكروباص|حجز/.test(msgLower);
  const asksMarket = /سوق|اعلان|إعلان|بيع|مستعمل|شقة|موبايل/.test(msgLower);

  const activeServiceBullets: string[] = [];
  if (isSvcOn('stores')) {
    activeServiceBullets.push(
      '• المتاجر والمطاعم: تصفح المتاجر والمطاعم ومقارنة الأسعار والطلب من عدة متاجر في طلب واحد.'
    );
  }
  if (isSvcOn('free_order')) {
    activeServiceBullets.push('• الطلب النصي الحر: كتابة أو تسجيل صوت أو صورة قائمة طلبات من أي محل.');
  }
  if (isSvcOn('pharmacy')) {
    activeServiceBullets.push('• الصيدليات والروشتة: رفع الروشتة أو اسم الدواء للتسعير والتوصيل.');
  }
  if (isSvcOn('recipes')) {
    activeServiceBullets.push('• الوصفات الذكية: وصفات بالخطوات وإضافة المكونات للسلة مباشرة.');
  }
  if (isSvcOn('rides')) {
    activeServiceBullets.push('• اطلبها مشوار: حجز رحلات داخلية بتتبع لحظي ورمز أمان OTP.');
  }
  if (isSvcOn('parcels')) {
    activeServiceBullets.push('• الطرود ونقل الأثاث (انقل أشيائك): توصيل شحنات أو حجز تروسيكل/ربع نقل مع عمال.');
  }
  if (isSvcOn('home_services')) {
    activeServiceBullets.push('• اطلبها خدمات (الصنايعية): سباك، كهربائي، نجار، تكييف، تنظيف وصيانة.');
  }
  if (isSvcOn('travel')) {
    activeServiceBullets.push('• حجز السفر: مقاعد سفر خاصة أو جماعية بين المحافظات.');
  }
  if (isSvcOn('market')) {
    activeServiceBullets.push('• سوق اطلبها: إعلانات بيع وشراء محلية بتواصل مباشر.');
  }

  const allowedSuggestedServices = [
    'none',
    ...Array.from(ALLOWED_SERVICES).filter((s) => s && isSvcOn(s)),
  ];

  const dynamicSections: string[] = [
    'أنت «مساعد اطلبها الذكي» لمنصة «اطلبها» في المنزلة – الدقهلية والقرى المجاورة، مصر.',
    'قدّم إجابة ذكية، دقيقة، ومدروسة باللهجة المصرية/العربية الواضحة والمختصرة (2-4 جمل أو نقاط مركزة عند عرض أسعار/خيارات).',
    'الخدمات المفعلة حاليًا فقط (لا تذكر أو تقترح أبدًا أي خدمة غير موجودة في هذه القائمة):',
    ...activeServiceBullets,
    '',
    'قواعد صارمة:',
    '- لا تكتب أي مفاتيح برمجية إنجليزية داخل reply_ar أو quick_prompts؛ استخدم الأسماء العربية فقط.',
    '- اعتمد فقط على البيانات الحية أدناه ولا تخترع أسعارًا أو عروضًا غير موجودة.',
    '- إذا وجدت منتجات مناسبة بالكتالوج ضع معرّفاتها الدقيقة في suggested_product_ids، واكتب search_keywords لأسماء المنتجات فقط عند البحث عن شراء، وإلا [].',
    `- اختر suggested_service الأنسب من القائمة المفعلة فقط: ${allowedSuggestedServices.map((s) => `"${s}"`).join('، ')}.`,
    '- في quick_prompts قدّم 3 اقتراحات عربية قصيرة ومفيدة للمتابعة تخص الخدمات المفعلة فقط.',
  ];

  if (snap) {
    const sections: string[] = [
      formatListSection('الخدمات المتاحة الآن', snap.servicesSummary),
    ];
    if (asksZonesOrPricing) {
      sections.push(
        formatListSection('مناطق التوصيل', snap.zonesSummary.slice(0, 10)),
        formatListSection('قواعد التسعير', snap.pricingRulesSummary.slice(0, 6))
      );
    }
    if (asksStoresOrOffers && isSvcOn('stores')) {
      const merchantsBlock =
        snap.merchantsSummary.length > 0
          ? `الإجمالي ${snap.merchantsTotalCount} متجر (${snap.merchantsOpenCount} مفتوح الآن): ${snap.merchantsSummary.slice(0, 8).join(' | ')}`
          : input.merchantNames.slice(0, 8).join('، ');
      sections.push(
        `المتاجر المفتوحة: ${merchantsBlock}`,
        formatListSection('العروض النشطة', snap.dealsAndBannersSummary.slice(0, 6)),
        formatListSection('الكوبونات الفعالة', snap.couponsSummary.slice(0, 5), 'لا توجد كوبونات خصم نشطة حاليًا.')
      );
    }
    if ((asksRecipes || isOverview) && isSvcOn('recipes') && snap.recipesSummary.length > 0) {
      sections.push(formatListSection(`الوصفات الذكية (${snap.recipesTotalCount})`, snap.recipesSummary.slice(0, 6)));
    }
    if ((asksHome || isOverview) && isSvcOn('home_services') && snap.homeServicesSummary.length > 0) {
      sections.push(formatListSection('الصنايعية والخدمات المنزلية', snap.homeServicesSummary.slice(0, 8)));
    }
    if ((asksRides || isOverview) && isSvcOn('rides') && snap.ridesSummary.length > 0) {
      sections.push(formatListSection('أسعار المشاوير', snap.ridesSummary.slice(0, 6)));
    }
    if ((asksCargo || isOverview) && isSvcOn('parcels') && snap.cargoSummary.length > 0) {
      sections.push(formatListSection('أسعار نقل الأثاث والأغراض', snap.cargoSummary));
    }
    if ((asksTravel || isOverview) && isSvcOn('travel')) {
      sections.push(formatListSection('رحلات السفر المتاحة', snap.travelSummary.slice(0, 6), 'لا توجد رحلات سفر منشورة حاليًا.'));
    }
    if ((asksMarket || isOverview) && isSvcOn('market') && snap.marketSummary.length > 0) {
      sections.push(formatListSection(`إعلانات سوق اطلبها (${snap.marketTotalCount})`, snap.marketSummary.slice(0, 5)));
    }
    if (isOverview || /دفع|فيزا|كاش|انستاباي|فودافون|محفظة/.test(msgLower)) {
      sections.push(formatListSection('طرق الدفع', snap.paymentMethodsSummary));
    }
    if (isOverview && snap.recentUpdatesSummary.length > 0) {
      sections.push(formatListSection('أحدث التحديثات', snap.recentUpdatesSummary.slice(0, 4)));
    }
    dynamicSections.push('', ...sections.filter(Boolean));
  }

  if (queryMatches.length > 0) {
    dynamicSections.push('', formatListSection('مطابقات مباشرة من قاعدة البيانات', queryMatches.slice(0, 8)));
  }

  if (cust) {
    const custLines = [
      `اسم العميل: ${cust.customerName}`,
      cust.zoneName ? `المنطقة: ${cust.zoneName}` : '',
      ...cust.activeItems.slice(0, 4),
    ].filter(Boolean);
    dynamicSections.push('', formatListSection('حساب العميل', custLines));
  }

  if (isSvcOn('stores')) {
    dynamicSections.push('', 'منتجات الكتالوج المطابقة:', catalogBlock);
  }

  const systemInstruction = dynamicSections.join('\n');

  // Sanitize multi-turn conversation history so Gemini receives strictly alternating user/model turns starting with 'user'
  const rawTurns: Array<{ role: 'user' | 'model'; text: string }> = (input.history || [])
    .filter((h) => h && typeof h.text === 'string' && h.text.trim().length > 0)
    .slice(-6)
    .map((h) => ({
      role: h.role === 'user' ? 'user' : 'model',
      text: h.text.trim().slice(0, 600),
    }));

  const normalizedTurns: Array<{ role: 'user' | 'model'; text: string }> = [];
  for (const turn of rawTurns) {
    if (normalizedTurns.length === 0 && turn.role !== 'user') {
      continue;
    }
    const prev = normalizedTurns[normalizedTurns.length - 1];
    if (prev && prev.role === turn.role) {
      prev.text = `${prev.text}\n${turn.text}`.slice(0, 900);
    } else {
      normalizedTurns.push({ ...turn });
    }
  }

  const currentUserText = input.message.trim().slice(0, 1000);
  const lastNorm = normalizedTurns[normalizedTurns.length - 1];
  if (lastNorm && lastNorm.role === 'user') {
    if (lastNorm.text !== currentUserText) {
      lastNorm.text = `${lastNorm.text}\n${currentUserText}`.slice(0, 1200);
    }
  } else {
    normalizedTurns.push({ role: 'user', text: currentUserText });
  }

  const contents = normalizedTurns.map((t) => ({
    role: t.role,
    parts: [{ text: t.text }],
  }));

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      reply_ar: { type: Type.STRING },
      search_keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
      suggested_product_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
      suggested_service: {
        type: Type.STRING,
        enum: [
          'none',
          'stores',
          'pharmacy',
          'recipes',
          'rides',
          'parcels',
          'cargo_move',
          'home_services',
          'travel',
          'market',
          'free_order',
          'offers',
          'wallet',
          'orders',
          'support',
        ],
      },
      quick_prompts: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: ['reply_ar', 'quick_prompts'],
  };

  const validCatalogIds = new Set(input.catalogProducts.map((p) => p.id));
  const startedAt = Date.now();
  const attempts: AssistantAttemptDiagnostic[] = [];
  const deadModels = new Set<string>();
  let fatalAuthErr: unknown = null;
  let lastTransientErr: unknown = null;
  let lastErr: unknown = null;

  const invokeCandidate = async (
    candidate: ModelCandidate,
    timeoutMs: number,
    options: { strictSchema?: boolean } = {}
  ): Promise<AssistantRunOutput> => {
    const strictSchema = options.strictSchema !== false;
    const t0 = Date.now();
    try {
      const config: Record<string, unknown> = {
        systemInstruction: strictSchema
          ? systemInstruction
          : `${systemInstruction}\n\nأعد النتيجة بصيغة JSON فقط يحتوي على: reply_ar (نص عربي)، search_keywords (مصفوفة كلمات)، suggested_product_ids (مصفوفة معرفات)، suggested_service، quick_prompts (مصفوفة 3-4 اقتراحات).`,
        responseMimeType: 'application/json',
      };
      if (strictSchema) {
        config.responseSchema = responseSchema;
        if (candidate.thinkingLevel) {
          config.thinkingConfig = { thinkingLevel: candidate.thinkingLevel };
        }
      }

      const response = await withTimeout(
        ai.models.generateContent({
          model: candidate.model,
          contents,
          config: config as any,
        }),
        timeoutMs
      );

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new GeminiAssistantError(
          'لم يُرجع المساعد الذكي ردًا نصيًا لهذه الرسالة. يرجى المحاولة مرة أخرى.',
          502,
          'EMPTY_RESPONSE'
        );
      }

      modelCooldownUntil.delete(candidate.model);

      const parsed = parseJsonResponseText(rawText);
      const replyAr = String(parsed?.reply_ar || rawText).trim();
      const rawKeywords = Array.isArray(parsed?.search_keywords) ? parsed.search_keywords : [];
      const rawProductIds = Array.isArray(parsed?.suggested_product_ids) ? parsed.suggested_product_ids : [];
      const rawPrompts = Array.isArray(parsed?.quick_prompts) ? parsed.quick_prompts : [];
      const rawService = String(parsed?.suggested_service || '').trim().toLowerCase();
      const normalizedService = rawService === 'none' ? '' : rawService;

      const suggestedProductIds = rawProductIds
        .map((id: unknown) => String(id || '').trim())
        .filter((id: string) => id.length > 0 && validCatalogIds.has(id))
        .slice(0, 8);

      const searchKeywords = rawKeywords
        .map((k: unknown) => String(k || '').trim())
        .filter((k: string) => k.length >= 2)
        .slice(0, 6);

      const quickPrompts = rawPrompts
        .map((q: unknown) => String(q || '').trim())
        .filter((q: string) => q.length >= 2 && q.length <= 60)
        .slice(0, 4);

      return {
        reply_ar: replyAr,
        search_keywords: searchKeywords,
        suggested_product_ids: suggestedProductIds,
        suggested_service: (ALLOWED_SERVICES.has(normalizedService) && isSvcOn(normalizedService)
          ? normalizedService
          : '') as AssistantRunOutput['suggested_service'],
        quick_prompts:
          quickPrompts.length > 0
            ? quickPrompts
            : ['أرخص العروض المتاحة', 'إيه الخدمات المتاحة دلوقتي؟', 'إزاي أتابع طلبي؟'],
        model: candidate.model,
      };
    } catch (err) {
      lastErr = err;
      const errStatus = Number((err as any)?.status || (err as any)?.statusCode || 0);
      const errMsg = err instanceof Error ? err.message : String(err ?? '');
      const upper = errMsg.toUpperCase();
      const elapsed = Date.now() - t0;

      attempts.push({
        model: `${candidate.model}${strictSchema ? '' : ':json-fallback'}`,
        status: errStatus,
        ms: elapsed,
        reason: errMsg.slice(0, 220),
      });
      console.error(
        `[OtlobhaAssistant] model=${candidate.model} (strict=${strictSchema}) failed (status=${errStatus}, ${elapsed}ms): ${errMsg.slice(0, 240)}`
      );

      if (errStatus === 401 || errStatus === 403 || upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED')) {
        fatalAuthErr = err;
      } else if (errStatus === 404 || upper.includes('NOT_FOUND')) {
        deadModels.add(candidate.model);
        modelCooldownUntil.set(candidate.model, Date.now() + 10 * 60_000);
      } else if (
        errStatus === 503 ||
        errStatus === 429 ||
        upper.includes('HIGH DEMAND') ||
        upper.includes('UNAVAILABLE') ||
        upper.includes('OVERLOADED') ||
        upper.includes('TIMEOUT') ||
        upper.includes('FETCH') ||
        upper.includes('ECONNRESET')
      ) {
        lastTransientErr = err;
        modelCooldownUntil.set(candidate.model, Date.now() + MODEL_OVERLOAD_COOLDOWN_MS);
      }
      throw err;
    }
  };

  /**
   * Single-in-flight sequential failover with multi-wave exponential backoff:
   * - Never fires concurrent requests (protects RPM/quota from self-inflicted 429s).
   * - Wave 1 tries each healthy model in priority order (fast failover on 503/429/404).
   * - If a model rejects strict schema/thinking (400), retries it in plain JSON mode.
   * - Waves 2 & 3 perform exponential-backoff recovery retries within the 32s budget.
   */
  const ready = ASSISTANT_MODEL_CANDIDATES.filter(
    (c) => (modelCooldownUntil.get(c.model) ?? 0) <= startedAt
  );
  const cooled = ASSISTANT_MODEL_CANDIDATES.filter(
    (c) => (modelCooldownUntil.get(c.model) ?? 0) > startedAt
  );
  const round1 = [...ready, ...cooled];
  const rateLimitedInRequest = new Set<string>();

  const steps: Array<{ candidate: ModelCandidate; waitBeforeMs: number }> = [
    ...round1.map((candidate, idx) => ({
      candidate,
      waitBeforeMs: idx === 0 ? 0 : 120,
    })),
    ...round1.map((candidate, idx) => ({
      candidate,
      waitBeforeMs: idx === 0 ? 500 : 250,
    })),
  ];

  for (const step of steps) {
    const { candidate, waitBeforeMs } = step;
    if (deadModels.has(candidate.model) || rateLimitedInRequest.has(candidate.model)) {
      continue;
    }
    const remainingBeforeWait = TOTAL_REQUEST_BUDGET_MS - (Date.now() - startedAt);
    if (remainingBeforeWait < 2_500) {
      break;
    }
    if (waitBeforeMs > 0) {
      const actualWait = Math.min(waitBeforeMs, Math.max(0, remainingBeforeWait - 2_500));
      if (actualWait > 0) await delay(actualWait);
    }
    const remaining = TOTAL_REQUEST_BUDGET_MS - (Date.now() - startedAt);
    const effTimeout = Math.min(candidate.timeoutMs, Math.max(2_500, remaining));
    try {
      return await invokeCandidate(candidate, effTimeout, { strictSchema: true });
    } catch (err) {
      if (fatalAuthErr) {
        throw classifyGeminiError(fatalAuthErr, attempts);
      }
      const errStatus = Number((err as any)?.status || (err as any)?.statusCode || 0);
      const errMsg = String((err as any)?.message || err || '').toUpperCase();
      if (errStatus === 400 || errMsg.includes('INVALID_ARGUMENT')) {
        const remAfter400 = TOTAL_REQUEST_BUDGET_MS - (Date.now() - startedAt);
        if (remAfter400 >= 2_500) {
          try {
            return await invokeCandidate(candidate, Math.min(candidate.timeoutMs, remAfter400), {
              strictSchema: false,
            });
          } catch {
            // Fall through to next candidate/wave
          }
        }
      }
      if (errStatus === 429 || errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('QUOTA')) {
        rateLimitedInRequest.add(candidate.model);
        modelCooldownUntil.set(candidate.model, Date.now() + MODEL_QUOTA_COOLDOWN_MS);
      }
      continue;
    }
  }

  throw classifyGeminiError(fatalAuthErr ?? lastTransientErr ?? lastErr, attempts);
}
