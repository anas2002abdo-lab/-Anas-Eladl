import type { Express, Request, Response } from 'express';
import { db, uid } from './db.ts';
import {
  ALL_ADMIN_ROLES,
  requireAuth,
  requireOwnership,
  requirePermission,
  requireRole,
} from './auth.ts';
import type { PushChannelId } from './pushService.ts';
import { getCommissionSettings } from './commissionSystem.ts';

export const ZERO_WALLET_BLOCK_MSG_AR =
  'وصل رصيد محفظتك إلى 0 ج.م وتم إيقاف استقبال الطلبات مؤقتاً. اشحن عبر فودافون كاش أو إنستاباي وأرسل صورة التحويل والمبلغ في «شات شحن المحفظة» لإعادة التفعيل فوراً.';

export interface CaptainWalletDeps {
  postDoubleEntryLedger: (params: {
    idempotency_base: string;
    reference_type: string;
    reference_id: string;
    description_ar: string;
    debit_account_code: string;
    debit_account_type: string;
    credit_account_code: string;
    credit_account_type: string;
    amount: number;
  }) => { duplicate: boolean; group_id?: string; groupId?: string };
  recordAuditLog: (params: {
    actor_name?: string;
    actor_role?: string;
    action: string;
    entity_type: string;
    entity_id: string;
    reason?: string;
    details: string;
  }) => void;
  broadcastToRooms: (rooms: string[], payload: Record<string, unknown>) => void;
  enqueueSystemPushNotification: (params: {
    targetApp: 'customer' | 'merchant' | 'captain' | 'admin';
    targetZone?: string;
    recipientId?: string | null;
    category?: 'alert' | 'compliance' | 'operational' | 'promo';
    titleAr: string;
    bodyAr: string;
    deepLink?: string;
    orderId?: string | null;
    status?: string;
    channelId?: PushChannelId;
    sentBy?: string;
    extraData?: Record<string, string>;
  }) => void;
  getPaymentSettingsRow: () => Record<string, unknown>;
}

let _deps: CaptainWalletDeps | null = null;

export function setCaptainWalletDeps(deps: CaptainWalletDeps): void {
  _deps = deps;
}

export function initCaptainWalletTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS captain_wallet_chat_messages (
      id TEXT PRIMARY KEY,
      captain_id TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      sender_id TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      claimed_amount REAL NOT NULL DEFAULT 0,
      receipt_image_url TEXT NOT NULL DEFAULT '',
      topup_status TEXT NOT NULL DEFAULT 'none',
      credited_amount REAL NOT NULL DEFAULT 0,
      reviewed_by_id TEXT,
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      is_read_by_admin INTEGER NOT NULL DEFAULT 0,
      is_read_by_captain INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_cap_wallet_chat_cap_created
      ON captain_wallet_chat_messages(captain_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_cap_wallet_chat_status
      ON captain_wallet_chat_messages(topup_status, is_read_by_admin);

    CREATE TABLE IF NOT EXISTS captain_wallet_transactions (
      id TEXT PRIMARY KEY,
      captain_id TEXT NOT NULL,
      wallet_id TEXT NOT NULL,
      tx_type TEXT NOT NULL,
      direction TEXT NOT NULL,
      amount REAL NOT NULL,
      requested_amount REAL NOT NULL DEFAULT 0,
      balance_before REAL NOT NULL,
      balance_after REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT '',
      reference_type TEXT NOT NULL DEFAULT '',
      reference_id TEXT NOT NULL DEFAULT '',
      reference_number TEXT NOT NULL DEFAULT '',
      note_ar TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT UNIQUE NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_cap_wallet_tx_cap_created
      ON captain_wallet_transactions(captain_id, created_at DESC);
  `);
  try {
    db.exec('ALTER TABLE deliveries ADD COLUMN delivered_at TEXT');
  } catch {
    // column already exists
  }
}

/**
 * Returns the current Egypt (Africa/Cairo) calendar date and the exact UTC SQLite
 * timestamp of today's 00:00:00 Cairo midnight so daily orders & daily earnings
 * automatically reset to 0 the moment the clock passes 12:00 AM.
 */
export function getCairoDayWindow(): { cairoDate: string; startUtcSql: string } {
  const now = new Date();
  const cairoDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const tzParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    timeZoneName: 'shortOffset',
  }).formatToParts(now);
  const offsetStr = tzParts.find((p) => p.type === 'timeZoneName')?.value || 'GMT+2';
  const m = offsetStr.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/i);
  let offsetMinutes = 120;
  if (m) {
    const sign = m[1] === '-' ? -1 : 1;
    offsetMinutes = sign * (Number(m[2]) * 60 + Number(m[3] || 0));
  }
  const [y, mo, d] = cairoDate.split('-').map(Number);
  const utcMs = Date.UTC(y, mo - 1, d, 0, 0, 0) - offsetMinutes * 60_000;
  const startUtcSql = new Date(utcMs).toISOString().replace('T', ' ').slice(0, 19);
  return { cairoDate, startUtcSql };
}

export interface CaptainDailyStats {
  today_date_cairo: string;
  today_orders_count: number;
  today_earnings: number;
  open_orders_count: number;
  rating_count: number;
}

export function getCaptainDailyStats(captainId: string): CaptainDailyStats {
  const { cairoDate, startUtcSql } = getCairoDayWindow();
  if (!captainId) {
    return {
      today_date_cairo: cairoDate,
      today_orders_count: 0,
      today_earnings: 0,
      open_orders_count: 0,
      rating_count: 0,
    };
  }

  const comm = getCommissionSettings();
  const capCommPct = Math.max(0, Math.min(100, Number(comm.captain_delivery_commission_pct || 0)));
  const ridesCommPct = Math.max(0, Math.min(100, Number(comm.rides_commission_pct || 0)));
  const parcelsCommPct = Math.max(0, Math.min(100, Number(comm.parcels_commission_pct || 0)));
  const cargoCommPct = Math.max(0, Math.min(100, Number(comm.cargo_commission_pct || 0)));

  let todayOrders = 0;
  let todayEarnings = 0;
  let openOrders = 0;
  let ratingCount = 0;

  try {
    const ordToday = db
      .prepare(
        `SELECT COUNT(*) as cnt,
                COALESCE(SUM(MAX(0, COALESCE(delivery_fee, 0) - ROUND(COALESCE(delivery_fee, 0) * ? / 100.0, 2))), 0) as sum_net
         FROM orders
         WHERE captain_id = ?
           AND status = 'delivered'
           AND datetime(COALESCE(delivered_at, created_at)) >= datetime(?)`
      )
      .get(capCommPct, captainId, startUtcSql) as { cnt?: number; sum_net?: number } | undefined;
    todayOrders += Number(ordToday?.cnt || 0);
    todayEarnings += Number(ordToday?.sum_net || 0);

    const ordOpen = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM orders
         WHERE captain_id = ? AND status NOT IN ('delivered', 'cancelled', 'refunded')`
      )
      .get(captainId) as { cnt?: number } | undefined;
    openOrders += Number(ordOpen?.cnt || 0);
  } catch {
    // ignore if table unavailable
  }

  try {
    const ridesToday = db
      .prepare(
        `SELECT COUNT(*) as cnt,
                COALESCE(SUM(CASE
                  WHEN COALESCE(driver_net_earnings, 0) > 0 THEN driver_net_earnings
                  ELSE MAX(0, COALESCE(final_fare, estimated_fare, 0) - ROUND(COALESCE(final_fare, estimated_fare, 0) * ? / 100.0, 2))
                END), 0) as sum_net
         FROM trips
         WHERE captain_id = ?
           AND status = 'completed'
           AND datetime(COALESCE(completed_at, created_at)) >= datetime(?)`
      )
      .get(ridesCommPct, captainId, startUtcSql) as { cnt?: number; sum_net?: number } | undefined;
    todayOrders += Number(ridesToday?.cnt || 0);
    todayEarnings += Number(ridesToday?.sum_net || 0);

    const ridesOpen = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM trips
         WHERE captain_id = ? AND status IN ('accepted', 'arrived', 'in_progress')`
      )
      .get(captainId) as { cnt?: number } | undefined;
    openOrders += Number(ridesOpen?.cnt || 0);
  } catch {
    // ignore
  }

  try {
    const parcelsToday = db
      .prepare(
        `SELECT COUNT(*) as cnt,
                COALESCE(SUM(MAX(0, COALESCE(delivery_fee, 0) - ROUND(COALESCE(delivery_fee, 0) * ? / 100.0, 2))), 0) as sum_net
         FROM deliveries
         WHERE captain_id = ?
           AND status = 'delivered'
           AND datetime(COALESCE(delivered_at, created_at)) >= datetime(?)`
      )
      .get(parcelsCommPct, captainId, startUtcSql) as { cnt?: number; sum_net?: number } | undefined;
    todayOrders += Number(parcelsToday?.cnt || 0);
    todayEarnings += Number(parcelsToday?.sum_net || 0);

    const parcelsOpen = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM deliveries
         WHERE captain_id = ? AND status NOT IN ('delivered', 'cancelled')`
      )
      .get(captainId) as { cnt?: number } | undefined;
    openOrders += Number(parcelsOpen?.cnt || 0);
  } catch {
    // ignore
  }

  try {
    const cargoToday = db
      .prepare(
        `SELECT COUNT(*) as cnt,
                COALESCE(SUM(MAX(0, COALESCE(final_total, estimated_total, 0) - ROUND(COALESCE(final_total, estimated_total, 0) * ? / 100.0, 2))), 0) as sum_net
         FROM cargo_move_requests
         WHERE captain_id = ?
           AND status = 'delivered'
           AND datetime(COALESCE(delivered_at, updated_at, created_at)) >= datetime(?)`
      )
      .get(cargoCommPct, captainId, startUtcSql) as { cnt?: number; sum_net?: number } | undefined;
    todayOrders += Number(cargoToday?.cnt || 0);
    todayEarnings += Number(cargoToday?.sum_net || 0);

    const cargoOpen = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM cargo_move_requests
         WHERE captain_id = ? AND status NOT IN ('delivered', 'cancelled')`
      )
      .get(captainId) as { cnt?: number } | undefined;
    openOrders += Number(cargoOpen?.cnt || 0);
  } catch {
    // ignore
  }

  try {
    const ratRow = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM captain_ratings
         WHERE captain_id = ? AND rating IS NOT NULL`
      )
      .get(captainId) as { cnt?: number } | undefined;
    ratingCount = Number(ratRow?.cnt || 0);
  } catch {
    // ignore
  }

  return {
    today_date_cairo: cairoDate,
    today_orders_count: todayOrders,
    today_earnings: Number(todayEarnings.toFixed(2)),
    open_orders_count: openOrders,
    rating_count: ratingCount,
  };
}

