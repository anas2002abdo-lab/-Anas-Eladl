import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import { db } from './db.ts';
import { ALL_ADMIN_ROLES, requireAuth, requirePermission, requireRole, type AuthContext } from './auth.ts';
import { getRewardsSettings, initRewardsTables } from './rewardsSystem.ts';

/**
 * «كوبون الخدش» — coupons merged into «افتحها من اطلبها».
 * The customer spends keys (admin-configurable, default 1) to get a scratch
 * card inside the rewards section, scratches it with a finger, and finds the
 * coupon itself underneath: the gift is added to the customer's rewards as a
 * one-time coupon code. The code carries the gift — the customer may use it
 * himself or share it with a friend, and whoever redeems it first uses it
 * (usage_limit_total = 1, enforced atomically at checkout).
 * The prize is drawn server-side at issue time (weighted tiers, per-tier
 * quantity caps, daily per-customer limit, and a hard total budget cap) and
 * is never sent to the client before the scratch reveal. The coupon row is
 * created inactive and only activated by the reveal, is bound to the
 * customer, and expires after the admin-set validity window.
 */

export interface ScratchPrizeTier {
  name_ar: string;
  discount_type: 'fixed' | 'percentage';
  discount_value: number;
  max_discount: number;
  weight: number;
  total_quantity: number; // 0 = unlimited
  min_order_amount: number;
}

export interface ScratchSettings {
  is_enabled: boolean;
  keys_per_card: number;
  max_cards_per_customer_per_day: number;
  budget_cap: number; // 0 = no cap
  spent_budget: number;
  validity_days: number;
  allow_sharing: boolean;
  prizes: ScratchPrizeTier[];
}

const DEFAULT_PRIZES: ScratchPrizeTier[] = [
  { name_ar: 'خصم 5 ج.م', discount_type: 'fixed', discount_value: 5, max_discount: 5, weight: 50, total_quantity: 0, min_order_amount: 0 },
  { name_ar: 'خصم 10 ج.م', discount_type: 'fixed', discount_value: 10, max_discount: 10, weight: 30, total_quantity: 0, min_order_amount: 0 },
  { name_ar: 'خصم 15 ج.م', discount_type: 'fixed', discount_value: 15, max_discount: 15, weight: 12, total_quantity: 0, min_order_amount: 100 },
  { name_ar: 'خصم 25 ج.م', discount_type: 'fixed', discount_value: 25, max_discount: 25, weight: 6, total_quantity: 0, min_order_amount: 200 },
  { name_ar: 'خصم 50 ج.م', discount_type: 'fixed', discount_value: 50, max_discount: 50, weight: 2, total_quantity: 0, min_order_amount: 300 },
];

const DEFAULTS = {
  is_enabled: true,
  keys_per_card: 1,
  max_cards_per_customer_per_day: 3,
  budget_cap: 25000,
  validity_days: 14,
  allow_sharing: true,
};

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

function couponCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 8; i += 1) suffix += alphabet[crypto.randomInt(alphabet.length)];
  return `SCR-${suffix}`;
}

