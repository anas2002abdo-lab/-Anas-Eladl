import type { InvoiceDesignConfig, OfficialOrderInvoiceData } from '../shared/types.ts';
import {
  DEFAULT_INVOICE_DESIGN,
  buildOfficialThermalInvoiceHtml,
  mapPaymentMethodLabelAr,
  normalizeInvoiceDesignConfig,
} from '../shared/invoiceTemplate.ts';

export { DEFAULT_INVOICE_DESIGN };

export interface PrintableInvoiceLine {
  product_code: string;
  name_ar: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

export interface PrintablePosInvoice {
  invoice_number: string;
  created_at: string;
  captain_name: string;
  captain_phone?: string;
  customer_name: string;
  customer_phone?: string;
  delivery_address?: string;
  merchant_name?: string;
  order_number?: string | null;
  items: PrintableInvoiceLine[];
  subtotal: number;
  delivery_fee: number;
  discount_amount: number;
  extra_fees?: number;
  total_amount: number;
  payment_method: string;
}

export type ThermalPaperWidth = '58mm' | '80mm' | '85mm';

const THERMAL_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

type BleDeviceLike = {
  id?: string;
  name?: string;
  gatt?: {
    connected?: boolean;
    connect: () => Promise<{
      getPrimaryServices: () => Promise<
        Array<{
          uuid: string;
          getCharacteristics: () => Promise<
            Array<{
              uuid: string;
              properties: { write?: boolean; writeWithoutResponse?: boolean };
              writeValue: (data: BufferSource) => Promise<void>;
              writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
            }>
          >;
        }>
      >;
    }>;
    disconnect?: () => void;
  };
  addEventListener?: (event: string, listener: () => void) => void;
};

type BleCharacteristicLike = {
  uuid: string;
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValue: (data: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
};

let connectedDevice: BleDeviceLike | null = null;
let connectedCharacteristic: BleCharacteristicLike | null = null;

export function isBluetoothPrinterSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof (navigator as unknown as { bluetooth?: unknown }).bluetooth !== 'undefined';
}

export function getConnectedPrinterName(): string | null {
  if (!connectedDevice || !connectedDevice.gatt?.connected || !connectedCharacteristic) {
    return null;
  }
  return connectedDevice.name || 'طابعة بلوتوث حرارية';
}

export function disconnectBluetoothPrinter(): void {
  try {
    connectedDevice?.gatt?.disconnect?.();
  } catch {
    // ignore
  }
  connectedDevice = null;
  connectedCharacteristic = null;
}

export async function connectBluetoothPrinter(): Promise<{ name: string }> {
  if (!isBluetoothPrinterSupported()) {
    throw new Error('المتصفح الحالي لا يدعم Web Bluetooth؛ يمكنك استخدام الطباعة الحرارية المباشرة (58/80mm) أو متصفح Chrome على أندرويد/الكمبيوتر.');
  }
  const bt = (navigator as unknown as {
    bluetooth: {
      requestDevice: (opts: {
        acceptAllDevices?: boolean;
        optionalServices?: string[];
      }) => Promise<BleDeviceLike>;
    };
  }).bluetooth;

  const device = await bt.requestDevice({
    acceptAllDevices: true,
    optionalServices: THERMAL_PRINTER_SERVICES,
  });

  if (!device.gatt) {
    throw new Error('الجهاز المختار لا يدعم الاتصال عبر GATT BLE.');
  }

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  let writableChar: BleCharacteristicLike | null = null;

  for (const svc of services) {
    const chars = await svc.getCharacteristics();
    for (const ch of chars) {
      if (ch.properties?.writeWithoutResponse || ch.properties?.write) {
        writableChar = ch;
        break;
      }
    }
    if (writableChar) break;
  }

  if (!writableChar) {
    throw new Error('تم الاتصال بالجهاز لكن لم يتم العثور على قناة كتابة ESC/POS متوافقة.');
  }

  connectedDevice = device;
  connectedCharacteristic = writableChar;
  device.addEventListener?.('gattserverdisconnected', () => {
    connectedDevice = null;
    connectedCharacteristic = null;
  });

  return { name: device.name || 'طابعة بلوتوث POS' };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export async function buildReceiptCanvas(
  invoice: PrintablePosInvoice,
  designInput?: Partial<InvoiceDesignConfig> | string,
  paperWidthOverride?: ThermalPaperWidth
): Promise<HTMLCanvasElement> {
  const design: InvoiceDesignConfig =
    typeof designInput === 'string'
      ? { ...DEFAULT_INVOICE_DESIGN, logo_url: designInput }
      : { ...DEFAULT_INVOICE_DESIGN, ...(designInput || {}) };

  const paperWidth: ThermalPaperWidth = paperWidthOverride || design.default_paper_width || '85mm';
  const widthPx = paperWidth === '85mm' ? 640 : paperWidth === '80mm' ? 576 : 384;
  const pad = 16;
  const contentWidth = widthPx - pad * 2;
  const isWide = paperWidth === '85mm' || paperWidth === '80mm';
  const scaleMult = design.font_scale === 'compact' ? 0.9 : design.font_scale === 'large' ? 1.12 : 1;

  const sz = (base: number) => Math.round(base * scaleMult);
  const bodyFont = `600 ${sz(isWide ? 22 : 18)}px "Cairo", "Segoe UI", Tahoma, sans-serif`;
  const smallFont = `500 ${sz(isWide ? 18 : 15)}px "Cairo", "Segoe UI", Tahoma, sans-serif`;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = widthPx;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');

  let estimatedHeight = 360;
  if (mctx) {
    mctx.font = bodyFont;
    for (const item of invoice.items) {
      const wrapped = wrapTextLines(mctx, item.name_ar, contentWidth - 110);
      estimatedHeight += Math.max(1, wrapped.length) * sz(isWide ? 28 : 24) + 30;
    }
  } else {
    estimatedHeight += invoice.items.length * 60;
  }
  estimatedHeight += 360;

  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = estimatedHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, widthPx, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  let y = 14;

  if (design.show_logo && design.logo_url) {
    const logoImg = await loadImage(design.logo_url);
    if (logoImg) {
      const targetH = isWide ? 108 : 84;
      const ratio = logoImg.width > 0 ? logoImg.height / logoImg.width : 1;
      const targetW = Math.min(contentWidth * 0.7, Math.round(targetH / (ratio || 1)));
      const drawX = Math.round((widthPx - targetW) / 2);
      ctx.drawImage(logoImg, drawX, y, targetW, targetH);
      y += targetH + 8;
    }
  }

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.font = `800 ${sz(isWide ? 26 : 21)}px "Cairo", "Segoe UI", Tahoma, sans-serif`;
  ctx.fillText(design.header_title || DEFAULT_INVOICE_DESIGN.header_title, widthPx / 2, y);
  y += sz(isWide ? 34 : 28);

  if (design.header_subtitle) {
    ctx.font = smallFont;
    ctx.fillText(design.header_subtitle, widthPx / 2, y);
    y += sz(isWide ? 26 : 22);
  }

  if (design.show_support_phone && design.support_phone) {
    ctx.font = smallFont;
    ctx.fillText(`خدمة العملاء: ${design.support_phone}`, widthPx / 2, y);
    y += sz(isWide ? 24 : 20);
  }

  const drawDivider = (dashed = true) => {
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, y + 4);
    ctx.lineTo(widthPx - pad, y + 4);
    ctx.stroke();
    ctx.restore();
    y += 14;
  };

  drawDivider(false);

  const drawPair = (rightLabel: string, leftValue: string, bold = false) => {
    ctx.font = bold ? `800 ${sz(isWide ? 21 : 17)}px "Cairo", "Segoe UI", Tahoma, sans-serif` : smallFont;
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillText(rightLabel, widthPx - pad, y);
    ctx.textAlign = 'left';
    ctx.fillText(leftValue, pad, y);
    y += sz(isWide ? 28 : 23);
  };

  drawPair('رقم الفاتورة:', invoice.invoice_number, true);
  drawPair('التاريخ:', String(invoice.created_at || '').slice(0, 16).replace('T', ' '));
  if (design.show_captain_info) {
    drawPair('الطيار:', invoice.captain_name);
    if (invoice.captain_phone) drawPair('هاتف الطيار:', invoice.captain_phone);
  }
  drawPair('العميل:', invoice.customer_name || 'عميل مباشر');
  if (invoice.customer_phone) drawPair('هاتف العميل:', invoice.customer_phone);
  if (invoice.order_number) drawPair('مرجع الطلب/المشوار:', invoice.order_number);

  drawDivider(true);

  ctx.font = `800 ${sz(isWide ? 19 : 15)}px "Cairo", "Segoe UI", Tahoma, sans-serif`;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillText('التفاصيل / الخدمة', widthPx - pad, y);
  ctx.textAlign = 'left';
  ctx.fillText('القيمة', pad, y);
  y += sz(isWide ? 28 : 22);

  drawDivider(true);

  for (const item of invoice.items) {
    ctx.font = bodyFont;
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    const lines = wrapTextLines(ctx, item.name_ar, contentWidth - 95);
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i], widthPx - pad, y);
      if (i === 0) {
        ctx.textAlign = 'left';
        ctx.fillText(`${Number(item.line_total).toFixed(2)} ج.م`, pad, y);
        ctx.textAlign = 'right';
      }
      y += sz(isWide ? 26 : 22);
    }
    ctx.font = smallFont;
    ctx.textAlign = 'right';
    const metaText = design.show_item_codes
      ? `المرجع: ${item.product_code || '-'} | ${item.qty} × ${Number(item.unit_price).toFixed(2)} ج.م`
      : `${item.qty} × ${Number(item.unit_price).toFixed(2)} ج.م`;
    ctx.fillText(metaText, widthPx - pad, y);
    y += sz(isWide ? 24 : 20);
  }

  drawDivider(true);

  drawPair('المبلغ الأساسي:', `${Number(invoice.subtotal).toFixed(2)} ج.م`);
  if (invoice.delivery_fee > 0) {
    drawPair('رسوم التوصيل:', `${Number(invoice.delivery_fee).toFixed(2)} ج.م`);
  }
  if (invoice.discount_amount > 0) {
    drawPair('الخصم:', `-${Number(invoice.discount_amount).toFixed(2)} ج.م`);
  }

  drawDivider(false);

  ctx.font = `800 ${sz(isWide ? 25 : 21)}px "Cairo", "Segoe UI", Tahoma, sans-serif`;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillText('الصافي المستحق:', widthPx - pad, y);
  ctx.textAlign = 'left';
  ctx.fillText(`${Number(invoice.total_amount).toFixed(2)} ج.م`, pad, y);
  y += sz(isWide ? 36 : 30);

  drawPair(
    'طريقة الدفع:',
    invoice.payment_method === 'cash' ? 'نقدي عند التسليم' : invoice.payment_method === 'wallet' ? 'محفظة' : invoice.payment_method
  );

  if (design.show_qr_badge) {
    y += 4;
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(pad + 18, y, contentWidth - 36, 36);
    ctx.font = `700 ${sz(isWide ? 16 : 13)}px monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(`OTLOBHA VERIFIED · ${invoice.invoice_number}`, widthPx / 2, y + 10);
    ctx.restore();
    y += 46;
  }

  y += 6;
  drawDivider(true);
  ctx.font = smallFont;
  ctx.textAlign = 'center';
  if (design.footer_message) {
    ctx.fillText(design.footer_message, widthPx / 2, y);
    y += sz(isWide ? 26 : 22);
  }
  if (design.footer_note) {
    ctx.fillText(design.footer_note, widthPx / 2, y);
    y += sz(isWide ? 24 : 20);
  }
  y += 24;

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = widthPx;
  finalCanvas.height = Math.max(200, y);
  const fctx = finalCanvas.getContext('2d');
  if (fctx) {
    fctx.fillStyle = '#FFFFFF';
    fctx.fillRect(0, 0, widthPx, finalCanvas.height);
    fctx.drawImage(canvas, 0, 0, widthPx, finalCanvas.height, 0, 0, widthPx, finalCanvas.height);
  }
  return finalCanvas;
}

export function canvasToEscPosRasterBytes(canvas: HTMLCanvasElement): Uint8Array {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new Uint8Array(0);
  const imgData = ctx.getImageData(0, 0, width, height).data;

  const widthBytes = Math.ceil(width / 8);
  const rasterSize = widthBytes * height;
  const buffer = new Uint8Array(2 + 8 + rasterSize + 6);
  let offset = 0;

  buffer[offset++] = 0x1b;
  buffer[offset++] = 0x40;

  buffer[offset++] = 0x1d;
  buffer[offset++] = 0x76;
  buffer[offset++] = 0x30;
  buffer[offset++] = 0x00;
  buffer[offset++] = widthBytes & 0xff;
  buffer[offset++] = (widthBytes >> 8) & 0xff;
  buffer[offset++] = height & 0xff;
  buffer[offset++] = (height >> 8) & 0xff;

  for (let y = 0; y < height; y += 1) {
    for (let xByte = 0; xByte < widthBytes; xByte += 1) {
      let byteVal = 0;
      for (let bit = 0; bit < 8; bit += 1) {
        const x = xByte * 8 + bit;
        if (x < width) {
          const idx = (y * width + x) * 4;
          const r = imgData[idx];
          const g = imgData[idx + 1];
          const b = imgData[idx + 2];
          const a = imgData[idx + 3];
          const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
          const isBlack = a > 100 && luminance < 165;
          if (isBlack) {
            byteVal |= 0x80 >> bit;
          }
        }
      }
      buffer[offset++] = byteVal;
    }
  }

  buffer[offset++] = 0x1b;
  buffer[offset++] = 0x64;
  buffer[offset++] = 0x04;

  buffer[offset++] = 0x1d;
  buffer[offset++] = 0x56;
  buffer[offset++] = 0x01;

  return buffer;
}

export async function sendBytesToConnectedPrinter(bytes: Uint8Array): Promise<void> {
  if (!connectedDevice || !connectedDevice.gatt?.connected || !connectedCharacteristic) {
    throw new Error('لم يتم توصيل طابعة بلوتوث بعد. اضغط «ربط طابعة بلوتوث» أولاً.');
  }
  const chunkSize = 180;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.slice(i, i + chunkSize);
    if (connectedCharacteristic.properties?.writeWithoutResponse && connectedCharacteristic.writeValueWithoutResponse) {
      await connectedCharacteristic.writeValueWithoutResponse(slice);
    } else {
      await connectedCharacteristic.writeValue(slice);
    }
    await new Promise((r) => setTimeout(r, 18));
  }
}

export async function printInvoiceViaBluetooth(
  invoice: PrintablePosInvoice,
  designOrLogo?: Partial<InvoiceDesignConfig> | string,
  paperWidth?: ThermalPaperWidth
): Promise<void> {
  const canvas = await buildReceiptCanvas(invoice, designOrLogo, paperWidth);
  const escPosBytes = canvasToEscPosRasterBytes(canvas);
  await sendBytesToConnectedPrinter(escPosBytes);
}

export async function printBluetoothTestPage(
  captainName: string,
  designOrLogo?: Partial<InvoiceDesignConfig> | string,
  paperWidth?: ThermalPaperWidth
): Promise<void> {
  const testInvoice: PrintablePosInvoice = {
    invoice_number: 'TEST-POS-01',
    created_at: new Date().toISOString(),
    captain_name: captainName,
    customer_name: 'اختبار طابعة البلوتوث',
    items: [
      {
        product_code: 'OTL-TEST',
        name_ar: 'صفحة اختبار جودة الطباعة وتصميم الفاتورة',
        qty: 1,
        unit_price: 0,
        line_total: 0,
      },
    ],
    subtotal: 0,
    delivery_fee: 0,
    discount_amount: 0,
    total_amount: 0,
    payment_method: 'cash',
  };
  await printInvoiceViaBluetooth(testInvoice, designOrLogo, paperWidth);
}

export function printOfficialInvoiceViaHiddenIframe(
  invoice: OfficialOrderInvoiceData,
  designInput?: Partial<InvoiceDesignConfig>
): void {
  const design = normalizeInvoiceDesignConfig(designInput);
  const existing = document.getElementById('otlobha-pos-print-frame');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'otlobha-pos-print-frame';
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) return;

  const html = buildOfficialThermalInvoiceHtml(invoice, design, {
    autoPrint: false,
    includeToolbar: false,
  });

  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => iframe.remove(), 4000);
    }
  }, 300);
}

export function printInvoiceViaHiddenIframe(
  invoice: PrintablePosInvoice,
  designInput?: Partial<InvoiceDesignConfig> | string,
  paperWidthOverride?: ThermalPaperWidth
): void {
  const baseDesign: Partial<InvoiceDesignConfig> =
    typeof designInput === 'string'
      ? { logo_url: designInput }
      : (designInput || {});
  const paperWidthMm =
    paperWidthOverride === '58mm'
      ? 58
      : paperWidthOverride === '80mm'
        ? 80
        : baseDesign.paper_width_mm || 85;

  const officialInvoice: OfficialOrderInvoiceData = {
    order_id: invoice.order_number || invoice.invoice_number,
    invoice_number: invoice.invoice_number,
    order_number: invoice.order_number || invoice.invoice_number,
    created_at: invoice.created_at,
    status: 'ready_for_pickup',
    merchant_id: '',
    merchant_name: invoice.merchant_name || '',
    customer_name: invoice.customer_name || '',
    customer_phone: invoice.customer_phone || '',
    zone_name: '',
    address_landmark: '',
    delivery_address: invoice.delivery_address || '',
    captain_id: null,
    captain_name: invoice.captain_name || null,
    payment_method: invoice.payment_method || 'cash',
    payment_method_label_ar: mapPaymentMethodLabelAr(invoice.payment_method),
    items: (invoice.items || []).map((it, i) => ({
      id: `line_${i + 1}`,
      product_code: it.product_code,
      name_ar: it.name_ar,
      qty: it.qty,
      unit_price: it.unit_price,
      line_total: it.line_total,
    })),
    items_subtotal: invoice.subtotal,
    delivery_fee: invoice.delivery_fee,
    discount_amount: invoice.discount_amount,
    extra_fees: invoice.extra_fees || 0,
    total_amount: invoice.total_amount,
    is_multi_store: false,
  };

  printOfficialInvoiceViaHiddenIframe(officialInvoice, {
    ...baseDesign,
    paper_width_mm: paperWidthMm,
  });
}