/**
 * One-time idempotent startup reconciliation for captains whose `cash_on_hand`
 * was recorded before delivery fees were excluded from cash due to platform
 * (e.g. a 380 EGP cash store order = 350 products + 30 delivery fee stored 380
 * instead of 350). Only touches rows whose current balance matches the old
 * buggy sum since their last admin reset, and records a one-time audit marker
 * so it never overwrites future adjustments.
 */
export function reconcileCaptainCashOnHandForDeliveryFees(): { updated: number } {
  try {
    const alreadyRan = db
      .prepare("SELECT id FROM audit_logs WHERE action = 'SYSTEM_CAPTAIN_CASH_RECONCILE_V1' LIMIT 1")
      .get() as { id?: string } | undefined;
    if (alreadyRan?.id) return { updated: 0 };

    const captains = db
      .prepare('SELECT id, full_name, cash_on_hand FROM captains WHERE cash_on_hand > 0')
      .all() as Array<{ id: string; full_name: string; cash_on_hand: number }>;

    let updated = 0;
    const fixTx = db.transaction(() => {
      for (const cap of captains) {
        const currentCash = Number(Number(cap.cash_on_hand || 0).toFixed(2));
        if (currentCash <= 0) continue;

        const lastReset = db
          .prepare(
            "SELECT MAX(created_at) as ts FROM audit_logs WHERE action = 'CAPTAIN_CASH_DUE_RESET' AND entity_id = ?"
          )
          .get(cap.id) as { ts?: string | null } | undefined;
        const sinceTs = lastReset?.ts ? String(lastReset.ts) : null;

        const ordAgg = sinceTs
          ? (db
              .prepare(
                `SELECT
                   COALESCE(SUM(COALESCE(total_amount, 0)), 0) as sum_total,
                   COALESCE(SUM(COALESCE(delivery_fee, 0)), 0) as sum_fee,
                   COALESCE(SUM(MAX(0, COALESCE(total_amount, 0) - COALESCE(delivery_fee, 0))), 0) as sum_net
                 FROM orders
                 WHERE captain_id = ?
                   AND status = 'delivered'
                   AND payment_method = 'cash'
                   AND datetime(COALESCE(delivered_at, created_at)) > datetime(?)`
              )
              .get(cap.id, sinceTs) as { sum_total?: number; sum_fee?: number; sum_net?: number } | undefined)
          : (db
              .prepare(
                `SELECT
                   COALESCE(SUM(COALESCE(total_amount, 0)), 0) as sum_total,
                   COALESCE(SUM(COALESCE(delivery_fee, 0)), 0) as sum_fee,
                   COALESCE(SUM(MAX(0, COALESCE(total_amount, 0) - COALESCE(delivery_fee, 0))), 0) as sum_net
                 FROM orders
                 WHERE captain_id = ?
                   AND status = 'delivered'
                   AND payment_method = 'cash'`
              )
              .get(cap.id) as { sum_total?: number; sum_fee?: number; sum_net?: number } | undefined);

        const sumTotal = Number(Number(ordAgg?.sum_total || 0).toFixed(2));
        const sumFee = Number(Number(ordAgg?.sum_fee || 0).toFixed(2));
        const sumNet = Number(Number(ordAgg?.sum_net || 0).toFixed(2));

        let sumTrips = 0;
        let sumParcels = 0;
        let sumCargo = 0;
        try {
          const tRow = sinceTs
            ? (db
                .prepare(
                  `SELECT COALESCE(SUM(COALESCE(final_fare, customer_proposed_fare, estimated_fare, 0)), 0) as s
                   FROM trips WHERE captain_id = ? AND status = 'completed' AND COALESCE(payment_method, 'cash') = 'cash'
                   AND datetime(COALESCE(completed_at, created_at)) > datetime(?)`
                )
                .get(cap.id, sinceTs) as { s?: number } | undefined)
            : (db
                .prepare(
                  `SELECT COALESCE(SUM(COALESCE(final_fare, customer_proposed_fare, estimated_fare, 0)), 0) as s
                   FROM trips WHERE captain_id = ? AND status = 'completed' AND COALESCE(payment_method, 'cash') = 'cash'`
                )
                .get(cap.id) as { s?: number } | undefined);
          sumTrips = Number(Number(tRow?.s || 0).toFixed(2));
        } catch {
          // ignore
        }
        try {
          const pRow = sinceTs
            ? (db
                .prepare(
                  `SELECT COALESCE(SUM(COALESCE(delivery_fee, 0)), 0) as s
                   FROM deliveries WHERE captain_id = ? AND status = 'delivered'
                   AND datetime(COALESCE(delivered_at, created_at)) > datetime(?)`
                )
                .get(cap.id, sinceTs) as { s?: number } | undefined)
            : (db
                .prepare(
                  `SELECT COALESCE(SUM(COALESCE(delivery_fee, 0)), 0) as s
                   FROM deliveries WHERE captain_id = ? AND status = 'delivered'`
                )
                .get(cap.id) as { s?: number } | undefined);
          sumParcels = Number(Number(pRow?.s || 0).toFixed(2));
        } catch {
          // ignore
        }
        try {
          const cRow = sinceTs
            ? (db
                .prepare(
                  `SELECT COALESCE(SUM(COALESCE(final_total, estimated_total, 0)), 0) as s
                   FROM cargo_move_requests WHERE captain_id = ? AND status = 'delivered' AND COALESCE(payment_method, 'cash') = 'cash'
                   AND datetime(COALESCE(delivered_at, updated_at, created_at)) > datetime(?)`
                )
                .get(cap.id, sinceTs) as { s?: number } | undefined)
            : (db
                .prepare(
                  `SELECT COALESCE(SUM(COALESCE(final_total, estimated_total, 0)), 0) as s
                   FROM cargo_move_requests WHERE captain_id = ? AND status = 'delivered' AND COALESCE(payment_method, 'cash') = 'cash'`
                )
                .get(cap.id) as { s?: number } | undefined);
          sumCargo = Number(Number(cRow?.s || 0).toFixed(2));
        } catch {
          // ignore
        }

        const oldOrdersOnly = sumTotal;
        const oldAllServices = Number((sumTotal + sumTrips + sumParcels + sumCargo).toFixed(2));

        if (sumFee > 0 && Math.abs(currentCash - oldOrdersOnly) <= 0.05 && sumNet < currentCash) {
          db.prepare('UPDATE captains SET cash_on_hand = ? WHERE id = ?').run(sumNet, cap.id);
          updated += 1;
        } else if (oldAllServices > 0 && Math.abs(currentCash - oldAllServices) <= 0.05 && sumNet < currentCash) {
          db.prepare('UPDATE captains SET cash_on_hand = ? WHERE id = ?').run(sumNet, cap.id);
          updated += 1;
        }
      }

      db.prepare(
        `INSERT INTO audit_logs (id, actor_name, actor_role, action, entity_type, entity_id, reason, details)
         VALUES (?, 'النظام', 'super_admin', 'SYSTEM_CAPTAIN_CASH_RECONCILE_V1', 'captains', 'all', ?, ?)`
      ).run(
        `aud_reconcile_cash_v1_${Date.now()}`,
        'تصحيح تلقائي لخانة الكاش المستحق للمنصة لاستبعاد رسوم التوصيل',
        `تم فحص وتسوية خانة الكاش المستحق للمنصة لعدد ${updated} كابتن تلقائياً.`
      );
    });
    fixTx();
    return { updated };
  } catch (err) {
    console.warn('[CaptainCashReconcile] skipped:', err instanceof Error ? err.message : err);
    return { updated: 0 };
  }
}

