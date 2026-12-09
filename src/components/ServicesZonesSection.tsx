import React, { useState } from 'react';
import {
  Car,
  ChefHat,
  Edit3,
  FileText,
  Package,
  PauseCircle,
  Pill,
  Plane,
  PlayCircle,
  Save,
  ShoppingBag,
  Store,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { Language, ServiceConfig, ServiceZone } from '../shared/types.ts';

const DEFAULT_PAUSED_MESSAGE_AR =
  'الخدمة متوقفة مؤقتاً، نأسف على إزعاجكم، سيتم الإصلاح في أقرب وقت';

interface Props {
  lang: Language;
  services: ServiceConfig[];
  zones: ServiceZone[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const SERVICE_META: Record<
  string,
  { icon: React.FC<{ className?: string }>; badgeBg: string; descAr: string }
> = {
  stores: {
    icon: Store,
    badgeBg: 'bg-orange-600 text-white',
    descAr: 'المتاجر والمطاعم والسوبر ماركت والطلبات اليومية',
  },
  pharmacy: {
    icon: Pill,
    badgeBg: 'bg-teal-600 text-white',
    descAr: 'اطلبها صيدلية — صرف الأدوية والروشتات عبر الصيدليات المرخصة',
  },
  rides: {
    icon: Car,
    badgeBg: 'bg-amber-600 text-white',
    descAr: 'المشاوير والتنقل الذكي (سيارة / موتوسيكل / توك توك)',
  },
  parcels: {
    icon: Package,
    badgeBg: 'bg-slate-900 text-white',
    descAr: 'اطلبها طرود (أي حاجة) + خدمة انقل أشيائك',
  },
  home_services: {
    icon: Wrench,
    badgeBg: 'bg-emerald-700 text-white',
    descAr: 'اطلبها خدمات والصنايعية والفنيون (سباكة، كهرباء، تكييف، نجارة...)',
  },
  market: {
    icon: ShoppingBag,
    badgeBg: 'bg-indigo-600 text-white',
    descAr: 'السوق المفتوح (بيع وشراء محلي بين المستخدمين)',
  },
  travel: {
    icon: Plane,
    badgeBg: 'bg-violet-600 text-white',
    descAr: 'حجز السفر والرحلات بين المحافظات (عام وخاص)',
  },
  recipes: {
    icon: ChefHat,
    badgeBg: 'bg-[#A92224] text-white',
    descAr: 'الوصفات الذكية وطلب المكونات بضغطة واحدة',
  },
  free_order: {
    icon: FileText,
    badgeBg: 'bg-rose-600 text-white',
    descAr: 'الطلب النصي الحر لأي محل أو مشوار خاص',
  },
};

export const ServicesZonesSection: React.FC<Props> = ({
  lang,
  services,
  zones,
  onRefresh,
  onNotify,
}) => {
  const isAr = lang === 'ar';
  const [newZone, setNewZone] = useState({
    name_ar: '',
    zone_type: 'village',
    remote_area_fee: 12,
    radius_km: 3,
  });
  const [editingMin, setEditingMin] = useState<Record<string, number>>({});
  const [editingZoneFee, setEditingZoneFee] = useState<Record<string, number>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Inline Edit Name & Maintenance Message state per service
  const [editingServiceKey, setEditingServiceKey] = useState<string | null>(null);
  const [editNameAr, setEditNameAr] = useState('');
  const [editNameEn, setEditNameEn] = useState('');
  const [editMaintMsg, setEditMaintMsg] = useState('');

  const activeCount = services.filter((s) => s.is_enabled).length;
  const pausedCount = services.length - activeCount;

  const openEditService = (s: ServiceConfig) => {
    setEditingServiceKey(s.service_key);
    setEditNameAr(s.name_ar);
    setEditNameEn(s.name_en);
    setEditMaintMsg(s.maintenance_msg_ar || DEFAULT_PAUSED_MESSAGE_AR);
  };

  const cancelEditService = () => {
    setEditingServiceKey(null);
    setEditNameAr('');
    setEditNameEn('');
    setEditMaintMsg('');
  };

  const handleSaveServiceIdentity = async (s: ServiceConfig) => {
    const trimmedAr = editNameAr.trim();
    if (trimmedAr.length < 2) {
      onNotify(isAr ? 'يرجى كتابة اسم صالح للخدمة' : 'Please enter a valid service name');
      return;
    }
    setBusyKey(s.service_key);
    try {
      await api.updateService(s.service_key, {
        name_ar: trimmedAr,
        name_en: editNameEn.trim() || s.name_en,
        maintenance_msg_ar: editMaintMsg.trim() || DEFAULT_PAUSED_MESSAGE_AR,
        reason: `تعديل اسم الخدمة وإعداداتها (${trimmedAr})`,
      });
      cancelEditService();
      await onRefresh();
      onNotify(isAr ? `تم حفظ اسم الخدمة «${trimmedAr}» بنجاح` : 'Service name saved');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleService = async (s: ServiceConfig) => {
    const nextEnabled = !s.is_enabled;
    setBusyKey(s.service_key);
    try {
      const payload: Record<string, unknown> = {
        is_enabled: nextEnabled,
        reason: nextEnabled ? 'إعادة تشغيل الخدمة من لوحة التحكم' : 'إيقاف مؤقت للخدمة من لوحة التحكم',
      };
      if (!nextEnabled) {
        payload.maintenance_msg_ar =
          s.maintenance_msg_ar?.trim() || DEFAULT_PAUSED_MESSAGE_AR;
      } else if (s.requires_license && !s.license_ready) {
        payload.license_ready = true;
      }
      await api.updateService(s.service_key, payload);
      await onRefresh();
      onNotify(
        nextEnabled
          ? isAr
            ? `تم تشغيل خدمة «${s.name_ar}» بنجاح`
            : `${s.name_en} is now active`
          : isAr
          ? `تم الإيقاف المؤقت لخدمة «${s.name_ar}» — ستظهر رسالة الاعتذار للمستخدمين فورًا`
          : `${s.name_en} temporarily paused`
      );
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveMinOrder = async (s: ServiceConfig) => {
    const val = editingMin[s.service_key] ?? s.min_order_amount;
    setBusyKey(s.service_key);
    try {
      await api.updateService(s.service_key, { min_order_amount: val, reason: 'تعديل الحد الأدنى للطلب' });
      await onRefresh();
      onNotify(isAr ? 'تم حفظ الحد الأدنى للطلب' : 'Minimum order updated');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newZone.name_ar.trim()) return;
    await api.createZone(newZone);
    setNewZone({ name_ar: '', zone_type: 'village', remote_area_fee: 12, radius_km: 3 });
    await onRefresh();
    onNotify(isAr ? 'تمت إضافة المنطقة الجغرافية بنجاح' : 'Operating zone created');
  };

  const handleUpdateZone = async (z: ServiceZone) => {
    const fee = editingZoneFee[z.id] ?? z.remote_area_fee;
    await api.updateZone(z.id, { remote_area_fee: fee, is_active: z.is_active });
    await onRefresh();
    onNotify(isAr ? 'تم تحديث رسوم المنطقة' : 'Zone fee updated');
  };

  const handleToggleZone = async (z: ServiceZone) => {
    await api.updateZone(z.id, { is_active: !z.is_active });
    await onRefresh();
    onNotify(isAr ? 'تم تحديث حالة المنطقة' : 'Zone availability updated');
  };

  return (
    <div className="space-y-6">
      {/* Unified All-Services Control Center */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-lg font-extrabold text-slate-900">
              {isAr
                ? 'مركز التحكم الموحد في جميع خدمات المنظومة'
                : 'Unified Platform Services Control Center'}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {isAr
                ? 'تحكم في تشغيل أو إيقاف وتعديل اسم أي خدمة في اطلبها من صفحة واحدة. عند الإيقاف المؤقت تظهر للمستخدم رسالة الاعتذار تلقائياً فور فتح الخدمة.'
                : 'Enable, pause, or rename any platform service from one unified page.'}
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-bold tabular-nums">
            <span className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
              {isAr ? `مفعّلة: ${activeCount}` : `Active: ${activeCount}`}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200">
              {isAr ? `متوقفة مؤقتاً: ${pausedCount}` : `Paused: ${pausedCount}`}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700">
              {isAr ? `الإجمالي: ${services.length}` : `Total: ${services.length}`}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {services.map((s) => {
            const meta = SERVICE_META[s.service_key] || {
              icon: Store,
              badgeBg: 'bg-slate-700 text-white',
              descAr: s.name_en,
            };
            const Icon = meta.icon;
            const isEditing = editingServiceKey === s.service_key;
            const isBusy = busyKey === s.service_key;

            return (
              <div
                key={s.service_key}
                className={`rounded-2xl border p-4 transition-all ${
                  s.is_enabled
                    ? 'border-slate-200 bg-white hover:border-slate-300'
                    : 'border-rose-200 bg-rose-50/40'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                        s.is_enabled ? meta.badgeBg : 'bg-slate-400 text-white'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-extrabold text-slate-900 truncate">
                          {isAr ? s.name_ar : s.name_en}
                        </h4>
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                            s.is_enabled
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {s.is_enabled
                            ? isAr
                              ? 'تعمل الآن'
                              : 'Active'
                            : isAr
                            ? 'متوقفة مؤقتاً'
                            : 'Paused'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{meta.descAr}</p>
                      <span className="inline-block text-[10px] font-mono text-slate-400 mt-0.5">
                        key: {s.service_key}
                      </span>
                    </div>
                  </div>

                  {/* Quick Actions: Edit Name + Toggle Pause/Run */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => (isEditing ? cancelEditService() : openEditService(s))}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                      title={isAr ? 'تعديل اسم الخدمة ورسالة الإيقاف' : 'Edit name'}
                    >
                      {isEditing ? <X className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
                      <span>{isEditing ? (isAr ? 'إلغاء' : 'Cancel') : isAr ? 'تعديل الاسم' : 'Rename'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleService(s)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                        s.is_enabled
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      {s.is_enabled ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>{isAr ? 'إيقاف مؤقت' : 'Pause'}</span>
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5" />
                          <span>{isAr ? 'تشغيل الخدمة' : 'Activate'}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Inline Rename + Custom Pause Message Editor */}
                {isEditing && (
                  <div className="mt-3 pt-3 border-t border-slate-200 space-y-2.5 bg-slate-50 rounded-xl p-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'اسم الخدمة بالعربية' : 'Arabic Name'}
                        </label>
                        <input
                          type="text"
                          value={editNameAr}
                          onChange={(e) => setEditNameAr(e.target.value)}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'الاسم بالإنجليزية (اختياري)' : 'English Name'}
                        </label>
                        <input
                          type="text"
                          value={editNameEn}
                          onChange={(e) => setEditNameEn(e.target.value)}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        {isAr ? 'رسالة الإيقاف المؤقت للعملاء' : 'Temporary Pause Message'}
                      </label>
                      <input
                        type="text"
                        value={editMaintMsg}
                        onChange={(e) => setEditMaintMsg(e.target.value)}
                        placeholder={DEFAULT_PAUSED_MESSAGE_AR}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={cancelEditService}
                        className="px-3 py-1.5 border border-slate-200 bg-white text-slate-700 rounded-lg text-xs font-semibold"
                      >
                        {isAr ? 'إلغاء' : 'Cancel'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveServiceIdentity(s)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{isAr ? 'حفظ التعديلات' : 'Save Changes'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Paused message preview + Min Order row */}
                <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500">
                      {isAr ? 'الحد الأدنى (ج.م):' : 'Min Order:'}
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={editingMin[s.service_key] ?? s.min_order_amount}
                      onChange={(e) =>
                        setEditingMin({ ...editingMin, [s.service_key]: Number(e.target.value) })
                      }
                      className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-xs tabular-nums bg-white"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleSaveMinOrder(s)}
                      className="px-2.5 py-1 bg-slate-900 text-white text-[11px] font-semibold rounded-lg hover:bg-slate-800"
                    >
                      {isAr ? 'حفظ' : 'Save'}
                    </button>
                  </div>
                  {!s.is_enabled && (
                    <p className="text-[11px] font-semibold text-rose-700 bg-rose-100/80 px-2.5 py-1 rounded-lg">
                      {s.maintenance_msg_ar || DEFAULT_PAUSED_MESSAGE_AR}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* El Manzala Geographic Zones */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5">
        <h3 className="text-base font-bold text-slate-900 mb-1">
          {isAr ? 'المناطق الجغرافية — مركز ومدينة المنزلة والقرى' : 'Operating Zones — El Manzala & Villages'}
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          {isAr
            ? 'حدد رسوم المناطق البعيدة لكل قرية في المنزلة وفعّل المناطق الجديدة عند التوسع.'
            : 'Configure remote area surcharges per village and activate new zones.'}
        </p>

        <form onSubmit={handleCreateZone} className="grid grid-cols-1 md:grid-cols-5 gap-3 mb-5 pb-5 border-b border-slate-200">
          <input
            type="text"
            placeholder={isAr ? 'اسم القرية أو المنطقة (مثال: قرية أولاد علم)' : 'Zone / Village Name'}
            value={newZone.name_ar}
            onChange={(e) => setNewZone({ ...newZone, name_ar: e.target.value })}
            className="md:col-span-2 px-3 py-2 border border-slate-200 rounded-lg text-sm"
          />
          <select
            value={newZone.zone_type}
            onChange={(e) => setNewZone({ ...newZone, zone_type: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white"
          >
            <option value="city_core">{isAr ? 'داخل المدينة' : 'City Core'}</option>
            <option value="village">{isAr ? 'قرية تابعة' : 'Village'}</option>
            <option value="neighbor_center">{isAr ? 'مركز مجاور' : 'Neighboring Center'}</option>
          </select>
          <input
            type="number"
            placeholder={isAr ? 'رسوم المنطقة البعيدة' : 'Remote Fee (EGP)'}
            value={newZone.remote_area_fee}
            onChange={(e) => setNewZone({ ...newZone, remote_area_fee: Number(e.target.value) })}
            className="px-3 py-2 border border-slate-200 rounded-lg text-sm tabular-nums"
          />
          <button
            type="submit"
            className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium rounded-lg whitespace-nowrap"
          >
            {isAr ? 'إضافة منطقة' : 'Add Zone'}
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 text-start font-medium">{isAr ? 'المنطقة / القرية' : 'Zone'}</th>
                <th className="py-2 text-start font-medium">{isAr ? 'التصنيف' : 'Type'}</th>
                <th className="py-2 text-start font-medium">{isAr ? 'رسوم المنطقة البعيدة (ج.م)' : 'Remote Fee (EGP)'}</th>
                <th className="py-2 text-start font-medium">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="py-2 text-end font-medium">{isAr ? 'تفعيل' : 'Toggle'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {zones.map((z) => (
                <tr key={z.id} className="hover:bg-slate-50">
                  <td className="py-2.5 font-medium text-slate-900">{isAr ? z.name_ar : z.name_en}</td>
                  <td className="py-2.5 text-xs text-slate-600">
                    {z.zone_type === 'city_core'
                      ? isAr
                        ? 'مدينة'
                        : 'City'
                      : z.zone_type === 'village'
                      ? isAr
                        ? 'قرية'
                        : 'Village'
                      : isAr
                      ? 'مركز مجاور'
                      : 'Neighbor'}
                  </td>
                  <td className="py-2.5">
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={editingZoneFee[z.id] ?? z.remote_area_fee}
                        onChange={(e) => setEditingZoneFee({ ...editingZoneFee, [z.id]: Number(e.target.value) })}
                        className="w-24 px-2 py-1 border border-slate-200 rounded text-xs tabular-nums"
                      />
                      <button
                        onClick={() => handleUpdateZone(z)}
                        className="px-2.5 py-1 bg-slate-900 text-white text-xs rounded hover:bg-slate-800 whitespace-nowrap"
                      >
                        {isAr ? 'حفظ' : 'Save'}
                      </button>
                    </div>
                  </td>
                  <td className="py-2.5 text-xs font-medium">
                    <span className={z.is_active ? 'text-teal-700' : 'text-slate-500'}>
                      {z.is_active ? (isAr ? 'مفعّلة' : 'Active') : isAr ? 'متوقفة' : 'Inactive'}
                    </span>
                  </td>
                  <td className="py-2.5 text-end">
                    <button
                      onClick={() => handleToggleZone(z)}
                      className="px-3 py-1 border border-slate-200 hover:bg-slate-100 rounded text-xs font-medium whitespace-nowrap"
                    >
                      {z.is_active ? (isAr ? 'إيقاف' : 'Pause') : isAr ? 'تفعيل' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
