import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  UserCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { Language } from '../shared/types.ts';

interface Props {
  lang: Language;
  notify: (msg: string) => void;
}

type SubTab = 'providers' | 'requests' | 'categories';

const PROVIDER_STATUS_META: Record<string, { ar: string; cls: string }> = {
  pending_review: { ar: 'بانتظار موافقة الإدارة', cls: 'bg-amber-100 text-amber-800' },
  approved: { ar: 'معتمد وظاهر للعملاء', cls: 'bg-emerald-100 text-emerald-800' },
  rejected: { ar: 'مرفوض', cls: 'bg-rose-100 text-rose-800' },
  suspended: { ar: 'موقوف مؤقتًا', cls: 'bg-slate-200 text-slate-700' },
};

const REQUEST_STATUS_META: Record<string, { ar: string; cls: string }> = {
  pending: { ar: 'بانتظار الإسناد', cls: 'bg-amber-100 text-amber-800' },
  assigned: { ar: 'تم الإسناد لفني', cls: 'bg-sky-100 text-sky-800' },
  accepted: { ar: 'وافق الفني', cls: 'bg-indigo-100 text-indigo-800' },
  on_the_way: { ar: 'الفني في الطريق', cls: 'bg-purple-100 text-purple-800' },
  in_progress: { ar: 'جاري التنفيذ', cls: 'bg-teal-100 text-teal-800' },
  completed: { ar: 'مكتمل', cls: 'bg-emerald-100 text-emerald-800' },
  cancelled: { ar: 'ملغي', cls: 'bg-rose-100 text-rose-800' },
};

