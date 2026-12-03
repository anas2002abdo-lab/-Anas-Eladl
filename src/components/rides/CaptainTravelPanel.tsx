import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  Car,
  CheckCircle2,
  Clock,
  Coins,
  MapPin,
  Phone,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  StopCircle,
  Ticket,
  UserMinus,
  Users,
} from 'lucide-react';
import { api } from '../../lib/api.ts';
import type { CaptainRecord } from '../../shared/types.ts';

interface Props {
  captain: CaptainRecord;
  notify: (msg: string) => void;
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatArabicDateTime(iso: string | null | undefined, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback;
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
}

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
  if (days > 0) return `متبقي ${days} يوم و ${hours} س و ${mins} د`;
  return `متبقي ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

export const CaptainTravelPanel: React.FC<Props> = ({ captain, notify }) => {
  const [canPrivate, setCanPrivate] = useState(Boolean(captain.can_publish_private_travel));
  const [canPublic, setCanPublic] = useState(Boolean(captain.can_publish_public_travel));
  const [platformCommissionRate, setPlatformCommissionRate] = useState<number>(10);
  const [travelType, setTravelType] = useState<'private' | 'public'>(
    captain.can_publish_public_travel ? 'public' : 'private'
  );
  const [fromCity, setFromCity] = useState(captain.city || 'المنزلة');
  const [toCity, setToCity] = useState('');
  const [pickupLocation, setPickupLocation] = useState('');
  const [departureInput, setDepartureInput] = useState(() =>
    toDatetimeLocalValue(new Date(Date.now() + 2 * 60 * 60 * 1000))
  );
  const [totalSeats, setTotalSeats] = useState<number>(4);
  const [price, setPrice] = useState<string>('');
  const [carModel, setCarModel] = useState<string>(captain.vehicle_model || '');
  const [notes, setNotes] = useState<string>('');

  const [trips, setTrips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [endingId, setEndingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingBookingId, setRemovingBookingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadTrips = async () => {
    setLoading(true);
    try {
      const res = await api.getCaptainTravelTrips();
      if (typeof res.platform_commission_rate === 'number') {
        setPlatformCommissionRate(res.platform_commission_rate);
      }
      if (res.permissions) {
        const p = Boolean(res.permissions.can_publish_private_travel);
        const pub = Boolean(res.permissions.can_publish_public_travel);
        setCanPrivate(p);
        setCanPublic(pub);
        setTravelType((prev) => {
          if (prev === 'public' && !pub && p) return 'private';
          if (prev === 'private' && !p && pub) return 'public';
          return prev;
        });
      }
      setTrips(res.travel_trips || []);
    } catch (err) {
      notify((err as Error).message || 'تعذر تحميل إعلانات السفر');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTrips();
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const applyPresetMinutes = (minutes: number) => {
    setDepartureInput(toDatetimeLocalValue(new Date(Date.now() + minutes * 60 * 1000)));
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(price);
    const departureDate = new Date(departureInput);
    if (!fromCity.trim() || !toCity.trim()) {
      notify('يرجى تحديد مدينة الانطلاق ومدينة الوصول');
      return;
    }
    if (!pickupLocation.trim()) {
      notify('يرجى إدخال مكان التواجد ونقطة التجمع');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      notify('يرجى إدخال أجرة صحيحة للفرد');
      return;
    }
    if (Number.isNaN(departureDate.getTime()) || departureDate.getTime() <= Date.now() + 60_000) {
      notify('يجب تحديد موعد انطلاق قادم (بعد الوقت الحالي)');
      return;
    }

    setPublishing(true);
    try {
      await api.publishTravelTrip({
        travel_type: travelType,
        from_city: fromCity.trim(),
        to_city: toCity.trim(),
        pickup_location: pickupLocation.trim(),
        departure_time: formatArabicDateTime(departureDate.toISOString()),
        departure_at: departureDate.toISOString(),
        price: numericPrice,
        total_seats: totalSeats,
        car_model: carModel.trim(),
        notes: notes.trim(),
      });
      notify('تم نشر إعلان السفر بنجاح! سيُغلق الإعلان تلقائيًا عند الانطلاق أو اكتمال المقاعد.');
      setToCity('');
      setPickupLocation('');
      setPrice('');
      setNotes('');
      applyPresetMinutes(120);
      await loadTrips();
    } catch (err) {
      notify((err as Error).message || 'تعذر نشر إعلان السفر');
    } finally {
      setPublishing(false);
    }
  };

  const handleEndEarly = async (tripId: string) => {
    setEndingId(tripId);
    try {
      await api.updateCaptainTravelTripStatus(tripId, 'ended');
      notify('تم إنهاء إعلان السفر مبكرًا وإيقاف استقبال حجوزات جديدة');
      await loadTrips();
    } catch (err) {
      notify((err as Error).message || 'تعذر إنهاء الإعلان');
    } finally {
      setEndingId(null);
    }
  };

  const handleRemovePassenger = async (tripId: string, bookingId: string) => {
    setRemovingBookingId(bookingId);
    try {
      const res = await api.removeCaptainTravelBooking(tripId, bookingId);
      notify(res.message || 'تم مسح الراكب من الرحلة وإعادة المقعد للحجز بنجاح');
      setConfirmRemoveId(null);
      await loadTrips();
    } catch (err) {
      notify((err as Error).message || 'تعذر مسح حجز الراكب');
    } finally {
      setRemovingBookingId(null);
    }
  };

  const canAny = canPrivate || canPublic;
  const numericPricePreview = Number(price || 0);
  const netSeatPreview =
    numericPricePreview > 0
      ? Number((numericPricePreview * (1 - platformCommissionRate / 100)).toFixed(2))
      : 0;

  return (
    <div className="space-y-5">
      <div className="bg-gradient-to-l from-indigo-700 to-indigo-900 text-white rounded-2xl p-5 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-base sm:text-lg font-bold flex items-center gap-2">
            <Car className="w-5 h-5" />
            إعلانات رحلات السفر بين المحافظات
          </h3>
          <p className="text-xs text-indigo-100 mt-1">
            انشر إعلان رحلة بمدة زمنية محددة (عمولة المنصة الحالية: {platformCommissionRate}% — صافي السائق {Math.max(0, 100 - platformCommissionRate)}%).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTrips()}
          className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold flex items-center gap-1.5 shrink-0"
        >
          <RefreshCw className="w-4 h-4" />
          تحديث
        </button>
      </div>

      {!canAny ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
          <ShieldCheck className="w-10 h-10 text-amber-600 mx-auto" />
          <h4 className="text-sm font-bold text-amber-900">صلاحية نشر رحلات السفر غير مفعّلة لحسابك</h4>
          <p className="text-xs text-amber-800">
            يرجى التواصل مع الإدارة لتفعيل صلاحية «السفر العام» أو «السفر الخاص» لحسابك.
          </p>
        </div>
      ) : (
        <form onSubmit={handlePublish} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <PlusCircle className="w-4 h-4 text-indigo-600" />
            نشر إعلان رحلة سفر جديد
          </h4>

          {/* Type selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {canPublic && (
              <button
                type="button"
                onClick={() => setTravelType('public')}
                className={`p-3 rounded-xl border text-right flex items-center justify-between transition ${
                  travelType === 'public'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-bold'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="text-xs font-bold">رحلة سفر عامة (Public)</div>
                  <div className="text-[11px] text-slate-500">مقاعد متاحة للعملاء للحجز الفوري</div>
                </div>
                <Users className={`w-5 h-5 ${travelType === 'public' ? 'text-indigo-600' : 'text-slate-400'}`} />
              </button>
            )}
            {canPrivate && (
              <button
                type="button"
                onClick={() => setTravelType('private')}
                className={`p-3 rounded-xl border text-right flex items-center justify-between transition ${
                  travelType === 'private'
                    ? 'border-amber-600 bg-amber-50 text-amber-950 font-bold'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="text-xs font-bold">رحلة سفر خاصة (Private)</div>
                  <div className="text-[11px] text-slate-500">للسائقين المعتمدين للرحلات الخاصة</div>
                </div>
                <ShieldCheck className={`w-5 h-5 ${travelType === 'private' ? 'text-amber-600' : 'text-slate-400'}`} />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">من مدينة *</label>
              <input
                type="text"
                value={fromCity}
                onChange={(e) => setFromCity(e.target.value)}
                placeholder="مثال: المنزلة"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">إلى مدينة *</label>
              <input
                type="text"
                value={toCity}
                onChange={(e) => setToCity(e.target.value)}
                placeholder="مثال: القاهرة / المنصورة"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">مكان التواجد ونقطة التجمع *</label>
            <input
              type="text"
              value={pickupLocation}
              onChange={(e) => setPickupLocation(e.target.value)}
              placeholder="مثال: موقف المنزلة الرئيسي أمام البوابة"
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">أجرة التوصيل للفرد (ج.م) *</label>
              <input
                type="number"
                min={1}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="مثال: 150"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                required
              />
              {numericPricePreview > 0 && (
                <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                  صافي نصيبك بعد خصم {platformCommissionRate}% عمولة: {netSeatPreview} ج.م / فرد
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">متاح الحجز لكم فرد؟ *</label>
              <input
                type="number"
                min={1}
                max={50}
                value={totalSeats}
                onChange={(e) => setTotalSeats(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                required
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <label className="block text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-indigo-600" />
              موعد الانطلاق (هو موعد انتهاء الإعلان تلقائيًا) *
            </label>
            <div className="flex flex-wrap gap-2">
              {[
                { label: 'بعد 30 دقيقة', mins: 30 },
                { label: 'بعد ساعة', mins: 60 },
                { label: 'بعد ساعتين', mins: 120 },
                { label: 'بعد 3 ساعات', mins: 180 },
              ].map((p) => (
                <button
                  key={p.mins}
                  type="button"
                  onClick={() => applyPresetMinutes(p.mins)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-indigo-400 text-xs font-semibold text-slate-700"
                >
                  {p.label}
                </button>
              ))}
            </div>
            <input
              type="datetime-local"
              value={departureInput}
              onChange={(e) => setDepartureInput(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 bg-white rounded-xl text-sm"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">موديل المركبة (اختياري)</label>
              <input
                type="text"
                value={carModel}
                onChange={(e) => setCarModel(e.target.value)}
                placeholder="مثال: هيونداي إلنترا / ميكروباص مكيف"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات للركاب (اختياري)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: السيارة مكيفة - التحرك بالموعد المحدد"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={publishing}
            className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold transition shadow-sm"
          >
            {publishing ? 'جاري نشر الإعلان...' : 'نشر إعلان السفر الآن'}
          </button>
        </form>
      )}

      {/* Published Announcements List */}
      <div className="space-y-3">
        <h4 className="text-sm font-bold text-slate-900">إعلانات السفر المنشورة ({trips.length})</h4>
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
            جاري تحميل إعلانات السفر...
          </div>
        ) : trips.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
            لم تقم بنشر أي إعلانات سفر بعد.
          </div>
        ) : (
          trips.map((trip) => {
            const isActive = trip.status === 'active';
            const countdown = isActive ? formatCountdown(trip.departure_at, nowMs) : '';
            const statusLabel =
              trip.status === 'active'
                ? 'نشط ويستقبل حجوزات'
                : trip.status === 'full'
                  ? 'مكتمل العدد'
                  : trip.status === 'expired'
                    ? 'انتهى موعد الانطلاق'
                    : 'تم إنهاؤه مبكرًا';
            const statusClass =
              trip.status === 'active'
                ? 'bg-emerald-100 text-emerald-800'
                : trip.status === 'full'
                  ? 'bg-indigo-100 text-indigo-800'
                  : trip.status === 'expired'
                    ? 'bg-slate-100 text-slate-600'
                    : 'bg-rose-100 text-rose-800';

            return (
              <div
                key={trip.id}
                className={`bg-white rounded-2xl p-4 border shadow-sm space-y-3 ${
                  isActive ? 'border-indigo-300' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        trip.travel_type === 'private' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'
                      }`}
                    >
                      {trip.travel_type === 'private' ? 'رحلة خاصة' : 'رحلة عامة'}
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${statusClass}`}>
                      {statusLabel}
                    </span>
                  </div>
                  <div className="text-sm font-black text-indigo-600">{trip.price} ج.م / فرد</div>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="text-sm font-bold text-slate-900">
                    {trip.from_city} ← {trip.to_city}
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    مكان التواجد: {trip.pickup_location || trip.from_city}
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-600">
                    <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    موعد الانطلاق: {trip.departure_time}
                  </div>
                  {countdown && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[11px]">
                      <CalendarClock className="w-3.5 h-3.5" />
                      {countdown}
                    </div>
                  )}
                </div>

                {Number(trip.total_gross_revenue || 0) > 0 && (
                  <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-slate-700 flex items-center gap-1">
                      <Coins className="w-3.5 h-3.5 text-emerald-600" />
                      إجمالي التذاكر المؤكدة: {trip.total_gross_revenue} ج.م
                    </span>
                    <span className="text-rose-700 font-semibold">
                      عمولة المنصة ({trip.platform_commission_rate ?? platformCommissionRate}%): {trip.total_platform_commission} ج.م
                    </span>
                    <span className="text-emerald-800 font-black">صافي السائق: {trip.total_captain_net} ج.م</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-xs font-bold text-slate-700">
                    المحجوز: <span className="text-indigo-700">{trip.booked_seats ?? 0}</span> من {trip.total_seats} · المتبقي:{' '}
                    <span className="text-emerald-700">{trip.available_seats}</span>
                  </div>
                  {isActive && (
                    <button
                      type="button"
                      disabled={endingId === trip.id}
                      onClick={() => void handleEndEarly(trip.id)}
                      className="px-3 py-1.5 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold flex items-center gap-1.5"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      {endingId === trip.id ? 'جاري الإنهاء...' : 'إنهاء الإعلان مبكرًا'}
                    </button>
                  )}
                </div>

                {Array.isArray(trip.bookings) && trip.bookings.length > 0 && (
                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    <div className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                      <Ticket className="w-3.5 h-3.5" />
                      قائمة الركاب ({trip.bookings.length})
                    </div>
                    <div className="space-y-1.5">
                      {trip.bookings.map((b: any) => {
                        const isConfirmed = String(b.status || 'confirmed') === 'confirmed';
                        return (
                          <div
                            key={b.id}
                            className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                              isConfirmed ? 'bg-slate-50 border-slate-200' : 'bg-rose-50/50 border-rose-200 opacity-80'
                            }`}
                          >
                            <div className="space-y-0.5">
                              <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                                <CheckCircle2 className={`w-3.5 h-3.5 ${isConfirmed ? 'text-emerald-600' : 'text-rose-500'}`} />
                                <span>{b.customer_name} · {b.seats_booked} فرد</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    isConfirmed
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {isConfirmed
                                    ? 'مؤكد'
                                    : b.status === 'cancelled_by_customer'
                                      ? 'ألغاه العميل'
                                      : 'تم مسحه من السائق'}
                                </span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700">
                                  {b.payment_method_label_ar || 'كاش'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                تذكرة: {b.ticket_number} · الإجمالي: {b.total_price} ج.م · صافي لك: {b.captain_net_amount ?? b.total_price} ج.م
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              {b.customer_phone && (
                                <a
                                  href={`tel:${b.customer_phone}`}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1"
                                >
                                  <Phone className="w-3 h-3" />
                                  {b.customer_phone}
                                </a>
                              )}
                              {isConfirmed && (
                                confirmRemoveId === b.id ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={removingBookingId === b.id}
                                      onClick={() => void handleRemovePassenger(trip.id, b.id)}
                                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold"
                                    >
                                      {removingBookingId === b.id ? 'جاري...' : 'تأكيد المسح'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRemoveId(null)}
                                      className="px-2 py-1 rounded-lg bg-slate-200 text-slate-700 text-[11px] font-bold"
                                    >
                                      تراجع
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveId(b.id)}
                                    className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 text-[11px] font-bold flex items-center gap-1"
                                  >
                                    <UserMinus className="w-3 h-3" />
                                    مسح الراكب
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
