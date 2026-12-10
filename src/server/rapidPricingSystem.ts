import type { Express, Request, Response } from 'express';
import * as XLSX from 'xlsx';
import { db, uid } from './db.ts';
import { ALL_ADMIN_ROLES, requireAuth, requirePermission, requireRole } from './auth.ts';

export interface RapidPricingDeps {
  invalidateStorefrontReadCache: () => void;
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
}

export type BulkPriceMode =
  | 'percent_increase'
  | 'percent_decrease'
  | 'fixed_increase'
  | 'fixed_decrease'
  | 'set_sale_percent'
  | 'clear_sale';

export type PriceRoundingStep = 'none' | '0.5' | '1' | '5';

export interface RapidPriceUndoItem {
  product_id: string;
  name_ar: string;
  prev_base_price: number;
  prev_sale_price: number | null;
  prev_is_available: boolean;
  next_base_price: number;
  next_sale_price: number | null;
  next_is_available: boolean;
}

const MAX_ALLOWED_PRICE = 1_000_000;
const MAX_BULK_ITEMS = 5000;

function roundPrice(raw: number, rounding: PriceRoundingStep): number {
  const clamped = Math.max(0, Math.min(MAX_ALLOWED_PRICE, Number.isFinite(raw) ? raw : 0));
  if (rounding === '0.5') return Number((Math.round(clamped * 2) / 2).toFixed(2));
  if (rounding === '1') return Math.round(clamped);
  if (rounding === '5') return Math.round(clamped / 5) * 5;
  return Number(clamped.toFixed(2));
}

function parseOptionalPrice(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str) return null;
  const num = Number(str.replace(/,/g, ''));
  if (!Number.isFinite(num) || num < 0 || num > MAX_ALLOWED_PRICE) {
    return NaN;
  }
  return Number(num.toFixed(2));
}

function parseOptionalBoolean(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const s = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'نعم', 'متاح', 'active', 'available'].includes(s)) return true;
  if (['0', 'false', 'no', 'n', 'لا', 'غير متاح', 'inactive', 'unavailable'].includes(s)) return false;
  return undefined;
}

