import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair,
  BedDouble,
  Camera,
  Check,
  CheckCircle2,
  Clock3,
  DoorClosed,
  Flag,
  HelpCircle,
  Home,
  ImagePlus,
  LampDesk,
  MapPin,
  Minus,
  Navigation,
  Package,
  Phone,
  Plus,
  ReceiptText,
  Refrigerator,
  Sparkles,
  Truck,
  Tv,
  Users,
  UtensilsCrossed,
  WashingMachine,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { GpsMapPicker } from './GpsMapPicker.tsx';

type Point = { lat: number; lng: number };
type Props = {
  customerPhone?: string;
  selectedZoneId?: string;
  isGuest?: boolean;
  onRequireAuth?: () => void;
  notify: (message: string) => void;
};

const ITEMS = [
  { name: 'كنبة', icon: Armchair },
  { name: 'سرير', icon: BedDouble },
  { name: 'دولاب', icon: DoorClosed },
  { name: 'سفرة', icon: UtensilsCrossed },
  { name: 'ثلاجة', icon: Refrigerator },
  { name: 'غسالة', icon: WashingMachine },
  { name: 'مكتب', icon: LampDesk },
  { name: 'كرتون', icon: Package },
  { name: 'أجهزة', icon: Tv },
];

const STATUS_AR: Record<string, string> = {
  pending: 'جاري تعيين السواق',
  captain_assigned: 'تم تعيين السواق',
  captain_en_route: 'السواق في الطريق إليك',
  loading: 'جاري تحميل الأغراض',
  in_transit: 'في الطريق إلى الوجهة',
  delivered: 'اكتمل النقل',
  cancelled: 'اتلغى الطلب',
};

function statusStep(status: string): number {
  if (status === 'delivered') return 5;
  if (status === 'in_transit') return 4;
  if (status === 'loading') return 3;
  if (status === 'captain_en_route') return 2;
  if (status === 'captain_assigned') return 1;
  return 0;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.readAsDataURL(file);
  });
}

