import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiUrl } from '../lib/apiBase.ts';
import { Activity, Antenna, AppWindow, Armchair, ArrowUpDown, Bath, BatteryCharging, BedDouble, Bike, Blinds, BrickWall, Bug, Building, Building2, Cable, Camera, Car, CarFront, Cctv, CircleDot, ClipboardCheck, Cog, CookingPot, Cpu, Disc, Disc3, DoorClosed, DoorOpen, Drill, Droplets, Factory, Fence, Filter, Flame, Fuel, Gauge, Gem, Grid2x2, Hammer, HardHat, House, KeyRound, Layers, LayoutGrid, Leaf, LifeBuoy, Lightbulb, MapPin, Megaphone, Mic, Monitor, MonitorSmartphone, Navigation, PaintRoller, Paintbrush, Palette, PenTool, Printer, Receipt, RectangleHorizontal, RefreshCcw, Refrigerator, Ruler, SatelliteDish, Scissors, Search, Send, Settings, ShieldCheck, Shirt, ShowerHead, Siren, Smartphone, Snowflake, Sofa, Sparkles, Speaker, Sprout, Square, Star, Store, Sun, Tablet, Tractor, TreePine, Trees, Truck, Tv, Umbrella, Utensils, UtensilsCrossed, Warehouse, WashingMachine, Waves, Wifi, Wind, Wrench, X, Zap } from 'lucide-react';


// كل خدمة برسمة شبه مربعات «شغلانة» (مش مفتاح واحد للكل)،
// ولون هادي مدموج من الأحمر والأصفر بدل الأحمر والأصفر الصريحين.
const SERVICE_ICONS: Record<string, any> = {
  plumbing: Droplets,
  water_filter: Filter,
  sink: Bath,
  electrical: Zap,
  electrical_services: Zap,
  cable: Cable,
  lightbulb: Lightbulb,
  ac: Snowflake,
  ac_unit: Snowflake,
  ac_install: Snowflake,
  ac_repair: Wrench,
  ac_clean: Sparkles,
  fridge: Refrigerator,
  supermarket_fridge: Store,
  freezer: Snowflake,
  washer: WashingMachine,
  tv: Tv,
  dishwasher: UtensilsCrossed,
  heater: Flame,
  oven: CookingPot,
  appliance: CookingPot,
  carpentry: Hammer,
  carpenter: Hammer,
  furniture_assembly: Armchair,
  furniture_install: Sofa,
  stairs: Layers,
  restoration: Wrench,
  upholstery: Sofa,
  furnishings: Blinds,
  kitchen_cabinets: CookingPot,
  wood_paint: PaintRoller,
  decor: Palette,
  gypsum: Layers,
  roller_curtain: Blinds,
  shade: Umbrella,
  construction: HardHat,
  door: DoorOpen,
  blacksmith: Hammer,
  iron_welding: Flame,
  aluminum_welding: Zap,
  metal_welding: Factory,
  lathe: Cog,
  aluminum: AppWindow,
  glass: AppWindow,
  mirror: RectangleHorizontal,
  shower_glass: ShowerHead,
  window: AppWindow,
  doors_windows: DoorOpen,
  pvc_window: AppWindow,
  steel_railing: Fence,
  iron_railing: Fence,
  sliding_door: DoorClosed,
  auto_door: DoorClosed,
  gate: Warehouse,
  mechanics: Settings,
  handyman: Wrench,
  plaster: PaintRoller,
  builder: HardHat,
  residential_contractor: Building2,
  commercial_contractor: Building,
  wall_repair: BrickWall,
  core_drill: Drill,
  concrete_break: Hammer,
  tiles: Grid2x2,
  ceramic: LayoutGrid,
  marble: Gem,
  flooring: Layers,
  vinyl_floor: Layers,
  parquet: Trees,
  painter: PaintRoller,
  marble_polish: Sparkles,
  elevator: ArrowUpDown,
  format_paint: PaintRoller,
  home_clean: House,
  carpet_clean: Sparkles,
  office_clean: Building,
  restaurant_clean: Utensils,
  pool_clean: Waves,
  upholstery_clean: Sofa,
  post_finish_clean: Building2,
  mattress_clean: BedDouble,
  chimney_clean: Flame,
  pest: Bug,
  ironing: Shirt,
  laundry: WashingMachine,
  knife_sharpen: Scissors,
  butcher_tools: UtensilsCrossed,
  tool_sharpen: Wrench,
  cleaning_services: Sparkles,
  satellite: SatelliteDish,
  dish_tv: Antenna,
  electronics: Cpu,
  computer: Monitor,
  mobile: Smartphone,
  cctv_install: Cctv,
  cctv_repair: ShieldCheck,
  printer: Printer,
  tablet: Tablet,
  wifi: Wifi,
  audio: Speaker,
  car_key: KeyRound,
  devices: MonitorSmartphone,
  motorcycle: Bike,
  diesel: Fuel,
  petrol_engine: Car,
  car_electric: Zap,
  car_paint: Paintbrush,
  car_ac: Snowflake,
  car_body: CarFront,
  car_seats: Armchair,
  car_wash: Droplets,
  roadside: LifeBuoy,
  tires: CircleDot,
  wheel_balance: Disc3,
  wheel_alignment: Ruler,
  rims: Disc,
  car_inspection: ClipboardCheck,
  tow: Truck,
  gearbox: Cog,
  auto_gearbox: RefreshCcw,
  exhaust: Wind,
  brakes: Disc,
  suspension: Activity,
  steering: Gauge,
  injection: Cpu,
  battery: BatteryCharging,
  panel_beater: Hammer,
  car_polish: Sparkles,
  car_tint: Sun,
  engine: Cog,
  car_blacksmith: Hammer,
  car_audio: Speaker,
  truck: Truck,
  directions_car: Car,
  tractor: Tractor,
  farm_equipment: Tractor,
  tree_pruning: TreePine,
  garden_design: Sprout,
  farmer: Leaf,
  grass: Leaf,
  advertising: Megaphone,
  barber: Scissors,
  salon: Sparkles,
  henna: PenTool,
  content_cut: Scissors,
};
const ServiceIcon = ({ iconKey, className = 'w-6 h-6' }: { iconKey?: string; className?: string }) => {
  const Icon = SERVICE_ICONS[String(iconKey || '').toLowerCase()] || Wrench;
  return <Icon className={className} />;
};