export function initScratchCouponTables(): void {
  initRewardsTables();
  db.exec(`
    CREATE TABLE IF NOT EXISTS scratch_coupon_settings (
      id TEXT PRIMARY KEY,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      keys_per_card INTEGER NOT NULL DEFAULT 1,
      max_cards_per_customer_per_day INTEGER NOT NULL DEFAULT 3,
      budget_cap REAL NOT NULL DEFAULT 25000,
      spent_budget REAL NOT NULL DEFAULT 0,
      validity_days INTEGER NOT NULL DEFAULT 14,
      allow_sharing INTEGER NOT NULL DEFAULT 1,
      prizes_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS scratch_coupon_cards (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      coupon_id TEXT,
      coupon_code TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'issued',
      keys_spent INTEGER NOT NULL DEFAULT 0,
      prize_name_ar TEXT NOT NULL DEFAULT '',
      discount_type TEXT NOT NULL DEFAULT 'fixed',
      discount_value REAL NOT NULL DEFAULT 0,
      max_discount REAL NOT NULL DEFAULT 0,
      min_order_amount REAL NOT NULL DEFAULT 0,
      estimated_cost REAL NOT NULL DEFAULT 0,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      scratched_at TEXT,
      expires_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_scratch_cards_cust
      ON scratch_coupon_cards(customer_id, issued_at DESC);
  `);
  const settingsCols = db.prepare(`PRAGMA table_info(scratch_coupon_settings)`).all() as Array<{ name: string }>;
  if (!settingsCols.some((c) => c.name === 'allow_sharing')) {
    db.exec(`ALTER TABLE scratch_coupon_settings ADD COLUMN allow_sharing INTEGER NOT NULL DEFAULT 1`);
  }
  // Expiring gift coupons: recorded against the winner's rewards, but the
  // code itself is shareable when admin allows it.

  const couponCols = db.prepare(`PRAGMA table_info(coupons)`).all() as Array<{ name: string }>;
  const colNames = new Set(couponCols.map((c) => c.name));
  if (!colNames.has('customer_id')) db.exec(`ALTER TABLE coupons ADD COLUMN customer_id TEXT`);
  if (!colNames.has('expires_at')) db.exec(`ALTER TABLE coupons ADD COLUMN expires_at TEXT`);
  if (!colNames.has('is_shareable')) db.exec(`ALTER TABLE coupons ADD COLUMN is_shareable INTEGER NOT NULL DEFAULT 0`);
  db.prepare(
    `INSERT OR IGNORE INTO scratch_coupon_settings
       (id, is_enabled, keys_per_card, max_cards_per_customer_per_day, budget_cap, validity_days, prizes_json)
     VALUES ('default', 1, ?, ?, ?, ?, ?)`
  ).run(
    DEFAULTS.keys_per_card,
    DEFAULTS.max_cards_per_customer_per_day,
    DEFAULTS.budget_cap,
    DEFAULTS.validity_days,
    JSON.stringify(DEFAULT_PRIZES)
  );
}

function sanitizePrizes(raw: unknown): ScratchPrizeTier[] {
  if (!Array.isArray(raw)) return [];
  const prizes: ScratchPrizeTier[] = [];
  for (const entry of raw.slice(0, 20)) {
    if (!entry || typeof entry !== 'object') continue;
    const p = entry as Record<string, unknown>;
    const discountType = p.discount_type === 'percentage' ? 'percentage' : 'fixed';
    const discountValue = Math.max(0, Number(p.discount_value || 0) || 0);
    if (discountValue <= 0) continue;
    if (discountType === 'percentage' && discountValue > 100) continue;
    const maxDiscount = Math.max(0, Number(p.max_discount || 0) || 0);
    prizes.push({
      name_ar: String(p.name_ar || '').trim().slice(0, 120) ||
        (discountType === 'percentage' ? `خصم ${discountValue}%` : `خصم ${discountValue} ج.م`),
      discount_type: discountType,
      discount_value: discountValue,
      max_discount: discountType === 'fixed' ? Math.max(maxDiscount, discountValue) : maxDiscount,
      weight: Math.max(0, Math.round(Number(p.weight || 0) || 0)),
      total_quantity: Math.max(0, Math.round(Number(p.total_quantity || 0) || 0)),
      min_order_amount: Math.max(0, Number(p.min_order_amount || 0) || 0),
    });
  }
  return prizes;
}

export function getScratchSettings(): ScratchSettings {
  initScratchCouponTables();
  const row = db.prepare('SELECT * FROM scratch_coupon_settings WHERE id = ?').get('default') as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    return { ...DEFAULTS, spent_budget: 0, prizes: DEFAULT_PRIZES.map((p) => ({ ...p })) };
  }
  let prizes: ScratchPrizeTier[] = [];
  try {
    prizes = sanitizePrizes(JSON.parse(String(row.prizes_json || '[]')));
  } catch {
    prizes = [];
  }
  if (prizes.length === 0) prizes = DEFAULT_PRIZES.map((p) => ({ ...p }));
  return {
    is_enabled: Number(row.is_enabled ?? 1) === 1,
    keys_per_card: Math.max(1, Math.round(Number(row.keys_per_card || DEFAULTS.keys_per_card))),
    max_cards_per_customer_per_day: Math.max(
      0,
      Math.round(Number(row.max_cards_per_customer_per_day ?? DEFAULTS.max_cards_per_customer_per_day))
    ),
    budget_cap: Math.max(0, Number(row.budget_cap ?? DEFAULTS.budget_cap) || 0),
    spent_budget: Math.max(0, Number(row.spent_budget || 0) || 0),
    validity_days: Math.max(1, Math.round(Number(row.validity_days || DEFAULTS.validity_days))),
    allow_sharing: Number(row.allow_sharing ?? 1) === 1,
    prizes,
  };
}

