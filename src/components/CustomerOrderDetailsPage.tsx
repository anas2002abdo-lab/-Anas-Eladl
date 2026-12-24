import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  Bike,
  Check,
  ChefHat,
  ChevronRight,
  CreditCard,
  Headphones,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  RefreshCw,
  ShoppingBag,
  Star,
  Store,
  Timer,
  User,
  Wallet,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatSelectedAddonsSummary } from '../shared/productAddons.ts';
import type { OrderRecord } from '../shared/types.ts';

interface CustomerOrderDetailsPageProps {
  orderId: string;
  initialOrder?: OrderRecord | null;
  isRated?: boolean;
  ratingValue?: number | null;
  onBack: () => void;
  onOpenChat: (orderId: string) => void;
  onRateCaptain?: (order: OrderRecord) => void;
}

interface TrackingPayload {
  order?: OrderRecord;
  store_summary?: {
    store_count?: number;
    picked_up_count?: number;
    all_picked_up?: boolean;
    stores?: Array<{
      id: string;
      merchant_id: string;
      merchant_name: string;
      prep_status: string;
      captain_picked_up_at?: string | null;
      subtotal?: number;
      items?: Array<{
        id?: string;
        name_ar?: string;
        quantity?: number;
        unit_price?: number;
        total_price?: number;
        status?: string;
        rejection_reason?: string | null;
        addons?: unknown;
      }>;
      free_order_text?: string | null;
    }>;
  } | null;
  captain_assigned?: boolean;
  captain_info?: {
    id: string;
    full_name?: string | null;
    phone?: string | null;
    rating_avg?: number | null;
    vehicle_type?: string | null;
    vehicle_model?: string | null;
    plate_number?: string | null;
    availability_status?: string | null;
  } | null;
  merchant_info?: {
    id: string | null;
    name: string | null;
    branch_name: string | null;
    zone_name: string | null;
    address_detail: string | null;
    full_address: string | null;
    phone: string | null;
    image_url: string | null;
  } | null;
  support_phone?: string | null;
  eta_summary?: {
    eta_min?: number | null;
    distance_to_customer_km?: number | null;
    distance_to_store_km?: number | null;
    eta_arrival_time?: string | null;
    note_ar?: string | null;
  } | null;
}

const LOGO_URL = '/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg';

function formatMoney(v: unknown): string {
  const num = Number(v ?? 0);
  if (!Number.isFinite(num)) return '0.00';
  return num.toFixed(2);
}

function getVehicleTypeLabel(type?: string | null, model?: string | null): string {
  const rawType = String(type || '').trim().toLowerCase();
  const rawModel = String(model || '').trim();
  const map: Record<string, string> = {
    moto: 'موتوسيكل',
    motorcycle: 'موتوسيكل',
    bike: 'دراجة',
    bicycle: 'دراجة',
    scooter: 'سكوتر',
    toktok: 'توكتوك',
    tuktuk: 'توكتوك',
    car: 'سيارة',
    van: 'فان',
  };
  if (rawType && map[rawType]) return map[rawType];
  if (rawModel) return rawModel;
  return 'موتوسيكل';
}

function getPaymentMethodMeta(method?: string | null): { label: string; kind: 'cash' | 'card' | 'wallet' } {
  const raw = String(method || 'cash').trim().toLowerCase();
  if (raw === 'card' || raw === 'visa' || raw === 'mastercard' || raw === 'bank_card') {
    return { label: 'بطاقة بنكية', kind: 'card' };
  }
  if (raw === 'vodafone_cash') return { label: 'فودافون كاش', kind: 'wallet' };
  if (raw === 'instapay') return { label: 'إنستا باي', kind: 'wallet' };
  if (raw === 'wallet') return { label: 'محفظة إلكترونية', kind: 'wallet' };
  if (raw === 'credit' || raw === 'deferred') return { label: 'آجل', kind: 'wallet' };
  return { label: 'نقدًا عند الاستلام', kind: 'cash' };
}

