import type { Express, NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { db, uid, recordAuditLog } from './db.ts';
import {
  ALL_ADMIN_ROLES,
  requireAuth,
  requireRole,
  optionalAuth,
  type AuthContext,
} from './auth.ts';

function attachOptionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const actor = optionalAuth(req);
  if (actor) {
    req.auth = actor;
  }
  next();
}

export const REWARD_TYPES = [
  'percent_discount',
  'fixed_discount',
  'free_delivery',
  'free_product',
  'free_merchant_gift',
  'free_upgrade',
  'bogo',
  'merchant_coupon',
  'category_coupon',
  'service_fee_discount',
  'threshold_gift',
  'birthday_reward',
  'winback_reward',
  'order_milestone_reward',
  'admin_direct_gift',
  'campaign_event_reward',
  'referral_reward',
  'order_streak_reward',
] as const;

export type RewardType = (typeof REWARD_TYPES)[number];

export const REWARD_TYPE_META: Record<
  RewardType,
  { label_ar: string; effect_mode: 'percent' | 'fixed' | 'free_delivery' | 'free_product' | 'gift' | 'upgrade' }
> = {
  percent_discount: { label_ar: 'خصم بنسبة مئوية على الطلب', effect_mode: 'percent' },
  fixed_discount: { label_ar: 'خصم بمبلغ ثابت على الطلب', effect_mode: 'fixed' },
  free_delivery: { label_ar: 'توصيل مجاني', effect_mode: 'free_delivery' },
  free_product: { label_ar: 'منتج مجاني بسعر صفر', effect_mode: 'free_product' },
  free_merchant_gift: { label_ar: 'هدية مجانية من متجر مشارك', effect_mode: 'gift' },
  free_upgrade: { label_ar: 'ترقية حجم المنتج أو الخدمة مجاناً', effect_mode: 'upgrade' },
  bogo: { label_ar: 'اشترِ منتجاً واحصل على منتج مجاني', effect_mode: 'free_product' },
  merchant_coupon: { label_ar: 'كوبون خصم لمتجر معين', effect_mode: 'percent' },
  category_coupon: { label_ar: 'كوبون خصم لفئة منتجات معينة', effect_mode: 'percent' },
  service_fee_discount: { label_ar: 'خصم على رسوم خدمة معينة', effect_mode: 'fixed' },
  threshold_gift: { label_ar: 'هدية عند تجاوز قيمة طلب محددة', effect_mode: 'gift' },
  birthday_reward: { label_ar: 'مكافأة خاصة بمناسبة عيد الميلاد', effect_mode: 'percent' },
  winback_reward: { label_ar: 'مكافأة للعميل العائد بعد انقطاع', effect_mode: 'fixed' },
  order_milestone_reward: { label_ar: 'مكافأة صاحب عدد معين من الطلبات', effect_mode: 'fixed' },
  admin_direct_gift: { label_ar: 'هدية مباشرة من الإدارة', effect_mode: 'fixed' },
  campaign_event_reward: { label_ar: 'مكافأة مناسبة أو حملة تسويقية', effect_mode: 'percent' },
  referral_reward: { label_ar: 'مكافأة إحالة صديق', effect_mode: 'fixed' },
  order_streak_reward: { label_ar: 'مكافأة إتمام سلسلة طلبات', effect_mode: 'percent' },
};

export interface RewardsPushDispatcher {
  enqueueSystemPushNotification: (opts: {
    targetApp: 'customer' | 'captain' | 'merchant';
    targetZone?: string;
    recipientId?: string | null;
    category?: 'alert' | 'compliance' | 'operational' | 'promo';
    titleAr: string;
    bodyAr: string;
    deepLink?: string;
    orderId?: string | null;
    status?: string;
    channelId?: 'otlobha_orders_channel';
    sentBy?: string;
  }) => void;
}

let pushDispatcher: RewardsPushDispatcher | null = null;

function sanitizeUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/') || s.startsWith('https://') || s.startsWith('http://')) {
    return s.slice(0, 600);
  }
  return '';
}

function sanitizeColor(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : fallback;
}

function nowIso(): string {
  return new Date().toISOString();
}

function isWithinDateWindow(startsAt?: string | null, endsAt?: string | null): boolean {
  const now = Date.now();
  if (startsAt && String(startsAt).trim()) {
    const ts = Date.parse(String(startsAt));
    if (Number.isFinite(ts) && now < ts) return false;
  }
  if (endsAt && String(endsAt).trim()) {
    const ts = Date.parse(String(endsAt));
    if (Number.isFinite(ts) && now > ts) return false;
  }
  return true;
}

