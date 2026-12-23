import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { db, recordAuditLog, uid } from './db.ts';
import { assertServiceEnabled } from './serviceControl.ts';
import { deductCaptainWalletForCompletedWork } from './captainWalletSystem.ts';
import { getCommissionSettings } from './commissionSystem.ts';
import { ALL_ADMIN_ROLES, isOrderDispatchAdmin, requireAuth, requireRole } from './auth.ts';
import { isCaptainCompatibleWithService } from './vehicleCompatibility.ts';
import { isValidGpsCoord, recordCaptainLocationInMemory, runSmartDispatch } from './engines.ts';
import {
  extractIdempotencyKey,
  saveIdempotentResponse,
  sendIdempotentReplayIfExists,
} from './idempotency.ts';
import {
  broadcastOpenTaskToAvailableCaptainsWhatsApp,
  notifyCaptainTaskWhatsApp,
} from './whatsappService.ts';

export type CargoVehicleChoice = string;
export type CargoVehicleFinal = string;
export const CARGO_WORKERS_SERVICE_ID = 'hsvc_cargo_loading_unloading';
export const CARGO_OFFER_TIMEOUT_SEC = 90;
export type CargoScheduleType = 'immediate' | 'scheduled';
export type CargoMoveStatus =
  | 'pending'
  | 'captain_assigned'
  | 'driver_on_the_way'
  | 'loading'
  | 'in_transit'
  | 'delivered'
  | 'cancelled';

export interface CargoMovingDeps {
  broadcastToRooms?: (rooms: string[], payload: Record<string, unknown>) => void;
  enqueueSystemPushNotification?: (payload: {
    targetApp: 'customer' | 'merchant' | 'captain' | 'admin';
    recipientId?: string | null;
    titleAr: string;
    bodyAr: string;
    category?: 'alert' | 'compliance' | 'operational' | 'promo';
    deepLink?: string;
    urgentOrder?: boolean;
    extraData?: Record<string, string>;
  }) => void;
  checkRateLimit?: (key: string, max: number, windowMs: number) => { allowed: boolean; retryAfterSec: number };
  getClientIp?: (req: Request) => string;
}

const VALID_STATUSES = new Set<string>([
  'pending',
  'captain_assigned',
  'driver_on_the_way',
  'loading',
  'in_transit',
  'delivered',
  'cancelled',
]);

const ALLOWED_IMAGE_MIME_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB per photo
const MAX_PHOTOS_PER_REQUEST = 5;

