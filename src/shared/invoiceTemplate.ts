import type {
  InvoiceDesignConfig,
  InvoiceMetadataFieldKey,
  InvoiceSpacingMode,
  InvoiceTableBorderStyle,
  OfficialInvoiceItem,
  OfficialOrderInvoiceData,
} from './types.ts';

export const OTLOBHA_ORIGINAL_LOGO_PATH =
  '/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg';

export const ALL_INVOICE_METADATA_FIELDS: InvoiceMetadataFieldKey[] = [
  'order_number',
  'customer_name',
  'customer_phone',
  'delivery_address',
  'captain_name',
  'merchant_name',
];

export const INVOICE_FIELD_LABELS_AR: Record<InvoiceMetadataFieldKey, string> = {
  order_number: 'رقم الطلب',
  customer_name: 'اسم العميل',
  customer_phone: 'هاتف العميل',
  delivery_address: 'عنوان التوصيل',
  captain_name: 'اسم الطيار',
  merchant_name: 'اسم المتجر',
};

export const DEFAULT_INVOICE_DESIGN: InvoiceDesignConfig = {
  template_version: 2,
  paper_width_mm: 85,
  default_paper_width: '85mm',
  logo_url: OTLOBHA_ORIGINAL_LOGO_PATH,
  logo_size_px: 70,
  show_logo: true,
  show_order_number: true,
  show_customer_name: true,
  show_customer_phone: true,
  show_delivery_address: true,
  show_captain_info: true,
  show_merchant_name: true,
  show_items_table: true,
  show_delivery_fee: true,
  show_discount: true,
  show_extra_fees: true,
  show_payment_method: true,
  show_support_phone: true,
  show_footer_message: true,
  field_order: [...ALL_INVOICE_METADATA_FIELDS],
  font_size_base: 12,
  font_size_header: 13,
  font_size_total: 17,
  spacing_mode: 'normal',
  table_border_style: 'solid',
  support_phone: '01012345678',
  footer_message: 'شكرًا لاستخدامكم منصة اطلبها',
  header_title: 'اطلبها لتوصيل الطلبات',
  header_subtitle: '',
  footer_note: '',
  accent_color: '#000000',
  font_scale: 'normal',
  show_item_codes: false,
  show_qr_badge: false,
};