function buildProductFilterQuery(params: {
  merchant_id?: string;
  category_id?: string;
  q?: string;
  filter?: string;
  product_ids?: string[];
}): { whereSql: string; bindings: unknown[]; exactCode: string } {
  const clauses: string[] = [];
  const bindings: unknown[] = [];

  const merchantId = String(params.merchant_id || '').trim();
  if (merchantId && merchantId !== 'all') {
    clauses.push('p.merchant_id = ?');
    bindings.push(merchantId);
  }

  const categoryId = String(params.category_id || '').trim();
  if (categoryId && categoryId !== 'all') {
    clauses.push('p.category_id = ?');
    bindings.push(categoryId);
  }

  if (Array.isArray(params.product_ids) && params.product_ids.length > 0) {
    const cleanIds = params.product_ids
      .map((id) => String(id || '').trim())
      .filter(Boolean)
      .slice(0, MAX_BULK_ITEMS);
    if (cleanIds.length > 0) {
      clauses.push(`p.id IN (${cleanIds.map(() => '?').join(',')})`);
      bindings.push(...cleanIds);
    }
  }

  const q = String(params.q || '').trim();
  if (q) {
    const like = `%${q}%`;
    clauses.push(
      `(p.name_ar LIKE ? OR p.name_en LIKE ? OR COALESCE(p.product_code, '') LIKE ? OR COALESCE(p.barcode, '') LIKE ? OR COALESCE(p.merchant_sku, '') LIKE ? OR p.id = ?)`
    );
    bindings.push(like, like, like, like, like, q);
  }

  const filter = String(params.filter || 'all').trim();
  if (filter === 'on_sale') {
    clauses.push('(p.sale_price IS NOT NULL AND p.sale_price < p.base_price)');
  } else if (filter === 'zero_price') {
    clauses.push('(p.base_price <= 0)');
  } else if (filter === 'unavailable') {
    clauses.push('(p.is_available = 0)');
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return { whereSql, bindings, exactCode: q };
}

function computeBulkPriceChange(
  row: { base_price: number; sale_price: number | null },
  mode: BulkPriceMode,
  value: number,
  rounding: PriceRoundingStep
): { nextBase: number; nextSale: number | null; changed: boolean } {
  const prevBase = Number(Number(row.base_price || 0).toFixed(2));
  const prevSale =
    row.sale_price !== null && row.sale_price !== undefined ? Number(Number(row.sale_price).toFixed(2)) : null;

  let nextBase = prevBase;
  let nextSale = prevSale;

  switch (mode) {
    case 'percent_increase': {
      const factor = 1 + value / 100;
      nextBase = roundPrice(prevBase * factor, rounding);
      if (prevSale !== null) {
        nextSale = roundPrice(prevSale * factor, rounding);
        if (nextSale >= nextBase) nextSale = null;
      }
      break;
    }
    case 'percent_decrease': {
      const factor = Math.max(0, 1 - value / 100);
      nextBase = roundPrice(prevBase * factor, rounding);
      if (prevSale !== null) {
        nextSale = roundPrice(prevSale * factor, rounding);
        if (nextSale >= nextBase) nextSale = null;
      }
      break;
    }
    case 'fixed_increase': {
      nextBase = roundPrice(prevBase + value, rounding);
      if (prevSale !== null) {
        nextSale = roundPrice(prevSale + value, rounding);
        if (nextSale >= nextBase) nextSale = null;
      }
      break;
    }
    case 'fixed_decrease': {
      nextBase = roundPrice(Math.max(0, prevBase - value), rounding);
      if (prevSale !== null) {
        nextSale = roundPrice(Math.max(0, prevSale - value), rounding);
        if (nextSale >= nextBase) nextSale = null;
      }
      break;
    }
    case 'set_sale_percent': {
      if (prevBase > 0 && value > 0 && value < 100) {
        const computedSale = roundPrice(prevBase * (1 - value / 100), rounding);
        nextSale = computedSale < prevBase ? computedSale : null;
      }
      break;
    }
    case 'clear_sale': {
      nextSale = null;
      break;
    }
  }

  const changed = Math.abs(nextBase - prevBase) >= 0.005 || nextSale !== prevSale;
  return { nextBase, nextSale, changed };
}

function mapProductRow(r: Record<string, unknown>) {
  const basePrice = Number(Number(r.base_price || 0).toFixed(2));
  const salePrice =
    r.sale_price !== null && r.sale_price !== undefined ? Number(Number(r.sale_price).toFixed(2)) : null;
  const discountPct =
    salePrice !== null && basePrice > 0 && salePrice < basePrice
      ? Math.round(((basePrice - salePrice) / basePrice) * 100)
      : 0;
  return {
    id: String(r.id),
    merchant_id: String(r.merchant_id || ''),
    merchant_name: String(r.merchant_name || ''),
    category_id: String(r.category_id || ''),
    category_name: String(r.category_name || ''),
    product_code: String(r.product_code || ''),
    barcode: String(r.barcode || ''),
    merchant_sku: String(r.merchant_sku || ''),
    name_ar: String(r.name_ar || ''),
    name_en: String(r.name_en || ''),
    base_price: basePrice,
    sale_price: salePrice,
    discount_pct: discountPct,
    is_offer: Boolean(r.is_offer),
    is_available: Boolean(r.is_available),
    stock_quantity: Number(r.stock_quantity || 0),
    updated_at: String(r.updated_at || ''),
  };
}

function parseRawDelimitedPriceRows(rawText: string): Array<Record<string, unknown>> {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const rows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Support tab, comma, or semicolon separated values (ID/Code/Name, BasePrice, SalePrice)
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const cols = line.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 2) continue;
    // Skip header row if first price column isn't numeric
    const firstKey = cols[0];
    const maybePrice = Number(cols[1].replace(/,/g, ''));
    if (i === 0 && !Number.isFinite(maybePrice)) {
      // Check if 6-column exported sheet format: ID, Code, Name, Merchant, Category, BasePrice, SalePrice, Available
      if (cols.length >= 6 && (cols[0].includes('معرّف') || cols[0].toLowerCase().includes('id'))) {
        continue;
      }
      continue;
    }

    if (cols.length >= 6) {
      rows.push({
        id: cols[0],
        product_code: cols[1],
        name_ar: cols[2],
        base_price: cols[5],
        sale_price: cols[6] ?? '',
        is_available: cols[7] ?? '',
      });
    } else {
      rows.push({
        lookup: firstKey,
        base_price: cols[1],
        sale_price: cols[2] ?? '',
        is_available: cols[3] ?? '',
      });
    }
  }
  return rows;
}