/** Estimated platform cost of a tier (worst case for percentage prizes). */
function tierCost(tier: ScratchPrizeTier): number {
  if (tier.discount_type === 'fixed') return tier.discount_value;
  return tier.max_discount > 0 ? tier.max_discount : tier.discount_value;
}

function cairoDayStartIso(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  // Cairo is UTC+2 year-round since 2023 DST abolition checks aside; the
  // daily limit only needs a stable local-day boundary, so compare the
  // Cairo calendar date of issued_at instead of an exact instant.
  return parts;
}

function cardsIssuedTodayCairo(customerId: string, now = new Date()): number {
  const today = cairoDayStartIso(now);
  const rows = db
    .prepare('SELECT issued_at FROM scratch_coupon_cards WHERE customer_id = ? ORDER BY issued_at DESC LIMIT 100')
    .all(customerId) as Array<{ issued_at: string }>;
  return rows.filter((r) => {
    const ts = Date.parse(r.issued_at.endsWith('Z') ? r.issued_at : `${r.issued_at.replace(' ', 'T')}Z`);
    return Number.isFinite(ts) && cairoDayStartIso(new Date(ts)) === today;
  }).length;
}

function tierIssuedCount(tier: ScratchPrizeTier): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM scratch_coupon_cards
        WHERE prize_name_ar = ? AND discount_type = ? AND discount_value = ?`
    )
    .get(tier.name_ar, tier.discount_type, tier.discount_value) as { c: number };
  return Number(row.c || 0);
}

/** Weighted draw honouring per-tier quantity caps and the budget cap. */
export function drawScratchPrize(
  settings: ScratchSettings,
  random: () => number = () => crypto.randomInt(1_000_000) / 1_000_000
): ScratchPrizeTier | null {
  const eligible = settings.prizes.filter((tier) => {
    if (tier.weight <= 0) return false;
    if (tier.total_quantity > 0 && tierIssuedCount(tier) >= tier.total_quantity) return false;
    if (settings.budget_cap > 0 && settings.spent_budget + tierCost(tier) > settings.budget_cap) return false;
    return true;
  });
  if (eligible.length === 0) return null;
  const totalWeight = eligible.reduce((s, t) => s + t.weight, 0);
  let roll = random() * totalWeight;
  for (const tier of eligible) {
    roll -= tier.weight;
    if (roll < 0) return tier;
  }
  return eligible[eligible.length - 1];
}

export interface ScratchCardPublic {
  id: string;
  status: string;
  keys_spent: number;
  issued_at: string;
  expires_at: string | null;
  prize: {
    name_ar: string;
    discount_type: string;
    discount_value: number;
    max_discount: number;
    min_order_amount: number;
    coupon_code: string;
    coupon_used: boolean;
    shareable: boolean;
    added_to_rewards: boolean;
  } | null;
}

function serializeCard(row: Record<string, unknown>): ScratchCardPublic {
  const scratched = row.status === 'scratched';
  let couponUsed = false;
  let shareable = false;
  if (scratched && row.coupon_id) {
    const c = db.prepare('SELECT used_count, is_shareable FROM coupons WHERE id = ?').get(String(row.coupon_id)) as
      | { used_count: number; is_shareable: number }
      | undefined;
    couponUsed = Number(c?.used_count || 0) > 0;
    shareable = Number(c?.is_shareable || 0) === 1;
  }
  return {
    id: String(row.id),
    status: String(row.status),
    keys_spent: Number(row.keys_spent || 0),
    issued_at: String(row.issued_at || ''),
    expires_at: row.expires_at ? String(row.expires_at) : null,
    // The prize and code stay hidden until the customer scratches.
    prize: scratched
      ? {
          name_ar: String(row.prize_name_ar || ''),
          discount_type: String(row.discount_type || 'fixed'),
          discount_value: Number(row.discount_value || 0),
          max_discount: Number(row.max_discount || 0),
          min_order_amount: Number(row.min_order_amount || 0),
          coupon_code: String(row.coupon_code || ''),
          coupon_used: couponUsed,
          shareable,
          added_to_rewards: true,
        }
      : null,
  };
}

function expireStaleCards(customerId?: string): void {
  initScratchCouponTables();
  const nowIso = new Date().toISOString();
  const rows = (
    customerId
      ? db
          .prepare(
            `SELECT id, coupon_id FROM scratch_coupon_cards
              WHERE customer_id = ? AND status IN ('issued', 'scratched')
                AND expires_at IS NOT NULL AND expires_at < ?`
          )
          .all(customerId, nowIso)
      : db
          .prepare(
            `SELECT id, coupon_id FROM scratch_coupon_cards
              WHERE status IN ('issued', 'scratched')
                AND expires_at IS NOT NULL AND expires_at < ? LIMIT 500`
          )
          .all(nowIso)
  ) as Array<{ id: string; coupon_id: string | null }>;
  for (const row of rows) {
    db.prepare(`UPDATE scratch_coupon_cards SET status = 'expired' WHERE id = ?`).run(row.id);
    if (row.coupon_id) db.prepare('UPDATE coupons SET is_active = 0 WHERE id = ?').run(row.coupon_id);
  }
}

/**
 * Issue a scratch card: deduct keys atomically, draw the prize server-side,
 * create the personal coupon inactive until reveal. Throws coded errors.
 */
export function issueScratchCard(customerId: string, now = new Date()): ScratchCardPublic {
  const settings = getScratchSettings();
  if (!settings.is_enabled) throw new Error('SCRATCH_DISABLED');
  if (!Boolean(getRewardsSettings().effectively_active)) throw new Error('REWARDS_DISABLED');
  if (
    settings.max_cards_per_customer_per_day > 0 &&
    cardsIssuedTodayCairo(customerId, now) >= settings.max_cards_per_customer_per_day
  ) {
    throw new Error('DAILY_LIMIT_REACHED');
  }

  let cardId = '';
  const tx = db.transaction(() => {
    // Re-check budget/tiers inside the transaction against fresh spend.
    const fresh = getScratchSettings();
    const tier = drawScratchPrize(fresh);
    if (!tier) throw new Error('NO_PRIZES_AVAILABLE');

    db.prepare(
      `INSERT OR IGNORE INTO customer_reward_accounts (customer_id) VALUES (?)`
    ).run(customerId);
    const deduct = db
      .prepare(
        `UPDATE customer_reward_accounts
            SET available_keys = available_keys - ?,
                keys_spent = keys_spent + ?,
                updated_at = datetime('now')
          WHERE customer_id = ? AND available_keys >= ?`
      )
      .run(fresh.keys_per_card, fresh.keys_per_card, customerId, fresh.keys_per_card);
    if (deduct.changes !== 1) throw new Error('INSUFFICIENT_KEYS');

    const cost = tierCost(tier);
    if (fresh.budget_cap > 0) {
      const budgetUpd = db
        .prepare(
          `UPDATE scratch_coupon_settings
              SET spent_budget = spent_budget + ?, updated_at = datetime('now')
            WHERE id = 'default' AND spent_budget + ? <= budget_cap`
        )
        .run(cost, cost);
      if (budgetUpd.changes !== 1) throw new Error('BUDGET_CAP_REACHED');
    } else {
      db.prepare(
        `UPDATE scratch_coupon_settings SET spent_budget = spent_budget + ?, updated_at = datetime('now') WHERE id = 'default'`
      ).run(cost);
    }

    const expiresAt = new Date(now.getTime() + fresh.validity_days * 24 * 3600_000).toISOString();
    const code = couponCode();
    const couponId = uid('cpn');
    db.prepare(
      `INSERT INTO coupons
         (id, code, applicable_services_json, discount_type, discount_value, max_discount,
          min_order_amount, funded_by, used_count, usage_limit_total, is_active, customer_id, expires_at, is_shareable)
       VALUES (?, ?, '[]', ?, ?, ?, ?, 'platform', 0, 1, 0, ?, ?, ?)`
    ).run(
      couponId,
      code,
      tier.discount_type,
      tier.discount_value,
      tier.max_discount,
      tier.min_order_amount,
      customerId,
      expiresAt,
      fresh.allow_sharing ? 1 : 0
    );

    cardId = uid('scratch');
    db.prepare(
      `INSERT INTO scratch_coupon_cards
         (id, customer_id, coupon_id, coupon_code, status, keys_spent, prize_name_ar,
          discount_type, discount_value, max_discount, min_order_amount, estimated_cost,
          issued_at, expires_at)
       VALUES (?, ?, ?, ?, 'issued', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      cardId,
      customerId,
      couponId,
      code,
      fresh.keys_per_card,
      tier.name_ar,
      tier.discount_type,
      tier.discount_value,
      tier.max_discount,
      tier.min_order_amount,
      cost,
      now.toISOString(),
      expiresAt
    );

    db.prepare(
      `INSERT INTO reward_key_ledger (id, customer_id, delta_keys, reason_type, note_ar)
       VALUES (?, ?, ?, 'scratch_coupon', ?)`
    ).run(uid('rwkl'), customerId, -fresh.keys_per_card, 'كوبون خدش من افتحها');
  });
  tx();

  const row = db.prepare('SELECT * FROM scratch_coupon_cards WHERE id = ?').get(cardId) as Record<string, unknown>;
  return serializeCard(row);
}

