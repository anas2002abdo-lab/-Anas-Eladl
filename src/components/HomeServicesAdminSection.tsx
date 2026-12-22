import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Eye,
  EyeOff,
  FileSignature,
  LayoutGrid,
  MessageCircle,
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

type SubTab = 'providers' | 'requests' | 'support' | 'categories' | 'catalog' | 'contract';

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
  arrived: { ar: 'وصل الفني', cls: 'bg-cyan-100 text-cyan-800' },
  rejected: { ar: 'رفضه الفني', cls: 'bg-rose-100 text-rose-800' },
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
  const [catalogSections, setCatalogSections] = useState<any[]>([]);
  const [catalogServices, setCatalogServices] = useState<any[]>([]);
  const [contractVersion, setContractVersion] = useState('');
  const [contractText, setContractText] = useState('');
  const [contractSaving, setContractSaving] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogSectionFilter, setCatalogSectionFilter] = useState('all');
  const [newSection, setNewSection] = useState({ name_ar: '', icon_key: 'handyman', sort_order: '' });
  const [newService, setNewService] = useState({
    name_ar: '',
    section_id: '',
    icon_key: 'handyman',
    sort_order: '',
    warranty_allowed: false,
  });
  const [sectionDrafts, setSectionDrafts] = useState<Record<string, { name_ar: string; icon_key: string; sort_order: string }>>({});
  const [serviceDrafts, setServiceDrafts] = useState<Record<string, { name_ar: string; icon_key: string; sort_order: string; section_id: string }>>({});

  const [supportThreads, setSupportThreads] = useState<any[]>([]);
  const [supportProviderId, setSupportProviderId] = useState('');
  const [supportMessages, setSupportMessages] = useState<any[]>([]);
  const [supportDraft, setSupportDraft] = useState('');
  const [supportSending, setSupportSending] = useState(false);
  const supportUnread = supportThreads.reduce((sum, t) => sum + Number(t.unread_count || 0), 0);

  const loadSupportThreads = async () => {
    try {
      const res = await api.getProviderSupportThreads();
      setSupportThreads(res.threads || []);
    } catch { /* older server without the channel yet */ }
  };
  const openSupportThread = async (providerId: string) => {
    setSupportProviderId(providerId);
    try {
      const res = await api.getProviderSupportMessages(providerId);
      setSupportMessages(res.messages || []);
      await loadSupportThreads();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر فتح محادثة الدعم');
    }
  };
  const sendSupportReply = async () => {
    if (!supportProviderId || !supportDraft.trim()) return;
    setSupportSending(true);
    try {
      await api.sendProviderSupportMessage(supportProviderId, supportDraft.trim());
      setSupportDraft('');
      await openSupportThread(supportProviderId);
      notify('تم إرسال الرد للصنايعي');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إرسال الرد');
    } finally {
      setSupportSending(false);
    }
  };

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
      // Catalog + contract load separately so provider review still works
      // even if those endpoints are not deployed yet.
      void loadSupportThreads();
      const [secRes, svcRes, contractRes] = await Promise.allSettled([
        api.getAdminHomeServicesCatalogSections(),
        api.getAdminHomeServicesCatalogServices(),
        api.getAdminHomeServicesContract(),
      ]);
      if (secRes.status === 'fulfilled') setCatalogSections(secRes.value.sections || []);
      if (svcRes.status === 'fulfilled') setCatalogServices(svcRes.value.services || []);
      if (contractRes.status === 'fulfilled') {
        const c: any = contractRes.value;
        setContractVersion(String(c.version ?? c.contract?.version ?? ''));
        setContractText(String(c.text ?? c.contract?.text ?? ''));
      }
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


  const sectionIdOfService = (svc: any) => String(svc.section_id ?? svc.category_id ?? '');
  const sectionNameOf = (id: string) =>
    catalogSections.find((x: any) => String(x.id) === id)?.name_ar || 'قسم غير معروف';
  const isTruthy = (v: any) => v === true || v === 1 || v === '1';

  const handleToggleSection = async (section: any) => {
    try {
      await api.updateAdminHomeServicesCatalogSection(section.id, { is_active: !section.is_active });
      notify(`تم ${!section.is_active ? 'إظهار' : 'إخفاء'} قسم «${section.name_ar}»`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث القسم');
    }
  };

  const handleSaveSection = async (section: any) => {
    const draft = sectionDrafts[section.id] || {
      name_ar: section.name_ar || '',
      icon_key: section.icon_key || 'handyman',
      sort_order: String(section.sort_order ?? ''),
    };
    if (!draft.name_ar.trim()) return notify('اسم القسم مطلوب');
    try {
      await api.updateAdminHomeServicesCatalogSection(section.id, {
        name_ar: draft.name_ar.trim(),
        icon_key: draft.icon_key.trim() || 'handyman',
        ...(draft.sort_order.trim() !== '' ? { sort_order: Number(draft.sort_order) } : {}),
      });
      notify(`تم حفظ قسم «${draft.name_ar.trim()}»`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ القسم');
    }
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSection.name_ar.trim()) return;
    try {
      await api.createAdminHomeServicesCatalogSection({
        name_ar: newSection.name_ar.trim(),
        icon_key: newSection.icon_key.trim() || 'handyman',
        ...(newSection.sort_order.trim() !== '' ? { sort_order: Number(newSection.sort_order) } : {}),
        is_active: true,
      });
      setNewSection({ name_ar: '', icon_key: 'handyman', sort_order: '' });
      notify('تمت إضافة القسم الجديد');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إضافة القسم');
    }
  };

  const handleToggleService = async (svc: any, field: 'is_active' | 'warranty_allowed') => {
    try {
      await api.updateAdminHomeServicesCatalogService(svc.id, { [field]: !isTruthy(svc[field]) });
      notify(
        field === 'is_active'
          ? `تم ${!isTruthy(svc.is_active) ? 'إظهار' : 'إخفاء'} خدمة «${svc.name_ar}»`
          : `تم ${!isTruthy(svc.warranty_allowed) ? 'تفعيل' : 'إيقاف'} الضمان على «${svc.name_ar}»`
      );
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحديث الخدمة');
    }
  };

  const handleSaveService = async (svc: any) => {
    const draft = serviceDrafts[svc.id] || {
      name_ar: svc.name_ar || '',
      icon_key: svc.icon_key || 'handyman',
      sort_order: String(svc.sort_order ?? ''),
      section_id: sectionIdOfService(svc),
    };
    if (!draft.name_ar.trim()) return notify('اسم الخدمة مطلوب');
    try {
      await api.updateAdminHomeServicesCatalogService(svc.id, {
        name_ar: draft.name_ar.trim(),
        icon_key: draft.icon_key.trim() || 'handyman',
        section_id: draft.section_id,
        category_id: draft.section_id,
        ...(draft.sort_order.trim() !== '' ? { sort_order: Number(draft.sort_order) } : {}),
      });
      notify(`تم حفظ خدمة «${draft.name_ar.trim()}»`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ الخدمة');
    }
  };

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    const sectionId = newService.section_id || String(catalogSections[0]?.id ?? '');
    if (!newService.name_ar.trim() || !sectionId) return notify('اكتب اسم الخدمة واختار قسمها');
    try {
      await api.createAdminHomeServicesCatalogService({
        name_ar: newService.name_ar.trim(),
        section_id: sectionId,
        category_id: sectionId,
        icon_key: newService.icon_key.trim() || 'handyman',
        ...(newService.sort_order.trim() !== '' ? { sort_order: Number(newService.sort_order) } : {}),
        is_active: true,
        warranty_allowed: newService.warranty_allowed,
      });
      setNewService({ name_ar: '', section_id: '', icon_key: 'handyman', sort_order: '', warranty_allowed: false });
      notify('تمت إضافة الخدمة الجديدة');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إضافة الخدمة');
    }
  };

  const handleSaveContract = async () => {
    if (!contractText.trim()) return notify('نص العقد لا يمكن أن يكون فارغًا');
    if (!window.confirm('حفظ العقد هيعمل نسخة جديدة تسري على اللي هيسجلوا بعد كده بس، والمسجلين الحاليين يفضلوا على نسختهم. متأكد؟')) return;
    setContractSaving(true);
    try {
      const res: any = await api.updateAdminHomeServicesContract(contractText);
      setContractVersion(String(res.version ?? res.contract?.version ?? contractVersion));
      if (res.text ?? res.contract?.text) setContractText(String(res.text ?? res.contract?.text));
      notify('تم حفظ نسخة العقد الجديدة — تسري على التسجيلات الجديدة فقط');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ العقد');
    } finally {
      setContractSaving(false);
    }
  };

  const filteredCatalogServices = catalogServices.filter((svc: any) => {
    if (catalogSectionFilter !== 'all' && sectionIdOfService(svc) !== catalogSectionFilter) return false;
    const q = catalogSearch.trim();
    if (!q) return true;
    return String(svc.name_ar || '').includes(q) || sectionNameOf(sectionIdOfService(svc)).includes(q);
  });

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
            { id: 'catalog', label: `أقسام وخدمات الـ135 (${catalogServices.length})`, icon: LayoutGrid },
            { id: 'support', label: `دعم الصنايعية${supportUnread ? ` (${supportUnread} جديد)` : ''}`, icon: MessageCircle },
            { id: 'contract', label: 'عقد مقدم الخدمة', icon: FileSignature },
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

                    {(p.provider_mode || p.warranty_days != null || p.contract_version ||
                      (Array.isArray(p.services) && p.services.length > 0) ||
                      (Array.isArray(p.service_names) && p.service_names.length > 0)) && (
                      <div className="text-xs text-slate-600 space-y-1 bg-teal-50/60 border border-teal-100 rounded-lg p-2">
                        <div>
                          النوع: <b>{p.provider_mode === 'fixed' ? 'ثابت (ورشة/محل)' : 'متنقل'}</b>
                          {p.warranty_days != null && <> · الضمان: <b>{p.warranty_days} يوم</b></>}
                          {p.contract_version && <> · نسخة العقد الموافق عليها: <b>{p.contract_version}</b></>}
                        </div>
                        {((p.services || p.service_names || []) as any[]).length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {((p.services || p.service_names) as any[]).map((svc: any, i: number) => (
                              <span key={i} className="px-2 py-0.5 bg-white border border-teal-200 rounded text-[11px] text-teal-800">
                                {typeof svc === 'string' ? svc : svc.name_ar || svc.id}
                              </span>
                            ))}
                          </div>
                        )}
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

      {/* TAB: PROVIDER SUPPORT CHANNEL (admin <-> craftsman) */}
      {subTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2">
            <div className="font-black text-sm text-slate-900">محادثات الصنايعية مع الإدارة</div>
            {supportThreads.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center">لسة مفيش رسايل دعم من الصنايعية</div>
            ) : supportThreads.map((t) => (
              <button
                key={t.provider_id}
                type="button"
                onClick={() => void openSupportThread(t.provider_id)}
                className={`w-full text-right rounded-xl border p-3 cursor-pointer ${
                  supportProviderId === t.provider_id
                    ? 'border-teal-500 bg-teal-50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-slate-900">{t.display_name_ar || t.full_name}</span>
                  {Number(t.unread_count || 0) > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black">
                      {t.unread_count} جديد
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">
                  {t.last_sender_role === 'admin' ? 'الإدارة: ' : ''}{t.last_body || ''}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">{t.phone} · {t.last_at || ''}</div>
              </button>
            ))}
          </div>
          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-4 flex flex-col" style={{ minHeight: 420 }}>
            {!supportProviderId ? (
              <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                اختار صنايعي من القائمة عشان تشوف محادثته وترد عليه
              </div>
            ) : (
              <>
                <div className="flex-1 space-y-2 overflow-y-auto pb-3">
                  {supportMessages.map((m) => (
                    <div key={m.id} className={`flex ${m.sender_role === 'admin' ? 'justify-start' : 'justify-end'}`}>
                      <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                        m.sender_role === 'admin' ? 'bg-slate-900 text-white' : 'bg-teal-50 border border-teal-100 text-slate-800'
                      }`}>
                        <div className="font-black text-[10px] opacity-70 mb-0.5">{m.sender_name}</div>
                        {m.body}
                        <div className="text-[9px] opacity-60 mt-1">{m.created_at}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2 pt-2 border-t border-slate-100">
                  <input
                    value={supportDraft}
                    onChange={(e) => setSupportDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void sendSupportReply(); }}
                    placeholder="اكتب رد الإدارة للصنايعي..."
                    className="flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={supportSending || !supportDraft.trim()}
                    onClick={() => void sendSupportReply()}
                    className="px-4 py-2.5 rounded-xl bg-teal-600 text-white text-xs font-black disabled:opacity-50 cursor-pointer"
                  >
                    إرسال
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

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

      {/* TAB 4: CATALOG SECTIONS + 135 SERVICES */}
      {subTab === 'catalog' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-900">أقسام الخدمات ({catalogSections.length})</h3>
            {catalogSections.length === 0 ? (
              <div className="text-xs text-slate-500">لا توجد أقسام محملة بعد — دوس «تحديث» فوق.</div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {catalogSections.map((section) => {
                  const draft = sectionDrafts[section.id] || {
                    name_ar: section.name_ar || '',
                    icon_key: section.icon_key || 'handyman',
                    sort_order: String(section.sort_order ?? ''),
                  };
                  const setDraft = (patch: Partial<typeof draft>) =>
                    setSectionDrafts({ ...sectionDrafts, [section.id]: { ...draft, ...patch } });
                  const count = catalogServices.filter((x) => sectionIdOfService(x) === String(section.id)).length;
                  return (
                    <div key={section.id} className="p-3 rounded-xl border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-500">{count} خدمة</span>
                        <button
                          type="button"
                          onClick={() => void handleToggleSection(section)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                            section.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {section.is_active ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          {section.is_active ? 'ظاهر' : 'مخفي'}
                        </button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                        <input value={draft.name_ar} onChange={(e) => setDraft({ name_ar: e.target.value })}
                          placeholder="اسم القسم" className="md:col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
                        <input value={draft.icon_key} onChange={(e) => setDraft({ icon_key: e.target.value })}
                          placeholder="icon_key" dir="ltr" className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
                        <input value={draft.sort_order} onChange={(e) => setDraft({ sort_order: e.target.value })}
                          placeholder="الترتيب" type="number" className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
                      </div>
                      <button type="button" onClick={() => void handleSaveSection(section)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">
                        حفظ القسم
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <form onSubmit={handleCreateSection} className="grid grid-cols-1 md:grid-cols-4 gap-2 pt-3 border-t border-slate-100">
              <input value={newSection.name_ar} onChange={(e) => setNewSection({ ...newSection, name_ar: e.target.value })}
                placeholder="اسم قسم جديد" className="md:col-span-2 px-3 py-2 text-xs rounded-xl border border-slate-300" />
              <input value={newSection.icon_key} onChange={(e) => setNewSection({ ...newSection, icon_key: e.target.value })}
                placeholder="icon_key" dir="ltr" className="px-3 py-2 text-xs rounded-xl border border-slate-300" />
              <div className="flex gap-2">
                <input value={newSection.sort_order} onChange={(e) => setNewSection({ ...newSection, sort_order: e.target.value })}
                  placeholder="الترتيب" type="number" className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300" />
                <button type="submit" className="shrink-0 px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer">
                  <Plus className="w-4 h-4" /> إضافة قسم
                </button>
              </div>
            </form>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">
                الخدمات ({filteredCatalogServices.length} من {catalogServices.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <input value={catalogSearch} onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="ابحث في الخدمات…" className="px-3 py-1.5 text-xs rounded-lg border border-slate-300" />
                <select value={catalogSectionFilter} onChange={(e) => setCatalogSectionFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white">
                  <option value="all">كل الأقسام</option>
                  {catalogSections.map((section) => (
                    <option key={section.id} value={String(section.id)}>{section.name_ar}</option>
                  ))}
                </select>
              </div>
            </div>
            {filteredCatalogServices.length === 0 ? (
              <div className="text-xs text-slate-500">لا توجد خدمات مطابقة.</div>
            ) : (
              <div className="space-y-2 max-h-[560px] overflow-y-auto pe-1">
                {filteredCatalogServices.map((svc) => {
                  const draft = serviceDrafts[svc.id] || {
                    name_ar: svc.name_ar || '',
                    icon_key: svc.icon_key || 'handyman',
                    sort_order: String(svc.sort_order ?? ''),
                    section_id: sectionIdOfService(svc),
                  };
                  const setDraft = (patch: Partial<typeof draft>) =>
                    setServiceDrafts({ ...serviceDrafts, [svc.id]: { ...draft, ...patch } });
                  return (
                    <div key={svc.id} className="p-3 rounded-xl border border-slate-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-teal-700">{sectionNameOf(sectionIdOfService(svc))}</span>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => void handleToggleService(svc, 'is_active')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                              isTruthy(svc.is_active) ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                            }`}>
                            {isTruthy(svc.is_active) ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            {isTruthy(svc.is_active) ? 'ظاهرة' : 'مخفية'}
                          </button>
                          <button type="button" onClick={() => void handleToggleService(svc, 'warranty_allowed')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                              isTruthy(svc.warranty_allowed) ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-500'
                            }`}>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            {isTruthy(svc.warranty_allowed) ? 'الضمان متاح' : 'الضمان مقفول'}
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
                        <input value={draft.name_ar} onChange={(e) => setDraft({ name_ar: e.target.value })}
                          placeholder="اسم الخدمة" className="md:col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
                        <select value={draft.section_id} onChange={(e) => setDraft({ section_id: e.target.value })}
                          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white">
                          {catalogSections.map((section) => (
                            <option key={section.id} value={String(section.id)}>{section.name_ar}</option>
                          ))}
                        </select>
                        <input value={draft.icon_key} onChange={(e) => setDraft({ icon_key: e.target.value })}
                          placeholder="icon_key" dir="ltr" className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
                        <input value={draft.sort_order} onChange={(e) => setDraft({ sort_order: e.target.value })}
                          placeholder="الترتيب" type="number" className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300" />
                      </div>
                      <button type="button" onClick={() => void handleSaveService(svc)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">
                        حفظ الخدمة
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <form onSubmit={handleCreateService} className="grid grid-cols-1 md:grid-cols-6 gap-2 pt-3 border-t border-slate-100 items-center">
              <input value={newService.name_ar} onChange={(e) => setNewService({ ...newService, name_ar: e.target.value })}
                placeholder="اسم خدمة جديدة" className="md:col-span-2 px-3 py-2 text-xs rounded-xl border border-slate-300" />
              <select value={newService.section_id || String(catalogSections[0]?.id ?? '')}
                onChange={(e) => setNewService({ ...newService, section_id: e.target.value })}
                className="px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white">
                {catalogSections.map((section) => (
                  <option key={section.id} value={String(section.id)}>{section.name_ar}</option>
                ))}
              </select>
              <input value={newService.icon_key} onChange={(e) => setNewService({ ...newService, icon_key: e.target.value })}
                placeholder="icon_key" dir="ltr" className="px-3 py-2 text-xs rounded-xl border border-slate-300" />
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <input type="checkbox" checked={newService.warranty_allowed}
                  onChange={(e) => setNewService({ ...newService, warranty_allowed: e.target.checked })} />
                الضمان متاح
              </label>
              <button type="submit" className="px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer">
                <Plus className="w-4 h-4" /> إضافة خدمة
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 5: PROVIDER CONTRACT */}
      {subTab === 'contract' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <FileSignature className="w-4 h-4 text-teal-600" /> عقد مقدم الخدمة
            </h3>
            {contractVersion && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 text-[11px] font-bold">
                النسخة الحالية: {contractVersion}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            ده النص اللي بيقرأه الصنايعي ويوافق عليه كإمضاء إلكتروني قبل ما يسجل. أي تعديل هنا بيعمل
            نسخة جديدة تسري على اللي هيسجلوا بعد كده بس، والمسجلين الحاليين يفضلوا ملزمين بالنسخة اللي وافقوا عليها.
          </p>
          <textarea
            value={contractText}
            onChange={(e) => setContractText(e.target.value)}
            rows={18}
            placeholder="نص العقد…"
            className="w-full px-3 py-2.5 text-sm leading-relaxed rounded-xl border border-slate-300"
          />
          <button
            type="button"
            disabled={contractSaving}
            onClick={() => void handleSaveContract()}
            className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
          >
            {contractSaving ? 'جاري الحفظ…' : 'حفظ كنسخة عقد جديدة'}
          </button>
        </div>
      )}
    </div>
  );
}