export function roundMoney(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function formatMoneyAr(val: unknown): string {
  const n = roundMoney(val);
  return `${n.toFixed(2)} ج.م`;
}

export function formatQtyDisplay(qty: unknown): string {
  const n = Number(qty);
  if (!Number.isFinite(n) || n <= 0) return '1';
  return Number.isInteger(n) ? String(n) : String(roundMoney(n));
}

export function mapPaymentMethodLabelAr(rawMethod: unknown): string {
  const pm = String(rawMethod || 'cash').trim().toLowerCase();
  switch (pm) {
    case 'cash':
    case 'cod':
      return 'نقدي عند الاستلام';
    case 'card':
    case 'bank_card':
    case 'credit_card':
    case 'online_card':
      return 'بطاقة بنكية';
    case 'network':
    case 'pos':
      return 'بطاقة بنكية / POS';
    case 'wallet':
      return 'محفظة إلكترونية';
    case 'vodafone_cash':
      return 'فودافون كاش';
    case 'instapay':
      return 'إنستا باي (InstaPay)';
    default:
      return pm ? String(rawMethod).trim() : 'نقدي عند الاستلام';
  }
}

export function normalizeFieldOrder(rawOrder: unknown): InvoiceMetadataFieldKey[] {
  const allowed = new Set<InvoiceMetadataFieldKey>(ALL_INVOICE_METADATA_FIELDS);
  const result: InvoiceMetadataFieldKey[] = [];
  if (Array.isArray(rawOrder)) {
    for (const item of rawOrder) {
      const k = String(item || '').trim() as InvoiceMetadataFieldKey;
      if (allowed.has(k) && !result.includes(k)) {
        result.push(k);
      }
    }
  }
  for (const fallbackKey of ALL_INVOICE_METADATA_FIELDS) {
    if (!result.includes(fallbackKey)) {
      result.push(fallbackKey);
    }
  }
  return result;
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeInvoiceDesignConfig(
  raw: Partial<InvoiceDesignConfig> | Record<string, unknown> | null | undefined
): InvoiceDesignConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const isLegacyV1 = Number(src.template_version || 0) < 2;

  const spacingRaw = String(src.spacing_mode || DEFAULT_INVOICE_DESIGN.spacing_mode);
  const spacingMode: InvoiceSpacingMode =
    spacingRaw === 'compact' || spacingRaw === 'relaxed' ? spacingRaw : 'normal';

  const borderRaw = String(src.table_border_style || DEFAULT_INVOICE_DESIGN.table_border_style);
  const tableBorderStyle: InvoiceTableBorderStyle =
    borderRaw === 'dashed' || borderRaw === 'minimal' ? borderRaw : 'solid';

  // Enforce 85mm as the official thermal standard (keep legacy paper width compatibility if explicitly set in v2)
  const paperWidthMm = isLegacyV1
    ? 85
    : clampInt(src.paper_width_mm ?? 85, 58, 90, 85);

  const defaultPaperWidth: '58mm' | '80mm' | '85mm' =
    paperWidthMm <= 60 ? '58mm' : paperWidthMm <= 81 ? '80mm' : '85mm';

  const rawLogo = String(src.logo_url || '').trim();
  const safeLogoUrl =
    !rawLogo || isLegacyV1
      ? OTLOBHA_ORIGINAL_LOGO_PATH
      : rawLogo.startsWith('/') ||
          rawLogo.startsWith('https://') ||
          rawLogo.startsWith('http://') ||
          rawLogo.startsWith('data:image/')
        ? rawLogo
        : OTLOBHA_ORIGINAL_LOGO_PATH;

  const rawSupportPhone = String(src.support_phone || '').trim();
  const supportPhone = rawSupportPhone || DEFAULT_INVOICE_DESIGN.support_phone;

  const rawFooter = String(src.footer_message || '').trim();
  const footerMessage =
    isLegacyV1 || !rawFooter ? DEFAULT_INVOICE_DESIGN.footer_message : rawFooter.slice(0, 140);

  return {
    template_version: 2,
    paper_width_mm: paperWidthMm,
    default_paper_width: defaultPaperWidth,
    logo_url: safeLogoUrl,
    logo_size_px: clampInt(src.logo_size_px, 40, 110, DEFAULT_INVOICE_DESIGN.logo_size_px),
    show_logo: src.show_logo === undefined ? true : Boolean(src.show_logo),
    show_order_number: src.show_order_number === undefined ? true : Boolean(src.show_order_number),
    show_customer_name: src.show_customer_name === undefined ? true : Boolean(src.show_customer_name),
    show_customer_phone: src.show_customer_phone === undefined ? true : Boolean(src.show_customer_phone),
    show_delivery_address:
      src.show_delivery_address === undefined ? true : Boolean(src.show_delivery_address),
    show_captain_info: src.show_captain_info === undefined ? true : Boolean(src.show_captain_info),
    show_merchant_name: src.show_merchant_name === undefined ? true : Boolean(src.show_merchant_name),
    show_items_table: src.show_items_table === undefined ? true : Boolean(src.show_items_table),
    show_delivery_fee: src.show_delivery_fee === undefined ? true : Boolean(src.show_delivery_fee),
    show_discount: src.show_discount === undefined ? true : Boolean(src.show_discount),
    show_extra_fees: src.show_extra_fees === undefined ? true : Boolean(src.show_extra_fees),
    show_payment_method:
      src.show_payment_method === undefined ? true : Boolean(src.show_payment_method),
    show_support_phone: src.show_support_phone === undefined ? true : Boolean(src.show_support_phone),
    show_footer_message:
      src.show_footer_message === undefined ? true : Boolean(src.show_footer_message),
    field_order: normalizeFieldOrder(src.field_order),
    font_size_base: clampInt(src.font_size_base, 9, 16, DEFAULT_INVOICE_DESIGN.font_size_base),
    font_size_header: clampInt(src.font_size_header, 10, 18, DEFAULT_INVOICE_DESIGN.font_size_header),
    font_size_total: clampInt(src.font_size_total, 14, 24, DEFAULT_INVOICE_DESIGN.font_size_total),
    spacing_mode: spacingMode,
    table_border_style: tableBorderStyle,
    support_phone: supportPhone.slice(0, 32),
    footer_message: footerMessage,
    header_title: String(src.header_title || DEFAULT_INVOICE_DESIGN.header_title).slice(0, 80),
    header_subtitle: String(src.header_subtitle || '').slice(0, 100),
    footer_note: String(src.footer_note || '').slice(0, 140),
    accent_color: '#000000',
    font_scale:
      spacingMode === 'compact' ? 'compact' : spacingMode === 'relaxed' ? 'large' : 'normal',
    show_item_codes: false,
    show_qr_badge: false,
  };
}

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatOrderNumberTag(orderNumber: unknown): string {
  const clean = String(orderNumber || '').trim();
  if (!clean) return '';
  return clean.startsWith('#') ? clean : `#${clean}`;
}

export function composeFullDeliveryAddress(
  zoneName?: string | null,
  addressLandmark?: string | null,
  extraAddress?: string | null
): string {
  const parts: string[] = [];
  const pushUnique = (val?: string | null) => {
    const t = String(val || '').trim();
    if (!t) return;
    if (!parts.some((p) => p === t || p.includes(t))) {
      parts.push(t);
    }
  };
  pushUnique(zoneName);
  pushUnique(addressLandmark);
  pushUnique(extraAddress);
  return parts.join(' — ');
}

export interface InvoiceComputedRow {
  key: InvoiceMetadataFieldKey;
  label: string;
  value: string;
  ltr?: boolean;
}

export function getVisibleMetadataRows(
  invoice: OfficialOrderInvoiceData,
  design: InvoiceDesignConfig
): InvoiceComputedRow[] {
  const rows: InvoiceComputedRow[] = [];
  const fullAddress =
    String(invoice.delivery_address || '').trim() ||
    composeFullDeliveryAddress(invoice.zone_name, invoice.address_landmark);

  for (const key of normalizeFieldOrder(design.field_order)) {
    if (key === 'order_number' && design.show_order_number) {
      const val = formatOrderNumberTag(invoice.order_number);
      if (val) rows.push({ key, label: INVOICE_FIELD_LABELS_AR.order_number, value: val, ltr: true });
    } else if (key === 'customer_name' && design.show_customer_name) {
      const val = String(invoice.customer_name || '').trim();
      if (val) rows.push({ key, label: INVOICE_FIELD_LABELS_AR.customer_name, value: val });
    } else if (key === 'customer_phone' && design.show_customer_phone) {
      const val = String(invoice.customer_phone || '').trim();
      if (val) rows.push({ key, label: INVOICE_FIELD_LABELS_AR.customer_phone, value: val, ltr: true });
    } else if (key === 'delivery_address' && design.show_delivery_address) {
      if (fullAddress) {
        rows.push({ key, label: INVOICE_FIELD_LABELS_AR.delivery_address, value: fullAddress });
      }
    } else if (key === 'captain_name' && design.show_captain_info) {
      const val = String(invoice.captain_name || '').trim();
      if (val) rows.push({ key, label: INVOICE_FIELD_LABELS_AR.captain_name, value: val });
    } else if (key === 'merchant_name' && design.show_merchant_name) {
      const val = String(invoice.merchant_name || '').trim();
      if (val) rows.push({ key, label: INVOICE_FIELD_LABELS_AR.merchant_name, value: val });
    }
  }
  return rows;
}

export function recalculateInvoiceItems(rawItems: OfficialInvoiceItem[]): {
  items: OfficialInvoiceItem[];
  itemsSubtotal: number;
} {
  const normalized: OfficialInvoiceItem[] = [];
  let sum = 0;
  for (let idx = 0; idx < rawItems.length; idx++) {
    const it = rawItems[idx];
    const name = String(it?.name_ar || '').trim();
    if (!name) continue;
    const qty = Number(it.qty);
    const safeQty = Number.isFinite(qty) && qty > 0 ? roundMoney(qty) : 1;
    const unitPrice = roundMoney(it.unit_price);
    const lineTotal = roundMoney(safeQty * unitPrice);
    sum = roundMoney(sum + lineTotal);
    normalized.push({
      id: String(it.id || `item_${idx + 1}`),
      product_id: it.product_id ?? null,
      product_code: it.product_code || '',
      name_ar: name,
      qty: safeQty,
      unit_price: unitPrice,
      line_total: lineTotal,
      addons: Array.isArray(it.addons) ? it.addons : undefined,
    });
  }
  return { items: normalized, itemsSubtotal: roundMoney(sum) };
}

const CARD_SVG_ICON = `<svg class="ftr-icon" viewBox="0 0 24 24" fill="none" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2.5"></rect><line x1="2" y1="10" x2="22" y2="10"></line><line x1="6" y1="15" x2="10" y2="15"></line><circle cx="17" cy="15" r="1.4"></circle></svg>`;

const CASH_SVG_ICON = `<svg class="ftr-icon" viewBox="0 0 24 24" fill="none" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"></rect><circle cx="12" cy="12" r="2.6"></circle><path d="M6 10v4"></path><path d="M18 10v4"></path></svg>`;

const HEADSET_SVG_ICON = `<svg class="ftr-icon" viewBox="0 0 24 24" fill="none" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 13a8 8 0 0 1 16 0"></path><rect x="2" y="13" width="3.5" height="6" rx="1.5"></rect><rect x="18.5" y="13" width="3.5" height="6" rx="1.5"></rect><path d="M20 19v1a2 2 0 0 1-2 2h-4"></path><circle cx="12.5" cy="22" r="1"></circle></svg>`;

export interface RenderThermalHtmlOptions {
  autoPrint?: boolean;
  includeToolbar?: boolean;
  logoSrcOverride?: string;
}

/**
 * Generates the official 85mm monochrome black-and-white thermal invoice HTML.
 * Uses pure white background, pure black text, auto height, and strict HTML escaping.
 */
export function buildOfficialThermalInvoiceHtml(
  invoice: OfficialOrderInvoiceData,
  designInput?: Partial<InvoiceDesignConfig>,
  options: RenderThermalHtmlOptions = {}
): string {
  const design = normalizeInvoiceDesignConfig(designInput);
  const paperMm = design.paper_width_mm || 85;
  const padY = design.spacing_mode === 'compact' ? 3 : design.spacing_mode === 'relaxed' ? 7 : 5;
  const padX = design.spacing_mode === 'compact' ? 3 : design.spacing_mode === 'relaxed' ? 5 : 4;
  const rowGap = design.spacing_mode === 'compact' ? 3 : design.spacing_mode === 'relaxed' ? 7 : 5;
  const cellPadY = design.spacing_mode === 'compact' ? 4 : design.spacing_mode === 'relaxed' ? 8 : 6;
  const sectionGap = design.spacing_mode === 'compact' ? 6 : design.spacing_mode === 'relaxed' ? 12 : 9;

  const basePx = design.font_size_base;
  const headerPx = design.font_size_header;
  const totalPx = design.font_size_total;
  const logoPx = design.logo_size_px;

  const tableBorderCss =
    design.table_border_style === 'dashed'
      ? '1.25px dashed #000000'
      : design.table_border_style === 'minimal'
        ? '1px solid #000000'
        : '1.5px solid #000000';
  const cellVerticalBorder =
    design.table_border_style === 'minimal' ? 'none' : tableBorderCss;

  const metaRows = getVisibleMetadataRows(invoice, design);
  const { items, itemsSubtotal } = recalculateInvoiceItems(invoice.items || []);
  const displaySubtotal = items.length > 0 ? itemsSubtotal : roundMoney(invoice.items_subtotal);
  const deliveryFee = roundMoney(invoice.delivery_fee);
  const discountAmount = roundMoney(invoice.discount_amount);
  const extraFees = roundMoney(invoice.extra_fees);
  const totalAmount = roundMoney(invoice.total_amount);

  const logoSrc = options.logoSrcOverride || design.logo_url || OTLOBHA_ORIGINAL_LOGO_PATH;
  const pmLower = String(invoice.payment_method || 'cash').toLowerCase();
  const paymentIconSvg = pmLower === 'cash' || pmLower === 'cod' ? CASH_SVG_ICON : CARD_SVG_ICON;
  const paymentLabel =
    String(invoice.payment_method_label_ar || '').trim() ||
    mapPaymentMethodLabelAr(invoice.payment_method);

  const showPayment = design.show_payment_method && Boolean(paymentLabel);
  const showSupport = design.show_support_phone && Boolean(String(design.support_phone || '').trim());

  const metaHtml = metaRows
    .map(
      (r) => `
      <div class="meta-row">
        <div class="meta-label">${escapeHtml(r.label)}</div>
        <div class="meta-colon">:</div>
        <div class="meta-value${r.ltr ? ' ltr-num' : ''}">${escapeHtml(r.value)}</div>
      </div>`
    )
    .join('');

  const itemsRowsHtml =
    items.length > 0
      ? items
          .map((item) => {
            const addonsHtml =
              Array.isArray(item.addons) && item.addons.length > 0
                ? `<div class="item-addons">${item.addons
                    .map((a) => {
                      const lbl = escapeHtml(a.label);
                      const p = roundMoney(a.price);
                      return p > 0 ? `${lbl} (+${p.toFixed(2)})` : lbl;
                    })
                    .join(' · ')}</div>`
                : '';
            return `
          <tr>
            <td class="col-name">
              <div class="item-title">${escapeHtml(item.name_ar)}</div>
              ${addonsHtml}
            </td>
            <td class="col-qty num">${escapeHtml(formatQtyDisplay(item.qty))}</td>
            <td class="col-price num">${escapeHtml(formatMoneyAr(item.unit_price))}</td>
            <td class="col-total num">${escapeHtml(formatMoneyAr(item.line_total))}</td>
          </tr>`;
          })
          .join('')
      : `
        <tr>
          <td class="col-name">
            <div class="item-title">${escapeHtml(invoice.free_order_text || 'طلب مباشر')}</div>
          </td>
          <td class="col-qty num">1</td>
          <td class="col-price num">${escapeHtml(formatMoneyAr(displaySubtotal))}</td>
          <td class="col-total num">${escapeHtml(formatMoneyAr(displaySubtotal))}</td>
        </tr>`;

  const toolbarHtml = options.includeToolbar
    ? `
    <div class="no-print toolbar">
      <div class="toolbar-info">
        <strong>فاتورة اطلبها الرسمية (${paperMm}mm)</strong>
        <span>طلب ${escapeHtml(formatOrderNumberTag(invoice.order_number))}</span>
      </div>
      <div class="toolbar-actions">
        <button type="button" class="btn-print" onclick="window.print()">طباعة الفاتورة الآن</button>
      </div>
    </div>`
    : '';

  const autoPrintScript = options.autoPrint
    ? `<script>
        (function () {
          function triggerPrint() {
            setTimeout(function () {
              try { window.focus(); window.print(); } catch (e) {}
            }, 350);
          }
          if (document.readyState === 'complete') {
            triggerPrint();
          } else {
            window.addEventListener('load', triggerPrint, { once: true });
          }
        })();
      </script>`
    : '';

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>فاتورة اطلبها ${escapeHtml(formatOrderNumberTag(invoice.order_number))}</title>
  <style>
    @page {
      size: ${paperMm}mm auto;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: 'Cairo', 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif;
      direction: rtl;
    }
    @media screen {
      body {
        background: #f1f5f9;
        padding: 16px 8px 36px;
        display: flex;
        flex-direction: column;
        align-items: center;
      }
      .receipt-sheet {
        box-shadow: 0 2px 14px rgba(0, 0, 0, 0.12);
        border: 1px solid #cbd5e1;
      }
    }
    @media print {
      body {
        background: #ffffff !important;
        padding: 0 !important;
        margin: 0 !important;
        display: block !important;
      }
      .no-print {
        display: none !important;
      }
      .receipt-sheet {
        box-shadow: none !important;
        border: none !important;
        margin: 0 !important;
        width: ${paperMm}mm !important;
        max-width: ${paperMm}mm !important;
      }
    }
    .toolbar {
      width: 100%;
      max-width: 420px;
      background: #111111;
      color: #ffffff;
      border-radius: 12px;
      padding: 10px 14px;
      margin-bottom: 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .toolbar-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 12px;
    }
    .toolbar-info span {
      color: #d4d4d8;
      font-size: 11px;
    }
    .btn-print {
      background: #ffffff;
      color: #000000;
      border: none;
      border-radius: 8px;
      padding: 8px 14px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
    }
    .receipt-sheet {
      width: ${paperMm}mm;
      max-width: 100%;
      background: #ffffff;
      color: #000000;
      padding: ${padY}mm ${padX}mm;
      font-size: ${basePx}px;
      line-height: 1.4;
    }
    .logo-wrap {
      text-align: center;
      margin-bottom: ${Math.max(4, sectionGap - 2)}px;
    }
    .logo-img {
      display: block;
      margin: 0 auto;
      max-height: ${logoPx}px;
      max-width: 72%;
      width: auto;
      height: auto;
      object-fit: contain;
      filter: grayscale(100%) contrast(1.45);
    }
    .solid-rule {
      border: 0;
      border-top: 1.5px solid #000000;
      margin: ${sectionGap - 2}px 0;
    }
    .dotted-rule {
      border: 0;
      border-top: 1.5px dashed #000000;
      margin: ${sectionGap}px 0;
    }
    .meta-block {
      display: flex;
      flex-direction: column;
      gap: ${rowGap}px;
    }
    .meta-row {
      display: grid;
      grid-template-columns: auto 10px 1fr;
      align-items: start;
      gap: 6px;
      font-size: ${headerPx}px;
      line-height: 1.35;
    }
    .meta-label {
      font-weight: 700;
      white-space: nowrap;
      min-width: 74px;
    }
    .meta-colon {
      font-weight: 800;
      text-align: center;
    }
    .meta-value {
      font-weight: 800;
      text-align: left;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .ltr-num {
      direction: ltr;
      unicode-bidi: isolate;
      font-variant-numeric: tabular-nums;
    }
    .items-box {
      border: ${tableBorderCss};
      border-radius: ${design.table_border_style === 'minimal' ? '2px' : '7px'};
      overflow: hidden;
      margin-top: ${sectionGap}px;
    }
    table.items-tbl {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: ${basePx}px;
    }
    table.items-tbl thead th {
      background: #eaeaea;
      color: #000000;
      font-weight: 800;
      padding: ${cellPadY}px 4px;
      border-bottom: ${tableBorderCss};
      border-left: ${cellVerticalBorder};
      text-align: center;
      font-size: ${Math.max(10, basePx)}px;
    }
    table.items-tbl thead th:last-child,
    table.items-tbl tbody td:last-child {
      border-left: none;
    }
    table.items-tbl tbody td {
      padding: ${cellPadY}px 4px;
      border-bottom: ${tableBorderCss};
      border-left: ${cellVerticalBorder};
      vertical-align: middle;
      color: #000000;
    }
    table.items-tbl tbody tr:last-child td {
      border-bottom: none;
    }
    .col-name {
      width: 43%;
      text-align: right !important;
      font-weight: 700;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .col-qty {
      width: 11%;
      text-align: center !important;
      font-weight: 800;
    }
    .col-price {
      width: 22%;
      text-align: center !important;
      font-weight: 700;
    }
    .col-total {
      width: 24%;
      text-align: center !important;
      font-weight: 800;
    }
    .num {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      font-size: ${Math.max(9.5, basePx - 0.5)}px;
    }
    .item-title {
      line-height: 1.3;
    }
    .item-addons {
      font-size: ${Math.max(9, basePx - 2)}px;
      font-weight: 600;
      margin-top: 2px;
      line-height: 1.25;
    }
    .summary-block {
      margin-top: ${sectionGap}px;
    }
    .summary-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      font-size: ${headerPx}px;
      font-weight: 800;
      padding: ${Math.max(2, rowGap - 1)}px 2px;
    }
    .summary-row .sum-val {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .grand-total-bar {
      margin-top: ${sectionGap - 1}px;
      background: #000000;
      color: #ffffff;
      border-radius: 7px;
      padding: ${Math.max(6, cellPadY + 1)}px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: ${totalPx}px;
      font-weight: 900;
      line-height: 1.25;
    }
    .grand-total-bar .grand-val {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .footer-grid {
      display: grid;
      grid-template-columns: ${showPayment && showSupport ? '1fr 1.5px 1fr' : '1fr'};
      align-items: center;
      gap: 8px;
      margin-top: ${sectionGap}px;
    }
    .footer-vsep {
      width: 1.5px;
      height: 36px;
      background: #000000;
      justify-self: center;
    }
    .footer-cell {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      text-align: right;
      min-width: 0;
    }
    .ftr-icon {
      width: 24px;
      height: 24px;
      flex-shrink: 0;
    }
    .ftr-text {
      display: flex;
      flex-direction: column;
      min-width: 0;
      line-height: 1.3;
    }
    .ftr-title {
      font-size: ${Math.max(10, basePx - 0.5)}px;
      font-weight: 700;
    }
    .ftr-val {
      font-size: ${Math.max(10.5, basePx)}px;
      font-weight: 900;
      word-break: break-word;
    }
    .closing-banner {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: ${sectionGap + 2}px;
    }
    .closing-line {
      flex: 1;
      height: 1.5px;
      background: #000000;
    }
    .closing-text {
      font-size: ${Math.max(11, headerPx - 0.5)}px;
      font-weight: 900;
      text-align: center;
      white-space: nowrap;
    }
  </style>
</head>
<body>
  ${toolbarHtml}
  <article class="receipt-sheet" role="document" aria-label="فاتورة اطلبها الحرارية">
    ${
      design.show_logo
        ? `<div class="logo-wrap">
            <img class="logo-img" src="${escapeHtml(logoSrc)}" alt="اطلبها لتوصيل الطلبات" referrerpolicy="no-referrer" />
          </div>`
        : ''
    }
    <hr class="solid-rule" />
    ${metaHtml ? `<section class="meta-block">${metaHtml}</section>` : ''}
    ${
      design.show_items_table
        ? `
      <hr class="dotted-rule" />
      <section class="items-box">
        <table class="items-tbl">
          <thead>
            <tr>
              <th class="col-name">الصنف</th>
              <th class="col-qty">العدد</th>
              <th class="col-price">السعر</th>
              <th class="col-total">الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            ${itemsRowsHtml}
          </tbody>
        </table>
      </section>`
        : ''
    }
    <section class="summary-block">
      <div class="summary-row">
        <span>مجموع الأصناف :</span>
        <span class="sum-val">${escapeHtml(formatMoneyAr(displaySubtotal))}</span>
      </div>
      ${
        design.show_delivery_fee
          ? `<hr class="dotted-rule" style="margin: ${Math.max(3, rowGap)}px 0;" />
             <div class="summary-row">
               <span>رسوم التوصيل :</span>
               <span class="sum-val">${escapeHtml(formatMoneyAr(deliveryFee))}</span>
             </div>`
          : ''
      }
      ${
        design.show_discount && discountAmount > 0
          ? `<div class="summary-row">
               <span>الخصم :</span>
               <span class="sum-val">-${escapeHtml(formatMoneyAr(discountAmount))}</span>
             </div>`
          : ''
      }
      ${
        design.show_extra_fees && extraFees > 0
          ? `<div class="summary-row">
               <span>${escapeHtml(invoice.extra_fees_label_ar || 'رسوم إضافية')} :</span>
               <span class="sum-val">${escapeHtml(formatMoneyAr(extraFees))}</span>
             </div>`
          : ''
      }
      <div class="grand-total-bar">
        <span>الإجمالي الكلي :</span>
        <span class="grand-val">${escapeHtml(formatMoneyAr(totalAmount))}</span>
      </div>
    </section>
    ${
      showPayment || showSupport
        ? `
      <hr class="dotted-rule" />
      <section class="footer-grid">
        ${
          showPayment
            ? `<div class="footer-cell">
                ${paymentIconSvg}
                <div class="ftr-text">
                  <span class="ftr-title">طريقة الدفع :</span>
                  <span class="ftr-val">${escapeHtml(paymentLabel)}</span>
                </div>
              </div>`
            : ''
        }
        ${showPayment && showSupport ? '<div class="footer-vsep"></div>' : ''}
        ${
          showSupport
            ? `<div class="footer-cell">
                <div class="ftr-text" style="text-align: center;">
                  <span class="ftr-title">خدمة العملاء</span>
                  <span class="ftr-val ltr-num">${escapeHtml(design.support_phone)}</span>
                </div>
                ${HEADSET_SVG_ICON}
              </div>`
            : ''
        }
      </section>`
        : ''
    }
    ${
      design.show_footer_message && String(design.footer_message || '').trim()
        ? `
      <div class="closing-banner">
        <span class="closing-line"></span>
        <span class="closing-text">${escapeHtml(design.footer_message)}</span>
        <span class="closing-line"></span>
      </div>`
        : ''
    }
  </article>
  ${autoPrintScript}
</body>
</html>`;
}
