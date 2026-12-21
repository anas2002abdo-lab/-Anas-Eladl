import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Wrench, Search, MapPin, Mic, Square, Camera, Star, ShieldCheck, Send, Siren, Receipt, Navigation, X } from 'lucide-react';

// قسم خدمات اطلبها (135): مربعات برسومات وألوان المنصة، مقدمين بالأقرب،
// شرح نصي + ريكورد، سؤال مكان الخدمة، شات فيه إحداثيات وفاتورة وطوارئ.
async function api(path: string, options?: RequestInit) {
  const res = await fetch(path, {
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
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const loadCatalog = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (coords) { params.set('lat', String(coords.lat)); params.set('lng', String(coords.lng)); }
      const data = await api(`/api/home-services/catalog?${params}`);
      setSections(data.sections || []);
    } catch (e: any) { onNotify(e.message); }
  }, [q, coords, onNotify]);

  const loadRequests = useCallback(async () => {
    try { const d = await api('/api/home-services/requests'); setRequests(d.requests || []); } catch { /* guest */ }
  }, []);

  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(
      (p) => setCoords({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { timeout: 4000 });
    loadRequests();
  }, [loadRequests]);
  useEffect(() => { loadCatalog(); }, [loadCatalog]);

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

      {!service && sections.map((sec) => (
        <div key={sec.id}>
          <h4 className="font-extrabold mb-2">{sec.name_ar}</h4>
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {sec.services.map((svc: any) => (
              <button key={svc.id} onClick={() => openService(svc)}
                className="bg-amber-50 border-2 border-amber-300 hover:border-red-500 rounded-2xl p-3 text-center transition-all">
                <div className="mx-auto w-12 h-12 rounded-full bg-red-600 text-amber-300 flex items-center justify-center">
                  <Wrench className="w-6 h-6" />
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
      {!service && sections.length === 0 && (
        <p className="text-sm text-slate-500 bg-white border rounded-2xl p-6 text-center">مفيش خدمات فيها فني متاح دلوقتي، جرب بعد شوية.</p>
      )}

      {service && !provider && (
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
                </div>
              </div>
            </button>
          ))}
          {providers.length === 0 && <p className="text-sm text-slate-500">مفيش فني متاح للخدمة دي دلوقتي.</p>}
        </div>
      )}

      {service && provider && (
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

      {requests.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-extrabold">طلبات خدماتي</h4>
          {requests.map((r) => (
            <div key={r.id} className="bg-white border rounded-2xl p-3 text-sm space-y-2">
              <div className="flex justify-between"><b>{r.service_name_ar || r.category_name_ar}</b><span className="text-slate-500">#{r.request_number} · {r.status}</span></div>
              {r.quoted_price != null && <div>السعر: <b>{r.quoted_price} ج.م</b>{r.warranty_days > 0 ? ` · ضمان ${r.warranty_days} يوم` : ''}</div>}
              {r.price_status === 'pending_approval' && (
                <div className="flex gap-2">
                  <button onClick={() => priceDecision(r, 'approve')} className="bg-emerald-600 text-white px-3 py-1 rounded-lg font-bold">موافق على السعر</button>
                  <button onClick={() => priceDecision(r, 'reject')} className="bg-slate-200 px-3 py-1 rounded-lg font-bold">رفض السعر</button>
                </div>
              )}
              <button onClick={() => openChat(r)} className="text-red-600 font-bold">فتح الشات</button>
            </div>
          ))}
        </div>
      )}

      {chatReq && (
        <div className="bg-white border-2 border-amber-300 rounded-2xl p-4 space-y-3">
          <div className="flex justify-between items-center">
            <h4 className="font-extrabold">شات طلب #{chatReq.request_number}</h4>
            <div className="flex gap-2">
              <button onClick={() => sendChat({ type: 'emergency' })} className="inline-flex items-center gap-1 bg-red-600 text-white px-3 py-1 rounded-lg font-bold text-sm">
                <Siren className="w-4 h-4" /> طوارئ
              </button>
              <button onClick={() => setChatReq(null)}><X className="w-5 h-5" /></button>
            </div>
          </div>
          <div className="space-y-2 max-h-80 overflow-auto">
            {messages.map((m) => (
              <div key={m.id} className={`rounded-xl p-2 text-sm ${m.sender_role === 'customer' ? 'bg-amber-100' : 'bg-slate-100'}`}>
                {m.type === 'image' && <img src={m.media_url} className="max-w-full rounded-lg" />}
                {m.type === 'voice' && <audio controls src={m.media_url} className="w-full" />}
                {m.type === 'location' && (
                  <a className="inline-flex items-center gap-1 font-bold text-red-600" target="_blank" rel="noreferrer"
                    href={m.metadata?.google_maps_url || `https://www.google.com/maps/search/?api=1&query=${m.lat},${m.lng}`}>
                    <Navigation className="w-4 h-4" /> {m.body || 'إحداثيات المكان'}
                  </a>
                )}
                {m.type === 'invoice' && <div className="font-bold inline-flex items-center gap-1"><Receipt className="w-4 h-4" />{m.body}</div>}
                {!['image', 'voice', 'location', 'invoice'].includes(m.type) && <div>{m.body}</div>}
              </div>
            ))}
          </div>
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
        </div>
      )}
    </div>
  );
};
