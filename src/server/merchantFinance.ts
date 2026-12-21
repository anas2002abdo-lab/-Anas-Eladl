import type { Express } from 'express';
import { db } from './db.ts';
import { requireAuth } from './auth.ts';
import { getCommissionSettings } from './commissionSystem.ts';
import { ensureDailyShiftSchema } from './dailyShift.ts';

// Merchant finance dashboard (لوحة بيانات التاجر): what the merchant is
// owed and what he owes, from real delivered orders only.
// Sales = product subtotal of his part of each delivered order.
// Commission = his commission_rate on that subtotal (same rule as the
// daily shift). Net due = sales - commission. An order counts as
// settled once a daily-shift operation for this merchant includes it;
// the remaining balance is the net due of unsettled delivered orders.

const NETWORK_METHODS = new Set(['vodafone_cash', 'instapay', 'network', 'card', 'pos', 'wallet']);
const round2 = (n: number) => Number((Number(n) || 0).toFixed(2));

export interface MerchantFinanceOrder {
  order_id: string;
  order_number: string;
  date: string;
  sales: number;
  commission_rate: number;
  commission: number;
  net_due: number;
  payment_method: string;
  settled: boolean;
}

export function buildMerchantFinance(merchantId: string, daysRaw?: unknown) {
  ensureDailyShiftSchema();
  const merchant = db.prepare('SELECT * FROM merchants WHERE id = ?').get(merchantId) as any;
  if (!merchant) return null;
  const comm = getCommissionSettings();
  const days = Number(daysRaw);
  const periodDays = [1, 7, 30].includes(days) ? days : 0; // 0 = all time

  const settledOrderIds = new Set<string>();
  const ops = db
    .prepare(
      `SELECT * FROM daily_shift_operations
       WHERE party_type = 'merchant' AND party_id = ?
       ORDER BY created_at DESC, id DESC`
    )
    .all(merchantId) as any[];
  for (const op of ops) {
    let ids: unknown = [];
    try { ids = JSON.parse(op.order_ids_json || '[]'); } catch { ids = []; }
    if (Array.isArray(ids)) for (const id of ids) settledOrderIds.add(String(id));
  }

  const orders = db
    .prepare(
      `SELECT o.id, o.order_number, o.merchant_id, o.subtotal, o.payment_method,
              COALESCE(o.delivered_at, o.created_at) AS order_date
       FROM orders o
       WHERE o.status = 'delivered'
       ORDER BY datetime(COALESCE(o.delivered_at, o.created_at)) DESC`
    )
    .all() as any[];
  const sectionStmt = db.prepare(
    `SELECT subtotal, commission_rate FROM order_stores
     WHERE order_id = ? AND merchant_id = ? AND prep_status != 'cancelled'`
  );
  const anySectionStmt = db.prepare('SELECT COUNT(*) AS c FROM order_stores WHERE order_id = ?');

  const cutoff = periodDays
    ? new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000)
    : null;

  const rows: MerchantFinanceOrder[] = [];
  for (const order of orders) {
    const sections = sectionStmt.all(order.id, merchantId) as any[];
    let sales: number | null = null;
    let rate = Number(merchant.commission_rate ?? comm.default_merchant_commission_pct);
    if (sections.length) {
      sales = round2(sections.reduce((sum, s) => sum + round2(s.subtotal), 0));
      const secRate = sections.find((s) => s.commission_rate != null)?.commission_rate;
      if (secRate != null) rate = Number(secRate);
    } else if (String(order.merchant_id || '') === merchantId) {
      // Legacy orders without sections; skip if the order was split into
      // sections for other merchants only.
      const any = anySectionStmt.get(order.id) as { c: number };
      if (!any.c) sales = round2(order.subtotal);
    }
    if (sales === null) continue;
    const date = String(order.order_date || '');
    if (cutoff) {
      const parsed = new Date(date.replace(' ', 'T') + (date.includes('Z') ? '' : 'Z'));
      if (!Number.isNaN(parsed.getTime()) && parsed < cutoff) continue;
    }
    const commission = round2((sales * rate) / 100);
    rows.push({
      order_id: String(order.id),
      order_number: String(order.order_number || ''),
      date,
      sales,
      commission_rate: round2(rate),
      commission,
      net_due: round2(sales - commission),
      payment_method: String(order.payment_method || 'cash'),
      settled: settledOrderIds.has(String(order.id)),
    });
  }

  const sum = (list: MerchantFinanceOrder[], pick: (r: MerchantFinanceOrder) => number) =>
    round2(list.reduce((acc, r) => acc + pick(r), 0));
  const settledRows = rows.filter((r) => r.settled);
  const remainingRows = rows.filter((r) => !r.settled);
  const isNetwork = (r: MerchantFinanceOrder) => NETWORK_METHODS.has(r.payment_method.toLowerCase());

  return {
    merchant: {
      id: merchantId,
      business_name_ar: String(merchant.business_name_ar || ''),
      commission_rate: round2(Number(merchant.commission_rate ?? comm.default_merchant_commission_pct)),
    },
    period_days: periodDays,
    summary: {
      orders_count: rows.length,
      sales: sum(rows, (r) => r.sales),
      commission: sum(rows, (r) => r.commission),
      net_due: sum(rows, (r) => r.net_due),
      settled_amount: sum(settledRows, (r) => r.net_due),
      settled_orders: settledRows.length,
      remaining_amount: sum(remainingRows, (r) => r.net_due),
      remaining_orders: remainingRows.length,
      remaining_cash: sum(remainingRows.filter((r) => !isNetwork(r)), (r) => r.net_due),
      remaining_network: sum(remainingRows.filter(isNetwork), (r) => r.net_due),
    },
    orders: rows.slice(0, 200),
    settlements: ops.map((op) => ({
      id: String(op.id),
      date: String(op.created_at || ''),
      period_start: String(op.period_start || ''),
      period_end: String(op.period_end || ''),
      orders_count: Number(op.orders_count || 0),
      sales: round2(op.gross_amount),
      commission: round2(op.commission_amount),
      cash_amount: round2(op.cash_amount),
      network_amount: round2(op.network_amount),
      net_paid: round2(Number(op.cash_amount || 0) + Number(op.network_amount || 0)),
      settled_by: String(op.settled_by || ''),
    })),
  };
}

export function registerMerchantFinanceRoutes(app: Express): void {
  app.get('/api/merchant/finance', requireAuth, (req, res) => {
    const auth = (req as any).auth!;
    let merchantId = '';
    if (auth.role === 'merchant') merchantId = String(auth.id || '');
    else if (auth.role === 'super_admin') merchantId = String(req.query.merchant_id || '');
    else return res.status(403).json({ error: 'لوحة الحسابات مخصصة للتاجر فقط.' });
    if (!merchantId) return res.status(400).json({ error: 'معرف التاجر مطلوب.' });
    try {
      const data = buildMerchantFinance(merchantId, req.query.days);
      if (!data) return res.status(404).json({ error: 'التاجر غير موجود.' });
      return res.json({ ok: true, ...data });
    } catch (err: any) {
      console.error('[merchant-finance] failed', err);
      return res.status(500).json({ error: `فشل تحميل الحسابات: ${err?.message || 'خطأ غير معروف'}` });
    }
  });
}
