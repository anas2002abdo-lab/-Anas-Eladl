import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  Bike,
  Car,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  Crosshair,
  Loader2,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  Plus,
  Search,
  Share2,
  ShieldCheck,
  Star,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api.ts';
import { wsUrl as buildWsUrl } from '../../lib/apiBase.ts';

interface Props {
  customerName: string;
  customerPhone: string;
  selectedZoneId: string;
  onOpenTripChat: (tripId: string) => void;
  notify: (msg: string) => void;
  initialTab?: 'instant' | 'travel';
  travelEnabled?: boolean;
}

const VEHICLE_ICONS: Record<string, any> = {
  car: Car,
  moto: Bike,
  tuktuk: Navigation,
};

const STATUS_AR: Record<string, string> = {
  searching: 'جاري البحث عن أقرب سائق معتمد...',
  offered: 'تم إرسال طلبك لأقرب سائق — بانتظار القبول...',
  accepted: 'قبل السائق رحلتك وهو في طريقه إليك',
  arrived: 'وصل السائق إلى نقطة الانطلاق — اعطه رمز البدء',
  in_progress: 'الرحلة جارية الآن نحو وجهتك',
  completed: 'اكتملت الرحلة بحمد الله',
  cancelled: 'تم إلغاء الرحلة',
  no_driver: 'بندور لك على كابتن — متابعتك هنا لحد ما يوصل',
  expired: 'بندور لك على كابتن — متابعتك هنا لحد ما يوصل',
};


