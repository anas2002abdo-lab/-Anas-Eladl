import type { Express } from 'express';
import { db, recordAuditLog } from './db.ts';
import { requireAuth, requirePermission } from './auth.ts';
import { getCommissionSettings } from './commissionSystem.ts';
import { notifyPartySettlement } from './partyContact.ts';

// Daily shift accounts (الوردية اليومية) inside the finance section.
// Figures come from delivered orders in the chosen period that have not
// been settled yet for that captain/merchant. Settling records an
// operation with the settled order ids, so those orders drop out of the
// tables (the party is zeroed for the shift) and the operation stays in
// the log at the bottom of the page.

const NETWORK_METHODS = new Set(['vodafone_cash', 'instapay', 'network', 'card', 'pos', 'wallet']);
const round2 = (n: number) => Number((Number(n) || 0).toFixed(2));

let schemaReady = false;
export function ensureDailyShiftSchema(): void {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_shift_operations (
      id TEXT PRIMARY KEY,
      party_type TEXT NOT NULL,
      party_id TEXT NOT NULL,
      party_name TEXT NOT NULL DEFAULT '',
      party_phone TEXT NOT NULL DEFAULT '',
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      orders_count INTEGER NOT NULL DEFAULT 0,
      gross_amount REAL NOT NULL DEFAULT 0,
      commission_amount REAL NOT NULL DEFAULT 0,
      cash_amount REAL NOT NULL DEFAULT 0,
      network_amount REAL NOT NULL DEFAULT 0,
      order_ids_json TEXT NOT NULL DEFAULT '[]',
      settled_by TEXT NOT NULL DEFAULT '',
      settled_by_role TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_daily_shift_ops_party ON daily_shift_operations(party_type, party_id);
  `);
  schemaReady = true;
}

function parsePeriod(fromRaw: unknown, toRaw: unknown): { from: string; to: string } {
  const now = new Date();
  const parse = (v: unknown): Date | null => {
    const s = String(v || '').trim();
    if (!s) return null;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const to = parse(toRaw) || now;
  const from = parse(fromRaw) || new Date(to.getTime() - 24 * 60 * 60 * 1000);
  // SQLite datetime('now') is UTC 'YYYY-MM-DD HH:MM:SS'; compare in that format.
  const fmt = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
  return { from: fmt(from), to: fmt(to) };
}

function settledKeys(): Set<string> {
  ensureDailyShiftSchema();
  const rows = db
    .prepare('SELECT party_type, party_id, order_ids_json FROM daily_shift_operations')
    .all() as Array<{ party_type: string; party_id: string; order_ids_json: string }>;
  const keys = new Set<string>();
  for (const row of rows) {
    let ids: unknown = [];
    try { ids = JSON.parse(row.order_ids_json || '[]'); } catch { ids = []; }
    if (Array.isArray(ids)) {
      for (const id of ids) keys.add(`${row.party_type}:${row.party_id}:${String(id)}`);
    }
  }
  return keys;
}

export interface DailyShiftReport {
  period: { from: string; to: string };
  captains: any[];
  merchants: any[];
  service_providers: any[];
  totals: {
    orders_count: number;
    gross_amount: number;
    commission_amount: number;
    cash_amount: number;
    network_amount: number;
  };
  operations: any[];
}

export function buildDailyShiftReport(fromRaw?: unknown, toRaw?: unknown): DailyShiftReport {
  ensureDailyShiftSchema();
  const period = parsePeriod(fromRaw, toRaw);
  const settled = settledKeys();
  const comm = getCommissionSettings();

  const orders = db
    .prepare(
      `SELECT o.*, c.full_name AS captain_full_name, c.phone AS captain_phone
       FROM orders o LEFT JOIN captains c ON c.id = o.captain_id
       WHERE o.status = 'delivered'
         AND datetime(COALESCE(o.delivered_at, o.created_at)) >= datetime(?)
         AND datetime(COALESCE(o.delivered_at, o.created_at)) <= datetime(?)
       ORDER BY datetime(COALESCE(o.delivered_at, o.created_at)) ASC`
    )
    .all(period.from, period.to) as any[];

  const captainMap = new Map<string, any>();
  const merchantMap = new Map<string, any>();
  const totals = { orders_count: 0, gross_amount: 0, commission_amount: 0, cash_amount: 0, network_amount: 0 };
  const countedOrders = new Set<string>();

  const sectionStmt = db.prepare(
    `SELECT os.*, m.business_name_ar AS merchant_business_name, m.phone AS merchant_phone,
            m.whatsapp_phone AS merchant_whatsapp, m.commission_rate AS merchant_commission_rate
     FROM order_stores os LEFT JOIN merchants m ON m.id = os.merchant_id
     WHERE os.order_id = ? AND os.prep_status != 'cancelled'`
  );
  const merchantStmt = db.prepare('SELECT * FROM merchants WHERE id = ?');

  for (const order of orders) {
    const total = round2(order.total_amount);
    const deliveryFee = round2(order.delivery_fee);
    const method = String(order.payment_method || 'cash').toLowerCase();
    const isNetwork = NETWORK_METHODS.has(method);
    let orderCommission = 0;
    let orderCounted = false;

    // Captain side
    if (order.captain_id && !settled.has(`captain:${order.captain_id}:${order.id}`)) {
      const key = String(order.captain_id);
      if (!captainMap.has(key)) {
        captainMap.set(key, {
          id: key,
          name: String(order.captain_full_name || order.captain_name || 'كابتن'),
          phone: String(order.captain_phone || ''),
          orders_count: 0,
          gross_amount: 0,
          commission_amount: 0,
          cash_amount: 0,
          network_amount: 0,
          order_ids: [] as string[],
        });
      }
      const row = captainMap.get(key);
      const commission = round2((deliveryFee * comm.captain_delivery_commission_pct) / 100);
      row.orders_count += 1;
      row.gross_amount = round2(row.gross_amount + total);
      row.commission_amount = round2(row.commission_amount + commission);
      if (isNetwork) row.network_amount = round2(row.network_amount + total);
      else row.cash_amount = round2(row.cash_amount + Math.max(0, total - deliveryFee));
      row.order_ids.push(String(order.id));
      orderCommission += commission;
      orderCounted = true;
    }

    // Merchant side: order_stores sections when present, else the order merchant.
    const sections = sectionStmt.all(order.id) as any[];
    const merchantParts: Array<{ id: string; name: string; phone: string; subtotal: number; rate: number }> = [];
    if (sections.length) {
      for (const sec of sections) {
        merchantParts.push({
          id: String(sec.merchant_id),
          name: String(sec.merchant_business_name || sec.merchant_name || 'تاجر'),
          phone: String(sec.merchant_whatsapp || sec.merchant_phone || ''),
          subtotal: round2(sec.subtotal),
          rate: Number(sec.commission_rate ?? sec.merchant_commission_rate ?? comm.default_merchant_commission_pct),
        });
      }
    } else if (order.merchant_id) {
      const merchant = merchantStmt.get(order.merchant_id) as any;
      merchantParts.push({
        id: String(order.merchant_id),
        name: String(merchant?.business_name_ar || order.merchant_name || 'تاجر'),
        phone: String(merchant?.whatsapp_phone || merchant?.phone || ''),
        subtotal: round2(order.subtotal),
        rate: Number(merchant?.commission_rate ?? comm.default_merchant_commission_pct),
      });
    }
    for (const part of merchantParts) {
      if (settled.has(`merchant:${part.id}:${order.id}`)) continue;
      if (!merchantMap.has(part.id)) {
        merchantMap.set(part.id, {
          id: part.id,
          name: part.name,
          phone: part.phone,
          orders_count: 0,
          gross_amount: 0,
          commission_amount: 0,
          cash_amount: 0,
          network_amount: 0,
          order_ids: [] as string[],
        });
      }
      const row = merchantMap.get(part.id);
      const commission = round2((part.subtotal * part.rate) / 100);
      const netDue = round2(part.subtotal - commission);
      row.orders_count += 1;
      row.gross_amount = round2(row.gross_amount + part.subtotal);
      row.commission_amount = round2(row.commission_amount + commission);
      if (isNetwork) row.network_amount = round2(row.network_amount + netDue);
      else row.cash_amount = round2(row.cash_amount + netDue);
      if (!row.order_ids.includes(String(order.id))) row.order_ids.push(String(order.id));
      orderCommission += commission;
      orderCounted = true;
    }

    if (orderCounted && !countedOrders.has(String(order.id))) {
      countedOrders.add(String(order.id));
      totals.orders_count += 1;
      totals.gross_amount = round2(totals.gross_amount + total);
      totals.commission_amount = round2(totals.commission_amount + orderCommission);
      if (isNetwork) totals.network_amount = round2(totals.network_amount + total);
      else totals.cash_amount = round2(totals.cash_amount + total);
    }
  }

  // Craftsmen (الصنايعية): completed home-service jobs in the period that
  // have not been settled yet, so every craftsman has an account in the
  // daily shift even if he is settled monthly (أنس). He collects the full
  // amount from the customer, so cash_amount is the platform commission he
  // owes and net_amount is what stays his.
  const providerMap = new Map<string, any>();
  try {
    const serviceRows = db
      .prepare(
        `SELECT r.*, p.display_name_ar AS provider_display_name, p.phone AS provider_phone2
         FROM home_service_requests r
         LEFT JOIN service_providers p ON p.id = r.provider_id
         WHERE r.status = 'completed' AND r.provider_id IS NOT NULL
           AND datetime(COALESCE(r.completed_at, r.created_at)) >= datetime(?)
           AND datetime(COALESCE(r.completed_at, r.created_at)) <= datetime(?)
         ORDER BY datetime(COALESCE(r.completed_at, r.created_at)) ASC`
      )
      .all(period.from, period.to) as any[];
    for (const r of serviceRows) {
      if (settled.has(`service_provider:${r.provider_id}:${r.id}`)) continue;
      const key = String(r.provider_id);
      if (!providerMap.has(key)) {
        providerMap.set(key, {
          id: key,
          name: String(r.provider_display_name || r.provider_name || 'صنايعي'),
          phone: String(r.provider_phone2 || r.provider_phone || ''),
          orders_count: 0,
          gross_amount: 0,
          commission_amount: 0,
          cash_amount: 0,
          network_amount: 0,
          net_amount: 0,
          service_jobs_count: 0,
          service_gross_amount: 0,
          cargo_jobs_count: 0,
          cargo_gross_amount: 0,
          order_ids: [] as string[],
        });
      }
      const row = providerMap.get(key);
      const amount = round2(r.final_price ?? r.quoted_price ?? r.inspection_fee ?? 0);
      const commission = round2((amount * comm.home_services_commission_pct) / 100);
      row.orders_count += 1;
      row.service_jobs_count += 1;
      row.service_gross_amount = round2(row.service_gross_amount + amount);
      row.gross_amount = round2(row.gross_amount + amount);
      row.commission_amount = round2(row.commission_amount + commission);
      row.cash_amount = round2(row.cash_amount + commission);
      row.net_amount = round2(row.net_amount + (amount - commission));
      row.order_ids.push(String(r.id));
    }

  } catch (err) {
    console.error('[daily-shift] service providers failed', err);
  }

  try {
    // Loading/unloading workers (عمال تحميل وتنزيل) are craftsmen too:
    // their wage from each delivered cargo job belongs in the same
    // account, with the platform share deducted from the wage itself,
    // separately from the driver's fare (أنس). Unit wage = workers_fare
    // split over the requested worker count.
    const cargoRows = db
      .prepare(
        `SELECT id, workers_json, workers_count, workers_fare
         FROM cargo_move_requests
         WHERE status = 'delivered' AND needs_workers = 1
           AND datetime(COALESCE(delivered_at, created_at)) >= datetime(?)
           AND datetime(COALESCE(delivered_at, created_at)) <= datetime(?)
         ORDER BY datetime(COALESCE(delivered_at, created_at)) ASC`
      )
      .all(period.from, period.to) as any[];
    const providerStmt = db.prepare(
      'SELECT display_name_ar, full_name, phone FROM service_providers WHERE id = ?'
    );
    for (const cargo of cargoRows) {
      let workers: any[] = [];
      try { workers = JSON.parse(cargo.workers_json || '[]'); } catch { workers = []; }
      if (!Array.isArray(workers)) continue;
      const present = workers.filter(
        (w) => w && w.provider_id && (w.status === 'accepted' || w.status === 'arrived')
      );
      if (!present.length) continue;
      const divisor = Math.max(1, Number(cargo.workers_count) || present.length);
      const unitWage = round2(Number(cargo.workers_fare || 0) / divisor);
      if (unitWage <= 0) continue;
      for (const w of present) {
        const key = String(w.provider_id);
        if (settled.has(`service_provider:${key}:cargo:${cargo.id}`)) continue;
        if (!providerMap.has(key)) {
          const p = providerStmt.get(key) as any;
          providerMap.set(key, {
            id: key,
            name: String(w.name || p?.display_name_ar || p?.full_name || 'صنايعي'),
            phone: String(w.phone || p?.phone || ''),
            orders_count: 0,
            gross_amount: 0,
            commission_amount: 0,
            cash_amount: 0,
            network_amount: 0,
            net_amount: 0,
            service_jobs_count: 0,
            service_gross_amount: 0,
            cargo_jobs_count: 0,
            cargo_gross_amount: 0,
            order_ids: [] as string[],
          });
        }
        const row = providerMap.get(key);
        const commission = round2((unitWage * comm.home_services_commission_pct) / 100);
        row.orders_count += 1;
        row.cargo_jobs_count += 1;
        row.cargo_gross_amount = round2(row.cargo_gross_amount + unitWage);
        row.gross_amount = round2(row.gross_amount + unitWage);
        row.commission_amount = round2(row.commission_amount + commission);
        row.cash_amount = round2(row.cash_amount + commission);
        row.net_amount = round2(row.net_amount + (unitWage - commission));
        row.order_ids.push(`cargo:${cargo.id}`);
      }
    }
  } catch (err) {
    console.error('[daily-shift] cargo workers failed', err);
  }

  // Craftsmen count in the shift totals too: how much they worked and
  // how much of it is the platform share (أنس).
  for (const row of providerMap.values()) {
    totals.orders_count += row.orders_count;
    totals.gross_amount = round2(totals.gross_amount + row.gross_amount);
    totals.commission_amount = round2(totals.commission_amount + row.commission_amount);
    totals.cash_amount = round2(totals.cash_amount + row.cash_amount);
  }

  const operations = db
    .prepare('SELECT * FROM daily_shift_operations ORDER BY created_at DESC, id DESC LIMIT 200')
    .all() as any[];

  return {
    period,
    captains: [...captainMap.values()].sort((a, b) => b.gross_amount - a.gross_amount),
    merchants: [...merchantMap.values()].sort((a, b) => b.gross_amount - a.gross_amount),
    service_providers: [...providerMap.values()].sort((a, b) => b.gross_amount - a.gross_amount),
    totals,
    operations,
  };
}

export function settleDailyShiftParty(params: {
  partyType: 'captain' | 'merchant' | 'service_provider';
  partyId: string;
  from?: unknown;
  to?: unknown;
  settledBy: string;
  settledByRole: string;
}): any {
  ensureDailyShiftSchema();
  const report = buildDailyShiftReport(params.from, params.to);
  const rows = params.partyType === 'captain' ? report.captains : params.partyType === 'service_provider' ? report.service_providers : report.merchants;
  const row = rows.find((r) => r.id === params.partyId);
  if (!row || !row.orders_count) {
    throw new Error('مفيش أوردرات غير متسوية للشخص ده في فترة الوردية دي');
  }
  const id = `shift_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 10)}`;
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO daily_shift_operations
        (id, party_type, party_id, party_name, party_phone, period_start, period_end,
         orders_count, gross_amount, commission_amount, cash_amount, network_amount,
         order_ids_json, settled_by, settled_by_role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.partyType,
      row.id,
      row.name,
      row.phone || '',
      report.period.from,
      report.period.to,
      row.orders_count,
      row.gross_amount,
      row.commission_amount,
      row.cash_amount,
      row.network_amount,
      JSON.stringify(row.order_ids),
      params.settledBy,
      params.settledByRole
    );
    if (params.partyType === 'captain' && row.cash_amount > 0) {
      // Zero the captain for this shift: take the shift cash off what he
      // holds, never below zero and never touching older unsettled cash.
      db.prepare('UPDATE captains SET cash_on_hand = MAX(0, ROUND(cash_on_hand - ?, 2)) WHERE id = ?').run(
        row.cash_amount,
        row.id
      );
    }
  });
  run();
  return db.prepare('SELECT * FROM daily_shift_operations WHERE id = ?').get(id);
}

export function registerDailyShiftRoutes(app: Express): void {
  ensureDailyShiftSchema();

  app.get(
    '/api/admin/daily-shift',
    requireAuth,
    requirePermission('ledger.view', 'settlements.approve'),
    (req, res) => {
      try {
        const report = buildDailyShiftReport(req.query.from, req.query.to);
        return res.json({ ok: true, ...report });
      } catch (err: any) {
        console.error('[daily-shift] report failed', err);
        return res.status(500).json({ error: `فشل تحميل الوردية اليومية: ${err?.message || 'خطأ غير معروف'}` });
      }
    }
  );

  app.post(
    '/api/admin/daily-shift/settle',
    requireAuth,
    requirePermission('settlements.approve'),
    (req, res) => {
      const partyType = String(req.body?.party_type || '');
      const partyId = String(req.body?.party_id || '');
      if ((partyType !== 'captain' && partyType !== 'merchant' && partyType !== 'service_provider') || !partyId) {
        return res.status(400).json({ error: 'حدد الكابتن أو التاجر أو الصنايعي اللي هيتسوى' });
      }
      if (req.body?.confirm !== true) {
        return res.status(400).json({ error: 'لازم تأكيد التسوية الأول' });
      }
      try {
        const operation: any = settleDailyShiftParty({
          partyType: partyType as 'captain' | 'merchant' | 'service_provider',
          partyId,
          from: req.body?.from,
          to: req.body?.to,
          settledBy: (req as any).auth?.fullName || 'الإدارة',
          settledByRole: (req as any).auth?.role || '',
        });
        try {
          recordAuditLog({
            actor_name: (req as any).auth?.fullName || 'الإدارة',
            actor_role: (req as any).auth?.role || '',
            action: 'daily_shift_settle',
            entity_type: partyType,
            entity_id: partyId,
            details: `تسوية وردية يومية لـ${operation.party_name}: ${operation.orders_count} أوردر، إجمالي ${operation.gross_amount} ج.م، عمولة ${operation.commission_amount} ج.م، كاش ${operation.cash_amount} ج.م، شبكة ${operation.network_amount} ج.م`,
          });
        } catch (err) {
          console.error('[daily-shift] audit failed', err);
        }
        // Tell the merchant/captain his account was settled (أنس).
        notifyPartySettlement(operation).catch((err) =>
          console.error('[daily-shift] settlement notification failed', err)
        );
        return res.json({ ok: true, operation });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'فشلت التسوية' });
      }
    }
  );
}
