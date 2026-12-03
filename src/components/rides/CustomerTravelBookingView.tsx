import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Banknote,
  Calendar,
  Car,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  MapPin,
  Phone,
  QrCode,
  Search,
  ShieldCheck,
  Smartphone,
  Star,
  Ticket,
  Timer,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api.ts';
import type { PaymentSettings } from '../../shared/types.ts';

interface Props {
  notify: (msg: string) => void;
}

const MAX_SEATS_PER_BOOKING = 3;

function formatCountdown(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return '';
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return '';
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) return 'انتهى موعد الانطلاق';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `ينطلق خلال ${days} يوم و ${hours} س و ${mins} د`;
  return `ينطلق خلال ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

function getBookingStatusBadge(status: string | undefined) {
  const s = String(status || 'confirmed');
  if (s === 'cancelled_by_customer') {
    return { label: 'ملغاة من العميل', cls: 'bg-rose-100 text-rose-800' };
  }
  if (s === 'cancelled_by_captain') {
    return { label: 'ملغاة من السائق', cls: 'bg-rose-100 text-rose-800' };
  }
  return { label: 'حجز مؤكد', cls: 'bg-emerald-500 text-white' };
}

function downloadTravelTicketPng(ticket: any, notify: (msg: string) => void): void {
  try {
    const ticketNo = String(ticket?.ticket_number || `OTL-TRV-${String(ticket?.id || '').slice(-6).toUpperCase()}`);
    const isPrivate = String(ticket?.travel_type || '') === 'private';
    const badge = getBookingStatusBadge(ticket?.status);

    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1220;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      notify('تعذر إنشاء صورة التذكرة في المتصفح');
      return;
    }

    ctx.direction = 'rtl';
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const grad = ctx.createLinearGradient(0, 0, 900, 330);
    grad.addColorStop(0, '#4338ca');
    grad.addColorStop(1, '#312e81');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 900, 330);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 24px Tahoma, Arial, sans-serif';
    ctx.fillText('تذكرة رحلة سفر رسمية — منصة اطلبها', 450, 72);

    ctx.font = '900 44px Tahoma, Arial, sans-serif';
    ctx.fillText(ticketNo, 450, 145);

    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(90, 185, 720, 74);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px Tahoma, Arial, sans-serif';
    ctx.fillText(`${ticket?.from_city || ''}  ←  ${ticket?.to_city || ''}`, 450, 233);

    const isConfirmed = String(ticket?.status || 'confirmed') === 'confirmed';
    ctx.fillStyle = isConfirmed ? '#10b981' : '#dc2626';
    ctx.fillRect(280, 275, 340, 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Tahoma, Arial, sans-serif';
    ctx.fillText(`${isPrivate ? 'تذكرة سفر خاصة' : 'تذكرة سفر عامة'} · ${badge.label}`, 450, 301);

    let y = 395;
    const drawSection = (title: string, rows: Array<[string, string]>) => {
      ctx.fillStyle = '#4338ca';
      ctx.textAlign = 'right';
      ctx.font = 'bold 24px Tahoma, Arial, sans-serif';
      ctx.fillText(title, 840, y);
      y += 44;
      for (const [k, v] of rows) {
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'right';
        ctx.font = '22px Tahoma, Arial, sans-serif';
        ctx.fillText(`${k}:`, 840, y);

        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'left';
        ctx.font = 'bold 22px Tahoma, Arial, sans-serif';
        ctx.fillText(v, 60, y);
        y += 42;
      }
      ctx.strokeStyle = '#cbd5e1';
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(60, y);
      ctx.lineTo(840, y);
      ctx.stroke();
      ctx.setLineDash([]);
      y += 44;
    };

    drawSection('بيانات الراكب (الحاجز)', [
      ['الاسم', String(ticket?.customer_name || 'عميل اطلبها')],
      ...(ticket?.customer_phone ? [['رقم الهاتف', String(ticket.customer_phone)] as [string, string]] : []),
      ['عدد الأفراد', `${ticket?.seats_booked || 1} فرد`],
      ['طريقة الدفع', String(ticket?.payment_method_label_ar || 'الدفع عند الوصول (كاش)')],
      ['إجمالي الأجرة', `${ticket?.total_price || 0} ج.م`],
    ]);

    drawSection('تفاصيل الرحلة المحجوزة', [
      ['مكان التواجد', String(ticket?.pickup_location || ticket?.from_city || '')],
      ['موعد الانطلاق', String(ticket?.departure_time || '')],
    ]);

    const vehicleStr = `${String(ticket?.car_model || ticket?.vehicle_type || 'سيارة مجهزة')}${
      ticket?.plate_number ? ` (${String(ticket.plate_number)})` : ''
    }`;
    drawSection('بيانات السائق والمركبة', [
      ['السائق', String(ticket?.captain_name || 'سائق اطلبها')],
      ...(ticket?.captain_phone ? [['هاتف السائق', String(ticket.captain_phone)] as [string, string]] : []),
      ['المركبة', vehicleStr],
    ]);

    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.font = '18px Tahoma, Arial, sans-serif';
    ctx.fillText('تذكرة إلكترونية صادرة من منصة اطلبها — يرجى إبرازها للسائق عند التجمع', 450, 1175);

    canvas.toBlob((blob) => {
      if (!blob) {
        notify('تعذر تصدير صورة التذكرة');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeNo = ticketNo.replace(/[^A-Za-z0-9_-]/g, '') || 'ticket';
      a.download = `Otlobha-Ticket-${safeNo}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      notify(`تم تنزيل التذكرة (${ticketNo}) كصورة على جهازك بنجاح`);
    }, 'image/png');
  } catch (err) {
    notify((err as Error).message || 'تعذر تنزيل التذكرة');
  }
}

