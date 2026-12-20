import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import { db } from './db.ts';
import { ALL_ADMIN_ROLES, requireAuth, requireRole, type AuthContext } from './auth.ts';
import type { RewardsPushDispatcher } from './rewardsSystem.ts';

/**
 * «السلة المتروكة»
 * The customer cart is synced to the server (and kept on the phone), so it
 * survives closing the app. If the cart sits untouched:
 *   - after reminder1_hours (default 2h): push reminder, deep-links to cart
 *   - after reminder2_hours (default 48h): second push reminder
 *   - after discount_days (default 10d): if the cart subtotal is above
 *     discount_min_subtotal (default 300 EGP), a one-time platform-funded
 *     discount (default 10 EGP) is offered by push and applied automatically
 *     at checkout. The discount is granted once per abandoned cart and is
 *     redeemed exactly once inside the order transaction.
 * Any real change to the cart restarts the timers (re-syncing the same cart
 * after reopening the app does not). All timings/amounts are admin-editable.
 */

export interface AbandonedCartSettings {
  is_enabled: boolean;
  reminder1_hours: number;
  reminder2_hours: number;
  discount_days: number;
  discount_amount: number;
  discount_min_subtotal: number;
}

const DEFAULTS: AbandonedCartSettings = {
  is_enabled: true,
  reminder1_hours: 2,
  reminder2_hours: 48,
  discount_days: 10,
  discount_amount: 10,
  discount_min_subtotal: 300,
};

export interface CartItemSnapshot {
  cart_key: string;
  product_id: string;
  merchant_id: string;
  name_ar: string;
  quantity: number;
  unit_price: number;
  product?: Record<string, unknown> | null;
}