function resolveStatusStepIndex(order: OrderRecord): number {
  const st = String(order.status || '').toLowerCase();
  if (st === 'cancelled') return -1;
  if (st === 'delivered') return 4;
  if (st === 'on_the_way') return 3;
  if (st === 'picked_up') return 2;
  if (st === 'ready_for_pickup') {
    const hasPickedUpSection =
      Array.isArray(order.store_sections) &&
      order.store_sections.some((s) => Boolean(s.captain_picked_up_at));
    return hasPickedUpSection ? 2 : 1;
  }
  // awaiting_quote, pending_merchant, preparing
  return 0;
}

function getStatusBadgeMeta(status?: string | null): {
  label: string;
  bgClass: string;
  textClass: string;
  dotClass: string;
} {
  const st = String(status || '').toLowerCase();
  switch (st) {
    case 'delivered':
      return {
        label: 'تم التوصيل',
        bgClass: 'bg-emerald-50 border-emerald-200',
        textClass: 'text-emerald-700',
        dotClass: 'bg-emerald-500',
      };
    case 'on_the_way':
      return {
        label: 'جاري التوصيل',
        bgClass: 'bg-[#FEF2F2] border-[#FECACA]',
        textClass: 'text-[#A92224]',
        dotClass: 'bg-[#A92224]',
      };
    case 'picked_up':
      return {
        label: 'مع الطيار',
        bgClass: 'bg-[#FEF2F2] border-[#FECACA]',
        textClass: 'text-[#A92224]',
        dotClass: 'bg-[#A92224]',
      };
    case 'ready_for_pickup':
      return {
        label: 'جاهز للاستلام',
        bgClass: 'bg-amber-50 border-amber-200',
        textClass: 'text-amber-700',
        dotClass: 'bg-amber-500',
      };
    case 'cancelled':
      return {
        label: 'ملغى',
        bgClass: 'bg-rose-50 border-rose-200',
        textClass: 'text-rose-700',
        dotClass: 'bg-rose-500',
      };
    case 'awaiting_quote_approval':
      return {
        label: 'بانتظار موافقتك على التسعيرة',
        bgClass: 'bg-amber-50 border-amber-200',
        textClass: 'text-amber-700',
        dotClass: 'bg-amber-500',
      };
    case 'awaiting_quote':
      return {
        label: 'بانتظار التسعير',
        bgClass: 'bg-amber-50 border-amber-200',
        textClass: 'text-amber-700',
        dotClass: 'bg-amber-500',
      };
    default:
      return {
        label: 'في التجهيز',
        bgClass: 'bg-[#FEF2F2] border-[#FECACA]',
        textClass: 'text-[#A92224]',
        dotClass: 'bg-[#A92224]',
      };
  }
}