export interface CargoVehicleSetting {
  id: string; name_ar: string; subtitle_ar: string; capacity_ar: string;
  captain_vehicle_type: string; base_fare: number; per_km: number;
  min_fare: number; worker_fee: number; is_active: boolean; sort_order: number;
}
export interface CargoSettings { vehicles: CargoVehicleSetting[]; worker_service_id: string; worker_fee: number | null; }
const DEFAULT_CARGO_SETTINGS: CargoSettings = {
  worker_service_id: CARGO_WORKERS_SERVICE_ID,
  // أنس 2026-12-23: one dashboard control for the loading/unloading
  // worker wage. null = fall back to each vehicle's worker_fee.
  worker_fee: null,
  vehicles: [
    { id:'tricycle', name_ar:'تروسيكل', subtitle_ar:'مناسب للأغراض المتوسطة والكراتين والأجهزة الصغيرة', capacity_ar:'حتى ~450 كجم · كراتين / غسالة / بوتاجاز / مكتب صغير', captain_vehicle_type:'tricycle', base_fare:55, per_km:10, min_fare:70, worker_fee:75, is_active:true, sort_order:1 },
    { id:'quarter_truck', name_ar:'ربع نقل', subtitle_ar:'مناسب للأثاث الكامل والأجهزة الكبيرة والحمولات الثقيلة', capacity_ar:'حتى ~1500 كجم · غرف نوم / أنتريه / ثلاجة كبيرة / نقل عفش', captain_vehicle_type:'quarter_truck', base_fare:140, per_km:18, min_fare:170, worker_fee:90, is_active:true, sort_order:2 },
  ],
};
function ensureCargoSettingsTable(): void {
  db.exec("CREATE TABLE IF NOT EXISTS home_services_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')");
}
function normalizeCargoSettings(raw: unknown): CargoSettings {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const rows = Array.isArray(obj.vehicles) ? obj.vehicles : [];
  const seen = new Set<string>(); const vehicles: CargoVehicleSetting[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = String(r.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g,'_').slice(0,60);
    const name = String(r.name_ar || '').trim().slice(0,80);
    if (!id || !name || seen.has(id) || id === 'help_me_choose') continue;
    seen.add(id);
    const num=(v:unknown,d:number)=>{const n=Number(v);return Number.isFinite(n)&&n>=0?Math.round(n*100)/100:d;};
    vehicles.push({ id, name_ar:name, subtitle_ar:String(r.subtitle_ar||'').trim().slice(0,180),
      capacity_ar:String(r.capacity_ar||'').trim().slice(0,180),
      captain_vehicle_type:String(r.captain_vehicle_type||id).trim().slice(0,60)||id,
      base_fare:num(r.base_fare,0), per_km:num(r.per_km,0), min_fare:num(r.min_fare,0),
      worker_fee:num(r.worker_fee,0), is_active:r.is_active!==false && r.is_active!==0,
      sort_order:Number.isFinite(Number(r.sort_order))?Number(r.sort_order):vehicles.length+1 });
  }
  const rawWorkerFee = obj.worker_fee === null || obj.worker_fee === undefined || obj.worker_fee === ''
    ? null : Number(obj.worker_fee);
  return { vehicles: vehicles.length?vehicles.sort((a,b)=>a.sort_order-b.sort_order):structuredClone(DEFAULT_CARGO_SETTINGS.vehicles),
    worker_fee: rawWorkerFee !== null && Number.isFinite(rawWorkerFee) && rawWorkerFee >= 0
      ? Math.round(rawWorkerFee * 100) / 100 : null,
    worker_service_id:String(obj.worker_service_id||CARGO_WORKERS_SERVICE_ID).trim()||CARGO_WORKERS_SERVICE_ID };
}
export function getCargoSettings(): CargoSettings {
  try { ensureCargoSettingsTable();
    const row=db.prepare("SELECT value FROM home_services_settings WHERE key='cargo_settings_v1'").get() as {value?:string}|undefined;
    if(row?.value) return normalizeCargoSettings(JSON.parse(row.value));
  } catch {}
  return structuredClone(DEFAULT_CARGO_SETTINGS);
}
export function saveCargoSettings(raw: unknown): CargoSettings {
  const next=normalizeCargoSettings(raw);
  if(!next.vehicles.some(v=>v.is_active)) throw new Error('لازم عربية واحدة مفعلة على الأقل في إعدادات نقل الأغراض');
  ensureCargoSettingsTable();
  db.prepare("INSERT INTO home_services_settings (key,value) VALUES ('cargo_settings_v1',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
  return next;
}
export function activeCargoVehicles(): CargoVehicleSetting[] { return getCargoSettings().vehicles.filter(v=>v.is_active); }
function cargoVehicleById(id: unknown, activeOnly=false): CargoVehicleSetting|null {
  const key=String(id||'').trim();
  return getCargoSettings().vehicles.find(v=>v.id===key && (!activeOnly||v.is_active))||null;
}

export function initCargoMovingSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cargo_move_media (
      id TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      data_url TEXT NOT NULL,
      byte_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cargo_move_requests (
      id TEXT PRIMARY KEY,
      request_number TEXT UNIQUE NOT NULL,
      customer_id TEXT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL DEFAULT '',
      zone_id TEXT NOT NULL DEFAULT 'zn_city_center',
      vehicle_choice TEXT NOT NULL,
      recommended_vehicle TEXT,
      final_vehicle TEXT,
      ai_recommendation_json TEXT,
      pickup_address TEXT NOT NULL,
      pickup_lat REAL,
      pickup_lng REAL,
      dropoff_address TEXT NOT NULL,
      dropoff_lat REAL,
      dropoff_lng REAL,
      distance_km REAL NOT NULL DEFAULT 3.5,
      items_description TEXT NOT NULL DEFAULT '',
      photos_json TEXT NOT NULL DEFAULT '[]',
      needs_workers INTEGER NOT NULL DEFAULT 0,
      workers_count INTEGER NOT NULL DEFAULT 0,
      floor_notes TEXT NOT NULL DEFAULT '',
      schedule_type TEXT NOT NULL DEFAULT 'immediate',
      scheduled_at TEXT,
      base_fare REAL NOT NULL DEFAULT 0,
      distance_fare REAL NOT NULL DEFAULT 0,
      workers_fare REAL NOT NULL DEFAULT 0,
      estimated_total REAL NOT NULL DEFAULT 0,
      estimated_min_total REAL,
      estimated_max_total REAL,
      final_total REAL,
      status TEXT NOT NULL DEFAULT 'pending',
      captain_id TEXT,
      captain_name TEXT,
      captain_phone TEXT,
      captain_vehicle_plate TEXT,
      captain_lat REAL,
      captain_lng REAL,
      delivery_otp TEXT NOT NULL,
      customer_confirmed_at TEXT,
      delivered_at TEXT,
      cancelled_at TEXT,
      cancellation_reason TEXT,
      admin_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_cargo_moves_customer ON cargo_move_requests(customer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_cargo_moves_captain ON cargo_move_requests(captain_id, status);
    CREATE INDEX IF NOT EXISTS idx_cargo_moves_status ON cargo_move_requests(status, created_at DESC);
  `);
  const cols = new Set((db.prepare('PRAGMA table_info(cargo_move_requests)').all() as Array<{name:string}>).map(c=>c.name));
  const add=(name:string,ddl:string)=>{ if(!cols.has(name)) db.exec(`ALTER TABLE cargo_move_requests ADD COLUMN ${ddl}`); };
  add('offered_captain_id','offered_captain_id TEXT');
  add('offered_captain_name','offered_captain_name TEXT');
  add('offer_expires_at','offer_expires_at TEXT');
  add('rejected_captain_ids_json',"rejected_captain_ids_json TEXT NOT NULL DEFAULT '[]'");
  add('captain_accepted_at','captain_accepted_at TEXT');
  add('workers_json',"workers_json TEXT NOT NULL DEFAULT '[]'");
  add('workers_service_id','workers_service_id TEXT');
  add('workers_dispatch_at','workers_dispatch_at TEXT');
  add('workers_notified_at','workers_notified_at TEXT');
  add('items_json',"items_json TEXT NOT NULL DEFAULT '[]'");
  ensureCargoSettingsTable();
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  // Multiply straight-line distance by 1.25 to approximate real road distance inside El Manzala & villages
  return Math.max(0.8, Number((R * c * 1.25).toFixed(2)));
}

function resolveDistanceKm(params: {
  pickup_lat?: unknown;
  pickup_lng?: unknown;
  dropoff_lat?: unknown;
  dropoff_lng?: unknown;
  zone_id?: unknown;
}): { distance_km: number; is_estimated_by_zone: boolean } {
  const pLat = Number(params.pickup_lat);
  const pLng = Number(params.pickup_lng);
  const dLat = Number(params.dropoff_lat);
  const dLng = Number(params.dropoff_lng);
  if (
    Number.isFinite(pLat) &&
    Number.isFinite(pLng) &&
    Number.isFinite(dLat) &&
    Number.isFinite(dLng) &&
    Math.abs(pLat) <= 90 &&
    Math.abs(dLat) <= 90 &&
    Math.abs(pLng) <= 180 &&
    Math.abs(dLng) <= 180 &&
    (pLat !== 0 || pLng !== 0) &&
    (dLat !== 0 || dLng !== 0)
  ) {
    return { distance_km: haversineKm(pLat, pLng, dLat, dLng), is_estimated_by_zone: false };
  }
  const zoneId = String(params.zone_id || 'zn_city_center').trim();
  return {
    distance_km: zoneId === 'zn_city_center' ? 3.2 : 7.5,
    is_estimated_by_zone: true,
  };
}

export interface VehicleFareBreakdown {
  vehicle_type: CargoVehicleFinal;
  name_ar: string;
  subtitle_ar: string;
  capacity_ar: string;
  distance_km: number;
  base_fare: number;
  distance_fare: number;
  workers_count: number;
  worker_unit_fee: number;
  workers_fare: number;
  total_fare: number;
}

export function calculateVehicleBreakdown(
  vehicle: CargoVehicleFinal, distanceKm: number, needsWorkers: boolean, workersCount: number
): VehicleFareBreakdown {
  const cfg = cargoVehicleById(vehicle) || DEFAULT_CARGO_SETTINGS.vehicles[0];
  const safeWorkers = needsWorkers ? Math.min(10, Math.max(1, Math.round(workersCount || 1))) : 0;
  const distanceFare = Math.round(distanceKm * cfg.per_km);
  const tripSubtotal = Math.max(cfg.min_fare, cfg.base_fare + distanceFare);
  const unitWorkerFee = getCargoSettings().worker_fee ?? cfg.worker_fee;
  const workersFare = safeWorkers * unitWorkerFee;
  return { vehicle_type:cfg.id, name_ar:cfg.name_ar, subtitle_ar:cfg.subtitle_ar, capacity_ar:cfg.capacity_ar,
    distance_km:distanceKm, base_fare:cfg.base_fare, distance_fare:Math.max(0,tripSubtotal-cfg.base_fare),
    workers_count:safeWorkers, worker_unit_fee:unitWorkerFee, workers_fare:workersFare,
    total_fare:tripSubtotal+workersFare };
}
export function estimateCargoMovePricing(input: {
  vehicle_choice?: unknown; recommended_vehicle?: unknown; pickup_lat?: unknown; pickup_lng?: unknown;
  dropoff_lat?: unknown; dropoff_lng?: unknown; zone_id?: unknown; needs_workers?: unknown;
  workers_count?: unknown; schedule_type?: unknown;
}) {
  const settings=getCargoSettings(); const active=settings.vehicles.filter(v=>v.is_active);
  const rawChoice=String(input.vehicle_choice||active[0]?.id||'tricycle').trim();
  const vehicleChoice=rawChoice==='help_me_choose'||active.some(v=>v.id===rawChoice)?rawChoice:(active[0]?.id||'tricycle');
  const rawRec=String(input.recommended_vehicle||'').trim();
  const recommendedVehicle=active.some(v=>v.id===rawRec)?rawRec:null;
  const needsWorkers=Boolean(input.needs_workers);
  const workersCount=needsWorkers?Math.min(10,Math.max(1,Number(input.workers_count)||1)):0;
  const scheduleType:CargoScheduleType=String(input.schedule_type)==='scheduled'?'scheduled':'immediate';
  const {distance_km,is_estimated_by_zone}=resolveDistanceKm(input);
  const options:Record<string,VehicleFareBreakdown>={};
  for(const v of active) options[v.id]=calculateVehicleBreakdown(v.id,distance_km,needsWorkers,workersCount);
  const effectiveVehicle=vehicleChoice!=='help_me_choose'?vehicleChoice:recommendedVehicle;
  const selected=effectiveVehicle?options[effectiveVehicle]||null:null;
  const totals=Object.values(options).map(o=>o.total_fare);
  return { vehicle_choice:vehicleChoice, effective_vehicle:effectiveVehicle, distance_km, is_estimated_by_zone,
    needs_workers:needsWorkers, workers_count:workersCount, schedule_type:scheduleType, selected,
    estimated_total:selected?selected.total_fare:(totals[0]||0),
    estimated_min_total:totals.length?Math.min(...totals):0,
    estimated_max_total:totals.length?Math.max(...totals):0,
    options, vehicles:active, worker_service_id:settings.worker_service_id, worker_fee:settings.worker_fee };
}

function validateAndPersistCargoPhotos(rawPhotos: unknown): string[] {
  if (!Array.isArray(rawPhotos) || rawPhotos.length === 0) return [];
  if (rawPhotos.length > MAX_PHOTOS_PER_REQUEST) {
    throw new Error(`الحد الأقصى للصور المرفقة هو ${MAX_PHOTOS_PER_REQUEST} صور فقط`);
  }

  const savedUrls: string[] = [];
  const insertStmt = db.prepare(
    'INSERT INTO cargo_move_media (id, mime_type, data_url, byte_size) VALUES (?, ?, ?, ?)'
  );

  for (const item of rawPhotos) {
    const val = String(item || '').trim();
    if (!val) continue;

    // Allow already-persisted local cargo media paths
    if (/^\/api\/public\/cargo-media\/cm_[a-f0-9]{16,32}$/i.test(val)) {
      savedUrls.push(val);
      continue;
    }

    const match = val.match(ALLOWED_IMAGE_MIME_RE);
    if (!match) {
      throw new Error('صيغة الصورة غير مدعومة. يرجى إرفاق صور بصيغة JPG أو PNG أو WEBP فقط');
    }
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const base64Clean = match[2].replace(/\s+/g, '');
    const byteSize = Math.floor((base64Clean.length * 3) / 4);
    if (byteSize === 0 || byteSize > MAX_PHOTO_BYTES) {
      throw new Error('حجم إحدى الصور يتجاوز الحد المسموح (5 ميجابايت)');
    }
    const mediaId = `cm_${crypto.randomBytes(10).toString('hex')}`;
    const normalizedDataUrl = `data:${mimeType};base64,${base64Clean}`;
    insertStmt.run(mediaId, mimeType, normalizedDataUrl, byteSize);
    savedUrls.push(`/api/public/cargo-media/${mediaId}`);
  }

  return savedUrls;
}

function parseInlineImagePartsForAi(rawPhotos: unknown): Array<{ mimeType: string; data: string }> {
  if (!Array.isArray(rawPhotos)) return [];
  const parts: Array<{ mimeType: string; data: string }> = [];
  for (const item of rawPhotos.slice(0, 4)) {
    const val = String(item || '').trim();
    if (!val) continue;
    const match = val.match(ALLOWED_IMAGE_MIME_RE);
    if (!match) {
      throw new Error('صيغة الصورة غير مدعومة للتحليل. يرجى استخدام JPG أو PNG أو WEBP فقط');
    }
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const data = match[2].replace(/\s+/g, '');
    const byteSize = Math.floor((data.length * 3) / 4);
    if (byteSize === 0 || byteSize > MAX_PHOTO_BYTES) {
      throw new Error('حجم الصورة يتجاوز الحد المسموح (5 ميجابايت)');
    }
    parts.push({ mimeType, data });
  }
  return parts;
}

let cachedGeminiKey = '';
let cachedGeminiClient: GoogleGenAI | null = null;

function getCargoGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error('مفتاح خدمة الذكاء الاصطناعي (GEMINI_API_KEY) غير مضبوط على الخادم حاليًا');
    (err as any).statusCode = 503;
    throw err;
  }
  if (!cachedGeminiClient || cachedGeminiKey !== apiKey) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedGeminiKey = apiKey;
  }
  return cachedGeminiClient;
}

async function recommendCargoVehicleWithGemini(params: {
  items_description: string;
  imageParts: Array<{ mimeType: string; data: string }>;
  floor_notes?: string;
}) {
  const ai = getCargoGeminiClient();
  const promptText = [
    'أنت خبير نقل أثاث وبضائع في تطبيق «اطلبها» (خدمة انقل أشيائك) بمدينة المنزلة في مصر.',
    'مهمتك تحليل وصف الأغراض والصور المرفقة (إن وُجدت) وترشيح أنسب وسيلة نقل من خيارين فقط:',
    '1) "tricycle" (تروسيكل): مناسب للأحمال الخفيفة والمتوسطة (حتى ~450 كجم أو جهاز واحد/اثنين مثل غسالة أو بوتاجاز أو 3-10 كراتين أو مكتب صغير أو كرسيين).',
    '2) "quarter_truck" (ربع نقل): مناسب للأثاث الكبير أو المتعدد (أنتريه، غرفة نوم، دولاب كبير، ثلاجة كبيرة مع أجهزة أخرى، أكثر من 10 كراتين كبيرة، نقل شقة أو محل، أو مواد ثقيلة/طويلة).',
    '',
    `وصف العميل للأغراض: ${params.items_description || '(لم يكتب وصفًا — اعتمد على الصور المرفقة)'}`,
    params.floor_notes ? `ملاحظات الدور والسلالم: ${params.floor_notes}` : '',
    '',
    'أجب بصيغة JSON مطابقة للمخطط بدقة، وباللهجة المصرية الواضحة والمهذبة في reason_ar و tips_ar.',
  ]
    .filter(Boolean)
    .join('\n');

  const contents: Array<Record<string, unknown>> = [{ text: promptText }];
  for (const img of params.imageParts) {
    contents.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    });
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          recommended_vehicle: {
            type: Type.STRING,
            enum: ['tricycle', 'quarter_truck'],
          },
          confidence: {
            type: Type.STRING,
            enum: ['high', 'medium', 'low'],
          },
          reason_ar: {
            type: Type.STRING,
          },
          suggested_needs_workers: {
            type: Type.BOOLEAN,
          },
          suggested_workers_count: {
            type: Type.INTEGER,
          },
          tips_ar: {
            type: Type.STRING,
          },
        },
        required: [
          'recommended_vehicle',
          'confidence',
          'reason_ar',
          'suggested_needs_workers',
          'suggested_workers_count',
          'tips_ar',
        ],
      },
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('لم يرجع نموذج التحليل نتيجة صالحة، يرجى المحاولة مرة أخرى');
  }
  const parsed = JSON.parse(rawText) as {
    recommended_vehicle?: string;
    confidence?: string;
    reason_ar?: string;
    suggested_needs_workers?: boolean;
    suggested_workers_count?: number;
    tips_ar?: string;
  };

  const recommended: CargoVehicleFinal =
    parsed.recommended_vehicle === 'quarter_truck' ? 'quarter_truck' : 'tricycle';
  const workersCount = parsed.suggested_needs_workers
    ? Math.min(10, Math.max(1, Number(parsed.suggested_workers_count) || 1))
    : 0;

  return {
    recommended_vehicle: recommended,
    recommended_vehicle_ar: cargoVehicleById(recommended)?.name_ar || recommended,
    confidence: parsed.confidence || 'medium',
    reason_ar: String(parsed.reason_ar || '').trim() || `نرشح لك ${cargoVehicleById(recommended)?.name_ar || recommended} بناءً على الأغراض الموضحة.`,
    suggested_needs_workers: Boolean(parsed.suggested_needs_workers),
    suggested_workers_count: workersCount,
    tips_ar: String(parsed.tips_ar || '').trim(),
    model: 'gemini-4-hydrogen',
  };
}

function serializeCargoMoveRow(row: Record<string, unknown>, options: { includeOtp?: boolean } = {}) {
  let photos: string[] = [];
  try {
    const parsed = JSON.parse(String(row.photos_json || '[]'));
    if (Array.isArray(parsed)) photos = parsed.map((p) => String(p));
  } catch {
    photos = [];
  }

  let aiRecommendation: Record<string, unknown> | null = null;
  if (row.ai_recommendation_json) {
    try {
      aiRecommendation = JSON.parse(String(row.ai_recommendation_json));
    } catch {
      aiRecommendation = null;
    }
  }

  const parseArr=(v:unknown)=>{try{const x=JSON.parse(String(v||'[]'));return Array.isArray(x)?x:[];}catch{return[];}};
  const workers=parseArr(row.workers_json);
  const items=parseArr(row.items_json);
  const finalVehicle = row.final_vehicle ? String(row.final_vehicle) : null;
  const recommendedVehicle = row.recommended_vehicle ? String(row.recommended_vehicle) : null;
  const vehicleChoice = String(row.vehicle_choice || 'tricycle');

  const out: Record<string, unknown> = {
    id: row.id,
    request_number: row.request_number,
    customer_id: row.customer_id,
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    zone_id: row.zone_id,
    vehicle_choice: vehicleChoice,
    recommended_vehicle: recommendedVehicle,
    final_vehicle: finalVehicle,
    vehicle_label_ar: cargoVehicleById(finalVehicle||vehicleChoice)?.name_ar ||
      (recommendedVehicle ? `ساعدني أختار (مقترح: ${cargoVehicleById(recommendedVehicle)?.name_ar||recommendedVehicle})` : 'ساعدني أختار'),
    ai_recommendation: aiRecommendation,
    pickup_address: row.pickup_address,
    pickup_lat: row.pickup_lat,
    pickup_lng: row.pickup_lng,
    dropoff_address: row.dropoff_address,
    dropoff_lat: row.dropoff_lat,
    dropoff_lng: row.dropoff_lng,
    distance_km: Number(row.distance_km || 0),
    items_description: row.items_description || '',
    items,
    workers,
    workers_service_id: row.workers_service_id || null,
    workers_dispatch_at: row.workers_dispatch_at || null,
    workers_notified_at: row.workers_notified_at || null,
    workers_accepted_count: workers.filter((w:any)=>w.status==='accepted'||w.status==='arrived').length,
    workers_arrived_count: workers.filter((w:any)=>w.status==='arrived').length,
    photos,
    needs_workers: Boolean(row.needs_workers),
    workers_count: Number(row.workers_count || 0),
    floor_notes: row.floor_notes || '',
    schedule_type: row.schedule_type || 'immediate',
    scheduled_at: row.scheduled_at || null,
    base_fare: Number(row.base_fare || 0),
    distance_fare: Number(row.distance_fare || 0),
    workers_fare: Number(row.workers_fare || 0),
    estimated_total: Number(row.estimated_total || 0),
    estimated_min_total: row.estimated_min_total != null ? Number(row.estimated_min_total) : null,
    estimated_max_total: row.estimated_max_total != null ? Number(row.estimated_max_total) : null,
    final_total: row.final_total != null ? Number(row.final_total) : Number(row.estimated_total || 0),
    status: row.status,
    captain_id: row.captain_id || null,
    captain_name: row.captain_name || null,
    captain_phone: row.captain_phone || null,
    captain_vehicle_plate: row.captain_vehicle_plate || null,
    offered_captain_id: row.offered_captain_id || null,
    offered_captain_name: row.offered_captain_name || null,
    offer_expires_at: row.offer_expires_at || null,
    captain_accepted_at: row.captain_accepted_at || null,
    captain_lat: row.captain_lat != null ? Number(row.captain_lat) : null,
    captain_lng: row.captain_lng != null ? Number(row.captain_lng) : null,
    customer_confirmed_at: row.customer_confirmed_at || null,
    delivered_at: row.delivered_at || null,
    cancelled_at: row.cancelled_at || null,
    cancellation_reason: row.cancellation_reason || null,
    admin_notes: row.admin_notes || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  if (options.includeOtp) {
    out.delivery_otp = row.delivery_otp;
  }

  return out;
}

export interface CargoAutoAssignResult {
  assigned: boolean;
  offered?: boolean;
  captain_id: string | null;
  captain_name: string | null;
  reason_ar: string;
  excluded: Array<{ captain_id: string; captain_name: string; code: string; reason: string }>;
}

// A scheduled move is auto-assigned once it is due within this lead time,
// so the captain is not tied up days ahead and the customer still gets a
// named captain before the appointment.
const CARGO_AUTO_ASSIGN_LEAD_MS = 60 * 60 * 1000;
// Marker an admin unassign leaves behind so the periodic sweep does not
// immediately re-assign a move the admin deliberately took off a captain.
export const CARGO_AUTO_ASSIGN_OFF_MARKER = '[auto-assign:off]';

function notifyCargoAdmin(
  deps: CargoMovingDeps,
  row: Record<string, unknown>,
  titleAr: string,
  bodyAr: string,
  category: 'alert' | 'operational' = 'operational'
): void {
  deps.broadcastToRooms?.(['admin:all'], {
    type: 'cargo:updated',
    cargo_move: serializeCargoMoveRow(row, { includeOtp: true }),
  });
  deps.enqueueSystemPushNotification?.({
    targetApp: 'admin',
    recipientId: null,
    titleAr,
    bodyAr,
    category,
    extraData: { deep_link: 'cargo_move', cargo_move_id: String(row.id) },
  });
}


export interface CargoWorkerAssignment { provider_id:string; name:string; phone:string; avatar_url:string; rating_avg:number; rating_count:number; status:'invited'|'accepted'|'arrived'|'declined'; invited_at:string; responded_at?:string|null; arrived_at?:string|null; }
function parseWorkers(row:Record<string,unknown>):CargoWorkerAssignment[]{try{const x=JSON.parse(String(row.workers_json||'[]'));return Array.isArray(x)?x:[];}catch{return[];}}
function saveWorkers(moveId:string,workers:CargoWorkerAssignment[],notified=false){
  db.prepare(`UPDATE cargo_move_requests SET workers_json=?, workers_notified_at=CASE WHEN ? THEN COALESCE(workers_notified_at,datetime('now')) ELSE workers_notified_at END, updated_at=datetime('now') WHERE id=?`).run(JSON.stringify(workers),notified?1:0,moveId);
}
function workerCandidates(row:Record<string,unknown>,exclude:Set<string>){
  const serviceId=String(row.workers_service_id||getCargoSettings().worker_service_id);
  let rows:Array<Record<string,any>>=[];
  try{rows=db.prepare(`SELECT p.* FROM service_providers p JOIN service_provider_services s ON s.provider_id=p.id
    WHERE s.service_id=? AND p.approval_status='approved' AND COALESCE(p.is_available,1)=1`).all(serviceId) as Array<Record<string,any>>;}catch{return[];}
  const lat=Number(row.pickup_lat),lng=Number(row.pickup_lng);
  return rows.filter(r=>!exclude.has(String(r.id))).sort((a,b)=>{
    const d=(r:any)=>Number.isFinite(lat)&&Number.isFinite(lng)&&r.lat!=null&&r.lng!=null?haversineKm(lat,lng,Number(r.lat),Number(r.lng)):1e9;
    return d(a)-d(b)||Number(b.rating_avg||0)-Number(a.rating_avg||0);
  });
}
/** Invite exactly the number of workers the customer asked for. A decline
 * invites the next provider of the configured services-section job. */
export function dispatchCargoWorkers(moveId:string,deps:CargoMovingDeps={},force=false):number{
  initCargoMovingSchema();
  const row=db.prepare('SELECT * FROM cargo_move_requests WHERE id=?').get(moveId) as Record<string,unknown>|undefined;
  if(!row||!row.needs_workers||Number(row.workers_count||0)<1||['delivered','cancelled'].includes(String(row.status)))return 0;
  const due=row.workers_dispatch_at?Date.parse(String(row.workers_dispatch_at)):NaN;
  if(!force&&Number.isFinite(due)&&due>Date.now())return 0;
  const needed=Number(row.workers_count); let workers=parseWorkers(row);
  const active=workers.filter(w=>['invited','accepted','arrived'].includes(w.status));
  if(active.length>=needed)return 0;
  const exclude=new Set(workers.map(w=>w.provider_id));
  // A provider already committed to another active cargo job is not invited twice.
  try{const busy=db.prepare(`SELECT workers_json FROM cargo_move_requests WHERE id<>? AND status NOT IN ('delivered','cancelled')`).all(moveId) as Array<{workers_json:string}>;
    for(const b of busy){try{for(const w of JSON.parse(b.workers_json||'[]'))if(['invited','accepted','arrived'].includes(w.status))exclude.add(String(w.provider_id));}catch{}}}catch{}
  const candidates=workerCandidates(row,exclude); let invited=0;
  for(const c of candidates){
    if(active.length+invited>=needed)break;
    const w:CargoWorkerAssignment={provider_id:String(c.id),name:String(c.display_name_ar||c.full_name||'عامل تحميل وتنزيل'),phone:String(c.phone||''),avatar_url:String(c.avatar_url||''),rating_avg:Number(c.rating_avg||0),rating_count:Number(c.rating_count||0),status:'invited',invited_at:new Date().toISOString(),responded_at:null,arrived_at:null};
    workers.push(w);invited++;
    deps.broadcastToRooms?.([`merchant:${w.provider_id}`,`service_provider:${w.provider_id}`],{type:'cargo:worker_invited',cargo_move:serializeCargoMoveRow({...row,workers_json:JSON.stringify(workers)})});
    deps.enqueueSystemPushNotification?.({targetApp:'merchant',recipientId:w.provider_id,titleAr:`مهمة تحميل وتنزيل ${row.request_number}`,bodyAr:`${row.pickup_address} ← ${row.dropoff_address} — اضغط للقبول أو الرفض`,category:'operational',deepLink:'cargo_worker',urgentOrder:true,extraData:{deep_link:'cargo_worker',cargo_move_id:moveId,urgent_order:'1',order_number:String(row.request_number||''),zone_name:String(row.pickup_address||''),items_count:String(needed),payment_method_ar:'عامل تحميل وتنزيل'}});
  }
  if(invited)saveWorkers(moveId,workers,true);
  if(active.length+invited<needed){
    notifyCargoAdmin(deps,{...row,workers_json:JSON.stringify(workers)},`عمال طلب النقل ${row.request_number} لسه ما اكتملوش`,`المطلوب ${needed} عامل، والمدعوين/المقبولين ${active.length+invited} — مفيش مقدمين خدمة تحميل وتنزيل متاحين كفاية دلوقتي`,'alert');
  }
  return invited;
}
export function respondCargoWorker(moveId:string,providerId:string,action:'accept'|'decline'|'arrived',deps:CargoMovingDeps={}){
  initCargoMovingSchema();
  const row=db.prepare('SELECT * FROM cargo_move_requests WHERE id=?').get(moveId) as Record<string,unknown>|undefined;
  if(!row)return{ok:false,error:'طلب النقل غير موجود'};
  let workers=parseWorkers(row); const w=workers.find(x=>x.provider_id===providerId);
  if(!w)return{ok:false,error:'الدعوة دي مش موجهة ليك'};
  if(action==='accept'){if(w.status==='declined')return{ok:false,error:'الدعوة اترفضت قبل كده'};w.status=w.status==='arrived'?'arrived':'accepted';w.responded_at=new Date().toISOString();}
  if(action==='decline'){w.status='declined';w.responded_at=new Date().toISOString();}
  if(action==='arrived'){if(w.status!=='accepted'&&w.status!=='arrived')return{ok:false,error:'اقبل المهمة الأول قبل تأكيد الوصول'};w.status='arrived';w.arrived_at=new Date().toISOString();}
  saveWorkers(moveId,workers);
  const updated=db.prepare('SELECT * FROM cargo_move_requests WHERE id=?').get(moveId) as Record<string,unknown>;
  const rooms=['admin:all']; if(updated.customer_id)rooms.push(`customer:${updated.customer_id}`); if(updated.captain_id)rooms.push(`captain:${updated.captain_id}`); if(updated.offered_captain_id)rooms.push(`captain:${updated.offered_captain_id}`);
  deps.broadcastToRooms?.(rooms,{type:'cargo:updated',cargo_move:serializeCargoMoveRow(updated)});
  if(action==='decline')dispatchCargoWorkers(moveId,deps,true);
  return{ok:true,cargo_move:serializeCargoMoveRow(db.prepare('SELECT * FROM cargo_move_requests WHERE id=?').get(moveId) as Record<string,unknown>)};
}
function workersReady(row:Record<string,unknown>,arrived=false):boolean{
  if(!row.needs_workers||Number(row.workers_count||0)<1)return true;
  const workers=parseWorkers(row); const n=workers.filter(w=>arrived?w.status==='arrived':(w.status==='accepted'||w.status==='arrived')).length;
  return n>=Number(row.workers_count);
}

/**
 * Offer a pending cargo move to the best available cargo captain
 * (approved, available, authorized for cargo, exact vehicle match, not
 * already on an active cargo move, financially eligible — the same
 * eligibility engine as product orders, nearest first), and always keep
 * the admin informed: assigned (with the captain's name) or still
 * pending (with the exclusion reasons). Manual admin assignment stays
 * available afterwards to reassign or unassign.
 */
export function autoAssignCargoMove(
  moveId: string, deps: CargoMovingDeps = {}, options: { notifyAdminOnFailure?: boolean } = {}
): CargoAutoAssignResult {
  initCargoMovingSchema();
  const fail=(reason_ar:string,excluded:CargoAutoAssignResult['excluded']=[]):CargoAutoAssignResult=>{
    const row=db.prepare('SELECT * FROM cargo_move_requests WHERE id=?').get(moveId) as Record<string,unknown>|undefined;
    if(row&&options.notifyAdminOnFailure!==false)notifyCargoAdmin(deps,row,`طلب نقل أغراض ${row.request_number} لسه من غير سواق`,reason_ar,'alert');
    return{assigned:false,offered:false,captain_id:null,captain_name:null,reason_ar,excluded};
  };
  const row=db.prepare('SELECT * FROM cargo_move_requests WHERE id=?').get(moveId) as Record<string,unknown>|undefined;
  if(!row)return{assigned:false,offered:false,captain_id:null,captain_name:null,reason_ar:'طلب النقل غير موجود',excluded:[]};
  if(row.captain_id)return{assigned:true,offered:false,captain_id:String(row.captain_id),captain_name:row.captain_name?String(row.captain_name):null,reason_ar:'السواق قبل الطلب',excluded:[]};
  if(String(row.status)!=='pending')return{assigned:false,offered:false,captain_id:null,captain_name:null,reason_ar:'الطلب مش في انتظار سواق',excluded:[]};
  if(row.offered_captain_id&&row.offer_expires_at&&Date.parse(String(row.offer_expires_at))>Date.now())
    return{assigned:false,offered:true,captain_id:String(row.offered_captain_id),captain_name:row.offered_captain_name?String(row.offered_captain_name):null,reason_ar:'الطلب معروض على سواق ومستني قبوله أو رفضه',excluded:[]};
  if(String(row.admin_notes||'').includes(CARGO_AUTO_ASSIGN_OFF_MARKER))return{assigned:false,offered:false,captain_id:null,captain_name:null,reason_ar:'الإدارة وقفت الإسناد التلقائي للطلب ده',excluded:[]};
  // أنس: scheduled move — driver is offered immediately; only workers wait until one hour before.
  const neededVehicleId=cargoVehicleById(row.final_vehicle,true)?.id||cargoVehicleById(row.recommended_vehicle,true)?.id||null;
  if(!neededVehicleId)return fail('العميل اختار «ساعدني أختار» من غير ترشيح عربية، فالطلب مستني الإدارة تحدد العربية');
  const vehicle=cargoVehicleById(neededVehicleId,true)!;
  let rejected:string[]=[];try{rejected=JSON.parse(String(row.rejected_captain_ids_json||'[]'));}catch{}
  const pickupLat=Number(row.pickup_lat),pickupLng=Number(row.pickup_lng);
  const dispatch=runSmartDispatch({service_type:'cargo',required_vehicle:vehicle.captain_vehicle_type,
    pickup_lat:Number.isFinite(pickupLat)&&pickupLat!==0?pickupLat:31.15,
    pickup_lng:Number.isFinite(pickupLng)&&pickupLng!==0?pickupLng:31.93,prefer_nearest:true,exclude_captain_ids:rejected});
  const busy=new Set((db.prepare(`SELECT captain_id FROM cargo_move_requests WHERE captain_id IS NOT NULL AND status IN ('captain_assigned','driver_on_the_way','loading','in_transit')
    UNION SELECT offered_captain_id FROM cargo_move_requests WHERE offered_captain_id IS NOT NULL AND id<>? AND status='pending'`).all(moveId) as Array<{captain_id:string}>).map(r=>String(r.captain_id)));
  const winner=dispatch.candidates.find(c=>!busy.has(String(c.captain_id)))||null;
  const excluded=[...dispatch.excluded];
  for(const c of dispatch.candidates)if(busy.has(String(c.captain_id)))excluded.push({captain_id:String(c.captain_id),captain_name:c.full_name,code:'busy_cargo',reason:'مشغول حاليًا في طلب نقل أغراض'});
  if(!winner){const reasons=excluded.slice(0,4).map(e=>`${e.captain_name}: ${e.reason}`).join('؛ ');
    return fail(reasons?`مفيش سواق نقل متاح ومؤهل دلوقتي (${reasons}) — الطلب هيتعرض تلقائيًا أول ما سواق يبقى متاح`:'مفيش سواقين نقل متاحين دلوقتي — الطلب هيتعرض تلقائيًا أول ما سواق يبقى متاح',excluded);}
  const cap=db.prepare('SELECT id,full_name,phone,plate_number,lat,lng FROM captains WHERE id=?').get(winner.captain_id) as any;
  if(!cap)return fail('السواق المختار مش موجود',excluded);
  const calc=calculateVehicleBreakdown(neededVehicleId,Number(row.distance_km||3.5),Boolean(row.needs_workers),Number(row.workers_count||0));
  const expires=new Date(Date.now()+CARGO_OFFER_TIMEOUT_SEC*1000).toISOString();
  const updated=db.prepare(`UPDATE cargo_move_requests SET offered_captain_id=?,offered_captain_name=?,offer_expires_at=?,final_vehicle=?,
    base_fare=?,distance_fare=?,workers_fare=?,estimated_total=?,final_total=?,updated_at=datetime('now')
    WHERE id=? AND status='pending' AND captain_id IS NULL RETURNING *`).get(cap.id,cap.full_name,expires,neededVehicleId,calc.base_fare,calc.distance_fare,calc.workers_fare,calc.total_fare,calc.total_fare,moveId) as Record<string,unknown>|undefined;
  if(!updated)return{assigned:false,offered:false,captain_id:null,captain_name:null,reason_ar:'الطلب اتغير قبل عرض الأوردر',excluded};
  try{recordAuditLog({actor_name:'الإسناد التلقائي',actor_role:'system',action:'CARGO_OFFER',entity_type:'cargo_move_requests',entity_id:moveId,details:`اتعرض طلب النقل ${updated.request_number} على السواق ${cap.full_name} لمدة ${CARGO_OFFER_TIMEOUT_SEC} ثانية`});}catch{}
  deps.broadcastToRooms?.([`captain:${cap.id}`],{type:'cargo:offered',cargo_move:serializeCargoMoveRow(updated)});
  deps.enqueueSystemPushNotification?.({targetApp:'captain',recipientId:cap.id,titleAr:`أوردر نقل أغراض جديد (${updated.request_number})`,bodyAr:`من ${updated.pickup_address} إلى ${updated.dropoff_address} — الإجمالي ${calc.total_fare} ج.م — اقبل أو ارفض خلال دقيقة ونص`,category:'operational',deepLink:'cargo_move',urgentOrder:true,extraData:{deep_link:'cargo_move',cargo_move_id:moveId,urgent_order:'1',order_number:String(updated.request_number||''),zone_name:String(updated.pickup_address||''),items_count:String(updated.workers_count||0),payment_method_ar:`الإجمالي ${calc.total_fare} ج.م`}});
  notifyCaptainTaskWhatsApp({captainId:cap.id,eventType:'cargo_assigned_captain',referenceType:'cargo_move',referenceId:moveId,referenceNumber:String(updated.request_number),serviceNameAr:'أوردر نقل أغراض معروض عليك',pickupAddress:String(updated.pickup_address||''),dropoffAddress:String(updated.dropoff_address||''),totalAmount:calc.total_fare,detailsAr:String(updated.items_description||''),allowBusy:true});
  notifyCargoAdmin(deps,updated,`اتعرض طلب نقل أغراض ${updated.request_number} على سواق`,`السواق ${cap.full_name} (${vehicle.name_ar}) قدامه دقيقة ونص يقبل أو يرفض — من ${updated.pickup_address} إلى ${updated.dropoff_address}`);
  return{assigned:false,offered:true,captain_id:cap.id,captain_name:cap.full_name,reason_ar:`اتعرض الأوردر على السواق ${cap.full_name} ومستني قبوله`,excluded};
}

export function respondCargoCaptainOffer(moveId:string,captainId:string,accept:boolean,deps:CargoMovingDeps={}){
  initCargoMovingSchema();
  const row=db.prepare('SELECT * FROM cargo_move_requests WHERE id=?').get(moveId) as Record<string,unknown>|undefined;
  if(!row)return{ok:false,error:'طلب النقل غير موجود'};
  if(String(row.offered_captain_id||'')!==captainId)return{ok:false,error:'الأوردر ده مش معروض عليك دلوقتي'};
  if(row.offer_expires_at&&Date.parse(String(row.offer_expires_at))<=Date.now()){
    expireCargoOffer(row,deps);return{ok:false,error:'مهلة قبول الأوردر خلصت واتحول لسواق تاني'};
  }
  if(!accept){
    let rejected:string[]=[];try{rejected=JSON.parse(String(row.rejected_captain_ids_json||'[]'));}catch{}
    if(!rejected.includes(captainId))rejected.push(captainId);
    db.prepare(`UPDATE cargo_move_requests SET offered_captain_id=NULL,offered_captain_name=NULL,offer_expires_at=NULL,rejected_captain_ids_json=?,updated_at=datetime('now') WHERE id=?`).run(JSON.stringify(rejected),moveId);
    notifyCargoAdmin(deps,row,`السواق رفض أوردر النقل ${row.request_number}`,`${row.offered_captain_name||'السواق'} رفض، وهنعرضه على سواق تاني`,'alert');
    const next=autoAssignCargoMove(moveId,deps);
    return{ok:true,rejected:true,next_offer:next};
  }
  const cap=db.prepare('SELECT id,full_name,phone,plate_number,lat,lng FROM captains WHERE id=?').get(captainId) as any;
  if(!cap)return{ok:false,error:'حساب السواق مش موجود'};
  const updated=db.prepare(`UPDATE cargo_move_requests SET captain_id=?,captain_name=?,captain_phone=?,captain_vehicle_plate=?,captain_lat=?,captain_lng=?,
    offered_captain_id=NULL,offered_captain_name=NULL,offer_expires_at=NULL,captain_accepted_at=datetime('now'),status='captain_assigned',updated_at=datetime('now')
    WHERE id=? AND offered_captain_id=? AND status='pending' RETURNING *`).get(cap.id,cap.full_name,cap.phone||'',cap.plate_number||'',cap.lat??null,cap.lng??null,moveId,captainId) as Record<string,unknown>|undefined;
  if(!updated)return{ok:false,error:'الأوردر اتغير قبل القبول'};
  const serialized=serializeCargoMoveRow(updated,{includeOtp:true});
  const rooms=['admin:all',`captain:${cap.id}`];if(updated.customer_id)rooms.push(`customer:${updated.customer_id}`);
  deps.broadcastToRooms?.(rooms,{type:'cargo:updated',cargo_move:serializeCargoMoveRow(updated)});
  if(updated.customer_id)deps.enqueueSystemPushNotification?.({targetApp:'customer',recipientId:String(updated.customer_id),titleAr:`السواق قبل طلب النقل ${updated.request_number}`,bodyAr:`${cap.full_name} قبل الأوردر وهيتحرك بعد اكتمال العمال المطلوبين`,category:'operational',extraData:{deep_link:'cargo_move',cargo_move_id:moveId}});
  // أنس 2026-12-23: pledge notice to the driver the moment he accepts.
  deps.enqueueSystemPushNotification?.({targetApp:'captain',recipientId:cap.id,titleAr:`تعهدك في أوردر النقل ${updated.request_number}`,bodyAr:'بقبولك الأوردر أنت متعهد تحافظ على أغراض العميل سليمة من التحميل لحد التسليم، وتوصلها في معادها، وتؤدي المشوار على أجمل وجه — العميل واثق فيك وفي اطلبها، فخليك قد الثقة دي.',category:'operational',deepLink:'cargo_move',extraData:{deep_link:'cargo_move',cargo_move_id:moveId,pledge:'1'}});
  notifyCargoAdmin(deps,updated,`السواق قبل أوردر النقل ${updated.request_number}`,`${cap.full_name} قبل الأوردر`);
  return{ok:true,accepted:true,cargo_move:serialized};
}
function expireCargoOffer(row:Record<string,unknown>,deps:CargoMovingDeps){
  let rejected:string[]=[];try{rejected=JSON.parse(String(row.rejected_captain_ids_json||'[]'));}catch{}
  const offered=String(row.offered_captain_id||'');if(offered&&!rejected.includes(offered))rejected.push(offered);
  db.prepare(`UPDATE cargo_move_requests SET offered_captain_id=NULL,offered_captain_name=NULL,offer_expires_at=NULL,rejected_captain_ids_json=?,updated_at=datetime('now') WHERE id=?`).run(JSON.stringify(rejected),String(row.id));
  notifyCargoAdmin(deps,row,`مهلة أوردر النقل ${row.request_number} خلصت`,`${row.offered_captain_name||'السواق'} ما ردش في دقيقة ونص، وهنعرضه على سواق تاني`,'alert');
  autoAssignCargoMove(String(row.id),deps);
}

/** Retry pending offers and dispatch scheduled workers one hour before. */
export function sweepPendingCargoMoves(deps: CargoMovingDeps = {}): number {
  initCargoMovingSchema(); let changed=0;
  const expired=db.prepare(`SELECT * FROM cargo_move_requests WHERE status='pending' AND offered_captain_id IS NOT NULL AND offer_expires_at IS NOT NULL AND offer_expires_at<=?`).all(new Date().toISOString()) as Array<Record<string,unknown>>;
  for(const row of expired){try{expireCargoOffer(row,deps);changed++;}catch{}}
  const pending=db.prepare(`SELECT id FROM cargo_move_requests WHERE status='pending' AND captain_id IS NULL AND offered_captain_id IS NULL ORDER BY created_at ASC LIMIT 20`).all() as Array<{id:string}>;
  for(const row of pending){try{if(autoAssignCargoMove(row.id,deps,{notifyAdminOnFailure:false}).offered)changed++;}catch{}}
  const workerDue=db.prepare(`SELECT id FROM cargo_move_requests WHERE needs_workers=1 AND workers_notified_at IS NULL AND status NOT IN ('delivered','cancelled')
    AND (workers_dispatch_at IS NULL OR workers_dispatch_at<=?) ORDER BY created_at ASC LIMIT 20`).all(new Date().toISOString()) as Array<{id:string}>;
  for(const row of workerDue){try{changed+=dispatchCargoWorkers(row.id,deps);}catch{}}
  return changed;
}

export function registerCargoMovingRoutes(app: Express, deps: CargoMovingDeps = {}): void {
  initCargoMovingSchema();

  // Pending cargo moves retry auto-assignment every minute: a captain may
  // have just come available, or a scheduled move may have come due.
  const cargoSweepTimer = setInterval(() => {
    try { sweepPendingCargoMoves(deps); } catch { /* sweep must never break requests */ }
  }, 60 * 1000);
  if (typeof (cargoSweepTimer as any)?.unref === 'function') (cargoSweepTimer as any).unref();

  const checkLimit = (req: Request, res: Response, bucket: string, max: number, windowMs: number): boolean => {
    if (!deps.checkRateLimit) return true;
    const ip = deps.getClientIp ? deps.getClientIp(req) : req.ip || 'unknown';
    const lim = deps.checkRateLimit(`${bucket}:${ip}`, max, windowMs);
    if (!lim.allowed) {
      res.setHeader('Retry-After', String(lim.retryAfterSec));
      res.status(429).json({ error: 'تم تجاوز الحد المسموح للطلبات، يرجى المحاولة بعد قليل' });
      return false;
    }
    return true;
  };

  // Public read-only image serving for cargo move photos with strict MIME & ID validation
  app.get('/api/public/cargo-media/:mediaId', (req: Request, res: Response) => {
    const mediaId = String(req.params.mediaId || '').trim();
    if (!/^cm_[a-f0-9]{16,32}$/i.test(mediaId)) {
      return res.status(400).end();
    }
    const row = db
      .prepare('SELECT mime_type, data_url FROM cargo_move_media WHERE id = ?')
      .get(mediaId) as { mime_type?: string; data_url?: string } | undefined;
    if (!row || !row.data_url) {
      return res.status(404).end();
    }
    const match = String(row.data_url).match(ALLOWED_IMAGE_MIME_RE);
    if (!match) {
      return res.status(404).end();
    }
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  });


  app.get('/api/cargo-moves/settings', (_req:Request,res:Response)=>{ res.json({ok:true,settings:getCargoSettings()}); });
  app.put('/api/cargo-moves/settings', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req:Request,res:Response)=>{
    try{const settings=saveCargoSettings(req.body?.settings||req.body);recordAuditLog({actor_name:req.auth!.fullName,actor_role:req.auth!.role,action:'CARGO_SETTINGS_UPDATED',entity_type:'cargo_settings',entity_id:'default',details:`عربيات نقل الأغراض: ${settings.vehicles.filter(v=>v.is_active).map(v=>v.name_ar).join('، ')}`});res.json({ok:true,settings});}
    catch(e){res.status(400).json({error:(e as Error).message});}
  });
  app.post('/api/cargo-moves/:id/offer/respond', requireAuth, requireRole('captain'), (req:Request,res:Response)=>{
    const r=respondCargoCaptainOffer(String(req.params.id),req.auth!.id,req.body?.accept===true,deps);
    res.status(r.ok?200:400).json(r);
  });
  app.get('/api/cargo-moves/workers/mine', requireAuth, (req:Request,res:Response)=>{
    if(req.auth!.actorType!=='service_provider')return res.status(403).json({error:'لعمال التحميل والتنزيل بس'});
    const rows=db.prepare(`SELECT * FROM cargo_move_requests WHERE status NOT IN ('delivered','cancelled') ORDER BY created_at DESC LIMIT 100`).all() as Array<Record<string,unknown>>;
    const items=rows.filter(r=>parseWorkers(r).some(w=>w.provider_id===req.auth!.id)).map(r=>serializeCargoMoveRow(r));
    res.json({items});
  });
  app.post('/api/cargo-moves/:id/workers/respond', requireAuth, (req:Request,res:Response)=>{
    if(req.auth!.actorType!=='service_provider')return res.status(403).json({error:'لعمال التحميل والتنزيل بس'});
    const action=String(req.body?.action||'');
    if(!['accept','decline','arrived'].includes(action))return res.status(400).json({error:'إجراء غير صالح'});
    const r=respondCargoWorker(String(req.params.id),req.auth!.id,action as any,deps);
    res.status(r.ok?200:400).json(r);
  });

  // 1. Live price estimation before booking confirmation
  app.post('/api/cargo-moves/estimate', (req: Request, res: Response) => {
    if (!checkLimit(req, res, 'cargo_estimate', 90, 5 * 60 * 1000)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const estimate = estimateCargoMovePricing(body);
    res.json(estimate);
  });

  // 2. "ساعدني أختار" multimodal Gemini recommendation endpoint
  app.post(
    '/api/cargo-moves/recommend-vehicle',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    async (req: Request, res: Response) => {
      if (!checkLimit(req, res, 'cargo_ai_recommend', 20, 10 * 60 * 1000)) return;
      const body = (req.body || {}) as Record<string, unknown>;
      const itemsDescription = String(body.items_description || '').trim();
      const floorNotes = String(body.floor_notes || '').trim();

      let imageParts: Array<{ mimeType: string; data: string }> = [];
      try {
        imageParts = parseInlineImagePartsForAi(body.photos);
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message });
      }

      if (itemsDescription.length < 3 && imageParts.length === 0) {
        return res.status(400).json({
          error: 'يرجى كتابة وصف للأغراض أو إرفاق صورة واحدة على الأقل لنتمكن من ترشيح العربية المناسبة',
        });
      }

      try {
        const recommendation = await recommendCargoVehicleWithGemini({
          items_description: itemsDescription,
          imageParts,
          floor_notes: floorNotes,
        });
        const pricing = estimateCargoMovePricing({
          ...body,
          vehicle_choice: 'help_me_choose',
          recommended_vehicle: recommendation.recommended_vehicle,
          needs_workers:
            body.needs_workers !== undefined ? body.needs_workers : recommendation.suggested_needs_workers,
          workers_count:
            body.workers_count !== undefined ? body.workers_count : recommendation.suggested_workers_count,
        });
        return res.json({
          ok: true,
          recommendation,
          pricing,
        });
      } catch (err) {
        const statusCode = Number((err as any)?.statusCode || (err as any)?.status || 502);
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'تعذر تحليل الأغراض الآن، يمكنك المتابعة بطلب «ساعدني أختار» وسيتواصل معك فريق التشغيل لتأكيد العربية الأنسب';
        return res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 502).json({
          error: message,
          can_proceed_manual_review: true,
        });
      }
    }
  );

  // 3. Create a new "انقل أشيائك" cargo move request
  app.post(
    '/api/cargo-moves',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      if (!assertServiceEnabled(res, 'parcels')) return;
      if (!checkLimit(req, res, 'cargo_create', 25, 10 * 60 * 1000)) return;
      const auth = req.auth!;
      const idempotencyKey = extractIdempotencyKey(req);
      const idempotencyScope = 'POST:/api/cargo-moves';
      if (sendIdempotentReplayIfExists(req, res, idempotencyScope, auth.id)) return;
      const body = (req.body || {}) as Record<string, unknown>;

      const rawChoice = String(body.vehicle_choice || '').trim();
      if (rawChoice !== 'help_me_choose' && !cargoVehicleById(rawChoice, true)) {
        return res.status(400).json({ error: 'يرجى اختيار عربية مفعلة من إعدادات نقل الأغراض' });
      }
      const vehicleChoice = rawChoice as CargoVehicleChoice;

      const pickupAddress = String(body.pickup_address || '').trim();
      const dropoffAddress = String(body.dropoff_address || '').trim();
      const itemsDescription = String(body.items_description || '').trim();
      const floorNotes = String(body.floor_notes || '').trim().slice(0, 300);

      if (pickupAddress.length < 3) {
        return res.status(400).json({ error: 'يرجى تحديد مكان التحميل بشكل واضح' });
      }
      if (dropoffAddress.length < 3) {
        return res.status(400).json({ error: 'يرجى تحديد مكان الوصول بشكل واضح' });
      }
      if (itemsDescription.length < 3 && (!Array.isArray(body.photos) || body.photos.length === 0)) {
        return res.status(400).json({ error: 'يرجى كتابة وصف للأغراض المراد نقلها أو إرفاق صور لها' });
      }

      const scheduleType: CargoScheduleType =
        String(body.schedule_type || 'immediate') === 'scheduled' ? 'scheduled' : 'immediate';
      let scheduledAt: string | null = null;
      if (scheduleType === 'scheduled') {
        const rawSched = String(body.scheduled_at || '').trim();
        const parsedDate = Date.parse(rawSched);
        if (!rawSched || !Number.isFinite(parsedDate)) {
          return res.status(400).json({ error: 'يرجى تحديد تاريخ ووقت صالحين للموعد اللاحق' });
        }
        scheduledAt = new Date(parsedDate).toISOString();
      }

      let photoUrls: string[] = [];
      try {
        photoUrls = validateAndPersistCargoPhotos(body.photos);
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message });
      }

      const rawRec = String(body.recommended_vehicle || '').trim();
      const recommendedVehicle: CargoVehicleFinal | null = cargoVehicleById(rawRec, true)?.id || null;
      const finalVehicle: CargoVehicleFinal | null = vehicleChoice === 'help_me_choose' ? null : vehicleChoice;

      const estimate = estimateCargoMovePricing({
        vehicle_choice: vehicleChoice,
        recommended_vehicle: recommendedVehicle,
        pickup_lat: body.pickup_lat,
        pickup_lng: body.pickup_lng,
        dropoff_lat: body.dropoff_lat,
        dropoff_lng: body.dropoff_lng,
        zone_id: body.zone_id,
        needs_workers: body.needs_workers,
        workers_count: body.workers_count,
        schedule_type: scheduleType,
      });

      let customerId: string | null = null;
      let customerName = '';
      let customerPhone = '';
      if (auth.actorType === 'customer') {
        const cust = db
          .prepare('SELECT id, full_name, phone FROM customers WHERE id = ?')
          .get(auth.id) as { id: string; full_name?: string; phone?: string | null } | undefined;
        if (!cust) {
          return res.status(401).json({ error: 'حساب العميل غير موجود' });
        }
        customerId = cust.id;
        customerName = String(cust.full_name || auth.fullName || 'عميل اطلبها').trim();
        customerPhone = String(cust.phone || body.customer_phone || '').trim();
      } else {
        customerId = body.customer_id ? String(body.customer_id).trim() : null;
        customerName = String(body.customer_name || auth.fullName || 'عميل اطلبها').trim();
        customerPhone = String(body.customer_phone || '').trim();
      }

      const id = uid('cmv');
      const requestNumber = `MOV-${Math.floor(10000 + Math.random() * 89999)}`;
      const deliveryOtp = String(Math.floor(1000 + Math.random() * 8999));

      const pLat = Number(body.pickup_lat);
      const pLng = Number(body.pickup_lng);
      const dLat = Number(body.dropoff_lat);
      const dLng = Number(body.dropoff_lng);

      const selectedBreakdown = estimate.selected ?? estimate.options.tricycle;
      const aiRecommendationJson =
        body.ai_recommendation && typeof body.ai_recommendation === 'object'
          ? JSON.stringify(body.ai_recommendation)
          : null;

      const cargoSettings=getCargoSettings();
      const workersDispatchAt = estimate.needs_workers
        ? (scheduleType==='scheduled'&&scheduledAt ? new Date(Date.parse(scheduledAt)-60*60*1000).toISOString() : new Date().toISOString())
        : null;
      const itemsJson=JSON.stringify(Array.isArray(body.items)?body.items.slice(0,30).map((x:any)=>({name_ar:String(x?.name_ar||x?.name||'').slice(0,80),quantity:Math.max(1,Math.min(99,Number(x?.quantity)||1))})).filter((x:any)=>x.name_ar):[]);
      db.prepare(`
        INSERT INTO cargo_move_requests (
          id, request_number, customer_id, customer_name, customer_phone, zone_id,
          vehicle_choice, recommended_vehicle, final_vehicle, ai_recommendation_json,
          pickup_address, pickup_lat, pickup_lng,
          dropoff_address, dropoff_lat, dropoff_lng, distance_km,
          items_description, photos_json,
          needs_workers, workers_count, floor_notes,
          schedule_type, scheduled_at,
          base_fare, distance_fare, workers_fare,
          estimated_total, estimated_min_total, estimated_max_total, final_total,
          status, delivery_otp, items_json, workers_service_id, workers_dispatch_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          'pending', ?, ?, ?, ?
        )
      `).run(
        id,
        requestNumber,
        customerId,
        customerName,
        customerPhone,
        String(body.zone_id || 'zn_city_center'),
        vehicleChoice,
        recommendedVehicle,
        finalVehicle,
        aiRecommendationJson,
        pickupAddress,
        Number.isFinite(pLat) ? pLat : null,
        Number.isFinite(pLng) ? pLng : null,
        dropoffAddress,
        Number.isFinite(dLat) ? dLat : null,
        Number.isFinite(dLng) ? dLng : null,
        estimate.distance_km,
        itemsDescription,
        JSON.stringify(photoUrls),
        estimate.needs_workers ? 1 : 0,
        estimate.workers_count,
        floorNotes,
        scheduleType,
        scheduledAt,
        selectedBreakdown.base_fare,
        selectedBreakdown.distance_fare,
        selectedBreakdown.workers_fare,
        estimate.estimated_total,
        estimate.estimated_min_total,
        estimate.estimated_max_total,
        estimate.selected ? estimate.selected.total_fare : null,
        deliveryOtp, itemsJson, cargoSettings.worker_service_id, workersDispatchAt
      );

      // Auto-assign to the best available cargo captain right away; the
      // admin is notified either way (assigned to whom, or why it is
      // still pending), so assignment never happens behind their back.
      let autoAssignment: CargoAutoAssignResult;
      try {
        autoAssignment = autoAssignCargoMove(id, deps);
      } catch {
        autoAssignment = {
          assigned: false,
          captain_id: null,
          captain_name: null,
          reason_ar: 'الإسناد التلقائي ما كملش، الطلب مستني إسناد الإدارة',
          excluded: [],
        };
        const pendingRow = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as Record<string, unknown>;
        notifyCargoAdmin(deps, pendingRow, `طلب نقل أغراض ${requestNumber} لسه من غير كابتن`, autoAssignment.reason_ar, 'alert');
      }
      try { dispatchCargoWorkers(id, deps); } catch { /* admin was/will be alerted by sweep */ }
      const created = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as Record<string, unknown>;
      const serialized = serializeCargoMoveRow(created, { includeOtp: true });

      if (!autoAssignment.assigned && !autoAssignment.offered) {
        // Still open: only captains actually authorized for cargo moving
        // hear about it; a product-delivery captain must not get it.
        const capRooms = (
          db
            .prepare(
              `SELECT id, vehicle_type, allowed_services_json, is_eligible_for_rides
               FROM captains
               WHERE verification_status = 'approved' AND availability_status = 'available'`
            )
            .all() as Array<Record<string, unknown>>
        )
          .filter((r) => isCaptainCompatibleWithService(r, 'cargo').compatible)
          .map((r) => `captain:${String(r.id)}`);
        deps.broadcastToRooms?.(['admin:all', ...capRooms], {
          type: 'cargo:created',
          cargo_move: serialized,
        });

        broadcastOpenTaskToAvailableCaptainsWhatsApp({
          eventType: 'cargo_open_broadcast',
          referenceType: 'cargo_move',
          referenceId: id,
          referenceNumber: requestNumber,
          serviceType: 'cargo_moving',
          serviceNameAr: `نقل أشيائك (${cargoVehicleById(finalVehicle)?.name_ar || 'عربية نقل'})`,
          requiredVehicle: finalVehicle || undefined,
          pickupAddress,
          dropoffAddress,
          totalAmount: Number(estimate.estimated_total || 0),
          detailsAr: itemsDescription || 'طلب نقل أغراض',
        });
      }

      const cargoResponsePayload = {
        ok: true,
        cargo_move: serialized,
        auto_assignment: {
          assigned: autoAssignment.assigned,
          offered: Boolean(autoAssignment.offered),
          captain_id: autoAssignment.captain_id,
          captain_name: autoAssignment.captain_name,
          reason_ar: autoAssignment.reason_ar,
        },
      };
      if (idempotencyKey) {
        saveIdempotentResponse({
          idempotencyKey,
          scope: idempotencyScope,
          actorId: auth.id,
          statusCode: 201,
          body: cargoResponsePayload,
        });
      }
      res.status(201).json(cargoResponsePayload);
    }
  );

  // 4. List cargo moves (scoped strictly by role)
  app.get('/api/cargo-moves', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const statusFilter = String(req.query.status || '').trim();

    let rows: Array<Record<string, unknown>> = [];
    if (auth.actorType === 'customer') {
      rows = (
        statusFilter && VALID_STATUSES.has(statusFilter)
          ? db
              .prepare(
                'SELECT * FROM cargo_move_requests WHERE customer_id = ? AND status = ? ORDER BY created_at DESC LIMIT 60'
              )
              .all(auth.id, statusFilter)
          : db
              .prepare('SELECT * FROM cargo_move_requests WHERE customer_id = ? ORDER BY created_at DESC LIMIT 60')
              .all(auth.id)
      ) as Array<Record<string, unknown>>;
      return res.json({
        items: rows.map((r) => serializeCargoMoveRow(r, { includeOtp: true })),
      });
    }

    if (auth.actorType === 'captain') {
      rows = db.prepare(`SELECT * FROM cargo_move_requests WHERE (captain_id=? OR offered_captain_id=?)
        ${statusFilter && VALID_STATUSES.has(statusFilter) ? 'AND status=?' : ''} ORDER BY created_at DESC LIMIT 60`)
        .all(...(statusFilter && VALID_STATUSES.has(statusFilter) ? [auth.id,auth.id,statusFilter] : [auth.id,auth.id])) as Array<Record<string, unknown>>;
      return res.json({
        items: rows.map((r) => serializeCargoMoveRow(r, { includeOtp: false })),
      });
    }

    if (auth.actorType === 'service_provider') {
      const all=db.prepare(`SELECT * FROM cargo_move_requests ORDER BY created_at DESC LIMIT 100`).all() as Array<Record<string,unknown>>;
      return res.json({items:all.filter(r=>parseWorkers(r).some(w=>w.provider_id===auth.id)).map(r=>serializeCargoMoveRow(r))});
    }
    if (auth.actorType === 'admin') {
      rows = (
        statusFilter && VALID_STATUSES.has(statusFilter)
          ? db
              .prepare('SELECT * FROM cargo_move_requests WHERE status = ? ORDER BY created_at DESC LIMIT 120')
              .all(statusFilter)
          : db.prepare('SELECT * FROM cargo_move_requests ORDER BY created_at DESC LIMIT 120').all()
      ) as Array<Record<string, unknown>>;
      return res.json({
        items: rows.map((r) => serializeCargoMoveRow(r, { includeOtp: true })),
      });
    }

    return res.status(403).json({ error: 'غير مصرح لك بعرض طلبات النقل' });
  });

  // 5. Get single cargo move detail (strict ownership / role check)
  app.get('/api/cargo-moves/:id', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const row = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return res.status(404).json({ error: 'طلب النقل غير موجود' });
    }

    const isOwner = auth.actorType === 'customer' && String(row.customer_id || '') === auth.id;
    const isAssignedCaptain = auth.actorType === 'captain' && (String(row.captain_id || '') === auth.id || String(row.offered_captain_id || '') === auth.id);
    const isWorker = auth.actorType === 'service_provider' && parseWorkers(row).some(w=>w.provider_id===auth.id);
    const isAdmin = auth.actorType === 'admin';

    if (!isOwner && !isAssignedCaptain && !isWorker && !isAdmin) {
      return res.status(403).json({ error: 'غير مصرح لك بالاطلاع على هذا الطلب' });
    }

    return res.json({
      cargo_move: serializeCargoMoveRow(row, { includeOtp: isOwner || isAdmin }),
    });
  });

  // 6. Admin (strictly anas2002abdo@gmail.com for driver dispatch) assigns captain & confirms final vehicle
  app.patch('/api/cargo-moves/:id/assign', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const row = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return res.status(404).json({ error: 'طلب النقل غير موجود' });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const captainIdInput = body.captain_id !== undefined ? String(body.captain_id || '').trim() : undefined;
    const finalVehicleInput = body.final_vehicle !== undefined ? String(body.final_vehicle || '').trim() : undefined;
    let adminNotesInput = body.admin_notes !== undefined ? String(body.admin_notes || '').trim().slice(0, 500) : undefined;

    if (captainIdInput !== undefined && !isOrderDispatchAdmin(auth)) {
      return res.status(403).json({
        error: 'التحكم في تعيين أو تغيير سائق النقل متاح حصريًا لحساب الإدارة الرئيسي (anas2002abdo@gmail.com)',
      });
    }

    let nextCaptainId = row.captain_id ? String(row.captain_id) : null;
    let nextCaptainName = row.captain_name ? String(row.captain_name) : null;
    let nextCaptainPhone = row.captain_phone ? String(row.captain_phone) : null;
    let nextCaptainPlate = row.captain_vehicle_plate ? String(row.captain_vehicle_plate) : null;
    let nextCaptainLat = row.captain_lat != null ? Number(row.captain_lat) : null;
    let nextCaptainLng = row.captain_lng != null ? Number(row.captain_lng) : null;
    let nextStatus = String(row.status || 'pending');

    if (captainIdInput !== undefined) {
      if (captainIdInput === '') {
        // Admin deliberately took the move off its captain: stop the
        // auto-assign sweep from putting it straight back.
        if (adminNotesInput === undefined && !String(row.admin_notes || '').includes(CARGO_AUTO_ASSIGN_OFF_MARKER)) {
          adminNotesInput = `${String(row.admin_notes || '')} ${CARGO_AUTO_ASSIGN_OFF_MARKER}`.trim();
        }
        nextCaptainId = null;
        nextCaptainName = null;
        nextCaptainPhone = null;
        nextCaptainPlate = null;
        nextCaptainLat = null;
        nextCaptainLng = null;
        if (nextStatus === 'captain_assigned') nextStatus = 'pending';
      } else {
        const cap = db
          .prepare('SELECT id, full_name, phone, plate_number, vehicle_type, allowed_services_json, is_eligible_for_rides, verification_status, lat, lng FROM captains WHERE id = ?')
          .get(captainIdInput) as
          | {
              id: string;
              full_name: string;
              phone?: string | null;
              plate_number?: string | null;
              vehicle_type?: string | null;
              allowed_services_json?: string | null;
              is_eligible_for_rides?: number | null;
              verification_status?: string | null;
              lat?: number | null;
              lng?: number | null;
            }
          | undefined;
        if (!cap) {
          return res.status(404).json({ error: 'الكابتن المختار غير موجود' });
        }
        if (cap.verification_status !== 'approved') {
          return res.status(400).json({ error: 'لا يمكن إسناد طلب النقل لكابتن غير معتمد' });
        }
        const cargoCompat = isCaptainCompatibleWithService(cap, 'cargo');
        if (!cargoCompat.compatible) {
          return res.status(400).json({
            error: cargoCompat.reason || 'مركبة الكابتن أو حسابه غير مصرح له بخدمة نقل الأغراض',
          });
        }
        if (adminNotesInput === undefined) {
          adminNotesInput = String(row.admin_notes || '').replace(CARGO_AUTO_ASSIGN_OFF_MARKER, '').trim();
        }
        nextCaptainId = cap.id;
        nextCaptainName = cap.full_name;
        nextCaptainPhone = cap.phone || '';
        nextCaptainPlate = cap.plate_number || '';
        nextCaptainLat = cap.lat ?? null;
        nextCaptainLng = cap.lng ?? null;
        if (nextStatus === 'pending') nextStatus = 'captain_assigned';
      }
    }

    let nextFinalVehicle = row.final_vehicle ? String(row.final_vehicle) : null;
    let nextBaseFare = Number(row.base_fare || 0);
    let nextDistFare = Number(row.distance_fare || 0);
    let nextWorkersFare = Number(row.workers_fare || 0);
    let nextEstimatedTotal = Number(row.estimated_total || 0);
    let nextFinalTotal = row.final_total != null ? Number(row.final_total) : nextEstimatedTotal;

    if (finalVehicleInput && cargoVehicleById(finalVehicleInput)) {
      nextFinalVehicle = finalVehicleInput;
      const calc = calculateVehicleBreakdown(
        finalVehicleInput as CargoVehicleFinal,
        Number(row.distance_km || 3.5),
        Boolean(row.needs_workers),
        Number(row.workers_count || 0)
      );
      nextBaseFare = calc.base_fare;
      nextDistFare = calc.distance_fare;
      nextWorkersFare = calc.workers_fare;
      nextEstimatedTotal = calc.total_fare;
      nextFinalTotal = calc.total_fare;
    }

    if (body.final_total !== undefined) {
      const parsedTotal = Number(body.final_total);
      if (Number.isFinite(parsedTotal) && parsedTotal > 0) {
        nextFinalTotal = Math.round(parsedTotal);
      }
    }

    const manualOffer = Boolean(nextCaptainId && String(row.captain_id||'')!==nextCaptainId && ['pending','captain_assigned'].includes(nextStatus));
    const manualOfferCaptainId = manualOffer ? nextCaptainId : null;
    const manualOfferCaptainName = manualOffer ? nextCaptainName : null;
    if (manualOffer) {
      db.prepare(`UPDATE cargo_move_requests SET offered_captain_id=?,offered_captain_name=?,offer_expires_at=?,captain_id=NULL,captain_name=NULL,captain_phone=NULL,captain_vehicle_plate=NULL,status='pending',updated_at=datetime('now') WHERE id=?`)
        .run(nextCaptainId,nextCaptainName,new Date(Date.now()+CARGO_OFFER_TIMEOUT_SEC*1000).toISOString(),id);
      nextCaptainId=null;nextCaptainName=null;nextCaptainPhone=null;nextCaptainPlate=null;nextStatus='pending';
    }
    db.prepare(`
      UPDATE cargo_move_requests
      SET captain_id = ?, captain_name = ?, captain_phone = ?, captain_vehicle_plate = ?,
          captain_lat = ?, captain_lng = ?,
          final_vehicle = ?, base_fare = ?, distance_fare = ?, workers_fare = ?,
          estimated_total = ?, final_total = ?,
          status = ?, admin_notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      nextCaptainId,
      nextCaptainName,
      nextCaptainPhone,
      nextCaptainPlate,
      nextCaptainLat,
      nextCaptainLng,
      nextFinalVehicle,
      nextBaseFare,
      nextDistFare,
      nextWorkersFare,
      nextEstimatedTotal,
      nextFinalTotal,
      nextStatus,
      adminNotesInput !== undefined ? adminNotesInput : String(row.admin_notes || ''),
      id
    );

    const updated = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as Record<string, unknown>;
    const serializedForCustomer = serializeCargoMoveRow(updated, { includeOtp: true });

    if (updated.customer_id) {
      deps.broadcastToRooms?.([`customer:${updated.customer_id}`, 'admin'], {
        type: 'cargo:updated',
        cargo_move: serializedForCustomer,
      });
      if (nextCaptainId) {
        deps.enqueueSystemPushNotification?.({
          targetApp: 'customer',
          recipientId: String(updated.customer_id),
          titleAr: `تم تعيين سائق لطلب النقل ${updated.request_number}`,
          bodyAr: `الكابتن ${nextCaptainName} سيقوم بنقل أغراضك — يمكنك متابعة موقعه مباشرة من التطبيق`,
          category: 'operational',
          extraData: { deep_link: 'cargo_move', cargo_move_id: id },
        });
      }
    }
    const notifyCaptainId = nextCaptainId || manualOfferCaptainId;
    if (notifyCaptainId) {
      deps.broadcastToRooms?.([`captain:${notifyCaptainId}`], {
        type: 'cargo:assigned',
        cargo_move: serializeCargoMoveRow(updated, { includeOtp: false }),
      });
      deps.enqueueSystemPushNotification?.({
        targetApp: 'captain',
        recipientId: notifyCaptainId,
        titleAr: manualOffer ? `أوردر نقل معروض عليك (${updated.request_number})` : `مهمة نقل أغراض جديدة (${updated.request_number})`,
        bodyAr: `من ${updated.pickup_address} إلى ${updated.dropoff_address} — الإجمالي ${nextFinalTotal} ج.م`,
        category: 'operational',
        deepLink: 'cargo_move',
        urgentOrder: true,
        extraData: { deep_link: 'cargo_move', cargo_move_id: id, urgent_order: '1',
          order_number: String(updated.request_number || ''), zone_name: String(updated.pickup_address || ''),
          items_count: String(updated.workers_count || 0), payment_method_ar: `الإجمالي ${nextFinalTotal} ج.م` },
      });
      notifyCaptainTaskWhatsApp({
        captainId: notifyCaptainId,
        eventType: 'cargo_assigned_captain',
        referenceType: 'cargo_move',
        referenceId: id,
        referenceNumber: String(updated.request_number),
        serviceNameAr: manualOffer ? 'أوردر نقل أغراض معروض عليك' : 'مهمة نقل أغراض مسندة إليك',
        pickupAddress: String(updated.pickup_address || ''),
        dropoffAddress: String(updated.dropoff_address || ''),
        totalAmount: Number(nextFinalTotal || 0),
        detailsAr: String(updated.items_description || ''),
        allowBusy: true,
      });
    }

    res.json({ ok: true, cargo_move: serializedForCustomer });
  });

  // 7. Captain / Admin updates live status (and optional GPS + OTP check on delivery)
  app.patch(
    '/api/cargo-moves/:id/status',
    requireAuth,
    requireRole('captain', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        return res.status(404).json({ error: 'طلب النقل غير موجود' });
      }
      if (auth.actorType === 'captain' && String(row.captain_id || '') !== auth.id) {
        return res.status(403).json({ error: 'هذا الطلب غير مُعيّن لك' });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const nextStatus = String(body.status || '').trim();
      if (!VALID_STATUSES.has(nextStatus)) {
        return res.status(400).json({ error: 'حالة الطلب غير صالحة' });
      }

      if (auth.actorType==='captain' && nextStatus==='driver_on_the_way' && !workersReady(row,false)) {
        return res.status(400).json({error:`ما ينفعش تتحرك إلا بوجود العمال: المقبولين ${parseWorkers(row).filter(w=>w.status==='accepted'||w.status==='arrived').length} من ${row.workers_count}`});
      }
      if (auth.actorType==='captain' && nextStatus==='loading' && !workersReady(row,true)) {
        return res.status(400).json({error:`استنى وصول العمال لمكان التحميل: الواصلين ${parseWorkers(row).filter(w=>w.status==='arrived').length} من ${row.workers_count}`});
      }
      if (nextStatus === 'delivered' && auth.actorType === 'captain') {
        const otpInput = String(body.delivery_otp || body.otp || '').trim();
        if (otpInput !== String(row.delivery_otp || '')) {
          return res.status(400).json({ error: 'رمز تأكيد التسليم (OTP) غير صحيح' });
        }
      }

      const capLat = Number(body.captain_lat);
      const capLng = Number(body.captain_lng);
      const hasCoords = Number.isFinite(capLat) && Number.isFinite(capLng);

      db.prepare(`
        UPDATE cargo_move_requests
        SET status = ?,
            captain_lat = COALESCE(?, captain_lat),
            captain_lng = COALESCE(?, captain_lng),
            delivered_at = CASE WHEN ? = 'delivered' THEN datetime('now') ELSE delivered_at END,
            cancelled_at = CASE WHEN ? = 'cancelled' THEN datetime('now') ELSE cancelled_at END,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(nextStatus, hasCoords ? capLat : null, hasCoords ? capLng : null, nextStatus, nextStatus, id);

      const updated = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as Record<string, unknown>;
      if (nextStatus === 'delivered' && updated.captain_id) {
        const cargoTotal = Number(updated.final_total ?? updated.estimated_total ?? 0);
        db.prepare('UPDATE captains SET completed_count = completed_count + 1 WHERE id = ?').run(
          String(updated.captain_id)
        );
        const rate = getCommissionSettings().cargo_commission_pct;
        const cargoComm = Number(((cargoTotal * rate) / 100).toFixed(2));
        if (cargoComm > 0) {
          deductCaptainWalletForCompletedWork({
            captainId: String(updated.captain_id),
            amount: cargoComm,
            txType: 'cargo_deduction',
            referenceType: 'cargo_move',
            referenceId: id,
            referenceNumber: String(updated.request_number || id),
            noteAr: `خصم عمولة نقل أشيائك #${String(updated.request_number || id)} (${rate}% من كامل الخدمة ${cargoTotal} ج.م)`,
          });
        }
      }
      recordAuditLog({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'CARGO_MOVE_STATUS_UPDATED',
        entity_type: 'cargo_move_requests',
        entity_id: id,
        details: `تحديث حالة طلب النقل ${String(updated.request_number || id)} إلى ${nextStatus}`,
      });
      const serialized = serializeCargoMoveRow(updated, { includeOtp: auth.actorType === 'admin' });

      const rooms = ['admin'];
      if (updated.customer_id) rooms.push(`customer:${updated.customer_id}`);
      if (updated.captain_id) rooms.push(`captain:${updated.captain_id}`);
      deps.broadcastToRooms?.(rooms, {
        type: 'cargo:updated',
        cargo_move: serializeCargoMoveRow(updated, { includeOtp: false }),
      });

      const statusTextMap: Record<string, string> = {
        driver_on_the_way: 'السائق في طريقه إلى مكان التحميل الآن',
        loading: 'وصل السائق وجاري تحميل الأغراض',
        in_transit: 'تم التحميل والسائق في طريقه إلى مكان الوصول',
        delivered: 'تم تسليم الأغراض بنجاح — شكرًا لاستخدامك اطلبها',
      };
      if (updated.customer_id && statusTextMap[nextStatus]) {
        deps.enqueueSystemPushNotification?.({
          targetApp: 'customer',
          recipientId: String(updated.customer_id),
          titleAr: `تحديث طلب النقل ${updated.request_number}`,
          bodyAr: statusTextMap[nextStatus],
          category: 'operational',
          extraData: { deep_link: 'cargo_move', cargo_move_id: id },
        });
      }

      res.json({ ok: true, cargo_move: serialized });
    }
  );

  // 8. Assigned captain updates throttled GPS location (Phase B1: no continuous pin broadcast to customer)
  app.patch('/api/cargo-moves/:id/location', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    const auth = req.auth!;
    const id = String(req.params.id || '').trim();
    const row = db
      .prepare('SELECT id, customer_id, captain_id, captain_lat, captain_lng, updated_at FROM cargo_move_requests WHERE id = ?')
      .get(id) as
      | {
          id: string;
          customer_id?: string | null;
          captain_id?: string | null;
          captain_lat?: number | null;
          captain_lng?: number | null;
          updated_at?: string | null;
        }
      | undefined;
    if (!row) return res.status(404).json({ error: 'طلب النقل غير موجود' });
    if (String(row.captain_id || '') !== auth.id) {
      return res.status(403).json({ error: 'غير مصرح لك بتحديث موقع هذا الطلب' });
    }

    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    if (!isValidGpsCoord(lat, lng)) {
      return res.status(400).json({ error: 'إحداثيات الموقع غير صالحة' });
    }

    const locState = recordCaptainLocationInMemory({
      captainId: auth.id,
      lat,
      lng,
      forcePersist: Boolean(req.body?.force || req.body?.refresh),
      dbLat: row.captain_lat,
      dbLng: row.captain_lng,
      dbUpdatedAt: row.updated_at,
    });

    if (locState.shouldPersistToDb) {
      db.prepare("UPDATE cargo_move_requests SET captain_lat = ?, captain_lng = ?, updated_at = datetime('now') WHERE id = ?").run(
        lat,
        lng,
        id
      );
      db.prepare("UPDATE captains SET lat = ?, lng = ?, location_updated_at = datetime('now') WHERE id = ?").run(
        lat,
        lng,
        auth.id
      );
    }

    res.json({
      ok: true,
      persisted_to_db: locState.shouldPersistToDb,
      updated_at: locState.updatedAtIso,
      tracking_mode: 'eta_only',
    });
  });

  // 9. Customer confirms delivery receipt
  app.patch(
    '/api/cargo-moves/:id/confirm-delivery',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) return res.status(404).json({ error: 'طلب النقل غير موجود' });
      if (auth.actorType === 'customer' && String(row.customer_id || '') !== auth.id) {
        return res.status(403).json({ error: 'غير مصرح لك بتأكيد تسليم هذا الطلب' });
      }
      if (row.status === 'cancelled') {
        return res.status(400).json({ error: 'لا يمكن تأكيد تسليم طلب ملغى' });
      }

      const wasDelivered = row.status === 'delivered';
      db.prepare(`
        UPDATE cargo_move_requests
        SET status = 'delivered',
            customer_confirmed_at = datetime('now'),
            delivered_at = COALESCE(delivered_at, datetime('now')),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(id);

      const updated = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as Record<string, unknown>;
      if (!wasDelivered && updated.captain_id) {
        const cargoTotal = Number(updated.final_total ?? updated.estimated_total ?? 0);
        db.prepare('UPDATE captains SET completed_count = completed_count + 1 WHERE id = ?').run(
          String(updated.captain_id)
        );
        const rate = getCommissionSettings().cargo_commission_pct;
        const cargoComm = Number(((cargoTotal * rate) / 100).toFixed(2));
        if (cargoComm > 0) {
          deductCaptainWalletForCompletedWork({
            captainId: String(updated.captain_id),
            amount: cargoComm,
            txType: 'cargo_deduction',
            referenceType: 'cargo_move',
            referenceId: id,
            referenceNumber: String(updated.request_number || id),
            noteAr: `خصم عمولة نقل أشيائك #${String(updated.request_number || id)} (${rate}% من كامل الخدمة ${cargoTotal} ج.م)`,
          });
        }
      }
      const serialized = serializeCargoMoveRow(updated, { includeOtp: true });

      const rooms = ['admin'];
      if (updated.captain_id) rooms.push(`captain:${updated.captain_id}`);
      if (updated.customer_id) rooms.push(`customer:${updated.customer_id}`);
      deps.broadcastToRooms?.(rooms, {
        type: 'cargo:updated',
        cargo_move: serializeCargoMoveRow(updated, { includeOtp: false }),
      });

      res.json({ ok: true, cargo_move: serialized });
    }
  );

  // 10. Cancel cargo move (customer while pending/assigned before loading, or admin)
  app.patch(
    '/api/cargo-moves/:id/cancel',
    requireAuth,
    requireRole('customer', ...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) return res.status(404).json({ error: 'طلب النقل غير موجود' });

      if (auth.actorType === 'customer') {
        if (String(row.customer_id || '') !== auth.id) {
          return res.status(403).json({ error: 'غير مصرح لك بإلغاء هذا الطلب' });
        }
        if (row.status !== 'pending' && row.status !== 'captain_assigned') {
          return res.status(400).json({ error: 'لا يمكن إلغاء الطلب بعد بدء التحميل أو التحرك، يرجى التواصل مع الدعم' });
        }
      }

      const reason = String(req.body?.reason || '').trim().slice(0, 250);
      db.prepare(`
        UPDATE cargo_move_requests
        SET status = 'cancelled',
            cancelled_at = datetime('now'),
            cancellation_reason = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(reason || 'إلغاء بناءً على طلب العميل', id);

      const updated = db.prepare('SELECT * FROM cargo_move_requests WHERE id = ?').get(id) as Record<string, unknown>;
      const rooms = ['admin'];
      if (updated.captain_id) rooms.push(`captain:${updated.captain_id}`);
      if (updated.customer_id) rooms.push(`customer:${updated.customer_id}`);
      deps.broadcastToRooms?.(rooms, {
        type: 'cargo:updated',
        cargo_move: serializeCargoMoveRow(updated, { includeOtp: false }),
      });

      res.json({ ok: true, cargo_move: serializeCargoMoveRow(updated, { includeOtp: true }) });
    }
  );
}