export function registerRapidPricingRoutes(app: Express, deps: RapidPricingDeps): void {
  const requirePricingRead = [
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    requirePermission('merchants.verify', 'pricing.manage', 'orders.view', 'pharmacy.verify_license'),
  ];
  const requirePricingWrite = [
    requireAuth,
    requireRole(...ALL_ADMIN_ROLES),
    requirePermission('merchants.verify', 'pricing.manage', 'pharmacy.verify_license'),
  ];

  // 1. Fast paginated search & filter for Rapid Price Grid + Rapid Barcode/Search mode
  app.get('/api/admin/rapid-pricing/products', ...requirePricingRead, (req: Request, res: Response) => {
    const merchant_id = String(req.query.merchant_id || 'all');
    const category_id = String(req.query.category_id || 'all');
    const q = String(req.query.q || '').trim();
    const filter = String(req.query.filter || 'all');
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 60) || 60));
    const offset = (page - 1) * limit;

    const { whereSql, bindings, exactCode } = buildProductFilterQuery({
      merchant_id,
      category_id,
      q,
      filter,
    });

    const totalRow = db
      .prepare(`SELECT COUNT(*) as c FROM products p ${whereSql}`)
      .get(...bindings) as { c: number };
    const total = Number(totalRow?.c || 0);

    // Summary stats across the current merchant/category scope (ignoring status filter)
    const scopeOnly = buildProductFilterQuery({ merchant_id, category_id, q });
    const summaryRow = db
      .prepare(
        `SELECT
           COUNT(*) as total_products,
           SUM(CASE WHEN p.sale_price IS NOT NULL AND p.sale_price < p.base_price THEN 1 ELSE 0 END) as on_sale_count,
           SUM(CASE WHEN p.base_price <= 0 THEN 1 ELSE 0 END) as zero_price_count,
           SUM(CASE WHEN p.is_available = 0 THEN 1 ELSE 0 END) as unavailable_count
         FROM products p ${scopeOnly.whereSql}`
      )
      .get(...scopeOnly.bindings) as Record<string, number> | undefined;

    const orderClause = exactCode
      ? `ORDER BY
           CASE
             WHEN LOWER(COALESCE(p.barcode, '')) = LOWER(?) THEN 0
             WHEN LOWER(COALESCE(p.product_code, '')) = LOWER(?) THEN 1
             WHEN LOWER(COALESCE(p.merchant_sku, '')) = LOWER(?) THEN 2
             WHEN LOWER(p.name_ar) = LOWER(?) THEN 3
             WHEN p.name_ar LIKE ? THEN 4
             ELSE 5
           END ASC,
           p.updated_at DESC,
           p.id ASC`
      : 'ORDER BY p.updated_at DESC, p.name_ar ASC';

    const orderBindings = exactCode ? [exactCode, exactCode, exactCode, exactCode, `${exactCode}%`] : [];

    const rows = db
      .prepare(
        `SELECT p.id, p.merchant_id, p.category_id, p.product_code, p.barcode, p.merchant_sku,
                p.name_ar, p.name_en, p.base_price, p.sale_price, p.is_offer, p.is_available,
                p.stock_quantity, p.updated_at,
                COALESCE(m.business_name_ar, '') as merchant_name,
                COALESCE(c.name_ar, '') as category_name
         FROM products p
         LEFT JOIN merchants m ON m.id = p.merchant_id
         LEFT JOIN categories c ON c.id = p.category_id
         ${whereSql}
         ${orderClause}
         LIMIT ? OFFSET ?`
      )
      .all(...bindings, ...orderBindings, limit, offset) as Array<Record<string, unknown>>;

    res.json({
      items: rows.map(mapProductRow),
      total,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        total_products: Number(summaryRow?.total_products || 0),
        on_sale_count: Number(summaryRow?.on_sale_count || 0),
        zero_price_count: Number(summaryRow?.zero_price_count || 0),
        unavailable_count: Number(summaryRow?.unavailable_count || 0),
      },
    });
  });

  // 2. Instant single-product price update (triggered on Enter)
  app.patch('/api/admin/rapid-pricing/:id', ...requirePricingWrite, (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const existing = db
      .prepare(
        `SELECT p.*, COALESCE(m.business_name_ar, '') as merchant_name, COALESCE(c.name_ar, '') as category_name
         FROM products p
         LEFT JOIN merchants m ON m.id = p.merchant_id
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    if (!existing) {
      return res.status(404).json({ error: 'المنتج غير موجود' });
    }

    const prevBase = Number(Number(existing.base_price || 0).toFixed(2));
    const prevSale =
      existing.sale_price !== null && existing.sale_price !== undefined
        ? Number(Number(existing.sale_price).toFixed(2))
        : null;
    const prevAvailable = Boolean(existing.is_available);

    let nextBase = prevBase;
    if (req.body?.base_price !== undefined) {
      const parsed = parseOptionalPrice(req.body.base_price);
      if (parsed === null || Number.isNaN(parsed)) {
        return res.status(400).json({ error: 'السعر الأساسي غير صالح — أدخل رقماً صحيحاً أكبر من أو يساوي 0' });
      }
      nextBase = parsed;
    }

    let nextSale = prevSale;
    if (req.body?.sale_price !== undefined) {
      const parsedSale = parseOptionalPrice(req.body.sale_price);
      if (Number.isNaN(parsedSale)) {
        return res.status(400).json({ error: 'سعر العرض غير صالح' });
      }
      nextSale = parsedSale;
    }

    if (nextSale !== null) {
      if (nextSale > nextBase) {
        return res.status(400).json({
          error: `سعر العرض (${nextSale} ج.م) لا يمكن أن يكون أكبر من السعر الأساسي (${nextBase} ج.م)`,
        });
      }
      if (nextSale === nextBase) {
        nextSale = null;
      }
    }

    const parsedAvail = parseOptionalBoolean(req.body?.is_available);
    const nextAvailable = parsedAvail !== undefined ? parsedAvail : prevAvailable;
    const nextIsOffer = nextSale !== null && nextSale < nextBase ? 1 : 0;

    db.prepare(
      `UPDATE products
       SET base_price = ?, sale_price = ?, is_offer = ?, is_available = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextBase, nextSale, nextIsOffer, nextAvailable ? 1 : 0, id);

    deps.invalidateStorefrontReadCache();
    deps.recordAuditLog({
      actor_name: req.auth?.fullName,
      actor_role: req.auth?.role,
      action: 'RAPID_PRICE_UPDATED',
      entity_type: 'products',
      entity_id: id,
      reason: String(req.body?.reason || 'تعديل سعر سريع'),
      details: `تعديل سريع لسعر «${String(existing.name_ar)}»: ${prevBase} -> ${nextBase} ج.م${
        nextSale !== null ? ` (عرض: ${nextSale} ج.م)` : prevSale !== null ? ' (إزالة العرض)' : ''
      }`,
    });

    deps.broadcastToRooms(['admin:all'], {
      type: 'products:price_updated',
      product_id: id,
      base_price: nextBase,
      sale_price: nextSale,
    });

    const updated = db
      .prepare(
        `SELECT p.*, COALESCE(m.business_name_ar, '') as merchant_name, COALESCE(c.name_ar, '') as category_name
         FROM products p
         LEFT JOIN merchants m ON m.id = p.merchant_id
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.id = ?`
      )
      .get(id) as Record<string, unknown>;

    const undoItem: RapidPriceUndoItem = {
      product_id: id,
      name_ar: String(existing.name_ar || ''),
      prev_base_price: prevBase,
      prev_sale_price: prevSale,
      prev_is_available: prevAvailable,
      next_base_price: nextBase,
      next_sale_price: nextSale,
      next_is_available: nextAvailable,
    };

    res.json({
      ok: true,
      product: mapProductRow(updated),
      undo_item: undoItem,
    });
  });

  // 3. Bulk Adjustment Preview (Read-only)
  app.post('/api/admin/rapid-pricing/bulk-preview', ...requirePricingRead, (req: Request, res: Response) => {
    const mode = String(req.body?.mode || '') as BulkPriceMode;
    const validModes: BulkPriceMode[] = [
      'percent_increase',
      'percent_decrease',
      'fixed_increase',
      'fixed_decrease',
      'set_sale_percent',
      'clear_sale',
    ];
    if (!validModes.includes(mode)) {
      return res.status(400).json({ error: 'نوع العملية الجماعية غير صالح' });
    }
    const rawVal = Number(req.body?.value ?? 0);
    if (mode !== 'clear_sale' && (!Number.isFinite(rawVal) || rawVal <= 0)) {
      return res.status(400).json({ error: 'أدخل قيمة موجبة صحيحة للنسبة أو المبلغ' });
    }
    if ((mode === 'percent_decrease' || mode === 'set_sale_percent') && rawVal >= 100) {
      return res.status(400).json({ error: 'النسبة المئوية للخصم يجب أن تكون أقل من 100%' });
    }
    const rounding = (['none', '0.5', '1', '5'].includes(String(req.body?.rounding || 'none'))
      ? String(req.body.rounding)
      : 'none') as PriceRoundingStep;

    const scope = (req.body?.scope || {}) as Record<string, unknown>;
    const { whereSql, bindings } = buildProductFilterQuery({
      merchant_id: String(scope.merchant_id || 'all'),
      category_id: String(scope.category_id || 'all'),
      q: String(scope.q || ''),
      filter: String(scope.filter || 'all'),
      product_ids: Array.isArray(scope.product_ids) ? scope.product_ids.map(String) : undefined,
    });

    const rows = db
      .prepare(
        `SELECT p.id, p.name_ar, p.base_price, p.sale_price, COALESCE(m.business_name_ar, '') as merchant_name
         FROM products p
         LEFT JOIN merchants m ON m.id = p.merchant_id
         ${whereSql}
         ORDER BY p.updated_at DESC
         LIMIT ?`
      )
      .all(...bindings, MAX_BULK_ITEMS) as Array<{
      id: string;
      name_ar: string;
      base_price: number;
      sale_price: number | null;
      merchant_name: string;
    }>;

    let changedCount = 0;
    let totalDiffPct = 0;
    const sample: Array<Record<string, unknown>> = [];

    for (const r of rows) {
      const calc = computeBulkPriceChange(r, mode, rawVal, rounding);
      if (calc.changed) {
        changedCount++;
        const prevEffective = r.sale_price !== null && r.sale_price < r.base_price ? r.sale_price : r.base_price;
        const nextEffective = calc.nextSale !== null && calc.nextSale < calc.nextBase ? calc.nextSale : calc.nextBase;
        const diffAmount = Number((nextEffective - prevEffective).toFixed(2));
        const diffPct = prevEffective > 0 ? Number(((diffAmount / prevEffective) * 100).toFixed(1)) : 0;
        totalDiffPct += diffPct;
        if (sample.length < 30) {
          sample.push({
            id: r.id,
            name_ar: r.name_ar,
            merchant_name: r.merchant_name,
            prev_base_price: Number(Number(r.base_price).toFixed(2)),
            next_base_price: calc.nextBase,
            prev_sale_price: r.sale_price !== null ? Number(Number(r.sale_price).toFixed(2)) : null,
            next_sale_price: calc.nextSale,
            diff_amount: diffAmount,
            diff_pct: diffPct,
          });
        }
      }
    }

    res.json({
      total_matched: rows.length,
      changed_count: changedCount,
      avg_diff_pct: changedCount > 0 ? Number((totalDiffPct / changedCount).toFixed(1)) : 0,
      sample,
    });
  });

  // 4. Bulk Adjustment Apply (Atomic Transaction + Undo Snapshot)
  app.post('/api/admin/rapid-pricing/bulk-apply', ...requirePricingWrite, (req: Request, res: Response) => {
    const mode = String(req.body?.mode || '') as BulkPriceMode;
    const validModes: BulkPriceMode[] = [
      'percent_increase',
      'percent_decrease',
      'fixed_increase',
      'fixed_decrease',
      'set_sale_percent',
      'clear_sale',
    ];
    if (!validModes.includes(mode)) {
      return res.status(400).json({ error: 'نوع العملية الجماعية غير صالح' });
    }
    const rawVal = Number(req.body?.value ?? 0);
    if (mode !== 'clear_sale' && (!Number.isFinite(rawVal) || rawVal <= 0)) {
      return res.status(400).json({ error: 'أدخل قيمة موجبة صحيحة للنسبة أو المبلغ' });
    }
    if ((mode === 'percent_decrease' || mode === 'set_sale_percent') && rawVal >= 100) {
      return res.status(400).json({ error: 'النسبة المئوية للخصم يجب أن تكون أقل من 100%' });
    }
    const rounding = (['none', '0.5', '1', '5'].includes(String(req.body?.rounding || 'none'))
      ? String(req.body.rounding)
      : 'none') as PriceRoundingStep;

    const scope = (req.body?.scope || {}) as Record<string, unknown>;
    const { whereSql, bindings } = buildProductFilterQuery({
      merchant_id: String(scope.merchant_id || 'all'),
      category_id: String(scope.category_id || 'all'),
      q: String(scope.q || ''),
      filter: String(scope.filter || 'all'),
      product_ids: Array.isArray(scope.product_ids) ? scope.product_ids.map(String) : undefined,
    });

    const rows = db
      .prepare(
        `SELECT p.id, p.name_ar, p.base_price, p.sale_price, p.is_available
         FROM products p
         ${whereSql}
         LIMIT ?`
      )
      .all(...bindings, MAX_BULK_ITEMS) as Array<{
      id: string;
      name_ar: string;
      base_price: number;
      sale_price: number | null;
      is_available: number;
    }>;

    const batchId = uid('pbatch');
    const undoItems: RapidPriceUndoItem[] = [];
    const updateStmt = db.prepare(
      `UPDATE products
       SET base_price = ?, sale_price = ?, is_offer = ?, updated_at = datetime('now')
       WHERE id = ?`
    );

    const runTx = db.transaction(() => {
      for (const r of rows) {
        const calc = computeBulkPriceChange(r, mode, rawVal, rounding);
        if (!calc.changed) continue;
        const nextIsOffer = calc.nextSale !== null && calc.nextSale < calc.nextBase ? 1 : 0;
        updateStmt.run(calc.nextBase, calc.nextSale, nextIsOffer, r.id);
        undoItems.push({
          product_id: r.id,
          name_ar: r.name_ar,
          prev_base_price: Number(Number(r.base_price).toFixed(2)),
          prev_sale_price: r.sale_price !== null ? Number(Number(r.sale_price).toFixed(2)) : null,
          prev_is_available: Boolean(r.is_available),
          next_base_price: calc.nextBase,
          next_sale_price: calc.nextSale,
          next_is_available: Boolean(r.is_available),
        });
      }
    });

    runTx();

    if (undoItems.length > 0) {
      deps.invalidateStorefrontReadCache();
      deps.recordAuditLog({
        actor_name: req.auth?.fullName,
        actor_role: req.auth?.role,
        action: 'RAPID_PRICE_BULK_APPLY',
        entity_type: 'products',
        entity_id: batchId,
        reason: String(req.body?.reason || `تعديل جماعي (${mode}: ${rawVal})`),
        details: `تعديل جماعي لـ ${undoItems.length} منتج — العملية: ${mode} بقيمة ${rawVal} (تقريب: ${rounding})`,
      });
      deps.broadcastToRooms(['admin:all'], {
        type: 'products:price_updated',
        batch_id: batchId,
        updated_count: undoItems.length,
      });
    }

    res.json({
      ok: true,
      batch_id: batchId,
      updated_count: undoItems.length,
      undo_items: undoItems,
    });
  });

  // 5. Export Filtered Price Sheet (.xlsx)
  app.get('/api/admin/rapid-pricing/export.xlsx', ...requirePricingRead, (req: Request, res: Response) => {
    const { whereSql, bindings } = buildProductFilterQuery({
      merchant_id: String(req.query.merchant_id || 'all'),
      category_id: String(req.query.category_id || 'all'),
      q: String(req.query.q || ''),
      filter: String(req.query.filter || 'all'),
    });

    const rows = db
      .prepare(
        `SELECT p.id, p.product_code, p.barcode, p.name_ar, p.base_price, p.sale_price, p.is_available,
                COALESCE(m.business_name_ar, '') as merchant_name,
                COALESCE(c.name_ar, '') as category_name
         FROM products p
         LEFT JOIN merchants m ON m.id = p.merchant_id
         LEFT JOIN categories c ON c.id = p.category_id
         ${whereSql}
         ORDER BY m.business_name_ar ASC, c.name_ar ASC, p.name_ar ASC
         LIMIT ?`
      )
      .all(...bindings, MAX_BULK_ITEMS) as Array<Record<string, unknown>>;

    const sheetRows = rows.map((r) => ({
      'معرّف المنتج (ID)': String(r.id || ''),
      'كود / باركود': String(r.barcode || r.product_code || ''),
      'اسم المنتج': String(r.name_ar || ''),
      'المتجر': String(r.merchant_name || ''),
      'القسم': String(r.category_name || ''),
      'السعر الأساسي (ج.م)': Number(Number(r.base_price || 0).toFixed(2)),
      'سعر العرض (اختياري)':
        r.sale_price !== null && r.sale_price !== undefined ? Number(Number(r.sale_price).toFixed(2)) : '',
      'متاح (نعم/لا)': Boolean(r.is_available) ? 'نعم' : 'لا',
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(
      sheetRows.length > 0
        ? sheetRows
        : [
            {
              'معرّف المنتج (ID)': '',
              'كود / باركود': '',
              'اسم المنتج': '',
              'المتجر': '',
              'القسم': '',
              'السعر الأساسي (ج.م)': 0,
              'سعر العرض (اختياري)': '',
              'متاح (نعم/لا)': 'نعم',
            },
          ]
    );
    ws['!cols'] = [
      { wch: 22 },
      { wch: 18 },
      { wch: 36 },
      { wch: 24 },
      { wch: 20 },
      { wch: 18 },
      { wch: 18 },
      { wch: 14 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, 'قائمة الأسعار');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="otlobha_prices_export.xlsx"');
    res.send(buffer);
  });

  // 6. Excel / CSV Diff Preview (Read-only — returns ONLY changed rows!)
  app.post('/api/admin/rapid-pricing/excel-preview', ...requirePricingRead, (req: Request, res: Response) => {
    const merchantScope = String(req.body?.merchant_id || 'all').trim();
    const incomingRows: Array<Record<string, unknown>> = Array.isArray(req.body?.rows)
      ? req.body.rows.slice(0, MAX_BULK_ITEMS)
      : typeof req.body?.raw_text === 'string'
      ? parseRawDelimitedPriceRows(req.body.raw_text).slice(0, MAX_BULK_ITEMS)
      : [];

    if (incomingRows.length === 0) {
      return res.status(400).json({ error: 'لم يتم العثور على صفوف صالحة في الملف أو النص المرفق' });
    }

    const scopeWhere = merchantScope && merchantScope !== 'all' ? 'WHERE p.merchant_id = ?' : '';
    const scopeBindings = merchantScope && merchantScope !== 'all' ? [merchantScope] : [];
    const dbProducts = db
      .prepare(
        `SELECT p.id, p.merchant_id, p.product_code, p.barcode, p.merchant_sku, p.name_ar,
                p.base_price, p.sale_price, p.is_available,
                COALESCE(m.business_name_ar, '') as merchant_name
         FROM products p
         LEFT JOIN merchants m ON m.id = p.merchant_id
         ${scopeWhere}`
      )
      .all(...scopeBindings) as Array<Record<string, unknown>>;

    const byId = new Map<string, Record<string, unknown>>();
    const byCode = new Map<string, Record<string, unknown>>();
    const byBarcode = new Map<string, Record<string, unknown>>();
    const byName = new Map<string, Record<string, unknown>>();

    for (const p of dbProducts) {
      byId.set(String(p.id).trim(), p);
      if (p.product_code) byCode.set(String(p.product_code).trim().toLowerCase(), p);
      if (p.barcode) byBarcode.set(String(p.barcode).trim().toLowerCase(), p);
      if (p.merchant_sku) byCode.set(String(p.merchant_sku).trim().toLowerCase(), p);
      if (p.name_ar) byName.set(String(p.name_ar).trim().toLowerCase(), p);
    }

    const changes: Array<Record<string, unknown>> = [];
    const notFoundRows: Array<{ row_index: number; identifier: string }> = [];
    const invalidRows: Array<{ row_index: number; identifier: string; reason: string }> = [];
    let unchangedCount = 0;
    const seenProductIds = new Set<string>();

    for (let idx = 0; idx < incomingRows.length; idx++) {
      const r = incomingRows[idx];
      const rowNum = idx + 2;
      const idVal = String(r.id || r['معرّف المنتج (ID)'] || '').trim();
      const codeVal = String(r.product_code || r.barcode || r['كود / باركود'] || r.lookup || '').trim();
      const nameVal = String(r.name_ar || r['اسم المنتج'] || r.lookup || '').trim();
      const identifier = idVal || codeVal || nameVal || `صف #${rowNum}`;

      let matched: Record<string, unknown> | undefined;
      if (idVal && byId.has(idVal)) matched = byId.get(idVal);
      else if (codeVal && byId.has(codeVal)) matched = byId.get(codeVal);
      else if (codeVal && byBarcode.has(codeVal.toLowerCase())) matched = byBarcode.get(codeVal.toLowerCase());
      else if (codeVal && byCode.has(codeVal.toLowerCase())) matched = byCode.get(codeVal.toLowerCase());
      else if (nameVal && byName.has(nameVal.toLowerCase())) matched = byName.get(nameVal.toLowerCase());

      if (!matched) {
        notFoundRows.push({ row_index: rowNum, identifier });
        continue;
      }

      const prodId = String(matched.id);
      if (seenProductIds.has(prodId)) continue;
      seenProductIds.add(prodId);

      const rawBase = r.base_price ?? r.price ?? r['السعر الأساسي (ج.م)'] ?? r['السعر'];
      const rawSale = r.sale_price ?? r['سعر العرض (اختياري)'] ?? r['سعر العرض'];
      const rawAvail = r.is_available ?? r['متاح (نعم/لا)'];

      const parsedBase = parseOptionalPrice(rawBase);
      if (parsedBase === null || Number.isNaN(parsedBase)) {
        invalidRows.push({ row_index: rowNum, identifier, reason: 'السعر الأساسي غير صالح' });
        continue;
      }

      let parsedSale: number | null =
        matched.sale_price !== null && matched.sale_price !== undefined
          ? Number(Number(matched.sale_price).toFixed(2))
          : null;
      if (rawSale !== undefined) {
        const s = parseOptionalPrice(rawSale);
        if (Number.isNaN(s)) {
          invalidRows.push({ row_index: rowNum, identifier, reason: 'سعر العرض غير صالح' });
          continue;
        }
        parsedSale = s;
      }
      if (parsedSale !== null && parsedSale > parsedBase) {
        invalidRows.push({ row_index: rowNum, identifier, reason: 'سعر العرض أكبر من السعر الأساسي' });
        continue;
      }
      if (parsedSale !== null && parsedSale === parsedBase) {
        parsedSale = null;
      }

      const prevBase = Number(Number(matched.base_price || 0).toFixed(2));
      const prevSale =
        matched.sale_price !== null && matched.sale_price !== undefined
          ? Number(Number(matched.sale_price).toFixed(2))
          : null;
      const prevAvail = Boolean(matched.is_available);
      const parsedAvail = parseOptionalBoolean(rawAvail);
      const nextAvail = parsedAvail !== undefined ? parsedAvail : prevAvail;

      const changed =
        Math.abs(parsedBase - prevBase) >= 0.005 || parsedSale !== prevSale || nextAvail !== prevAvail;

      if (!changed) {
        unchangedCount++;
        continue;
      }

      const diffAmount = Number((parsedBase - prevBase).toFixed(2));
      const diffPct = prevBase > 0 ? Number(((diffAmount / prevBase) * 100).toFixed(1)) : 0;

      changes.push({
        product_id: prodId,
        name_ar: String(matched.name_ar || ''),
        merchant_name: String(matched.merchant_name || ''),
        product_code: String(matched.barcode || matched.product_code || ''),
        prev_base_price: prevBase,
        next_base_price: parsedBase,
        prev_sale_price: prevSale,
        next_sale_price: parsedSale,
        prev_is_available: prevAvail,
        next_is_available: nextAvail,
        diff_amount: diffAmount,
        diff_pct: diffPct,
      });
    }

    res.json({
      total_rows: incomingRows.length,
      changed_count: changes.length,
      unchanged_count: unchangedCount,
      not_found_count: notFoundRows.length,
      invalid_count: invalidRows.length,
      changes,
      not_found_rows: notFoundRows.slice(0, 30),
      invalid_rows: invalidRows.slice(0, 30),
    });
  });

  // 7. Apply Confirmed Excel Diff Changes (Atomic Transaction + Undo Snapshot)
  app.post('/api/admin/rapid-pricing/excel-apply', ...requirePricingWrite, (req: Request, res: Response) => {
    const incoming = Array.isArray(req.body?.changes) ? req.body.changes.slice(0, MAX_BULK_ITEMS) : [];
    if (incoming.length === 0) {
      return res.status(400).json({ error: 'لا توجد تعديلات لتطبيقها' });
    }

    const batchId = uid('pxlsx');
    const undoItems: RapidPriceUndoItem[] = [];
    const selectStmt = db.prepare('SELECT id, name_ar, base_price, sale_price, is_available FROM products WHERE id = ?');
    const updateStmt = db.prepare(
      `UPDATE products
       SET base_price = ?, sale_price = ?, is_offer = ?, is_available = ?, updated_at = datetime('now')
       WHERE id = ?`
    );

    const runTx = db.transaction(() => {
      for (const ch of incoming as Array<Record<string, unknown>>) {
        const prodId = String(ch.product_id || '').trim();
        if (!prodId) continue;
        const existing = selectStmt.get(prodId) as
          | { id: string; name_ar: string; base_price: number; sale_price: number | null; is_available: number }
          | undefined;
        if (!existing) continue;

        const nextBase = parseOptionalPrice(ch.next_base_price ?? ch.base_price);
        if (nextBase === null || Number.isNaN(nextBase)) continue;
        let nextSale = parseOptionalPrice(ch.next_sale_price ?? ch.sale_price);
        if (Number.isNaN(nextSale)) continue;
        if (nextSale !== null && nextSale >= nextBase) nextSale = null;

        const parsedAvail = parseOptionalBoolean(ch.next_is_available ?? ch.is_available);
        const nextAvail = parsedAvail !== undefined ? parsedAvail : Boolean(existing.is_available);
        const nextIsOffer = nextSale !== null && nextSale < nextBase ? 1 : 0;

        updateStmt.run(nextBase, nextSale, nextIsOffer, nextAvail ? 1 : 0, prodId);
        undoItems.push({
          product_id: prodId,
          name_ar: existing.name_ar,
          prev_base_price: Number(Number(existing.base_price).toFixed(2)),
          prev_sale_price: existing.sale_price !== null ? Number(Number(existing.sale_price).toFixed(2)) : null,
          prev_is_available: Boolean(existing.is_available),
          next_base_price: nextBase,
          next_sale_price: nextSale,
          next_is_available: nextAvail,
        });
      }
    });

    runTx();

    if (undoItems.length > 0) {
      deps.invalidateStorefrontReadCache();
      deps.recordAuditLog({
        actor_name: req.auth?.fullName,
        actor_role: req.auth?.role,
        action: 'RAPID_PRICE_EXCEL_APPLY',
        entity_type: 'products',
        entity_id: batchId,
        reason: `تحديث سريع للأسعار من ملف ${String(req.body?.file_name || 'Excel')}`,
        details: `تحديث أسعار ${undoItems.length} منتج عبر استيراد فروقات Excel`,
      });
      deps.broadcastToRooms(['admin:all'], {
        type: 'products:price_updated',
        batch_id: batchId,
        updated_count: undoItems.length,
      });
    }

    res.json({
      ok: true,
      batch_id: batchId,
      updated_count: undoItems.length,
      undo_items: undoItems,
    });
  });

  // 8. Instant Undo for a Single Product or Entire Batch
  app.post('/api/admin/rapid-pricing/undo', ...requirePricingWrite, (req: Request, res: Response) => {
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, MAX_BULK_ITEMS) : [];
    if (items.length === 0) {
      return res.status(400).json({ error: 'لا توجد بيانات للتراجع عنها' });
    }

    const updateStmt = db.prepare(
      `UPDATE products
       SET base_price = ?, sale_price = ?, is_offer = ?, is_available = COALESCE(?, is_available), updated_at = datetime('now')
       WHERE id = ?`
    );

    let restoredCount = 0;
    const runTx = db.transaction(() => {
      for (const it of items as Array<Record<string, unknown>>) {
        const prodId = String(it.product_id || '').trim();
        if (!prodId) continue;
        const prevBase = parseOptionalPrice(it.prev_base_price);
        if (prevBase === null || Number.isNaN(prevBase)) continue;
        let prevSale = parseOptionalPrice(it.prev_sale_price);
        if (Number.isNaN(prevSale)) prevSale = null;
        if (prevSale !== null && prevSale >= prevBase) prevSale = null;
        const prevAvail = parseOptionalBoolean(it.prev_is_available);
        const isOffer = prevSale !== null && prevSale < prevBase ? 1 : 0;

        const info = updateStmt.run(
          prevBase,
          prevSale,
          isOffer,
          prevAvail !== undefined ? (prevAvail ? 1 : 0) : null,
          prodId
        );
        if (info.changes > 0) restoredCount++;
      }
    });

    runTx();

    if (restoredCount > 0) {
      deps.invalidateStorefrontReadCache();
      deps.recordAuditLog({
        actor_name: req.auth?.fullName,
        actor_role: req.auth?.role,
        action: 'RAPID_PRICE_UNDO',
        entity_type: 'products',
        entity_id: uid('pundo'),
        reason: String(req.body?.label || 'تراجع عن تعديل أسعار'),
        details: `تم التراجع واستعادة الأسعار السابقة لـ ${restoredCount} منتج`,
      });
      deps.broadcastToRooms(['admin:all'], {
        type: 'products:price_updated',
        restored_count: restoredCount,
      });
    }

    res.json({ ok: true, restored_count: restoredCount });
  });
}