export const CustomerOrderDetailsPage: React.FC<CustomerOrderDetailsPageProps> = ({
  orderId,
  initialOrder = null,
  isRated = false,
  ratingValue = null,
  onBack,
  onOpenChat,
  onRateCaptain,
}) => {
  const [tracking, setTracking] = useState<TrackingPayload | null>(
    initialOrder ? { order: initialOrder } : null
  );
  const [loading, setLoading] = useState<boolean>(!initialOrder);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteMsg, setQuoteMsg] = useState('');

  const loadDetails = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.getOrderTracking(orderId);
        setTracking(res as TrackingPayload);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل تفاصيل الطلب');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [orderId]
  );

  useEffect(() => {
    void loadDetails(Boolean(initialOrder));
    const timer = window.setInterval(() => {
      void loadDetails(true);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [loadDetails, initialOrder]);

  const order: OrderRecord | null = (tracking?.order as OrderRecord | undefined) || initialOrder || null;

  const flatItems = useMemo(() => {
    if (!order) return [];
    const sections = Array.isArray(order.store_sections) ? order.store_sections : [];
    if (sections.length > 0) {
      const list: Array<{
        key: string;
        storeName?: string;
        name: string;
        addonsText: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
        rejected: boolean;
        rejectionReason?: string | null;
      }> = [];
      for (const sec of sections) {
        const secItems = Array.isArray(sec.items) ? sec.items : [];
        for (let idx = 0; idx < secItems.length; idx++) {
          const it = secItems[idx];
          const qty = Math.max(1, Number(it.quantity ?? 1));
          const unit = Number(it.unit_price ?? 0);
          const total = Number(it.total_price ?? qty * unit);
          list.push({
            key: `${sec.id}-${it.id || idx}`,
            storeName: sections.length > 1 ? sec.merchant_name : undefined,
            name: String(it.name_ar || 'صنف'),
            addonsText: formatSelectedAddonsSummary(it.addons),
            quantity: qty,
            unitPrice: unit,
            lineTotal: total,
            rejected: it.status === 'rejected',
            rejectionReason: it.rejection_reason,
          });
        }
      }
      if (list.length > 0) return list;
    }

    const items = Array.isArray(order.items) ? order.items : [];
    return items.map((it, idx) => {
      const qty = Math.max(1, Number(it.quantity ?? 1));
      const unit = Number(it.unit_price ?? 0);
      const total = Number(it.total_price ?? qty * unit);
      return {
        key: String(it.id || idx),
        storeName: undefined,
        name: String(it.name_ar || 'صنف'),
        addonsText: formatSelectedAddonsSummary(it.addons),
        quantity: qty,
        unitPrice: unit,
        lineTotal: total,
        rejected: it.status === 'rejected',
        rejectionReason: it.rejection_reason,
      };
    });
  }, [order]);

  if (loading && !order) {
    return (
      <div dir="rtl" className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-6 gap-3">
        <div className="w-10 h-10 rounded-full border-[3px] border-[#FECACA] border-t-[#A92224] animate-spin" />
        <p className="text-sm font-bold text-slate-600">جاري تحميل تفاصيل الطلب...</p>
      </div>
    );
  }

  if (!order) {
    return (
      <div dir="rtl" className="min-h-screen bg-[#F8FAFC] p-5 flex flex-col items-center justify-center gap-4 text-center">
        <AlertCircle className="w-10 h-10 text-[#A92224]" />
        <p className="text-sm font-bold text-slate-800">{errorMsg || 'تعذر العثور على تفاصيل هذا الطلب'}</p>
        <button
          type="button"
          onClick={onBack}
          className="px-5 py-2.5 rounded-xl bg-[#A92224] text-white text-xs font-bold"
        >
          العودة لطلباتي
        </button>
      </div>
    );
  }

  const stepIndex = resolveStatusStepIndex(order);
  const isCancelled = order.status === 'cancelled';
  const isDelivered = order.status === 'delivered';
  const badge = getStatusBadgeMeta(order.status);

  const steps = [
    { key: 'preparing', label: 'في التجهيز', icon: Store },
    { key: 'ready', label: 'جاهز', icon: ChefHat },
    { key: 'picked', label: 'مع الطيار', icon: Package },
    { key: 'on_the_way', label: 'في الطريق إليك', icon: Bike },
    { key: 'delivered', label: 'تم التوصيل', icon: Check },
  ];

  const captainName = tracking?.captain_info?.full_name || order.captain_name || null;
  const captainPhone = tracking?.captain_info?.phone || null;
  const captainRating =
    tracking?.captain_info?.rating_avg !== null && tracking?.captain_info?.rating_avg !== undefined
      ? Number(tracking.captain_info.rating_avg)
      : null;
  const vehicleLabel = getVehicleTypeLabel(
    tracking?.captain_info?.vehicle_type,
    tracking?.captain_info?.vehicle_model
  );
  const plateNumber = tracking?.captain_info?.plate_number || null;

  const etaMin =
    tracking?.eta_summary?.eta_min !== null && tracking?.eta_summary?.eta_min !== undefined
      ? Math.max(1, Math.round(Number(tracking.eta_summary.eta_min)))
      : null;

  const subtotalAmount = Number(order.subtotal ?? 0);
  const deliveryFee = Number(order.delivery_fee ?? 0);
  const discountAmount = Number(order.discount_amount ?? 0);
  const totalAmount = Number(order.total_amount ?? subtotalAmount + deliveryFee - discountAmount);
  const paymentMeta = getPaymentMethodMeta(order.payment_method);

  const multiStoreCount =
    Array.isArray(order.store_sections) && order.store_sections.length > 1
      ? order.store_sections.filter((s) => s.prep_status !== 'cancelled').length
      : 0;
  const headerStoreLabel =
    multiStoreCount > 1
      ? `${multiStoreCount} متاجر`
      : tracking?.merchant_info?.name || order.merchant_name || 'متجر اطلبها';

  const customerAddressLines = [
    order.address_landmark,
    order.zone_name,
  ].filter((part, i, arr) => Boolean(part && String(part).trim()) && arr.indexOf(part) === i);

  const merchantAddressLines =
    multiStoreCount > 1 && Array.isArray(order.store_sections)
      ? order.store_sections
          .filter((s) => s.prep_status !== 'cancelled')
          .map((s) => s.merchant_name)
      : [
          tracking?.merchant_info?.name || order.merchant_name,
          tracking?.merchant_info?.full_address || tracking?.merchant_info?.zone_name,
        ].filter((part, i, arr) => Boolean(part && String(part).trim()) && arr.indexOf(part) === i);

  const supportPhone = String(tracking?.support_phone || '01012345678').trim();
  const displayOrderNumber = String(order.order_number || order.id).replace(/^#/, '');

  const activeAccentBg = isDelivered ? 'bg-emerald-600' : 'bg-[#A92224]';
  const activeAccentRing = isDelivered ? 'ring-emerald-100' : 'ring-[#FEE2E2]';
  const activeLineBg = isDelivered ? 'bg-emerald-500' : 'bg-[#A92224]';

  return (
    <div dir="rtl" className="min-h-screen bg-[#F8FAFC] pb-12">
      {/* 1. Top Header Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-lg mx-auto px-4 h-16 flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            aria-label="العودة"
            className="w-10 h-10 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-800 flex items-center justify-center transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          <div className="flex flex-col items-center">
            <img
              src={LOGO_URL}
              alt="اطلبها لتوصيل الطلبات"
              referrerPolicy="no-referrer"
              className="h-11 w-auto object-contain rounded-lg"
            />
          </div>

          <button
            type="button"
            onClick={() => void loadDetails(true)}
            disabled={refreshing}
            aria-label="تحديث"
            className="w-10 h-10 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-700 flex items-center justify-center transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#A92224]' : ''}`} />
          </button>
        </div>
      </header>

      <main className="max-w-lg mx-auto px-3.5 pt-4 space-y-3.5">
        {errorMsg && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl px-3.5 py-2.5 text-xs font-semibold text-rose-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {(String(order.status) === 'awaiting_quote_approval' ||
          (Array.isArray(order.store_sections) && order.store_sections.some((s) => s.prep_status === 'awaiting_quote_approval'))) && (
          <section className="bg-amber-50 border border-amber-300 rounded-[22px] p-4 space-y-3">
            <h2 className="font-black text-amber-950">تسعيرة الصيدلية وصلت</h2>
            <p className="text-sm text-amber-900 leading-6">
              راجع أصناف الروشتة والإجمالي ({totalAmount} ج.م) وبعدين وافق عشان الصيدلية تبدأ التجهيز، أو ارفض التسعيرة.
            </p>
            {quoteMsg && <p className="text-xs font-bold text-rose-700">{quoteMsg}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={quoteBusy}
                onClick={async () => {
                  setQuoteBusy(true); setQuoteMsg('');
                  try { await api.decideOrderQuote(orderId, 'approve'); await loadDetails(true); }
                  catch (e) { setQuoteMsg(e instanceof Error ? e.message : 'تعذر اعتماد التسعيرة'); }
                  finally { setQuoteBusy(false); }
                }}
                className="rounded-xl bg-emerald-600 text-white py-3 font-black disabled:opacity-60"
              >موافقة على التسعيرة</button>
              <button
                type="button"
                disabled={quoteBusy}
                onClick={async () => {
                  if (!window.confirm('هترفض تسعيرة الصيدلية؟ قسم الروشتة هيتلغي من الطلب.')) return;
                  setQuoteBusy(true); setQuoteMsg('');
                  try { await api.decideOrderQuote(orderId, 'reject'); await loadDetails(true); }
                  catch (e) { setQuoteMsg(e instanceof Error ? e.message : 'تعذر رفض التسعيرة'); }
                  finally { setQuoteBusy(false); }
                }}
                className="rounded-xl bg-white border border-rose-300 text-rose-700 py-3 font-black disabled:opacity-60"
              >رفض التسعيرة</button>
            </div>
            <button type="button" onClick={() => onOpenChat(orderId)} className="w-full rounded-xl border border-amber-300 bg-white py-2.5 font-bold text-amber-900">
              شات الصيدلية
            </button>
          </section>
        )}

        {/* 2. Card 1 — Order Number, Status & 5-Step Progress Tracker */}
        <section className="bg-white border border-slate-200/90 rounded-[22px] p-4 shadow-[0_2px_12px_rgba(15,23,42,0.04)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[17px] font-black text-slate-900 tracking-tight tabular-nums">
              طلب رقم #{displayOrderNumber}
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-extrabold ${badge.bgClass} ${badge.textClass}`}
            >
              <span className={`w-2 h-2 rounded-full ${badge.dotClass}`} />
              <span>{badge.label}</span>
            </span>
          </div>

          {isCancelled ? (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-xs text-rose-800 space-y-1">
              <p className="font-extrabold">تم إلغاء هذا الطلب</p>
              {order.rejection_reason && <p className="font-medium">السبب: {order.rejection_reason}</p>}
            </div>
          ) : (
            <div className="relative pt-1 pb-0.5">
              {/* Background connecting line */}
              <div className="absolute top-[22px] right-[9%] left-[9%] h-[3px] bg-slate-200 rounded-full" />
              {/* Active progress connecting line (RTL from right to left) */}
              <div
                className={`absolute top-[22px] right-[9%] h-[3px] rounded-full transition-all duration-500 ${activeLineBg}`}
                style={{ width: `${(stepIndex / (steps.length - 1)) * 82}%` }}
              />

              <div className="relative grid grid-cols-5 gap-1">
                {steps.map((st, idx) => {
                  const Icon = st.icon;
                  const completed = idx <= stepIndex;
                  const isCurrent = idx === stepIndex;
                  return (
                    <div key={st.key} className="flex flex-col items-center text-center gap-1.5">
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                          completed
                            ? `${activeAccentBg} text-white shadow-sm ${isCurrent ? `ring-4 ${activeAccentRing}` : ''}`
                            : 'bg-slate-100 text-slate-400 border border-slate-200'
                        }`}
                      >
                        <Icon className="w-[18px] h-[18px]" strokeWidth={2.2} />
                      </div>
                      <span
                        className={`text-[10.5px] leading-tight font-bold ${
                          completed ? 'text-slate-900' : 'text-slate-400'
                        }`}
                      >
                        {st.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 3. Card 2 — ETA, Captain Info & Chat/Call Buttons */}
        <section className="bg-white border border-slate-200/90 rounded-[22px] p-4 shadow-[0_2px_12px_rgba(15,23,42,0.04)] space-y-3.5">
          <div className="grid grid-cols-12 items-center gap-3">
            {/* Right side (RTL start): ETA */}
            <div className="col-span-5 pl-2 border-l border-slate-200/80 space-y-1.5">
              <p className="text-[11px] font-bold text-slate-500">الوقت المتوقع للوصول</p>
              <div className="flex items-center gap-1.5">
                <Timer className="w-5 h-5 text-[#A92224] shrink-0" />
                <span className="text-[17px] font-black text-slate-900 tabular-nums leading-tight">
                  {isCancelled
                    ? 'ملغى'
                    : isDelivered
                    ? 'تم التوصيل'
                    : etaMin !== null
                    ? `${etaMin} دقيقة`
                    : 'جاري الحساب'}
                </span>
              </div>
            </div>

            {/* Left side (RTL end): Captain info + circular avatar */}
            <div className="col-span-7 flex items-center justify-between gap-2.5">
              {captainName ? (
                <>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm font-black text-slate-900 truncate">{captainName}</p>
                    {captainRating !== null && (
                      <div className="flex items-center gap-1 text-xs font-bold text-slate-600 tabular-nums">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                        <span>تقييم {captainRating.toFixed(1)}</span>
                      </div>
                    )}
                    <p className="text-[11px] font-semibold text-slate-500 truncate">
                      {plateNumber
                        ? `${vehicleLabel} - رقم المركبة: ${plateNumber}`
                        : vehicleLabel}
                    </p>
                  </div>
                  <div className="w-14 h-14 rounded-full bg-gradient-to-br from-[#FEF2F2] to-slate-100 border-2 border-[#FECACA] flex items-center justify-center shrink-0 shadow-xs">
                    <User className="w-7 h-7 text-[#A92224]" />
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-2.5 w-full">
                  <div className="w-11 h-11 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                    <Bike className="w-5 h-5 text-slate-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-slate-800">مندوب التوصيل</p>
                    <p className="text-[11px] font-medium text-slate-500">
                      {isCancelled ? 'لم يتم تعيين طيار' : 'جاري تعيين أقرب طيار لطلبك...'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons Row: محادثة | اتصال */}
          <div className="grid grid-cols-2 gap-2.5 pt-0.5">
            <button
              type="button"
              onClick={() => onOpenChat(order.id)}
              className="flex items-center justify-center gap-2 h-11 rounded-2xl bg-[#A92224] hover:bg-[#8E1B1D] active:scale-[0.99] text-white text-sm font-extrabold transition-all shadow-xs"
            >
              <MessageCircle className="w-4 h-4" />
              <span>محادثة</span>
            </button>

            {captainPhone ? (
              <a
                href={`tel:${captainPhone}`}
                className="flex items-center justify-center gap-2 h-11 rounded-2xl bg-slate-100 hover:bg-slate-200/80 active:scale-[0.99] text-slate-900 border border-slate-200 text-sm font-extrabold transition-all"
              >
                <Phone className="w-4 h-4 text-[#A92224]" />
                <span>اتصال</span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="flex items-center justify-center gap-2 h-11 rounded-2xl bg-slate-100 text-slate-400 border border-slate-200/80 text-sm font-bold cursor-not-allowed"
              >
                <Phone className="w-4 h-4" />
                <span>اتصال</span>
              </button>
            )}
          </div>

          {/* Optional Rate Captain strip when delivered */}
          {isDelivered && order.captain_id && onRateCaptain && (
            <div className="pt-1 border-t border-slate-100 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600">تقييم تجربة التوصيل</span>
              {isRated && ratingValue ? (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-amber-50 border border-amber-200 text-xs font-extrabold text-amber-700 tabular-nums">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  <span>{ratingValue}/5</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onRateCaptain(order)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold transition-colors"
                >
                  <Star className="w-3.5 h-3.5 fill-white" />
                  <span>تقييم الطيار</span>
                </button>
              )}
            </div>
          )}
        </section>

        {/* 4. Card 3 — Order Details, 4-Column Items Table & Financial Summary */}
        <section className="bg-white border border-slate-200/90 rounded-[22px] p-4 shadow-[0_2px_12px_rgba(15,23,42,0.04)] space-y-3.5">
          {/* Card Header */}
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-[#A92224]" />
              <h2 className="text-base font-black text-slate-900">تفاصيل الطلب</h2>
            </div>
            <div className="flex items-center gap-1.5 text-sm font-extrabold text-slate-800 max-w-[55%]">
              <Store className="w-4 h-4 text-[#A92224] shrink-0" />
              <span className="truncate">{headerStoreLabel}</span>
            </div>
          </div>

          {/* 4-Column Items Breakdown */}
          {flatItems.length > 0 ? (
            <div className="space-y-2">
              <div className="grid grid-cols-12 gap-1 text-[11px] font-bold text-slate-400 pb-1">
                <span className="col-span-5">الصنف</span>
                <span className="col-span-1 text-center">العدد</span>
                <span className="col-span-3 text-center">السعر</span>
                <span className="col-span-3 text-left">الإجمالي</span>
              </div>

              <div className="divide-y divide-slate-100/90">
                {flatItems.map((it) => (
                  <div
                    key={it.key}
                    className={`grid grid-cols-12 gap-1 items-start py-2 text-[13px] ${
                      it.rejected ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="col-span-5 min-w-0 pr-0.5">
                      <p
                        className={`font-bold text-slate-900 leading-snug break-words ${
                          it.rejected ? 'line-through text-rose-700' : ''
                        }`}
                      >
                        {it.name}
                      </p>
                      {it.storeName && (
                        <p className="text-[10px] font-bold text-[#A92224] mt-0.5">{it.storeName}</p>
                      )}
                      {it.addonsText && (
                        <p className="text-[10.5px] text-slate-500 mt-0.5 leading-snug">{it.addonsText}</p>
                      )}
                      {it.rejected && (
                        <p className="text-[10px] font-bold text-rose-600 mt-0.5">
                          مرفوض: {it.rejectionReason || 'غير متوفر'}
                        </p>
                      )}
                    </div>
                    <span className="col-span-1 text-center font-bold text-slate-700 tabular-nums">
                      {it.quantity}
                    </span>
                    <span className="col-span-3 text-center text-xs font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                      {formatMoney(it.unitPrice)} ج.م
                    </span>
                    <span className="col-span-3 text-left font-extrabold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatMoney(it.lineTotal)} ج.م
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 space-y-2">
              {order.free_order_text ? (
                <p className="text-xs font-semibold text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {order.free_order_text}
                </p>
              ) : (
                <p className="text-xs font-semibold text-slate-500">طلب مخصص / روشتة</p>
              )}
              {order.prescription_image_url && (
                <img
                  src={order.prescription_image_url}
                  alt="صورة الروشتة"
                  referrerPolicy="no-referrer"
                  className="w-24 h-24 rounded-xl object-cover border border-slate-200"
                />
              )}
            </div>
          )}

          {/* Totals Breakdown */}
          <div className="pt-2.5 border-t border-slate-100 space-y-2 text-[13px]">
            <div className="flex items-center justify-between text-slate-700">
              <span className="font-bold">مجموع الأصناف</span>
              <span className="font-extrabold text-slate-900 tabular-nums">
                {formatMoney(subtotalAmount)} ج.م
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-700">
              <span className="font-bold">رسوم التوصيل</span>
              <span className="font-extrabold text-slate-900 tabular-nums">
                {formatMoney(deliveryFee)} ج.م
              </span>
            </div>

            {Number((order as any).service_fee || 0) > 0 && (
              <div className="flex items-center justify-between text-slate-700">
                <span className="font-bold">رسوم الخدمة</span>
                <span className="font-extrabold text-slate-900 tabular-nums">{formatMoney(Number((order as any).service_fee))} ج.م</span>
              </div>
            )}

            {discountAmount > 0 && (
              <div className="flex items-center justify-between text-emerald-700">
                <span className="font-extrabold">الخصم</span>
                <span className="font-extrabold tabular-nums">-{formatMoney(discountAmount)} ج.م</span>
              </div>
            )}

            {/* Highlighted Grand Total Strip — Otlobha Crimson Theme */}
            <div className="mt-2 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-[15px] font-black text-[#A92224]">الإجمالي الكلي</span>
              <span className="text-[18px] font-black text-[#A92224] tabular-nums">
                {formatMoney(totalAmount)} ج.م
              </span>
            </div>

            {/* Payment Method Row */}
            <div className="pt-1.5 flex items-center justify-between text-xs text-slate-600">
              <span className="font-bold">طريقة الدفع</span>
              <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-800">
                {paymentMeta.kind === 'card' ? (
                  <CreditCard className="w-4 h-4 text-[#A92224]" />
                ) : paymentMeta.kind === 'wallet' ? (
                  <Wallet className="w-4 h-4 text-[#A92224]" />
                ) : (
                  <Banknote className="w-4 h-4 text-[#A92224]" />
                )}
                <span>{paymentMeta.label}</span>
              </span>
            </div>
          </div>
        </section>

        {/* 5. Card 4 — Side-by-Side Customer Address & Merchant Address */}
        <section className="grid grid-cols-2 gap-3">
          {/* Customer Address */}
          <div className="bg-white border border-slate-200/90 rounded-[20px] p-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] space-y-1.5">
            <div className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#A92224] shrink-0" />
              <h3 className="text-xs font-black text-slate-900">عنوان العميل</h3>
            </div>
            <div className="text-[11.5px] font-semibold text-slate-600 leading-relaxed space-y-0.5 break-words">
              {customerAddressLines.length > 0 ? (
                customerAddressLines.map((line, i) => <p key={i}>{line}</p>)
              ) : (
                <p>غير محدد</p>
              )}
            </div>
          </div>

          {/* Merchant Address */}
          <div className="bg-white border border-slate-200/90 rounded-[20px] p-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] space-y-1.5">
            <div className="flex items-center gap-1.5">
              <Store className="w-4 h-4 text-[#A92224] shrink-0" />
              <h3 className="text-xs font-black text-slate-900">عنوان المتجر</h3>
            </div>
            <div className="text-[11.5px] font-semibold text-slate-600 leading-relaxed space-y-0.5 break-words">
              {merchantAddressLines.length > 0 ? (
                merchantAddressLines.map((line, i) => <p key={i}>{line}</p>)
              ) : (
                <p>{headerStoreLabel}</p>
              )}
            </div>
          </div>
        </section>

        {/* 6. Card 5 — Customer Support Footer */}
        <a
          href={`tel:${supportPhone}`}
          className="flex items-center justify-between gap-3 bg-white border border-slate-200/90 hover:border-[#FECACA] rounded-[20px] px-4 py-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] flex items-center justify-center shrink-0">
              <Headphones className="w-5 h-5 text-[#A92224]" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-extrabold text-slate-900">هل تحتاج إلى مساعدة؟</p>
              <p className="text-xs font-bold text-slate-600 tabular-nums">
                خدمة عملاء اطلبها:{' '}
                <span className="text-[#A92224] font-black" dir="ltr">
                  {supportPhone}
                </span>
              </p>
            </div>
          </div>
          <span className="w-9 h-9 rounded-full bg-[#FEF2F2] text-[#A92224] flex items-center justify-center shrink-0">
            <Phone className="w-4 h-4" />
          </span>
        </a>
      </main>
    </div>
  );
};
