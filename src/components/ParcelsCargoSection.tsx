import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Image as ImageIcon,
  MapPin,
  Package,
  RefreshCw,
  Sparkles,
  Truck,
  Users,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { CaptainRecord, Language } from '../shared/types.ts';

interface Props {
  lang: Language;
  captains: CaptainRecord[];
  adminEmail?: string;
  notify: (msg: string) => void;
}

const CARGO_STATUS_META: Record<string, { ar: string; color: string }> = {
  pending: { ar: 'بانتظار تعيين سائق', color: 'bg-amber-100 text-amber-800' },
  captain_assigned: { ar: 'تم تعيين السائق', color: 'bg-sky-100 text-sky-800' },
  driver_on_the_way: { ar: 'السائق في الطريق', color: 'bg-indigo-100 text-indigo-800' },
  loading: { ar: 'جاري التحميل', color: 'bg-purple-100 text-purple-800' },
  in_transit: { ar: 'في الطريق للوصول', color: 'bg-teal-100 text-teal-800' },
  delivered: { ar: 'تم التسليم', color: 'bg-emerald-100 text-emerald-800' },
  cancelled: { ar: 'ملغي', color: 'bg-rose-100 text-rose-800' },
};

export function ParcelsCargoSection({ captains, adminEmail = '', notify }: Props) {
  const [subTab, setSubTab] = useState<'cargo' | 'parcels'>('cargo');
  const [cargoMoves, setCargoMoves] = useState<any[]>([]);
  const [parcels, setParcels] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);
  const [cargoSettings, setCargoSettings] = useState<any>(null);
  const [catalogServices, setCatalogServices] = useState<any[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);

  const canControlCaptainDispatch = adminEmail.trim().toLowerCase() === 'anas2002abdo@gmail.com';
  const approvedCaptains = captains.filter((c) => c.verification_status === 'approved');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cargoRes, parcelsRes, settingsRes, servicesRes] = await Promise.all([
        api.getCargoMoves().catch(() => ({ items: [] })),
        api.getParcels().catch(() => []),
        api.getCargoSettings().catch(() => null),
        api.getAdminHomeServicesCatalogServices().catch(() => ({ services: [] })),
      ]);
      setCargoMoves(Array.isArray(cargoRes.items) ? cargoRes.items : []);
      setParcels(Array.isArray(parcelsRes) ? parcelsRes : []);
      if (settingsRes?.settings) setCargoSettings(settingsRes.settings);
      setCatalogServices(Array.isArray(servicesRes.services) ? servicesRes.services : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleAssign = async (
    id: string,
    patch: { captain_id?: string; final_vehicle?: string }
  ) => {
    setBusyId(id);
    try {
      await api.assignCargoMove(id, patch);
      notify('تم تحديث طلب النقل بنجاح');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث الطلب');
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (id: string, status: string) => {
    setBusyId(id);
    try {
      await api.updateCargoMoveStatus(id, { status });
      notify('تم تحديث حالة طلب النقل');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث الحالة');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">اطلبها طرود وخدمة «انقل أشيائك»</h2>
          <p className="text-xs text-slate-500">
            إدارة مستقلة لطلبات الطرود وطلبات نقل الأغراض (تروسيكل / ربع نقل / ساعدني أختار) منفصلة تمامًا عن المشاوير
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('cargo')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === 'cargo'
                ? 'bg-red-700 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Truck className="h-4 w-4" />
            انقل أشيائك ({cargoMoves.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('parcels')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === 'parcels'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Package className="h-4 w-4" />
            الطرود السريعة ({parcels.length})
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {subTab === 'cargo' && cargoSettings && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-black text-slate-900">إعدادات عربيات النقل والعمال</h3>
            <div className="flex gap-2">
              <button type="button" className="rounded-xl bg-white border border-slate-300 px-3 py-2 text-xs font-bold"
                onClick={() => setCargoSettings({ ...cargoSettings, vehicles: [...cargoSettings.vehicles, {
                  id: `vehicle_${Date.now()}`, name_ar: 'عربية جديدة', subtitle_ar: '', capacity_ar: '',
                  captain_vehicle_type: 'quarter_truck', base_fare: 100, per_km: 15, min_fare: 120,
                  worker_fee: 80, is_active: true, sort_order: cargoSettings.vehicles.length + 1 }] })}>
                + زيادة عربية</button>
              <button type="button" disabled={savingSettings}
                className="rounded-xl bg-red-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                onClick={async () => { setSavingSettings(true); try {
                  const res = await api.saveCargoSettings(cargoSettings);
                  setCargoSettings(res.settings); notify('اتحفظت إعدادات النقل');
                } catch (err) { notify(err instanceof Error ? err.message : 'تعذر الحفظ'); }
                finally { setSavingSettings(false); } }}>
                {savingSettings ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</button>
            </div>
          </div>
          <label className="block text-xs font-bold text-slate-700">أجرة عامل التحميل والتنزيل (جنيه للعامل الواحد)
            <input type="number" min="0" className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-2"
              value={cargoSettings.worker_fee ?? ''}
              placeholder="سيبها فاضية لو عايز أجرة مختلفة لكل عربية تحت"
              onChange={(e) => setCargoSettings({ ...cargoSettings, worker_fee: e.target.value === '' ? null : Number(e.target.value) })} />
            <span className="mt-1 block font-normal text-slate-500">لو كتبت رقم هنا هيتطبق على كل العربيات، وإجمالي العميل هيزيد بعدد العمال × الأجرة دي.</span>
          </label>
          <label className="block text-xs font-bold text-slate-700">وظيفة العمال من قسم الخدمات
            <select className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-2"
              value={cargoSettings.worker_service_id}
              onChange={(e) => setCargoSettings({ ...cargoSettings, worker_service_id: e.target.value })}>
              {catalogServices.map((svc: any) => (
                <option key={svc.id} value={svc.id}>{svc.name_ar}</option>
              ))}
            </select>
          </label>
          <div className="space-y-2">
            {cargoSettings.vehicles.map((v: any, i: number) => (
              <div key={v.id} className="grid gap-2 rounded-xl bg-white p-3 text-xs md:grid-cols-4">
                <label className="font-bold">الاسم
                  <input className="mt-1 w-full rounded-lg border p-2" value={v.name_ar}
                    onChange={(e) => { const vehicles=[...cargoSettings.vehicles]; vehicles[i]={...v,name_ar:e.target.value}; setCargoSettings({...cargoSettings,vehicles}); }} /></label>
                <label className="font-bold">وصفها
                  <input className="mt-1 w-full rounded-lg border p-2" value={v.subtitle_ar || ''}
                    onChange={(e) => { const vehicles=[...cargoSettings.vehicles]; vehicles[i]={...v,subtitle_ar:e.target.value}; setCargoSettings({...cargoSettings,vehicles}); }} /></label>
                <label className="font-bold">الحمولة
                  <input className="mt-1 w-full rounded-lg border p-2" value={v.capacity_ar || ''}
                    onChange={(e) => { const vehicles=[...cargoSettings.vehicles]; vehicles[i]={...v,capacity_ar:e.target.value}; setCargoSettings({...cargoSettings,vehicles}); }} /></label>
                <label className="font-bold">نوع مركبة السواق
                  <select className="mt-1 w-full rounded-lg border p-2" value={v.captain_vehicle_type}
                    onChange={(e) => { const vehicles=[...cargoSettings.vehicles]; vehicles[i]={...v,captain_vehicle_type:e.target.value}; setCargoSettings({...cargoSettings,vehicles}); }}>
                    <option value="tricycle">تروسيكل</option><option value="quarter_truck">ربع نقل</option>
                    <option value="motorcycle">موتوسيكل</option><option value="car">عربية</option>
                  </select></label>
                {([['base_fare','أساسي'],['per_km','لكل كم'],['min_fare','الحد الأدنى'],['worker_fee','أجرة العامل']] as const).map(([key,label]) => (
                  <label key={key} className="font-bold">{label}
                    <input type="number" className="mt-1 w-full rounded-lg border p-2" value={v[key]}
                      onChange={(e) => { const vehicles=[...cargoSettings.vehicles]; vehicles[i]={...v,[key]:Number(e.target.value)}; setCargoSettings({...cargoSettings,vehicles}); }} /></label>
                ))}
                <label className="flex items-center gap-2 font-bold">
                  <input type="checkbox" checked={v.is_active !== false}
                    onChange={(e) => { const vehicles=[...cargoSettings.vehicles]; vehicles[i]={...v,is_active:e.target.checked}; setCargoSettings({...cargoSettings,vehicles}); }} />
                  ظاهرة للعميل</label>
                <button type="button" className="rounded-lg bg-rose-100 px-3 py-2 font-bold text-rose-700"
                  onClick={() => setCargoSettings({ ...cargoSettings, vehicles: cargoSettings.vehicles.filter((_: any, j: number) => j !== i) })}>
                  نقصان / حذف العربية</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'cargo' ? (
        <div className="space-y-3">
          {cargoMoves.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              لا توجد طلبات «انقل أشيائك» مسجلة حتى الآن.
            </div>
          ) : (
            cargoMoves.map((m) => {
              const statusMeta = CARGO_STATUS_META[String(m.status)] || {
                ar: String(m.status),
                color: 'bg-slate-100 text-slate-700',
              };
              const photos: string[] = Array.isArray(m.photos) ? m.photos : [];
              const isHelpMe = m.vehicle_choice === 'help_me_choose';
              return (
                <div
                  key={m.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-extrabold text-slate-900">{m.request_number}</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${statusMeta.color}`}>
                          {statusMeta.ar}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">
                          {m.vehicle_label_ar}
                        </span>
                        {isHelpMe && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-bold text-indigo-800">
                            <Sparkles className="h-3 w-3" />
                            ساعدني أختار
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600">
                        العميل: <strong>{m.customer_name}</strong> {m.customer_phone ? `(${m.customer_phone})` : ''} · رمز التسليم OTP:{' '}
                        <strong className="font-mono text-red-700">{m.delivery_otp}</strong>
                      </p>
                    </div>
                    <div className="text-left">
                      <div className="text-base font-black text-red-700">
                        {m.final_total ?? m.estimated_total} ج.م
                      </div>
                      <div className="text-[11px] text-slate-500">
                        المسافة ~{m.distance_km} كم {m.needs_workers ? `· ${m.workers_count} عمال` : '· بدون عمال'}
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-2 rounded-xl bg-slate-50 p-3 text-xs md:grid-cols-2">
                    <div className="flex items-start gap-1.5">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <div>
                        <span className="text-slate-500">مكان التحميل: </span>
                        <strong className="text-slate-800">{m.pickup_address}</strong>
                      </div>
                    </div>
                    <div className="flex items-start gap-1.5">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                      <div>
                        <span className="text-slate-500">مكان الوصول: </span>
                        <strong className="text-slate-800">{m.dropoff_address}</strong>
                      </div>
                    </div>
                    <div className="flex items-start gap-1.5">
                      <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <div>
                        <span className="text-slate-500">الأغراض: </span>
                        <span className="font-semibold text-slate-800">
                          {m.items_description || 'موضحة بالصور'}
                        </span>
                        {m.floor_notes ? <span className="text-slate-500"> ({m.floor_notes})</span> : null}
                      </div>
                    </div>
                    <div className="flex items-start gap-1.5">
                      <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <div>
                        <span className="text-slate-500">موعد النقل: </span>
                        <strong className="text-slate-800">
                          {m.schedule_type === 'scheduled' && m.scheduled_at
                            ? `مجدول: ${new Date(m.scheduled_at).toLocaleString('ar-EG')}`
                            : 'فوري الآن'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {(m.offered_captain_name || (Array.isArray(m.workers) && m.workers.length > 0)) && (
                    <div className="rounded-xl bg-amber-50 p-3 text-xs space-y-1">
                      {m.offered_captain_name && !m.captain_name && <div>الأوردر معروض على السواق: <strong>{m.offered_captain_name}</strong></div>}
                      {Array.isArray(m.workers) && m.workers.filter((w: any) => w.status !== 'declined').map((w: any) => (
                        <div key={w.provider_id}>عامل: <strong>{w.name}</strong> — {w.status === 'arrived' ? 'وصل' : w.status === 'accepted' ? 'قبل المهمة' : 'مستني قبوله'}{w.phone ? ` (${w.phone})` : ''}</div>
                      ))}
                    </div>
                  )}
                  {photos.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600">
                        <ImageIcon className="h-3.5 w-3.5" />
                        صور الأغراض ({photos.length}):
                      </span>
                      {photos.map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPreviewPhoto(url)}
                          className="overflow-hidden rounded-lg border border-slate-200 hover:ring-2 hover:ring-red-600"
                        >
                          <img src={url} alt={`غرض ${idx + 1}`} className="h-14 w-14 object-cover" />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Admin controls: Final Vehicle Selection + Captain Dispatch (strictly anas2002abdo@gmail.com) + Status */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-600">العربية المعتمدة:</span>
                      <select
                        disabled={busyId === m.id}
                        value={m.final_vehicle || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === 'tricycle' || val === 'quarter_truck') {
                            void handleAssign(m.id, { final_vehicle: val });
                          }
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
                      >
                        <option value="">-- اختر العربية --</option>
                        <option value="tricycle">تروسيكل</option>
                        <option value="quarter_truck">ربع نقل</option>
                      </select>
                    </div>

                    {canControlCaptainDispatch ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-600">تعيين السائق:</span>
                        <select
                          disabled={busyId === m.id}
                          value={m.captain_id || ''}
                          onChange={(e) => void handleAssign(m.id, { captain_id: e.target.value })}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
                        >
                          <option value="">-- بدون سائق --</option>
                          {approvedCaptains.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.full_name} ({c.vehicle_type})
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        السائق: <strong>{m.captain_name || 'غير معيّن'}</strong>
                      </span>
                    )}

                    <div className="mr-auto flex flex-wrap items-center gap-1.5">
                      {m.status !== 'delivered' && m.status !== 'cancelled' && (
                        <>
                          <select
                            disabled={busyId === m.id}
                            value={m.status}
                            onChange={(e) => void handleStatusChange(m.id, e.target.value)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
                          >
                            <option value="pending">بانتظار تعيين سائق</option>
                            <option value="captain_assigned">تم تعيين السائق</option>
                            <option value="driver_on_the_way">السائق في الطريق</option>
                            <option value="loading">جاري التحميل</option>
                            <option value="in_transit">في الطريق للوصول</option>
                            <option value="delivered">تم التسليم</option>
                          </select>
                          <button
                            type="button"
                            disabled={busyId === m.id}
                            onClick={() => void handleStatusChange(m.id, 'delivered')}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            تسليم
                          </button>
                          <button
                            type="button"
                            disabled={busyId === m.id}
                            onClick={async () => {
                              setBusyId(m.id);
                              try {
                                await api.cancelCargoMove(m.id, 'إلغاء من لوحة الإدارة');
                                notify('تم إلغاء الطلب');
                                await loadAll();
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            إلغاء
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {parcels.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              لا توجد طلبات طرود سريعة حالياً.
            </div>
          ) : (
            parcels.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <div className="font-bold text-slate-900 text-sm">
                    {p.delivery_number} · {p.item_category || 'طرد'}
                  </div>
                  <div className="text-xs text-slate-600">
                    من: {p.pickup_address} ← إلى: {p.dropoff_address}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    المرسل: {p.sender_name} · المستلم: {p.receiver_phone} · OTP: <strong>{p.delivery_otp}</strong>
                  </div>
                </div>
                <div className="text-left">
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-800">
                    {p.status}
                  </span>
                  <div className="mt-1 text-xs font-extrabold text-red-700">{p.delivery_fee ?? p.total_fee ?? 0} ج.م</div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <img
            src={previewPhoto}
            alt="معاينة صورة الأغراض"
            className="max-h-[85vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