// قسم خدمات اطلبها (135): مربعات برسومات وألوان المنصة، مقدمين بالأقرب،
// شرح نصي + ريكورد، سؤال مكان الخدمة، شات فيه إحداثيات وفاتورة وطوارئ.
async function api(path: string, options?: RequestInit) {
  const res = await fetch(apiUrl(path), {
    credentials: 'include', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حصلت مشكلة، جرب تاني');
  return data;
}
const fileToDataUrl = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(f);
});

export const HomeServicesCustomerView: React.FC<{ onNotify: (m: string) => void; onBack: () => void }> = ({ onNotify, onBack }) => {
  const [sections, setSections] = useState<any[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>('all');
  const [q, setQ] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [service, setService] = useState<any | null>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [provider, setProvider] = useState<any | null>(null);
  const [desc, setDesc] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [voice, setVoice] = useState('');
  const [recording, setRecording] = useState(false);
  const [locType, setLocType] = useState<'current' | 'custom'>('current');
  const [problemAddress, setProblemAddress] = useState('');
  const [requests, setRequests] = useState<any[]>([]);
  const [chatReq, setChatReq] = useState<any | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [chatText, setChatText] = useState('');
  const [tab, setTab] = useState<'services' | 'mine'>('services');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [rateReq, setRateReq] = useState<any | null>(null);
  const [rateStars, setRateStars] = useState(5);
  const [rateReview, setRateReview] = useState('');
  const [zoomImage, setZoomImage] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (coords) { params.set('lat', String(coords.lat)); params.set('lng', String(coords.lng)); }
      const data = await api(`/api/home-services/catalog?${params}`);
      setSections(data.sections || []);
      setCatalogError('');
    } catch (e: any) { setCatalogError(e.message || 'تعذر تحميل الخدمات'); }
    finally { setCatalogLoading(false); }
  }, [q, coords, onNotify]);

  const loadRequests = useCallback(async () => {
    try { const d = await api('/api/home-services/requests'); setRequests(d.requests || []); } catch { /* guest */ }
  }, []);

  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(
      (p) => setCoords({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { timeout: 4000 });
    loadRequests();
  }, [loadRequests]);
  useEffect(() => {
    const t = setTimeout(() => { void loadCatalog(); }, q ? 350 : 0);
    return () => clearTimeout(t);
  }, [loadCatalog, q]);
  useEffect(() => {
    if (!chatReq) return;
    const t = setInterval(async () => {
      try {
        const d = await api(`/api/home-services/requests/${chatReq.id}/messages`);
        setMessages(d.messages || []);
      } catch { /* keep last messages */ }
    }, 5000);
    return () => clearInterval(t);
  }, [chatReq?.id]);

  const openService = async (svc: any) => {
    setService(svc); setProvider(null);
    try {
      const params = new URLSearchParams({ service_id: svc.id });
      if (coords) { params.set('lat', String(coords.lat)); params.set('lng', String(coords.lng)); }
      const d = await api(`/api/home-services/providers?${params}`);
      setProviders(d.providers || []);
    } catch (e: any) { onNotify(e.message); }
  };

  const toggleRecord = async (onDone: (dataUrl: string) => void) => {
    if (recording) { recorderRef.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => chunksRef.current.push(e.data);
      rec.onstop = async () => {
        setRecording(false);
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        onDone(await fileToDataUrl(new File([blob], 'voice.webm', { type: blob.type })));
      };
      recorderRef.current = rec; rec.start(); setRecording(true);
    } catch { onNotify('اسمح باستخدام الميكروفون عشان تسجل ريكورد'); }
  };

  const submit = async () => {
    if (!service || !provider) return;
    if (!desc.trim() && !voice) { onNotify('اشرح المشكلة كتابة أو بريكورد صوتي'); return; }
    if (locType === 'custom' && problemAddress.trim().length < 5) { onNotify('اكتب مكان المشكلة بالظبط'); return; }
    try {
      await api('/api/home-services/requests', { method: 'POST', body: JSON.stringify({
        service_id: service.id, provider_id: provider.id, description: desc, photos,
        voice_data_url: voice || undefined, location_type: locType,
        problem_address: locType === 'custom' ? problemAddress : undefined,
        lat: coords?.lat, lng: coords?.lng,
      }) });
      onNotify('اتبعت طلبك للفني، هيوصلك سعره للموافقة');
      setProvider(null); setService(null); setDesc(''); setPhotos([]); setVoice('');
      loadRequests(); loadCatalog();
    } catch (e: any) { onNotify(e.message); }
  };

  const openChat = async (req: any) => {
    setChatReq(req);
    try { const d = await api(`/api/home-services/requests/${req.id}/messages`); setMessages(d.messages || []); }
    catch (e: any) { onNotify(e.message); }
  };
  const sendChat = async (payload: any) => {
    if (!chatReq) return;
    try {
      await api(`/api/home-services/requests/${chatReq.id}/messages`, { method: 'POST', body: JSON.stringify(payload) });
      setChatText(''); openChat(chatReq);
    } catch (e: any) { onNotify(e.message); }
  };
  const priceDecision = async (req: any, decision: string) => {
    try {
      await api(`/api/home-services/requests/${req.id}/price-decision`, { method: 'PATCH', body: JSON.stringify({ decision }) });
      onNotify(decision === 'approve' ? 'وافقت على السعر' : 'رفضت السعر'); loadRequests();
    } catch (e: any) { onNotify(e.message); }
  };

  const statusAr = (s: string) => ({
    pending: 'بانتظار قبول الفني', assigned: 'تم إسناد فني', accepted: 'الفني قبل الطلب',
    on_the_way: 'الفني في الطريق', arrived: 'الفني وصل', in_progress: 'جاري التنفيذ',
    completed: 'اكتملت الخدمة', cancelled: 'ملغي', rejected: 'رفضه الفني',
  } as Record<string, string>)[s] || s;
  const cancelRequest = async (req: any) => {
    if (!window.confirm('هتلغي طلب الخدمة ده؟')) return;
    try {
      await api(`/api/home-services/requests/${req.id}/cancel`, { method: 'PATCH', body: '{}' });
      onNotify('تم إلغاء طلب الخدمة'); loadRequests();
    } catch (e: any) { onNotify(e.message); }
  };
  const confirmComplete = async () => {
    if (!rateReq) return;
    try {
      await api(`/api/home-services/requests/${rateReq.id}/confirm-complete`, {
        method: 'PATCH', body: JSON.stringify({ rating: rateStars, review: rateReview.trim() }),
      });
      onNotify('تم تأكيد إتمام الخدمة وتقييم الفني');
      setRateReq(null); setRateReview(''); loadRequests();
    } catch (e: any) { onNotify(e.message); }
  };

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex items-center gap-3">
        <button onClick={onBack} className="text-sm font-bold text-red-600">رجوع</button>
        <h3 className="text-lg font-extrabold">اطلبها خدمات والصنايعية</h3>
      </div>
      <label className="flex items-center gap-2 bg-white border rounded-2xl px-3 py-2">
        <Search className="w-5 h-5 text-red-600" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث عن خدمة" className="flex-1 outline-none text-sm" />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => setTab('services')} className={`py-2.5 rounded-xl font-extrabold ${tab === 'services' ? 'bg-[#A92224] text-white' : 'bg-white border'}`}>اطلبها خدمات</button>
        <button onClick={() => setTab('mine')} className={`py-2.5 rounded-xl font-extrabold ${tab === 'mine' ? 'bg-[#A92224] text-white' : 'bg-white border'}`}>طلباتي ({requests.length})</button>
      </div>

      {tab === 'services' && !service && sections.length > 0 && (
        <div
          className="flex flex-nowrap gap-2 overflow-x-auto pb-2 -mx-1 px-1 snap-x"
          style={{ scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}
          aria-label="أقسام الخدمات"
        >
          <button
            onClick={() => setSelectedSectionId('all')}
            className={`snap-start shrink-0 inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-extrabold transition-all ${selectedSectionId === 'all' ? 'bg-[#8A5A44] border-[#8A5A44] text-white' : 'bg-white border-[#EAD9BE] text-[#6B4A3A]'}`}
          >
            <LayoutGrid className="w-4 h-4" />
            الكل
          </button>
          {sections.map((sec) => (
            <button
              key={sec.id}
              onClick={() => setSelectedSectionId(String(sec.id))}
              className={`snap-start shrink-0 inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-extrabold whitespace-nowrap transition-all ${selectedSectionId === String(sec.id) ? 'bg-[#8A5A44] border-[#8A5A44] text-white' : 'bg-white border-[#EAD9BE] text-[#6B4A3A]'}`}
            >
              <ServiceIcon iconKey={sec.icon_key} className="w-4 h-4" />
              {sec.name_ar}
            </button>
          ))}
        </div>
      )}

      {tab === 'services' && !service && sections
        .filter((sec) => selectedSectionId === 'all' || String(sec.id) === selectedSectionId)
        .map((sec) => (
        <div key={sec.id}>
          <h4 className="font-extrabold mb-2">{sec.name_ar}</h4>
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {sec.services.map((svc: any) => (
              <button key={svc.id} onClick={() => openService(svc)}
                className="bg-[#FBF6EF] border border-[#EAD9BE] hover:border-[#C9A27E] rounded-2xl p-3 text-center transition-all">
                <div className="mx-auto w-12 h-12 rounded-2xl bg-gradient-to-br from-[#F3E4D3] to-[#EAD9BE] text-[#8A5A44] flex items-center justify-center">
                  <ServiceIcon iconKey={svc.icon_key} />
                </div>
                <div className="text-xs font-bold mt-2 leading-snug">{svc.name_ar}</div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {svc.providers_count} فني متاح{svc.nearest_distance_km != null ? ` · الأقرب ${svc.nearest_distance_km} كم` : ''}
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
      {tab === 'services' && !service && catalogLoading && <p className="text-sm text-slate-500 bg-white border rounded-2xl p-6 text-center">جاري تحميل الخدمات...</p>}
      {tab === 'services' && !service && !catalogLoading && catalogError && (
        <div className="bg-white border rounded-2xl p-6 text-center space-y-3"><p className="text-sm font-bold">{catalogError}</p><button onClick={() => void loadCatalog()} className="rounded-xl bg-[#A92224] text-white px-5 py-2.5 font-black">إعادة المحاولة</button></div>
      )}
      {tab === 'services' && !service && !catalogLoading && !catalogError && sections.length === 0 && (
        <p className="text-sm text-slate-500 bg-white border rounded-2xl p-6 text-center">مفيش خدمات ظاهرة دلوقتي، جرب بعد شوية.</p>
      )}

      {tab === 'services' && service && !provider && (
        <div className="space-y-3">
          <button onClick={() => setService(null)} className="text-sm font-bold text-red-600">كل الخدمات</button>
          <h4 className="font-extrabold">{service.name_ar} — المقدمين بالأقرب</h4>
          {providers.map((p) => (
            <button key={p.id} onClick={() => setProvider(p)} className="w-full bg-white border rounded-2xl p-4 flex items-center gap-3 text-start hover:border-red-500">
              {p.avatar_url ? <img src={p.avatar_url} className="w-12 h-12 rounded-full object-cover" /> :
                <div className="w-12 h-12 rounded-full bg-amber-400 flex items-center justify-center font-extrabold">{String(p.display_name_ar || 'ف').slice(0, 1)}</div>}
              <div className="flex-1">
                <div className="font-bold text-sm">{p.display_name_ar}</div>
                <div className="text-xs text-slate-500 flex flex-wrap gap-2 mt-1">
                  <span className="inline-flex items-center gap-1"><Star className="w-3 h-3 text-amber-500" />{p.rating_avg} ({p.rating_count})</span>
                  <span>{p.provider_mode === 'fixed' ? 'ثابت' : 'متنقل'}</span>
                  {p.distance_km != null && <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" />{p.distance_km} كم</span>}
                  {p.warranty_days > 0 && <span className="inline-flex items-center gap-1"><ShieldCheck className="w-3 h-3 text-emerald-600" />ضمان {p.warranty_days} يوم</span>}
                  {Number(p.completed_jobs_count || 0) > 0 && <span>{p.completed_jobs_count} خدمة مكتملة</span>}
                  {Number(p.inspection_fee || 0) > 0 && <span>المعاينة: {p.inspection_fee} ج.م</span>}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">{p.provider_mode === 'fixed' ? 'فني ثابت في مكانه، تروح له أو يبعت لك موقعه' : 'فني متنقل ييجي لحد مكانك'}</p>
                {Array.isArray(p.work_photos) && p.work_photos.length > 0 && (
                  <span className="flex gap-2 mt-2 overflow-x-auto">
                    {p.work_photos.map((src: string, i: number) => (
                      <img key={i} src={src} alt="من أعمال الفني" className="w-16 h-16 rounded-xl object-cover shrink-0"
                        onClick={(e) => { e.stopPropagation(); setZoomImage(src); }} />
                    ))}
                  </span>
                )}
              </div>
            </button>
          ))}
          {providers.length === 0 && <p className="text-sm text-slate-500">مفيش فني متاح للخدمة دي دلوقتي.</p>}
        </div>
      )}

      {tab === 'services' && service && provider && (
        <div className="bg-white border rounded-2xl p-4 space-y-3">
          <div className="flex justify-between"><h4 className="font-extrabold">طلب {service.name_ar} من {provider.display_name_ar}</h4>
            <button onClick={() => setProvider(null)}><X className="w-5 h-5" /></button></div>
          <div className="flex gap-2 items-start">
            <textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="اشرح المشكلة" className="flex-1 border rounded-xl p-2 text-sm" rows={3} />
            <button onClick={() => toggleRecord(setVoice)} title="ريكورد"
              className={`p-3 rounded-full ${recording ? 'bg-red-600 text-white' : 'bg-amber-400'}`}>
              {recording ? <Square className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
          </div>
          {voice && <audio controls src={voice} className="w-full" />}
          <label className="inline-flex items-center gap-2 text-sm font-bold cursor-pointer">
            <Camera className="w-5 h-5 text-red-600" /> صور المشكلة (لحد 4)
            <input type="file" accept="image/*" multiple className="hidden" onChange={async (e) => {
              const files = Array.from(e.target.files || []).slice(0, 4);
              setPhotos(await Promise.all(files.map(fileToDataUrl)));
            }} />
          </label>
          {photos.length > 0 && <div className="flex gap-2">{photos.map((p, i) => <img key={i} src={p} className="w-16 h-16 rounded-xl object-cover" />)}</div>}
          <div className="text-sm font-bold">الخدمة في مكانك الحالي؟</div>
          <div className="flex gap-2">
            <button onClick={() => setLocType('current')} className={`px-4 py-2 rounded-xl font-bold ${locType === 'current' ? 'bg-red-600 text-white' : 'bg-slate-100'}`}>أيوه، مكاني الحالي</button>
            <button onClick={() => setLocType('custom')} className={`px-4 py-2 rounded-xl font-bold ${locType === 'custom' ? 'bg-red-600 text-white' : 'bg-slate-100'}`}>لا، مكان تاني</button>
          </div>
          {locType === 'custom' && (
            <input value={problemAddress} onChange={(e) => setProblemAddress(e.target.value)}
              placeholder="اكتب مكان المشكلة بالظبط" className="w-full border rounded-xl p-2 text-sm" />
          )}
          <button onClick={submit} className="w-full bg-red-600 text-white font-extrabold rounded-xl py-3">اطلب الخدمة</button>
        </div>
      )}

      {tab === 'mine' && (
        <div className="space-y-2">
          <h4 className="font-extrabold">طلبات خدماتي</h4>
          {requests.length === 0 && <p className="text-sm text-slate-500 bg-white border rounded-2xl p-6 text-center">لسه مفيش طلبات خدمات.</p>}
          {requests.map((r) => (
            <div key={r.id} className="bg-white border rounded-2xl p-3 text-sm space-y-2">
              <div className="flex justify-between gap-2"><b>{r.service_name_ar || r.category_name_ar}</b><span className="text-slate-500">#{r.request_number}</span></div>
              <span className="inline-block rounded-full bg-amber-50 border border-amber-200 text-amber-800 px-2.5 py-0.5 text-xs font-black">{statusAr(String(r.status))}</span>
              {r.description && <p className="text-slate-600 leading-6">{r.description}</p>}
              {r.voice_data_url && <audio controls src={r.voice_data_url} className="w-full" />}
              {(r.problem_address || r.address) && <p className="text-xs text-slate-500">العنوان: {r.problem_address || r.address}</p>}
              {r.scheduled_at && <p className="text-xs text-slate-500">الموعد: {r.scheduled_at}</p>}
              {r.provider_name && <p className="text-xs">الفني: <b>{r.provider_name}</b>{r.provider_phone ? <> · <a className="text-[#A92224] font-bold" href={`tel:${r.provider_phone}`}>{r.provider_phone}</a></> : null}</p>}
              {(r.final_price ?? r.quoted_price) != null && <div>السعر: <b>{r.final_price ?? r.quoted_price} ج.م</b>{r.warranty_days > 0 ? ` · ضمان ${r.warranty_days} يوم` : ''}</div>}
              {r.completion_otp && !['completed', 'cancelled'].includes(String(r.status)) && (
                <div className="rounded-xl bg-slate-900 text-white p-3 text-center">
                  <div className="text-[11px] text-slate-300">كود تأكيد انتهاء الخدمة — اديه للفني بعد ما يخلص</div>
                  <div className="text-2xl font-black tracking-[0.4em]" dir="ltr">{r.completion_otp}</div>
                </div>
              )}
              {r.price_status === 'pending_approval' && (
                <div className="flex gap-2">
                  <button onClick={() => priceDecision(r, 'approve')} className="bg-emerald-600 text-white px-3 py-1.5 rounded-lg font-bold">موافق على السعر</button>
                  <button onClick={() => priceDecision(r, 'reject')} className="bg-slate-200 px-3 py-1.5 rounded-lg font-bold">رفض السعر</button>
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <button onClick={() => openChat(r)} className="text-red-600 font-bold">فتح الشات</button>
                {!['completed', 'cancelled'].includes(String(r.status)) && (
                  <button onClick={() => { setRateReq(r); setRateStars(5); }} className="text-emerald-700 font-bold">تأكيد إتمام الخدمة وتقييم الفني</button>
                )}
                {['pending', 'assigned', 'accepted'].includes(String(r.status)) && (
                  <button onClick={() => void cancelRequest(r)} className="text-rose-700 font-bold">إلغاء الطلب</button>
                )}
              </div>
            </div>
          ))}
          {rateReq && (
            <div className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-3xl p-5 space-y-3 text-center">
                <h4 className="font-black">تأكيد إتمام الخدمة</h4>
                <div className="flex justify-center gap-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button key={s} onClick={() => setRateStars(s)} aria-label={`${s} نجوم`}>
                      <Star className={`w-8 h-8 ${s <= rateStars ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                    </button>
                  ))}
                </div>
                <textarea value={rateReview} onChange={(e) => setRateReview(e.target.value)} rows={3} placeholder="اكتب رأيك في الفني" className="w-full border rounded-xl p-2.5 text-sm" />
                <button onClick={() => void confirmComplete()} className="w-full bg-emerald-600 text-white py-3 rounded-xl font-black">تأكيد الإتمام والتقييم</button>
                <button onClick={() => setRateReq(null)} className="w-full border rounded-xl py-2.5 font-bold">إغلاق</button>
              </div>
            </div>
          )}
        </div>
      )}

      {chatReq && (
        <div className="bg-white border-2 border-amber-300 rounded-2xl p-4 space-y-3">
          <div className="flex justify-between items-center">
            <h4 className="font-extrabold">شات طلب #{chatReq.request_number}</h4>
            <div className="flex gap-2">
              <button onClick={() => { if (window.confirm('هتبعت تنبيه طوارئ للإدارة عن الطلب ده؟')) sendChat({ type: 'emergency' }); }} className="inline-flex items-center gap-1 bg-red-600 text-white px-3 py-1 rounded-lg font-bold text-sm">
                <Siren className="w-4 h-4" /> طوارئ
              </button>
              <button onClick={() => setChatReq(null)}><X className="w-5 h-5" /></button>
            </div>
          </div>
          <div className="space-y-2 max-h-80 overflow-auto">
            {messages.map((m) => (
              <div key={m.id} className={`rounded-xl p-2 text-sm ${m.sender_role === 'customer' ? 'bg-amber-100' : 'bg-slate-100'}`}>
                {m.type === 'image' && <img src={m.media_url} className="max-w-full rounded-lg cursor-zoom-in" onClick={() => setZoomImage(m.media_url)} />}
                {m.type === 'voice' && <audio controls src={m.media_url} className="w-full" />}
                {m.type === 'location' && (
                  <a className="inline-flex items-center gap-1 font-bold text-red-600" target="_blank" rel="noreferrer"
                    href={m.metadata?.google_maps_url || `https://www.google.com/maps/search/?api=1&query=${m.lat},${m.lng}`}>
                    <Navigation className="w-4 h-4" /> {m.body || 'إحداثيات المكان'}
                  </a>
                )}
                {m.type === 'invoice' && (<div className="bg-white border border-amber-300 rounded-xl p-3 space-y-1"><div className="font-black inline-flex items-center gap-1"><Receipt className="w-4 h-4" /> فاتورة الخدمة</div><div>{m.body}</div>{m.metadata?.total != null && <div className="font-black text-[#A92224]">الإجمالي: {m.metadata.total} ج.م</div>}</div>)}
                {!['image', 'voice', 'location', 'invoice'].includes(m.type) && <div>{m.body}</div>}
              </div>
            ))}
          </div>
          {chatReq.status === 'cancelled' ? (
            <p className="text-center text-sm font-bold text-slate-500 bg-slate-50 border rounded-xl py-3">الشات مقفول لأن الطلب اتلغى</p>
          ) : (
          <div className="flex gap-2 items-center">
            <input value={chatText} onChange={(e) => setChatText(e.target.value)} placeholder="اكتب رسالة" className="flex-1 border rounded-xl p-2 text-sm" />
            <label className="cursor-pointer"><Camera className="w-5 h-5 text-red-600" />
              <input type="file" accept="image/*" className="hidden" onChange={async (e) => {
                const f = e.target.files?.[0]; if (f) sendChat({ type: 'image', media_data_url: await fileToDataUrl(f) });
              }} /></label>
            <button onClick={() => toggleRecord((d) => sendChat({ type: 'voice', media_data_url: d }))} className={`p-2 rounded-full ${recording ? 'bg-red-600 text-white' : 'bg-amber-400'}`}>
              {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button onClick={() => sendChat({ type: 'text', body: chatText })} className="bg-red-600 text-white p-2 rounded-full"><Send className="w-4 h-4" /></button>
          </div>
          )}
        </div>
      )}
      {zoomImage && (
        <div className="fixed inset-0 z-[80] bg-slate-950/90 flex items-center justify-center p-4" onClick={() => setZoomImage('')}>
          <img src={zoomImage} alt="" className="max-w-full max-h-full rounded-2xl" />
        </div>
      )}
    </div>
  );
};
