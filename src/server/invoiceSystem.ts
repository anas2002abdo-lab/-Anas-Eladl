import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  InvoiceDesignConfig,
  OfficialInvoiceItem,
  OfficialOrderInvoiceData,
  ProductAddonOption,
} from '../shared/types.ts';
import {
  DEFAULT_INVOICE_DESIGN,
  buildOfficialThermalInvoiceHtml,
  composeFullDeliveryAddress,
  mapPaymentMethodLabelAr,
  normalizeInvoiceDesignConfig,
  recalculateInvoiceItems,
  roundMoney,
} from '../shared/invoiceTemplate.ts';

interface OrderRow {
  id: string;
  order_number: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  merchant_id: string | null;
  merchant_name: string;
  merchant_type: string;
  captain_id: string | null;
  captain_name: string | null;
  zone_name: string;
  address_landmark: string;
  order_channel: string;
  free_order_text: string | null;
  is_express: number;
  status: string;
  subtotal: number;
  delivery_fee: number;
  discount_amount: number;
  total_amount: number;
  payment_method: string;
  items_json: string;
  created_at: string;
}

interface OrderStoreRow {
  id: string;
  order_id: string;
  merchant_id: string;
  merchant_name: string;
  merchant_type: string;
  order_channel: string;
  items_json: string;
  free_order_text: string | null;
  subtotal: number;
  prep_status: string;
}

const PRINT_TOKEN_TTL_SEC = 10 * 60; // 10 minutes short-lived print link

function getPrintSigningSecret(): string {
  const fromEnv =
    process.env.INVOICE_PRINT_SECRET ||
    process.env.JWT_SECRET ||
    process.env.SESSION_SECRET ||
    '';
  if (fromEnv.trim().length >= 16) return fromEnv.trim();
  // Stable per-process secret fallback if env var not set
  return fallbackProcessSecret;
}

const fallbackProcessSecret = crypto.randomBytes(32).toString('hex');

export function loadInvoiceDesignConfig(db: Database.Database): InvoiceDesignConfig {
  const row = db
    .prepare('SELECT config_json FROM invoice_design_settings WHERE id = ?')
    .get('default') as { config_json?: string } | undefined;
  if (!row?.config_json) return { ...DEFAULT_INVOICE_DESIGN };
  try {
    const parsed = JSON.parse(row.config_json) as Record<string, unknown>;
    return normalizeInvoiceDesignConfig(parsed);
  } catch {
    return { ...DEFAULT_INVOICE_DESIGN };
  }
}

export function saveInvoiceDesignConfig(
  db: Database.Database,
  input: Record<string, unknown>
): InvoiceDesignConfig {
  const current = loadInvoiceDesignConfig(db);
  const merged = normalizeInvoiceDesignConfig({
    ...current,
    ...input,
    template_version: 2,
  });
  db.prepare(
    `INSERT INTO invoice_design_settings (id, config_json, updated_at)
     VALUES ('default', ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = datetime('now')`
  ).run(JSON.stringify(merged));
  return merged;
}

function parseRawOrderItems(rawJson: unknown): OfficialInvoiceItem[] {
  let parsed: unknown[] = [];
  if (Array.isArray(rawJson)) {
    parsed = rawJson;
  } else if (typeof rawJson === 'string' && rawJson.trim()) {
    try {
      const val = JSON.parse(rawJson);
      if (Array.isArray(val)) parsed = val;
    } catch {
      parsed = [];
    }
  }

  const activeItems: OfficialInvoiceItem[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i];
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    // Exclude rejected items so the invoice matches actual accepted items & price
    if (String(item.status || '').toLowerCase() === 'rejected') continue;

    const name = String(item.name_ar || item.name || item.title || '').trim();
    if (!name) continue;

    const rawQty = Number(item.quantity ?? item.qty ?? 1);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? roundMoney(rawQty) : 1;

    const rawUnit = Number(item.unit_price ?? item.price);
    const rawTotal = Number(item.total_price ?? item.line_total);

    let unitPrice = Number.isFinite(rawUnit) && rawUnit >= 0 ? roundMoney(rawUnit) : 0;
    if (unitPrice === 0 && Number.isFinite(rawTotal) && rawTotal > 0 && qty > 0) {
      unitPrice = roundMoney(rawTotal / qty);
    }
    const lineTotal = roundMoney(qty * unitPrice);

    let addons: ProductAddonOption[] | undefined;
    if (Array.isArray(item.addons) && item.addons.length > 0) {
      addons = item.addons
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a) => ({
          label: String(a.label || a.name_ar || '').trim(),
          price: roundMoney(a.price),
        }))
        .filter((a) => a.label.length > 0);
    }

    activeItems.push({
      id: String(item.id || `item_${i + 1}`),
      product_id: item.product_id ? String(item.product_id) : null,
      product_code: item.product_code ? String(item.product_code) : '',
      name_ar: name,
      qty,
      unit_price: unitPrice,
      line_total: lineTotal,
      addons: addons && addons.length > 0 ? addons : undefined,
    });
  }
  return activeItems;
}