export function initAbandonedCartTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS abandoned_cart_settings (
      id TEXT PRIMARY KEY,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      reminder1_hours REAL NOT NULL DEFAULT 2,
      reminder2_hours REAL NOT NULL DEFAULT 48,
      discount_days REAL NOT NULL DEFAULT 10,
      discount_amount REAL NOT NULL DEFAULT 10,
      discount_min_subtotal REAL NOT NULL DEFAULT 300,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS customer_carts (
      customer_id TEXT PRIMARY KEY,
      items_json TEXT NOT NULL DEFAULT '[]',
      fingerprint TEXT NOT NULL DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0,
      item_count INTEGER NOT NULL DEFAULT 0,
      stage INTEGER NOT NULL DEFAULT 0,
      discount_status TEXT NOT NULL DEFAULT 'none',
      discount_amount REAL NOT NULL DEFAULT 0,
      discount_offered_at TEXT,
      discount_redeemed_order_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_customer_carts_updated
      ON customer_carts(updated_at);
  `);
  db.prepare(
    `INSERT OR IGNORE INTO abandoned_cart_settings
       (id, is_enabled, reminder1_hours, reminder2_hours, discount_days, discount_amount, discount_min_subtotal)
     VALUES ('default', 1, ?, ?, ?, ?, ?)`
  ).run(
    DEFAULTS.reminder1_hours,
    DEFAULTS.reminder2_hours,
    DEFAULTS.discount_days,
    DEFAULTS.discount_amount,
    DEFAULTS.discount_min_subtotal
  );
}

export function getAbandonedCartSettings(): AbandonedCartSettings {
  initAbandonedCartTables();
  const row = db.prepare('SELECT * FROM abandoned_cart_settings WHERE id = ?').get('default') as
    | Record<string, unknown>
    | undefined;
  if (!row) return { ...DEFAULTS };
  const num = (v: unknown, fallback: number, min: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, n) : fallback;
  };
  return {
    is_enabled: Number(row.is_enabled ?? 1) === 1,
    reminder1_hours: num(row.reminder1_hours, DEFAULTS.reminder1_hours, 0.01),
    reminder2_hours: num(row.reminder2_hours, DEFAULTS.reminder2_hours, 0.01),
    discount_days: num(row.discount_days, DEFAULTS.discount_days, 0.01),
    discount_amount: num(row.discount_amount, DEFAULTS.discount_amount, 0),
    discount_min_subtotal: num(row.discount_min_subtotal, DEFAULTS.discount_min_subtotal, 0),
  };
}

function sanitizeItems(raw: unknown): CartItemSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const items: CartItemSnapshot[] = [];
  for (const entry of raw.slice(0, 200)) {
    if (!entry || typeof entry !== 'object') continue;
    const it = entry as Record<string, unknown>;
    const productId = String(it.product_id || it.id || '').trim();
    const cartKey = String(it.cart_key || productId).trim();
    const quantity = Math.min(999, Math.max(0, Math.round(Number(it.quantity || 0))));
    if (!cartKey || quantity <= 0) continue;
    const product =
      it.product && typeof it.product === 'object'
        ? (it.product as Record<string, unknown>)
        : null;
    items.push({
      cart_key: cartKey.slice(0, 300),
      product_id: productId.slice(0, 200),
      merchant_id: String(it.merchant_id || product?.merchant_id || '').trim().slice(0, 200),
      name_ar: String(it.name_ar || product?.name_ar || '').trim().slice(0, 300),
      quantity,
      unit_price: Math.max(0, Number(it.unit_price || 0) || 0),
      product,
    });
  }
  return items;
}

function fingerprintOf(items: CartItemSnapshot[]): string {
  const canonical = items
    .map((it) => `${it.cart_key}:${it.quantity}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

interface CartRow {
  customer_id: string;
  items_json: string;
  fingerprint: string;
  subtotal: number;
  item_count: number;
  stage: number;
  discount_status: string;
  discount_amount: number;
  discount_offered_at: string | null;
  discount_redeemed_order_id: string | null;
  updated_at: string;
}

function getCartRow(customerId: string): CartRow | undefined {
  initAbandonedCartTables();
  return db.prepare('SELECT * FROM customer_carts WHERE customer_id = ?').get(customerId) as
    | CartRow
    | undefined;
}

/**
 * Sync the customer's cart. Re-syncing the identical cart (app reopened,
 * restore) keeps the abandonment clock and stage untouched; a real change
 * restarts the timers. An offered discount stays offered until redeemed.
 */
export function syncCustomerCart(params: {
  customerId: string;
  items: unknown;
  now?: Date;
}): { subtotal: number; item_count: number; discount_status: string; discount_amount: number } {
  initAbandonedCartTables();
  const now = params.now ?? new Date();
  const items = sanitizeItems(params.items);
  const subtotal = Number(items.reduce((s, it) => s + it.unit_price * it.quantity, 0).toFixed(2));
  const itemCount = items.reduce((s, it) => s + it.quantity, 0);
  const fingerprint = fingerprintOf(items);
  const existing = getCartRow(params.customerId);

  if (existing && existing.fingerprint === fingerprint) {
    return {
      subtotal: Number(existing.subtotal || 0),
      item_count: Number(existing.item_count || 0),
      discount_status: existing.discount_status,
      discount_amount: Number(existing.discount_amount || 0),
    };
  }

  const keepOffer = existing?.discount_status === 'offered';
  db.prepare(
    `INSERT INTO customer_carts
       (customer_id, items_json, fingerprint, subtotal, item_count, stage,
        discount_status, discount_amount, discount_offered_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
     ON CONFLICT(customer_id) DO UPDATE SET
       items_json = excluded.items_json,
       fingerprint = excluded.fingerprint,
       subtotal = excluded.subtotal,
       item_count = excluded.item_count,
       stage = 0,
       discount_status = excluded.discount_status,
       discount_amount = excluded.discount_amount,
       discount_offered_at = excluded.discount_offered_at,
       updated_at = excluded.updated_at`
  ).run(
    params.customerId,
    JSON.stringify(items),
    fingerprint,
    subtotal,
    itemCount,
    keepOffer ? 'offered' : 'none',
    keepOffer ? Number(existing?.discount_amount || 0) : 0,
    keepOffer ? existing?.discount_offered_at : null,
    now.toISOString()
  );
  return {
    subtotal,
    item_count: itemCount,
    discount_status: keepOffer ? 'offered' : 'none',
    discount_amount: keepOffer ? Number(existing?.discount_amount || 0) : 0,
  };
}

export function getCustomerCart(customerId: string): {
  items: CartItemSnapshot[];
  subtotal: number;
  discount_status: string;
  discount_amount: number;
} {
  const row = getCartRow(customerId);
  if (!row) return { items: [], subtotal: 0, discount_status: 'none', discount_amount: 0 };
  let items: CartItemSnapshot[] = [];
  try {
    items = sanitizeItems(JSON.parse(row.items_json || '[]'));
  } catch {
    items = [];
  }
  return {
    items,
    subtotal: Number(row.subtotal || 0),
    discount_status: row.discount_status,
    discount_amount: Number(row.discount_amount || 0),
  };
}

function itemsSummaryAr(items: CartItemSnapshot[]): string {
  const names = items.map((it) => it.name_ar).filter(Boolean);
  if (names.length === 0) return 'حاجات في السلة';
  const shown = names.slice(0, 3).join('، ');
  return names.length > 3 ? `${shown} وحاجات تانية` : shown;
}

/**
 * Periodic scan: send reminder 1, reminder 2, then offer the one-time
 * discount. Each stage fires at most once per untouched cart.
 */
export function scanAbandonedCarts(push: RewardsPushDispatcher, now = new Date()): number {
  const settings = getAbandonedCartSettings();
  if (!settings.is_enabled) return 0;
  const rows = db
    .prepare(
      `SELECT * FROM customer_carts
        WHERE item_count > 0 AND stage < 3
        ORDER BY updated_at ASC LIMIT 500`
    )
    .all() as CartRow[];

  let sent = 0;
  for (const row of rows) {
    const updatedMs = Date.parse(row.updated_at);
    if (!Number.isFinite(updatedMs)) continue;
    const ageHours = (now.getTime() - updatedMs) / 3600_000;
    let items: CartItemSnapshot[] = [];
    try {
      items = sanitizeItems(JSON.parse(row.items_json || '[]'));
    } catch {
      items = [];
    }
    if (items.length === 0) continue;
    const summary = itemsSummaryAr(items);
    const subtotal = Number(row.subtotal || 0);

    if (row.stage < 1 && ageHours >= settings.reminder1_hours) {
      const upd = db
        .prepare('UPDATE customer_carts SET stage = 1 WHERE customer_id = ? AND stage = 0 AND fingerprint = ?')
        .run(row.customer_id, row.fingerprint);
      if (Number(upd.changes) !== 1) continue;
      push.enqueueSystemPushNotification({
        targetApp: 'customer',
        recipientId: row.customer_id,
        category: 'promo',
        titleAr: 'سلتك مستنياك في اطلبها 🛒',
        bodyAr: `انت سايب ${summary} في السلة بإجمالي ${subtotal} ج.م. حابب تكمل عملية الشراء؟`,
        deepLink: 'cart',
        sentBy: 'abandoned_cart',
      });
      sent += 1;
      continue;
    }

    if (row.stage < 2 && ageHours >= settings.reminder2_hours) {
      const upd = db
        .prepare('UPDATE customer_carts SET stage = 2 WHERE customer_id = ? AND stage = 1 AND fingerprint = ?')
        .run(row.customer_id, row.fingerprint);
      if (Number(upd.changes) !== 1) continue;
      push.enqueueSystemPushNotification({
        targetApp: 'customer',
        recipientId: row.customer_id,
        category: 'promo',
        titleAr: 'لسه سلتك زي ما هي 🛒',
        bodyAr: `${summary} لسه في سلتك بإجمالي ${subtotal} ج.م. كمّل طلبك من اطلبها وخلّي الباقي علينا.`,
        deepLink: 'cart',
        sentBy: 'abandoned_cart',
      });
      sent += 1;
      continue;
    }

    if (row.stage < 3 && ageHours >= settings.discount_days * 24) {
      const eligible =
        subtotal > settings.discount_min_subtotal && settings.discount_amount > 0;
      const upd = db
        .prepare(
          `UPDATE customer_carts
              SET stage = 3,
                  discount_status = ?,
                  discount_amount = ?,
                  discount_offered_at = ?
            WHERE customer_id = ? AND stage = 2 AND fingerprint = ?`
        )
        .run(
          eligible ? 'offered' : row.discount_status,
          eligible ? settings.discount_amount : Number(row.discount_amount || 0),
          eligible ? now.toISOString() : row.discount_offered_at,
          row.customer_id,
          row.fingerprint
        );
      if (Number(upd.changes) !== 1) continue;
      if (eligible) {
        const after = Math.max(0, Number((subtotal - settings.discount_amount).toFixed(2)));
        push.enqueueSystemPushNotification({
          targetApp: 'customer',
          recipientId: row.customer_id,
          category: 'promo',
          titleAr: `خصم ${settings.discount_amount} ج.م على سلتك 🎁`,
          bodyAr: `طلبك اللي في السلة بقى ${after} ج.م بدل ${subtotal} ج.م. افتح السلة وكمّل الشراء والخصم هيتطبق لوحده.`,
          deepLink: 'cart',
          sentBy: 'abandoned_cart',
        });
        sent += 1;
      }
    }
  }
  return sent;
}

/**
 * Discount available at checkout for this customer, or 0. Requires the
 * discount to have been offered and the order subtotal to stay above the
 * admin threshold.
 */
export function peekAbandonedCartDiscount(customerId: string | null, subtotal: number): number {
  if (!customerId) return 0;
  const settings = getAbandonedCartSettings();
  if (!settings.is_enabled) return 0;
  const row = getCartRow(customerId);
  if (!row || row.discount_status !== 'offered') return 0;
  if (subtotal <= settings.discount_min_subtotal) return 0;
  return Math.max(0, Number(row.discount_amount || 0));
}

/**
 * Redeem the offered discount exactly once and clear the saved cart.
 * Must be called inside the order-insert transaction.
 */
export function redeemAbandonedCartDiscountInTx(customerId: string, orderId: string): boolean {
  const upd = db
    .prepare(
      `UPDATE customer_carts
          SET discount_status = 'redeemed',
              discount_redeemed_order_id = ?,
              items_json = '[]',
              fingerprint = ?,
              subtotal = 0,
              item_count = 0,
              stage = 0,
              updated_at = datetime('now')
        WHERE customer_id = ? AND discount_status = 'offered'`
    )
    .run(orderId, fingerprintOf([]), customerId);
  return Number(upd.changes) === 1;
}

/** Clear the saved cart after a successful order (no discount involved). */
export function clearCustomerCartInTx(customerId: string | null): void {
  if (!customerId) return;
  initAbandonedCartTables();
  db.prepare(
    `UPDATE customer_carts
        SET items_json = '[]', fingerprint = ?, subtotal = 0, item_count = 0, stage = 0,
            discount_status = CASE WHEN discount_status = 'offered' THEN 'offered' ELSE 'none' END,
            updated_at = datetime('now')
      WHERE customer_id = ?`
  ).run(fingerprintOf([]), customerId);
}

function customerIdFromRequest(req: Request): string | null {
  const auth = req.auth as AuthContext | undefined;
  if (auth?.role === 'customer' && auth.id) return String(auth.id);
  return null;
}

export function registerAbandonedCartRoutes(app: Express, deps: RewardsPushDispatcher): void {
  initAbandonedCartTables();

  const timer = setInterval(() => {
    try {
      scanAbandonedCarts(deps);
    } catch (err) {
      console.error('[abandoned-cart] scan failed', err);
    }
  }, 5 * 60_000);
  if (typeof timer.unref === 'function') timer.unref();

  // Customer: fetch saved cart (restore after reopening / new device).
  app.get('/api/customer/cart', requireAuth, (req: Request, res: Response) => {
    const customerId = customerIdFromRequest(req);
    if (!customerId) return res.status(403).json({ error: 'للعملاء فقط' });
    const cart = getCustomerCart(customerId);
    return res.json({ ok: true, ...cart });
  });

  // Customer: sync cart on every change.
  app.put('/api/customer/cart', requireAuth, (req: Request, res: Response) => {
    const customerId = customerIdFromRequest(req);
    if (!customerId) return res.status(403).json({ error: 'للعملاء فقط' });
    const result = syncCustomerCart({ customerId, items: req.body?.items });
    return res.json({ ok: true, ...result });
  });

  // Admin: settings + stats + saved carts log.
  app.get('/api/admin/abandoned-cart', requireAuth, requireRole(...ALL_ADMIN_ROLES), (_req: Request, res: Response) => {
    const settings = getAbandonedCartSettings();
    const stats = db
      .prepare(
        `SELECT COUNT(*) AS carts,
                SUM(CASE WHEN item_count > 0 THEN 1 ELSE 0 END) AS active_carts,
                SUM(CASE WHEN stage >= 1 THEN 1 ELSE 0 END) AS reminder1_sent,
                SUM(CASE WHEN stage >= 2 THEN 1 ELSE 0 END) AS reminder2_sent,
                SUM(CASE WHEN discount_status = 'offered' THEN 1 ELSE 0 END) AS discounts_offered,
                SUM(CASE WHEN discount_status = 'redeemed' THEN 1 ELSE 0 END) AS discounts_redeemed
           FROM customer_carts`
      )
      .get() as Record<string, number | null>;
    const log = db
      .prepare(
        `SELECT cc.customer_id, cc.subtotal, cc.item_count, cc.stage,
                cc.discount_status, cc.discount_amount, cc.updated_at,
                c.full_name AS customer_name, c.phone AS customer_phone
           FROM customer_carts cc LEFT JOIN customers c ON c.id = cc.customer_id
          WHERE cc.item_count > 0 OR cc.discount_status IN ('offered', 'redeemed')
          ORDER BY cc.updated_at DESC LIMIT 200`
      )
      .all() as Array<Record<string, unknown>>;
    return res.json({
      ok: true,
      settings,
      stats: {
        carts: Number(stats.carts || 0),
        active_carts: Number(stats.active_carts || 0),
        reminder1_sent: Number(stats.reminder1_sent || 0),
        reminder2_sent: Number(stats.reminder2_sent || 0),
        discounts_offered: Number(stats.discounts_offered || 0),
        discounts_redeemed: Number(stats.discounts_redeemed || 0),
      },
      log,
    });
  });

  app.put('/api/admin/abandoned-cart/settings', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    const cur = getAbandonedCartSettings();
    const num = (v: unknown, fallback: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const next: AbandonedCartSettings = {
      is_enabled: typeof req.body?.is_enabled === 'boolean' ? req.body.is_enabled : cur.is_enabled,
      reminder1_hours: num(req.body?.reminder1_hours, cur.reminder1_hours, 0.01, 24 * 30),
      reminder2_hours: num(req.body?.reminder2_hours, cur.reminder2_hours, 0.01, 24 * 60),
      discount_days: num(req.body?.discount_days, cur.discount_days, 0.01, 365),
      discount_amount: num(req.body?.discount_amount, cur.discount_amount, 0, 100000),
      discount_min_subtotal: num(req.body?.discount_min_subtotal, cur.discount_min_subtotal, 0, 1000000),
    };
    db.prepare(
      `UPDATE abandoned_cart_settings
          SET is_enabled = ?, reminder1_hours = ?, reminder2_hours = ?, discount_days = ?,
              discount_amount = ?, discount_min_subtotal = ?, updated_at = datetime('now')
        WHERE id = 'default'`
    ).run(
      next.is_enabled ? 1 : 0,
      next.reminder1_hours,
      next.reminder2_hours,
      next.discount_days,
      next.discount_amount,
      next.discount_min_subtotal
    );
    return res.json({ ok: true, settings: getAbandonedCartSettings() });
  });
}