/** Reveal after scratching: activates the personal coupon. Idempotent. */
export function revealScratchCard(customerId: string, cardId: string): ScratchCardPublic {
  initScratchCouponTables();
  expireStaleCards(customerId);
  const row = db
    .prepare('SELECT * FROM scratch_coupon_cards WHERE id = ? AND customer_id = ?')
    .get(cardId, customerId) as Record<string, unknown> | undefined;
  if (!row) throw new Error('CARD_NOT_FOUND');
  if (row.status === 'expired') throw new Error('CARD_EXPIRED');
  if (row.status === 'issued') {
    const tx = db.transaction(() => {
      const upd = db
        .prepare(
          `UPDATE scratch_coupon_cards SET status = 'scratched', scratched_at = datetime('now')
            WHERE id = ? AND customer_id = ? AND status = 'issued'`
        )
        .run(cardId, customerId);
      if (upd.changes === 1 && row.coupon_id) {
        db.prepare('UPDATE coupons SET is_active = 1 WHERE id = ?').run(String(row.coupon_id));
      }
    });
    tx();
  }
  const fresh = db.prepare('SELECT * FROM scratch_coupon_cards WHERE id = ?').get(cardId) as Record<string, unknown>;
  return serializeCard(fresh);
}

export function listScratchCards(customerId: string): ScratchCardPublic[] {
  expireStaleCards(customerId);
  const rows = db
    .prepare('SELECT * FROM scratch_coupon_cards WHERE customer_id = ? ORDER BY issued_at DESC LIMIT 50')
    .all(customerId) as Array<Record<string, unknown>>;
  return rows.map(serializeCard);
}