export function verifyMerchantOwnsOrder(
  db: Database.Database,
  orderId: string,
  merchantId: string
): { order: OrderRow | null; owned: boolean; storeSection: OrderStoreRow | null; totalStoresCount: number } {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as OrderRow | undefined;
  if (!order) {
    return { order: null, owned: false, storeSection: null, totalStoresCount: 0 };
  }
  const sections = db
    .prepare('SELECT * FROM order_stores WHERE order_id = ? ORDER BY sort_index ASC, rowid ASC')
    .all(orderId) as OrderStoreRow[];
  const matchingSection = sections.find((s) => s.merchant_id === merchantId) || null;
  const owned = order.merchant_id === merchantId || Boolean(matchingSection);
  return {
    order,
    owned,
    storeSection: matchingSection,
    totalStoresCount: sections.length,
  };
}

export function buildOrderInvoiceData(
  db: Database.Database,
  orderId: string,
  merchantIdScope?: string | null
): { invoice: OfficialOrderInvoiceData; owned: boolean; found: boolean } {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as OrderRow | undefined;
  if (!order) {
    return { invoice: null as unknown as OfficialOrderInvoiceData, owned: false, found: false };
  }

  const sections = db
    .prepare('SELECT * FROM order_stores WHERE order_id = ? ORDER BY sort_index ASC, rowid ASC')
    .all(orderId) as OrderStoreRow[];

  let targetSection: OrderStoreRow | null = null;
  if (merchantIdScope) {
    targetSection = sections.find((s) => s.merchant_id === merchantIdScope) || null;
    const owned = order.merchant_id === merchantIdScope || Boolean(targetSection);
    if (!owned) {
      return { invoice: null as unknown as OfficialOrderInvoiceData, owned: false, found: true };
    }
  } else if (sections.length === 1) {
    targetSection = sections[0];
  }

  const isMultiStore = sections.length > 1;
  const effectiveMerchantId = targetSection?.merchant_id || order.merchant_id || '';
  let merchantName = String(targetSection?.merchant_name || order.merchant_name || '').trim();
  if (!merchantName && effectiveMerchantId) {
    const mRow = db
      .prepare('SELECT business_name_ar FROM merchants WHERE id = ?')
      .get(effectiveMerchantId) as { business_name_ar?: string } | undefined;
    merchantName = String(mRow?.business_name_ar || '').trim();
  }

  // Pull live captain name from captains table if captain_id is set
  let captainName = String(order.captain_name || '').trim() || null;
  if (order.captain_id && !captainName) {
    const cRow = db
      .prepare('SELECT full_name FROM captains WHERE id = ?')
      .get(order.captain_id) as { full_name?: string } | undefined;
    captainName = String(cRow?.full_name || '').trim() || null;
  }

  // Pull optional extra customer address detail if registered customer has one
  let customerExtraAddress = '';
  if (order.customer_id) {
    const custRow = db
      .prepare('SELECT address_landmark FROM customers WHERE id = ?')
      .get(order.customer_id) as { address_landmark?: string } | undefined;
    customerExtraAddress = String(custRow?.address_landmark || '').trim();
  }

  const rawItems = targetSection
    ? parseRawOrderItems(targetSection.items_json)
    : parseRawOrderItems(order.items_json);

  const { items, itemsSubtotal } = recalculateInvoiceItems(rawItems);

  const effectiveFreeText = targetSection ? targetSection.free_order_text : order.free_order_text;

  // If no itemized catalog entries (e.g. free text / prescription quote), create a single clear item row without altering prices
  const finalItems: OfficialInvoiceItem[] =
    items.length > 0
      ? items
      : [
          {
            id: 'free_order_line_1',
            name_ar:
              String(effectiveFreeText || '').trim() ||
              (String(order.order_channel) === 'prescription' ? 'طلب روشتة طبية' : 'طلب مباشر'),
            qty: 1,
            unit_price: roundMoney(targetSection ? targetSection.subtotal : order.subtotal),
            line_total: roundMoney(targetSection ? targetSection.subtotal : order.subtotal),
          },
        ];

  const computedSubtotal =
    items.length > 0
      ? itemsSubtotal
      : roundMoney(targetSection ? targetSection.subtotal : order.subtotal);

  // For single-store order, include full order delivery fee, discount, and any actual extra fees (e.g. express fee)
  // For a single store inside a multi-store order, isolate store subtotal if scoped to that merchant, or keep full order totals
  const deliveryFee = isMultiStore && merchantIdScope ? 0 : roundMoney(order.delivery_fee);
  const discountAmount = isMultiStore && merchantIdScope ? 0 : roundMoney(order.discount_amount);

  let extraFees = 0;
  let extraFeesLabel = 'رسوم إضافية';
  let finalTotal = 0;

  if (isMultiStore && merchantIdScope) {
    finalTotal = computedSubtotal;
  } else {
    const expectedBaseTotal = roundMoney(computedSubtotal + deliveryFee - discountAmount);
    const storedTotal = roundMoney(order.total_amount);
    const delta = roundMoney(storedTotal - expectedBaseTotal);
    if (delta > 0.01) {
      extraFees = delta;
      extraFeesLabel = order.is_express ? 'رسوم التوصيل السريع / إضافية' : 'رسوم إضافية';
      finalTotal = storedTotal;
    } else if (storedTotal > 0 && Math.abs(delta) <= 0.01) {
      finalTotal = storedTotal;
    } else {
      finalTotal = Math.max(0, expectedBaseTotal);
    }
  }

  const deliveryAddress = composeFullDeliveryAddress(
    order.zone_name,
    order.address_landmark,
    customerExtraAddress
  );

  const invoice: OfficialOrderInvoiceData = {
    order_id: order.id,
    invoice_number: `INV-${String(order.order_number || order.id).replace(/^#/, '')}`,
    order_number: String(order.order_number || order.id),
    created_at: String(order.created_at || new Date().toISOString()),
    status: String(order.status || 'pending_merchant'),
    merchant_id: effectiveMerchantId,
    merchant_name: merchantName,
    customer_name: String(order.customer_name || '').trim(),
    customer_phone: String(order.customer_phone || '').trim(),
    zone_name: String(order.zone_name || '').trim(),
    address_landmark: String(order.address_landmark || '').trim(),
    delivery_address: deliveryAddress,
    captain_id: order.captain_id || null,
    captain_name: captainName,
    payment_method: String(order.payment_method || 'cash'),
    payment_method_label_ar: mapPaymentMethodLabelAr(order.payment_method),
    items: finalItems,
    items_subtotal: computedSubtotal,
    delivery_fee: deliveryFee,
    discount_amount: discountAmount,
    extra_fees: extraFees,
    extra_fees_label_ar: extraFees > 0 ? extraFeesLabel : undefined,
    total_amount: finalTotal,
    is_multi_store: isMultiStore,
    free_order_text: effectiveFreeText,
  };

  return { invoice, owned: true, found: true };
}