export interface CaptainWalletRow {
  id: string;
  user_id: string;
  owner_name: string;
  owner_type: string;
  available_balance: number;
  pending_balance: number;
  is_frozen: boolean;
}

export function ensureCaptainWallet(captainId: string, captainName?: string): CaptainWalletRow {
  const existing = db
    .prepare(
      `SELECT * FROM wallets
       WHERE user_id = ?
       ORDER BY CASE WHEN owner_type = 'captain' THEN 0 ELSE 1 END, id ASC
       LIMIT 1`
    )
    .get(captainId) as Record<string, unknown> | undefined;

  if (existing) {
    return {
      id: String(existing.id),
      user_id: String(existing.user_id),
      owner_name: String(existing.owner_name || captainName || 'كابتن اطلبها'),
      owner_type: String(existing.owner_type || 'captain'),
      available_balance: Number(existing.available_balance || 0),
      pending_balance: Number(existing.pending_balance || 0),
      is_frozen: Boolean(existing.is_frozen),
    };
  }

  let resolvedName = String(captainName || '').trim();
  if (!resolvedName) {
    const cap = db.prepare('SELECT full_name FROM captains WHERE id = ?').get(captainId) as
      | { full_name?: string }
      | undefined;
    resolvedName = String(cap?.full_name || 'كابتن اطلبها').trim();
  }

  const walletId = `wal_cap_${captainId}`;
  db.prepare(`
    INSERT OR IGNORE INTO wallets (id, user_id, owner_name, owner_type, available_balance, pending_balance, is_frozen)
    VALUES (?, ?, ?, 'captain', 0, 0, 0)
  `).run(walletId, captainId, resolvedName);

  let created = db
    .prepare(
      `SELECT * FROM wallets
       WHERE user_id = ?
       ORDER BY CASE WHEN owner_type = 'captain' THEN 0 ELSE 1 END, id ASC
       LIMIT 1`
    )
    .get(captainId) as Record<string, unknown> | undefined;

  if (!created) {
    // The deterministic wallet id can already exist under a different
    // user_id: account deletion anonymizes wallets.user_id to
    // deleted_captain_* but keeps the wallet id, and a recreated captain
    // account reuses the same captain id. INSERT OR IGNORE then silently
    // does nothing and the lookup above finds no row. Create a fresh
    // wallet with a unique id instead of throwing (which 500s every
    // captain-wallet endpoint, including the admin list for all captains).
    // The anonymized wallet and its balance are left untouched.
    const fallbackWalletId = uid('wal_cap');
    db.prepare(`
      INSERT INTO wallets (id, user_id, owner_name, owner_type, available_balance, pending_balance, is_frozen)
      VALUES (?, ?, ?, 'captain', 0, 0, 0)
    `).run(fallbackWalletId, captainId, resolvedName);
    created = db
      .prepare('SELECT * FROM wallets WHERE id = ?')
      .get(fallbackWalletId) as Record<string, unknown>;
  }

  return {
    id: String(created.id),
    user_id: String(created.user_id),
    owner_name: String(created.owner_name || resolvedName),
    owner_type: String(created.owner_type || 'captain'),
    available_balance: Number(created.available_balance || 0),
    pending_balance: Number(created.pending_balance || 0),
    is_frozen: Boolean(created.is_frozen),
  };
}

export function getCaptainWalletBalance(captainId: string): number {
  const row = db
    .prepare(
      `SELECT available_balance, is_frozen FROM wallets
       WHERE user_id = ?
       ORDER BY CASE WHEN owner_type = 'captain' THEN 0 ELSE 1 END, id ASC
       LIMIT 1`
    )
    .get(captainId) as { available_balance?: number; is_frozen?: number } | undefined;
  if (!row || row.is_frozen) return 0;
  return Number(Number(row.available_balance || 0).toFixed(2));
}

export function isCaptainWalletEligibleForOrders(captainId: string): {
  ok: boolean;
  balance: number;
  is_frozen: boolean;
  reason_ar?: string;
} {
  const wallet = ensureCaptainWallet(captainId);
  const bal = Number(wallet.available_balance.toFixed(2));
  if (wallet.is_frozen) {
    return {
      ok: false,
      balance: bal,
      is_frozen: true,
      reason_ar: 'محفظتك مجمدة مؤقتاً من الإدارة — يرجى التواصل مع المحاسب عبر شات شحن المحفظة.',
    };
  }
  if (bal <= 0) {
    return {
      ok: false,
      balance: 0,
      is_frozen: false,
      reason_ar: ZERO_WALLET_BLOCK_MSG_AR,
    };
  }
  return { ok: true, balance: bal, is_frozen: false };
}

function validateReceiptImageUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/uploads/') || s.startsWith('https://') || s.startsWith('http://')) {
    return s.slice(0, 2000);
  }
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
    if (s.length > 5_500_000) {
      throw new Error('حجم صورة إيصال التحويل كبير جداً (الحد الأقصى 4 ميجابايت)');
    }
    return s;
  }
  throw new Error('صيغة صورة إيصال التحويل غير صالحة (المسموح: JPG أو PNG أو WEBP)');
}

/**
 * Deducts platform commission/order fee from a Captain's prepaid wallet upon
 * completing an order, ride, parcel, or cargo move.
 * Idempotent per (referenceType, referenceId, captainId).
 * If the resulting balance reaches 0, automatically switches captain offline
 * and notifies them to top up via Wallet Top-Up Chat.
 */