export function initRewardsTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rewards_settings (
      id TEXT PRIMARY KEY,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      system_name_ar TEXT NOT NULL DEFAULT 'افتحها من اطلبها',
      system_name_en TEXT NOT NULL DEFAULT 'Open It by Otlobha',
      description_ar TEXT NOT NULL DEFAULT 'اجمع المفاتيح مع كل طلب مكتمل وافتح صناديق الهدايا والخصومات الحقيقية داخل اطلبها',
      hero_image_url TEXT NOT NULL DEFAULT '',
      chest_default_image_url TEXT NOT NULL DEFAULT '',
      primary_color TEXT NOT NULL DEFAULT '#A92224',
      accent_color TEXT NOT NULL DEFAULT '#D97706',
      show_on_home INTEGER NOT NULL DEFAULT 1,
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      sound_effects_enabled INTEGER NOT NULL DEFAULT 1,
      animations_enabled INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT,
      ends_at TEXT,
      keys_per_completed_order INTEGER NOT NULL DEFAULT 1,
      bonus_order_threshold REAL NOT NULL DEFAULT 200,
      bonus_keys_on_threshold INTEGER NOT NULL DEFAULT 1,
      max_keys_per_customer INTEGER NOT NULL DEFAULT 100,
      extra_key_rules_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reward_campaigns (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      title_ar TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      campaign_type TEXT NOT NULL DEFAULT 'general',
      image_url TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT,
      ends_at TEXT,
      budget_limit REAL NOT NULL DEFAULT 0,
      spent_budget REAL NOT NULL DEFAULT 0,
      bonus_keys_per_order INTEGER NOT NULL DEFAULT 0,
      min_order_for_bonus_keys REAL NOT NULL DEFAULT 0,
      target_audience TEXT NOT NULL DEFAULT 'all',
      target_min_orders INTEGER NOT NULL DEFAULT 0,
      target_inactive_days INTEGER NOT NULL DEFAULT 0,
      max_participants INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reward_boxes (
      id TEXT PRIMARY KEY,
      campaign_id TEXT REFERENCES reward_campaigns(id) ON DELETE SET NULL,
      name_ar TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      design_theme TEXT NOT NULL DEFAULT 'crimson_gold',
      image_url TEXT NOT NULL DEFAULT '',
      required_keys INTEGER NOT NULL DEFAULT 3,
      max_opens_per_customer INTEGER NOT NULL DEFAULT 0,
      eligibility_min_orders INTEGER NOT NULL DEFAULT 0,
      target_audience TEXT NOT NULL DEFAULT 'all',
      starts_at TEXT,
      ends_at TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      total_opens INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reward_prizes (
      id TEXT PRIMARY KEY,
      campaign_id TEXT REFERENCES reward_campaigns(id) ON DELETE SET NULL,
      name_ar TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      reward_type TEXT NOT NULL,
      value_type TEXT NOT NULL DEFAULT 'fixed',
      discount_value REAL NOT NULL DEFAULT 0,
      max_discount_cap REAL NOT NULL DEFAULT 0,
      merchant_id TEXT,
      product_id TEXT,
      category_id TEXT,
      gift_item_name_ar TEXT NOT NULL DEFAULT '',
      upgrade_label_ar TEXT NOT NULL DEFAULT '',
      service_key TEXT NOT NULL DEFAULT '',
      total_quantity INTEGER NOT NULL DEFAULT 0,
      issued_count INTEGER NOT NULL DEFAULT 0,
      used_count INTEGER NOT NULL DEFAULT 0,
      budget_limit REAL NOT NULL DEFAULT 0,
      spent_budget REAL NOT NULL DEFAULT 0,
      min_order_amount REAL NOT NULL DEFAULT 0,
      valid_from TEXT,
      valid_until TEXT,
      validity_days INTEGER NOT NULL DEFAULT 14,
      max_uses_per_customer INTEGER NOT NULL DEFAULT 1,
      allow_stacking_with_coupons INTEGER NOT NULL DEFAULT 0,
      target_audience TEXT NOT NULL DEFAULT 'all',
      auto_apply INTEGER NOT NULL DEFAULT 0,
      requires_admin_approval INTEGER NOT NULL DEFAULT 0,
      terms_ar TEXT NOT NULL DEFAULT '',
      weight INTEGER NOT NULL DEFAULT 10,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reward_box_prizes (
      id TEXT PRIMARY KEY,
      box_id TEXT NOT NULL REFERENCES reward_boxes(id) ON DELETE CASCADE,
      prize_id TEXT NOT NULL REFERENCES reward_prizes(id) ON DELETE CASCADE,
      drop_weight INTEGER NOT NULL DEFAULT 10,
      UNIQUE(box_id, prize_id)
    );

    CREATE TABLE IF NOT EXISTS customer_reward_accounts (
      customer_id TEXT PRIMARY KEY,
      total_keys_earned INTEGER NOT NULL DEFAULT 0,
      available_keys INTEGER NOT NULL DEFAULT 0,
      keys_spent INTEGER NOT NULL DEFAULT 0,
      completed_orders_count INTEGER NOT NULL DEFAULT 0,
      streak_count INTEGER NOT NULL DEFAULT 0,
      last_order_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reward_key_ledger (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      delta_keys INTEGER NOT NULL,
      reason_type TEXT NOT NULL,
      reference_order_id TEXT,
      reference_box_id TEXT,
      campaign_id TEXT,
      note_ar TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_key_ledger_order_unique
      ON reward_key_ledger(reference_order_id, reason_type)
      WHERE reference_order_id IS NOT NULL AND reason_type = 'order_completed';
    CREATE INDEX IF NOT EXISTS idx_reward_key_ledger_cust
      ON reward_key_ledger(customer_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS reward_box_openings (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      customer_id TEXT NOT NULL,
      box_id TEXT NOT NULL REFERENCES reward_boxes(id),
      campaign_id TEXT,
      prize_id TEXT NOT NULL REFERENCES reward_prizes(id),
      customer_reward_id TEXT NOT NULL,
      keys_spent INTEGER NOT NULL DEFAULT 0,
      reveal_acknowledged INTEGER NOT NULL DEFAULT 0,
      opened_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_reward_box_openings_cust
      ON reward_box_openings(customer_id, opened_at DESC);

    CREATE TABLE IF NOT EXISTS customer_rewards (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      prize_id TEXT NOT NULL REFERENCES reward_prizes(id),
      campaign_id TEXT,
      box_id TEXT,
      opening_id TEXT,
      source_type TEXT NOT NULL DEFAULT 'box_open',
      reward_name_ar TEXT NOT NULL,
      reward_description_ar TEXT NOT NULL DEFAULT '',
      reward_image_url TEXT NOT NULL DEFAULT '',
      reward_type TEXT NOT NULL,
      value_type TEXT NOT NULL DEFAULT 'fixed',
      discount_value REAL NOT NULL DEFAULT 0,
      max_discount_cap REAL NOT NULL DEFAULT 0,
      merchant_id TEXT,
      product_id TEXT,
      category_id TEXT,
      gift_item_name_ar TEXT NOT NULL DEFAULT '',
      upgrade_label_ar TEXT NOT NULL DEFAULT '',
      service_key TEXT NOT NULL DEFAULT '',
      min_order_amount REAL NOT NULL DEFAULT 0,
      allow_stacking_with_coupons INTEGER NOT NULL DEFAULT 0,
      auto_apply INTEGER NOT NULL DEFAULT 0,
      terms_ar TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'available',
      approval_status TEXT NOT NULL DEFAULT 'approved',
      reserved_order_id TEXT,
      used_order_id TEXT,
      applied_discount_amount REAL NOT NULL DEFAULT 0,
      expires_at TEXT,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_customer_rewards_cust_status
      ON customer_rewards(customer_id, status, issued_at DESC);
    CREATE INDEX IF NOT EXISTS idx_customer_rewards_order
      ON customer_rewards(reserved_order_id);

    CREATE TABLE IF NOT EXISTS reward_audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_name TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      customer_id TEXT,
      details_ar TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_reward_audit_created
      ON reward_audit_logs(created_at DESC);
  `);

  // Seed default configuration & starter boxes/prizes ONLY on first run (non-destructive)
  const existingSettings = db
    .prepare('SELECT id FROM rewards_settings WHERE id = ?')
    .get('default') as { id: string } | undefined;

  if (!existingSettings) {
    db.prepare(`
      INSERT INTO rewards_settings (
        id, is_enabled, system_name_ar, system_name_en, description_ar,
        primary_color, accent_color, show_on_home, notifications_enabled,
        sound_effects_enabled, animations_enabled,
        keys_per_completed_order, bonus_order_threshold, bonus_keys_on_threshold, max_keys_per_customer
      ) VALUES (
        'default', 1, 'افتحها من اطلبها', 'Open It by Otlobha',
        'اجمع المفاتيح مع كل طلب مكتمل وافتح صناديق المفاجآت لتربح توصيلاً مجانياً وخصومات وهدايا حقيقية من متاجر اطلبها',
        '#A92224', '#D97706', 1, 1, 1, 1, 1, 200, 1, 100
      )
    `).run();

    const campId = 'rwcamp_launch';
    db.prepare(`
      INSERT OR IGNORE INTO reward_campaigns (
        id, code, title_ar, description_ar, campaign_type, is_active,
        budget_limit, bonus_keys_per_order, min_order_for_bonus_keys, target_audience
      ) VALUES (?, 'OTLOBHA_LAUNCH', 'حملة افتتاح اطلبها', 'احتفالاً بانطلاق نظام المكافآت: اجمع مفاتيحك واربح جوائز حقيقية مع كل طلب', 'launch', 1, 25000, 0, 0, 'all')
    `).run(campId);

    const boxGoldId = 'rwbox_gold';
    const boxRoyalId = 'rwbox_royal';
    db.prepare(`
      INSERT OR IGNORE INTO reward_boxes (
        id, campaign_id, name_ar, description_ar, design_theme, required_keys, max_opens_per_customer, sort_order, is_active
      ) VALUES
        (?, ?, 'صندوق اطلبها الذهبي', 'افتح الصندوق الذهبي بـ 3 مفاتيح واربح توصيلاً مجانياً أو خصماً فورياً أو هدية مميزة', 'crimson_gold', 3, 0, 1, 1),
        (?, ?, 'صندوق المفاجآت الملكي', 'جوائز أكبر وخصومات حصرية وهدايا مجانية مقابل 5 مفاتيح', 'royal_ruby', 5, 0, 2, 1)
    `).run(boxGoldId, campId, boxRoyalId, campId);

    const starterPrizes = [
      {
        id: 'rwprz_free_del',
        name_ar: 'توصيل مجاني بالكامل',
        description_ar: 'استمتع بتوصيل مجاني على طلبك القادم من أي متجر داخل اطلبها',
        reward_type: 'free_delivery',
        value_type: 'free_delivery',
        discount_value: 0,
        max_discount_cap: 40,
        min_order_amount: 60,
        validity_days: 14,
        terms_ar: 'صالح لطلب واحد بحد أدنى 60 ج.م على المنتجات، وتُلغى رسوم التوصيل تلقائياً عند الاختيار في السلة.',
        weight: 35,
      },
      {
        id: 'rwprz_pct15',
        name_ar: 'خصم 15% على طلبك القادم',
        description_ar: 'خصم فوري بنسبة 15% على إجمالي المنتجات بحد أقصى 45 ج.م',
        reward_type: 'percent_discount',
        value_type: 'percent',
        discount_value: 15,
        max_discount_cap: 45,
        min_order_amount: 100,
        validity_days: 14,
        terms_ar: 'يُطبق على إجمالي سلة المنتجات بحد أدنى 100 ج.م وحد أقصى للخصم 45 ج.م.',
        weight: 30,
      },
      {
        id: 'rwprz_fix25',
        name_ar: 'خصم فوري 25 ج.م',
        description_ar: 'خصم ثابت بقيمة 25 ج.م يُخصم مباشرة من فاتورة طلبك القادم',
        reward_type: 'fixed_discount',
        value_type: 'fixed',
        discount_value: 25,
        max_discount_cap: 25,
        min_order_amount: 120,
        validity_days: 14,
        terms_ar: 'صالح للطلبات بقيمة 120 ج.م فأكثر، استخدام لمرة واحدة.',
        weight: 25,
      },
      {
        id: 'rwprz_gift_snack',
        name_ar: 'هدية مفاجأة مجانية مع طلبك',
        description_ar: 'هدية مجانية تُضاف إلى فاتورة طلبك بسعر صفر من المتاجر المشاركة',
        reward_type: 'free_merchant_gift',
        value_type: 'gift',
        discount_value: 0,
        max_discount_cap: 30,
        min_order_amount: 80,
        gift_item_name_ar: 'هدية اطلبها المجانية',
        validity_days: 14,
        terms_ar: 'تُضاف كعنصر مجاني بسعر صفر مع طلبك القادم عند تجاوز 80 ج.م.',
        weight: 20,
      },
      {
        id: 'rwprz_upgrade',
        name_ar: 'ترقية مجانية لحجم طلبك',
        description_ar: 'احصل على ترقية مجانية للحجم الأكبر على منتج مؤهل في طلبك بدون تكلفة إضافية',
        reward_type: 'free_upgrade',
        value_type: 'upgrade',
        discount_value: 0,
        max_discount_cap: 35,
        min_order_amount: 90,
        upgrade_label_ar: 'ترقية الحجم مجاناً (هدية افتحها من اطلبها)',
        validity_days: 14,
        terms_ar: 'تُطبق الترقية المجانية على الطلب المؤهل بدون أي زيادة في السعر.',
        weight: 15,
      },
      {
        id: 'rwprz_fix50_royal',
        name_ar: 'خصم ملكي 50 ج.م',
        description_ar: 'خصم مميز بقيمة 50 ج.م على طلبك القادم',
        reward_type: 'fixed_discount',
        value_type: 'fixed',
        discount_value: 50,
        max_discount_cap: 50,
        min_order_amount: 200,
        validity_days: 21,
        terms_ar: 'صالح للطلبات بقيمة 200 ج.م فأكثر.',
        weight: 25,
      },
    ];

    const insertPrize = db.prepare(`
      INSERT OR IGNORE INTO reward_prizes (
        id, campaign_id, name_ar, description_ar, reward_type, value_type,
        discount_value, max_discount_cap, gift_item_name_ar, upgrade_label_ar,
        total_quantity, budget_limit, min_order_amount, validity_days,
        max_uses_per_customer, allow_stacking_with_coupons, target_audience,
        auto_apply, requires_admin_approval, terms_ar, weight, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 1, 0, 'all', 0, 0, ?, ?, 1)
    `);
    const linkPrize = db.prepare(`
      INSERT OR IGNORE INTO reward_box_prizes (id, box_id, prize_id, drop_weight) VALUES (?, ?, ?, ?)
    `);

    for (const p of starterPrizes) {
      insertPrize.run(
        p.id,
        campId,
        p.name_ar,
        p.description_ar,
        p.reward_type,
        p.value_type,
        p.discount_value,
        p.max_discount_cap,
        p.gift_item_name_ar || '',
        p.upgrade_label_ar || '',
        p.min_order_amount,
        p.validity_days,
        p.terms_ar,
        p.weight
      );
      if (p.id !== 'rwprz_fix50_royal') {
        linkPrize.run(uid('rbp'), boxGoldId, p.id, p.weight);
      }
      linkPrize.run(uid('rbp'), boxRoyalId, p.id, p.id === 'rwprz_fix50_royal' ? 40 : p.weight);
    }
  }
}

export function getRewardsSettings(): Record<string, unknown> {
  const row = db
    .prepare('SELECT * FROM rewards_settings WHERE id = ?')
    .get('default') as Record<string, unknown> | undefined;
  if (!row) {
    initRewardsTables();
    return db.prepare('SELECT * FROM rewards_settings WHERE id = ?').get('default') as Record<string, unknown>;
  }
  let extraRules: Record<string, unknown> = {};
  try {
    extraRules = JSON.parse(String(row.extra_key_rules_json || '{}'));
  } catch {
    extraRules = {};
  }
  const withinWindow = isWithinDateWindow(row.starts_at as string | null, row.ends_at as string | null);
  const masterEnabled = Number(row.is_enabled || 0) === 1;
  return {
    ...row,
    is_enabled: masterEnabled,
    effectively_active: masterEnabled && withinWindow,
    show_on_home: Number(row.show_on_home || 0) === 1,
    notifications_enabled: Number(row.notifications_enabled || 0) === 1,
    sound_effects_enabled: Number(row.sound_effects_enabled || 0) === 1,
    animations_enabled: Number(row.animations_enabled || 0) === 1,
    keys_per_completed_order: Number(row.keys_per_completed_order || 1),
    bonus_order_threshold: Number(row.bonus_order_threshold || 0),
    bonus_keys_on_threshold: Number(row.bonus_keys_on_threshold || 0),
    max_keys_per_customer: Number(row.max_keys_per_customer || 100),
    extra_key_rules: extraRules,
  };
}

export function isRewardsSystemActive(): boolean {
  const cfg = getRewardsSettings();
  return Boolean(cfg.effectively_active);
}

function logRewardAudit(entry: {
  actor_id?: string | null;
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  customer_id?: string | null;
  details_ar: string;
  meta?: Record<string, unknown>;
}): void {
  db.prepare(`
    INSERT INTO reward_audit_logs (
      id, actor_id, actor_name, actor_role, action, entity_type, entity_id, customer_id, details_ar, meta_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    uid('rwaud'),
    entry.actor_id || null,
    entry.actor_name,
    entry.actor_role,
    entry.action,
    entry.entity_type,
    entry.entity_id || null,
    entry.customer_id || null,
    entry.details_ar,
    JSON.stringify(entry.meta || {})
  );
}

function ensureCustomerRewardAccount(customerId: string): {
  customer_id: string;
  total_keys_earned: number;
  available_keys: number;
  keys_spent: number;
  completed_orders_count: number;
  streak_count: number;
  last_order_at: string | null;
} {
  db.prepare(`
    INSERT OR IGNORE INTO customer_reward_accounts (customer_id) VALUES (?)
  `).run(customerId);
  return db
    .prepare('SELECT * FROM customer_reward_accounts WHERE customer_id = ?')
    .get(customerId) as {
    customer_id: string;
    total_keys_earned: number;
    available_keys: number;
    keys_spent: number;
    completed_orders_count: number;
    streak_count: number;
    last_order_at: string | null;
  };
}

function expireStaleCustomerRewards(customerId?: string): void {
  if (customerId) {
    db.prepare(`
      UPDATE customer_rewards
      SET status = 'expired'
      WHERE customer_id = ? AND status = 'available' AND expires_at IS NOT NULL AND expires_at <= datetime('now')
    `).run(customerId);
  } else {
    db.prepare(`
      UPDATE customer_rewards
      SET status = 'expired'
      WHERE status = 'available' AND expires_at IS NOT NULL AND expires_at <= datetime('now')
    `).run();
  }
}

function resolveCustomerIdFromRequest(req: Request): string | null {
  const auth = req.auth as AuthContext | undefined;
  if (auth?.role === 'customer' && auth.id) return String(auth.id);
  const fromHeader = String(req.headers['x-otlobha-customer-id'] || '').trim();
  if (fromHeader && !auth) return fromHeader;
  const fromQuery = String(req.query.customer_id || '').trim();
  if (fromQuery && auth && ALL_ADMIN_ROLES.includes(auth.role as (typeof ALL_ADMIN_ROLES)[number])) {
    return fromQuery;
  }
  return auth?.id ? String(auth.id) : fromHeader || null;
}

function getCustomerOrderStats(customerId: string): {
  deliveredCount: number;
  daysSinceLastOrder: number | null;
} {
  const row = db
    .prepare(
      `SELECT COUNT(*) as c, MAX(COALESCE(delivered_at, created_at)) as last_at
       FROM orders WHERE customer_id = ? AND status = 'delivered'`
    )
    .get(customerId) as { c: number; last_at: string | null } | undefined;
  let daysSince: number | null = null;
  if (row?.last_at) {
    const ts = Date.parse(row.last_at);
    if (Number.isFinite(ts)) {
      daysSince = Math.max(0, Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24)));
    }
  }
  return { deliveredCount: Number(row?.c || 0), daysSinceLastOrder: daysSince };
}

function isCustomerEligibleForAudience(
  audience: string,
  customerId: string,
  minOrders = 0,
  inactiveDays = 0
): boolean {
  const stats = getCustomerOrderStats(customerId);
  if (minOrders > 0 && stats.deliveredCount < minOrders) return false;
  if (audience === 'new_customers' || audience === 'new') return stats.deliveredCount <= 1;
  if (audience === 'active') return stats.deliveredCount >= 1;
  if (audience === 'vip_customers' || audience === 'frequent_customers' || audience === 'vip') {
    return stats.deliveredCount >= Math.max(3, minOrders);
  }
  if (audience === 'returning_inactive' || audience === 'inactive') {
    const reqDays = inactiveDays > 0 ? inactiveDays : 14;
    return stats.daysSinceLastOrder !== null && stats.daysSinceLastOrder >= reqDays;
  }
  return true;
}

function serializeBoxWithPrizes(
  box: Record<string, unknown>,
  customerId?: string | null,
  customerAvailableKeys?: number | null
) {
  const links = db
    .prepare(
      `SELECT p.*, rbp.drop_weight
       FROM reward_box_prizes rbp
       JOIN reward_prizes p ON p.id = rbp.prize_id
       WHERE rbp.box_id = ?
       ORDER BY rbp.drop_weight DESC, p.created_at DESC`
    )
    .all(String(box.id)) as Array<Record<string, unknown>>;

  let customerOpens = 0;
  if (customerId) {
    const cnt = db
      .prepare('SELECT COUNT(*) as c FROM reward_box_openings WHERE box_id = ? AND customer_id = ?')
      .get(String(box.id), customerId) as { c: number } | undefined;
    customerOpens = Number(cnt?.c || 0);
  }

  let campaignActive = true;
  let campaignTitle = '';
  if (box.campaign_id) {
    const camp = db
      .prepare('SELECT * FROM reward_campaigns WHERE id = ?')
      .get(String(box.campaign_id)) as Record<string, unknown> | undefined;
    if (camp) {
      campaignTitle = String(camp.title_ar || '');
      const campWindowOk = isWithinDateWindow(camp.starts_at as string | null, camp.ends_at as string | null);
      const campBudgetOk =
        Number(camp.budget_limit || 0) <= 0 || Number(camp.spent_budget || 0) < Number(camp.budget_limit || 0);
      campaignActive = Number(camp.is_active || 0) === 1 && campWindowOk && campBudgetOk;
    }
  }

  const boxWindowOk = isWithinDateWindow(box.starts_at as string | null, box.ends_at as string | null);
  const requiredKeys = Math.max(1, Number(box.required_keys || 3));
  const maxOpens = Number(box.max_opens_per_customer || 0);
  const remainingOpens = maxOpens > 0 ? Math.max(0, maxOpens - customerOpens) : null;
  const reachedMaxOpens = maxOpens > 0 && customerOpens >= maxOpens;
  const hasActivePrizes = links.some((l) => Number(l.is_active || 0) === 1);
  const effectivelyAvailable =
    Number(box.is_active || 0) === 1 &&
    boxWindowOk &&
    campaignActive &&
    (remainingOpens === null || remainingOpens > 0) &&
    hasActivePrizes;

  const minOrdersReq = Number(box.eligibility_min_orders || 0);
  const audienceEligible = customerId
    ? isCustomerEligibleForAudience(String(box.target_audience || 'all'), customerId, minOrdersReq, 0)
    : true;
  const availKeys =
    customerAvailableKeys !== undefined && customerAvailableKeys !== null
      ? Math.max(0, Number(customerAvailableKeys || 0))
      : 0;
  const hasEnoughKeys = Boolean(customerId) && availKeys >= requiredKeys;
  const canOpen = Boolean(customerId) && effectivelyAvailable && audienceEligible && hasEnoughKeys && !reachedMaxOpens;

  let cannotOpenReasonAr: string | null = null;
  if (customerId && !canOpen) {
    if (reachedMaxOpens) {
      cannotOpenReasonAr = 'وصلت للحد الأقصى لفتح هذا الصندوق';
    } else if (!hasActivePrizes) {
      cannotOpenReasonAr = 'لا توجد جوائز نشطة متاحة داخل هذا الصندوق حاليًا';
    } else if (!campaignActive || !boxWindowOk) {
      cannotOpenReasonAr = 'هذا الصندوق غير متاح حاليًا';
    } else if (!audienceEligible) {
      cannotOpenReasonAr =
        minOrdersReq > 0
          ? `يتطلب إتمام ${minOrdersReq} طلبات مكتملة على الأقل لفتح هذا الصندوق`
          : 'لا تنطبق شروط الفئة المستهدفة لهذا الصندوق على حسابك حاليًا';
    } else if (!hasEnoughKeys) {
      const rem = Math.max(1, requiredKeys - availKeys);
      cannotOpenReasonAr = `أكمل طلباتك لجمع ${rem} ${rem === 1 ? 'مفتاح' : 'مفاتيح'}`;
    }
  }

  return {
    ...box,
    is_active: Number(box.is_active || 0) === 1,
    required_keys: requiredKeys,
    max_opens_per_customer: maxOpens,
    eligibility_min_orders: minOrdersReq,
    total_opens: Number(box.total_opens || 0),
    customer_opens_count: customerOpens,
    remaining_opens: remainingOpens,
    user_reached_max_opens: reachedMaxOpens,
    audience_eligible: audienceEligible,
    can_open: canOpen,
    cannot_open_reason_ar: cannotOpenReasonAr,
    campaign_title_ar: campaignTitle,
    effectively_available: effectivelyAvailable,
    prizes: links.map((p) => ({
      id: String(p.id),
      name_ar: String(p.name_ar || ''),
      description_ar: String(p.description_ar || ''),
      image_url: String(p.image_url || ''),
      reward_type: String(p.reward_type || 'fixed_discount'),
      reward_type_label_ar:
        REWARD_TYPE_META[String(p.reward_type) as RewardType]?.label_ar || String(p.reward_type || ''),
      value_type: String(p.value_type || 'fixed'),
      discount_value: Number(p.discount_value || 0),
      max_discount_cap: Number(p.max_discount_cap || 0),
      min_order_amount: Number(p.min_order_amount || 0),
      gift_item_name_ar: String(p.gift_item_name_ar || ''),
      upgrade_label_ar: String(p.upgrade_label_ar || ''),
      drop_weight: Number(p.drop_weight || p.weight || 10),
      is_active: Number(p.is_active || 0) === 1,
    })),
  };
}

export interface EvaluatedOrderReward {
  customerRewardId: string;
  prizeId: string;
  campaignId: string | null;
  rewardNameAr: string;
  rewardType: string;
  discountAmount: number;
  freeDeliveryApplied: boolean;
  giftItem: {
    product_id: string;
    name_ar: string;
    quantity: number;
    unit_price: number;
    merchant_id?: string | null;
    is_reward_gift: true;
    reward_id: string;
  } | null;
  upgradeNoteAr: string | null;
  estimatedCost: number;
}

export interface RewardEvaluationInput {
  customerId: string | null;
  customerRewardId?: string | null;
  selectedProductId?: string | null;
  subtotal: number;
  deliveryFee: number;
  merchantIds: string[];
  categoryIds?: string[];
  productIds?: string[];
  serviceKey?: string;
  hasCouponCode?: boolean;
}

export function evaluateCustomerRewardForCart(input: RewardEvaluationInput): {
  ok: boolean;
  error?: string;
  applied?: EvaluatedOrderReward;
} {
  const rid = String(input.customerRewardId || '').trim();
  if (!rid) return { ok: true };

  if (!isRewardsSystemActive()) {
    return { ok: false, error: 'نظام المكافآت متوقف حاليًا' };
  }
  if (!input.customerId) {
    return { ok: false, error: 'يجب تسجيل الدخول لاستخدام مكافآتك في السلة' };
  }

  expireStaleCustomerRewards(input.customerId);

  const rw = db
    .prepare('SELECT * FROM customer_rewards WHERE id = ? AND customer_id = ?')
    .get(rid, input.customerId) as Record<string, unknown> | undefined;

  if (!rw) {
    return { ok: false, error: 'المكافأة غير موجودة أو لا تخص هذا الحساب' };
  }
  if (String(rw.approval_status || 'approved') !== 'approved') {
    return { ok: false, error: 'هذه المكافأة بانتظار موافقة الإدارة قبل استخدامها' };
  }
  if (String(rw.status) === 'used') {
    return { ok: false, error: 'تم استخدام هذه المكافأة بالفعل في طلب سابق' };
  }
  if (String(rw.status) === 'reserved') {
    return { ok: false, error: 'هذه المكافأة محجوزة حاليًا على طلب قيد التنفيذ' };
  }
  if (String(rw.status) === 'expired') {
    return { ok: false, error: 'انتهت صلاحية هذه المكافأة' };
  }
  if (String(rw.status) !== 'available') {
    return { ok: false, error: 'هذه المكافأة غير متاحة للاستخدام حاليًا' };
  }
  if (rw.expires_at && !isWithinDateWindow(null, String(rw.expires_at))) {
    db.prepare("UPDATE customer_rewards SET status = 'expired' WHERE id = ?").run(rid);
    return { ok: false, error: 'انتهت صلاحية هذه المكافأة' };
  }

  // Stacking check with coupon code
  if (input.hasCouponCode && Number(rw.allow_stacking_with_coupons || 0) !== 1) {
    return { ok: false, error: 'لا يمكن الجمع بين هذه المكافأة وكود خصم آخر في نفس الطلب' };
  }

  // Min order check
  const minOrder = Number(rw.min_order_amount || 0);
  if (minOrder > 0 && input.subtotal < minOrder) {
    return {
      ok: false,
      error: `الحد الأدنى لاستخدام هذه المكافأة هو ${minOrder.toFixed(0)} ج.م على المنتجات`,
    };
  }

  // Target merchant check
  const targetMerchantId = String(rw.merchant_id || '').trim();
  if (targetMerchantId && !input.merchantIds.includes(targetMerchantId)) {
    const mRow = db
      .prepare('SELECT business_name_ar FROM merchants WHERE id = ?')
      .get(targetMerchantId) as { business_name_ar?: string } | undefined;
    return {
      ok: false,
      error: `هذه المكافأة صالحة فقط للطلب من متجر ${mRow?.business_name_ar || 'المتجر المحدد'}`,
    };
  }

  // Target category check
  const targetCategoryId = String(rw.category_id || '').trim();
  if (targetCategoryId) {
    const cartCats = input.categoryIds || [];
    if (cartCats.length > 0 && !cartCats.includes(targetCategoryId)) {
      return { ok: false, error: 'هذه المكافأة مخصصة لفئة منتجات محددة غير موجودة في سلتك' };
    }
  }

  // Target service check
  const targetService = String(rw.service_key || '').trim();
  if (targetService && input.serviceKey && targetService !== input.serviceKey) {
    return { ok: false, error: 'هذه المكافأة مخصصة لخدمة أخرى' };
  }

  const rewardType = String(rw.reward_type || 'fixed_discount') as RewardType;
  const valueType = String(rw.value_type || 'fixed');
  const discountVal = Math.max(0, Number(rw.discount_value || 0));
  const maxCap = Math.max(0, Number(rw.max_discount_cap || 0));

  let discountAmount = 0;
  let freeDeliveryApplied = false;
  let giftItem: EvaluatedOrderReward['giftItem'] = null;
  let upgradeNoteAr: string | null = null;
  let estimatedCost = 0;

  if (rewardType === 'free_delivery' || valueType === 'free_delivery') {
    freeDeliveryApplied = true;
    const cappedDelivery =
      maxCap > 0 ? Math.min(input.deliveryFee, maxCap) : input.deliveryFee;
    discountAmount = Math.max(0, Number(cappedDelivery.toFixed(2)));
    estimatedCost = discountAmount;
  } else if (
    rewardType === 'free_product' ||
    rewardType === 'bogo' ||
    rewardType === 'free_merchant_gift' ||
    rewardType === 'threshold_gift' ||
    valueType === 'free_product' ||
    valueType === 'gift'
  ) {
    const chosenProdId = String(rw.product_id || input.selectedProductId || '').trim();
    let prodName = String(rw.gift_item_name_ar || rw.reward_name_ar || 'منتج هدية مجاني');
    let prodMerchantId: string | null = targetMerchantId || input.merchantIds[0] || null;
    let prodRefPrice = maxCap || discountVal;

    if (chosenProdId) {
      const pRow = db
        .prepare('SELECT id, name_ar, merchant_id, base_price, sale_price, is_available FROM products WHERE id = ?')
        .get(chosenProdId) as Record<string, unknown> | undefined;
      if (pRow) {
        prodName = String(pRow.name_ar || prodName);
        prodMerchantId = String(pRow.merchant_id || prodMerchantId || '');
        prodRefPrice = Number(pRow.sale_price || pRow.base_price || prodRefPrice || 0);
      }
    }
    giftItem = {
      product_id: chosenProdId || `gift_${rid}`,
      name_ar: prodName.includes('هدية') ? prodName : `${prodName} (هدية مجانية)`,
      quantity: 1,
      unit_price: 0,
      merchant_id: prodMerchantId,
      is_reward_gift: true,
      reward_id: rid,
    };
    estimatedCost = Number((prodRefPrice || 0).toFixed(2));
  } else if (rewardType === 'free_upgrade' || valueType === 'upgrade') {
    upgradeNoteAr = String(
      rw.upgrade_label_ar || `ترقية مجانية: ${String(rw.reward_name_ar || 'ترقية حجم المنتج')}`
    );
    estimatedCost = Number((maxCap || discountVal || 0).toFixed(2));
  } else if (valueType === 'percent' || rewardType === 'percent_discount') {
    let rawDisc = (input.subtotal * discountVal) / 100;
    if (maxCap > 0) rawDisc = Math.min(rawDisc, maxCap);
    discountAmount = Math.max(0, Math.min(input.subtotal, Number(rawDisc.toFixed(2))));
    estimatedCost = discountAmount;
  } else {
    // Fixed amount discount (fixed_discount, service_fee_discount, merchant_coupon, category_coupon, milestone, etc.)
    const baseCap = rewardType === 'service_fee_discount' ? input.deliveryFee : input.subtotal;
    let rawDisc = discountVal;
    if (maxCap > 0) rawDisc = Math.min(rawDisc, maxCap);
    discountAmount = Math.max(0, Math.min(baseCap, Number(rawDisc.toFixed(2))));
    estimatedCost = discountAmount;
  }

  return {
    ok: true,
    applied: {
      customerRewardId: rid,
      prizeId: String(rw.prize_id),
      campaignId: rw.campaign_id ? String(rw.campaign_id) : null,
      rewardNameAr: String(rw.reward_name_ar || 'مكافأة اطلبها'),
      rewardType,
      discountAmount,
      freeDeliveryApplied,
      giftItem,
      upgradeNoteAr,
      estimatedCost,
    },
  };
}

/**
 * Atomically reserves a customer reward inside the order-creation DB transaction.
 * Throws 'REWARD_ALREADY_USED' if a concurrent request already grabbed it.
 */
export function reserveCustomerRewardInTx(params: {
  customerRewardId: string;
  customerId: string;
  orderId: string;
  orderNumber: string;
  appliedDiscountAmount: number;
  actorName: string;
}): void {
  const res = db
    .prepare(
      `UPDATE customer_rewards
       SET status = 'reserved', reserved_order_id = ?, applied_discount_amount = ?
       WHERE id = ? AND customer_id = ? AND status = 'available' AND approval_status = 'approved'`
    )
    .run(params.orderId, params.appliedDiscountAmount, params.customerRewardId, params.customerId);

  if (res.changes !== 1) {
    throw new Error('REWARD_ALREADY_USED');
  }

  logRewardAudit({
    actor_id: params.customerId,
    actor_name: params.actorName,
    actor_role: 'customer',
    action: 'REWARD_RESERVED_FOR_ORDER',
    entity_type: 'customer_rewards',
    entity_id: params.customerRewardId,
    customer_id: params.customerId,
    details_ar: `حجز المكافأة للطلب #${params.orderNumber} بخصم ${params.appliedDiscountAmount.toFixed(2)} ج.م`,
    meta: { order_id: params.orderId, discount: params.appliedDiscountAmount },
  });
}

/**
 * Restores any reserved reward attached to a cancelled/refunded order back to 'available'
 * (if not expired), ensuring customers never lose a reward on cancelled orders.
 */
export function handleOrderCancelledForRewards(orderId: string, reasonAr = 'إلغاء الطلب'): void {
  try {
    const reserved = db
      .prepare("SELECT * FROM customer_rewards WHERE reserved_order_id = ? AND status = 'reserved'")
      .all(orderId) as Array<Record<string, unknown>>;

    if (reserved.length === 0) return;

    const tx = db.transaction(() => {
      for (const rw of reserved) {
        const stillValid = !rw.expires_at || isWithinDateWindow(null, String(rw.expires_at));
        const nextStatus = stillValid ? 'available' : 'expired';
        db.prepare(
          `UPDATE customer_rewards
           SET status = ?, reserved_order_id = NULL, applied_discount_amount = 0
           WHERE id = ? AND status = 'reserved'`
        ).run(nextStatus, String(rw.id));

        logRewardAudit({
          actor_name: 'النظام',
          actor_role: 'system',
          action: 'REWARD_RESTORED_ON_CANCEL',
          entity_type: 'customer_rewards',
          entity_id: String(rw.id),
          customer_id: String(rw.customer_id),
          details_ar: `إرجاع المكافأة (${String(rw.reward_name_ar)}) للعميل بسبب ${reasonAr}`,
          meta: { order_id: orderId, restored_status: nextStatus },
        });
      }
    });
    tx();
  } catch (err) {
    console.warn('[Rewards] restore on cancel warning:', err instanceof Error ? err.message : err);
  }
}

/**
 * Called whenever an order transitions to 'delivered'.
 * 1) Finalizes any reserved reward on that order as permanently 'used' + updates prize/campaign spent_budget.
 * 2) Awards keys to the customer (idempotently per order_id) if the Rewards system is active.
 * 3) Sends a celebratory notification when the customer unlocks enough keys to open a chest.
 */
export function handleOrderDeliveredForRewards(orderId: string): {
  keysAwarded: number;
  finalizedRewardId: string | null;
} {
  let keysAwarded = 0;
  let finalizedRewardId: string | null = null;

  try {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
      | Record<string, unknown>
      | undefined;
    if (!order || String(order.status) !== 'delivered') {
      return { keysAwarded: 0, finalizedRewardId: null };
    }

    const customerId = order.customer_id ? String(order.customer_id).trim() : '';
    const orderNumber = String(order.order_number || orderId);
    const subtotal = Number(order.subtotal || 0);
    const totalAmount = Number(order.total_amount || 0);
    const zoneName = String(order.zone_name || 'all');

    // Step 1: Finalize any reserved reward permanently (even if system was toggled off after checkout)
    const reserved = db
      .prepare("SELECT * FROM customer_rewards WHERE reserved_order_id = ? AND status = 'reserved'")
      .get(orderId) as Record<string, unknown> | undefined;

    if (reserved) {
      const finalizeTx = db.transaction(() => {
        const upd = db
          .prepare(
            `UPDATE customer_rewards
             SET status = 'used', used_order_id = ?, used_at = datetime('now')
             WHERE id = ? AND status = 'reserved'`
          )
          .run(orderId, String(reserved.id));

        if (upd.changes === 1) {
          finalizedRewardId = String(reserved.id);
          const actualCost = Math.max(
            Number(reserved.applied_discount_amount || 0),
            Number(reserved.max_discount_cap || 0) > 0 &&
              ['free_product', 'free_merchant_gift', 'free_upgrade', 'threshold_gift', 'bogo'].includes(
                String(reserved.reward_type)
              )
              ? Number(reserved.max_discount_cap || 0)
              : 0
          );

          db.prepare(
            'UPDATE reward_prizes SET used_count = used_count + 1, spent_budget = ROUND(spent_budget + ?, 2) WHERE id = ?'
          ).run(actualCost, String(reserved.prize_id));

          if (reserved.campaign_id) {
            db.prepare(
              'UPDATE reward_campaigns SET spent_budget = ROUND(spent_budget + ?, 2) WHERE id = ?'
            ).run(actualCost, String(reserved.campaign_id));
          }

          logRewardAudit({
            actor_name: 'النظام',
            actor_role: 'system',
            action: 'REWARD_REDEEMED_FINAL',
            entity_type: 'customer_rewards',
            entity_id: String(reserved.id),
            customer_id: String(reserved.customer_id),
            details_ar: `اعتماد استخدام المكافأة (${String(reserved.reward_name_ar)}) نهائياً على الطلب #${orderNumber}`,
            meta: { order_id: orderId, actual_cost: actualCost },
          });
        }
      });
      finalizeTx();
    }

    // Step 2: Award keys ONLY if system is currently ON and active, and customer is signed-in
    if (!customerId || !isRewardsSystemActive()) {
      return { keysAwarded: 0, finalizedRewardId };
    }

    const cfg = getRewardsSettings();
    const baseKeys = Math.max(0, Number(cfg.keys_per_completed_order || 1));
    const thresholdAmt = Math.max(0, Number(cfg.bonus_order_threshold || 0));
    const thresholdBonus =
      thresholdAmt > 0 && (subtotal >= thresholdAmt || totalAmount >= thresholdAmt)
        ? Math.max(0, Number(cfg.bonus_keys_on_threshold || 0))
        : 0;

    // Active campaigns bonus keys
    const activeCampaigns = db
      .prepare('SELECT * FROM reward_campaigns WHERE is_active = 1 AND bonus_keys_per_order > 0')
      .all() as Array<Record<string, unknown>>;

    let campaignBonus = 0;
    let bonusCampaignId: string | null = null;
    for (const c of activeCampaigns) {
      if (!isWithinDateWindow(c.starts_at as string | null, c.ends_at as string | null)) continue;
      const minOrd = Number(c.min_order_for_bonus_keys || 0);
      if (minOrd > 0 && subtotal < minOrd) continue;
      if (
        !isCustomerEligibleForAudience(
          String(c.target_audience || 'all'),
          customerId,
          Number(c.target_min_orders || 0),
          Number(c.target_inactive_days || 0)
        )
      ) {
        continue;
      }
      const add = Number(c.bonus_keys_per_order || 0);
      if (add > campaignBonus) {
        campaignBonus = add;
        bonusCampaignId = String(c.id);
      }
    }

    const totalRawKeys = baseKeys + thresholdBonus + campaignBonus;
    if (totalRawKeys <= 0) {
      return { keysAwarded: 0, finalizedRewardId };
    }

    const maxKeysCap = Math.max(0, Number(cfg.max_keys_per_customer || 100));
    let newAvailableKeys = 0;
    let prevAvailableKeys = 0;

    const awardTx = db.transaction(() => {
      // Idempotency guard: never award twice for the same delivered order
      const already = db
        .prepare(
          "SELECT id FROM reward_key_ledger WHERE reference_order_id = ? AND reason_type = 'order_completed'"
        )
        .get(orderId) as { id: string } | undefined;
      if (already) return;

      const acct = ensureCustomerRewardAccount(customerId);
      prevAvailableKeys = Number(acct.available_keys || 0);
      const allowedToAdd =
        maxKeysCap > 0 ? Math.max(0, Math.min(totalRawKeys, maxKeysCap - prevAvailableKeys)) : totalRawKeys;

      if (allowedToAdd <= 0) return;

      keysAwarded = allowedToAdd;
      newAvailableKeys = prevAvailableKeys + allowedToAdd;

      db.prepare(`
        INSERT INTO reward_key_ledger (
          id, customer_id, delta_keys, reason_type, reference_order_id, campaign_id, note_ar
        ) VALUES (?, ?, ?, 'order_completed', ?, ?, ?)
      `).run(
        uid('rwkl'),
        customerId,
        allowedToAdd,
        orderId,
        bonusCampaignId,
        `اكتمال الطلب #${orderNumber}${thresholdBonus > 0 ? ' + مكافأة تجاوز الحد' : ''}${
          campaignBonus > 0 ? ' + مكافأة حملة' : ''
        }`
      );

      db.prepare(`
        UPDATE customer_reward_accounts
        SET total_keys_earned = total_keys_earned + ?,
            available_keys = available_keys + ?,
            completed_orders_count = completed_orders_count + 1,
            streak_count = streak_count + 1,
            last_order_at = datetime('now'),
            updated_at = datetime('now')
        WHERE customer_id = ?
      `).run(allowedToAdd, allowedToAdd, customerId);

      logRewardAudit({
        actor_name: 'النظام',
        actor_role: 'system',
        action: 'KEYS_AWARDED_ORDER',
        entity_type: 'customer_reward_accounts',
        entity_id: customerId,
        customer_id: customerId,
        details_ar: `منح ${allowedToAdd} مفتاح للعميل بعد إتمام الطلب #${orderNumber}`,
        meta: { order_id: orderId, baseKeys, thresholdBonus, campaignBonus, newAvailableKeys },
      });
    });
    awardTx();

    // Step 3: Notify customer if notifications are enabled & they crossed a box unlock threshold!
    if (keysAwarded > 0 && Boolean(cfg.notifications_enabled) && pushDispatcher) {
      const minBox = db
        .prepare(
          'SELECT name_ar, required_keys FROM reward_boxes WHERE is_active = 1 ORDER BY required_keys ASC LIMIT 1'
        )
        .get() as { name_ar?: string; required_keys?: number } | undefined;
      const reqKeys = Number(minBox?.required_keys || 3);
      const justUnlocked = prevAvailableKeys < reqKeys && newAvailableKeys >= reqKeys;

      if (justUnlocked) {
        pushDispatcher.enqueueSystemPushNotification({
          targetApp: 'customer',
          targetZone: zoneName,
          recipientId: customerId,
          category: 'promo',
          titleAr: `🎁 صندوقك جاهز للفتح في ${String(cfg.system_name_ar || 'افتحها من اطلبها')}!`,
          bodyAr: `مبروك! جمعت ${newAvailableKeys} مفاتيح وأصبح بإمكانك فتح ${String(
            minBox?.name_ar || 'صندوق المكافآت'
          )} والحصول على جائزتك الآن.`,
          deepLink: 'rewards_boxes',
          channelId: 'otlobha_orders_channel',
          sentBy: 'افتحها من اطلبها',
        });
      } else {
        pushDispatcher.enqueueSystemPushNotification({
          targetApp: 'customer',
          targetZone: zoneName,
          recipientId: customerId,
          category: 'promo',
          titleAr: `🔑 ربحت ${keysAwarded === 1 ? 'مفتاحاً جديداً' : `${keysAwarded} مفاتيح جديدة`}!`,
          bodyAr:
            newAvailableKeys >= reqKeys
              ? `لديك الآن ${newAvailableKeys} مفاتيح — ادخل إلى «${String(
                  cfg.system_name_ar || 'افتحها من اطلبها'
                )}» وافتح صندوقك الآن.`
              : `لديك الآن ${newAvailableKeys} من ${reqKeys} مفاتيح لفتح صندوقك القادم في اطلبها.`,
          deepLink: 'rewards_keys',
          channelId: 'otlobha_orders_channel',
          sentBy: 'افتحها من اطلبها',
        });
      }
    }
  } catch (err) {
    console.warn('[Rewards] handleOrderDelivered warning:', err instanceof Error ? err.message : err);
  }

  return { keysAwarded, finalizedRewardId };
}

function pickWeightedPrize(prizes: Array<Record<string, unknown>>): Record<string, unknown> | null {
  const eligible = prizes.filter((p) => {
    if (Number(p.is_active || 0) !== 1) return false;
    if (!isWithinDateWindow(p.valid_from as string | null, p.valid_until as string | null)) return false;
    const totalQty = Number(p.total_quantity || 0);
    if (totalQty > 0 && Number(p.issued_count || 0) >= totalQty) return false;
    const budgetLim = Number(p.budget_limit || 0);
    if (budgetLim > 0 && Number(p.spent_budget || 0) >= budgetLim) return false;
    return true;
  });

  if (eligible.length === 0) return null;
  const totalWeight = eligible.reduce((s, p) => s + Math.max(1, Number(p.drop_weight || p.weight || 1)), 0);
  const randBytes = crypto.randomBytes(4).readUInt32BE(0);
  let target = (randBytes / 0xffffffff) * totalWeight;
  for (const p of eligible) {
    target -= Math.max(1, Number(p.drop_weight || p.weight || 1));
    if (target <= 0) return p;
  }
  return eligible[eligible.length - 1];
}

function computeExpiresAt(prize: Record<string, unknown>): string | null {
  const days = Math.max(0, Number(prize.validity_days || 14));
  const fixedUntil = prize.valid_until ? String(prize.valid_until).trim() : '';
  let candidateTs: number | null = null;
  if (days > 0) {
    candidateTs = Date.now() + days * 24 * 60 * 60 * 1000;
  }
  if (fixedUntil) {
    const fixedTs = Date.parse(fixedUntil);
    if (Number.isFinite(fixedTs)) {
      candidateTs = candidateTs !== null ? Math.min(candidateTs, fixedTs) : fixedTs;
    }
  }
  return candidateTs !== null ? new Date(candidateTs).toISOString() : null;
}


/**
 * Scratch-coupon gifts («كوبون الخدش») belong in «مكافآتي» next to box
 * prizes. They live in scratch_coupon_cards (owned by scratchCouponSystem,
 * which imports this module — hence the direct guarded query here instead
 * of an import cycle). Every card the customer actually scratched shows up
 * until its gift code is used or expires; unscratched cards stay hidden so
 * the prize is never revealed early.
 */
export function scratchGiftRewards(customerId: string): Array<Record<string, unknown>> {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'scratch_coupon_cards'")
    .get() as { name?: string } | undefined;
  if (!table?.name) return [];
  const nowIso = new Date().toISOString();
  // Expire scratched gifts whose validity passed (coupon deactivated too).
  const stale = db
    .prepare(
      `SELECT id, coupon_id FROM scratch_coupon_cards
        WHERE customer_id = ? AND status = 'scratched'
          AND expires_at IS NOT NULL AND expires_at < ?`
    )
    .all(customerId, nowIso) as Array<{ id: string; coupon_id: string | null }>;
  for (const row of stale) {
    db.prepare(`UPDATE scratch_coupon_cards SET status = 'expired' WHERE id = ?`).run(row.id);
    if (row.coupon_id) db.prepare('UPDATE coupons SET is_active = 0 WHERE id = ?').run(row.coupon_id);
  }
  const rows = db
    .prepare(
      `SELECT sc.*, c.used_count AS coupon_used_count, c.is_shareable AS coupon_shareable
         FROM scratch_coupon_cards sc
         LEFT JOIN coupons c ON c.id = sc.coupon_id
        WHERE sc.customer_id = ? AND sc.scratched_at IS NOT NULL
        ORDER BY sc.scratched_at DESC
        LIMIT 60`
    )
    .all(customerId) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const used = Number(r.coupon_used_count || 0) > 0;
    const expired =
      String(r.status) === 'expired' ||
      (r.expires_at ? Date.parse(String(r.expires_at)) < Date.now() : false);
    const shareable = Number(r.coupon_shareable || 0) === 1;
    return {
      id: `scratch_${String(r.id)}`,
      customer_id: customerId,
      source_type: 'scratch_coupon',
      reward_name_ar: String(r.prize_name_ar || 'هدية كوبون الخدش'),
      reward_description_ar: 'هدية من كوبون الخدش في افتحها 🎟️',
      reward_image_url: '',
      reward_type: String(r.discount_type) === 'percentage' ? 'percent_discount' : 'fixed_discount',
      value_type: String(r.discount_type) === 'percentage' ? 'percent' : 'fixed',
      discount_value: Number(r.discount_value || 0),
      max_discount_cap: Number(r.max_discount || 0),
      merchant_id: null,
      merchant_name_ar: null,
      product_id: null,
      linked_product_name_ar: null,
      gift_item_name_ar: '',
      upgrade_label_ar: '',
      min_order_amount: Number(r.min_order_amount || 0),
      allow_stacking_with_coupons: false,
      auto_apply: false,
      terms_ar: shareable
        ? 'استخدم رمز الهدية وانت بتأكد طلبك، أو ابعته لصاحبك — الرمز بيشتغل مرة واحدة بس.'
        : 'استخدم رمز الهدية وانت بتأكد طلبك — الرمز بيشتغل مرة واحدة بس.',
      status: used ? 'used' : expired ? 'expired' : 'available',
      approval_status: 'approved',
      coupon_code: String(r.coupon_code || ''),
      shareable,
      expires_at: r.expires_at ? String(r.expires_at) : null,
      issued_at: String(r.scratched_at || r.issued_at || ''),
    };
  });
}

/** Box prizes + scratch gifts, available first, newest first — «مكافآتي». */
export function listMyRewards(customerId: string): Array<Record<string, unknown>> {
  expireStaleCustomerRewards(customerId);
  const boxRewards = db
    .prepare(
      `SELECT cr.*, m.business_name_ar as merchant_name_ar, p.name_ar as linked_product_name_ar
       FROM customer_rewards cr
       LEFT JOIN merchants m ON m.id = cr.merchant_id
       LEFT JOIN products p ON p.id = cr.product_id
       WHERE cr.customer_id = ?
       ORDER BY cr.issued_at DESC
       LIMIT 60`
    )
    .all(customerId) as Array<Record<string, unknown>>;
  const rank = (r: Record<string, unknown>) =>
    r.status === 'available' ? 0 : r.status === 'reserved' ? 1 : r.status === 'used' ? 2 : 3;
  return [...boxRewards, ...scratchGiftRewards(customerId)]
    .sort((a, b) => rank(a) - rank(b) || String(b.issued_at || '').localeCompare(String(a.issued_at || '')))
    .slice(0, 60);
}

export function registerRewardsRoutes(app: Express, deps: RewardsPushDispatcher): void {
  pushDispatcher = deps;
  initRewardsTables();

  // =========================================================================
  // 1. PUBLIC / CUSTOMER CONFIG & STATUS (Respects Master ON/OFF Kill Switch)
  // =========================================================================
  app.get('/api/rewards/public-config', attachOptionalAuth, (req: Request, res: Response) => {
    const cfg = getRewardsSettings();
    const active = Boolean(cfg.effectively_active);
    if (!active) {
      return res.json({
        ok: true,
        enabled: false,
        show_on_home: false,
        system_name_ar: cfg.system_name_ar,
      });
    }

    const customerId = resolveCustomerIdFromRequest(req);
    let availableKeys = 0;
    let totalKeysEarned = 0;
    let readyBoxesCount = 0;
    let availableRewardsCount = 0;
    let hasPendingReveal = false;
    let nextBoxRequiredKeys = 3;

    const boxes = db
      .prepare('SELECT * FROM reward_boxes WHERE is_active = 1 ORDER BY required_keys ASC')
      .all() as Array<Record<string, unknown>>;
    const activeBoxes = boxes.filter((b) =>
      isWithinDateWindow(b.starts_at as string | null, b.ends_at as string | null)
    );
    if (activeBoxes.length > 0) {
      nextBoxRequiredKeys = Math.max(1, Number(activeBoxes[0].required_keys || 3));
    }

    if (customerId) {
      expireStaleCustomerRewards(customerId);
      const acct = ensureCustomerRewardAccount(customerId);
      availableKeys = Number(acct.available_keys || 0);
      totalKeysEarned = Number(acct.total_keys_earned || 0);
      readyBoxesCount = activeBoxes
        .map((b) => serializeBoxWithPrizes(b, customerId, availableKeys))
        .filter((b) => b.can_open).length;
      const rwCnt = db
        .prepare("SELECT COUNT(*) as c FROM customer_rewards WHERE customer_id = ? AND status = 'available' AND approval_status = 'approved'")
        .get(customerId) as { c: number } | undefined;
      availableRewardsCount =
        Number(rwCnt?.c || 0) +
        scratchGiftRewards(customerId).filter((r) => r.status === 'available').length;
      const pendingRow = db
        .prepare('SELECT id FROM reward_box_openings WHERE customer_id = ? AND reveal_acknowledged = 0 LIMIT 1')
        .get(customerId) as { id?: string } | undefined;
      hasPendingReveal = Boolean(pendingRow?.id);
    }

    res.json({
      ok: true,
      enabled: true,
      show_on_home: Boolean(cfg.show_on_home),
      system_name_ar: cfg.system_name_ar,
      system_name_en: cfg.system_name_en,
      description_ar: cfg.description_ar,
      hero_image_url: cfg.hero_image_url,
      chest_default_image_url: cfg.chest_default_image_url,
      primary_color: cfg.primary_color,
      accent_color: cfg.accent_color,
      sound_effects_enabled: Boolean(cfg.sound_effects_enabled),
      animations_enabled: Boolean(cfg.animations_enabled),
      available_keys: availableKeys,
      next_box_required_keys: nextBoxRequiredKeys,
      ready_boxes_count: readyBoxesCount,
      available_rewards_count: availableRewardsCount,
      customer: customerId
        ? {
            available_keys: availableKeys,
            total_keys_earned: totalKeysEarned,
            next_box_required_keys: nextBoxRequiredKeys,
            ready_boxes_count: readyBoxesCount,
            available_rewards_count: availableRewardsCount,
            has_pending_reveal: hasPendingReveal,
          }
        : null,
    });
  });

  // =========================================================================
  // 2. CUSTOMER REWARDS HUB (Keys, Boxes, Unseen Opening, My Rewards, History)
  // =========================================================================
  app.get('/api/rewards/me', attachOptionalAuth, (req: Request, res: Response) => {
    const cfg = getRewardsSettings();
    if (!cfg.effectively_active) {
      return res.status(403).json({
        error: 'نظام المكافآت متوقف حاليًا',
        rewards_disabled: true,
      });
    }

    const customerId = resolveCustomerIdFromRequest(req);
    const allBoxes = db
      .prepare('SELECT * FROM reward_boxes WHERE is_active = 1 ORDER BY sort_order ASC, required_keys ASC')
      .all() as Array<Record<string, unknown>>;

    const activeCampaigns = (
      db.prepare('SELECT * FROM reward_campaigns WHERE is_active = 1 ORDER BY created_at DESC').all() as Array<
        Record<string, unknown>
      >
    ).filter((c) => isWithinDateWindow(c.starts_at as string | null, c.ends_at as string | null));

    if (!customerId) {
      const serializedBoxes = allBoxes
        .map((b) => serializeBoxWithPrizes(b, null, 0))
        .filter((b) => b.effectively_available);
      return res.json({
        ok: true,
        authenticated: false,
        settings: cfg,
        account: {
          available_keys: 0,
          total_keys_earned: 0,
          keys_spent: 0,
          completed_orders_count: 0,
          streak_count: 0,
        },
        boxes: serializedBoxes,
        campaigns: activeCampaigns,
        my_rewards: [],
        pending_reveal: null,
        key_history: [],
      });
    }

    const account = ensureCustomerRewardAccount(customerId);
    const serializedBoxes = allBoxes
      .map((b) => serializeBoxWithPrizes(b, customerId, Number(account.available_keys || 0)))
      .filter((b) => b.effectively_available);

    const myRewards = listMyRewards(customerId);

    // Unacknowledged opening (if customer closed app mid-reveal, shows the exact saved prize without re-rolling!)
    const pendingReveal = db
      .prepare(
        `SELECT rbo.id as opening_id, rbo.box_id, rbo.keys_spent, rbo.opened_at,
                cr.*, rb.name_ar as box_name_ar, m.business_name_ar as merchant_name_ar
         FROM reward_box_openings rbo
         JOIN customer_rewards cr ON cr.id = rbo.customer_reward_id
         LEFT JOIN reward_boxes rb ON rb.id = rbo.box_id
         LEFT JOIN merchants m ON m.id = cr.merchant_id
         WHERE rbo.customer_id = ? AND rbo.reveal_acknowledged = 0
         ORDER BY rbo.opened_at DESC
         LIMIT 1`
      )
      .get(customerId) as Record<string, unknown> | undefined;

    const keyHistory = db
      .prepare(
        'SELECT * FROM reward_key_ledger WHERE customer_id = ? ORDER BY created_at DESC LIMIT 25'
      )
      .all(customerId) as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      authenticated: true,
      settings: cfg,
      account,
      boxes: serializedBoxes,
      campaigns: activeCampaigns,
      my_rewards: myRewards.map((r) => ({
        ...r,
        reward_type_label_ar:
          REWARD_TYPE_META[String(r.reward_type) as RewardType]?.label_ar || String(r.reward_type || ''),
        allow_stacking_with_coupons: Number(r.allow_stacking_with_coupons || 0) === 1,
        auto_apply: Number(r.auto_apply || 0) === 1,
        discount_value: Number(r.discount_value || 0),
        max_discount_cap: Number(r.max_discount_cap || 0),
        min_order_amount: Number(r.min_order_amount || 0),
      })),
      pending_reveal: pendingReveal || null,
      key_history: keyHistory,
    });
  });

  // =========================================================================
  // 3. ATOMIC SERVER-SIDE BOX OPENING (Anti-Tamper, Idempotent, Never Re-Rolls)
  // =========================================================================
  app.post('/api/rewards/boxes/:boxId/open', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    if (auth.role !== 'customer') {
      return res.status(403).json({ error: 'فتح الصناديق متاح لحسابات العملاء فقط' });
    }
    const cfg = getRewardsSettings();
    if (!cfg.effectively_active) {
      return res.status(403).json({ error: 'نظام المكافآت متوقف حاليًا', rewards_disabled: true });
    }

    const customerId = String(auth.id);
    const boxId = String(req.params.boxId || '').trim();
    const rawIdemKey = String(
      req.headers['idempotency-key'] || req.body?.idempotency_key || ''
    ).trim();

    if (rawIdemKey) {
      const existing = db
        .prepare(
          `SELECT rbo.id as opening_id, rbo.keys_spent, rbo.opened_at, cr.*, rb.name_ar as box_name_ar
           FROM reward_box_openings rbo
           JOIN customer_rewards cr ON cr.id = rbo.customer_reward_id
           LEFT JOIN reward_boxes rb ON rb.id = rbo.box_id
           WHERE rbo.idempotency_key = ? AND rbo.customer_id = ?`
        )
        .get(rawIdemKey, customerId) as Record<string, unknown> | undefined;
      if (existing) {
        const acct = ensureCustomerRewardAccount(customerId);
        return res.json({
          ok: true,
          replayed: true,
          opening_id: existing.opening_id,
          reward: existing,
          available_keys: acct.available_keys,
        });
      }
    }

    // Also guard against double-click while an unacknowledged opening for the same box already exists!
    const unack = db
      .prepare(
        `SELECT rbo.id as opening_id, rbo.keys_spent, rbo.opened_at, cr.*, rb.name_ar as box_name_ar
         FROM reward_box_openings rbo
         JOIN customer_rewards cr ON cr.id = rbo.customer_reward_id
         LEFT JOIN reward_boxes rb ON rb.id = rbo.box_id
         WHERE rbo.customer_id = ? AND rbo.box_id = ? AND rbo.reveal_acknowledged = 0
         ORDER BY rbo.opened_at DESC LIMIT 1`
      )
      .get(customerId, boxId) as Record<string, unknown> | undefined;
    if (unack) {
      const acct = ensureCustomerRewardAccount(customerId);
      return res.json({
        ok: true,
        replayed: true,
        opening_id: unack.opening_id,
        reward: unack,
        available_keys: acct.available_keys,
      });
    }

    const box = db.prepare('SELECT * FROM reward_boxes WHERE id = ?').get(boxId) as
      | Record<string, unknown>
      | undefined;
    if (!box || Number(box.is_active || 0) !== 1) {
      return res.status(404).json({ error: 'هذا الصندوق غير متاح حاليًا' });
    }
    if (!isWithinDateWindow(box.starts_at as string | null, box.ends_at as string | null)) {
      return res.status(400).json({ error: 'انتهت فترة إتاحة هذا الصندوق' });
    }
    if (box.campaign_id) {
      const camp = db
        .prepare('SELECT * FROM reward_campaigns WHERE id = ?')
        .get(String(box.campaign_id)) as Record<string, unknown> | undefined;
      if (
        !camp ||
        Number(camp.is_active || 0) !== 1 ||
        !isWithinDateWindow(camp.starts_at as string | null, camp.ends_at as string | null)
      ) {
        return res.status(400).json({ error: 'الحملة المرتبطة بهذا الصندوق متوقفة حاليًا' });
      }
      if (
        Number(camp.budget_limit || 0) > 0 &&
        Number(camp.spent_budget || 0) >= Number(camp.budget_limit || 0)
      ) {
        return res.status(400).json({ error: 'تم استنفاد ميزانية هذه الحملة' });
      }
    }

    if (
      !isCustomerEligibleForAudience(
        String(box.target_audience || 'all'),
        customerId,
        Number(box.eligibility_min_orders || 0),
        0
      )
    ) {
      return res.status(403).json({ error: 'لا تنطبق شروط فتح هذا الصندوق على حسابك حاليًا' });
    }

    const requiredKeys = Math.max(1, Number(box.required_keys || 3));
    const maxOpens = Math.max(0, Number(box.max_opens_per_customer || 0));

    let createdReward: Record<string, unknown> | null = null;
    let openingId = '';
    let remainingKeys = 0;

    try {
      const openTx = db.transaction(() => {
        ensureCustomerRewardAccount(customerId);

        if (maxOpens > 0) {
          const cntRow = db
            .prepare('SELECT COUNT(*) as c FROM reward_box_openings WHERE box_id = ? AND customer_id = ?')
            .get(boxId, customerId) as { c: number };
          if (Number(cntRow?.c || 0) >= maxOpens) {
            throw new Error('MAX_OPENS_REACHED');
          }
        }

        // Atomic key deduction — prevents concurrent double-open with same keys!
        const deduct = db
          .prepare(
            `UPDATE customer_reward_accounts
             SET available_keys = available_keys - ?,
                 keys_spent = keys_spent + ?,
                 updated_at = datetime('now')
             WHERE customer_id = ? AND available_keys >= ?`
          )
          .run(requiredKeys, requiredKeys, customerId, requiredKeys);

        if (deduct.changes !== 1) {
          throw new Error('INSUFFICIENT_KEYS');
        }

        const pool = db
          .prepare(
            `SELECT p.*, rbp.drop_weight
             FROM reward_box_prizes rbp
             JOIN reward_prizes p ON p.id = rbp.prize_id
             WHERE rbp.box_id = ?`
          )
          .all(boxId) as Array<Record<string, unknown>>;

        const winner = pickWeightedPrize(pool);
        if (!winner) {
          throw new Error('NO_PRIZES_AVAILABLE');
        }

        // Atomic prize stock check & increment
        const prizeTotalQty = Number(winner.total_quantity || 0);
        if (prizeTotalQty > 0) {
          const pUpd = db
            .prepare(
              'UPDATE reward_prizes SET issued_count = issued_count + 1 WHERE id = ? AND issued_count < total_quantity'
            )
            .run(String(winner.id));
          if (pUpd.changes !== 1) {
            throw new Error('PRIZE_EXHAUSTED');
          }
        } else {
          db.prepare('UPDATE reward_prizes SET issued_count = issued_count + 1 WHERE id = ?').run(
            String(winner.id)
          );
        }

        openingId = uid('rwopen');
        const customerRewardId = uid('crw');
        const expiresAt = computeExpiresAt(winner);
        const approvalStatus =
          Number(winner.requires_admin_approval || 0) === 1 ? 'pending' : 'approved';

        db.prepare(`
          INSERT INTO customer_rewards (
            id, customer_id, prize_id, campaign_id, box_id, opening_id, source_type,
            reward_name_ar, reward_description_ar, reward_image_url, reward_type, value_type,
            discount_value, max_discount_cap, merchant_id, product_id, category_id,
            gift_item_name_ar, upgrade_label_ar, service_key, min_order_amount,
            allow_stacking_with_coupons, auto_apply, terms_ar, status, approval_status, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'box_open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?)
        `).run(
          customerRewardId,
          customerId,
          String(winner.id),
          box.campaign_id ? String(box.campaign_id) : winner.campaign_id ? String(winner.campaign_id) : null,
          boxId,
          openingId,
          String(winner.name_ar || 'مكافأة اطلبها'),
          String(winner.description_ar || ''),
          String(winner.image_url || ''),
          String(winner.reward_type || 'fixed_discount'),
          String(winner.value_type || 'fixed'),
          Number(winner.discount_value || 0),
          Number(winner.max_discount_cap || 0),
          winner.merchant_id ? String(winner.merchant_id) : null,
          winner.product_id ? String(winner.product_id) : null,
          winner.category_id ? String(winner.category_id) : null,
          String(winner.gift_item_name_ar || ''),
          String(winner.upgrade_label_ar || ''),
          String(winner.service_key || ''),
          Number(winner.min_order_amount || 0),
          Number(winner.allow_stacking_with_coupons || 0),
          Number(winner.auto_apply || 0),
          String(winner.terms_ar || ''),
          approvalStatus,
          expiresAt
        );

        db.prepare(`
          INSERT INTO reward_box_openings (
            id, idempotency_key, customer_id, box_id, campaign_id, prize_id, customer_reward_id, keys_spent, reveal_acknowledged
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
          openingId,
          rawIdemKey || null,
          customerId,
          boxId,
          box.campaign_id ? String(box.campaign_id) : null,
          String(winner.id),
          customerRewardId,
          requiredKeys
        );

        db.prepare('UPDATE reward_boxes SET total_opens = total_opens + 1 WHERE id = ?').run(boxId);

        db.prepare(`
          INSERT INTO reward_key_ledger (
            id, customer_id, delta_keys, reason_type, reference_box_id, campaign_id, note_ar
          ) VALUES (?, ?, ?, 'box_opened', ?, ?, ?)
        `).run(
          uid('rwkl'),
          customerId,
          -requiredKeys,
          boxId,
          box.campaign_id ? String(box.campaign_id) : null,
          `فتح ${String(box.name_ar)} والفوز بـ ${String(winner.name_ar)}`
        );

        logRewardAudit({
          actor_id: customerId,
          actor_name: auth.fullName || 'عميل اطلبها',
          actor_role: 'customer',
          action: 'BOX_OPENED',
          entity_type: 'reward_box_openings',
          entity_id: openingId,
          customer_id: customerId,
          details_ar: `فتح ${String(box.name_ar)} مقابل ${requiredKeys} مفاتيح — الجائزة: ${String(winner.name_ar)}`,
          meta: { box_id: boxId, prize_id: String(winner.id), customer_reward_id: customerRewardId },
        });

        createdReward = db
          .prepare(
            `SELECT cr.*, m.business_name_ar as merchant_name_ar
             FROM customer_rewards cr
             LEFT JOIN merchants m ON m.id = cr.merchant_id
             WHERE cr.id = ?`
          )
          .get(customerRewardId) as Record<string, unknown>;

        const acctAfter = ensureCustomerRewardAccount(customerId);
        remainingKeys = Number(acctAfter.available_keys || 0);
      });
      openTx();
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INSUFFICIENT_KEYS') {
        return res.status(400).json({ error: `تحتاج إلى ${requiredKeys} مفاتيح لفتح هذا الصندوق` });
      }
      if (code === 'MAX_OPENS_REACHED') {
        return res.status(400).json({ error: 'وصلت للحد الأقصى لفتح هذا الصندوق' });
      }
      if (code === 'NO_PRIZES_AVAILABLE' || code === 'PRIZE_EXHAUSTED') {
        return res.status(409).json({ error: 'نفدت جوائز هذا الصندوق مؤقتًا، حاول مرة أخرى لاحقًا' });
      }
      return res.status(500).json({ error: 'تعذر فتح الصندوق حاليًا، يرجى المحاولة مرة أخرى' });
    }

    res.status(201).json({
      ok: true,
      opening_id: openingId,
      box_name_ar: String(box.name_ar || ''),
      reward: createdReward,
      available_keys: remainingKeys,
    });
  });

  // Acknowledge reveal animation so it never replays on subsequent visits
  app.post('/api/rewards/openings/:openingId/acknowledge', requireAuth, (req: Request, res: Response) => {
    const auth = req.auth!;
    const openingId = String(req.params.openingId || '').trim();
    db.prepare(
      'UPDATE reward_box_openings SET reveal_acknowledged = 1 WHERE id = ? AND customer_id = ?'
    ).run(openingId, String(auth.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // 4. CART REWARDS EVALUATOR (Live Eligibility & Real Price Preview)
  // =========================================================================
  app.post('/api/rewards/cart/evaluate', attachOptionalAuth, (req: Request, res: Response) => {
    const cfg = getRewardsSettings();
    if (!cfg.effectively_active) {
      return res.json({ ok: true, enabled: false, rewards: [] });
    }

    const customerId = resolveCustomerIdFromRequest(req);
    if (!customerId) {
      return res.json({ ok: true, enabled: true, authenticated: false, rewards: [] });
    }

    expireStaleCustomerRewards(customerId);

    const subtotal = Math.max(0, Number(req.body?.subtotal || 0));
    const deliveryFee = Math.max(0, Number(req.body?.delivery_fee || 0));
    const merchantIds: string[] = Array.isArray(req.body?.merchant_ids)
      ? req.body.merchant_ids.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : [];
    const categoryIds: string[] = Array.isArray(req.body?.category_ids)
      ? req.body.category_ids.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : [];
    const productIds: string[] = Array.isArray(req.body?.product_ids)
      ? req.body.product_ids.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : [];
    const hasCouponCode = Boolean(String(req.body?.coupon_code || '').trim());
    const serviceKey = String(req.body?.service_key || 'stores').trim();

    const rows = db
      .prepare(
        `SELECT cr.*, m.business_name_ar as merchant_name_ar, p.name_ar as linked_product_name_ar
         FROM customer_rewards cr
         LEFT JOIN merchants m ON m.id = cr.merchant_id
         LEFT JOIN products p ON p.id = cr.product_id
         WHERE cr.customer_id = ? AND cr.status = 'available' AND cr.approval_status = 'approved'
         ORDER BY cr.issued_at DESC`
      )
      .all(customerId) as Array<Record<string, unknown>>;

    const evaluated = rows.map((rw) => {
      const check = evaluateCustomerRewardForCart({
        customerId,
        customerRewardId: String(rw.id),
        subtotal,
        deliveryFee,
        merchantIds,
        categoryIds,
        productIds,
        serviceKey,
        hasCouponCode,
      });

      // Strict store-specific visibility rule (Section 3-د): hide store-locked reward if not ordering from that store
      const targetMerchantId = String(rw.merchant_id || '').trim();
      const hiddenBecauseOtherStore =
        Boolean(targetMerchantId) && merchantIds.length > 0 && !merchantIds.includes(targetMerchantId);

      return {
        id: String(rw.id),
        reward_name_ar: String(rw.reward_name_ar || ''),
        reward_description_ar: String(rw.reward_description_ar || ''),
        reward_image_url: String(rw.reward_image_url || ''),
        reward_type: String(rw.reward_type || ''),
        reward_type_label_ar:
          REWARD_TYPE_META[String(rw.reward_type) as RewardType]?.label_ar || String(rw.reward_type || ''),
        value_type: String(rw.value_type || 'fixed'),
        discount_value: Number(rw.discount_value || 0),
        max_discount_cap: Number(rw.max_discount_cap || 0),
        min_order_amount: Number(rw.min_order_amount || 0),
        merchant_id: targetMerchantId || null,
        merchant_name_ar: rw.merchant_name_ar ? String(rw.merchant_name_ar) : null,
        product_id: rw.product_id ? String(rw.product_id) : null,
        linked_product_name_ar: rw.linked_product_name_ar ? String(rw.linked_product_name_ar) : null,
        gift_item_name_ar: String(rw.gift_item_name_ar || ''),
        upgrade_label_ar: String(rw.upgrade_label_ar || ''),
        allow_stacking_with_coupons: Number(rw.allow_stacking_with_coupons || 0) === 1,
        auto_apply: Number(rw.auto_apply || 0) === 1,
        terms_ar: String(rw.terms_ar || ''),
        expires_at: rw.expires_at ? String(rw.expires_at) : null,
        eligible: check.ok && Boolean(check.applied),
        ineligible_reason: check.ok ? null : check.error || 'غير صالح لهذا الطلب',
        preview_discount: check.applied?.discountAmount || 0,
        preview_free_delivery: Boolean(check.applied?.freeDeliveryApplied),
        preview_gift_item: check.applied?.giftItem || null,
        preview_upgrade_note: check.applied?.upgradeNoteAr || null,
        hidden_for_store: hiddenBecauseOtherStore,
      };
    });

    res.json({
      ok: true,
      enabled: true,
      authenticated: true,
      rewards: evaluated.filter((r) => !r.hidden_for_store),
    });
  });

  // =========================================================================
  // 5. ADMIN DASHBOARD APIs (Settings, Boxes, Prizes, Campaigns, Analytics, Grant)
  // =========================================================================
  app.get(
    '/api/admin/rewards/overview',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (_req: Request, res: Response) => {
      expireStaleCustomerRewards();
      const settings = getRewardsSettings();
      const campaigns = db
        .prepare('SELECT * FROM reward_campaigns ORDER BY created_at DESC')
        .all() as Array<Record<string, unknown>>;
      const boxes = (
        db.prepare('SELECT * FROM reward_boxes ORDER BY sort_order ASC, created_at DESC').all() as Array<
          Record<string, unknown>
        >
      ).map((b) => serializeBoxWithPrizes(b, null));
      const prizes = db
        .prepare(
          `SELECT p.*,
                  m.business_name_ar as merchant_name_ar,
                  pr.name_ar as product_name_ar,
                  pr.image_url as product_image_url,
                  COALESCE(pr.sale_price, pr.base_price, 0) as product_price,
                  pm.business_name_ar as product_merchant_name_ar,
                  c.title_ar as campaign_title_ar
           FROM reward_prizes p
           LEFT JOIN merchants m ON m.id = p.merchant_id
           LEFT JOIN products pr ON pr.id = p.product_id
           LEFT JOIN merchants pm ON pm.id = pr.merchant_id
           LEFT JOIN reward_campaigns c ON c.id = p.campaign_id
           ORDER BY p.created_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      const boxPrizeRows = db
        .prepare('SELECT box_id, prize_id, drop_weight FROM reward_box_prizes')
        .all() as Array<{ box_id: string; prize_id: string; drop_weight: number }>;
      const boxIdsByPrize = new Map<string, string[]>();
      for (const bp of boxPrizeRows) {
        const list = boxIdsByPrize.get(bp.prize_id) || [];
        list.push(bp.box_id);
        boxIdsByPrize.set(bp.prize_id, list);
      }

      const totalsKeys = db
        .prepare('SELECT COALESCE(SUM(total_keys_earned), 0) as earned, COALESCE(SUM(available_keys), 0) as avail, COUNT(*) as participants FROM customer_reward_accounts WHERE total_keys_earned > 0')
        .get() as { earned: number; avail: number; participants: number };
      const opensCnt = db
        .prepare('SELECT COUNT(*) as c FROM reward_box_openings')
        .get() as { c: number };
      const rewardStats = db
        .prepare(
          `SELECT
             COUNT(*) as issued,
             COALESCE(SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END), 0) as used,
             COALESCE(SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END), 0) as available,
             COALESCE(SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END), 0) as expired,
             COALESCE(SUM(CASE WHEN status = 'used' THEN applied_discount_amount ELSE 0 END), 0) as actual_cost
           FROM customer_rewards`
        )
        .get() as {
        issued: number;
        used: number;
        available: number;
        expired: number;
        actual_cost: number;
      };

      const topPrizes = db
        .prepare(
          `SELECT id, name_ar, reward_type, issued_count, used_count, spent_budget
           FROM reward_prizes
           ORDER BY used_count DESC, issued_count DESC
           LIMIT 8`
        )
        .all() as Array<Record<string, unknown>>;

      const unusedHolders = db
        .prepare(
          `SELECT cr.customer_id, COALESCE(c.full_name, 'عميل اطلبها') as full_name,
                  COALESCE(c.phone, '') as phone, COUNT(*) as unused_count,
                  MIN(cr.expires_at) as nearest_expiry
           FROM customer_rewards cr
           LEFT JOIN customers c ON c.id = cr.customer_id
           WHERE cr.status = 'available' AND cr.approval_status = 'approved'
           GROUP BY cr.customer_id
           ORDER BY unused_count DESC
           LIMIT 25`
        )
        .all() as Array<Record<string, unknown>>;

      const pendingApprovals = db
        .prepare(
          `SELECT cr.*, COALESCE(c.full_name, 'عميل اطلبها') as customer_name, COALESCE(c.phone, '') as customer_phone
           FROM customer_rewards cr
           LEFT JOIN customers c ON c.id = cr.customer_id
           WHERE cr.approval_status = 'pending'
           ORDER BY cr.issued_at DESC
           LIMIT 50`
        )
        .all() as Array<Record<string, unknown>>;

      const recentAudit = db
        .prepare('SELECT * FROM reward_audit_logs ORDER BY created_at DESC LIMIT 40')
        .all() as Array<Record<string, unknown>>;

      const conversionRate =
        Number(rewardStats.issued || 0) > 0
          ? Number(((Number(rewardStats.used || 0) / Number(rewardStats.issued || 1)) * 100).toFixed(1))
          : 0;

      res.json({
        ok: true,
        reward_types: REWARD_TYPES.map((t) => ({
          key: t,
          label_ar: REWARD_TYPE_META[t].label_ar,
          effect_mode: REWARD_TYPE_META[t].effect_mode,
        })),
        settings,
        campaigns: campaigns.map((c) => ({
          ...c,
          is_active: Number(c.is_active || 0) === 1,
          budget_limit: Number(c.budget_limit || 0),
          spent_budget: Number(c.spent_budget || 0),
          bonus_keys_per_order: Number(c.bonus_keys_per_order || 0),
          min_order_for_bonus_keys: Number(c.min_order_for_bonus_keys || 0),
        })),
        boxes,
        prizes: prizes.map((p) => ({
          ...p,
          is_active: Number(p.is_active || 0) === 1,
          allow_stacking_with_coupons: Number(p.allow_stacking_with_coupons || 0) === 1,
          auto_apply: Number(p.auto_apply || 0) === 1,
          requires_admin_approval: Number(p.requires_admin_approval || 0) === 1,
          box_ids: boxIdsByPrize.get(String(p.id)) || [],
          reward_type_label_ar:
            REWARD_TYPE_META[String(p.reward_type) as RewardType]?.label_ar || String(p.reward_type || ''),
        })),
        analytics: {
          total_keys_awarded: Number(totalsKeys.earned || 0),
          available_keys_outstanding: Number(totalsKeys.avail || 0),
          participating_customers: Number(totalsKeys.participants || 0),
          boxes_opened: Number(opensCnt.c || 0),
          active_boxes_count: boxes.filter((b) => b.is_active).length,
          rewards_issued: Number(rewardStats.issued || 0),
          rewards_used: Number(rewardStats.used || 0),
          rewards_available: Number(rewardStats.available || 0),
          rewards_expired: Number(rewardStats.expired || 0),
          actual_rewards_cost: Number(Number(rewardStats.actual_cost || 0).toFixed(2)),
          conversion_rate_pct: conversionRate,
          top_prizes: topPrizes,
          unused_holders: unusedHolders,
        },
        pending_approvals: pendingApprovals,
        audit_logs: recentAudit,
      });
    }
  );

  // Update master settings (ON/OFF, branding, animations, sound, key rules, schedule)
  app.put(
    '/api/admin/rewards/settings',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const cur = getRewardsSettings();
      const body = req.body || {};

      const isEnabled = body.is_enabled !== undefined ? (body.is_enabled ? 1 : 0) : cur.is_enabled ? 1 : 0;
      const systemNameAr = String(body.system_name_ar ?? cur.system_name_ar ?? 'افتحها من اطلبها').trim().slice(0, 120);
      const systemNameEn = String(body.system_name_en ?? cur.system_name_en ?? 'Open It by Otlobha').trim().slice(0, 120);
      const descriptionAr = String(body.description_ar ?? cur.description_ar ?? '').trim().slice(0, 500);
      const heroImageUrl = body.hero_image_url !== undefined ? sanitizeUrl(body.hero_image_url) : String(cur.hero_image_url || '');
      const chestImgUrl =
        body.chest_default_image_url !== undefined
          ? sanitizeUrl(body.chest_default_image_url)
          : String(cur.chest_default_image_url || '');
      const primaryColor = sanitizeColor(body.primary_color, String(cur.primary_color || '#A92224'));
      const accentColor = sanitizeColor(body.accent_color, String(cur.accent_color || '#D97706'));
      const showOnHome = body.show_on_home !== undefined ? (body.show_on_home ? 1 : 0) : cur.show_on_home ? 1 : 0;
      const notificationsEnabled =
        body.notifications_enabled !== undefined
          ? body.notifications_enabled
            ? 1
            : 0
          : cur.notifications_enabled
          ? 1
          : 0;
      const soundEffectsEnabled =
        body.sound_effects_enabled !== undefined
          ? body.sound_effects_enabled
            ? 1
            : 0
          : cur.sound_effects_enabled
          ? 1
          : 0;
      const animationsEnabled =
        body.animations_enabled !== undefined
          ? body.animations_enabled
            ? 1
            : 0
          : cur.animations_enabled
          ? 1
          : 0;
      const startsAt = body.starts_at !== undefined ? (String(body.starts_at || '').trim() || null) : (cur.starts_at as string | null);
      const endsAt = body.ends_at !== undefined ? (String(body.ends_at || '').trim() || null) : (cur.ends_at as string | null);
      const keysPerOrder = Math.max(0, Math.min(20, Math.round(Number(body.keys_per_completed_order ?? cur.keys_per_completed_order ?? 1))));
      const bonusThreshold = Math.max(0, Number(body.bonus_order_threshold ?? cur.bonus_order_threshold ?? 200));
      const bonusKeys = Math.max(0, Math.min(20, Math.round(Number(body.bonus_keys_on_threshold ?? cur.bonus_keys_on_threshold ?? 1))));
      const maxKeys = Math.max(1, Math.min(10000, Math.round(Number(body.max_keys_per_customer ?? cur.max_keys_per_customer ?? 100))));

      db.prepare(`
        UPDATE rewards_settings
        SET is_enabled = ?, system_name_ar = ?, system_name_en = ?, description_ar = ?,
            hero_image_url = ?, chest_default_image_url = ?, primary_color = ?, accent_color = ?,
            show_on_home = ?, notifications_enabled = ?, sound_effects_enabled = ?, animations_enabled = ?,
            starts_at = ?, ends_at = ?, keys_per_completed_order = ?, bonus_order_threshold = ?,
            bonus_keys_on_threshold = ?, max_keys_per_customer = ?, updated_at = datetime('now')
        WHERE id = 'default'
      `).run(
        isEnabled,
        systemNameAr,
        systemNameEn,
        descriptionAr,
        heroImageUrl,
        chestImgUrl,
        primaryColor,
        accentColor,
        showOnHome,
        notificationsEnabled,
        soundEffectsEnabled,
        animationsEnabled,
        startsAt,
        endsAt,
        keysPerOrder,
        bonusThreshold,
        bonusKeys,
        maxKeys
      );

      logRewardAudit({
        actor_id: auth.id,
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'REWARDS_SETTINGS_UPDATED',
        entity_type: 'rewards_settings',
        entity_id: 'default',
        details_ar: `تحديث إعدادات نظام المكافآت (${isEnabled ? 'مفعّل' : 'متوقف'}) — ${keysPerOrder} مفتاح/طلب`,
      });
      recordAuditLog({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'REWARDS_SETTINGS_UPDATED',
        entity_type: 'rewards_settings',
        entity_id: 'default',
        details: `تحديث إعدادات نظام افتحها من اطلبها (${isEnabled ? 'تشغيل' : 'إيقاف'})`,
      });

      res.json({ ok: true, settings: getRewardsSettings() });
    }
  );

  // Campaign CRUD
  app.post(
    '/api/admin/rewards/campaigns',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const b = req.body || {};
      const titleAr = String(b.title_ar || '').trim();
      if (!titleAr) return res.status(400).json({ error: 'يرجى إدخال اسم الحملة' });
      const id = uid('rwcamp');
      const code = String(b.code || `CAMP_${Date.now().toString(36).toUpperCase()}`)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '_');

      db.prepare(`
        INSERT INTO reward_campaigns (
          id, code, title_ar, description_ar, campaign_type, image_url, is_active,
          starts_at, ends_at, budget_limit, bonus_keys_per_order, min_order_for_bonus_keys,
          target_audience, target_min_orders, target_inactive_days, max_participants
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        code,
        titleAr,
        String(b.description_ar || '').trim(),
        String(b.campaign_type || 'general').trim(),
        sanitizeUrl(b.image_url),
        b.is_active === false ? 0 : 1,
        String(b.starts_at || '').trim() || null,
        String(b.ends_at || '').trim() || null,
        Math.max(0, Number(b.budget_limit || 0)),
        Math.max(0, Math.round(Number(b.bonus_keys_per_order || 0))),
        Math.max(0, Number(b.min_order_for_bonus_keys || 0)),
        String(b.target_audience || 'all'),
        Math.max(0, Math.round(Number(b.target_min_orders || 0))),
        Math.max(0, Math.round(Number(b.target_inactive_days || 0))),
        Math.max(0, Math.round(Number(b.max_participants || 0)))
      );

      logRewardAudit({
        actor_id: auth.id,
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'CAMPAIGN_CREATED',
        entity_type: 'reward_campaigns',
        entity_id: id,
        details_ar: `إنشاء حملة مكافآت جديدة: ${titleAr}`,
      });

      res.status(201).json({ ok: true, id });
    }
  );

  app.put(
    '/api/admin/rewards/campaigns/:id',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const cur = db.prepare('SELECT * FROM reward_campaigns WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!cur) return res.status(404).json({ error: 'الحملة غير موجودة' });
      const b = req.body || {};

      db.prepare(`
        UPDATE reward_campaigns
        SET title_ar = ?, description_ar = ?, campaign_type = ?, image_url = ?, is_active = ?,
            starts_at = ?, ends_at = ?, budget_limit = ?, bonus_keys_per_order = ?,
            min_order_for_bonus_keys = ?, target_audience = ?, target_min_orders = ?,
            target_inactive_days = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        String(b.title_ar ?? cur.title_ar).trim(),
        String(b.description_ar ?? cur.description_ar ?? '').trim(),
        String(b.campaign_type ?? cur.campaign_type ?? 'general').trim(),
        b.image_url !== undefined ? sanitizeUrl(b.image_url) : String(cur.image_url || ''),
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(cur.is_active || 0),
        b.starts_at !== undefined ? (String(b.starts_at || '').trim() || null) : (cur.starts_at as string | null),
        b.ends_at !== undefined ? (String(b.ends_at || '').trim() || null) : (cur.ends_at as string | null),
        Math.max(0, Number(b.budget_limit ?? cur.budget_limit ?? 0)),
        Math.max(0, Math.round(Number(b.bonus_keys_per_order ?? cur.bonus_keys_per_order ?? 0))),
        Math.max(0, Number(b.min_order_for_bonus_keys ?? cur.min_order_for_bonus_keys ?? 0)),
        String(b.target_audience ?? cur.target_audience ?? 'all'),
        Math.max(0, Math.round(Number(b.target_min_orders ?? cur.target_min_orders ?? 0))),
        Math.max(0, Math.round(Number(b.target_inactive_days ?? cur.target_inactive_days ?? 0))),
        id
      );

      logRewardAudit({
        actor_id: auth.id,
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'CAMPAIGN_UPDATED',
        entity_type: 'reward_campaigns',
        entity_id: id,
        details_ar: `تحديث الحملة: ${String(b.title_ar ?? cur.title_ar)}`,
      });
      res.json({ ok: true });
    }
  );

  // Admin: Search real store products for linking Free Product / Gift / BOGO rewards
  app.get(
    '/api/admin/rewards/products-search',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const q = String(req.query.q || '').trim();
      const merchantId = String(req.query.merchant_id || '').trim();
      const categoryId = String(req.query.category_id || '').trim();
      const limit = Math.max(1, Math.min(100, Number(req.query.limit || 40)));

      const where: string[] = [];
      const params: unknown[] = [];

      if (merchantId) {
        where.push('p.merchant_id = ?');
        params.push(merchantId);
      }
      if (categoryId) {
        where.push('p.category_id = ?');
        params.push(categoryId);
      }
      if (q) {
        const like = `%${q}%`;
        where.push('(p.name_ar LIKE ? OR COALESCE(p.name_en, \'\') LIKE ? OR COALESCE(m.business_name_ar, \'\') LIKE ? OR p.id = ?)');
        params.push(like, like, like, q);
      }

      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT p.id, p.name_ar, p.name_en, p.merchant_id, p.category_id,
                  p.base_price, p.sale_price, p.image_url, p.stock_quantity, p.is_available,
                  COALESCE(m.business_name_ar, '') as merchant_name_ar,
                  COALESCE(c.name_ar, '') as category_name_ar
           FROM products p
           LEFT JOIN merchants m ON m.id = p.merchant_id
           LEFT JOIN categories c ON c.id = p.category_id
           ${whereSql}
           ORDER BY p.is_available DESC, p.updated_at DESC, p.name_ar ASC
           LIMIT ?`
        )
        .all(...params, limit) as Array<Record<string, unknown>>;

      res.json({
        ok: true,
        products: rows.map((r) => ({
          id: String(r.id),
          name_ar: String(r.name_ar || ''),
          name_en: String(r.name_en || ''),
          merchant_id: String(r.merchant_id || ''),
          merchant_name_ar: String(r.merchant_name_ar || ''),
          category_id: String(r.category_id || ''),
          category_name_ar: String(r.category_name_ar || ''),
          base_price: Number(r.base_price || 0),
          sale_price: r.sale_price != null ? Number(r.sale_price) : null,
          effective_price: Number(r.sale_price ?? r.base_price ?? 0),
          image_url: String(r.image_url || ''),
          stock_quantity: Number(r.stock_quantity || 0),
          is_available: Number(r.is_available || 0) === 1,
        })),
      });
    }
  );

  app.delete(
    '/api/admin/rewards/campaigns/:id',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const cur = db.prepare('SELECT id, title_ar FROM reward_campaigns WHERE id = ?').get(id) as
        | { id: string; title_ar: string }
        | undefined;
      if (!cur) return res.status(404).json({ error: 'الحملة غير موجودة' });

      const tx = db.transaction(() => {
        db.prepare('UPDATE reward_boxes SET campaign_id = NULL WHERE campaign_id = ?').run(id);
        db.prepare('UPDATE reward_prizes SET campaign_id = NULL WHERE campaign_id = ?').run(id);
        db.prepare('UPDATE customer_rewards SET campaign_id = NULL WHERE campaign_id = ?').run(id);
        db.prepare('UPDATE reward_box_openings SET campaign_id = NULL WHERE campaign_id = ?').run(id);
        db.prepare('UPDATE reward_key_ledger SET campaign_id = NULL WHERE campaign_id = ?').run(id);
        db.prepare('DELETE FROM reward_campaigns WHERE id = ?').run(id);
        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'CAMPAIGN_DELETED',
          entity_type: 'reward_campaigns',
          entity_id: id,
          details_ar: `حذف الحملة: ${cur.title_ar}`,
        });
      });
      tx();
      res.json({ ok: true });
    }
  );

  // Box CRUD
  app.post(
    '/api/admin/rewards/boxes',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const b = req.body || {};
      const nameAr = String(b.name_ar || '').trim();
      if (!nameAr) return res.status(400).json({ error: 'يرجى إدخال اسم الصندوق' });
      const id = uid('rwbox');

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO reward_boxes (
            id, campaign_id, name_ar, description_ar, design_theme, image_url,
            required_keys, max_opens_per_customer, eligibility_min_orders, target_audience,
            starts_at, ends_at, sort_order, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          String(b.campaign_id || '').trim() || null,
          nameAr,
          String(b.description_ar || '').trim(),
          String(b.design_theme || 'crimson_gold'),
          sanitizeUrl(b.image_url),
          Math.max(1, Math.round(Number(b.required_keys || 3))),
          Math.max(0, Math.round(Number(b.max_opens_per_customer || 0))),
          Math.max(0, Math.round(Number(b.eligibility_min_orders || 0))),
          String(b.target_audience || 'all'),
          String(b.starts_at || '').trim() || null,
          String(b.ends_at || '').trim() || null,
          Math.round(Number(b.sort_order || 0)),
          b.is_active === false ? 0 : 1
        );

        const prizeIds: string[] = Array.isArray(b.prize_ids)
          ? b.prize_ids.map((x: unknown) => String(x || '').trim()).filter(Boolean)
          : [];
        const insLink = db.prepare(
          'INSERT OR IGNORE INTO reward_box_prizes (id, box_id, prize_id, drop_weight) VALUES (?, ?, ?, ?)'
        );
        for (const pid of prizeIds) {
          const pRow = db.prepare('SELECT weight FROM reward_prizes WHERE id = ?').get(pid) as
            | { weight?: number }
            | undefined;
          if (pRow) insLink.run(uid('rbp'), id, pid, Math.max(1, Number(pRow.weight || 10)));
        }

        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'BOX_CREATED',
          entity_type: 'reward_boxes',
          entity_id: id,
          details_ar: `إنشاء صندوق مكافآت جديد: ${nameAr}`,
        });
      });
      tx();

      res.status(201).json({ ok: true, id });
    }
  );

  app.put(
    '/api/admin/rewards/boxes/:id',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const cur = db.prepare('SELECT * FROM reward_boxes WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!cur) return res.status(404).json({ error: 'الصندوق غير موجود' });
      const b = req.body || {};

      const tx = db.transaction(() => {
        db.prepare(`
          UPDATE reward_boxes
          SET campaign_id = ?, name_ar = ?, description_ar = ?, design_theme = ?, image_url = ?,
              required_keys = ?, max_opens_per_customer = ?, eligibility_min_orders = ?,
              target_audience = ?, starts_at = ?, ends_at = ?, sort_order = ?, is_active = ?,
              updated_at = datetime('now')
          WHERE id = ?
        `).run(
          b.campaign_id !== undefined ? (String(b.campaign_id || '').trim() || null) : (cur.campaign_id as string | null),
          String(b.name_ar ?? cur.name_ar).trim(),
          String(b.description_ar ?? cur.description_ar ?? '').trim(),
          String(b.design_theme ?? cur.design_theme ?? 'crimson_gold'),
          b.image_url !== undefined ? sanitizeUrl(b.image_url) : String(cur.image_url || ''),
          Math.max(1, Math.round(Number(b.required_keys ?? cur.required_keys ?? 3))),
          Math.max(0, Math.round(Number(b.max_opens_per_customer ?? cur.max_opens_per_customer ?? 0))),
          Math.max(0, Math.round(Number(b.eligibility_min_orders ?? cur.eligibility_min_orders ?? 0))),
          String(b.target_audience ?? cur.target_audience ?? 'all'),
          b.starts_at !== undefined ? (String(b.starts_at || '').trim() || null) : (cur.starts_at as string | null),
          b.ends_at !== undefined ? (String(b.ends_at || '').trim() || null) : (cur.ends_at as string | null),
          Math.round(Number(b.sort_order ?? cur.sort_order ?? 0)),
          b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(cur.is_active || 0),
          id
        );

        if (Array.isArray(b.prize_ids)) {
          db.prepare('DELETE FROM reward_box_prizes WHERE box_id = ?').run(id);
          const insLink = db.prepare(
            'INSERT OR IGNORE INTO reward_box_prizes (id, box_id, prize_id, drop_weight) VALUES (?, ?, ?, ?)'
          );
          for (const rawPid of b.prize_ids) {
            const pid = String(rawPid || '').trim();
            if (!pid) continue;
            const pRow = db.prepare('SELECT weight FROM reward_prizes WHERE id = ?').get(pid) as
              | { weight?: number }
              | undefined;
            if (pRow) insLink.run(uid('rbp'), id, pid, Math.max(1, Number(pRow.weight || 10)));
          }
        }

        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'BOX_UPDATED',
          entity_type: 'reward_boxes',
          entity_id: id,
          details_ar: `تحديث صندوق المكافآت: ${String(b.name_ar ?? cur.name_ar)}`,
        });
      });
      tx();
      res.json({ ok: true });
    }
  );

  // Attach or update a single prize inside a box (inline management)
  app.post(
    '/api/admin/rewards/boxes/:boxId/prizes',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const boxId = String(req.params.boxId || '').trim();
      const prizeId = String(req.body?.prize_id || '').trim();
      const dropWeight = Math.max(1, Math.round(Number(req.body?.drop_weight || 10)));

      if (!prizeId) return res.status(400).json({ error: 'يرجى اختيار الجائزة' });
      const box = db.prepare('SELECT id, name_ar FROM reward_boxes WHERE id = ?').get(boxId) as
        | { id: string; name_ar: string }
        | undefined;
      const prize = db.prepare('SELECT id, name_ar, weight FROM reward_prizes WHERE id = ?').get(prizeId) as
        | { id: string; name_ar: string; weight: number }
        | undefined;
      if (!box) return res.status(404).json({ error: 'الصندوق غير موجود' });
      if (!prize) return res.status(404).json({ error: 'الجائزة غير موجودة' });

      const w = req.body?.drop_weight !== undefined ? dropWeight : Math.max(1, Number(prize.weight || 10));
      const existing = db
        .prepare('SELECT id FROM reward_box_prizes WHERE box_id = ? AND prize_id = ?')
        .get(boxId, prizeId) as { id: string } | undefined;

      if (existing) {
        db.prepare('UPDATE reward_box_prizes SET drop_weight = ? WHERE id = ?').run(w, existing.id);
      } else {
        db.prepare('INSERT INTO reward_box_prizes (id, box_id, prize_id, drop_weight) VALUES (?, ?, ?, ?)').run(
          uid('rbp'),
          boxId,
          prizeId,
          w
        );
      }

      logRewardAudit({
        actor_id: auth.id,
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'BOX_PRIZE_LINKED',
        entity_type: 'reward_box_prizes',
        entity_id: boxId,
        details_ar: `إضافة/تحديث الجائزة (${prize.name_ar}) داخل الصندوق (${box.name_ar}) بوزن ${w}`,
      });
      res.json({ ok: true });
    }
  );

  // Detach a single prize from a box
  app.delete(
    '/api/admin/rewards/boxes/:boxId/prizes/:prizeId',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const boxId = String(req.params.boxId || '').trim();
      const prizeId = String(req.params.prizeId || '').trim();
      db.prepare('DELETE FROM reward_box_prizes WHERE box_id = ? AND prize_id = ?').run(boxId, prizeId);
      logRewardAudit({
        actor_id: auth.id,
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'BOX_PRIZE_UNLINKED',
        entity_type: 'reward_box_prizes',
        entity_id: boxId,
        details_ar: `إزالة جائزة (${prizeId}) من الصندوق (${boxId})`,
      });
      res.json({ ok: true });
    }
  );

  // Delete box (instant if unused; supports ?force=1 for full admin authority)
  app.delete(
    '/api/admin/rewards/boxes/:id',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const force = String(req.query.force || '') === '1' || req.body?.force === true;
      const box = db.prepare('SELECT id, name_ar FROM reward_boxes WHERE id = ?').get(id) as
        | { id: string; name_ar: string }
        | undefined;
      if (!box) return res.status(404).json({ error: 'الصندوق غير موجود' });

      const used = db
        .prepare('SELECT COUNT(*) as c FROM reward_box_openings WHERE box_id = ?')
        .get(id) as { c: number };
      const openingsCount = Number(used?.c || 0);
      if (openingsCount > 0 && !force) {
        return res.status(409).json({
          error: `تم فتح هذا الصندوق ${openingsCount} مرة سابقًا. اضغط «تأكيد الحذف النهائي» لحذفه بالكامل.`,
          requires_force: true,
          openings_count: openingsCount,
        });
      }

      const tx = db.transaction(() => {
        db.prepare('DELETE FROM reward_box_prizes WHERE box_id = ?').run(id);
        if (openingsCount > 0) {
          db.prepare('UPDATE customer_rewards SET box_id = NULL, opening_id = NULL WHERE box_id = ?').run(id);
          db.prepare('DELETE FROM reward_box_openings WHERE box_id = ?').run(id);
        }
        db.prepare('DELETE FROM reward_boxes WHERE id = ?').run(id);
        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: force ? 'BOX_FORCE_DELETED' : 'BOX_DELETED',
          entity_type: 'reward_boxes',
          entity_id: id,
          details_ar: `حذف الصندوق (${box.name_ar})${force ? ' نهائيًا' : ''}`,
        });
      });
      tx();
      res.json({ ok: true });
    }
  );

  // Prize CRUD (supports all 18 reward types dynamically without code edits!)
  app.post(
    '/api/admin/rewards/prizes',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const b = req.body || {};
      const nameAr = String(b.name_ar || '').trim();
      if (!nameAr) return res.status(400).json({ error: 'يرجى إدخال اسم الجائزة' });
      const rawType = String(b.reward_type || 'fixed_discount').trim() as RewardType;
      const rewardType: RewardType = (REWARD_TYPES as readonly string[]).includes(rawType)
        ? rawType
        : 'fixed_discount';
      const defaultEffect = REWARD_TYPE_META[rewardType].effect_mode;
      const valueType = String(b.value_type || defaultEffect);
      const id = uid('rwprz');

      const productId = String(b.product_id || '').trim() || null;
      let resolvedGiftName = String(b.gift_item_name_ar || '').trim();
      let resolvedImgUrl = sanitizeUrl(b.image_url);
      let resolvedMaxCap = Math.max(0, Number(b.max_discount_cap || 0));
      if (productId) {
        const pInfo = db
          .prepare('SELECT name_ar, image_url, base_price, sale_price FROM products WHERE id = ?')
          .get(productId) as
          | { name_ar?: string; image_url?: string; base_price?: number; sale_price?: number | null }
          | undefined;
        if (pInfo) {
          if (!resolvedGiftName && pInfo.name_ar) resolvedGiftName = String(pInfo.name_ar).trim();
          if (!resolvedImgUrl && pInfo.image_url) resolvedImgUrl = sanitizeUrl(pInfo.image_url);
          if (resolvedMaxCap <= 0) {
            resolvedMaxCap = Math.max(0, Number(pInfo.sale_price ?? pInfo.base_price ?? 0));
          }
        }
      }

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO reward_prizes (
            id, campaign_id, name_ar, description_ar, image_url, reward_type, value_type,
            discount_value, max_discount_cap, merchant_id, product_id, category_id,
            gift_item_name_ar, upgrade_label_ar, service_key, total_quantity, budget_limit,
            min_order_amount, valid_from, valid_until, validity_days, max_uses_per_customer,
            allow_stacking_with_coupons, target_audience, auto_apply, requires_admin_approval,
            terms_ar, weight, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          String(b.campaign_id || '').trim() || null,
          nameAr,
          String(b.description_ar || '').trim(),
          resolvedImgUrl,
          rewardType,
          valueType,
          Math.max(0, Number(b.discount_value || 0)),
          resolvedMaxCap,
          String(b.merchant_id || '').trim() || null,
          productId,
          String(b.category_id || '').trim() || null,
          resolvedGiftName,
          String(b.upgrade_label_ar || '').trim(),
          String(b.service_key || '').trim(),
          Math.max(0, Math.round(Number(b.total_quantity || 0))),
          Math.max(0, Number(b.budget_limit || 0)),
          Math.max(0, Number(b.min_order_amount || 0)),
          String(b.valid_from || '').trim() || null,
          String(b.valid_until || '').trim() || null,
          Math.max(1, Math.round(Number(b.validity_days || 14))),
          Math.max(1, Math.round(Number(b.max_uses_per_customer || 1))),
          b.allow_stacking_with_coupons ? 1 : 0,
          String(b.target_audience || 'all'),
          b.auto_apply ? 1 : 0,
          b.requires_admin_approval ? 1 : 0,
          String(b.terms_ar || '').trim(),
          Math.max(1, Math.round(Number(b.weight || 10))),
          b.is_active === false ? 0 : 1
        );

        // Optional direct attach to boxes
        const boxIds: string[] = Array.isArray(b.box_ids)
          ? b.box_ids.map((x: unknown) => String(x || '').trim()).filter(Boolean)
          : [];
        const insLink = db.prepare(
          'INSERT OR IGNORE INTO reward_box_prizes (id, box_id, prize_id, drop_weight) VALUES (?, ?, ?, ?)'
        );
        for (const bxId of boxIds) {
          insLink.run(uid('rbp'), bxId, id, Math.max(1, Math.round(Number(b.weight || 10))));
        }

        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'PRIZE_CREATED',
          entity_type: 'reward_prizes',
          entity_id: id,
          details_ar: `إنشاء جائزة جديدة: ${nameAr} (${REWARD_TYPE_META[rewardType].label_ar})`,
        });
      });
      tx();

      res.status(201).json({ ok: true, id });
    }
  );

  app.put(
    '/api/admin/rewards/prizes/:id',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const cur = db.prepare('SELECT * FROM reward_prizes WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!cur) return res.status(404).json({ error: 'الجائزة غير موجودة' });
      const b = req.body || {};

      const rawType = String(b.reward_type ?? cur.reward_type) as RewardType;
      const rewardType: RewardType = (REWARD_TYPES as readonly string[]).includes(rawType)
        ? rawType
        : (String(cur.reward_type) as RewardType);

      const nextProductId =
        b.product_id !== undefined ? (String(b.product_id || '').trim() || null) : (cur.product_id as string | null);
      let nextGiftName = String(b.gift_item_name_ar ?? cur.gift_item_name_ar ?? '').trim();
      let nextImgUrl = b.image_url !== undefined ? sanitizeUrl(b.image_url) : String(cur.image_url || '');
      let nextMaxCap = Math.max(0, Number(b.max_discount_cap ?? cur.max_discount_cap ?? 0));

      if (nextProductId) {
        const pInfo = db
          .prepare('SELECT name_ar, image_url, base_price, sale_price FROM products WHERE id = ?')
          .get(nextProductId) as
          | { name_ar?: string; image_url?: string; base_price?: number; sale_price?: number | null }
          | undefined;
        if (pInfo) {
          if (!nextGiftName && pInfo.name_ar) nextGiftName = String(pInfo.name_ar).trim();
          if (!nextImgUrl && pInfo.image_url) nextImgUrl = sanitizeUrl(pInfo.image_url);
          if (nextMaxCap <= 0) {
            nextMaxCap = Math.max(0, Number(pInfo.sale_price ?? pInfo.base_price ?? 0));
          }
        }
      }

      const nextWeight = Math.max(1, Math.round(Number(b.weight ?? cur.weight ?? 10)));

      const tx = db.transaction(() => {
        db.prepare(`
          UPDATE reward_prizes
          SET campaign_id = ?, name_ar = ?, description_ar = ?, image_url = ?, reward_type = ?,
              value_type = ?, discount_value = ?, max_discount_cap = ?, merchant_id = ?, product_id = ?,
              category_id = ?, gift_item_name_ar = ?, upgrade_label_ar = ?, service_key = ?,
              total_quantity = ?, budget_limit = ?, min_order_amount = ?, valid_from = ?, valid_until = ?,
              validity_days = ?, max_uses_per_customer = ?, allow_stacking_with_coupons = ?,
              target_audience = ?, auto_apply = ?, requires_admin_approval = ?, terms_ar = ?,
              weight = ?, is_active = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(
          b.campaign_id !== undefined ? (String(b.campaign_id || '').trim() || null) : (cur.campaign_id as string | null),
          String(b.name_ar ?? cur.name_ar).trim(),
          String(b.description_ar ?? cur.description_ar ?? '').trim(),
          nextImgUrl,
          rewardType,
          String(b.value_type ?? cur.value_type ?? REWARD_TYPE_META[rewardType].effect_mode),
          Math.max(0, Number(b.discount_value ?? cur.discount_value ?? 0)),
          nextMaxCap,
          b.merchant_id !== undefined ? (String(b.merchant_id || '').trim() || null) : (cur.merchant_id as string | null),
          nextProductId,
          b.category_id !== undefined ? (String(b.category_id || '').trim() || null) : (cur.category_id as string | null),
          nextGiftName,
          String(b.upgrade_label_ar ?? cur.upgrade_label_ar ?? '').trim(),
          String(b.service_key ?? cur.service_key ?? '').trim(),
          Math.max(0, Math.round(Number(b.total_quantity ?? cur.total_quantity ?? 0))),
          Math.max(0, Number(b.budget_limit ?? cur.budget_limit ?? 0)),
          Math.max(0, Number(b.min_order_amount ?? cur.min_order_amount ?? 0)),
          b.valid_from !== undefined ? (String(b.valid_from || '').trim() || null) : (cur.valid_from as string | null),
          b.valid_until !== undefined ? (String(b.valid_until || '').trim() || null) : (cur.valid_until as string | null),
          Math.max(1, Math.round(Number(b.validity_days ?? cur.validity_days ?? 14))),
          Math.max(1, Math.round(Number(b.max_uses_per_customer ?? cur.max_uses_per_customer ?? 1))),
          b.allow_stacking_with_coupons !== undefined
            ? b.allow_stacking_with_coupons
              ? 1
              : 0
            : Number(cur.allow_stacking_with_coupons || 0),
          String(b.target_audience ?? cur.target_audience ?? 'all'),
          b.auto_apply !== undefined ? (b.auto_apply ? 1 : 0) : Number(cur.auto_apply || 0),
          b.requires_admin_approval !== undefined
            ? b.requires_admin_approval
              ? 1
              : 0
            : Number(cur.requires_admin_approval || 0),
          String(b.terms_ar ?? cur.terms_ar ?? '').trim(),
          nextWeight,
          b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(cur.is_active || 0),
          id
        );

        // Sync box memberships when box_ids array is provided
        if (Array.isArray(b.box_ids)) {
          db.prepare('DELETE FROM reward_box_prizes WHERE prize_id = ?').run(id);
          const insLink = db.prepare(
            'INSERT OR IGNORE INTO reward_box_prizes (id, box_id, prize_id, drop_weight) VALUES (?, ?, ?, ?)'
          );
          for (const rawBx of b.box_ids) {
            const bxId = String(rawBx || '').trim();
            if (!bxId) continue;
            const bxRow = db.prepare('SELECT id FROM reward_boxes WHERE id = ?').get(bxId) as
              | { id: string }
              | undefined;
            if (bxRow) insLink.run(uid('rbp'), bxId, id, nextWeight);
          }
        }

        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'PRIZE_UPDATED',
          entity_type: 'reward_prizes',
          entity_id: id,
          details_ar: `تحديث الجائزة: ${String(b.name_ar ?? cur.name_ar)}`,
        });
      });
      tx();
      res.json({ ok: true });
    }
  );

  // Delete prize (instant if unused; supports ?force=1 for full admin authority)
  app.delete(
    '/api/admin/rewards/prizes/:id',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const force = String(req.query.force || '') === '1' || req.body?.force === true;
      const prize = db.prepare('SELECT id, name_ar FROM reward_prizes WHERE id = ?').get(id) as
        | { id: string; name_ar: string }
        | undefined;
      if (!prize) return res.status(404).json({ error: 'الجائزة غير موجودة' });

      const openingsRow = db
        .prepare('SELECT COUNT(*) as c FROM reward_box_openings WHERE prize_id = ?')
        .get(id) as { c: number };
      const crwRow = db
        .prepare('SELECT COUNT(*) as c FROM customer_rewards WHERE prize_id = ?')
        .get(id) as { c: number };
      const openingsCount = Number(openingsRow?.c || 0);
      const issuedCount = Number(crwRow?.c || 0);

      if ((openingsCount > 0 || issuedCount > 0) && !force) {
        return res.status(409).json({
          error: `هذه الجائزة تم منحها سابقًا (${issuedCount} مرة). اضغط «تأكيد الحذف النهائي» لحذفها من الصناديق وسجلات العملاء.`,
          requires_force: true,
          openings_count: openingsCount,
          issued_count: issuedCount,
        });
      }

      const tx = db.transaction(() => {
        db.prepare('DELETE FROM reward_box_prizes WHERE prize_id = ?').run(id);
        if (openingsCount > 0) {
          db.prepare('DELETE FROM reward_box_openings WHERE prize_id = ?').run(id);
        }
        if (issuedCount > 0) {
          db.prepare('DELETE FROM customer_rewards WHERE prize_id = ?').run(id);
        }
        db.prepare('DELETE FROM reward_prizes WHERE id = ?').run(id);
        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: force ? 'PRIZE_FORCE_DELETED' : 'PRIZE_DELETED',
          entity_type: 'reward_prizes',
          entity_id: id,
          details_ar: `حذف الجائزة: ${prize.name_ar}${force ? ' (حذف نهائي)' : ''}`,
        });
      });
      tx();
      res.json({ ok: true });
    }
  );

  // Admin: Search customer rewards history & keys
  app.get(
    '/api/admin/rewards/customers',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const q = String(req.query.q || '').trim();
      const like = `%${q}%`;
      const customers = q
        ? (db
            .prepare(
              `SELECT c.id, c.full_name, c.phone, c.email,
                      COALESCE(a.available_keys, 0) as available_keys,
                      COALESCE(a.total_keys_earned, 0) as total_keys_earned,
                      COALESCE(a.keys_spent, 0) as keys_spent,
                      (SELECT COUNT(*) FROM customer_rewards cr WHERE cr.customer_id = c.id) as total_rewards,
                      (SELECT COUNT(*) FROM customer_rewards cr WHERE cr.customer_id = c.id AND cr.status = 'available') as available_rewards,
                      (SELECT COUNT(*) FROM customer_rewards cr WHERE cr.customer_id = c.id AND cr.status = 'used') as used_rewards
               FROM customers c
               LEFT JOIN customer_reward_accounts a ON a.customer_id = c.id
               WHERE c.full_name LIKE ? OR c.phone LIKE ? OR COALESCE(c.email, '') LIKE ? OR c.id = ?
               ORDER BY COALESCE(a.total_keys_earned, 0) DESC, c.created_at DESC
               LIMIT 30`
            )
            .all(like, like, like, q) as Array<Record<string, unknown>>)
        : (db
            .prepare(
              `SELECT c.id, c.full_name, c.phone, c.email,
                      COALESCE(a.available_keys, 0) as available_keys,
                      COALESCE(a.total_keys_earned, 0) as total_keys_earned,
                      COALESCE(a.keys_spent, 0) as keys_spent,
                      (SELECT COUNT(*) FROM customer_rewards cr WHERE cr.customer_id = c.id) as total_rewards,
                      (SELECT COUNT(*) FROM customer_rewards cr WHERE cr.customer_id = c.id AND cr.status = 'available') as available_rewards,
                      (SELECT COUNT(*) FROM customer_rewards cr WHERE cr.customer_id = c.id AND cr.status = 'used') as used_rewards
               FROM customers c
               LEFT JOIN customer_reward_accounts a ON a.customer_id = c.id
               ORDER BY COALESCE(a.total_keys_earned, 0) DESC, c.created_at DESC
               LIMIT 30`
            )
            .all() as Array<Record<string, unknown>>);

      res.json({ ok: true, customers });
    }
  );

  app.get(
    '/api/admin/rewards/customers/:customerId',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const customerId = String(req.params.customerId || '').trim();
      const customer = db
        .prepare('SELECT id, full_name, phone, email FROM customers WHERE id = ?')
        .get(customerId) as Record<string, unknown> | undefined;
      if (!customer) return res.status(404).json({ error: 'العميل غير موجود' });

      expireStaleCustomerRewards(customerId);
      const account = ensureCustomerRewardAccount(customerId);
      const rewards = db
        .prepare('SELECT * FROM customer_rewards WHERE customer_id = ? ORDER BY issued_at DESC LIMIT 80')
        .all(customerId) as Array<Record<string, unknown>>;
      const keyLedger = db
        .prepare('SELECT * FROM reward_key_ledger WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50')
        .all(customerId) as Array<Record<string, unknown>>;
      const openings = db
        .prepare(
          `SELECT rbo.*, rb.name_ar as box_name_ar, rp.name_ar as prize_name_ar
           FROM reward_box_openings rbo
           LEFT JOIN reward_boxes rb ON rb.id = rbo.box_id
           LEFT JOIN reward_prizes rp ON rp.id = rbo.prize_id
           WHERE rbo.customer_id = ?
           ORDER BY rbo.opened_at DESC LIMIT 40`
        )
        .all(customerId) as Array<Record<string, unknown>>;

      res.json({ ok: true, customer, account, rewards, key_ledger: keyLedger, openings });
    }
  );

  // Admin: Grant/deduct/set keys or direct gift reward to a specific customer
  app.post(
    '/api/admin/rewards/grant',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const customerId = String(req.body?.customer_id || '').trim();
      const mode = String(req.body?.mode || 'add').trim() === 'set' ? 'set' : 'add';
      const hasKeysInput = req.body?.keys !== undefined && req.body?.keys !== null && req.body?.keys !== '';
      const rawKeysVal = Math.round(Number(req.body?.keys || 0));
      const prizeId = String(req.body?.prize_id || '').trim();
      const noteAr = String(req.body?.note_ar || 'تعديل مباشر من إدارة اطلبها').trim();

      if (!customerId) return res.status(400).json({ error: 'يرجى تحديد العميل' });
      const cust = db.prepare('SELECT id, full_name FROM customers WHERE id = ?').get(customerId) as
        | { id: string; full_name: string }
        | undefined;
      if (!cust) return res.status(404).json({ error: 'العميل غير موجود' });
      if (mode === 'add' && rawKeysVal === 0 && !prizeId) {
        return res.status(400).json({ error: 'يرجى تحديد عدد المفاتيح أو اختيار جائزة لمنحها للعميل' });
      }
      if (mode === 'set' && !hasKeysInput && !prizeId) {
        return res.status(400).json({ error: 'يرجى إدخال الرصيد الجديد للمفاتيح' });
      }

      let effectiveDelta = 0;

      const grantTx = db.transaction(() => {
        const acct = ensureCustomerRewardAccount(customerId);
        const curKeys = Number(acct.available_keys || 0);

        if (mode === 'set' && hasKeysInput) {
          const targetKeys = Math.max(0, rawKeysVal);
          effectiveDelta = targetKeys - curKeys;
          db.prepare(`
            UPDATE customer_reward_accounts
            SET available_keys = ?,
                total_keys_earned = CASE WHEN ? > 0 THEN total_keys_earned + ? ELSE total_keys_earned END,
                updated_at = datetime('now')
            WHERE customer_id = ?
          `).run(targetKeys, effectiveDelta, effectiveDelta, customerId);

          if (effectiveDelta !== 0) {
            db.prepare(`
              INSERT INTO reward_key_ledger (id, customer_id, delta_keys, reason_type, note_ar)
              VALUES (?, ?, ?, 'admin_set', ?)
            `).run(uid('rwkl'), customerId, effectiveDelta, `${noteAr} (تعيين الرصيد إلى ${targetKeys})`);
          }

          logRewardAudit({
            actor_id: auth.id,
            actor_name: auth.fullName,
            actor_role: auth.role,
            action: 'ADMIN_SET_KEYS',
            entity_type: 'customer_reward_accounts',
            entity_id: customerId,
            customer_id: customerId,
            details_ar: `تعيين رصيد مفاتيح العميل ${cust.full_name} من ${curKeys} إلى ${targetKeys} — ${noteAr}`,
          });
        } else if (rawKeysVal !== 0) {
          const nextKeys = Math.max(0, curKeys + rawKeysVal);
          effectiveDelta = nextKeys - curKeys;
          db.prepare(`
            UPDATE customer_reward_accounts
            SET available_keys = ?,
                total_keys_earned = CASE WHEN ? > 0 THEN total_keys_earned + ? ELSE total_keys_earned END,
                updated_at = datetime('now')
            WHERE customer_id = ?
          `).run(nextKeys, effectiveDelta, effectiveDelta, customerId);

          if (effectiveDelta !== 0) {
            db.prepare(`
              INSERT INTO reward_key_ledger (id, customer_id, delta_keys, reason_type, note_ar)
              VALUES (?, ?, ?, 'admin_grant', ?)
            `).run(uid('rwkl'), customerId, effectiveDelta, noteAr);
          }

          logRewardAudit({
            actor_id: auth.id,
            actor_name: auth.fullName,
            actor_role: auth.role,
            action: 'ADMIN_GRANTED_KEYS',
            entity_type: 'customer_reward_accounts',
            entity_id: customerId,
            customer_id: customerId,
            details_ar: `تعديل مفاتيح العميل ${cust.full_name} بمقدار ${effectiveDelta >= 0 ? `+${effectiveDelta}` : effectiveDelta} — ${noteAr}`,
          });
        }

        if (prizeId) {
          const p = db.prepare('SELECT * FROM reward_prizes WHERE id = ?').get(prizeId) as
            | Record<string, unknown>
            | undefined;
          if (!p) throw new Error('PRIZE_NOT_FOUND');

          const crwId = uid('crw');
          db.prepare(`
            INSERT INTO customer_rewards (
              id, customer_id, prize_id, campaign_id, source_type,
              reward_name_ar, reward_description_ar, reward_image_url, reward_type, value_type,
              discount_value, max_discount_cap, merchant_id, product_id, category_id,
              gift_item_name_ar, upgrade_label_ar, service_key, min_order_amount,
              allow_stacking_with_coupons, auto_apply, terms_ar, status, approval_status, expires_at
            ) VALUES (?, ?, ?, ?, 'admin_gift', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', 'approved', ?)
          `).run(
            crwId,
            customerId,
            String(p.id),
            p.campaign_id ? String(p.campaign_id) : null,
            String(p.name_ar),
            String(p.description_ar || noteAr),
            String(p.image_url || ''),
            String(p.reward_type),
            String(p.value_type),
            Number(p.discount_value || 0),
            Number(p.max_discount_cap || 0),
            p.merchant_id ? String(p.merchant_id) : null,
            p.product_id ? String(p.product_id) : null,
            p.category_id ? String(p.category_id) : null,
            String(p.gift_item_name_ar || ''),
            String(p.upgrade_label_ar || ''),
            String(p.service_key || ''),
            Number(p.min_order_amount || 0),
            Number(p.allow_stacking_with_coupons || 0),
            Number(p.auto_apply || 0),
            String(p.terms_ar || ''),
            computeExpiresAt(p)
          );
          db.prepare('UPDATE reward_prizes SET issued_count = issued_count + 1 WHERE id = ?').run(prizeId);

          logRewardAudit({
            actor_id: auth.id,
            actor_name: auth.fullName,
            actor_role: auth.role,
            action: 'ADMIN_GRANTED_REWARD',
            entity_type: 'customer_rewards',
            entity_id: crwId,
            customer_id: customerId,
            details_ar: `إهداء جائزة (${String(p.name_ar)}) للعميل ${cust.full_name}`,
          });
        }
      });

      try {
        grantTx();
      } catch (err) {
        if (err instanceof Error && err.message === 'PRIZE_NOT_FOUND') {
          return res.status(404).json({ error: 'الجائزة غير موجودة' });
        }
        throw err;
      }

      if (
        pushDispatcher &&
        Boolean(getRewardsSettings().notifications_enabled) &&
        (effectiveDelta > 0 || Boolean(prizeId))
      ) {
        pushDispatcher.enqueueSystemPushNotification({
          targetApp: 'customer',
          recipientId: customerId,
          category: 'promo',
          titleAr: '🎁 وصلتك هدية خاصة من اطلبها!',
          bodyAr:
            prizeId && effectiveDelta > 0
              ? `تمت إضافة ${effectiveDelta} مفاتيح ومكافأة مميزة لحسابك في قسم مكافآتي.`
              : prizeId
              ? 'تمت إضافة مكافأة خاصة إلى قسم «مكافآتي» يمكنك استخدامها في طلبك القادم.'
              : `تمت إضافة ${effectiveDelta} مفتاح إلى رصيد مفاتيحك في افتحها من اطلبها!`,
          deepLink: prizeId ? 'rewards_my' : 'rewards_keys',
          channelId: 'otlobha_orders_channel',
          sentBy: auth.fullName,
        });
      }

      res.json({ ok: true });
    }
  );

  // Admin: Delete / revoke a customer reward directly
  app.delete(
    '/api/admin/rewards/customer-rewards/:id',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const row = db
        .prepare('SELECT id, customer_id, reward_name_ar FROM customer_rewards WHERE id = ?')
        .get(id) as { id: string; customer_id: string; reward_name_ar: string } | undefined;
      if (!row) return res.status(404).json({ error: 'مكافأة العميل غير موجودة' });

      const tx = db.transaction(() => {
        db.prepare('DELETE FROM reward_box_openings WHERE customer_reward_id = ?').run(id);
        db.prepare('DELETE FROM customer_rewards WHERE id = ?').run(id);
        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'CUSTOMER_REWARD_REVOKED',
          entity_type: 'customer_rewards',
          entity_id: id,
          customer_id: row.customer_id,
          details_ar: `إلغاء وحذف مكافأة (${row.reward_name_ar}) من حساب العميل`,
        });
      });
      tx();
      res.json({ ok: true });
    }
  );

  // Admin: Reset a customer's box open history or clear stuck pending reveal
  app.post(
    '/api/admin/rewards/customers/:customerId/reset-opens',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const customerId = String(req.params.customerId || '').trim();
      const boxId = String(req.body?.box_id || '').trim();
      const clearPendingOnly = Boolean(req.body?.clear_pending_only);

      if (clearPendingOnly) {
        db.prepare('UPDATE reward_box_openings SET reveal_acknowledged = 1 WHERE customer_id = ?').run(customerId);
        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'CUSTOMER_PENDING_REVEAL_CLEARED',
          entity_type: 'reward_box_openings',
          entity_id: customerId,
          customer_id: customerId,
          details_ar: 'إنهاء شاشة الكشف المعلقة للعميل',
        });
      } else if (boxId) {
        db.prepare('DELETE FROM reward_box_openings WHERE customer_id = ? AND box_id = ?').run(customerId, boxId);
        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'CUSTOMER_BOX_OPENS_RESET',
          entity_type: 'reward_box_openings',
          entity_id: boxId,
          customer_id: customerId,
          details_ar: `إعادة تعيين عداد فتح الصندوق (${boxId}) للعميل`,
        });
      } else {
        db.prepare('DELETE FROM reward_box_openings WHERE customer_id = ?').run(customerId);
        logRewardAudit({
          actor_id: auth.id,
          actor_name: auth.fullName,
          actor_role: auth.role,
          action: 'CUSTOMER_ALL_BOX_OPENS_RESET',
          entity_type: 'reward_box_openings',
          entity_id: customerId,
          customer_id: customerId,
          details_ar: 'إعادة تعيين سجل فتح جميع الصناديق للعميل',
        });
      }

      res.json({ ok: true });
    }
  );

  // Admin: Approve or reject pending customer reward
  app.patch(
    '/api/admin/rewards/customer-rewards/:id/approval',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const id = String(req.params.id || '').trim();
      const decision = String(req.body?.decision || '').trim();
      if (!['approved', 'rejected'].includes(decision)) {
        return res.status(400).json({ error: 'قرار الموافقة غير صالح' });
      }
      const nextStatus = decision === 'rejected' ? 'expired' : 'available';
      db.prepare('UPDATE customer_rewards SET approval_status = ?, status = ? WHERE id = ?').run(
        decision,
        nextStatus,
        id
      );
      logRewardAudit({
        actor_id: auth.id,
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: decision === 'approved' ? 'REWARD_APPROVED' : 'REWARD_REJECTED',
        entity_type: 'customer_rewards',
        entity_id: id,
        details_ar: `${decision === 'approved' ? 'الموافقة على' : 'رفض'} مكافأة العميل (${id})`,
      });
      res.json({ ok: true });
    }
  );
}
