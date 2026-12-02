import React, { useEffect, useState } from 'react';
import { Calendar, Car, CheckCircle2, Clock, MapPin, Search, ShieldCheck, Star, Users, X } from 'lucide-react';
import { api } from '../../lib/api.ts';

interface Props {
  notify: (msg: string) => void;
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
  const [bookingModal, setBookingModal] = useState(false);
  const [submittingBooking, setSubmittingBooking] = useState(false);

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
      // ignore
    }
  };

  useEffect(() => {
    void loadTrips();
    void loadBookings();
  }, [travelType]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void loadTrips();
  };

  const handleBookSubmit = async () => {
    if (!selectedTrip) return;
    setSubmittingBooking(true);
    try {
      await api.bookTravelTrip(selectedTrip.id, seatsBooked);
      notify('تم تأكيد حجز رحلة السفر بنجاح!');
      setBookingModal(false);
      setSelectedTrip(null);
      setSeatsBooked(1);
      await loadTrips();
      await loadBookings();
    } catch (err) {
      notify((err as Error).message || 'تعذر إتمام حجز الرحلة');
    } finally {
      setSubmittingBooking(false);
    }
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
            اختر بين الرحلات الخاصة (مع سائقين معتمدين خصيصاً) أو الرحلات العامة المتاحة للحجز الفوري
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
            onClick={() => setViewMode('my_bookings')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
              viewMode === 'my_bookings' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            حجوزاتي المسجلة ({bookings.length})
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
              <label className="block text-xs font-medium text-slate-600 mb-1">مدينة الانطلاق (From)</label>
              <input
                type="text"
                placeholder="مثال: القاهرة، المنزلة، المنصورة"
                value={fromCity}
                onChange={(e) => setFromCity(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">مدينة الوصول (To)</label>
              <input
                type="text"
                placeholder="مثال: الإسكندرية، شرم الشيخ، دمياط"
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
              {trips.map((trip) => (
                <div key={trip.id} className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                        trip.travel_type === 'private' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'
                      }`}>
                        {trip.travel_type === 'private' ? 'رحلة خاصة' : 'رحلة عامة'}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">{trip.car_model || 'سيارة مجهزة'}</span>
                    </div>
                    <div className="text-base font-black text-indigo-600 tabular-nums">{trip.price} ج.م</div>
                  </div>

                  <div className="space-y-2 text-sm">
                    <div className="flex items-center gap-2 text-slate-800">
                      <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-bold">{trip.from_city}</span>
                      <span className="text-slate-400">←</span>
                      <span className="font-bold">{trip.to_city}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>موعد السفر: {trip.departure_time}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                      <span className="flex items-center gap-1 font-medium">
                        <Users className="w-4 h-4 text-slate-400" />
                        المقاعد المتاحة: <strong className="text-indigo-600">{trip.available_seats}</strong> من {trip.total_seats}
                      </span>
                      <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-lg">مفعل وجاهز</span>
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
                      disabled={trip.available_seats <= 0}
                      onClick={() => {
                        setSelectedTrip(trip);
                        setSeatsBooked(1);
                        setBookingModal(true);
                      }}
                      className="py-2 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-sm"
                    >
                      {trip.available_seats > 0 ? 'حجز مقعد' : 'مكتمل الحجز'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        /* My Bookings List */
        <div className="space-y-4">
          <h3 className="text-sm font-bold text-slate-900">سجل حجوزات السفر الخاصة بك</h3>
          {bookings.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200">
              <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h4 className="text-sm font-bold text-slate-800">ليس لديك أي حجوزات سفر مسجلة حالياً</h4>
            </div>
          ) : (
            <div className="space-y-3">
              {bookings.map((b) => (
                <div key={b.id} className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-100 text-indigo-800">
                        {b.travel_type === 'private' ? 'رحلة خاصة' : 'رحلة عامة'}
                      </span>
                      <span className="text-xs font-bold text-slate-900">{b.from_city} ← {b.to_city}</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      موعد السفر: {b.departure_time} • المقاعد المحجوزة: {b.seats_booked}
                    </div>
                    <div className="text-xs text-slate-600">
                      السائق: <strong>{b.captain_name}</strong> ({b.captain_phone}) • المركبة: {b.car_model || b.vehicle_type}
                    </div>
                  </div>
                  <div className="text-left sm:text-right">
                    <div className="text-sm font-black text-indigo-600">{b.total_price} ج.م</div>
                    <span className="inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                      مؤكد
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Booking Modal */}
      {bookingModal && selectedTrip && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in duration-200">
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
                  {selectedTrip.from_city} إلى {selectedTrip.to_city}
                </div>
                <div className="text-slate-600">موعد السفر: {selectedTrip.departure_time}</div>
                <div className="text-slate-600">السائق: {selectedTrip.captain?.name} ({selectedTrip.captain?.phone})</div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">عدد المقاعد المطلوبة:</label>
                <select
                  value={seatsBooked}
                  onChange={(e) => setSeatsBooked(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                >
                  {Array.from({ length: Math.min(6, selectedTrip.available_seats) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'مقعد' : 'مقاعد'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-sm font-bold text-slate-900">
                <span>إجمالي التكلفة:</span>
                <span className="text-indigo-600 text-base">{Number(selectedTrip.price) * seatsBooked} ج.م</span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-3">
              <button
                type="button"
                onClick={() => setBookingModal(false)}
                className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={submittingBooking}
                onClick={() => void handleBookSubmit()}
                className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-sm"
              >
                {submittingBooking ? 'جاري التأكيد...' : 'تأكيد ودفع الحجز'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