function availableKeysOf(customerId: string): number {
  initRewardsTables();
  db.prepare('INSERT OR IGNORE INTO customer_reward_accounts (customer_id) VALUES (?)').run(customerId);
  const row = db
    .prepare('SELECT available_keys FROM customer_reward_accounts WHERE customer_id = ?')
    .get(customerId) as { available_keys: number } | undefined;
  return Number(row?.available_keys || 0);
}

/**
 * Checkout guard for personal/expiring coupons. Returns an Arabic error
 * message, or null when the coupon may be used by this customer.
 */
export function personalCouponError(
  coupon: Record<string, unknown>,
  customerId: string | null
): string | null {
  const expiresAt = coupon.expires_at ? String(coupon.expires_at) : '';
  if (expiresAt && Date.parse(expiresAt) < Date.now()) {
    return 'انتهت صلاحية كود الخصم';
  }
  const ownerId = coupon.customer_id ? String(coupon.customer_id) : '';
  // Shareable gift code: the winner may use it or give it to a friend; any
  // signed-in customer may redeem it, once only (usage limit at checkout).
  if (Number(coupon.is_shareable || 0) === 1) {
    if (!customerId) return 'سجل دخولك عشان تستخدم كود الهدية';
    return null;
  }
  if (ownerId && ownerId !== String(customerId || '')) {
    return 'كود الخصم ده مخصص لحساب تاني';
  }
  return null;
}