export function createSignedInvoicePrintToken(payload: {
  order_id: string;
  merchant_id: string;
}): string {
  const data = {
    order_id: payload.order_id,
    merchant_id: payload.merchant_id,
    exp: Math.floor(Date.now() / 1000) + PRINT_TOKEN_TTL_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getPrintSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedInvoicePrintToken(
  token: string
): { valid: true; order_id: string; merchant_id: string } | { valid: false; reason: string } {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return { valid: false, reason: 'invalid_format' };
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return { valid: false, reason: 'invalid_format' };

  const expectedSig = crypto
    .createHmac('sha256', getPrintSigningSecret())
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      order_id?: string;
      merchant_id?: string;
      exp?: number;
    };
    if (!parsed.order_id || !parsed.merchant_id || !parsed.exp) {
      return { valid: false, reason: 'invalid_payload' };
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return { valid: false, reason: 'expired' };
    }
    return { valid: true, order_id: parsed.order_id, merchant_id: parsed.merchant_id };
  } catch {
    return { valid: false, reason: 'invalid_json' };
  }
}

export function recordMerchantInvoiceIssuance(
  db: Database.Database,
  invoice: OfficialOrderInvoiceData,
  printedVia: string
): string {
  const existing = db
    .prepare('SELECT id FROM pos_invoices WHERE order_id = ? AND captain_id = ? LIMIT 1')
    .get(invoice.order_id, `merchant:${invoice.merchant_id}`) as { id?: string } | undefined;

  if (existing?.id) {
    db.prepare(
      `UPDATE pos_invoices
       SET items_json = ?, subtotal = ?, delivery_fee = ?, discount_amount = ?, total_amount = ?,
           payment_method = ?, printed_via = ?
       WHERE id = ?`
    ).run(
      JSON.stringify(invoice.items),
      invoice.items_subtotal,
      invoice.delivery_fee,
      invoice.discount_amount,
      invoice.total_amount,
      invoice.payment_method,
      printedVia,
      existing.id
    );
    return existing.id;
  }

  const id = `minv_${crypto.randomBytes(6).toString('hex')}`;
  const uniqueInvNum = `${invoice.invoice_number}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  db.prepare(
    `INSERT INTO pos_invoices (
      id, invoice_number, captain_id, captain_name, order_id, customer_name, customer_phone,
      items_json, subtotal, delivery_fee, discount_amount, total_amount, payment_method, printed_via
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    uniqueInvNum,
    `merchant:${invoice.merchant_id}`,
    invoice.captain_name || invoice.merchant_name || 'التاجر',
    invoice.order_id,
    invoice.customer_name || 'عميل اطلبها',
    invoice.customer_phone || '',
    JSON.stringify(invoice.items),
    invoice.items_subtotal,
    invoice.delivery_fee,
    invoice.discount_amount,
    invoice.total_amount,
    invoice.payment_method,
    printedVia
  );
  return id;
}

export { buildOfficialThermalInvoiceHtml };
