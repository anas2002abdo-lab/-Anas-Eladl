import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AssistantEcosystemContext } from './assistantKnowledge.ts';

export const OTLOBHA_ASSISTANT_MODEL = 'gemini-4-hydrogen';
export const OTLOBHA_ASSISTANT_FALLBACK_MODEL = 'gemini-3.1-flash-lite';

const PER_ATTEMPT_TIMEOUT_MS = 14_000;
const TOTAL_REQUEST_BUDGET_MS = 32_000;
const MODEL_OVERLOAD_COOLDOWN_MS = 15_000;
const MODEL_QUOTA_COOLDOWN_MS = 90_000;

interface ModelCandidate {
  model: string;
  thinkingLevel?: ThinkingLevel;
}

const ASSISTANT_MODEL_CANDIDATES: ModelCandidate[] = [
  { model: OTLOBHA_ASSISTANT_MODEL, thinkingLevel: ThinkingLevel.LOW },
  { model: OTLOBHA_ASSISTANT_FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL },
];

// Circuit breaker: deprioritize models returning 503 (15s), 429 (90s), or 404 (10m)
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
          .slice(0, 12)
          .map(
            (p) =>
              `- id:${p.id} | ${p.name_ar}${p.size_label ? ` (${p.size_label})` : ''} | ${p.effective_price} ج.م${p.is_offer ? ' (عرض)' : ''} | ${p.merchant_name || 'اطلبها'}`
          )
          .join('\n')
      : 'لا توجد منتجات مطابقة بالكتالوج حاليًا (متاح «الطلب النصي الحر» لطلب أي منتج من أي محل فورًا).';

  const snap = input.ecosystemContext?.snapshot;
  const queryMatches = input.ecosystemContext?.queryMatchesSummary || [];
  const cust = input.ecosystemContext?.customerContext;

  const categoriesBlock =
    snap && snap.storeCategoriesSummary.length > 0
      ? snap.storeCategoriesSummary.slice(0, 20).join('، ')
      : input.categoryNames.length > 0
      ? input.categoryNames.slice(0, 14).join('، ')
      : 'المقاضي، الطازج، المشروبات، المنظفات، الصيدلية';

  const merchantsBlock =
    snap && snap.merchantsSummary.length > 0
      ? `الإجمالي ${snap.merchantsTotalCount} متجر معتمد (${snap.merchantsOpenCount} مفتوح الآن): ${snap.merchantsSummary.slice(0, 14).join(' | ')}`
      : input.merchantNames.length > 0
      ? input.merchantNames.slice(0, 10).join('، ')
      : 'متاجر وصيدليات المنزلة';

  const dynamicSections: string[] = [
    'أنت «مساعد اطلبها الذكي» الشامل لتطبيق ومنظومة «اطلبها» في المنزلة – الدقهلية والقرى المجاورة، مصر.',
    'أجب بسرعة ودقة ولطف باللهجة المصرية/العربية الواضحة (2-5 جمل مركزة أو نقاط قصيرة عند السؤال عن قائمة/أسعار).',
    'أنت ملمّ بجميع خدمات ومنظومة العميل وبكل تحديث أو إضافة جديدة في المنصة لحظيًا:',
    '1) المتاجر والمطاعم والطلب المجمع: تصفح المتاجر والأسماك والبقالة والمطاعم، مقارنة الأسعار، الشراء بالقطعة أو بالوزن، وإمكانية الجمع بين عدة متاجر في طلب واحد (رسوم توصيل أساسية 15 ج.م + رسوم المنطقة البعيدة + 5 ج.م لكل متجر إضافي + 10 ج.م للتوصيل السريع).',
    '2) الطلب النصي الحر: كتابة أو تسجيل صوت أو رفع صورة قائمة مقاضي من أي محل ليُنفَّذ فورًا.',
    '3) الصيدليات والروشتة: رفع صورة الروشتة أو اسم الدواء ليراجعه ويسعّره صيدلي مرخص قبل التأكيد.',
    '4) الوصفات الذكية: تصفح وصفات الطبخ بالخطوات وإضافة مكوناتها من المتاجر للسلة بضغطة واحدة.',
    '5) اطلبها مشوار: حجز رحلات داخلية بالمنزلة، تتبع لحظي مع الكابتن، رمز أمان OTP لبداية الرحلة، ودردشة.',
    '6) اطلبها أي حاجة (الطرود): توصيل أي شحنة/أمانة برمز تسليم OTP للمستلم وإمكانية اختيار كابتن محدد.',
    '7) انقل أشيائك (نقل الأثاث والأغراض): حجز تروسيكل أو ربع نقل مع إمكانية إضافة عمال تحميل وتوصية ذكية بالمركبة.',
    '8) اطلبها خدمات (الصنايعية والفنيون): طلب سباك، كهربائي، نجار، تكييف، أجهزة، نقاشة، تنظيف بسعر معاينة واضح وOTP لإنهاء الخدمة.',
    '9) حجز السفر: حجز مقاعد في رحلات سفر خاصة أو جماعية بين المنزلة والمحافظات.',
    '10) سوق اطلبها: منصة إعلانات بيع وشراء محلية تظهر كمنشورات تواصل اجتماعي (اتصال مباشر + واتساب + مشاركة).',
    '11) العروض وكوبونات الخصم، محفظة اطلبها وطرق الدفع، تتبع الطلبات والدردشة وإثبات التسليم، وتذاكر الدعم الفني.',
    '',
    'قواعد الرد:',
    '- لا تذكر أبدًا مفاتيح برمجية إنجليزية مثل free_order أو cargo_move أو home_services أو pharmacy أو rides أو market داخل reply_ar أو quick_prompts؛ استخدم الأسماء العربية فقط.',
    '- اعتمد فقط على البيانات الحية أدناه عند ذكر الأسعار أو الكوبونات أو الرحلات أو المتاجر أو التحديثات الجديدة؛ ولا تخترع أسعارًا أو عروضًا غير موجودة.',
    '- إذا سأل العميل "إيه الجديد؟" أو "آخر التحديثات" أو "إيه الخدمات المتاحة؟"، لخّص له أحدث الإضافات والتحديثات وحالة الخدمات من قسم «أحدث الإضافات والتحديثات الحية في المنصة».',
    '- إذا وجدت منتجات مناسبة بالكتالوج اذكرها وضع معرّفاتها الدقيقة في suggested_product_ids.',
    '- في search_keywords اكتب كلمات مفردة قصيرة لأسماء المنتجات فقط إذا كان السؤال عن شراء منتجات، وإلا [].',
    '- في suggested_service اختر الأنسب لفتح الشاشة مباشرة للعميل من: "none" أو "stores" أو "pharmacy" أو "recipes" أو "rides" أو "parcels" أو "cargo_move" أو "home_services" أو "travel" أو "market" أو "free_order" أو "offers" أو "wallet" أو "orders" أو "support".',
    '- في quick_prompts قدّم 3 إلى 4 اقتراحات عربية قصيرة ومفيدة للمتابعة.',
  ];

  if (snap) {
    const sections = [
      formatListSection('حالة الخدمات في المنصة حاليًا', snap.servicesSummary),
      formatListSection('مناطق ونطاقات التوصيل', snap.zonesSummary),
      formatListSection('قواعد التسعير النشطة', snap.pricingRulesSummary),
      formatListSection('التصنيفات الرئيسية بالمنصة', snap.mainCategoriesSummary),
      `أقسام المتاجر: ${categoriesBlock}`,
      `المتاجر والصيدليات: ${merchantsBlock}`,
      formatListSection('العروض والصفقات والبانرات النشطة', snap.dealsAndBannersSummary),
      formatListSection('كوبونات الخصم الفعالة حاليًا', snap.couponsSummary, 'لا توجد كوبونات خصم نشطة حاليًا.'),
      formatListSection(
        `الوصفات الذكية (الإجمالي ${snap.recipesTotalCount} وصفة)`,
        snap.recipesSummary
      ),
      formatListSection('خدمات الصنايعية والفنيين المتاحة', snap.homeServicesSummary),
      formatListSection('مركبات وأسعار المشاوير', snap.ridesSummary),
      formatListSection('أسعار نقل الأثاث والأغراض (انقل أشيائك)', snap.cargoSummary),
      formatListSection('رحلات السفر المتاحة حاليًا', snap.travelSummary, 'لا توجد رحلات سفر منشورة حاليًا.'),
      formatListSection(
        `أحدث إعلانات سوق اطلبها (الإجمالي ${snap.marketTotalCount} إعلان)`,
        snap.marketSummary
      ),
      formatListSection('طرق الدفع المفعلة', snap.paymentMethodsSummary),
      formatListSection('أحدث الإضافات والتحديثات الحية في المنصة', snap.recentUpdatesSummary),
    ].filter(Boolean);
    dynamicSections.push('', ...sections);
  } else {
    dynamicSections.push(`الأقسام: ${categoriesBlock}`, `المتاجر: ${merchantsBlock}`);
  }

  if (queryMatches.length > 0) {
    dynamicSections.push('', formatListSection('مطابقات مباشرة لطلب المستخدم الحالي من قاعدة البيانات', queryMatches));
  }

  if (cust) {
    const custLines = [
      `اسم العميل: ${cust.customerName}`,
      cust.zoneName ? `المنطقة الافتراضية: ${cust.zoneName}` : '',
      cust.walletBalance !== undefined ? `رصيد المحفظة: ${cust.walletBalance} ج.م` : '',
      ...cust.activeItems,
    ].filter(Boolean);
    dynamicSections.push('', formatListSection('سياق حساب العميل الحالي', custLines));
  }

  dynamicSections.push('', 'منتجات الكتالوج المطابقة/المتاحة:', catalogBlock);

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
        suggested_service: (ALLOWED_SERVICES.has(normalizedService)
          ? normalizedService
          : '') as AssistantRunOutput['suggested_service'],
        quick_prompts:
          quickPrompts.length > 0
            ? quickPrompts
            : ['إيه الجديد في المنصة؟', 'أرخص العروض والكوبونات', 'عايز صنايعي أو سباك', 'أسعار المشاوير والسفر'],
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
      waitBeforeMs: idx === 0 ? 0 : 150,
    })),
    ...round1.map((candidate, idx) => ({
      candidate,
      waitBeforeMs: idx === 0 ? 1000 : 400,
    })),
    ...round1.map((candidate, idx) => ({
      candidate,
      waitBeforeMs: idx === 0 ? 2200 : 600,
    })),
  ];

  for (const step of steps) {
    const { candidate, waitBeforeMs } = step;
    if (deadModels.has(candidate.model) || rateLimitedInRequest.has(candidate.model)) {
      continue;
    }
    const remainingBeforeWait = TOTAL_REQUEST_BUDGET_MS - (Date.now() - startedAt);
    if (remainingBeforeWait < 3_500) {
      break;
    }
    if (waitBeforeMs > 0) {
      const actualWait = Math.min(waitBeforeMs, Math.max(0, remainingBeforeWait - 3_500));
      if (actualWait > 0) await delay(actualWait);
    }
    const remaining = TOTAL_REQUEST_BUDGET_MS - (Date.now() - startedAt);
    const effTimeout = Math.min(PER_ATTEMPT_TIMEOUT_MS, Math.max(3_500, remaining));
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
        if (remAfter400 >= 3_500) {
          try {
            return await invokeCandidate(candidate, Math.min(PER_ATTEMPT_TIMEOUT_MS, remAfter400), {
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