function customerIdFromRequest(req: Request): string | null {
  const auth = req.auth as AuthContext | undefined;
  if (auth?.role === 'customer' && auth.id) return String(auth.id);
  return null;
}

const ERROR_MESSAGES: Record<string, { status: number; error: string }> = {
  SCRATCH_DISABLED: { status: 403, error: 'كوبون الخدش متوقف حاليًا' },
  REWARDS_DISABLED: { status: 403, error: 'نظام المكافآت متوقف حاليًا' },
  DAILY_LIMIT_REACHED: { status: 400, error: 'وصلت للحد اليومي لكوبونات الخدش، جرّب بكرة' },
  NO_PRIZES_AVAILABLE: { status: 409, error: 'جوائز كوبون الخدش خلصت مؤقتًا، حاول مرة أخرى لاحقًا' },
  BUDGET_CAP_REACHED: { status: 409, error: 'جوائز كوبون الخدش خلصت مؤقتًا، حاول مرة أخرى لاحقًا' },
  INSUFFICIENT_KEYS: { status: 400, error: 'مفاتيحك مش كفاية لكوبون الخدش' },
  CARD_NOT_FOUND: { status: 404, error: 'الكوبون ده مش موجود في حسابك' },
  CARD_EXPIRED: { status: 400, error: 'انتهت صلاحية الكوبون ده' },
};

function sendCodedError(res: Response, err: unknown): Response {
  const code = err instanceof Error ? err.message : '';
  const mapped = ERROR_MESSAGES[code];
  if (mapped) return res.status(mapped.status).json({ error: mapped.error, code });
  return res.status(500).json({ error: 'تعذر تنفيذ العملية حاليًا، يرجى المحاولة مرة أخرى' });
}