export function deductCaptainWalletForCompletedWork(params: {
  captainId: string;
  amount: number;
  txType: 'order_deduction' | 'ride_deduction' | 'parcel_deduction' | 'cargo_deduction';
  referenceType: string;
  referenceId: string;
  referenceNumber: string;
  noteAr: string;
}): {
  duplicate: boolean;
  deducted: number;
  requested: number;
  balanceBefore: number;
  balanceAfter: number;
  stoppedAtZero: boolean;
} {
  const requested = Number(Math.max(0, Number(params.amount || 0)).toFixed(2));
  const idempotencyKey = `cap_wal_deduct_${params.referenceType}_${params.referenceId}_${params.captainId}`;

  const existingTx = db
    .prepare('SELECT * FROM captain_wallet_transactions WHERE idempotency_key = ? LIMIT 1')
    .get(idempotencyKey) as Record<string, unknown> | undefined;

  if (existingTx) {
    return {
      duplicate: true,
      deducted: Number(existingTx.amount || 0),
      requested: Number(existingTx.requested_amount || requested),
      balanceBefore: Number(existingTx.balance_before || 0),
      balanceAfter: Number(existingTx.balance_after || 0),
      stoppedAtZero: Number(existingTx.balance_after || 0) <= 0,
    };
  }

  const wallet = ensureCaptainWallet(params.captainId);
  const balanceBefore = Number(wallet.available_balance.toFixed(2));
  const actualDeducted = Number(Math.min(balanceBefore, requested).toFixed(2));
  const balanceAfter = Number(Math.max(0, balanceBefore - requested).toFixed(2));
  const stoppedAtZero = balanceAfter <= 0;

  const runTx = db.transaction(() => {
    const doubleCheck = db
      .prepare('SELECT id FROM captain_wallet_transactions WHERE idempotency_key = ? LIMIT 1')
      .get(idempotencyKey);
    if (doubleCheck) return false;

    if (actualDeducted > 0) {
      db.prepare('UPDATE wallets SET available_balance = ? WHERE id = ?').run(balanceAfter, wallet.id);
    }

    db.prepare(`
      INSERT INTO captain_wallet_transactions (
        id, captain_id, wallet_id, tx_type, direction, amount, requested_amount,
        balance_before, balance_after, payment_method, reference_type, reference_id,
        reference_number, note_ar, actor_id, actor_name, idempotency_key
      ) VALUES (?, ?, ?, ?, 'debit', ?, ?, ?, ?, '', ?, ?, ?, ?, 'system', 'نظام اطلبها التلقائي', ?)
    `).run(
      uid('cwtx'),
      params.captainId,
      wallet.id,
      params.txType,
      actualDeducted,
      requested,
      balanceBefore,
      balanceAfter,
      params.referenceType,
      params.referenceId,
      params.referenceNumber,
      params.noteAr,
      idempotencyKey
    );

    if (actualDeducted > 0 && _deps) {
      _deps.postDoubleEntryLedger({
        idempotency_base: idempotencyKey,
        reference_type: params.referenceType,
        reference_id: params.referenceId,
        description_ar: `${params.noteAr} (خصم من محفظة الكابتن)`,
        debit_account_code: `WALLET_CAPTAIN_${params.captainId}`,
        debit_account_type: 'captain_wallet_liability',
        credit_account_code: 'PLATFORM_WALLET_COMMISSION_SETTLED',
        credit_account_type: 'platform_revenue',
        amount: actualDeducted,
      });
    }

    if (stoppedAtZero) {
      db.prepare("UPDATE captains SET availability_status = 'offline' WHERE id = ?").run(params.captainId);
      db.prepare(`
        INSERT INTO captain_wallet_chat_messages (
          id, captain_id, sender_role, sender_id, sender_name, message_text,
          payment_method, claimed_amount, receipt_image_url, topup_status,
          is_read_by_admin, is_read_by_captain
        ) VALUES (?, ?, 'system', 'system', 'نظام المحفظة', ?, '', 0, '', 'none', 1, 0)
      `).run(
        uid('cwmsg'),
        params.captainId,
        `تنبيه: وصل رصيد محفظتك إلى 0 ج.م بعد خصم الطلب (${params.referenceNumber})، وتم إيقاف استقبال الطلبات تلقائياً لحين شحن المحفظة عبر فودافون كاش أو إنستاباي وإرسال صورة التحويل هنا.`
      );
    }

    return true;
  });

  const executed = runTx();
  if (!executed) {
    return {
      duplicate: true,
      deducted: actualDeducted,
      requested,
      balanceBefore,
      balanceAfter,
      stoppedAtZero,
    };
  }

  if (_deps) {
    _deps.broadcastToRooms([`captain:${params.captainId}`, 'admin:all'], {
      type: 'captain:wallet_updated',
      captain_id: params.captainId,
      balance: balanceAfter,
      deducted: actualDeducted,
      is_blocked_zero_balance: stoppedAtZero,
      reference_number: params.referenceNumber,
    });

    if (stoppedAtZero) {
      _deps.broadcastToRooms([`captain:${params.captainId}`, 'admin:all'], {
        type: 'captains:updated',
        captain_id: params.captainId,
        availability_status: 'offline',
        wallet_zero_blocked: true,
      });
      _deps.enqueueSystemPushNotification({
        targetApp: 'captain',
        recipientId: params.captainId,
        category: 'operational',
        titleAr: 'نفد رصيد المحفظة — تم إيقاف استقبال الطلبات',
        bodyAr: `وصل رصيد محفظتك إلى 0 ج.م. اشحن عبر فودافون كاش أو إنستاباي وأرسل إيصال التحويل في شات شحن المحفظة لاستئناف العمل.`,
        deepLink: 'wallet_chat',
        channelId: 'otlobha_orders_channel',
        sentBy: 'نظام المحفظة',
      });
    } else if (actualDeducted > 0) {
      _deps.enqueueSystemPushNotification({
        targetApp: 'captain',
        recipientId: params.captainId,
        category: 'operational',
        titleAr: `تم خصم ${actualDeducted} ج.م من محفظتك`,
        bodyAr: `${params.noteAr} • الرصيد المتبقي: ${balanceAfter} ج.م`,
        deepLink: 'wallet_chat',
        channelId: 'otlobha_orders_channel',
        sentBy: 'نظام المحفظة',
      });
    }
  }

  return {
    duplicate: false,
    deducted: actualDeducted,
    requested,
    balanceBefore,
    balanceAfter,
    stoppedAtZero,
  };
}

/**
 * Accountant / Super Admin credits (or adjusts) a captain's prepaid wallet manually.
 */
