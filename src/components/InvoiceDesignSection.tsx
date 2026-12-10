import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  Printer,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  InvoiceDesignConfig,
  InvoiceMetadataFieldKey,
  InvoiceSpacingMode,
  InvoiceTableBorderStyle,
  Language,
  OfficialOrderInvoiceData,
} from '../shared/types.ts';
import {
  DEFAULT_INVOICE_DESIGN,
  INVOICE_FIELD_LABELS_AR,
  OTLOBHA_ORIGINAL_LOGO_PATH,
  normalizeInvoiceDesignConfig,
} from '../shared/invoiceTemplate.ts';
import { printOfficialInvoiceViaHiddenIframe } from '../lib/bluetoothPrinter.ts';
import { ThermalInvoicePreview } from './ThermalInvoicePreview.tsx';

interface Props {
  lang: Language;
  onNotify: (msg: string) => void;
}

type PreviewMode = 'real' | 'single' | 'ten' | 'thirty' | 'long_and_discount' | 'minimal_optional';

function buildPreviewScenario(
  mode: PreviewMode,
  realInvoice: OfficialOrderInvoiceData | null
): OfficialOrderInvoiceData {
  if (mode === 'real' && realInvoice) {
    return realInvoice;
  }

  if (mode === 'single') {
    return {
      order_id: 'preview-1',
      invoice_number: 'INV-10258',
      order_number: '10258',
      created_at: new Date().toISOString(),
      status: 'ready_for_pickup',
      merchant_id: 'm1',
      merchant_name: 'مطعم الأصيل',
      customer_name: 'أحمد محمود حسن',
      customer_phone: '01012345678',
      zone_name: 'المنزلة — وسط المدينة',
      address_landmark: 'بجوار المسجد الكبير، الدور الثالث',
      delivery_address: 'المنزلة — وسط المدينة — بجوار المسجد الكبير، الدور الثالث',
      captain_id: 'c1',
      captain_name: 'محمد أحمد',
      payment_method: 'cash',
      payment_method_label_ar: 'نقدي عند الاستلام',
      items: [
        { id: '1', name_ar: 'وجبة برجر كلاسيك', qty: 1, unit_price: 80, line_total: 80 },
      ],
      items_subtotal: 80,
      delivery_fee: 15,
      discount_amount: 0,
      extra_fees: 0,
      total_amount: 95,
      is_multi_store: false,
    };
  }

  if (mode === 'ten') {
    const items = Array.from({ length: 10 }, (_, idx) => {
      const qty = (idx % 3) + 1;
      const unit = 15 + idx * 7.5;
      return {
        id: `t_${idx + 1}`,
        name_ar: `صنف طلب رقم ${idx + 1} — منتج متجر معتمد`,
        qty,
        unit_price: unit,
        line_total: Math.round(qty * unit * 100) / 100,
      };
    });
    const subtotal = Math.round(items.reduce((s, it) => s + it.line_total, 0) * 100) / 100;
    return {
      order_id: 'preview-10',
      invoice_number: 'INV-10410',
      order_number: '10410',
      created_at: new Date().toISOString(),
      status: 'ready_for_pickup',
      merchant_id: 'm1',
      merchant_name: 'سوبر ماركت البركة المركزي',
      customer_name: 'سارة عبد الرحمن علي',
      customer_phone: '01198765432',
      zone_name: 'حي المستشفى',
      address_landmark: 'عمارة النور مدخل ب الدور الرابع شقة 8',
      delivery_address: 'حي المستشفى — عمارة النور مدخل ب الدور الرابع شقة 8',
      captain_id: 'c1',
      captain_name: 'إسلام طارق',
      payment_method: 'instapay',
      payment_method_label_ar: 'إنستا باي (InstaPay)',
      items,
      items_subtotal: subtotal,
      delivery_fee: 20,
      discount_amount: 25,
      extra_fees: 0,
      total_amount: Math.round((subtotal + 20 - 25) * 100) / 100,
      is_multi_store: false,
    };
  }

  if (mode === 'thirty') {
    const items = Array.from({ length: 30 }, (_, idx) => {
      const qty = (idx % 4) + 1;
      const unit = 10 + (idx % 9) * 5;
      return {
        id: `m30_${idx + 1}`,
        name_ar: `منتج سوبر ماركت #${idx + 1} عبوة عائلية`,
        qty,
        unit_price: unit,
        line_total: Math.round(qty * unit * 100) / 100,
      };
    });
    const subtotal = Math.round(items.reduce((s, it) => s + it.line_total, 0) * 100) / 100;
    return {
      order_id: 'preview-30',
      invoice_number: 'INV-10930',
      order_number: '10930',
      created_at: new Date().toISOString(),
      status: 'ready_for_pickup',
      merchant_id: 'm1',
      merchant_name: 'هايبر المنزلة التجاري',
      customer_name: 'كريم السيد مصطفى',
      customer_phone: '01234567890',
      zone_name: 'شارع الثورة',
      address_landmark: 'أمام البنك الأهلي — برج السلام الدور الثاني',
      delivery_address: 'شارع الثورة — أمام البنك الأهلي — برج السلام الدور الثاني',
      captain_id: 'c2',
      captain_name: 'أحمد فتحي',
      payment_method: 'vodafone_cash',
      payment_method_label_ar: 'فودافون كاش',
      items,
      items_subtotal: subtotal,
      delivery_fee: 25,
      discount_amount: 40,
      extra_fees: 10,
      extra_fees_label_ar: 'رسوم التوصيل السريع / إضافية',
      total_amount: Math.round((subtotal + 25 - 40 + 10) * 100) / 100,
      is_multi_store: false,
    };
  }

  if (mode === 'minimal_optional') {
    return {
      order_id: 'preview-min',
      invoice_number: 'INV-10502',
      order_number: '10502',
      created_at: new Date().toISOString(),
      status: 'preparing',
      merchant_id: 'm1',
      merchant_name: 'صيدلية الشفاء',
      customer_name: 'محمود عادل',
      customer_phone: '01555443322',
      zone_name: 'المنزلة',
      address_landmark: '',
      delivery_address: 'المنزلة',
      captain_id: null,
      captain_name: null,
      payment_method: 'wallet',
      payment_method_label_ar: 'محفظة إلكترونية',
      items: [
        { id: '1', name_ar: 'بنادول إكسترا 24 قرص', qty: 2, unit_price: 45, line_total: 90 },
      ],
      items_subtotal: 90,
      delivery_fee: 12,
      discount_amount: 0,
      extra_fees: 0,
      total_amount: 102,
      is_multi_store: false,
    };
  }

  // Standard reference + long text + discount preview
  return {
    order_id: 'preview-std',
    invoice_number: 'INV-10258',
    order_number: '10258',
    created_at: new Date().toISOString(),
    status: 'ready_for_pickup',
    merchant_id: 'm1',
    merchant_name: 'مطعم الأصيل للمأكولات الشرقية والغربية',
    customer_name: 'عبد الله محمد إبراهيم الشرقاوي',
    customer_phone: '01012345678',
    zone_name: 'المنزلة — شارع البحر الرئيسي',
    address_landmark: 'عمارة المهندسين بجوار صيدلية الأمل، الدور الخامس شقة 12',
    delivery_address:
      'المنزلة — شارع البحر الرئيسي — عمارة المهندسين بجوار صيدلية الأمل، الدور الخامس شقة 12',
    captain_id: 'c1',
    captain_name: 'محمد أحمد',
    payment_method: 'card',
    payment_method_label_ar: 'بطاقة بنكية',
    items: [
      { id: '1', name_ar: 'وجبة برجر كلاسيك دبل تشيز مع بطاطس وصوص خاص', qty: 1, unit_price: 80, line_total: 80 },
      { id: '2', name_ar: 'بطاطس مقلية حجم عائلي', qty: 1, unit_price: 30, line_total: 30 },
      { id: '3', name_ar: 'مياه معدنية صغيرة', qty: 2, unit_price: 10, line_total: 20 },
      { id: '4', name_ar: 'مشروب غازي بارد', qty: 1, unit_price: 15, line_total: 15 },
    ],
    items_subtotal: 145,
    delivery_fee: 15,
    discount_amount: 10,
    extra_fees: 5,
    extra_fees_label_ar: 'رسوم التوصيل السريع / إضافية',
    total_amount: 155,
    is_multi_store: false,
  };
}