export function registerScratchCouponRoutes(app: Express): void {
  initScratchCouponTables();

  // Customer: scratch section state inside «افتحها».
  app.get('/api/rewards/scratch/me', requireAuth, (req: Request, res: Response) => {
    const customerId = customerIdFromRequest(req);
    if (!customerId) return res.status(403).json({ error: 'للعملاء فقط' });
    const settings = getScratchSettings();
    const rewardsActive = Boolean(getRewardsSettings().effectively_active);
    return res.json({
      ok: true,
      enabled: settings.is_enabled && rewardsActive,
      keys_per_card: settings.keys_per_card,
      max_cards_per_customer_per_day: settings.max_cards_per_customer_per_day,
      cards_today: cardsIssuedTodayCairo(customerId),
      validity_days: settings.validity_days,
      allow_sharing: settings.allow_sharing,
      available_keys: availableKeysOf(customerId),
      possible_prizes: settings.prizes
        .filter((p) => p.weight > 0)
        .map((p) => ({
          name_ar: p.name_ar,
          discount_type: p.discount_type,
          discount_value: p.discount_value,
          min_order_amount: p.min_order_amount,
        })),
      cards: listScratchCards(customerId),
    });
  });

  // Customer: spend keys, get a card to scratch (prize stays hidden).
  app.post('/api/rewards/scratch/issue', requireAuth, (req: Request, res: Response) => {
    const customerId = customerIdFromRequest(req);
    if (!customerId) return res.status(403).json({ error: 'للعملاء فقط' });
    try {
      const card = issueScratchCard(customerId);
      return res.status(201).json({ ok: true, card, available_keys: availableKeysOf(customerId) });
    } catch (err) {
      return sendCodedError(res, err);
    }
  });

  // Customer: finished scratching — reveal the prize and activate coupon.
  app.post('/api/rewards/scratch/:cardId/reveal', requireAuth, (req: Request, res: Response) => {
    const customerId = customerIdFromRequest(req);
    if (!customerId) return res.status(403).json({ error: 'للعملاء فقط' });
    try {
      const card = revealScratchCard(customerId, String(req.params.cardId || ''));
      return res.json({ ok: true, card, available_keys: availableKeysOf(customerId) });
    } catch (err) {
      return sendCodedError(res, err);
    }
  });

  // Admin: settings, prize tiers, stats, cards log.
  app.get(
    '/api/admin/scratch-coupons',
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    (_req: Request, res: Response) => {
      expireStaleCards();
      const settings = getScratchSettings();
      const stats = db
        .prepare(
          `SELECT COUNT(*) AS cards,
                  SUM(CASE WHEN status = 'issued' THEN 1 ELSE 0 END) AS issued,
                  SUM(CASE WHEN status = 'scratched' THEN 1 ELSE 0 END) AS scratched,
                  SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) AS expired,
                  COALESCE(SUM(keys_spent), 0) AS keys_spent,
                  COALESCE(SUM(estimated_cost), 0) AS estimated_cost
             FROM scratch_coupon_cards`
        )
        .get() as Record<string, number | null>;
      const usedRow = db
        .prepare(
          `SELECT COUNT(*) AS c FROM scratch_coupon_cards sc
             JOIN coupons c ON c.id = sc.coupon_id WHERE c.used_count > 0`
        )
        .get() as { c: number };
      const log = db
        .prepare(
          `SELECT sc.id, sc.status, sc.keys_spent, sc.prize_name_ar, sc.discount_value,
                  sc.estimated_cost, sc.issued_at, sc.scratched_at, sc.expires_at,
                  c.full_name AS customer_name
             FROM scratch_coupon_cards sc LEFT JOIN customers c ON c.id = sc.customer_id
            ORDER BY sc.issued_at DESC LIMIT 200`
        )
        .all() as Array<Record<string, unknown>>;
      return res.json({
        ok: true,
        settings,
        stats: {
          cards: Number(stats.cards || 0),
          issued: Number(stats.issued || 0),
          scratched: Number(stats.scratched || 0),
          expired: Number(stats.expired || 0),
          coupons_used: Number(usedRow.c || 0),
          keys_spent: Number(stats.keys_spent || 0),
          estimated_cost: Number(stats.estimated_cost || 0),
          spent_budget: settings.spent_budget,
          budget_cap: settings.budget_cap,
        },
        log,
      });
    }
  );

  app.put(
    '/api/admin/scratch-coupons/settings',
    requireAuth,
    requirePermission('coupons.manage'),
    (req: Request, res: Response) => {
      const cur = getScratchSettings();
      const num = (v: unknown, fallback: number, min: number, max: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
      };
      const prizes =
        req.body?.prizes !== undefined ? sanitizePrizes(req.body.prizes) : cur.prizes;
      if (prizes.length === 0) {
        return res.status(400).json({ error: 'لازم جائزة واحدة على الأقل بقيمة أكبر من صفر' });
      }
      const next = {
        is_enabled: typeof req.body?.is_enabled === 'boolean' ? req.body.is_enabled : cur.is_enabled,
        keys_per_card: Math.round(num(req.body?.keys_per_card, cur.keys_per_card, 1, 100)),
        max_cards_per_customer_per_day: Math.round(
          num(req.body?.max_cards_per_customer_per_day, cur.max_cards_per_customer_per_day, 0, 100)
        ),
        budget_cap: num(req.body?.budget_cap, cur.budget_cap, 0, 100_000_000),
        validity_days: Math.round(num(req.body?.validity_days, cur.validity_days, 1, 365)),
        allow_sharing: typeof req.body?.allow_sharing === 'boolean' ? req.body.allow_sharing : cur.allow_sharing,
      };
      db.prepare(
        `UPDATE scratch_coupon_settings
            SET is_enabled = ?, keys_per_card = ?, max_cards_per_customer_per_day = ?,
                budget_cap = ?, validity_days = ?, allow_sharing = ?, prizes_json = ?, updated_at = datetime('now')
          WHERE id = 'default'`
      ).run(
        next.is_enabled ? 1 : 0,
        next.keys_per_card,
        next.max_cards_per_customer_per_day,
        next.budget_cap,
        next.validity_days,
        next.allow_sharing ? 1 : 0,
        JSON.stringify(prizes)
      );
      return res.json({ ok: true, settings: getScratchSettings() });
    }
  );
}