export function creditOrAdjustCaptainWallet(params: {
  captainId: string;
  direction: 'credit' | 'debit';
  amount: number;
  paymentMethod?: string;
  noteAr?: string;
  chatMessageId?: string | null;
  actorId: string;
  actorName: string;
  actorRole: string;
  idempotencyKey?: string;
}): {
  wallet: CaptainWalletRow;
  balanceBefore: number;
  balanceAfter: number;
  transactionId: string;
  stoppedAtZero: boolean;
} {
  const numAmount = Number(Number(params.amount).toFixed(2));
  if (!Number.isFinite(numAmount) || numAmount <= 0 || numAmount > 200_000) {
    throw new Error('المبلغ غير صالح — يجب أن يكون أكبر من صفر وأقل من 200,000 ج.م');
  }

  const cap = db
    .prepare('SELECT id, full_name, verification_status, availability_status FROM captains WHERE id = ?')
    .get(params.captainId) as
    | { id: string; full_name: string; verification_status?: string; availability_status?: string }
    | undefined;
  if (!cap) {
    throw new Error('حساب الطيار غير موجود');
  }

  const wallet = ensureCaptainWallet(params.captainId, cap.full_name);
  const balanceBefore = Number(wallet.available_balance.toFixed(2));
  if (params.direction === 'debit' && balanceBefore < numAmount) {
    throw new Error(`الرصيد المتاح (${balanceBefore} ج.م) لا يكفي لخصم ${numAmount} ج.م`);
  }

  const balanceAfter = Number(
    (params.direction === 'credit' ? balanceBefore + numAmount : Math.max(0, balanceBefore - numAmount)).toFixed(2)
  );
  const stoppedAtZero = balanceAfter <= 0;
  const methodLabel =
    params.paymentMethod === 'instapay'
      ? 'إنستاباي (InstaPay)'
      : params.paymentMethod === 'vodafone_cash'
      ? 'فودافون كاش (Vodafone Cash)'
      : 'تحويل إداري';
  const noteAr =
    String(params.noteAr || '').trim() ||
    (params.direction === 'credit'
      ? `شحن محفظة الطيار عبر ${methodLabel}`
      : `خصم إداري من محفظة الطيار`);
  const txId = uid('cwtx');
  const idemKey = params.idempotencyKey || `cap_wal_admin_${params.captainId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const runTx = db.transaction(() => {
    db.prepare('UPDATE wallets SET available_balance = ? WHERE id = ?').run(balanceAfter, wallet.id);

    db.prepare(`
      INSERT INTO captain_wallet_transactions (
        id, captain_id, wallet_id, tx_type, direction, amount, requested_amount,
        balance_before, balance_after, payment_method, reference_type, reference_id,
        reference_number, note_ar, actor_id, actor_name, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'wallet_chat', ?, '', ?, ?, ?, ?)
    `).run(
      txId,
      params.captainId,
      wallet.id,
      params.direction === 'credit' ? 'topup' : 'manual_adjustment',
      params.direction,
      numAmount,
      numAmount,
      balanceBefore,
      balanceAfter,
      params.paymentMethod || '',
      params.chatMessageId || '',
      noteAr,
      params.actorId,
      params.actorName,
      idemKey
    );

    if (params.chatMessageId && params.direction === 'credit') {
      db.prepare(`
        UPDATE captain_wallet_chat_messages
        SET topup_status = 'approved',
            credited_amount = ?,
            reviewed_by_id = ?,
            reviewed_by_name = ?,
            reviewed_at = datetime('now'),
            is_read_by_admin = 1
        WHERE id = ? AND captain_id = ?
      `).run(numAmount, params.actorId, params.actorName, params.chatMessageId, params.captainId);
    }

    let nextAvailability = String(cap.availability_status || 'offline');
    if (stoppedAtZero) {
      nextAvailability = 'offline';
      db.prepare("UPDATE captains SET availability_status = 'offline' WHERE id = ?").run(params.captainId);
    } else if (
      params.direction === 'credit' &&
      balanceBefore <= 0 &&
      balanceAfter > 0 &&
      !wallet.is_frozen &&
      cap.verification_status === 'approved' &&
      nextAvailability === 'offline'
    ) {
      nextAvailability = 'available';
      db.prepare("UPDATE captains SET availability_status = 'available' WHERE id = ?").run(params.captainId);
    }

    const sysChatText =
      params.direction === 'credit'
        ? `تم شحن محفظتك بمبلغ ${numAmount} ج.م (${methodLabel}) بواسطة ${params.actorName}. رصيدك الحالي: ${balanceAfter} ج.م — يمكنك الآن استقبال الطلبات.`
        : `تم خصم ${numAmount} ج.م من محفظتك بواسطة ${params.actorName} (${noteAr}). رصيدك الحالي: ${balanceAfter} ج.م.`;

    db.prepare(`
      INSERT INTO captain_wallet_chat_messages (
        id, captain_id, sender_role, sender_id, sender_name, message_text,
        payment_method, claimed_amount, receipt_image_url, topup_status,
        credited_amount, reviewed_by_id, reviewed_by_name, reviewed_at,
        is_read_by_admin, is_read_by_captain
      ) VALUES (?, ?, 'system', ?, ?, ?, ?, 0, '', ?, ?, ?, ?, datetime('now'), 1, 0)
    `).run(
      uid('cwmsg'),
      params.captainId,
      params.actorId,
      params.actorName,
      sysChatText,
      params.paymentMethod || '',
      params.direction === 'credit' ? 'approved' : 'none',
      params.direction === 'credit' ? numAmount : 0,
      params.actorId,
      params.actorName
    );

    if (_deps) {
      _deps.postDoubleEntryLedger({
        idempotency_base: idemKey,
        reference_type: 'captain_wallet_topup',
        reference_id: txId,
        description_ar: `${noteAr} — الطيار: ${cap.full_name}`,
        debit_account_code:
          params.direction === 'credit'
            ? `PLATFORM_CASH_${(params.paymentMethod || 'ADMIN').toUpperCase()}`
            : `WALLET_CAPTAIN_${params.captainId}`,
        debit_account_type: params.direction === 'credit' ? 'platform_cash_asset' : 'captain_wallet_liability',
        credit_account_code:
          params.direction === 'credit'
            ? `WALLET_CAPTAIN_${params.captainId}`
            : 'PLATFORM_REVENUE_ADJUSTMENT',
        credit_account_type: params.direction === 'credit' ? 'captain_wallet_liability' : 'platform_revenue',
        amount: numAmount,
      });

      _deps.recordAuditLog({
        actor_name: params.actorName,
        actor_role: params.actorRole,
        action: params.direction === 'credit' ? 'CAPTAIN_WALLET_TOPUP' : 'CAPTAIN_WALLET_DEBIT',
        entity_type: 'wallets',
        entity_id: wallet.id,
        reason: noteAr,
        details: `${params.direction === 'credit' ? 'إضافة شحن' : 'خصم'} ${numAmount} ج.م لمحفظة الطيار ${cap.full_name} (الرصيد: ${balanceBefore} -> ${balanceAfter} ج.م)`,
      });
    }
  });

  runTx();

  const updatedWallet = ensureCaptainWallet(params.captainId, cap.full_name);
  const freshCap = db
    .prepare('SELECT availability_status FROM captains WHERE id = ?')
    .get(params.captainId) as { availability_status?: string } | undefined;
  const effectiveAvailability = String(freshCap?.availability_status || cap.availability_status || 'offline');

  if (_deps) {
    _deps.broadcastToRooms([`captain:${params.captainId}`, 'admin:all'], {
      type: 'captain:wallet_updated',
      captain_id: params.captainId,
      balance: balanceAfter,
      wallet_balance: balanceAfter,
      is_blocked_zero_balance: stoppedAtZero || updatedWallet.is_frozen,
      wallet_zero_blocked: stoppedAtZero || updatedWallet.is_frozen,
      availability_status: effectiveAvailability,
    });
    _deps.broadcastToRooms([`captain:${params.captainId}`, 'admin:all'], {
      type: 'captains:updated',
      captain_id: params.captainId,
      availability_status: effectiveAvailability,
      wallet_balance: balanceAfter,
      wallet_zero_blocked: stoppedAtZero || updatedWallet.is_frozen,
    });
    _deps.broadcastToRooms([`captain:${params.captainId}`, 'admin:all'], {
      type: 'captain:wallet_chat_message',
      captain_id: params.captainId,
    });
    _deps.enqueueSystemPushNotification({
      targetApp: 'captain',
      recipientId: params.captainId,
      category: 'operational',
      titleAr:
        params.direction === 'credit'
          ? `تم شحن محفظتك بـ ${numAmount} ج.م بنجاح`
          : `تحديث رصيد محفظتك (-${numAmount} ج.م)`,
      bodyAr: `رصيدك الحالي الآن: ${balanceAfter} ج.م.${balanceAfter > 0 ? ' تم فتح استقبال الطلبات بنجاح.' : ''}`,
      deepLink: 'wallet_chat',
      channelId: 'otlobha_orders_channel',
      sentBy: params.actorName,
    });
  }

  return {
    wallet: updatedWallet,
    balanceBefore,
    balanceAfter,
    transactionId: txId,
    stoppedAtZero,
  };
}

export function getCaptainWalletPaymentInstructions(): Record<string, unknown> {
  const settings = _deps ? _deps.getPaymentSettingsRow() : {};
  return {
    vodafone_cash_enabled: Boolean(settings.vodafone_cash_enabled ?? 1),
    vodafone_cash_number: String(settings.vodafone_cash_number || ''),
    vodafone_cash_instructions_ar: String(
      settings.vodafone_cash_instructions_ar ||
        'حوّل مبلغ الشحن على رقم فودافون كاش الخاص بالمنصة ثم أرسل صورة إيصال التحويل والمبلغ هنا في الشات.'
    ),
    instapay_enabled: Boolean(settings.instapay_enabled ?? 1),
    instapay_link: String(settings.instapay_link || ''),
    instapay_qr_image_url: String(settings.instapay_qr_image_url || ''),
    instapay_instructions_ar: String(
      settings.instapay_instructions_ar ||
        'حوّل مبلغ الشحن عبر إنستاباي (InstaPay) ثم أرسل صورة إيصال التحويل والمبلغ هنا في الشات.'
    ),
  };
}

export function registerCaptainWalletRoutes(app: Express, deps: CaptainWalletDeps): void {
  setCaptainWalletDeps(deps);
  initCaptainWalletTables();

  // 1. Captain Wallet Summary (Balance + Payment Details + Recent Transactions + Unread Chat)
  app.get(
    '/api/mobile/captain/:id/wallet',
    requireAuth,
    requireRole('captain', ...ALL_ADMIN_ROLES),
    requireOwnership((req) => req.params.id, { allowRoles: [...ALL_ADMIN_ROLES] }),
    (req: Request, res: Response) => {
      const captainId = String(req.params.id);
      const cap = db.prepare('SELECT id, full_name, phone, availability_status, verification_status, cash_on_hand FROM captains WHERE id = ?').get(captainId) as
        | Record<string, unknown>
        | undefined;
      if (!cap) return res.status(404).json({ error: 'حساب الكابتن غير موجود' });

      const wallet = ensureCaptainWallet(captainId, String(cap.full_name || ''));
      const daily = getCaptainDailyStats(captainId);
      const cashDue = Number(Number(cap.cash_on_hand || 0).toFixed(2));
      const transactions = db
        .prepare('SELECT * FROM captain_wallet_transactions WHERE captain_id = ? ORDER BY created_at DESC LIMIT 80')
        .all(captainId);
      const unreadRow = db
        .prepare("SELECT COUNT(*) as c FROM captain_wallet_chat_messages WHERE captain_id = ? AND sender_role != 'captain' AND is_read_by_captain = 0")
        .get(captainId) as { c: number };
      const pendingRow = db
        .prepare("SELECT COUNT(*) as c FROM captain_wallet_chat_messages WHERE captain_id = ? AND topup_status = 'pending'")
        .get(captainId) as { c: number };

      res.json({
        captain_id: captainId,
        captain_name: cap.full_name,
        availability_status: cap.availability_status,
        wallet,
        balance: Number(wallet.available_balance.toFixed(2)),
        cash_on_hand: cashDue,
        cash_due_to_platform: cashDue,
        today_date_cairo: daily.today_date_cairo,
        today_orders_count: daily.today_orders_count,
        today_earnings: daily.today_earnings,
        open_orders_count: daily.open_orders_count,
        rating_count: daily.rating_count,
        is_blocked_zero_balance: wallet.available_balance <= 0 || wallet.is_frozen,
        zero_balance_message_ar: wallet.available_balance <= 0 ? ZERO_WALLET_BLOCK_MSG_AR : '',
        payment_settings: getCaptainWalletPaymentInstructions(),
        unread_chat_count: Number(unreadRow?.c || 0),
        pending_topups_count: Number(pendingRow?.c || 0),
        transactions,
      });
    }
  );

  // 2. Captain Wallet Top-Up Chat History
  app.get(
    '/api/mobile/captain/:id/wallet/chat',
    requireAuth,
    requireRole('captain', ...ALL_ADMIN_ROLES),
    requireOwnership((req) => req.params.id, { allowRoles: [...ALL_ADMIN_ROLES] }),
    (req: Request, res: Response) => {
      const captainId = String(req.params.id);
      const auth = req.auth!;
      const cap = db.prepare('SELECT id, full_name FROM captains WHERE id = ?').get(captainId) as
        | { id: string; full_name: string }
        | undefined;
      if (!cap) return res.status(404).json({ error: 'حساب الكابتن غير موجود' });

      const wallet = ensureCaptainWallet(captainId, cap.full_name);

      if (auth.role === 'captain') {
        db.prepare(
          "UPDATE captain_wallet_chat_messages SET is_read_by_captain = 1 WHERE captain_id = ? AND sender_role != 'captain' AND is_read_by_captain = 0"
        ).run(captainId);
      } else {
        db.prepare(
          "UPDATE captain_wallet_chat_messages SET is_read_by_admin = 1 WHERE captain_id = ? AND sender_role = 'captain' AND is_read_by_admin = 0"
        ).run(captainId);
      }

      const messages = db
        .prepare('SELECT * FROM captain_wallet_chat_messages WHERE captain_id = ? ORDER BY created_at ASC LIMIT 200')
        .all(captainId);

      res.json({
        captain_id: captainId,
        captain_name: cap.full_name,
        wallet,
        balance: Number(wallet.available_balance.toFixed(2)),
        is_blocked_zero_balance: wallet.available_balance <= 0 || wallet.is_frozen,
        payment_settings: getCaptainWalletPaymentInstructions(),
        messages,
      });
    }
  );

  // 3. Captain Sends Message / Top-Up Transfer Proof (Receipt Image + Amount + Method)
  app.post(
    '/api/mobile/captain/:id/wallet/chat',
    requireAuth,
    requireRole('captain', ...ALL_ADMIN_ROLES),
    requireOwnership((req) => req.params.id, { allowRoles: [...ALL_ADMIN_ROLES] }),
    (req: Request, res: Response) => {
      const captainId = String(req.params.id);
      const auth = req.auth!;
      const cap = db.prepare('SELECT id, full_name, phone FROM captains WHERE id = ?').get(captainId) as
        | { id: string; full_name: string; phone?: string }
        | undefined;
      if (!cap) return res.status(404).json({ error: 'حساب الكابتن غير موجود' });

      const messageText = String(req.body?.message_text || '').trim().slice(0, 1500);
      const rawMethod = String(req.body?.payment_method || '').trim().toLowerCase();
      const paymentMethod = rawMethod === 'instapay' ? 'instapay' : rawMethod === 'vodafone_cash' ? 'vodafone_cash' : '';
      const rawAmount = Number(req.body?.claimed_amount || 0);
      const claimedAmount = Number.isFinite(rawAmount) && rawAmount > 0 ? Number(rawAmount.toFixed(2)) : 0;
      if (claimedAmount > 200_000) {
        return res.status(400).json({ error: 'المبلغ المدخل يتجاوز الحد الأقصى المسموح به' });
      }

      let receiptImageUrl = '';
      try {
        receiptImageUrl = validateReceiptImageUrl(req.body?.receipt_image_url);
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message });
      }

      if (!messageText && !receiptImageUrl && claimedAmount <= 0) {
        return res.status(400).json({ error: 'يرجى كتابة رسالة أو إرفاق صورة التحويل مع المبلغ' });
      }

      const isCaptainSender = auth.role === 'captain';
      const isTopupClaim = isCaptainSender && (claimedAmount > 0 || Boolean(receiptImageUrl));
      const msgId = uid('cwmsg');

      const finalText =
        messageText ||
        (isTopupClaim
          ? `طلب شحن محفظة بمبلغ ${claimedAmount > 0 ? `${claimedAmount} ج.م` : 'موضح بالإيصال'}${
              paymentMethod === 'instapay'
                ? ' عبر إنستاباي'
                : paymentMethod === 'vodafone_cash'
                ? ' عبر فودافون كاش'
                : ''
            }`
          : '');

      db.prepare(`
        INSERT INTO captain_wallet_chat_messages (
          id, captain_id, sender_role, sender_id, sender_name, message_text,
          payment_method, claimed_amount, receipt_image_url, topup_status,
          is_read_by_admin, is_read_by_captain
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        msgId,
        captainId,
        isCaptainSender ? 'captain' : 'admin',
        auth.id,
        isCaptainSender ? cap.full_name : auth.fullName,
        finalText,
        paymentMethod,
        claimedAmount,
        receiptImageUrl,
        isTopupClaim ? 'pending' : 'none',
        isCaptainSender ? 0 : 1,
        isCaptainSender ? 1 : 0
      );

      const saved = db.prepare('SELECT * FROM captain_wallet_chat_messages WHERE id = ?').get(msgId);

      deps.broadcastToRooms([`captain:${captainId}`, 'admin:all'], {
        type: 'captain:wallet_chat_message',
        captain_id: captainId,
        message: saved,
      });

      if (isCaptainSender) {
        deps.enqueueSystemPushNotification({
          targetApp: 'admin',
          category: 'operational',
          titleAr: isTopupClaim
            ? `طلب شحن محفظة طيار: ${cap.full_name} (${claimedAmount > 0 ? `${claimedAmount} ج.م` : 'إيصال مرفق'})`
            : `رسالة شحن محفظة من الطيار ${cap.full_name}`,
          bodyAr: finalText,
          deepLink: 'finance',
          sentBy: cap.full_name,
          extraData: { captain_id: captainId, wallet_chat: 'true' },
        });
      } else {
        deps.enqueueSystemPushNotification({
          targetApp: 'captain',
          recipientId: captainId,
          category: 'operational',
          titleAr: `رد الإدارة في شات شحن المحفظة`,
          bodyAr: finalText,
          deepLink: 'wallet_chat',
          channelId: 'otlobha_orders_channel',
          sentBy: auth.fullName,
        });
      }

      res.status(201).json({ ok: true, message: saved });
    }
  );

  // 4. Admin / Accountant: List ALL Captains with Wallet Balance + Top-Up Chat Summary
  app.get(
    '/api/admin/captain-wallets',
    requireAuth,
    requirePermission('ledger.view', 'wallet.adjust_with_reason', 'settlements.approve'),
    (_req: Request, res: Response) => {
      const captains = db
        .prepare(
          `SELECT id, full_name, phone, vehicle_type, plate_number, verification_status, availability_status, cash_on_hand
           FROM captains
           ORDER BY full_name ASC`
        )
        .all() as Array<Record<string, unknown>>;

      const rows = captains.map((c) => {
        const capId = String(c.id);
        let wallet: CaptainWalletRow;
        try {
          wallet = ensureCaptainWallet(capId, String(c.full_name || ''));
        } catch (err) {
          // Never let one captain's wallet row hide every captain's
          // top-up chat from the admin list; unread/pending counts below
          // still come from the chat table.
          console.error(
            `[CaptainWallets] ensure wallet failed for ${capId}:`,
            err instanceof Error ? err.message : err
          );
          wallet = {
            id: '',
            user_id: capId,
            owner_name: String(c.full_name || ''),
            owner_type: 'captain',
            available_balance: 0,
            pending_balance: 0,
            is_frozen: false,
          };
        }
        const stats = db
          .prepare(
            `SELECT
               SUM(CASE WHEN topup_status = 'pending' THEN 1 ELSE 0 END) as pending_topups,
               SUM(CASE WHEN sender_role = 'captain' AND is_read_by_admin = 0 THEN 1 ELSE 0 END) as unread_count,
               COUNT(*) as total_messages
             FROM captain_wallet_chat_messages
             WHERE captain_id = ?`
          )
          .get(capId) as { pending_topups?: number; unread_count?: number; total_messages?: number } | undefined;

        const lastMsg = db
          .prepare(
            `SELECT message_text, sender_role, claimed_amount, payment_method, topup_status, receipt_image_url, created_at
             FROM captain_wallet_chat_messages
             WHERE captain_id = ?
             ORDER BY created_at DESC
             LIMIT 1`
          )
          .get(capId) as Record<string, unknown> | undefined;

        const balanceNum = Number(wallet.available_balance.toFixed(2));
        const pendingNum = Number(stats?.pending_topups || 0);

        return {
          id: capId,
          captain_id: capId,
          full_name: c.full_name,
          phone: c.phone,
          vehicle_type: c.vehicle_type,
          plate_number: c.plate_number,
          verification_status: c.verification_status,
          availability_status: c.availability_status,
          completed_count: 0,
          cash_on_hand: Number(Number(c.cash_on_hand || 0).toFixed(2)),
          cash_due_to_platform: Number(Number(c.cash_on_hand || 0).toFixed(2)),
          cash_limit: 1000,
          wallet_id: wallet.id,
          balance: balanceNum,
          wallet_balance: balanceNum,
          is_frozen: wallet.is_frozen,
          is_blocked_zero_balance: wallet.available_balance <= 0 || wallet.is_frozen,
          pending_topups: pendingNum,
          pending_topups_count: pendingNum,
          unread_from_captain_count: Number(stats?.unread_count || 0),
          total_messages: Number(stats?.total_messages || 0),
          last_message: lastMsg?.message_text || '',
          last_message_at: lastMsg?.created_at || null,
          last_claimed_amount: Number(lastMsg?.claimed_amount || 0),
          last_topup_status: lastMsg?.topup_status || 'none',
        };
      });

      // Sort: pending top-ups first, then unread messages, then lowest balance
      rows.sort((a, b) => {
        if (b.pending_topups_count !== a.pending_topups_count) {
          return b.pending_topups_count - a.pending_topups_count;
        }
        if (b.unread_from_captain_count !== a.unread_from_captain_count) {
          return b.unread_from_captain_count - a.unread_from_captain_count;
        }
        return (b.last_message_at ? Date.parse(String(b.last_message_at)) : 0) -
          (a.last_message_at ? Date.parse(String(a.last_message_at)) : 0);
      });

      res.json({
        captains: rows,
        summary: {
          total_captains: rows.length,
          zero_balance_count: rows.filter((r) => r.is_blocked_zero_balance).length,
          pending_topups_total: rows.reduce((s, r) => s + r.pending_topups_count, 0),
          total_wallet_balance: Number(rows.reduce((s, r) => s + r.balance, 0).toFixed(2)),
        },
        payment_settings: getCaptainWalletPaymentInstructions(),
      });
    }
  );

  // 5. Admin / Accountant: Get Specific Captain Wallet, Transactions & Chat Thread
  app.get(
    '/api/admin/captain-wallets/:captainId',
    requireAuth,
    requirePermission('ledger.view', 'wallet.adjust_with_reason', 'settlements.approve'),
    (req: Request, res: Response) => {
      const captainId = String(req.params.captainId);
      const cap = db
        .prepare('SELECT id, full_name, phone, vehicle_type, plate_number, verification_status, availability_status, cash_on_hand FROM captains WHERE id = ?')
        .get(captainId) as Record<string, unknown> | undefined;
      if (!cap) return res.status(404).json({ error: 'حساب الطيار غير موجود' });

      const wallet = ensureCaptainWallet(captainId, String(cap.full_name || ''));

      db.prepare(
        "UPDATE captain_wallet_chat_messages SET is_read_by_admin = 1 WHERE captain_id = ? AND sender_role = 'captain' AND is_read_by_admin = 0"
      ).run(captainId);

      const messages = db
        .prepare('SELECT * FROM captain_wallet_chat_messages WHERE captain_id = ? ORDER BY created_at ASC LIMIT 250')
        .all(captainId);
      const transactions = db
        .prepare('SELECT * FROM captain_wallet_transactions WHERE captain_id = ? ORDER BY created_at DESC LIMIT 100')
        .all(captainId);

      res.json({
        captain: cap,
        wallet,
        balance: Number(wallet.available_balance.toFixed(2)),
        is_blocked_zero_balance: wallet.available_balance <= 0 || wallet.is_frozen,
        messages,
        transactions,
        payment_settings: getCaptainWalletPaymentInstructions(),
      });
    }
  );

  // 6. Admin / Accountant: Send Chat Reply to Captain
  app.post(
    '/api/admin/captain-wallets/:captainId/chat',
    requireAuth,
    requirePermission('wallet.adjust_with_reason', 'settlements.approve', 'ledger.view'),
    (req: Request, res: Response) => {
      const captainId = String(req.params.captainId);
      const auth = req.auth!;
      const cap = db.prepare('SELECT id, full_name FROM captains WHERE id = ?').get(captainId) as
        | { id: string; full_name: string }
        | undefined;
      if (!cap) return res.status(404).json({ error: 'حساب الطيار غير موجود' });

      const messageText = String(req.body?.message_text || '').trim().slice(0, 1500);
      if (!messageText) {
        return res.status(400).json({ error: 'يرجى كتابة نص الرسالة' });
      }

      const msgId = uid('cwmsg');
      db.prepare(`
        INSERT INTO captain_wallet_chat_messages (
          id, captain_id, sender_role, sender_id, sender_name, message_text,
          payment_method, claimed_amount, receipt_image_url, topup_status,
          is_read_by_admin, is_read_by_captain
        ) VALUES (?, ?, 'admin', ?, ?, ?, '', 0, '', 'none', 1, 0)
      `).run(msgId, captainId, auth.id, auth.fullName, messageText);

      const saved = db.prepare('SELECT * FROM captain_wallet_chat_messages WHERE id = ?').get(msgId);
      deps.recordAuditLog({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'CAPTAIN_WALLET_CHAT_ADMIN_REPLY',
        entity_type: 'captains',
        entity_id: captainId,
        details: `رد إدارة في شات محفظة الكابتن ${String(cap.full_name || captainId)}: ${messageText.slice(0, 140)}`,
      });
      deps.broadcastToRooms([`captain:${captainId}`, 'admin:all'], {
        type: 'captain:wallet_chat_message',
        captain_id: captainId,
        message: saved,
      });
      deps.enqueueSystemPushNotification({
        targetApp: 'captain',
        recipientId: captainId,
        category: 'operational',
        titleAr: 'رد المحاسب في شات شحن المحفظة',
        bodyAr: messageText,
        deepLink: 'wallet_chat',
        channelId: 'otlobha_orders_channel',
        sentBy: auth.fullName,
      });

      res.status(201).json({ ok: true, message: saved });
    }
  );

  // 7. Admin / Accountant: Credit (or Debit) Captain Wallet Manually
  app.post(
    '/api/admin/captain-wallets/:captainId/credit',
    requireAuth,
    requirePermission('wallet.adjust_with_reason', 'settlements.approve'),
    (req: Request, res: Response) => {
      const captainId = String(req.params.captainId);
      const auth = req.auth!;
      const amount = Number(req.body?.amount || 0);
      const direction = req.body?.direction === 'debit' ? 'debit' : 'credit';
      const paymentMethod = String(req.body?.payment_method || 'vodafone_cash').trim();
      const noteAr = String(req.body?.note_ar || req.body?.reason || '').trim();
      const chatMessageId = req.body?.chat_message_id ? String(req.body.chat_message_id).trim() : null;

      try {
        const result = creditOrAdjustCaptainWallet({
          captainId,
          direction,
          amount,
          paymentMethod,
          noteAr,
          chatMessageId,
          actorId: auth.id,
          actorName: auth.fullName,
          actorRole: auth.role,
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // 8. Admin / Accountant: Reject a Pending Top-Up Receipt Claim
  app.post(
    '/api/admin/captain-wallets/:captainId/chat/:msgId/reject',
    requireAuth,
    requirePermission('wallet.adjust_with_reason', 'settlements.approve'),
    (req: Request, res: Response) => {
      const captainId = String(req.params.captainId);
      const msgId = String(req.params.msgId);
      const auth = req.auth!;
      const reason = String(req.body?.reason || 'تعذر التحقق من إيصال التحويل، يرجى مراجعة البيانات وإعادة الإرسال').trim().slice(0, 500);

      const existing = db
        .prepare('SELECT id FROM captain_wallet_chat_messages WHERE id = ? AND captain_id = ?')
        .get(msgId, captainId);
      if (!existing) return res.status(404).json({ error: 'طلب الشحن غير موجود' });

      db.prepare(`
        UPDATE captain_wallet_chat_messages
        SET topup_status = 'rejected',
            reviewed_by_id = ?,
            reviewed_by_name = ?,
            reviewed_at = datetime('now'),
            is_read_by_admin = 1
        WHERE id = ?
      `).run(auth.id, auth.fullName, msgId);

      const replyId = uid('cwmsg');
      const replyText = `تم رفض طلب الشحن من قبل ${auth.fullName} — السبب: ${reason}`;
      db.prepare(`
        INSERT INTO captain_wallet_chat_messages (
          id, captain_id, sender_role, sender_id, sender_name, message_text,
          payment_method, claimed_amount, receipt_image_url, topup_status,
          is_read_by_admin, is_read_by_captain
        ) VALUES (?, ?, 'admin', ?, ?, ?, '', 0, '', 'none', 1, 0)
      `).run(replyId, captainId, auth.id, auth.fullName, replyText);

      deps.broadcastToRooms([`captain:${captainId}`, 'admin:all'], {
        type: 'captain:wallet_chat_message',
        captain_id: captainId,
      });
      deps.enqueueSystemPushNotification({
        targetApp: 'captain',
        recipientId: captainId,
        category: 'operational',
        titleAr: 'ملاحظة على طلب شحن المحفظة',
        bodyAr: replyText,
        deepLink: 'wallet_chat',
        channelId: 'otlobha_orders_channel',
        sentBy: auth.fullName,
      });

      res.json({ ok: true });
    }
  );

  // 9. Admin / Accountant: Reset Captain Cash Due to Platform (تصفير الكاش المستحق للمنصة)
  app.post(
    '/api/admin/captains/:captainId/reset-cash-due',
    requireAuth,
    requirePermission('captains.monitor', 'captains.review', 'settlements.approve', 'wallet.adjust_with_reason'),
    (req: Request, res: Response) => {
      const captainId = String(req.params.captainId);
      const auth = req.auth!;
      const note = String(req.body?.note || '').trim().slice(0, 300);

      const cap = db
        .prepare('SELECT id, full_name, cash_on_hand FROM captains WHERE id = ?')
        .get(captainId) as { id: string; full_name: string; cash_on_hand: number } | undefined;
      if (!cap) return res.status(404).json({ error: 'حساب الطيار غير موجود' });

      const previousAmount = Number(Number(cap.cash_on_hand || 0).toFixed(2));
      db.prepare('UPDATE captains SET cash_on_hand = 0 WHERE id = ?').run(captainId);

      deps.recordAuditLog({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'CAPTAIN_CASH_DUE_RESET',
        entity_type: 'captains',
        entity_id: captainId,
        reason: note || 'تصفير الكاش المستحق للمنصة بعد التوريد',
        details: `تم تصفير خانة الكاش المستحق للمنصة للطيار ${cap.full_name} من ${previousAmount} ج.م إلى 0.00 ج.م بواسطة ${auth.fullName}${note ? ` — ملاحظة: ${note}` : ''}`,
      });

      deps.broadcastToRooms([`captain:${captainId}`, 'admin:all'], {
        type: 'captains:updated',
        captain_id: captainId,
        cash_on_hand: 0,
        cash_due_to_platform: 0,
      });
      deps.broadcastToRooms([`captain:${captainId}`, 'admin:all'], {
        type: 'captain:wallet_updated',
        captain_id: captainId,
        cash_on_hand: 0,
      });

      if (previousAmount > 0) {
        deps.enqueueSystemPushNotification({
          targetApp: 'captain',
          recipientId: captainId,
          category: 'operational',
          titleAr: 'تم تصفير الكاش المستحق للمنصة',
          bodyAr: `قامت الإدارة بتصفير الكاش المستحق للمنصة (${previousAmount.toFixed(2)} ج.م) وأصبح رصيد العهدة 0.00 ج.م.`,
          deepLink: 'home',
          channelId: 'otlobha_orders_channel',
          sentBy: auth.fullName,
        });
      }

      res.json({
        ok: true,
        captain_id: captainId,
        captain_name: cap.full_name,
        previous_amount: previousAmount,
        cash_on_hand: 0,
        cash_due_to_platform: 0,
      });
    }
  );
}