export function HomeServicesAdminSection({ lang, notify }: Props) {
  const isAr = lang === 'ar';
  const [subTab, setSubTab] = useState<SubTab>('providers');
  const [loading, setLoading] = useState(true);

  const [categories, setCategories] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);

  const [providerStatusFilter, setProviderStatusFilter] = useState('all');
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [requestStatusFilter, setRequestStatusFilter] = useState('all');

  const [newCategory, setNewCategory] = useState({
    name_ar: '',
    name_en: '',
    icon_key: 'handyman',
    description_ar: '',
  });

  const loadAll = async () => {
    setLoading(true);
    try {
      const [catRes, provRes, reqRes] = await Promise.all([
        api.getAdminHomeServiceCategories(),
        api.getAdminServiceProviders(),
        api.getHomeServiceRequests(),
      ]);
      setCategories(catRes.categories || []);
      setProviders(provRes.providers || []);
      setRequests(reqRes.requests || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحميل بيانات اطلبها خدمات');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategory.name_ar.trim()) return;
    try {
      await api.createAdminHomeServiceCategory(newCategory);
      setNewCategory({ name_ar: '', name_en: '', icon_key: 'handyman', description_ar: '' });
      notify('تمت إضافة التخصص الجديد بنجاح وظهر الآن في تطبيقي العميل والتاجر');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إضافة التخصص');
    }
  };

  const handleToggleCategory = async (cat: any) => {
    try {
      await api.updateAdminHomeServiceCategory(cat.id, { is_active: !cat.is_active });
      notify(`تم ${!cat.is_active ? 'تفعيل' : 'إيقاف'} تخصص ${cat.name_ar}`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث التخصص');
    }
  };

  const handleReviewProvider = async (
    prov: any,
    approvalStatus: 'approved' | 'rejected' | 'suspended' | 'pending_review'
  ) => {
    const reason = (rejectionReasons[prov.id] || '').trim();
    if (approvalStatus === 'rejected' && !reason) {
      notify('يرجى كتابة سبب الرفض أولًا');
      return;
    }
    try {
      await api.reviewAdminServiceProvider(prov.id, {
        approval_status: approvalStatus,
        rejection_reason: approvalStatus === 'rejected' ? reason : undefined,
      });
      notify(
        approvalStatus === 'approved'
          ? `تم اعتماد «${prov.display_name_ar}» وأصبح ظاهرًا للعملاء الآن`
          : `تم تحديث حالة «${prov.display_name_ar}»`
      );
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث حالة مقدم الخدمة');
    }
  };

  const handleAssignRequest = async (reqRow: any, providerId: string, status?: string) => {
    try {
      await api.assignHomeServiceRequest(reqRow.id, {
        provider_id: providerId,
        ...(status ? { status } : {}),
      });
      notify(`تم تحديث إسناد الطلب #${reqRow.request_number}`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إسناد الطلب');
    }
  };

  const pendingProvidersCount = providers.filter((p) => p.approval_status === 'pending_review').length;
  const approvedProviders = providers.filter((p) => p.approval_status === 'approved');
  const filteredProviders = providers.filter(
    (p) => providerStatusFilter === 'all' || p.approval_status === providerStatusFilter
  );
  const filteredRequests = requests.filter(
    (r) => requestStatusFilter === 'all' || r.status === requestStatusFilter
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <Wrench className="w-5 h-5 text-teal-600" />
            {isAr ? 'إدارة «اطلبها خدمات» ومقدمي الخدمات والصنايعية' : 'Otlobha Home Services & Providers'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isAr
              ? 'مراجعة واعتماد حسابات الصنايعية، إدارة التخصصات، وإسناد ومتابعة طلبات العملاء'
              : 'Review providers, manage specialties, and assign customer service requests'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          تحديث
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-[11px] text-slate-500">التخصصات المتاحة</div>
          <div className="text-xl font-black text-slate-900 mt-1">{categories.length}</div>
        </div>
        <div className="bg-white rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
          <div className="text-[11px] text-amber-800 font-bold">صنايعية بانتظار الموافقة</div>
          <div className="text-xl font-black text-amber-700 mt-1">{pendingProvidersCount}</div>
        </div>
        <div className="bg-white rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
          <div className="text-[11px] text-emerald-800 font-bold">مقدمو خدمات معتمدون</div>
          <div className="text-xl font-black text-emerald-700 mt-1">{approvedProviders.length}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-[11px] text-slate-500">إجمالي طلبات الخدمات</div>
          <div className="text-xl font-black text-slate-900 mt-1">{requests.length}</div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {(
          [
            { id: 'providers', label: `مقدمو الخدمات والصنايعية (${providers.length})`, icon: UserCheck },
            { id: 'requests', label: `طلبات «اطلبها خدمات» (${requests.length})`, icon: ClipboardList },
            { id: 'categories', label: `التخصصات (${categories.length})`, icon: Wrench },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                active ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: SERVICE PROVIDERS REVIEW */}
      {subTab === 'providers' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'all', label: 'الكل' },
              { id: 'pending_review', label: `بانتظار الموافقة (${pendingProvidersCount})` },
              { id: 'approved', label: 'معتمدون' },
              { id: 'rejected', label: 'مرفوضون' },
              { id: 'suspended', label: 'موقوفون' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setProviderStatusFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  providerStatusFilter === f.id
                    ? 'bg-teal-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredProviders.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500">
              لا يوجد مقدمو خدمات في هذا التصنيف حاليًا
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredProviders.map((p) => {
                const stMeta = PROVIDER_STATUS_META[p.approval_status] || {
                  ar: p.approval_status,
                  cls: 'bg-slate-100 text-slate-700',
                };
                return (
                  <div key={p.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-black text-sm text-slate-900">{p.display_name_ar}</div>
                        <div className="text-xs text-slate-500">
                          {p.full_name} · {p.phone} {p.email ? `· ${p.email}` : ''}
                        </div>
                        <div className="text-[11px] font-bold text-teal-700 mt-0.5">
                          {p.category_name_ar} · {p.zone_name} · المعاينة: {p.inspection_fee} ج.م
                        </div>
                      </div>
                      <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${stMeta.cls}`}>
                        {stMeta.ar}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 space-y-1">
                      <div>أوقات العمل: <span className="font-semibold text-slate-800">{p.working_hours}</span></div>
                      {p.address && <div>العنوان: {p.address}</div>}
                      {p.pricing_notes && <div>الأسعار الاسترشادية: {p.pricing_notes}</div>}
                      {p.bio && <div className="bg-slate-50 p-2 rounded-lg">{p.bio}</div>}
                      {Array.isArray(p.specialties) && p.specialties.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {p.specialties.map((s: string, i: number) => (
                            <span key={i} className="px-2 py-0.5 bg-slate-100 rounded text-[11px] text-slate-700">
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {(p.national_id_photo_url || (Array.isArray(p.portfolio_photos) && p.portfolio_photos.length > 0)) && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {p.national_id_photo_url && (
                          <a href={p.national_id_photo_url} target="_blank" rel="noreferrer" className="text-center">
                            <img
                              src={p.national_id_photo_url}
                              alt="البطاقة"
                              referrerPolicy="no-referrer"
                              className="w-16 h-14 object-cover rounded-lg border border-amber-300"
                            />
                            <div className="text-[10px] text-amber-700 font-bold">البطاقة</div>
                          </a>
                        )}
                        {(p.portfolio_photos || []).map((url: string, idx: number) => (
                          <a key={idx} href={url} target="_blank" rel="noreferrer">
                            <img
                              src={url}
                              alt={`عمل ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-16 h-14 object-cover rounded-lg border border-slate-200"
                            />
                          </a>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-3 text-[11px] text-slate-500 border-t border-slate-100 pt-2">
                      <span className="flex items-center gap-1"><Star className="w-3.5 h-3.5 text-amber-500" /> {p.rating_avg} ({p.rating_count})</span>
                      <span>خدمات مكتملة: {p.completed_jobs_count}</span>
                      <span>كود: {p.tracking_code}</span>
                    </div>

                    <div className="space-y-2 pt-1">
                      <input
                        value={rejectionReasons[p.id] || ''}
                        onChange={(e) => setRejectionReasons({ ...rejectionReasons, [p.id]: e.target.value })}
                        placeholder="سبب الرفض أو ملاحظة إدارية (مطلوب عند الرفض)..."
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200"
                      />
                      <div className="flex flex-wrap gap-2">
                        {p.approval_status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleReviewProvider(p, 'approved')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> اعتماد وتفعيل للعملاء
                          </button>
                        )}
                        {p.approval_status !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleReviewProvider(p, 'rejected')}
                            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" /> رفض
                          </button>
                        )}
                        {p.approval_status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleReviewProvider(p, 'suspended')}
                            className="px-3 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" /> إيقاف مؤقت
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: HOME SERVICE REQUESTS */}
      {subTab === 'requests' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {['all', 'pending', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setRequestStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  requestStatusFilter === st
                    ? 'bg-teal-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                {st === 'all' ? 'الكل' : REQUEST_STATUS_META[st]?.ar || st}
              </button>
            ))}
          </div>

          {filteredRequests.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500">
              لا توجد طلبات خدمات في هذا التصنيف حاليًا
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRequests.map((r) => {
                const stMeta = REQUEST_STATUS_META[r.status] || { ar: r.status, cls: 'bg-slate-100 text-slate-700' };
                const matchingProviders = approvedProviders.filter(
                  (p) => p.category_id === r.category_id || approvedProviders.length <= 20
                );
                return (
                  <div key={r.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-black text-sm text-slate-900">
                          {r.request_number} — {r.category_name_ar}
                        </div>
                        <div className="text-xs text-slate-500">
                          العميل: {r.customer_name} ({r.customer_phone}) · الموعد: {r.preferred_time}
                        </div>
                      </div>
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-bold ${stMeta.cls}`}>{stMeta.ar}</span>
                    </div>

                    <div className="text-xs text-slate-700">{r.description}</div>
                    <div className="text-xs text-slate-500">العنوان: {r.address}</div>

                    {Array.isArray(r.photos) && r.photos.length > 0 && (
                      <div className="flex gap-2">
                        {r.photos.map((url: string, idx: number) => (
                          <a key={idx} href={url} target="_blank" rel="noreferrer">
                            <img
                              src={url}
                              alt="صورة المشكلة"
                              referrerPolicy="no-referrer"
                              className="w-16 h-14 object-cover rounded-lg border border-slate-200"
                            />
                          </a>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                      <select
                        value={r.provider_id || ''}
                        onChange={(e) => void handleAssignRequest(r, e.target.value)}
                        className="px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                      >
                        <option value="">— اختر صنايعي / مقدم خدمة معتمد —</option>
                        {matchingProviders.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.display_name_ar} ({p.category_name_ar} · {p.zone_name})
                          </option>
                        ))}
                      </select>

                      <select
                        value={r.status}
                        onChange={(e) => void handleAssignRequest(r, r.provider_id || '', e.target.value)}
                        className="px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                      >
                        {Object.entries(REQUEST_STATUS_META).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v.ar}
                          </option>
                        ))}
                      </select>

                      <div className="text-xs flex items-center justify-end gap-2 text-slate-600">
                        {r.completion_otp && <span className="font-mono bg-amber-50 px-2 py-1 rounded">OTP: {r.completion_otp}</span>}
                        {r.final_price != null && <span className="font-bold text-teal-700">{r.final_price} ج.م</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SPECIALTIES / CATEGORIES MANAGEMENT */}
      {subTab === 'categories' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
          <h3 className="text-sm font-black text-slate-900">التخصصات المتاحة في «اطلبها خدمات»</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {categories.map((cat) => (
              <div key={cat.id} className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-sm text-slate-900">{cat.name_ar}</div>
                  <button
                    type="button"
                    onClick={() => void handleToggleCategory(cat)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      cat.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {cat.is_active ? 'مفعّل' : 'موقوف'}
                  </button>
                </div>
                <div className="text-[11px] text-slate-500">{cat.description_ar}</div>
                <div className="text-[11px] text-teal-700 font-semibold pt-1">
                  معتمدون: {cat.approved_providers} / {cat.total_providers} · الطلبات: {cat.total_requests}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleCreateCategory} className="grid grid-cols-1 md:grid-cols-5 gap-2 pt-3 border-t border-slate-100">
            <input
              value={newCategory.name_ar}
              onChange={(e) => setNewCategory({ ...newCategory, name_ar: e.target.value })}
              placeholder="اسم التخصص الجديد (مثال: الألوميتال)"
              className="px-3 py-2 text-xs rounded-xl border border-slate-300"
            />
            <input
              value={newCategory.name_en}
              onChange={(e) => setNewCategory({ ...newCategory, name_en: e.target.value })}
              placeholder="الاسم بالإنجليزية (اختياري)"
              className="px-3 py-2 text-xs rounded-xl border border-slate-300"
            />
            <select
              value={newCategory.icon_key}
              onChange={(e) => setNewCategory({ ...newCategory, icon_key: e.target.value })}
              className="px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
            >
              <option value="handyman">أيقونة صيانة عامة</option>
              <option value="plumbing">أيقونة سباكة</option>
              <option value="electrical_services">أيقونة كهرباء</option>
              <option value="carpenter">أيقونة نجارة</option>
              <option value="ac_unit">أيقونة تكييف</option>
              <option value="kitchen">أيقونة أجهزة</option>
              <option value="format_paint">أيقونة نقاشة</option>
              <option value="cleaning_services">أيقونة تنظيف</option>
            </select>
            <input
              value={newCategory.description_ar}
              onChange={(e) => setNewCategory({ ...newCategory, description_ar: e.target.value })}
              placeholder="وصف مختصر للتخصص"
              className="px-3 py-2 text-xs rounded-xl border border-slate-300"
            />
            <button
              type="submit"
              className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> إضافة تخصص
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