export const CustomerCargoView: React.FC<Props> = ({
  customerPhone = '',
  selectedZoneId = 'zn_city_center',
  isGuest = false,
  onRequireAuth,
  notify,
}) => {
  const [step, setStep] = useState(0);
  const [vehicleChoice, setVehicleChoice] = useState('tricycle');
  const [recommendedVehicle, setRecommendedVehicle] = useState('');
  const [recommendation, setRecommendation] = useState<any>(null);
  const [recommendError, setRecommendError] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [pickupAddress, setPickupAddress] = useState('موقعي الحالي (المنزلة)');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [pickupPoint, setPickupPoint] = useState<Point>({ lat: 31.1583, lng: 31.9369 });
  const [dropoffPoint, setDropoffPoint] = useState<Point | null>(null);
  const [pickTarget, setPickTarget] = useState<'pickup' | 'dropoff'>('pickup');
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const searchTimer = useRef<number | null>(null);
  const [itemCounts, setItemCounts] = useState<Record<string, number>>({});
  const [itemsDescription, setItemsDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [workersCount, setWorkersCount] = useState(0);
  const [floorNotes, setFloorNotes] = useState('');
  const [scheduleType, setScheduleType] = useState<'immediate' | 'scheduled'>('immediate');
  const [scheduledAt, setScheduledAt] = useState('');
  const [estimate, setEstimate] = useState<any>(null);
  const [estimating, setEstimating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [moves, setMoves] = useState<any[]>([]);
  const [loadingMoves, setLoadingMoves] = useState(false);

  const needsWorkers = workersCount > 0;
  const selectedFare = estimate?.selected || null;
  const vehicles = Array.isArray(estimate?.vehicles) && estimate.vehicles.length
    ? estimate.vehicles
    : [
        { id: 'tricycle', name_ar: 'تروسيكل', subtitle_ar: 'أغراض متوسطة وكراتين', capacity_ar: '' },
        { id: 'quarter_truck', name_ar: 'ربع نقل', subtitle_ar: 'أثاث كبير ونقل عفش', capacity_ar: '' },
      ];

  const estimatePayload = useCallback(
    () => ({
      vehicle_choice: vehicleChoice,
      ...(recommendedVehicle ? { recommended_vehicle: recommendedVehicle } : {}),
      pickup_lat: pickupPoint.lat,
      pickup_lng: pickupPoint.lng,
      ...(dropoffPoint ? { dropoff_lat: dropoffPoint.lat, dropoff_lng: dropoffPoint.lng } : {}),
      zone_id: selectedZoneId,
      needs_workers: needsWorkers,
      workers_count: workersCount,
      schedule_type: scheduleType,
    }),
    [vehicleChoice, recommendedVehicle, pickupPoint, dropoffPoint, selectedZoneId, needsWorkers, workersCount, scheduleType]
  );

  const refreshEstimate = useCallback(async () => {
    setEstimating(true);
    try {
      setEstimate(await api.estimateCargoMove(estimatePayload()));
    } catch {
      // Keep the previous estimate on a transient connection failure, like the app.
    } finally {
      setEstimating(false);
    }
  }, [estimatePayload]);

  const loadMoves = useCallback(async () => {
    if (isGuest) return;
    setLoadingMoves(true);
    try {
      const res = await api.getCargoMoves();
      setMoves(Array.isArray(res?.items) ? res.items : []);
    } catch {
      // The form remains usable; the next poll/manual refresh retries.
    } finally {
      setLoadingMoves(false);
    }
  }, [isGuest]);

  useEffect(() => {
    void refreshEstimate();
  }, [refreshEstimate]);

  useEffect(() => {
    void loadMoves();
    const timer = window.setInterval(() => void loadMoves(), 25000);
    return () => window.clearInterval(timer);
  }, [loadMoves]);

  const searchPlaces = (value: string, target: 'pickup' | 'dropoff') => {
    setPickTarget(target);
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    if (value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    searchTimer.current = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.searchRidePlaces(value.trim(), pickupPoint);
        setSuggestions(Array.isArray(res?.items) ? res.items.slice(0, 5) : []);
      } catch {
        setSuggestions([]);
      } finally {
        setSearching(false);
      }
    }, 420);
  };

  const selectSuggestion = (place: any) => {
    const lat = Number(place?.lat);
    const lng = Number(place?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const label = String(place?.display_name || place?.name || '');
    if (pickTarget === 'pickup') {
      setPickupPoint({ lat, lng });
      setPickupAddress(label);
    } else {
      setDropoffPoint({ lat, lng });
      setDropoffAddress(label);
    }
    setSuggestions([]);
  };

  const onMapPick = async (lat: number, lng: number) => {
    if (pickTarget === 'pickup') {
      setPickupPoint({ lat, lng });
      setPickupAddress('مكان التحميل على الخريطة');
    } else {
      setDropoffPoint({ lat, lng });
      setDropoffAddress('مكان الوصول على الخريطة');
    }
    try {
      const rev = await api.reverseGeocodeRide(lat, lng);
      const label = String(rev?.display_name || '');
      if (label) {
        if (pickTarget === 'pickup') setPickupAddress(label);
        else setDropoffAddress(label);
      }
    } catch {
      // Coordinates are already captured.
    }
  };

  const detectGps = () => {
    if (!navigator.geolocation) {
      notify('اضغط على الخريطة لتحديد مكان التحميل أو الوصول يدويًا');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPickupPoint(point);
        try {
          const rev = await api.reverseGeocodeRide(point.lat, point.lng);
          if (rev?.display_name) setPickupAddress(rev.display_name);
        } catch {
          setPickupAddress('موقعي الحالي (المنزلة)');
        }
      },
      () => notify('اضغط على الخريطة لتحديد مكان التحميل أو الوصول يدويًا'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = 5 - photos.length;
    if (room <= 0) {
      notify('الحد الأقصى 5 صور لكل طلب نقل');
      return;
    }
    const next: string[] = [];
    for (const file of Array.from(files).slice(0, room)) {
      if (file.size > 5 * 1024 * 1024) {
        notify('حجم الصورة كبير جدًا (الحد الأقصى 5 ميجابايت)');
        continue;
      }
      try {
        next.push(await readFileAsDataUrl(file));
      } catch (error) {
        notify(error instanceof Error ? error.message : 'تعذر إضافة الصورة');
      }
    }
    if (next.length) {
      setPhotos((prev) => [...prev, ...next].slice(0, 5));
      setRecommendError('');
    }
  };

  const fullItemsDescription = useMemo(() => {
    const counted = Object.entries(itemCounts)
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${name} × ${count}`)
      .join('، ');
    return [counted, itemsDescription.trim()].filter(Boolean).join(' — ');
  }, [itemCounts, itemsDescription]);

  const runRecommendation = async () => {
    if (isGuest) {
      onRequireAuth?.();
      return;
    }
    if (fullItemsDescription.length < 3 && photos.length === 0) {
      notify('اكتب وصف الأغراض أو أرفق صورة واحدة على الأقل أولًا');
      return;
    }
    setAnalyzing(true);
    setRecommendError('');
    try {
      const res = await api.recommendCargoVehicle({
        ...estimatePayload(),
        items_description: fullItemsDescription,
        floor_notes: floorNotes.trim(),
        photos,
      });
      setRecommendation(res?.recommendation || null);
      setRecommendedVehicle(String(res?.recommendation?.recommended_vehicle || ''));
      if (res?.pricing) setEstimate(res.pricing);
    } catch (error) {
      setRecommendError(
        `تعذر التحليل التلقائي الآن (${error instanceof Error ? error.message : 'خطأ غير معروف'}). يمكنك تأكيد الطلب مباشرة بخيار «ساعدني أختار» وسيتواصل معك فريق اطلبها لتحديد الأنسب بعد مراجعة صورك.`
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const validateStep = (): boolean => {
    let error = '';
    if (step === 1 && pickupAddress.trim().length < 3) error = 'حدد مكان التحميل بالبحث أو على الخريطة';
    if (step === 1 && dropoffAddress.trim().length < 3) error = 'حدد مكان الوصول بالبحث أو على الخريطة';
    if (step === 2 && fullItemsDescription.length < 3 && photos.length === 0) error = 'اكتب الأغراض أو صوّرها';
    if (step === 4 && scheduleType === 'scheduled' && !scheduledAt) error = 'اختر تاريخ ووقت النقل';
    if (error) notify(error);
    return !error;
  };

  const submit = async () => {
    if (isGuest) {
      onRequireAuth?.();
      return;
    }
    if (pickupAddress.trim().length < 3 || dropoffAddress.trim().length < 3) {
      notify('يرجى تحديد مكان التحميل ومكان الوصول أولًا');
      setStep(1);
      return;
    }
    if (fullItemsDescription.length < 3 && photos.length === 0) {
      notify('اكتب وصف الأغراض أو أرفق صورًا للأغراض المراد نقلها');
      setStep(2);
      return;
    }
    if (scheduleType === 'scheduled' && !scheduledAt) {
      notify('يرجى اختيار التاريخ والوقت للموعد اللاحق');
      setStep(4);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createCargoMove({
        vehicle_choice: vehicleChoice,
        ...(recommendedVehicle ? { recommended_vehicle: recommendedVehicle } : {}),
        ...(recommendation ? { ai_recommendation: recommendation } : {}),
        pickup_address: pickupAddress.trim(),
        pickup_lat: pickupPoint.lat,
        pickup_lng: pickupPoint.lng,
        dropoff_address: dropoffAddress.trim(),
        ...(dropoffPoint ? { dropoff_lat: dropoffPoint.lat, dropoff_lng: dropoffPoint.lng } : {}),
        zone_id: selectedZoneId,
        items_description: fullItemsDescription,
        items: Object.entries(itemCounts)
          .filter(([, count]) => count > 0)
          .map(([name_ar, quantity]) => ({ name_ar, quantity })),
        photos,
        needs_workers: needsWorkers,
        workers_count: workersCount,
        floor_notes: floorNotes.trim(),
        schedule_type: scheduleType,
        ...(scheduleType === 'scheduled' ? { scheduled_at: new Date(scheduledAt).toISOString() } : {}),
        ...(customerPhone ? { customer_phone: customerPhone } : {}),
      });
      const created = res?.cargo_move;
      notify(
        `تم تأكيد طلب النقل ${created?.request_number || ''} بنجاح! رمز التسليم OTP: ${created?.delivery_otp || ''}`
      );
      setItemsDescription('');
      setFloorNotes('');
      setPhotos([]);
      setItemCounts({});
      setRecommendation(null);
      setRecommendedVehicle('');
      setRecommendError('');
      setStep(0);
      await loadMoves();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'تعذر إرسال طلب النقل');
    } finally {
      setSubmitting(false);
    }
  };

  const vehicleTitle =
    vehicleChoice === 'help_me_choose'
      ? recommendedVehicle
        ? `ساعدني أختار (مقترح: ${vehicles.find((v: any) => v.id === recommendedVehicle)?.name_ar || recommendedVehicle})`
        : 'ساعدني أختار (تحديد العربية حسب الأغراض والصور)'
      : vehicles.find((v: any) => v.id === vehicleChoice)?.name_ar || vehicleChoice;

  const activeMoves = moves.filter((m) => !['delivered', 'cancelled'].includes(String(m.status)));
  const pastMoves = moves.filter((m) => ['delivered', 'cancelled'].includes(String(m.status)));

  return (
    <div className="space-y-5">
      <section className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900">انقل أشيائك</h3>
            <p className="text-xs text-slate-500">نفس خطوات التطبيق: العربية، المكان، الأغراض، العمال، الموعد، السعر، التأكيد.</p>
          </div>
          <span className="text-xs font-black text-slate-500">{step + 1} من 7</span>
        </div>
        <div className="mt-3 h-2 rounded-full bg-slate-100 overflow-hidden" aria-label={`الخطوة ${step + 1} من 7`}>
          <div className="h-full bg-[#A92224] transition-all" style={{ width: `${((step + 1) / 7) * 100}%` }} />
        </div>

        <div className="mt-5">
          {step === 0 && (
            <div className="space-y-3">
              {vehicles.map((vehicle: any) => {
                const selected = vehicleChoice === vehicle.id;
                const option = estimate?.options?.[vehicle.id];
                return (
                  <button
                    key={vehicle.id}
                    type="button"
                    onClick={() => setVehicleChoice(vehicle.id)}
                    className={`w-full flex items-center gap-3 rounded-2xl border-2 p-4 text-right ${selected ? 'border-[#A92224] bg-red-50' : 'border-slate-200 bg-white'}`}
                  >
                    <Truck className="w-11 h-11 text-[#A92224] shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block font-black text-slate-900">{vehicle.name_ar}</span>
                      <span className="block text-xs text-slate-500 whitespace-pre-line">
                        {[vehicle.subtitle_ar, vehicle.capacity_ar].filter(Boolean).join('\n')}
                      </span>
                      {option && <span className="block font-black text-[#A92224]">{option.total_fare} ج.م</span>}
                    </span>
                    {selected ? <CheckCircle2 className="w-6 h-6 text-[#A92224]" /> : <span className="w-6 h-6 rounded-full border-2 border-slate-300" />}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setVehicleChoice('help_me_choose')}
                className={`w-full flex items-center gap-3 rounded-2xl border-2 p-4 text-right ${vehicleChoice === 'help_me_choose' ? 'border-amber-600 bg-amber-50' : 'border-slate-200 bg-white'}`}
              >
                <HelpCircle className="w-9 h-9 text-amber-600 shrink-0" />
                <span>
                  <span className="block font-black">مش عارف تختار؟</span>
                  <span className="block text-xs text-slate-500">هنقترح لك الأنسب بعد ما تصوّر أغراضك وتكتبها</span>
                </span>
              </button>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <label className="block">
                <span className="text-xs font-bold text-slate-700">مكان الاستلام (من)</span>
                <span className="mt-1 flex gap-2">
                  <input
                    value={pickupAddress}
                    onFocus={() => setPickTarget('pickup')}
                    onChange={(e) => {
                      setPickupAddress(e.target.value);
                      searchPlaces(e.target.value, 'pickup');
                    }}
                    className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-3 text-sm"
                  />
                  <button type="button" onClick={detectGps} className="px-3 rounded-xl border border-slate-300" aria-label="استخدم موقعي الحالي">
                    <Navigation className="w-5 h-5 text-[#A92224]" />
                  </button>
                </span>
              </label>
              <label className="block">
                <span className="text-xs font-bold text-slate-700">مكان التسليم (إلى)</span>
                <input
                  value={dropoffAddress}
                  onFocus={() => setPickTarget('dropoff')}
                  onChange={(e) => {
                    setDropoffAddress(e.target.value);
                    searchPlaces(e.target.value, 'dropoff');
                  }}
                  placeholder="ابحث بالاسم أو اضغط على الخريطة"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3 text-sm"
                />
              </label>
              {searching && <p className="text-xs text-slate-500">جاري البحث عن المكان...</p>}
              {suggestions.length > 0 && (
                <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                  {suggestions.map((place, index) => (
                    <button key={`${place.display_name}-${index}`} type="button" onClick={() => selectSuggestion(place)} className="w-full flex gap-2 p-3 text-right hover:bg-red-50">
                      <MapPin className="w-5 h-5 text-[#A92224] shrink-0" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold">{place.short_name || place.display_name}</span>
                        <span className="block truncate text-xs text-slate-500">{place.display_name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {(['pickup', 'dropoff'] as const).map((target) => (
                  <button
                    key={target}
                    type="button"
                    onClick={() => setPickTarget(target)}
                    className={`rounded-full py-2 text-sm font-bold border ${pickTarget === target ? 'bg-[#A92224] text-white border-[#A92224]' : 'bg-white border-slate-300'}`}
                  >
                    {target === 'pickup' ? 'تحديد التحميل' : 'تحديد الوصول'}
                  </button>
                ))}
              </div>
              <GpsMapPicker
                heightClass="h-[230px]"
                pickup={{ ...pickupPoint, label: 'التحميل' }}
                dropoff={dropoffPoint ? { ...dropoffPoint, label: 'الوصول' } : null}
                pickTarget={pickTarget}
                onMapPick={onMapPick}
                center={[pickupPoint.lat, pickupPoint.lng]}
                zoom={13.5}
              />
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {ITEMS.map(({ name, icon: Icon }) => {
                  const count = itemCounts[name] || 0;
                  return (
                    <div key={name} className={`rounded-2xl border p-2 text-center ${count ? 'border-amber-600 bg-amber-50' : 'border-slate-200 bg-white'}`}>
                      <Icon className="w-8 h-8 mx-auto text-[#A92224]" />
                      <div className="text-xs font-bold mt-1">{name}</div>
                      <div className="flex items-center justify-center gap-1 mt-1">
                        <button type="button" disabled={!count} onClick={() => setItemCounts((p) => ({ ...p, [name]: Math.max(0, count - 1) }))} className="p-1 disabled:opacity-30" aria-label={`إنقاص ${name}`}>
                          <Minus className="w-4 h-4" />
                        </button>
                        <strong className="min-w-5">{count}</strong>
                        <button type="button" onClick={() => setItemCounts((p) => ({ ...p, [name]: count + 1 }))} className="p-1" aria-label={`زيادة ${name}`}>
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <textarea
                value={itemsDescription}
                onChange={(e) => setItemsDescription(e.target.value)}
                rows={3}
                placeholder="مثال: ثلاجة 14 قدم، غسالة، 5 كراتين ملابس..."
                aria-label="اكتب الأغراض هي إيه"
                className="w-full rounded-xl border border-slate-300 px-3 py-3 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 py-3 text-sm font-bold cursor-pointer">
                  <Camera className="w-5 h-5" /> صوّر الأغراض
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void addPhotos(e.target.files)} />
                </label>
                <label className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 py-3 text-sm font-bold cursor-pointer">
                  <ImagePlus className="w-5 h-5" /> من الهاتف
                  <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => void addPhotos(e.target.files)} />
                </label>
              </div>
              {photos.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {photos.map((photo, index) => (
                    <span key={index} className="relative shrink-0">
                      <img src={photo} alt={`صورة أغراض ${index + 1}`} className="w-20 h-20 rounded-xl object-cover" />
                      <button type="button" onClick={() => setPhotos((p) => p.filter((_, i) => i !== index))} className="absolute top-1 left-1 rounded-full bg-black/80 text-white p-1" aria-label="إزالة الصورة">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {vehicleChoice === 'help_me_choose' && (
                <div className="space-y-2">
                  <button type="button" disabled={analyzing} onClick={() => void runRecommendation()} className="w-full flex items-center justify-center gap-2 rounded-xl bg-amber-600 text-white py-3 font-bold disabled:opacity-60">
                    <Sparkles className="w-5 h-5" /> {analyzing ? 'جاري تحليل الأغراض...' : 'اقترح العربية المناسبة'}
                  </button>
                  {recommendation && (
                    <p className="text-sm font-bold text-emerald-800">
                      الترشيح: {recommendation.recommended_vehicle_ar} — {recommendation.reason_ar || ''}
                    </p>
                  )}
                  {recommendError && <p className="text-xs leading-6 text-slate-700">{recommendError}</p>}
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-red-50 py-6 text-center">
                <Users className="w-12 h-12 mx-auto text-[#A92224]" />
                <div className="font-black mt-2">عمال تحميل وتنزيل</div>
                <div className="text-xs text-slate-500">هيوصل إشعار لعدد العمال اللي تختاره</div>
              </div>
              <div>
                <div className="text-sm font-bold mb-2">عدد العمال</div>
                <div className="grid grid-cols-5 gap-2">
                  {[0, 1, 2, 3, 4].map((count) => (
                    <button key={count} type="button" onClick={() => setWorkersCount(count)} className={`rounded-xl border py-3 ${workersCount === count ? 'bg-[#A92224] text-white border-[#A92224]' : 'bg-white border-slate-300'}`}>
                      <span className="block text-lg font-black">{count}</span>
                      <span className="block text-[11px]">{count === 0 ? 'بدون' : 'عامل'}</span>
                    </button>
                  ))}
                </div>
                {needsWorkers && (
                  <div className="flex items-center justify-center gap-4 mt-3">
                    <button type="button" disabled={workersCount <= 1} onClick={() => setWorkersCount((c) => Math.max(1, c - 1))} className="p-2 disabled:opacity-30" aria-label="إنقاص العمال"><Minus /></button>
                    <strong>{workersCount} عامل</strong>
                    <button type="button" disabled={workersCount >= 10} onClick={() => setWorkersCount((c) => Math.min(10, c + 1))} className="p-2 disabled:opacity-30" aria-label="زيادة العمال"><Plus /></button>
                  </div>
                )}
              </div>
              <input value={floorNotes} onChange={(e) => setFloorNotes(e.target.value)} placeholder="الدور والأسانسير وملاحظات — مثال: الدور الثالث بدون أسانسير" className="w-full rounded-xl border border-slate-300 px-3 py-3 text-sm" />
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => setScheduleType('immediate')} className={`rounded-2xl border-2 p-5 ${scheduleType === 'immediate' ? 'bg-[#A92224] text-white border-[#A92224]' : 'bg-white border-slate-300'}`}>
                  <Clock3 className="w-8 h-8 mx-auto" />
                  <span className="block text-lg font-black mt-2">فوري</span>
                  <span className="block text-xs opacity-80">دلوقتي</span>
                </button>
                <button type="button" onClick={() => setScheduleType('scheduled')} className={`rounded-2xl border-2 p-5 ${scheduleType === 'scheduled' ? 'bg-[#A92224] text-white border-[#A92224]' : 'bg-white border-slate-300'}`}>
                  <Clock3 className="w-8 h-8 mx-auto" />
                  <span className="block text-lg font-black mt-2">بوقت</span>
                  <span className="block text-xs opacity-80">حدد الموعد</span>
                </button>
              </div>
              {scheduleType === 'scheduled' && (
                <input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-3 text-sm" aria-label="تاريخ ووقت النقل" />
              )}
              <p className="text-xs leading-6 text-slate-600">السواق هيجيله الأوردر في الحال، والعمال هيتبلغوا قبل الموعد بساعة إن لسه على المهمة ساعة.</p>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-3">
              <div>
                <div className="font-black">سعر واضح من غير مفاجآت</div>
                <div className="text-xs text-slate-500">المسافة التقديرية {estimate?.distance_km ?? '—'} كم</div>
              </div>
              {estimating && <p className="text-sm text-slate-500">جاري حساب السعر...</p>}
              {selectedFare ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2 text-sm">
                  <div className="flex justify-between"><span>فتح العداد / الأجرة الأساسية</span><strong>{selectedFare.base_fare} ج.م</strong></div>
                  <div className="flex justify-between"><span>تكلفة المسافة ({selectedFare.distance_km} كم)</span><strong>{selectedFare.distance_fare} ج.م</strong></div>
                  {needsWorkers && <div className="flex justify-between"><span>عمال التحميل والتنزيل ({workersCount} × {selectedFare.worker_unit_fee} ج.م)</span><strong>{selectedFare.workers_fare} ج.م</strong></div>}
                  <div className="border-t border-amber-200 pt-3 flex items-end justify-between">
                    <span className="font-black">الإجمالي</span>
                    <span className="text-2xl font-black text-[#A92224]">{selectedFare.total_fare} جنيه</span>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
                  النطاق التقديري حسب العربية الأنسب: <strong className="text-[#A92224]">{estimate?.estimated_min_total ?? '—'} - {estimate?.estimated_max_total ?? '—'} ج.م</strong>
                </div>
              )}
              <p className="text-sm font-bold">الدفع كاش عند الاستلام</p>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-3 text-sm">
              <h4 className="font-black text-base">راجع بياناتك وأكد الحجز</h4>
              {[
                ['نوع العربية', vehicleTitle],
                ['مكان التحميل', pickupAddress],
                ['مكان الوصول', dropoffAddress],
                ['المسافة التقديرية', `${estimate?.distance_km ?? '—'} كم`],
                ['الأغراض', fullItemsDescription || 'موضحة في الصور المرفقة'],
                ['الصور المرفقة', photos.length ? `${photos.length} صورة` : 'بدون صور'],
                ['عمال التحميل والتنزيل', needsWorkers ? `نعم (${workersCount} عامل)` : 'لا (بدون عمال)'],
                ...(floorNotes.trim() ? [['الدور والسلالم', floorNotes.trim()]] : []),
                ['موعد النقل', scheduleType === 'scheduled' && scheduledAt ? new Date(scheduledAt).toLocaleString('ar-EG') : 'فوري الآن'],
              ].map(([label, value]) => (
                <div key={label} className="flex gap-3 border-b border-slate-100 pb-2">
                  <span className="w-32 shrink-0 text-slate-500">{label}</span>
                  <strong className="min-w-0">{value}</strong>
                </div>
              ))}
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-end justify-between">
                <span className="font-black">الإجمالي المستحق</span>
                <span className="text-2xl font-black text-[#A92224]">
                  {selectedFare ? `${selectedFare.total_fare} جنيه` : `${estimate?.estimated_min_total ?? '—'} - ${estimate?.estimated_max_total ?? '—'} جنيه`}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 flex gap-3">
          {step > 0 && (
            <button type="button" onClick={() => setStep((s) => s - 1)} className="flex-1 rounded-xl border border-slate-300 py-3 font-bold">
              السابق
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={async () => {
              if (step === 6) {
                await submit();
                return;
              }
              if (!validateStep()) return;
              if (step === 4 || step === 5) await refreshEstimate();
              setStep((s) => Math.min(6, s + 1));
            }}
            className="flex-[2] rounded-xl bg-[#A92224] text-white py-3 font-black disabled:opacity-60"
          >
            {step === 6 ? (submitting ? 'جاري إرسال الطلب...' : 'تأكيد الطلب ✓') : 'التالي'}
          </button>
        </div>
      </section>

      {!isGuest && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-black">متابعة طلب النقل</h3>
            <button type="button" onClick={() => void loadMoves()} className="text-xs font-bold text-[#A92224]">
              {loadingMoves ? 'جاري التحديث...' : 'تحديث'}
            </button>
          </div>
          {activeMoves.length === 0 && <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-2xl p-4">لا توجد طلبات نقل قيد التنفيذ حاليًا.</p>}
          {activeMoves.map((move) => (
            <CargoTrackingCard key={move.id} move={move} notify={notify} onChanged={loadMoves} />
          ))}
          {pastMoves.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <h4 className="font-black text-sm mb-3">سجل طلبات النقل السابقة</h4>
              <div className="space-y-3">
                {pastMoves.map((move) => (
                  <div key={move.id} className="text-sm border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                    <strong>{move.request_number} · {move.vehicle_label_ar}</strong>
                    <div className="text-xs text-slate-500 mt-1">{move.pickup_address} ← {move.dropoff_address}</div>
                    <div className="text-xs mt-1">{STATUS_AR[String(move.status)] || move.status} · {move.final_total ?? move.estimated_total} ج.م</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};

const CargoTrackingCard: React.FC<{ move: any; notify: (m: string) => void; onChanged: () => Promise<void> }> = ({ move, notify, onChanged }) => {
  const status = String(move.status || 'pending');
  const step = statusStep(status);
  const workers = (Array.isArray(move.workers) ? move.workers : []).filter((w: any) => w.status !== 'declined');
  const timeline = [
    ['تم استلام الطلب', 'تم تأكيد طلبك بنجاح', ReceiptText],
    ['تم تعيين السواق والعمال', 'فريق النقل جاهز للتحرك', Users],
    ['السواق في الطريق إليك', 'الطاقم في طريقه إلى عنوانك الحالي', Truck],
    ['تحميل الأغراض', 'رفع وتحميل العفش والأغراض', Package],
    ['في الطريق إلى الوجهة', 'التوجه إلى مكان الوصول', MapPin],
    ['اكتمال النقل', 'تسليم الأغراض في العنوان الجديد', Flag],
  ] as const;

  const act = async (action: 'cancel' | 'confirm') => {
    try {
      if (action === 'cancel') await api.cancelCargoMove(String(move.id));
      else await api.confirmCargoMoveDelivery(String(move.id));
      await onChanged();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'تعذر تنفيذ الإجراء');
    }
  };

  return (
    <article className="bg-white border border-amber-200 rounded-3xl overflow-hidden shadow-sm">
      <header className="bg-gradient-to-l from-red-800 to-red-950 text-white p-4 flex items-center gap-3">
        <span className="w-14 h-14 rounded-full bg-white border-4 border-amber-400 flex items-center justify-center shrink-0">
          <Truck className="w-7 h-7 text-[#A92224]" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-lg font-black">{STATUS_AR[status] || status}</span>
          <span className="block text-xs text-white/75">طلب رقم {move.request_number} · {move.vehicle_label_ar}</span>
          <span className="inline-block mt-1 rounded-full bg-white text-slate-900 px-2 py-0.5 text-[11px] font-bold">● قيد التنفيذ</span>
        </span>
        <span className="text-center shrink-0">
          <span className="block text-[11px] text-white/75">الإجمالي</span>
          <span className="block text-3xl font-black">{move.final_total ?? move.estimated_total}</span>
          <span className="block text-xs font-bold text-amber-400">جنيه</span>
        </span>
      </header>
      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h4 className="font-black">حالة الطلب</h4>
          <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-bold">{move.vehicle_label_ar}</span>
        </div>
        <ol className="space-y-1">
          {timeline.map(([title, sub, Icon], index) => {
            const done = index < step || status === 'delivered';
            const current = index === step && status !== 'delivered';
            return (
              <li key={title} className={`flex items-center gap-3 rounded-2xl px-3 py-2 ${current ? 'bg-amber-50 border border-amber-400' : ''}`}>
                <span className={`rounded-full flex items-center justify-center shrink-0 ${current ? 'w-11 h-11' : 'w-8 h-8'} ${done || current ? 'bg-[#A92224] text-white' : 'bg-slate-200 text-slate-500'}`}>
                  {done ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className={`block text-sm font-black ${current ? 'text-[#A92224]' : ''}`}>{title}</span>
                  <span className="block text-xs text-slate-500">{sub}</span>
                </span>
                {current && <span className="rounded-full bg-[#A92224] text-white px-2 py-1 text-xs font-bold">الآن</span>}
              </li>
            );
          })}
        </ol>

        <div className="border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between">
            <h4 className="font-black">السواق والعمال</h4>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">فريق من {1 + workers.length} أشخاص</span>
          </div>
          {move.captain_name ? (
            <div className="flex items-center gap-3 mt-3">
              <span className="w-14 h-14 rounded-full bg-[#A92224] text-white flex items-center justify-center font-black text-xl">{String(move.captain_name).slice(0, 1)}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-black">{move.captain_name}</span>
                <span className="block text-xs text-slate-500">السواق{move.captain_vehicle_plate ? ` · ${move.captain_vehicle_plate}` : ''}</span>
              </span>
              {move.captain_phone && (
                <a href={`tel:${move.captain_phone}`} className="w-11 h-11 rounded-full bg-[#A92224] text-white flex items-center justify-center" aria-label="اتصال بالسواق">
                  <Phone className="w-5 h-5" />
                </a>
              )}
            </div>
          ) : (
            <p className="mt-3 text-sm font-bold text-slate-600">جاري عرض الأوردر على سواق</p>
          )}
          {workers.length > 0 ? (
            <div className="mt-4 space-y-2">
              <h5 className="text-sm font-black">العمال المساعدون</h5>
              {workers.map((worker: any, index: number) => (
                <div key={worker.provider_id || index} className="flex items-center gap-3">
                  <span className="w-10 h-10 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center font-black">{String(worker.name || 'ع').slice(0, 1)}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-bold">{worker.name}</span>
                    <span className="block text-xs text-slate-500">{worker.status === 'arrived' ? 'وصل مكان التحميل' : worker.status === 'accepted' ? 'قبل المهمة' : 'مستني قبوله'}</span>
                  </span>
                  {worker.phone && (
                    <a href={`tel:${worker.phone}`} className="p-2 text-[#A92224]" aria-label={`اتصال بـ ${worker.name}`}>
                      <Phone className="w-5 h-5" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          ) : move.needs_workers ? (
            <p className="mt-3 text-sm font-bold text-amber-700">
              مطلوب {move.workers_count} عمال تحميل وتنزيل — هيتبلغوا {move.schedule_type === 'scheduled' ? 'قبل الموعد بساعة' : 'دلوقتي'}
            </p>
          ) : null}
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-3">
          <h4 className="font-black">تفاصيل الوصول والمكان</h4>
          <div className="flex gap-3"><span className="w-10 h-10 rounded-full bg-[#A92224] text-white flex items-center justify-center shrink-0"><Home className="w-5 h-5" /></span><span><strong className="block text-sm">الاستلام من</strong><span className="text-sm text-slate-600">{move.pickup_address}</span></span></div>
          <div className="flex gap-3"><span className="w-10 h-10 rounded-full bg-amber-400 text-slate-900 flex items-center justify-center shrink-0"><MapPin className="w-5 h-5" /></span><span><strong className="block text-sm">التوصيل إلى</strong><span className="text-sm text-slate-600">{move.dropoff_address}</span></span></div>
          {move.items_description && (
            <div>
              <h5 className="font-black text-sm">ملخص الأغراض</h5>
              <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm">{move.items_description}</p>
            </div>
          )}
          {move.delivery_otp && (
            <div className="rounded-xl bg-slate-900 text-white p-3 flex items-center justify-between">
              <span className="text-sm text-white/75">رمز تأكيد التسليم:</span>
              <strong className="text-xl tracking-[0.3em] text-amber-400">{move.delivery_otp}</strong>
            </div>
          )}
          <div className="flex gap-3">
            {move.captain_phone && (
              <a href={`tel:${move.captain_phone}`} className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-[#A92224] text-white py-3 font-bold">
                <Phone className="w-5 h-5" /> اتصال بالسواق
              </a>
            )}
            {['pending', 'captain_assigned'].includes(status) && (
              <button type="button" onClick={() => void act('cancel')} className="flex-1 flex items-center justify-center gap-2 rounded-xl border border-[#A92224] text-[#A92224] py-3 font-bold">
                <X className="w-5 h-5" /> إلغاء الطلب
              </button>
            )}
          </div>
          {status === 'in_transit' && (
            <button type="button" onClick={() => void act('confirm')} className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 text-white py-3 font-bold">
              <CheckCircle2 className="w-5 h-5" /> تأكيد استلام الأغراض
            </button>
          )}
        </div>
      </div>
    </article>
  );
};