export function CustomerTravelBookingView({ notify }: Props) {
  const [travelType, setTravelType] = useState<'private' | 'public'>('public');
  const [fromCity, setFromCity] = useState('');
  const [toCity, setToCity] = useState('');
  const [trips, setTrips] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'browse' | 'my_bookings'>('browse');
  const [selectedTrip, setSelectedTrip] = useState<any | null>(null);
  const [seatsBooked, setSeatsBooked] = useState<number>(1);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'vodafone_cash' | 'instapay'>('cash');
  const [paymentProofUrl, setPaymentProofUrl] = useState('');
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings | null>(null);
  const [bookingModal, setBookingModal] = useState(false);
  const [submittingBooking, setSubmittingBooking] = useState(false);
  const [activeTicket, setActiveTicket] = useState<any | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadTrips = async () => {
    setLoading(true);
    try {
      const res = await api.getTravelTrips({
        travel_type: travelType,
        from: fromCity || undefined,
        to: toCity || undefined,
      });
      setTrips(res.travel_trips || []);
    } catch (err) {
      notify((err as Error).message || 'تعذر جلب رحلات السفر');
    } finally {
      setLoading(false);
    }
  };

  const loadBookings = async () => {
    try {
      const res = await api.getCustomerTravelBookings();
      setBookings(res.bookings || []);
    } catch {
      // ignore for guests
    }
  };

  const loadPaymentSettings = async () => {
    try {
      const cfg = await api.getPaymentSettings();
      setPaymentSettings(cfg);
    } catch {
      // fallback silently
    }
  };

  useEffect(() => {
    void loadTrips();
    void loadBookings();
  }, [travelType]);

  useEffect(() => {
    void loadPaymentSettings();
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void loadTrips();
  };

  const requiresProof = paymentMethod === 'vodafone_cash' || paymentMethod === 'instapay';
  const missingProof = requiresProof && !paymentProofUrl.trim();

  const handleBookSubmit = async () => {
    if (!selectedTrip) return;
    if (missingProof) {
      notify(
        paymentMethod === 'vodafone_cash'
          ? 'يجب إرفاق صورة إيصال تحويل فودافون كاش أولاً قبل تأكيد التذكرة'
          : 'يجب إرفاق صورة إيصال تحويل إنستا باي أولاً قبل تأكيد التذكرة'
      );
      return;
    }
    setSubmittingBooking(true);
    try {
      const res = await api.bookTravelTrip(selectedTrip.id, {
        seats_booked: seatsBooked,
        payment_method: paymentMethod,
        payment_proof_image_url: paymentProofUrl,
      });
      notify('تم تأكيد حجز رحلة السفر وإصدار التذكرة بنجاح!');
      setBookingModal(false);
      setSelectedTrip(null);
      setSeatsBooked(1);
      setPaymentMethod('cash');
      setPaymentProofUrl('');
      await loadTrips();
      await loadBookings();
      setViewMode('my_bookings');
      if (res?.ticket || res?.booking) {
        setActiveTicket(res.ticket || res.booking);
      }
    } catch (err) {
      notify((err as Error).message || 'تعذر إتمام حجز الرحلة');
    } finally {
      setSubmittingBooking(false);
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    setCancellingId(bookingId);
    try {
      const res = await api.cancelCustomerTravelBooking(bookingId);
      notify(res.message || 'تم إلغاء التذكرة وإعادة المقاعد للرحلة بنجاح');
      setConfirmCancelId(null);
      if (activeTicket?.id === bookingId) {
        setActiveTicket(null);
      }
      await loadTrips();
      await loadBookings();
    } catch (err) {
      notify((err as Error).message || 'تعذر إلغاء التذكرة');
    } finally {
      setCancellingId(null);
    }
  };

  const copyText = (val: string, label: string) => {
    navigator.clipboard?.writeText(val);
    notify(`تم نسخ ${label}: ${val}`);
  };

  return (
    <div className="space-y-6">
      {/* Sub-Header & Navigation */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Car className="w-5 h-5 text-indigo-600" />
            حجز للسفر بين المحافظات والمدن (Intercity Travel)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            احجز لـ 1 حتى 3 أفراد (كاش أو فودافون كاش أو إنستا باي) مع إمكانية الإلغاء قبل الانطلاق بـ 3 ساعات
          </p>
        </div>

        <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setViewMode('browse')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              viewMode === 'browse' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            تصفح الرحلات المتاحة
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('my_bookings');
              void loadBookings();
            }}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              viewMode === 'my_bookings' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            تذاكري وحجوزاتي ({bookings.length})
          </button>
        </div>
      </div>

      {viewMode === 'browse' ? (
        <>
          {/* Travel Type Selector (Private vs Public) */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setTravelType('public')}
              className={`p-4 rounded-2xl border text-right transition cursor-pointer flex items-center justify-between ${
                travelType === 'public'
                  ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950 shadow-sm'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <div>
                <div className="text-sm font-bold">رحلات السفر العامة (Public)</div>
                <div className="text-xs text-slate-500 mt-0.5">رحلات جماعية أو مقاعد متاحة للحجز الفوري</div>
              </div>
              <Users className={`w-6 h-6 ${travelType === 'public' ? 'text-indigo-600' : 'text-slate-400'}`} />
            </button>

            <button
              type="button"
              onClick={() => setTravelType('private')}
              className={`p-4 rounded-2xl border text-right transition cursor-pointer flex items-center justify-between ${
                travelType === 'private'
                  ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950 shadow-sm'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <div>
                <div className="text-sm font-bold">رحلات السفر الخاصة (Private)</div>
                <div className="text-xs text-slate-500 mt-0.5">رحلات خاصة مع سائقين مميزين تم اعتمادهم خصيصاً</div>
              </div>
              <ShieldCheck className={`w-6 h-6 ${travelType === 'private' ? 'text-indigo-600' : 'text-slate-400'}`} />
            </button>
          </div>

          {/* Search / Filter Form */}
          <form onSubmit={handleSearch} className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">مدينة الانطلاق أو مكان التواجد</label>
              <input
                type="text"
                placeholder="مثال: المنزلة، المنصورة"
                value={fromCity}
                onChange={(e) => setFromCity(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">مدينة الوصول (إلى)</label>
              <input
                type="text"
                placeholder="مثال: القاهرة، الإسكندرية، دمياط"
                value={toCity}
                onChange={(e) => setToCity(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2"
              >
                <Search className="w-4 h-4" />
                بحث عن رحلات السفر
              </button>
            </div>
          </form>

          {/* Trips List */}
          {loading ? (
            <div className="text-center py-12 text-slate-500 text-sm">جاري تحميل رحلات السفر...</div>
          ) : trips.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200">
              <Car className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="text-base font-bold text-slate-800">لا توجد رحلات سفر {travelType === 'private' ? 'خاصة' : 'عامة'} متاحة حالياً</h3>
              <p className="text-xs text-slate-500 mt-1">جرب البحث بمدن أخرى أو تحقق لاحقاً من الرحلات التي يعلن عنها السائقون.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {trips.map((trip) => {
                const countdown = formatCountdown(trip.departure_at, nowMs);
                const isExpired = Boolean(trip.departure_at && Date.parse(trip.departure_at) <= nowMs);
                const canBook = Number(trip.available_seats || 0) > 0 && !isExpired;
                return (
                  <div key={trip.id} className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition space-y-3.5">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          trip.travel_type === 'private' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'
                        }`}>
                          {trip.travel_type === 'private' ? 'رحلة خاصة' : 'رحلة عامة'}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">{trip.car_model || 'سيارة مجهزة'}</span>
                      </div>
                      <div className="text-base font-black text-indigo-600 tabular-nums">{trip.price} ج.م / فرد</div>
                    </div>

                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2 text-slate-900">
                        <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="font-bold">{trip.from_city}</span>
                        <span className="text-slate-400">←</span>
                        <span className="font-bold">{trip.to_city}</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-700 font-semibold">
                        <MapPin className="w-4 h-4 text-indigo-500 shrink-0" />
                        <span>مكان التواجد: {trip.pickup_location || trip.from_city}</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-600">
                        <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                        <span>موعد الانطلاق: {trip.departure_time}</span>
                      </div>
                      {countdown && (
                        <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                          isExpired
                            ? 'bg-rose-50 border-rose-200 text-rose-700'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}>
                          <Timer className="w-3.5 h-3.5" />
                          <span>{countdown}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                        <span className="flex items-center gap-1 font-medium">
                          <Users className="w-4 h-4 text-slate-400" />
                          متاح: <strong className="text-indigo-600">{trip.available_seats}</strong> من {trip.total_seats} (بحد أقصى 3 أفراد)
                        </span>
                        <span className={`font-bold px-2 py-0.5 rounded-lg ${
                          canBook ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50'
                        }`}>
                          {canBook ? 'متاح للحجز' : isExpired ? 'منتهي' : 'مكتمل'}
                        </span>
                      </div>
                    </div>

                    {trip.notes && (
                      <div className="p-2.5 rounded-xl bg-slate-50 text-xs text-slate-600 border border-slate-100">
                        {trip.notes}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={trip.captain?.avatar_url || 'https://picsum.photos/seed/driver/100/100'}
                          alt={trip.captain?.name}
                          className="w-9 h-9 rounded-full object-cover border border-slate-200"
                          referrerPolicy="no-referrer"
                        />
                        <div>
                          <div className="text-xs font-bold text-slate-900">{trip.captain?.name}</div>
                          <div className="text-[10px] text-slate-500 flex items-center gap-1">
                            <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                            <span>{trip.captain?.rating || '5.0'}</span> • <span>{trip.captain?.plate_number || 'لوحة معدنية'}</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!canBook}
                        onClick={() => {
                          setSelectedTrip(trip);
                          setSeatsBooked(1);
                          setPaymentMethod('cash');
                          setPaymentProofUrl('');
                          setBookingModal(true);
                        }}
                        className="py-2 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-sm"
                      >
                        {canBook ? 'حجز مقعد' : isExpired ? 'انتهى الموعد' : 'مكتمل الحجز'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* My Bookings / Tickets List */
        <div className="space-y-4">
          <h3 className="text-sm font-bold text-slate-900">تذاكر وحجوزات السفر الخاصة بك</h3>
          {bookings.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200">
              <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h4 className="text-sm font-bold text-slate-800">ليس لديك أي تذاكر سفر مسجلة حالياً</h4>
            </div>
          ) : (
            <div className="space-y-3">
              {bookings.map((b) => {
                const badge = getBookingStatusBadge(b.status);
                const isConfirmed = String(b.status || 'confirmed') === 'confirmed';
                const canCancel = isConfirmed && Boolean(b.can_customer_cancel);
                return (
                  <div key={b.id} className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            b.travel_type === 'private' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'
                          }`}>
                            {b.travel_type === 'private' ? 'رحلة خاصة' : 'رحلة عامة'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {b.ticket_number && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">
                              {b.ticket_number}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700">
                            {b.payment_method_label_ar || 'كاش عند الوصول'}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-slate-900">{b.from_city} ← {b.to_city}</div>
                        <div className="text-xs text-slate-700 font-medium">
                          مكان التواجد: {b.pickup_location || b.from_city}
                        </div>
                        <div className="text-xs text-slate-500">
                          موعد الانطلاق: {b.departure_time} • الأفراد: {b.seats_booked}
                        </div>
                        <div className="text-xs text-slate-600">
                          السائق: <strong>{b.captain_name}</strong> ({b.captain_phone}) • المركبة: {b.car_model || b.vehicle_type}
                        </div>
                        {!isConfirmed && b.cancel_reason && (
                          <div className="text-[11px] text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-100">
                            سبب الإلغاء: {b.cancel_reason}
                          </div>
                        )}
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end gap-2 w-full sm:w-auto justify-between shrink-0">
                        <div className="text-sm font-black text-indigo-600">{b.total_price} ج.م</div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveTicket(b)}
                            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5"
                          >
                            <Ticket className="w-3.5 h-3.5" />
                            عرض التذكرة
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadTravelTicketPng(b, notify)}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            تنزيل التذكرة
                          </button>
                          {isConfirmed && (
                            canCancel ? (
                              confirmCancelId === b.id ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={cancellingId === b.id}
                                    onClick={() => void handleCancelBooking(b.id)}
                                    className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                                  >
                                    {cancellingId === b.id ? 'جاري الإلغاء...' : 'تأكيد إلغاء التذكرة'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelId(null)}
                                    className="px-2.5 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
                                  >
                                    تراجع
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelId(b.id)}
                                  className="px-3 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold flex items-center gap-1"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  إلغاء التذكرة
                                </button>
                              )
                            ) : (
                              <span className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-500 text-[11px] font-semibold">
                                انتهت مهلة الإلغاء (أقل من 3 ساعات)
                              </span>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Booking Modal */}
      {bookingModal && selectedTrip && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">تأكيد حجز مقعد السفر</h3>
              <button
                type="button"
                onClick={() => setBookingModal(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700">
              <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-100 space-y-1">
                <div className="font-bold text-indigo-950 text-sm">
                  {selectedTrip.from_city} ← {selectedTrip.to_city}
                </div>
                <div className="text-slate-700 font-semibold">
                  مكان التواجد: {selectedTrip.pickup_location || selectedTrip.from_city}
                </div>
                <div className="text-slate-600">موعد الانطلاق: {selectedTrip.departure_time}</div>
                <div className="text-slate-600">السائق: {selectedTrip.captain?.name}</div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  عدد الأفراد المطلوب حجزهم (الحد الأقصى 3 أفراد):
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from(
                    { length: Math.min(MAX_SEATS_PER_BOOKING, Number(selectedTrip.available_seats || 1)) },
                    (_, i) => i + 1
                  ).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSeatsBooked(n)}
                      className={`py-2.5 rounded-xl border text-xs font-bold transition ${
                        seatsBooked === n
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {n} {n === 1 ? 'فرد' : 'أفراد'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Payment Method Selector */}
              <div className="space-y-2 pt-1">
                <label className="block font-bold text-slate-700">طريقة الدفع لحجز التذكرة:</label>

                <label
                  className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer ${
                    paymentMethod === 'cash' ? 'border-emerald-500 bg-emerald-50/70' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="travel_payment"
                    checked={paymentMethod === 'cash'}
                    onChange={() => {
                      setPaymentMethod('cash');
                      setPaymentProofUrl('');
                    }}
                  />
                  <Banknote className="w-4 h-4 text-emerald-600 shrink-0" />
                  <div className="flex-1">
                    <div className="font-bold text-slate-900">الدفع عند الوصول (كاش للسائق)</div>
                    <div className="text-[11px] text-slate-500">ادفع قيمة التذكرة نقدًا للسائق عند التجمع</div>
                  </div>
                </label>

                {paymentSettings?.vodafone_cash_enabled !== false && (
                  <div
                    className={`rounded-xl border transition ${
                      paymentMethod === 'vodafone_cash' ? 'border-rose-500 bg-rose-50/60' : 'border-slate-200'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 p-3 cursor-pointer">
                      <input
                        type="radio"
                        name="travel_payment"
                        checked={paymentMethod === 'vodafone_cash'}
                        onChange={() => setPaymentMethod('vodafone_cash')}
                      />
                      <Smartphone className="w-4 h-4 text-rose-600 shrink-0" />
                      <div className="flex-1">
                        <div className="font-bold text-slate-900">فودافون كاش (Vodafone Cash)</div>
                        <div className="text-[11px] text-slate-500">
                          {paymentSettings?.vodafone_cash_instructions_ar || 'حوّل المبلغ على رقم فودافون كاش وأرفق صورة الإيصال'}
                        </div>
                      </div>
                    </label>
                    {paymentMethod === 'vodafone_cash' && (
                      <div className="px-3 pb-3 space-y-2 border-t border-rose-200/70 pt-2">
                        <div className="flex items-center justify-between gap-2 bg-white border border-rose-200 rounded-xl p-2.5">
                          <div>
                            <div className="text-[10px] text-slate-500">رقم التحويل:</div>
                            <div dir="ltr" className="font-mono font-bold text-sm text-rose-900">
                              {paymentSettings?.vodafone_cash_number || 'لم يتم إضافة الرقم بعد'}
                            </div>
                          </div>
                          {paymentSettings?.vodafone_cash_number && (
                            <button
                              type="button"
                              onClick={() => copyText(paymentSettings.vodafone_cash_number, 'رقم فودافون كاش')}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold flex items-center gap-1"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              نسخ
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {paymentSettings?.instapay_enabled !== false && (
                  <div
                    className={`rounded-xl border transition ${
                      paymentMethod === 'instapay' ? 'border-purple-500 bg-purple-50/60' : 'border-slate-200'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 p-3 cursor-pointer">
                      <input
                        type="radio"
                        name="travel_payment"
                        checked={paymentMethod === 'instapay'}
                        onChange={() => setPaymentMethod('instapay')}
                      />
                      <QrCode className="w-4 h-4 text-purple-600 shrink-0" />
                      <div className="flex-1">
                        <div className="font-bold text-slate-900">إنستا باي (InstaPay)</div>
                        <div className="text-[11px] text-slate-500">
                          {paymentSettings?.instapay_instructions_ar || 'حوّل عبر InstaPay وأرفق صورة التحويل'}
                        </div>
                      </div>
                    </label>
                    {paymentMethod === 'instapay' && (
                      <div className="px-3 pb-3 space-y-2 border-t border-purple-200/70 pt-2">
                        {paymentSettings?.instapay_qr_image_url && (
                          <div className="flex justify-center">
                            <img
                              src={paymentSettings.instapay_qr_image_url}
                              alt="InstaPay QR"
                              className="w-32 h-32 object-contain bg-white rounded-xl p-1.5 border border-purple-200"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 bg-white border border-purple-200 rounded-xl p-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="text-[10px] text-slate-500">رابط / عنوان InstaPay:</div>
                            <div dir="ltr" className="font-mono font-bold text-xs text-purple-900 break-all text-left">
                              {paymentSettings?.instapay_link || 'لم يتم إضافة الرابط بعد'}
                            </div>
                          </div>
                          {paymentSettings?.instapay_link && (
                            <button
                              type="button"
                              onClick={() => copyText(paymentSettings.instapay_link, 'رابط إنستا باي')}
                              className="px-2.5 py-1.5 rounded-lg bg-purple-600 text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              نسخ
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {requiresProof && (
                  <div className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-2">
                    {paymentProofUrl ? (
                      <div className="space-y-2">
                        <img
                          src={paymentProofUrl}
                          alt="إيصال التحويل"
                          className="w-full max-h-36 object-cover rounded-lg border border-slate-200"
                        />
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-emerald-700">تم إرفاق صورة التحويل ✓</span>
                          <button
                            type="button"
                            onClick={() => setPaymentProofUrl('')}
                            className="text-[11px] font-bold text-rose-600 flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            حذف
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold cursor-pointer">
                        <Upload className="w-4 h-4" />
                        <span>إرفاق صورة إيصال التحويل (إلزامي)</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              setPaymentProofUrl(String(reader.result || ''));
                              notify('تم إرفاق صورة إيصال التحويل بنجاح');
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>

              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>سياسة الإلغاء: يمكن إلغاء التذكرة مجانًا قبل موعد الانطلاق بـ 3 ساعات على الأقل.</span>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-sm font-bold text-slate-900">
                <span>إجمالي التكلفة:</span>
                <span className="text-indigo-600 text-base">{Number(selectedTrip.price) * seatsBooked} ج.م</span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setBookingModal(false)}
                className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={submittingBooking || missingProof}
                onClick={() => void handleBookSubmit()}
                className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-sm"
              >
                {submittingBooking ? 'جاري إصدار التذكرة...' : 'تأكيد وإصدار التذكرة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Official Travel Ticket Modal */}
      {activeTicket && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl my-auto">
            <div className="bg-gradient-to-l from-indigo-700 to-indigo-900 text-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded-full bg-white/15 text-[11px] font-bold">
                  {activeTicket.travel_type === 'private' ? 'تذكرة سفر خاصة' : 'تذكرة سفر عامة'}
                </span>
                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 ${getBookingStatusBadge(activeTicket.status).cls}`}>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {getBookingStatusBadge(activeTicket.status).label}
                </span>
              </div>
              <div className="text-center">
                <div className="text-[11px] text-indigo-200">تذكرة رحلة سفر — اطلبها</div>
                <div className="text-xl font-black tracking-wider mt-0.5">{activeTicket.ticket_number}</div>
                <div className="mt-2 py-2 px-3 rounded-xl bg-white/15 text-base font-bold">
                  {activeTicket.from_city} ← {activeTicket.to_city}
                </div>
              </div>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="space-y-1.5">
                <div className="font-bold text-indigo-700">بيانات الراكب (الحاجز)</div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الاسم:</span>
                  <span className="font-bold text-slate-900">{activeTicket.customer_name || 'عميل اطلبها'}</span>
                </div>
                {activeTicket.customer_phone && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">رقم الهاتف:</span>
                    <span className="font-bold text-slate-900">{activeTicket.customer_phone}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">عدد الأفراد:</span>
                  <span className="font-bold text-slate-900">{activeTicket.seats_booked} فرد</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">طريقة الدفع:</span>
                  <span className="font-bold text-emerald-700">{activeTicket.payment_method_label_ar || 'كاش عند الوصول'}</span>
                </div>
                <div className="flex justify-between text-sm pt-1">
                  <span className="text-slate-600 font-bold">إجمالي الأجرة:</span>
                  <span className="font-black text-indigo-700">{activeTicket.total_price} ج.م</span>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-200 pt-3 space-y-1.5">
                <div className="font-bold text-indigo-700">تفاصيل الرحلة المحجوزة</div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 shrink-0">مكان التواجد:</span>
                  <span className="font-bold text-slate-900 text-left">{activeTicket.pickup_location || activeTicket.from_city}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 shrink-0">موعد الانطلاق:</span>
                  <span className="font-bold text-slate-900 text-left">{activeTicket.departure_time}</span>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-200 pt-3 space-y-1.5">
                <div className="font-bold text-indigo-700">بيانات السائق والمركبة</div>
                <div className="flex justify-between">
                  <span className="text-slate-500">السائق:</span>
                  <span className="font-bold text-slate-900">{activeTicket.captain_name}</span>
                </div>
                {activeTicket.captain_phone && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">هاتف السائق:</span>
                    <span className="font-bold text-slate-900">{activeTicket.captain_phone}</span>
                  </div>
                )}
                {(activeTicket.car_model || activeTicket.vehicle_type) && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">المركبة:</span>
                    <span className="font-bold text-slate-900">
                      {activeTicket.car_model || activeTicket.vehicle_type}
                      {activeTicket.plate_number ? ` (${activeTicket.plate_number})` : ''}
                    </span>
                  </div>
                )}
              </div>

              {activeTicket.cancel_eligibility_reason_ar && (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                  {activeTicket.cancel_eligibility_reason_ar}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => downloadTravelTicketPng(activeTicket, notify)}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  تنزيل التذكرة
                </button>
                {activeTicket.captain_phone && (
                  <a
                    href={`tel:${activeTicket.captain_phone}`}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-1.5"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    اتصال بالسائق
                  </a>
                )}
                {String(activeTicket.status || 'confirmed') === 'confirmed' && activeTicket.can_customer_cancel && (
                  <button
                    type="button"
                    disabled={cancellingId === activeTicket.id}
                    onClick={() => void handleCancelBooking(activeTicket.id)}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center justify-center gap-1.5"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    {cancellingId === activeTicket.id ? 'جاري الإلغاء...' : 'إلغاء التذكرة'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTicket(null)}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold"
                >
                  إغلاق التذكرة
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