// النسخة المدققة المدمجة هي المرجع في الموقع حتى لا ترجع نقاط قديمة من سيرفر لم يُنشر بعد.
const REMOVED_LANDMARK_LABELS = new Set([
  'شارع الجمهورية - المنزلة','شارع التحرير - المنزلة','نادي المنزلة الرياضي','سوق المنزلة العمومي',
  'كوبري المنزلة','التأمين الصحي - المنزلة','القباب الكبرى - المنزلة','ميدان الساعة - المنزلة',
  'شارع البحر - المنزلة','مسجد الغريب','حي الأعجام','جديدة المنزلة','شارع عرابي',
  'العزيزة - مركز المنزلة','الفروسات - مركز المنزلة','الشبول - مركز المنزلة','البصراط - مركز المنزلة',
  'النسايمة - مركز المنزلة','الحوتة - مركز المنزلة','العامرة - مركز المنزلة','أولاد صبور - مركز المنزلة',
  'المواجد - مركز المنزلة','الخلايفة - مركز المنزلة','أولاد ناصر - مركز المنزلة',
]);
const normalizePlaceText = (value: unknown) => String(value || '')
  .replace(/[\u064B-\u065F\u0670]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
function searchAuditedLandmarks(items: any[], query: string, nearLat: number, nearLng: number) {
  const q = normalizePlaceText(query); if (!q) return [];
  const scored: Array<{ score: number; dist: number; item: any }> = [];
  for (const lm of items) {
    const names = [lm.name, ...(Array.isArray(lm.aliases) ? lm.aliases : [])].map(normalizePlaceText);
    let score = -1;
    if (names.includes(q)) score = 0;
    else if (names.some((n) => n.startsWith(q))) score = 1;
    else if (names.some((n) => n.includes(q))) score = 2;
    else if (q.split(' ').every((part) => names.some((n) => n.includes(part)))) score = 3;
    if (score < 0) continue;
    const dist = Math.hypot(Number(lm.lat) - nearLat, Number(lm.lng) - nearLng);
    scored.push({ score, dist, item: { ...lm, short_name: lm.name, display_name: lm.address || lm.name, source: 'audited_landmark' } });
  }
  return scored.sort((a, b) => a.score - b.score || a.dist - b.dist).slice(0, 10).map((x) => x.item);
}

export function CustomerRidesView({ customerName, customerPhone, selectedZoneId, onOpenTripChat, notify, initialTab = 'instant', travelEnabled = true }: Props) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const labelLayerRef = useRef<L.LayerGroup | null>(null);
  const landmarksRef = useRef<any[]>([]);
  const pickModeRef = useRef<string>('dropoff');

  const [mapConfig, setMapConfig] = useState<any>({
    tile_url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    online_payment_enabled: false,
  });

  // Pickup, optional waypoint, dropoff
  const [pickup, setPickup] = useState<{ lat: number; lng: number; address: string }>({
    lat: 31.1583,
    lng: 31.9369,
    address: 'موقعي الحالي (GPS)',
  });
  const [dropoff, setDropoff] = useState<{ lat: number | null; lng: number | null; address: string; isManual?: boolean } | null>(null);
  // محطات وسيطة متعددة بترتيبها + تثبيت نقطة الانطلاق (أنس 2026-12-24)
  const [stops, setStops] = useState<Array<{ lat: number; lng: number; address: string }>>([]);
  const [pickupLocked, setPickupLocked] = useState(false);
  const [pickMode, setPickMode] = useState<string>('dropoff'); // pickup | dropoff | stop:<index>

  // Search box (Nominatim)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchTarget, setSearchTarget] = useState<string>('dropoff');
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  // Estimate & vehicles
  const [estimating, setEstimating] = useState(false);
  const [estimateOptions, setEstimateOptions] = useState<any[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<string>('tuktuk');
  const [locationCard, setLocationCard] = useState<'unknown'|'granted'|'denied'|'manual'>('unknown');
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const sheetDragRef = useRef<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'online'>('cash');
  const [submitting, setSubmitting] = useState(false);

  // Live Active Ride & History
  const [activeTrip, setActiveTrip] = useState<any | null>(null);
  const [rideHistory, setRideHistory] = useState<any[]>([]);
  const [liveDriverPos, setLiveDriverPos] = useState<{ lat: number; lng: number; eta?: number; dist?: number } | null>(null);

  // Tab navigation between instant rides and intercity travel bookings
  const [step, setStep] = useState<'map' | 'vehicle' | 'confirm'>('map');
  const [disputeCategory, setDisputeCategory] = useState('safety');

  // Rating & Dispute
  const [ratingTrip, setRatingTrip] = useState<any | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeText, setDisputeText] = useState('');

  const selectedOption = estimateOptions.find((o) => o.code === selectedVehicle) || estimateOptions[0] || null;

  // 1. Load map config + my rides + auto-detect GPS once
  useEffect(() => {
    void api.getRidesMapConfig().then((cfg) => setMapConfig(cfg)).catch(() => {});
    void loadMyRides();
    // أول دخول: موقع العميل الحالي على الدبوس، أو كارت إذن الموقع
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' as PermissionName }).then((st) => {
        if (st.state === 'granted') { setLocationCard('granted'); handleLocateMe(); }
        else setLocationCard(st.state === 'denied' ? 'denied' : 'unknown');
      }).catch(() => setLocationCard('unknown'));
    }
  }, []);

  const loadMyRides = async () => {
    try {
      const res = await api.getMyRides();
      setActiveTrip(res.active_trip || null);
      setRideHistory(res.trips || []);
      if (res.active_trip?.captain_lat && res.active_trip?.captain_lng) {
        setLiveDriverPos({
          lat: Number(res.active_trip.captain_lat),
          lng: Number(res.active_trip.captain_lng),
        });
      }
      // Show rating prompt if latest completed trip is unrated
      const latestCompleted = (res.trips || []).find(
        (t: any) => t.status === 'completed' && (!t.rating || t.rating.status !== 'submitted')
      );
      if (!res.active_trip && latestCompleted) {
        setRatingTrip(latestCompleted);
      }
    } catch {
      // ignore
    }
  };

  // 2. Real-time WebSocket subscription for active ride & driver live GPS
  useEffect(() => {
    const wsUrl = activeTrip?.id
      ? buildWsUrl(`/ws/order-chat?tripId=${encodeURIComponent(activeTrip.id)}`)
      : buildWsUrl('/ws/order-chat?channel=customer');
    let ws: WebSocket | null = null;
    let closed = false;
    try {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data || '{}'));
          if (msg.type === 'ride:location' && Number.isFinite(Number(msg.lat)) && Number.isFinite(Number(msg.lng))) {
            setLiveDriverPos({
              lat: Number(msg.lat),
              lng: Number(msg.lng),
              eta: msg.remaining_eta_min,
              dist: msg.remaining_distance_km,
            });
          } else if (
            ['trip:accepted', 'trip:status', 'trip:completed', 'trip:cancelled', 'trip:no_driver'].includes(msg.type)
          ) {
            void loadMyRides();
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
    const poll = setInterval(() => {
      if (!closed && activeTrip) void loadMyRides();
    }, 6000);
    return () => {
      closed = true;
      clearInterval(poll);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [activeTrip?.id]);


  // أسماء الأماكن المدققة على الخريطة في أماكنها، حسب الزوم وبلا زحام، والضغط يختار
  const renderLandmarkLabels = () => {
    const map = mapRef.current; const layer = labelLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const zoom = map.getZoom(); const bounds = map.getBounds().pad(0.05);
    const rank = (c: string) => ({ city:0, village:1, neighbourhood:2, landmark:3, station:3, hospital:4, market:4, mosque:5, school:5, government:5, pharmacy:6, road:7 } as any)[c] ?? 6;
    const minZoom = (c: string) => c==='city'?10 : c==='village'?12 : c==='neighbourhood'?14 : c==='road'?16 : 15;
    const cell = zoom >= 17 ? 70 : zoom >= 16 ? 90 : 120;
    const used = new Set<string>(); let shown = 0;
    const items = landmarksRef.current
      .filter((lm) => zoom >= minZoom(lm.category) && bounds.contains([lm.lat, lm.lng]))
      .sort((a,b) => rank(a.category)-rank(b.category));
    for (const lm of items) {
      if (shown >= 70) break;
      const pt = map.latLngToContainerPoint([lm.lat, lm.lng]);
      const key = `${Math.floor(pt.x/cell)}:${Math.floor(pt.y/cell)}`;
      if (used.has(key)) continue;
      used.add(key); shown++;
      const esc = String(lm.name).replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'} as any)[ch]);
      const icon = L.divIcon({ className: 'otlobha-place-label', iconSize: [0,0],
        html: `<div style="transform:translate(-50%,-50%);background:rgba(255,255,255,.92);color:#7f1d1d;padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:800;border:1px solid #f5a623;white-space:nowrap;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.18)">${esc}</div>` });
      const marker = L.marker([lm.lat, lm.lng], { icon, keyboard: false });
      marker.on('click', () => {
        if (pickModeRef.current === 'pickup') { setPickup({ lat: lm.lat, lng: lm.lng, address: lm.name }); setPickMode('dropoff'); }
        else if (pickModeRef.current.startsWith('stop:')) { const i = Number(pickModeRef.current.slice(5)); setStops((prev) => prev.map((st, j) => j === i ? { lat: lm.lat, lng: lm.lng, address: lm.name } : st)); }
        else setDropoff({ lat: lm.lat, lng: lm.lng, address: lm.name });
        map.panTo([lm.lat, lm.lng]);
      });
      marker.addTo(layer);
    }
  };
  useEffect(() => { pickModeRef.current = pickMode || 'dropoff'; }, [pickMode]);
  useEffect(() => {
    void fetch('/landmarks.json?v=20261224-audit').then((r) => { if (!r.ok) throw new Error('landmarks'); return r.json(); })
      .then((r) => { landmarksRef.current = r.items || []; renderLandmarkLabels(); })
      .catch(() => api.rideLandmarks().then((r) => { landmarksRef.current = r.items || []; renderLandmarkLabels(); }).catch(() => {}));
  }, []);

  // 3. Initialize interactive Leaflet OpenStreetMap
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [pickup.lat, pickup.lng],
      zoom: 14,
      attributionControl: false,
      zoomControl: false,
      dragging: true,
      inertia: true,
      inertiaDeceleration: 2600,
      easeLinearity: 0.22,
      touchZoom: true,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      tapTolerance: 18,
      bounceAtZoomLimits: false,
      worldCopyJump: false,
    });
    L.tileLayer(mapConfig.tile_url || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: mapConfig.attribution || '© OpenStreetMap contributors',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    labelLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    map.on('moveend zoomend', renderLandmarkLabels);
    renderLandmarkLabels();
    return () => {
      try {
        map.remove();
      } catch {
        // ignore
      }
      mapRef.current = null;
      layerRef.current = null;
    };
  }, [mapConfig.tile_url]);

  // Map click handler for setting pickup / dropoff / waypoint
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onClick = async (e: L.LeafletMouseEvent) => {
      if (activeTrip) return;
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      let label = 'جاري تحديد اسم المكان…';
      try {
        const rev = await api.reverseGeocodeRide(lat, lng);
        if (rev?.short_name) label = rev.short_name;
      } catch {
        // fallback label
      }
      if (pickMode === 'pickup') {
        setPickup({ lat, lng, address: label });
        setPickMode('dropoff');
      } else if (pickMode.startsWith('stop:')) {
        const i = Number(pickMode.slice(5));
        setStops((prev) => prev.map((st, j) => j === i ? { lat, lng, address: label } : st));
      } else {
        setDropoff({ lat, lng, address: label });
      }
    };
    // الدبوس ثابت في النص: تحريك الخريطة يحدّث النقطة واسم المكان لحظيًا
    let dragTimer: any = null;
    const onDragEnd = () => {
      if (activeTrip) return;
      if (pickMode === 'pickup' && pickupLocked) return; // الانطلاق مثبّت
      const c = map.getCenter();
      const lat = Number(c.lat.toFixed(6));
      const lng = Number(c.lng.toFixed(6));
      const fallback = 'جاري تحديد اسم المكان…';
      if (pickMode === 'pickup') setPickup({ lat, lng, address: fallback });
      else if (pickMode.startsWith('stop:')) { const i = Number(pickMode.slice(5)); setStops((prev) => prev.map((st, j) => j === i ? { lat, lng, address: fallback } : st)); }
      else setDropoff({ lat, lng, address: fallback });
      clearTimeout(dragTimer);
      dragTimer = setTimeout(async () => {
        try {
          const rev = await api.reverseGeocodeRide(lat, lng);
          const label = rev?.short_name || rev?.display_name;
          if (!label) return;
          if (pickMode === 'pickup') setPickup((p) => (p.lat === lat && p.lng === lng ? { ...p, address: label } : p));
          else if (pickMode.startsWith('stop:')) { const i = Number(pickMode.slice(5)); setStops((prev) => prev.map((st, j) => j === i && st.lat === lat && st.lng === lng ? { ...st, address: label } : st)); }
          else setDropoff((d) => (d && d.lat === lat && d.lng === lng ? { ...d, address: label } : d));
        } catch { /* يبقى الاسم الاحتياطي */ }
      }, 250);
    };
    map.on('dragend', onDragEnd);
    return () => {
      clearTimeout(dragTimer);
      map.off('dragend', onDragEnd);
    };
  }, [pickMode, activeTrip, pickupLocked]);

  // Redraw pins, OSRM road route polyline, and moving driver pin
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const bounds: Array<[number, number]> = [];

    const pLat = activeTrip ? Number(activeTrip.pickup_lat) : pickup.lat;
    const pLng = activeTrip ? Number(activeTrip.pickup_lng) : pickup.lng;
    const rawDropLat = activeTrip ? activeTrip.dropoff_lat : dropoff?.lat;
    const rawDropLng = activeTrip ? activeTrip.dropoff_lng : dropoff?.lng;
    const dLat = rawDropLat !== null && rawDropLat !== undefined ? Number(rawDropLat) : NaN;
    const dLng = rawDropLng !== null && rawDropLng !== undefined ? Number(rawDropLng) : NaN;

    if (Number.isFinite(pLat) && Number.isFinite(pLng)) {
      bounds.push([pLat, pLng]);
      const pin = L.divIcon({
        className: 'otlobha-pickup-pin',
        html: '<div style="transform:translate(-50%,-100%);background:#059669;color:#fff;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:800;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.3);white-space:nowrap;">انطلاق</div>',
        iconSize: [0, 0],
      });
      L.marker([pLat, pLng], { icon: pin, interactive: false, keyboard: false }).addTo(layer);
    }

    const shownStops = activeTrip ? (Array.isArray(activeTrip.stops) ? activeTrip.stops : []) : stops;
    shownStops.forEach((st: any, i: number) => {
      bounds.push([st.lat, st.lng]);
      const pin = L.divIcon({
        className: 'otlobha-wp-pin',
        html: `<div style="transform:translate(-50%,-100%);background:#2563EB;color:#fff;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:800;border:2px solid #fff;white-space:nowrap;">محطة ${i + 1}</div>`,
        iconSize: [0, 0],
      });
      L.marker([st.lat, st.lng], { icon: pin, interactive: false, keyboard: false }).addTo(layer);
    });

    if (Number.isFinite(dLat) && Number.isFinite(dLng)) {
      bounds.push([dLat, dLng]);
      const pin = L.divIcon({
        className: 'otlobha-drop-pin',
        html: '<div style="transform:translate(-50%,-100%);background:#A92224;color:#fff;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:800;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.3);white-space:nowrap;">الوجهة</div>',
        iconSize: [0, 0],
      });
      L.marker([dLat, dLng], { icon: pin, interactive: false, keyboard: false }).addTo(layer);
    }

    const routePts: Array<[number, number]> = activeTrip
      ? activeTrip.route_points || []
      : selectedOption?.route_points || [];
    if (routePts.length > 1) {
      L.polyline(routePts, { color: '#A92224', weight: 4.5, opacity: 0.9, interactive: false }).addTo(layer);
    }

    if (activeTrip && liveDriverPos && Number.isFinite(liveDriverPos.lat)) {
      bounds.push([liveDriverPos.lat, liveDriverPos.lng]);
      const capIcon = L.divIcon({
        className: 'otlobha-driver-live',
        html: '<div style="transform:translate(-50%,-100%);background:#0F172A;color:#F5A623;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:900;border:2px solid #F5A623;box-shadow:0 4px 12px rgba(0,0,0,0.4);white-space:nowrap;">الكابتن الآن</div>',
        iconSize: [0, 0],
      });
      L.marker([liveDriverPos.lat, liveDriverPos.lng], { icon: capIcon, interactive: false, keyboard: false }).addTo(layer);
    }

    // لا نعيد ضبط حدود الخريطة مع كل تحريك حتى لا تحارب إصبع العميل
  }, [pickup, dropoff, stops, selectedOption, activeTrip, liveDriverPos]);

  // 4. Auto-estimate real OSRM road route & fares (or manual typed address min-fare) whenever pickup/dropoff/waypoint changes
  useEffect(() => {
    if (!dropoff || activeTrip) return;
    if ((dropoff.lat === null || dropoff.lng === null) && dropoff.address.trim().length < 2) return;
    let cancelled = false;
    setEstimating(true);
    api
      .estimateRide({
        pickup_lat: pickup.lat,
        pickup_lng: pickup.lng,
        dropoff_lat: dropoff.lat,
        dropoff_lng: dropoff.lng,
        dropoff_address: dropoff.address,
        stops: stops.map((st) => ({ address: st.address, lat: st.lat, lng: st.lng })),
        zone_id: selectedZoneId,
      })
      .then((res) => {
        if (cancelled) return;
        const opts = (res.options || []).filter((o: any) => o.code !== 'car');
        setEstimateOptions(opts);
        if (opts.length > 0 && !opts.some((o: any) => o.code === selectedVehicle)) {
          setSelectedVehicle(opts[0].code);
        }
      })
      .catch((err) => {
        if (!cancelled) setEstimateOptions([]);
      })
      .finally(() => {
        if (!cancelled) setEstimating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pickup.lat, pickup.lng, dropoff?.lat, dropoff?.lng, dropoff?.address, JSON.stringify(stops), selectedZoneId, activeTrip?.id]);

  // 5. Nominatim place search (debounced)
  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingPlaces(true);
      try {
        const local = searchAuditedLandmarks(landmarksRef.current, searchQuery.trim(), pickup.lat, pickup.lng);
        let remote: any[] = [];
        try {
          const res = await api.searchRidePlaces(searchQuery.trim(), { lat: pickup.lat, lng: pickup.lng });
          remote = res.items || [];
        } catch { /* النتائج المدققة المحلية تكفي عند تعذر السيرفر */ }
        const seen = new Set(local.map((x: any) => normalizePlaceText(x.short_name || x.name)));
        const extra = remote.filter((x: any) => {
          const label = String(x.short_name || x.name || '');
          return !REMOVED_LANDMARK_LABELS.has(label) && !seen.has(normalizePlaceText(label));
        });
        setSuggestions([...local, ...extra].slice(0, 10));
      } catch {
        setSuggestions([]);
      } finally {
        setSearchingPlaces(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery, pickup.lat, pickup.lng]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      notify('المتصفح لا يدعم تحديد الموقع GPS');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        let label = 'موقعي الحالي (GPS)';
        try {
          const rev = await api.reverseGeocodeRide(lat, lng);
          if (rev?.short_name) label = rev.short_name;
        } catch {
          // keep default
        }
        setPickup({ lat, lng, address: label });
        setLocationCard('granted');
        mapRef.current?.setView([lat, lng], 15);
        setLocatingGps(false);
        notify('تم تحديد موقعك الحالي بنجاح');
      },
      () => {
        setLocatingGps(false);
        setLocationCard('denied');
        notify('يرجى السماح بصلاحية الموقع GPS');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSelectSuggestion = (place: any) => {
    const point = { lat: Number(place.lat), lng: Number(place.lng), address: place.short_name || place.display_name, isManual: false };
    if (searchTarget === 'pickup') setPickup({ lat: point.lat, lng: point.lng, address: point.address });
    else if (searchTarget.startsWith('stop:')) { const i = Number(searchTarget.slice(5)); setStops((prev) => prev.map((st, j) => j === i ? { lat: point.lat, lng: point.lng, address: point.address } : st)); }
    else setDropoff(point);
    setSuggestions([]);
    setSearchQuery('');
    mapRef.current?.setView([point.lat, point.lng], 15);
  };

  const handleUseTypedDropoff = () => {
    const text = searchQuery.trim();
    if (text.length < 2) {
      notify('يرجى كتابة اسم المكان أو العنوان أولاً (حرفين على الأقل)');
      return;
    }
    setDropoff({ lat: null, lng: null, address: text, isManual: true });
    setSuggestions([]);
    setSearchQuery('');
  };

  const handleConfirmRide = async () => {
    if (!dropoff || !selectedOption) {
      notify('يرجى تحديد الوجهة واختيار نوع المركبة أولاً');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.requestRideV2({
        vehicle_type: selectedOption.code,
        pickup_address: pickup.address,
        dropoff_address: dropoff.address,
        pickup_lat: pickup.lat,
        pickup_lng: pickup.lng,
        dropoff_lat: dropoff.lat,
        dropoff_lng: dropoff.lng,
        stops: stops.map((st) => ({ address: st.address, lat: st.lat, lng: st.lng })),
        payment_method: paymentMethod,
        customer_name: customerName,
        customer_phone: customerPhone,
      });
      setActiveTrip(res.trip);
      notify('تم إرسال طلب الرحلة وجاري البحث عن أقرب سائق معتمد');
      await loadMyRides();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إنشاء طلب الرحلة');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelActiveRide = async () => {
    if (!activeTrip) return;
    if (!window.confirm('متأكد إنك عايز تلغي المشوار؟')) return;
    try {
      await api.cancelRideV2(activeTrip.id, 'إلغاء بواسطة العميل');
      notify('تم إلغاء الرحلة');
      setActiveTrip(null);
      await loadMyRides();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إلغاء الرحلة');
    }
  };

  const handleSubmitRating = async () => {
    if (!ratingTrip) return;
    try {
      await api.rateRideV2(ratingTrip.id, ratingStars, ratingComment);
      notify('شكراً لتقييمك السائق!');
      setRatingTrip(null);
      setRatingComment('');
      await loadMyRides();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إرسال التقييم');
    }
  };

  const handleSubmitDispute = async () => {
    const targetTrip = activeTrip || ratingTrip;
    if (!targetTrip || disputeText.trim().length < 4) return;
    try {
      await api.reportRideDispute(targetTrip.id, disputeCategory, disputeText.trim());
      setDisputeText('');
      setDisputeOpen(false);
      notify('تم إرسال البلاغ لفريق الإدارة فوراً للمتابعة');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إرسال البلاغ');
    }
  };

  const handleShareTrip = () => {
    if (!activeTrip?.share_token) return;
    const url = `${window.location.origin}/api/rides/share/${activeTrip.share_token}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    notify('تم نسخ رابط مشاركة بيانات الرحلة الحية');
  };

  return (
    <div className="space-y-4">
          {/* Interactive Full-Width OpenStreetMap */}
          {(step === 'map' || activeTrip) && <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-sm bg-slate-100" style={{ touchAction: 'none', overscrollBehavior: 'contain' }}>
        <div ref={mapContainerRef} className="w-full h-[calc(100dvh-120px)] min-h-[520px] z-0 [&_.leaflet-container]:touch-none" style={{ touchAction: 'none' }} />
        {/* Floating GPS & Pick Target Controls */}
        {!activeTrip && (
          <div className="absolute bottom-40 right-3 z-[402] flex flex-col gap-1.5">
            <button
              type="button"
              onClick={handleLocateMe}
              className="px-3 py-2 rounded-xl bg-white text-slate-900 shadow-md border border-slate-200 text-xs font-black flex items-center gap-1.5 cursor-pointer"
            >
              {locatingGps ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#A92224]" /> : <Crosshair className="w-3.5 h-3.5 text-[#A92224]" />}
              موقعي الحالي
            </button>
            <div className="flex gap-1 bg-white/95 p-1 rounded-xl shadow border border-slate-200 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setPickMode('pickup')}
                className={`px-2 py-1 rounded-lg cursor-pointer ${pickMode === 'pickup' ? 'bg-emerald-600 text-white' : 'text-slate-600'}`}
              >
                تحديد الانطلاق
              </button>
              <button
                type="button"
                onClick={() => setPickMode('dropoff')}
                className={`px-2 py-1 rounded-lg cursor-pointer ${pickMode === 'dropoff' ? 'bg-[#A92224] text-white' : 'text-slate-600'}`}
              >
                تحديد الوجهة
              </button>
            </div>
          </div>
        )}
        {/* فوق: مكان الانطلاق + رايح فين */}
        {!activeTrip && (
          <div className="absolute top-3 inset-x-3 z-[400] space-y-2">
            <div className="bg-white/95 rounded-2xl shadow-md border border-slate-200 p-2.5 space-y-2">
              <button type="button" onClick={() => setPickMode('pickup')} className="w-full text-right text-xs font-black text-slate-900 flex items-center gap-2 cursor-pointer">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 shrink-0" />
                مكان الانطلاق: <span className="text-[#A92224] truncate">{pickup.address}</span>
              </button>
              <input
                value={searchTarget === 'dropoff' && searchQuery ? searchQuery : dropoff?.address || ''}
                onFocus={() => { setSearchTarget('dropoff'); setPickMode('dropoff'); }}
                onChange={(e) => { setSearchTarget('dropoff'); setSearchQuery(e.target.value); }}
                onKeyDown={(e) => { if (e.key === 'Enter' && searchQuery.trim().length >= 2) { e.preventDefault(); handleUseTypedDropoff(); } }}
                placeholder="رايح فين؟"
                className="w-full px-3 py-2.5 text-sm rounded-xl border-2 border-[#F5A623] font-black"
              />
              {stops.map((st, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0" />
                  <input
                    value={searchTarget === `stop:${i}` && searchQuery ? searchQuery : st.address}
                    onFocus={() => { setSearchTarget(`stop:${i}`); setPickMode(`stop:${i}`); }}
                    onChange={(e) => { setSearchTarget(`stop:${i}`); setSearchQuery(e.target.value); }}
                    placeholder={`محطة ${i + 1}: ابحث أو حرّك الخريطة`}
                    className="flex-1 px-3 py-2 text-xs rounded-xl border border-blue-300 font-black"
                  />
                  <button type="button" aria-label={`حذف محطة ${i + 1}`}
                    onClick={() => { setStops((prev) => prev.filter((_, j) => j !== i)); setPickMode('dropoff'); }}
                    className="px-2 py-2 rounded-xl bg-rose-100 text-rose-700 text-xs font-black cursor-pointer">حذف</button>
                </div>
              ))}
              <div className="flex gap-2">
                <button type="button" disabled={stops.length >= 5}
                  onClick={() => { const c = mapRef.current?.getCenter(); const i = stops.length; setStops((prev) => [...prev, { lat: c?.lat ?? pickup.lat, lng: c?.lng ?? pickup.lng, address: '' }]); setPickMode(`stop:${i}`); setSearchTarget(`stop:${i}`); }}
                  className="flex-1 py-2 rounded-xl bg-blue-600 disabled:bg-slate-300 text-white text-xs font-black cursor-pointer">
                  + ضيف محطة في الطريق
                </button>
                <button type="button"
                  onClick={() => { setPickupLocked((v) => !v); if (!pickupLocked) setPickMode('dropoff'); notify(pickupLocked ? 'فكيت تثبيت نقطة الانطلاق' : 'ثبّت نقطة الانطلاق، تحريك الخريطة مش هيغيّرها'); }}
                  className={`flex-1 py-2 rounded-xl text-xs font-black cursor-pointer ${pickupLocked ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-800'}`}>
                  {pickupLocked ? '🔒 الانطلاق مثبّت' : 'ثبّت نقطة الانطلاق'}
                </button>
              </div>
              <p className="text-[11px] text-slate-600 font-bold">مش لاقي المكان؟ اكتب اسم الشارع أو القرية، أو حرّك الخريطة وحط الدبوس على المكان وكمّل.</p>
            </div>
            {(locationCard === 'unknown' || locationCard === 'denied') && (
              <div className="bg-white/95 rounded-2xl shadow-md border border-amber-300 p-3 space-y-2">
                <div className="text-xs font-black text-slate-900">محتاجين إذن الموقع</div>
                <p className="text-[11px] text-slate-600 font-bold">عشان نحط نقطة الانطلاق لوحدها على مكانك. أو اكتب الشارع وحرّك الخريطة بنفسك.</p>
                <div className="flex gap-2">
                  <button type="button" onClick={handleLocateMe} className="flex-1 py-2 rounded-xl bg-[#A92224] text-white text-xs font-black cursor-pointer">اسمح بالموقع</button>
                  <button type="button" onClick={() => { setLocationCard('manual'); setPickMode('pickup'); }} className="flex-1 py-2 rounded-xl bg-slate-100 text-slate-800 text-xs font-black cursor-pointer">اكتب الشارع</button>
                </div>
              </div>
            )}
          </div>
        )}
        {/* الدبوس الثابت في النص */}
        {!activeTrip && (
          <div className="absolute left-1/2 top-1/2 z-[400] -translate-x-1/2 -translate-y-full pointer-events-none flex flex-col items-center">
            <div className={`px-3 py-1 rounded-full text-[11px] font-black text-white shadow-lg border-2 border-white ${pickMode === 'pickup' ? 'bg-emerald-600' : 'bg-[#A92224]'}`}>
              {pickMode === 'pickup' ? 'مكان الانطلاق' : pickMode.startsWith('stop:') ? `محطة ${Number(pickMode.slice(5)) + 1}` : 'الوجهة'}
            </div>
            <div className={`w-1 h-7 ${pickMode === 'pickup' ? 'bg-emerald-600' : 'bg-[#A92224]'}`} />
            <div className="w-3 h-3 rounded-full bg-[#F5A623] border-2 border-white shadow" />
          </div>
        )}
        {!activeTrip && (searchingPlaces || suggestions.length > 0) && (
          <div className="absolute bottom-24 inset-x-3 z-[401] rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 max-h-56 overflow-y-auto shadow-xl">
            {searchingPlaces && <div className="p-3 text-xs font-bold text-slate-500">جاري البحث في أماكن المنزلة…</div>}
            {suggestions.map((sug) => (
              <button key={sug.place_id} type="button" onClick={() => handleSelectSuggestion(sug)} className="w-full text-right p-3 hover:bg-slate-50 cursor-pointer">
                <div className="text-xs font-black text-slate-900">{sug.short_name}</div>
                <div className="text-[10px] text-slate-500 truncate">{sug.address_line}</div>
              </button>
            ))}
          </div>
        )}
        {!activeTrip && (
          <div className="absolute bottom-9 inset-x-3 z-[401]">
            <button type="button" disabled={!dropoff || estimating} onClick={() => setStep('vehicle')}
              className="w-full py-3.5 rounded-2xl bg-[#A92224] disabled:bg-slate-300 text-white font-black text-sm shadow-xl cursor-pointer">
              {estimating ? 'جاري حساب الأجرة…' : dropoff ? 'كمّل: اختيار الوسيلة' : 'حدد رايح فين الأول'}
            </button>
          </div>
        )}
        <div className="absolute bottom-0 inset-x-0 z-[400] bg-slate-900/90 text-white text-center text-[11px] font-black py-2">
          {activeTrip ? 'مشوارك الحالي — الكابتن ظاهر على الخريطة' : 'حرّك الخريطة لو نقطة الانطلاق مش مكانك'}
        </div>
        <div className="absolute bottom-9 left-2 z-[400] bg-white/90 px-2 py-0.5 rounded text-[10px] font-bold text-slate-600">
          © OpenStreetMap contributors
        </div>
      </div>}

      {/* ACTIVE RIDE LIVE TRACKING CARD */}
      {activeTrip ? (
        <div className={`bg-white rounded-t-3xl border-2 border-[#A92224]/25 p-4 space-y-3 shadow-xl -mt-6 relative z-[401] overflow-y-auto transition-all ${sheetExpanded ? 'max-h-[75dvh]' : 'max-h-[46dvh]'}`}>
          <button type="button" aria-label="سحب نافذة المتابعة"
            onClick={() => setSheetExpanded((v) => !v)}
            onPointerDown={(e) => { sheetDragRef.current = e.clientY; }}
            onPointerUp={(e) => { if (sheetDragRef.current !== null) setSheetExpanded(e.clientY < sheetDragRef.current); sheetDragRef.current = null; }}
            className="w-full flex flex-col items-center gap-1 cursor-grab touch-none">
            <span className="w-12 h-1.5 rounded-full bg-slate-300" />
            <span className="text-[11px] font-black text-[#A92224]">مشوارك الحالي — اسحب لفوق للتفاصيل</span>
          </button>
          <div className="flex items-center justify-between text-[10px] font-black text-center">
            {['بندور على كابتن','قبل','في الطريق ليك','وصل','المشوار بدأ','وصلت'].map((label, i) => {
              const step = activeTrip.status === 'in_progress' ? 4 : activeTrip.status === 'arrived' ? 3 : activeTrip.status === 'accepted' ? 2 : activeTrip.status === 'offered' ? 1 : 0;
              return <div key={label} className="flex-1"><div className={`mx-auto w-3 h-3 rounded-full border-2 ${i <= step ? 'bg-[#A92224] border-[#F5A623]' : 'bg-white border-slate-300'}`} /><div className={i <= step ? 'text-[#A92224]' : 'text-slate-400'}>{label}</div></div>;
            })}
          </div>
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-slate-500">رحلة #{activeTrip.trip_number}</div>
              <div className="text-sm font-black text-[#A92224]">
                {STATUS_AR[activeTrip.status] || activeTrip.status}
              </div>
            </div>
            {(activeTrip.status === 'searching' || activeTrip.status === 'offered') && (
              <Loader2 className="w-6 h-6 animate-spin text-[#A92224]" />
            )}
          </div>

          {/* 4-Digit Start OTP Card (Customer ONLY before start) */}
          {activeTrip.start_otp && ['accepted', 'arrived'].includes(activeTrip.status) && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex items-center justify-between">
              <div>
                <div className="text-xs font-black text-amber-900">رمز تأكيد بدء الرحلة (OTP)</div>
                <div className="text-[11px] text-amber-800">أعطِ هذا الرمز للسائق عند الركوب لبدء الرحلة بأمان</div>
              </div>
              <div className="text-2xl font-black tracking-widest text-[#A92224] bg-white px-3 py-1 rounded-xl border border-amber-300">
                {activeTrip.start_otp}
              </div>
            </div>
          )}

          {/* Driver Details Card once accepted */}
          {activeTrip.captain_id && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#A92224] text-white flex items-center justify-center font-black text-lg overflow-hidden">
                  {activeTrip.captain_avatar_url ? (
                    <img src={activeTrip.captain_avatar_url} alt={activeTrip.captain_name} className="w-full h-full object-cover" />
                  ) : (
                    String(activeTrip.captain_name || 'ك').slice(0, 1)
                  )}
                </div>
                <div>
                  <div className="font-black text-sm text-slate-900 flex items-center gap-1.5">
                    {activeTrip.captain_name}
                    <span className="text-xs text-amber-600 flex items-center gap-0.5">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> {activeTrip.captain_rating_avg ?? 5}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    {activeTrip.captain_vehicle_brand || ''} {activeTrip.captain_vehicle_model || ''}
                    {activeTrip.captain_vehicle_color ? ` · ${activeTrip.captain_vehicle_color}` : ''}
                  </div>
                  <div className="text-xs font-black text-slate-800">رقم اللوحة: {activeTrip.captain_plate_number || '—'}</div>
                </div>
              </div>
              {liveDriverPos?.eta && (
                <div className="text-center bg-white px-3 py-2 rounded-xl border border-slate-200">
                  <div className="text-base font-black text-[#A92224]">{liveDriverPos.eta} د</div>
                  <div className="text-[10px] text-slate-500">{liveDriverPos.dist ?? activeTrip.distance_km} كم</div>
                </div>
              )}
            </div>
          )}

          {/* Route Summary */}
          <div className="text-xs space-y-1 bg-slate-50 p-3 rounded-xl">
            <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-emerald-600" /> <strong>الانطلاق:</strong> {activeTrip.pickup_address}</div>
            {(Array.isArray(activeTrip.stops) ? activeTrip.stops : []).map((st: any, i: number) => (
              <div key={i} className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-blue-600" /> <strong>محطة {i + 1}:</strong> {st.address} <span className="text-slate-500">{activeTrip.status === 'in_progress' ? 'في الطريق لها/بعدها' : 'لسه'}</span></div>
            ))}
            <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-[#A92224]" /> <strong>الوجهة:</strong> {activeTrip.dropoff_address}</div>
            <div className="flex items-center justify-between pt-1.5 border-t border-slate-200 font-bold">
              <span>المسافة: {activeTrip.distance_km} كم · المدة: {activeTrip.duration_min} د</span>
              <span className="text-[#A92224] text-sm font-black">{activeTrip.final_fare ?? activeTrip.estimated_fare} ج.م</span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-2">
            {activeTrip.captain_phone && (
              <a
                href={`tel:${activeTrip.captain_phone}`}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Phone className="w-4 h-4" /> اتصال
              </a>
            )}
            {activeTrip.captain_id && (
              <button
                type="button"
                onClick={() => onOpenTripChat(activeTrip.id)}
                className="flex-1 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-4 h-4" /> محادثة
              </button>
            )}
            <button
              type="button"
              onClick={handleShareTrip}
              className="px-3 py-2.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Share2 className="w-4 h-4" /> مشاركة
            </button>
            <button
              type="button"
              onClick={() => setDisputeOpen(true)}
              className="px-3 py-2.5 rounded-xl bg-amber-100 text-amber-900 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4" /> إبلاغ
            </button>
            {['searching', 'offered', 'accepted', 'arrived'].includes(activeTrip.status) && (
              <button
                type="button"
                onClick={handleCancelActiveRide}
                className="px-3 py-2.5 rounded-xl bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
            )}
          </div>
        </div>
      ) : step === 'vehicle' ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-sm">اختيار الوسيلة والأجرة</h3>
            <button type="button" onClick={() => setStep('map')} className="text-xs font-black text-[#A92224] cursor-pointer">رجوع للخريطة</button>
          </div>
          <div className="text-xs bg-slate-50 rounded-xl p-3 space-y-1">
            <div><strong>من:</strong> {pickup.address}</div>
            {stops.map((st, i) => <div key={i}><strong>محطة {i + 1}:</strong> {st.address}</div>)}
            <div><strong>إلى:</strong> {dropoff?.address}</div>
          </div>
          {/* 3 Vehicle Cards (Server OSRM Road Route + Fare) */}
          {estimating && (
            <div className="py-4 text-center text-xs font-bold text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#A92224]" /> جاري حساب مسافة الطريق الفعلية والأجرة...
            </div>
          )}

          {!estimating && estimateOptions.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-black text-slate-800">اختر الوسيلة اللي هتوصلك</span>
                {selectedOption && (
                  <span className="text-[11px] font-bold text-slate-500">
                    {selectedOption.unmapped_destination
                      ? 'وجهة مكتوبة يدوياً · الحد الأدنى المبدئي'
                      : `مسافة الطريق: ${selectedOption.distance_km} كم · ${selectedOption.duration_min} د`}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2">
                {estimateOptions.map((opt) => {
                  const Icon = VEHICLE_ICONS[opt.code] || Car;
                  const active = selectedVehicle === opt.code;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={() => setSelectedVehicle(opt.code)}
                      className={`p-3 rounded-2xl border-2 text-right flex items-center justify-between gap-3 transition cursor-pointer ${
                        active ? 'border-[#A92224] bg-[#FEF2F2]/60' : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${active ? 'bg-[#A92224] text-white' : 'bg-slate-100 text-slate-700'}`}>
                          <Icon className="w-6 h-6" />
                        </div>
                        <div>
                          <div className="font-black text-sm text-slate-900 flex items-center gap-2">
                            {opt.name_ar}
                            <span className="text-[10px] font-bold text-slate-500 flex items-center gap-0.5">
                              <Users className="w-3 h-3" /> {opt.max_passengers}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 flex items-center gap-2">
                            <span>
                              {opt.unmapped_destination
                                ? 'وجهة يدوية (تواصل مع الكابتن)'
                                : `الرحلة: ${opt.duration_min} د (${opt.distance_km} كم)`}
                            </span>
                            <span>·</span>
                            <span className="text-emerald-700 font-bold">
                              {opt.driver_eta_min ? `وصول السائق ~${opt.driver_eta_min} د` : 'بحث تلقائي'}
                            </span>
                          </div>
                          {Array.isArray(opt.warnings) && opt.warnings.length > 0 && (
                            <div className="text-[10px] text-amber-700 mt-0.5">{opt.warnings[0]}</div>
                          )}
                        </div>
                      </div>
                      <div className="text-left shrink-0">
                        <div className="text-base font-black text-[#A92224]">{opt.fare.total_fare} ج.م</div>
                        {opt.fare.min_fare_applied && <div className="text-[9px] text-slate-500">الحد الأدنى</div>}
                      </div>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setStep('confirm')}
                className="w-full py-3 rounded-2xl bg-[#A92224] text-white font-black text-sm shadow-md hover:bg-[#86191B] cursor-pointer"
              >
                كمّل: تأكيد المشوار ({selectedOption?.fare?.total_fare} ج.م)
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* CONFIRMATION PAGE */}
      {!activeTrip && step === 'confirm' && selectedOption && dropoff && (
        <div className="bg-white rounded-2xl border-2 border-slate-900 p-4 space-y-3 shadow-xl">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-sm text-slate-900">مراجعة تفاصيل الرحلة قبل التأكيد</h4>
            <button type="button" onClick={() => setStep('vehicle')} className="text-xs font-black text-[#A92224] cursor-pointer">رجوع للوسيلة</button>
          </div>
          <div className="text-xs space-y-1.5 bg-slate-50 p-3 rounded-xl">
            <div><strong>الانطلاق:</strong> {pickup.address}</div>
            {stops.map((st, i) => <div key={i}><strong>محطة {i + 1}:</strong> {st.address}</div>)}
            <div><strong>الوجهة:</strong> {dropoff.address}</div>
            <div><strong>المركبة:</strong> {selectedOption.name_ar} (حتى {selectedOption.max_passengers} ركاب)</div>
            <div>
              <strong>مسافة الطريق والوقت:</strong>{' '}
              {selectedOption.unmapped_destination
                ? 'عنوان مكتوب يدوياً بدون نقطة على الخريطة (الحد الأدنى المبدئي)'
                : `${selectedOption.distance_km} كم · ~${selectedOption.duration_min} دقيقة`}
            </div>
          </div>
          <div className="text-xs space-y-1 border-t border-slate-200 pt-2">
            <div className="flex justify-between"><span>سعر البداية</span><span>{selectedOption.fare.base_fare} ج.م</span></div>
            <div className="flex justify-between"><span>تكلفة المسافة ({selectedOption.distance_km} كم)</span><span>{selectedOption.fare.distance_cost} ج.م</span></div>
            <div className="flex justify-between"><span>تكلفة الوقت ({selectedOption.duration_min} د)</span><span>{selectedOption.fare.duration_cost} ج.م</span></div>
            {selectedOption.fare.extra_fees > 0 && (
              <div className="flex justify-between text-amber-700"><span>{selectedOption.fare.extra_fee_label_ar || 'رسوم إضافية'}</span><span>{selectedOption.fare.extra_fees} ج.م</span></div>
            )}
            {selectedOption.fare.tax_amount > 0 && (
              <div className="flex justify-between"><span>الضريبة</span><span>{selectedOption.fare.tax_amount} ج.م</span></div>
            )}
            <div className="flex justify-between font-black text-sm text-[#A92224] pt-1 border-t border-slate-200">
              <span>الأجرة الإجمالية المعتمدة</span>
              <span>{selectedOption.fare.total_fare} ج.م</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-bold text-slate-700">وسيلة الدفع</div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`p-2.5 rounded-xl border font-bold cursor-pointer ${paymentMethod === 'cash' ? 'border-[#A92224] bg-[#FEF2F2] text-[#A92224]' : 'border-slate-200'}`}
              >
                نقداً للسائق
              </button>
              <button
                type="button"
                disabled={!mapConfig.online_payment_enabled}
                onClick={() => setPaymentMethod('online')}
                className={`p-2.5 rounded-xl border font-bold ${
                  !mapConfig.online_payment_enabled
                    ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                    : paymentMethod === 'online'
                    ? 'border-[#A92224] bg-[#FEF2F2] text-[#A92224] cursor-pointer'
                    : 'border-slate-200 cursor-pointer'
                }`}
              >
                {mapConfig.online_payment_enabled ? 'دفع إلكتروني' : 'إلكتروني (غير مفعّل)'}
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleConfirmRide}
            className="w-full py-3 rounded-xl bg-[#A92224] text-white font-black text-sm hover:bg-[#86191B] cursor-pointer"
          >
            {submitting ? 'جاري تأكيد الطلب...' : 'تأكيد الرحلة والبحث عن سائق'}
          </button>
        </div>
      )}

      {/* COMPLETED TRIP RATING CARD */}
      {ratingTrip && (
        <div className="bg-amber-50 rounded-2xl border border-amber-300 p-4 space-y-3">
          <div className="font-black text-sm text-amber-950">
            انتهت رحلتك #{ratingTrip.trip_number} — الأجرة النهائية: {ratingTrip.final_fare} ج.م
          </div>
          <div className="text-xs text-amber-900">قيّم الكابتن {ratingTrip.captain_name} (من 1 إلى 5 نجوم):</div>
          <div className="flex items-center gap-2">
            {[1, 2, 3, 4, 5].map((s) => (
              <button key={s} type="button" onClick={() => setRatingStars(s)} className="cursor-pointer">
                <Star className={`w-7 h-7 ${s <= ratingStars ? 'fill-amber-400 text-amber-500' : 'text-slate-300'}`} />
              </button>
            ))}
          </div>
          <input
            value={ratingComment}
            onChange={(e) => setRatingComment(e.target.value)}
            placeholder="أضف تعليقك عن الرحلة (اختياري)..."
            className="w-full px-3 py-2 text-xs rounded-xl border border-amber-300 bg-white"
          />
          <div className="flex gap-2">
            <button type="button" onClick={handleSubmitRating} className="flex-1 py-2 rounded-xl bg-[#A92224] text-white text-xs font-bold cursor-pointer">
              إرسال التقييم
            </button>
            <button type="button" onClick={() => setDisputeOpen(true)} className="px-3 py-2 rounded-xl bg-white border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer">
              تقديم شكوى
            </button>
          </div>
        </div>
      )}

      {/* DISPUTE MODAL */}
      {disputeOpen && (
        <div className="bg-white rounded-2xl border border-rose-300 p-4 space-y-2.5 shadow-md">
          <div className="flex items-center justify-between">
            <span className="font-black text-xs text-rose-800">الإبلاغ عن مشكلة أو شكوى في الرحلة</span>
            <button type="button" onClick={() => setDisputeOpen(false)} className="cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <select value={disputeCategory} onChange={(e) => setDisputeCategory(e.target.value)} className="w-full p-2.5 text-xs rounded-xl border border-slate-300 bg-white font-bold">
            <option value="fare">مشكلة في الأجرة</option>
            <option value="safety">سلامة</option>
            <option value="behavior">سلوك السائق</option>
            <option value="route">المسار</option>
            <option value="other">أخرى</option>
          </select>
          <textarea
            value={disputeText}
            onChange={(e) => setDisputeText(e.target.value)}
            rows={3}
            placeholder="اكتب تفاصيل المشكلة ليتم توثيقها برقم الرحلة ومعالجتها من الإدارة..."
            className="w-full p-2.5 text-xs rounded-xl border border-slate-300"
          />
          <button type="button" onClick={handleSubmitDispute} className="w-full py-2 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer">
            إرسال البلاغ للإدارة
          </button>
        </div>
      )}

    </div>
  );
}