export const InvoiceDesignSection: React.FC<Props> = ({ lang, onNotify }) => {
  const isAr = lang === 'ar';
  const [design, setDesign] = useState<InvoiceDesignConfig>(DEFAULT_INVOICE_DESIGN);
  const [savedSnapshot, setSavedSnapshot] = useState<InvoiceDesignConfig>(DEFAULT_INVOICE_DESIGN);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('long_and_discount');
  const [realOrderInvoice, setRealOrderInvoice] = useState<OfficialOrderInvoiceData | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.getInvoiceDesign().catch(() => DEFAULT_INVOICE_DESIGN),
      api.getOrders().catch(() => []),
    ])
      .then(async ([cfg, ordersList]) => {
        if (!active) return;
        const normalized = normalizeInvoiceDesignConfig(cfg);
        setDesign(normalized);
        setSavedSnapshot(normalized);

        if (Array.isArray(ordersList) && ordersList.length > 0) {
          const firstOrder = ordersList[0] as { id?: string };
          if (firstOrder?.id) {
            try {
              const invRes = await api.getMerchantOrderInvoice(firstOrder.id);
              if (active && invRes?.invoice) {
                setRealOrderInvoice(invRes.invoice as OfficialOrderInvoiceData);
                setPreviewMode('real');
              }
            } catch {
              // ignore if no accessible order invoice
            }
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const hasUnsavedChanges = useMemo(
    () => JSON.stringify(design) !== JSON.stringify(savedSnapshot),
    [design, savedSnapshot]
  );

  const previewInvoice = useMemo(
    () => buildPreviewScenario(previewMode, realOrderInvoice),
    [previewMode, realOrderInvoice]
  );

  const moveField = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= design.field_order.length) return;
    const nextOrder = [...design.field_order];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(nextIdx, 0, moved);
    setDesign({ ...design, field_order: nextOrder });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.updateInvoiceDesign(design as unknown as Record<string, unknown>);
      const confirmed = normalizeInvoiceDesignConfig(res?.config || design);
      setDesign(confirmed);
      setSavedSnapshot(confirmed);
      onNotify(
        isAr
          ? 'تم اعتماد وحفظ إعدادات الفاتورة الرسمية (85mm) — تُطبق فورًا على جميع فواتير تطبيق التاجر'
          : 'Official 85mm invoice template saved to database'
      );
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setDesign({ ...DEFAULT_INVOICE_DESIGN });
    onNotify(
      isAr
        ? 'تمت استعادة القالب الحراري الافتراضي (85mm أبيض وأسود) — اضغط حفظ للاعتماد'
        : 'Default 85mm monochrome template restored'
    );
  };

  const visibilityToggles: Array<{ key: keyof InvoiceDesignConfig; label: string }> = [
    { key: 'show_logo', label: 'إظهار لوجو اطلبها الأصلي أعلى الفاتورة' },
    { key: 'show_order_number', label: 'رقم الطلب' },
    { key: 'show_customer_name', label: 'اسم العميل' },
    { key: 'show_customer_phone', label: 'رقم هاتف العميل' },
    { key: 'show_delivery_address', label: 'عنوان التوصيل والمنطقة والعلامة المميزة' },
    { key: 'show_captain_info', label: 'اسم الطيار (مندوب التوصيل فقط)' },
    { key: 'show_merchant_name', label: 'اسم المتجر' },
    { key: 'show_items_table', label: 'جدول الأصناف (4 أعمدة)' },
    { key: 'show_delivery_fee', label: 'سطر رسوم التوصيل' },
    { key: 'show_discount', label: 'سطر الخصومات (عند وجود خصم)' },
    { key: 'show_extra_fees', label: 'سطر الرسوم الإضافية الفعلية' },
    { key: 'show_payment_method', label: 'طريقة الدفع أسفل الفاتورة' },
    { key: 'show_support_phone', label: 'رقم خدمة عملاء اطلبها' },
    { key: 'show_footer_message', label: 'العبارة الختامية أسفل الفاتورة' },
  ];

  const fieldToggleKeyMap: Record<InvoiceMetadataFieldKey, keyof InvoiceDesignConfig> = {
    order_number: 'show_order_number',
    customer_name: 'show_customer_name',
    customer_phone: 'show_customer_phone',
    delivery_address: 'show_delivery_address',
    captain_name: 'show_captain_info',
    merchant_name: 'show_merchant_name',
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-5 h-5 text-slate-900" />
            <h2 className="text-base font-bold text-slate-900">
              {isAr ? 'إعدادات قالب الفاتورة الحرارية الرسمية (85mm)' : 'Official 85mm Thermal Invoice Template'}
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'تحكم كامل للسوبر أدمن في عناصر الفاتورة، الترتيب، الأحجام، والمسافات — تُصدر وتُطبع الفواتير من تطبيق التاجر فقط وتُطبق الإعدادات فورًا دون إعادة بناء التطبيق.'
              : 'Super Admin control over the 85mm monochrome merchant thermal invoice.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isAr ? 'استعادة الافتراضي' : 'Reset'}</span>
          </button>
          <button
            type="button"
            onClick={() => printOfficialInvoiceViaHiddenIframe(previewInvoice, design)}
            className="px-3.5 py-2 border border-slate-900 bg-white hover:bg-slate-100 text-slate-900 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{isAr ? 'اختبار الطباعة 85mm' : 'Test 85mm Print'}</span>
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={handleSave}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
          >
            {saving ? (
              <span>{isAr ? 'جاري الحفظ...' : 'Saving...'}</span>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>{isAr ? 'اعتماد وحفظ الإعدادات' : 'Save Template'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {hasUnsavedChanges && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900">
          <span className="font-semibold">
            {isAr
              ? 'لديك تعديلات غير محفوظة على قالب الفاتورة — راجع المعاينة المباشرة ثم اضغط «اعتماد وحفظ الإعدادات».'
              : 'You have unsaved changes to the invoice template.'}
          </span>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-3 py-1 bg-amber-900 text-white rounded-lg text-xs font-bold shrink-0"
          >
            {isAr ? 'حفظ الآن' : 'Save now'}
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
          {isAr ? 'جاري تحميل إعدادات القالب من قاعدة البيانات...' : 'Loading invoice settings...'}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Controls Column */}
          <div className="xl:col-span-7 space-y-4">
            {/* 1. Logo, Support Phone & Footer Copy */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                {isAr ? '1. اللوجو الأصلي وبيانات التذييل' : '1. Logo & Footer Details'}
              </h3>

              <div className="flex flex-wrap items-center gap-4">
                <div className="w-20 h-20 rounded-xl border border-slate-200 bg-white p-2 flex items-center justify-center shrink-0">
                  <img
                    src={design.logo_url || OTLOBHA_ORIGINAL_LOGO_PATH}
                    alt="لوجو اطلبها"
                    referrerPolicy="no-referrer"
                    className="max-h-full max-w-full object-contain"
                    style={{ filter: 'grayscale(100%) contrast(1.45)' }}
                  />
                </div>
                <div className="flex-1 min-w-[200px] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-bold text-slate-700">
                      {isAr ? 'حجم اللوجو أعلى الفاتورة (px)' : 'Logo Height (px)'}
                    </label>
                    <span className="font-bold tabular-nums text-slate-900">{design.logo_size_px}px</span>
                  </div>
                  <input
                    type="range"
                    min={40}
                    max={110}
                    step={2}
                    value={design.logo_size_px}
                    onChange={(e) => setDesign({ ...design, logo_size_px: Number(e.target.value) })}
                    className="w-full accent-slate-900"
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>صغير موفّر للورق (40px)</span>
                    <span>قياسي (70px)</span>
                    <span>كبير (110px)</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isAr ? 'رقم خدمة عملاء اطلبها' : 'Customer Support Phone'}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={design.support_phone}
                    onChange={(e) => setDesign({ ...design, support_phone: e.target.value })}
                    placeholder="01012345678"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold tabular-nums text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isAr ? 'العبارة الختامية أسفل الفاتورة' : 'Closing Footer Message'}
                  </label>
                  <input
                    type="text"
                    value={design.footer_message}
                    onChange={(e) => setDesign({ ...design, footer_message: e.target.value })}
                    placeholder="شكرًا لاستخدامكم منصة اطلبها"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold"
                  />
                </div>
              </div>
            </div>

            {/* 2. Typography, Spacing & Table Borders */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                {isAr ? '2. أحجام الخطوط والمسافات وحدود الجدول' : '2. Typography, Spacing & Table Borders'}
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-bold text-slate-700">خط جدول الأصناف</span>
                    <span className="font-bold tabular-nums">{design.font_size_base}px</span>
                  </div>
                  <input
                    type="range"
                    min={9}
                    max={16}
                    value={design.font_size_base}
                    onChange={(e) => setDesign({ ...design, font_size_base: Number(e.target.value) })}
                    className="w-full accent-slate-900"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-bold text-slate-700">خط بيانات الطلب</span>
                    <span className="font-bold tabular-nums">{design.font_size_header}px</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={18}
                    value={design.font_size_header}
                    onChange={(e) => setDesign({ ...design, font_size_header: Number(e.target.value) })}
                    className="w-full accent-slate-900"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-bold text-slate-700">خط الإجمالي الكلي</span>
                    <span className="font-bold tabular-nums">{design.font_size_total}px</span>
                  </div>
                  <input
                    type="range"
                    min={14}
                    max={24}
                    value={design.font_size_total}
                    onChange={(e) => setDesign({ ...design, font_size_total: Number(e.target.value) })}
                    className="w-full accent-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {isAr ? 'كثافة المسافات وتقليل الورق' : 'Spacing Density'}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'compact', label: 'مضغوط' },
                        { id: 'normal', label: 'قياسي' },
                        { id: 'relaxed', label: 'مريح' },
                      ] as Array<{ id: InvoiceSpacingMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDesign({ ...design, spacing_mode: opt.id })}
                        className={`py-2 px-2 rounded-xl text-xs font-bold border transition-colors ${
                          design.spacing_mode === opt.id
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {isAr ? 'نمط حدود جدول الأصناف' : 'Table Border Style'}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'solid', label: 'خط متصل' },
                        { id: 'dashed', label: 'خط متقطع' },
                        { id: 'minimal', label: 'أفقي فقط' },
                      ] as Array<{ id: InvoiceTableBorderStyle; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDesign({ ...design, table_border_style: opt.id })}
                        className={`py-2 px-2 rounded-xl text-xs font-bold border transition-colors ${
                          design.table_border_style === opt.id
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Field Order (Reorderable Metadata Block) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-sm font-bold text-slate-900">
                  {isAr ? '3. ترتيب بيانات الطلب والعميل والطيار والمتجر' : '3. Metadata Field Order'}
                </h3>
                <span className="text-[11px] text-slate-500">استخدم الأسهم لتغيير الترتيب</span>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {design.field_order.map((fieldKey, idx) => {
                  const toggleKey = fieldToggleKeyMap[fieldKey];
                  const isVisible = Boolean(design[toggleKey]);
                  return (
                    <div
                      key={fieldKey}
                      className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-700 font-bold tabular-nums flex items-center justify-center text-[11px]">
                          {idx + 1}
                        </span>
                        <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                          <input
                            type="checkbox"
                            checked={isVisible}
                            onChange={(e) => setDesign({ ...design, [toggleKey]: e.target.checked })}
                            className="rounded border-slate-300 accent-slate-900"
                          />
                          <span className={isVisible ? 'text-slate-900' : 'text-slate-400 line-through'}>
                            {INVOICE_FIELD_LABELS_AR[fieldKey]}
                          </span>
                        </label>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveField(idx, -1)}
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-35"
                          title="أعلى"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === design.field_order.length - 1}
                          onClick={() => moveField(idx, 1)}
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-35"
                          title="أسفل"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 4. Full Element Visibility Toggles */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                {isAr ? '4. إظهار وإخفاء جميع عناصر الفاتورة' : '4. Element Visibility Controls'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {visibilityToggles.map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center gap-2.5 px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(design[item.key])}
                      onChange={(e) => setDesign({ ...design, [item.key]: e.target.checked })}
                      className="rounded border-slate-300 accent-slate-900"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Live 85mm Thermal Receipt Preview Column */}
          <div className="xl:col-span-5 xl:sticky xl:top-4 space-y-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <Eye className="w-4 h-4" />
                  <span>{isAr ? 'معاينة حرارية مباشرة (85mm أبيض وأسود)' : 'Live 85mm Thermal Preview'}</span>
                </div>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  {design.paper_width_mm}mm · ارتفاع تلقائي
                </span>
              </div>

              {/* Scenario Switcher for Stress Testing Before Saving */}
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ...(realOrderInvoice ? [{ id: 'real' as const, label: 'أحدث طلب فعلي' }] : []),
                    { id: 'long_and_discount' as const, label: 'قياسي + خصم + نص طويل' },
                    { id: 'single' as const, label: 'صنف واحد' },
                    { id: 'ten' as const, label: '10 أصناف' },
                    { id: 'thirty' as const, label: '30 صنفًا' },
                    { id: 'minimal_optional' as const, label: 'بدون طيار/علامة' },
                  ] as Array<{ id: PreviewMode; label: string }>
                ).map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setPreviewMode(sc.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                      previewMode === sc.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>

              {/* Thermal Roll Paper Surface */}
              <div className="bg-slate-100 border border-slate-200 rounded-xl p-4 max-h-[75vh] overflow-auto">
                <ThermalInvoicePreview invoice={previewInvoice} design={design} />
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>اللوجو الأصلي فقط · أبيض وأسود حراري</span>
                </span>
                <span className="tabular-nums">{previewInvoice.items.length} صنف</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
