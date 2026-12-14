import React, { useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  CheckCircle2,
  Edit3,
  Gift,
  KeyRound,
  Megaphone,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  XCircle,
  Clock,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { CategoryRecord, Language, MerchantRecord } from '../shared/types.ts';

interface Props {
  lang: Language;
  merchants: MerchantRecord[];
  categories: CategoryRecord[];
  onNotify: (msg: string) => void;
}

type AdminRewardsTab = 'analytics' | 'settings' | 'boxes' | 'prizes' | 'campaigns' | 'customers';

const AUDIENCE_OPTIONS = [
  { value: 'all', label: 'جميع العملاء' },
  { value: 'new', label: 'عملاء جدد (أول طلبات)' },
  { value: 'active', label: 'عملاء نشطون' },
  { value: 'vip', label: 'عملاء VIP (طلبات متكررة)' },
  { value: 'inactive', label: 'عملاء عائدون بعد انقطاع' },
];

const BOX_THEMES = [
  { value: 'royal_crimson', label: 'صندوق اطلبها الملكي (قرمزي وذهبي)' },
  { value: 'golden_vault', label: 'الخزنة الذهبية الفاخرة' },
  { value: 'ramadan_crescent', label: 'صندوق رمضان والمناسبات' },
  { value: 'eid_spark', label: 'صندوق احتفالات العيد' },
];

const CAMPAIGN_TYPES = [
  { value: 'launch', label: 'حملة افتتاح / إطلاق' },
  { value: 'first_1000', label: 'أول 1000 عميل' },
  { value: 'weekend', label: 'حملة نهاية الأسبوع' },
  { value: 'ramadan', label: 'حملة رمضان' },
  { value: 'eid', label: 'حملة العيد' },
  { value: 'vip', label: 'حملة عملاء VIP' },
  { value: 'winback', label: 'استرجاع العملاء المتوقفين' },
  { value: 'general', label: 'حملة تسويقية عامة' },
];

export const AdminRewardsSection: React.FC<Props> = ({ lang, merchants, categories, onNotify }) => {
  const isAr = lang === 'ar';
  const [tab, setTab] = useState<AdminRewardsTab>('analytics');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [overview, setOverview] = useState<any | null>(null);

  // Settings form state
  const [settingsForm, setSettingsForm] = useState<any>({
    is_enabled: true,
    system_name_ar: 'افتحها من اطلبها',
    system_name_en: 'Open It by Otlobha',
    description_ar: '',
    hero_image_url: '',
    chest_default_image_url: '',
    primary_color: '#A92224',
    accent_color: '#D97706',
    show_on_home: true,
    notifications_enabled: true,
    sound_effects_enabled: true,
    animations_enabled: true,
    starts_at: '',
    ends_at: '',
    keys_per_completed_order: 1,
    bonus_order_threshold: 200,
    bonus_keys_on_threshold: 1,
    max_keys_per_customer: 100,
  });

  // Box form state
  const [editingBoxId, setEditingBoxId] = useState<string | null>(null);
  const [boxForm, setBoxForm] = useState<any>({
    name_ar: '',
    description_ar: '',
    design_theme: 'royal_crimson',
    image_url: '',
    campaign_id: '',
    required_keys: 3,
    max_opens_per_customer: 0,
    eligibility_min_orders: 0,
    target_audience: 'all',
    starts_at: '',
    ends_at: '',
    is_active: true,
    prize_ids: [] as string[],
  });

  // Prize form state (supports all 18 types)
  const [editingPrizeId, setEditingPrizeId] = useState<string | null>(null);
  const [prizeForm, setPrizeForm] = useState<any>({
    name_ar: '',
    description_ar: '',
    image_url: '',
    reward_type: 'fixed_discount',
    value_type: 'fixed',
    discount_value: 20,
    max_discount_cap: 0,
    merchant_id: '',
    category_id: '',
    product_id: '',
    gift_item_name_ar: '',
    upgrade_label_ar: '',
    campaign_id: '',
    total_quantity: 0,
    budget_limit: 0,
    min_order_amount: 0,
    validity_days: 14,
    valid_from: '',
    valid_until: '',
    max_uses_per_customer: 1,
    allow_stacking_with_coupons: false,
    target_audience: 'all',
    auto_apply: false,
    requires_admin_approval: false,
    terms_ar: '',
    weight: 20,
    is_active: true,
    box_ids: [] as string[],
  });

  // Campaign form state
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [campaignForm, setCampaignForm] = useState<any>({
    title_ar: '',
    code: '',
    description_ar: '',
    campaign_type: 'general',
    image_url: '',
    is_active: true,
    starts_at: '',
    ends_at: '',
    budget_limit: 5000,
    bonus_keys_per_order: 0,
    min_order_for_bonus_keys: 0,
    target_audience: 'all',
    target_min_orders: 0,
    max_participants: 0,
  });

  // Customers & Direct Grant state
  const [customerSearch, setCustomerSearch] = useState('');
  const [customersList, setCustomersList] = useState<any[]>([]);
  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState<any | null>(null);
  const [grantForm, setGrantForm] = useState({ customer_id: '', keys: 0, prize_id: '', note_ar: 'هدية خاصة من إدارة اطلبها' });

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await api.getAdminRewardsOverview();
      setOverview(res);
      if (res.settings) {
        setSettingsForm({
          is_enabled: Boolean(res.settings.is_enabled),
          system_name_ar: res.settings.system_name_ar || 'افتحها من اطلبها',
          system_name_en: res.settings.system_name_en || 'Open It by Otlobha',
          description_ar: res.settings.description_ar || '',
          hero_image_url: res.settings.hero_image_url || '',
          chest_default_image_url: res.settings.chest_default_image_url || '',
          primary_color: res.settings.primary_color || '#A92224',
          accent_color: res.settings.accent_color || '#D97706',
          show_on_home: Boolean(res.settings.show_on_home),
          notifications_enabled: Boolean(res.settings.notifications_enabled),
          sound_effects_enabled: Boolean(res.settings.sound_effects_enabled),
          animations_enabled: Boolean(res.settings.animations_enabled),
          starts_at: res.settings.starts_at || '',
          ends_at: res.settings.ends_at || '',
          keys_per_completed_order: Number(res.settings.keys_per_completed_order ?? 1),
          bonus_order_threshold: Number(res.settings.bonus_order_threshold ?? 200),
          bonus_keys_on_threshold: Number(res.settings.bonus_keys_on_threshold ?? 1),
          max_keys_per_customer: Number(res.settings.max_keys_per_customer ?? 100),
        });
      }
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تحميل لوحة إدارة المكافآت');
    } finally {
      setLoading(false);
    }
  };

  const loadCustomers = async (q = customerSearch) => {
    try {
      const res = await api.searchAdminRewardCustomers(q);
      setCustomersList(res.customers || []);
    } catch (err: any) {
      onNotify(err?.message || 'تعذر البحث عن العملاء');
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    if (tab === 'customers') {
      void loadCustomers(customerSearch);
    }
  }, [tab]);

  const handleToggleMasterKillSwitch = async () => {
    const nextEnabled = !settingsForm.is_enabled;
    setSaving(true);
    try {
      await api.updateAdminRewardsSettings({ ...settingsForm, is_enabled: nextEnabled });
      setSettingsForm((prev: any) => ({ ...prev, is_enabled: nextEnabled }));
      await loadOverview();
      onNotify(
        nextEnabled
          ? 'تم تشغيل نظام «افتحها من اطلبها» بنجاح — ظهر للعملاء فورًا بكل البيانات المحفوظة'
          : 'تم إيقاف نظام المكافآت مؤقتًا — تم إخفاؤه بالكامل من واجهات العملاء مع حفظ كافة البيانات'
      );
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تحديث حالة النظام');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateAdminRewardsSettings(settingsForm);
      await loadOverview();
      onNotify('تم حفظ إعدادات نظام المكافآت وقواعد المفاتيح بنجاح');
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الإعدادات');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBox = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!boxForm.name_ar.trim()) {
      onNotify('يرجى إدخال اسم الصندوق');
      return;
    }
    setSaving(true);
    try {
      if (editingBoxId) {
        await api.updateAdminRewardBox(editingBoxId, boxForm);
        onNotify('تم تحديث الصندوق بنجاح');
      } else {
        await api.createAdminRewardBox(boxForm);
        onNotify('تم إنشاء الصندوق الجديد بنجاح');
      }
      setEditingBoxId(null);
      setBoxForm({
        name_ar: '',
        description_ar: '',
        design_theme: 'royal_crimson',
        image_url: '',
        campaign_id: '',
        required_keys: 3,
        max_opens_per_customer: 0,
        eligibility_min_orders: 0,
        target_audience: 'all',
        starts_at: '',
        ends_at: '',
        is_active: true,
        prize_ids: [],
      });
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الصندوق');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBox = async (id: string) => {
    setSaving(true);
    try {
      await api.deleteAdminRewardBox(id);
      await loadOverview();
      onNotify('تم حذف الصندوق غير المستخدم');
    } catch (err: any) {
      onNotify(err?.message || 'لا يمكن حذف صندوق تم استخدامه مسبقًا');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePrize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prizeForm.name_ar.trim()) {
      onNotify('يرجى إدخال اسم الجائزة');
      return;
    }
    setSaving(true);
    try {
      if (editingPrizeId) {
        await api.updateAdminRewardPrize(editingPrizeId, prizeForm);
        onNotify('تم تحديث الجائزة بنجاح');
      } else {
        await api.createAdminRewardPrize(prizeForm);
        onNotify('تم إنشاء الجائزة الجديدة بنجاح');
      }
      setEditingPrizeId(null);
      setPrizeForm({
        name_ar: '',
        description_ar: '',
        image_url: '',
        reward_type: 'fixed_discount',
        value_type: 'fixed',
        discount_value: 20,
        max_discount_cap: 0,
        merchant_id: '',
        category_id: '',
        product_id: '',
        gift_item_name_ar: '',
        upgrade_label_ar: '',
        campaign_id: '',
        total_quantity: 0,
        budget_limit: 0,
        min_order_amount: 0,
        validity_days: 14,
        valid_from: '',
        valid_until: '',
        max_uses_per_customer: 1,
        allow_stacking_with_coupons: false,
        target_audience: 'all',
        auto_apply: false,
        requires_admin_approval: false,
        terms_ar: '',
        weight: 20,
        is_active: true,
        box_ids: [],
      });
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الجائزة');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campaignForm.title_ar.trim()) {
      onNotify('يرجى إدخال اسم الحملة');
      return;
    }
    setSaving(true);
    try {
      if (editingCampaignId) {
        await api.updateAdminRewardCampaign(editingCampaignId, campaignForm);
        onNotify('تم تحديث الحملة بنجاح');
      } else {
        await api.createAdminRewardCampaign(campaignForm);
        onNotify('تم إنشاء الحملة بنجاح');
      }
      setEditingCampaignId(null);
      setCampaignForm({
        title_ar: '',
        code: '',
        description_ar: '',
        campaign_type: 'general',
        image_url: '',
        is_active: true,
        starts_at: '',
        ends_at: '',
        budget_limit: 5000,
        bonus_keys_per_order: 0,
        min_order_for_bonus_keys: 0,
        target_audience: 'all',
        target_min_orders: 0,
        max_participants: 0,
      });
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الحملة');
    } finally {
      setSaving(false);
    }
  };

  const handleGrantToCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantForm.customer_id) {
      onNotify('اختر عميلاً أولاً');
      return;
    }
    setSaving(true);
    try {
      await api.grantAdminReward({
        customer_id: grantForm.customer_id,
        keys: Number(grantForm.keys || 0),
        prize_id: grantForm.prize_id || undefined,
        note_ar: grantForm.note_ar,
      });
      onNotify('تم تنفيذ المنحة وإرسال إشعار فوري للعميل بنجاح');
      setGrantForm((prev) => ({ ...prev, keys: 0, prize_id: '' }));
      await loadCustomers(customerSearch);
      if (selectedCustomerDetail?.customer?.id === grantForm.customer_id) {
        const det = await api.getAdminRewardCustomerDetail(grantForm.customer_id);
        setSelectedCustomerDetail(det);
      }
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تنفيذ المنحة');
    } finally {
      setSaving(false);
    }
  };

  const handleApprovalDecision = async (id: string, decision: 'approved' | 'rejected') => {
    setSaving(true);
    try {
      await api.updateCustomerRewardApproval(id, decision);
      onNotify(decision === 'approved' ? 'تمت الموافقة على الجائزة' : 'تم رفض الجائزة');
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تحديث قرار الموافقة');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="p-8 text-center text-slate-500 text-sm font-bold">
        جارٍ تحميل لوحة إدارة نظام «افتحها من اطلبها»...
      </div>
    );
  }

  const analytics = overview?.analytics || {};
  const rewardTypes: Array<{ key: string; label_ar: string; effect_mode: string }> = overview?.reward_types || [];
  const boxes: any[] = overview?.boxes || [];
  const prizes: any[] = overview?.prizes || [];
  const campaigns: any[] = overview?.campaigns || [];
  const pendingApprovals: any[] = overview?.pending_approvals || [];
  const auditLogs: any[] = overview?.audit_logs || [];

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-5">
      {/* Top Header + Master ON/OFF Kill Switch */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#A92224] to-amber-600 text-white flex items-center justify-center shadow-sm">
            <Gift className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black text-slate-900">
                إدارة نظام المكافآت «{settingsForm.system_name_ar || 'افتحها من اطلبها'}»
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-black ${
                  settingsForm.is_enabled
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                }`}
              >
                {settingsForm.is_enabled ? 'النظام قيد التشغيل ●' : 'النظام متوقف بالكامل ○'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              تحكم مستقل كامل في الصناديق والمفاتيح والـ 18 نوع مكافأة والحملات — الإيقاف يخفي الميزة فورًا مع حفظ كافة البيانات.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" />
            <span>تحديث</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleToggleMasterKillSwitch()}
            className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-2 transition shadow-sm ${
              settingsForm.is_enabled
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            <Power className="w-4 h-4" />
            <span>{settingsForm.is_enabled ? 'إيقاف نظام المكافآت (OFF)' : 'تشغيل نظام المكافآت (ON)'}</span>
          </button>
        </div>
      </div>

      {/* Section Navigation Tabs */}
      <div className="flex flex-wrap gap-2 bg-white border border-slate-200 rounded-2xl p-2">
        {[
          { id: 'analytics' as const, label: 'الإحصائيات والتقارير', icon: BarChart3 },
          { id: 'settings' as const, label: 'الإعدادات وقواعد المفاتيح', icon: Settings },
          { id: 'boxes' as const, label: `الصناديق (${boxes.length})`, icon: Gift },
          { id: 'prizes' as const, label: `الجوائز — 18 نوعاً (${prizes.length})`, icon: Award },
          { id: 'campaigns' as const, label: `الحملات (${campaigns.length})`, icon: Megaphone },
          { id: 'customers' as const, label: 'العملاء والمنح المباشر', icon: Users },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                active ? 'bg-[#A92224] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: ANALYTICS & REPORTS */}
      {tab === 'analytics' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'إجمالي المفاتيح الممنوحة', val: analytics.total_keys_awarded ?? 0, tone: 'text-amber-600' },
              { label: 'الصناديق التي تم فتحها', val: analytics.boxes_opened ?? 0, tone: 'text-[#A92224]' },
              { label: 'الصناديق النشطة', val: analytics.active_boxes_count ?? 0, tone: 'text-slate-900' },
              { label: 'العملاء المشاركون', val: analytics.participating_customers ?? 0, tone: 'text-indigo-700' },
              { label: 'الجوائز الممنوحة', val: analytics.rewards_issued ?? 0, tone: 'text-slate-900' },
              { label: 'الجوائز المستخدمة', val: analytics.rewards_used ?? 0, tone: 'text-emerald-700' },
              { label: 'الجوائز المنتهية', val: analytics.rewards_expired ?? 0, tone: 'text-rose-600' },
              {
                label: 'التكلفة الفعلية / نسبة التحويل',
                val: `${analytics.actual_rewards_cost ?? 0} ج.م · ${analytics.conversion_rate_pct ?? 0}%`,
                tone: 'text-emerald-800',
              },
            ].map((kpi, idx) => (
              <div key={idx} className="bg-white border border-slate-200 rounded-2xl p-4">
                <p className="text-[11px] font-bold text-slate-500">{kpi.label}</p>
                <p className={`text-xl font-black mt-1 ${kpi.tone}`}>{kpi.val}</p>
              </div>
            ))}
          </div>

          {pendingApprovals.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-black text-amber-950 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-700" />
                <span>جوائز بانتظار موافقة الإدارة ({pendingApprovals.length})</span>
              </h3>
              <div className="space-y-2">
                {pendingApprovals.map((pa) => (
                  <div
                    key={pa.id}
                    className="bg-white border border-amber-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-black text-slate-900">
                        {pa.reward_name_ar} — العميل: {pa.customer_name} ({pa.customer_phone || '-'})
                      </p>
                      <p className="text-slate-500 text-[11px]">{pa.reward_description_ar}</p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleApprovalDecision(pa.id, 'approved')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> موافقة
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleApprovalDecision(pa.id, 'rejected')}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" /> رفض
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Top Prizes */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <h3 className="text-sm font-black text-slate-900 mb-3">أكثر الجوائز استخدامًا وإقبالًا</h3>
              <div className="space-y-2">
                {(analytics.top_prizes || []).map((tp: any) => (
                  <div
                    key={tp.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">{tp.name_ar}</p>
                      <p className="text-[11px] text-slate-500">
                        ممنوحة: {tp.issued_count} • مستخدمة: {tp.used_count}
                      </p>
                    </div>
                    <span className="font-black text-emerald-700">{Number(tp.spent_budget || 0).toFixed(1)} ج.م</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Customers Holding Unused Rewards */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <h3 className="text-sm font-black text-slate-900 mb-3">عملاء لديهم جوائز متاحة لم تُستخدم بعد</h3>
              {(analytics.unused_holders || []).length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">لا توجد جوائز غير مستخدمة حاليًا</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {(analytics.unused_holders || []).map((uh: any) => (
                    <div
                      key={uh.customer_id}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">{uh.full_name}</p>
                        <p className="text-[11px] text-slate-500">{uh.phone || uh.customer_id}</p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-black">
                        {uh.unused_count} جائزة متاحة
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Audit Logs */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <h3 className="text-sm font-black text-slate-900 mb-3 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-slate-500" />
              <span>سجل تدقيق عمليات المكافآت (Audit Log)</span>
            </h3>
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-2.5 rounded-xl bg-slate-50 text-xs flex flex-wrap justify-between gap-2">
                  <div>
                    <span className="font-black text-[#A92224] me-2">[{log.action}]</span>
                    <span className="text-slate-800 font-semibold">{log.details_ar}</span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {log.actor_name} • {log.created_at ? new Date(log.created_at).toLocaleString('ar-EG') : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SETTINGS & KEY RULES */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
          <h3 className="text-sm font-black text-slate-900">إعدادات المظهر والتشغيل</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="font-bold text-slate-700 block mb-1">اسم النظام بالعربية</label>
              <input
                type="text"
                value={settingsForm.system_name_ar}
                onChange={(e) => setSettingsForm({ ...settingsForm, system_name_ar: e.target.value })}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">اسم النظام بالإنجليزية</label>
              <input
                type="text"
                value={settingsForm.system_name_en}
                onChange={(e) => setSettingsForm({ ...settingsForm, system_name_en: e.target.value })}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl"
              />
            </div>
            <div className="md:col-span-2">
              <label className="font-bold text-slate-700 block mb-1">وصف النظام للعملاء</label>
              <textarea
                rows={2}
                value={settingsForm.description_ar}
                onChange={(e) => setSettingsForm({ ...settingsForm, description_ar: e.target.value })}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">اللون الأساسي (Hex)</label>
              <div className="flex gap-2">
                <input
                  type="color"
                  value={settingsForm.primary_color}
                  onChange={(e) => setSettingsForm({ ...settingsForm, primary_color: e.target.value })}
                  className="w-12 h-10 rounded-lg border border-slate-200"
                />
                <input
                  type="text"
                  value={settingsForm.primary_color}
                  onChange={(e) => setSettingsForm({ ...settingsForm, primary_color: e.target.value })}
                  className="flex-1 px-3 py-2 border border-slate-200 rounded-xl font-mono"
                />
              </div>
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">اللون الذهبي / المساعد (Hex)</label>
              <div className="flex gap-2">
                <input
                  type="color"
                  value={settingsForm.accent_color}
                  onChange={(e) => setSettingsForm({ ...settingsForm, accent_color: e.target.value })}
                  className="w-12 h-10 rounded-lg border border-slate-200"
                />
                <input
                  type="text"
                  value={settingsForm.accent_color}
                  onChange={(e) => setSettingsForm({ ...settingsForm, accent_color: e.target.value })}
                  className="flex-1 px-3 py-2 border border-slate-200 rounded-xl font-mono"
                />
              </div>
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">رابط صورة البانر (اختياري)</label>
              <input
                type="url"
                value={settingsForm.hero_image_url}
                onChange={(e) => setSettingsForm({ ...settingsForm, hero_image_url: e.target.value })}
                placeholder="https://..."
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">رابط صورة الصندوق الافتراضية (اختياري)</label>
              <input
                type="url"
                value={settingsForm.chest_default_image_url}
                onChange={(e) => setSettingsForm({ ...settingsForm, chest_default_image_url: e.target.value })}
                placeholder="https://..."
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">تاريخ بداية النظام (اختياري)</label>
              <input
                type="datetime-local"
                value={settingsForm.starts_at ? String(settingsForm.starts_at).slice(0, 16) : ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, starts_at: e.target.value })}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">تاريخ نهاية النظام (اختياري)</label>
              <input
                type="datetime-local"
                value={settingsForm.ends_at ? String(settingsForm.ends_at).slice(0, 16) : ''}
                onChange={(e) => setSettingsForm({ ...settingsForm, ends_at: e.target.value })}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs">
            {[
              { key: 'show_on_home', label: 'إظهار في الصفحة الرئيسية' },
              { key: 'notifications_enabled', label: 'تفعيل إشعارات المكافآت' },
              { key: 'sound_effects_enabled', label: 'تفعيل المؤثرات الصوتية' },
              { key: 'animations_enabled', label: 'تفعيل الرسوم المتحركة السينمائية' },
            ].map((chk) => (
              <label key={chk.key} className="flex items-center gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(settingsForm[chk.key])}
                  onChange={(e) => setSettingsForm({ ...settingsForm, [chk.key]: e.target.checked })}
                />
                <span>{chk.label}</span>
              </label>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200">
            <h3 className="text-sm font-black text-slate-900 mb-3 flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-amber-600" />
              <span>قواعد منح المفاتيح التلقائية عند اكتمال الطلب</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">عدد المفاتيح لكل طلب مكتمل</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={settingsForm.keys_per_completed_order}
                  onChange={(e) => setSettingsForm({ ...settingsForm, keys_per_completed_order: Number(e.target.value) })}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">حد الطلب المرتفع لمفاتيح إضافية (ج.م)</label>
                <input
                  type="number"
                  min={0}
                  value={settingsForm.bonus_order_threshold}
                  onChange={(e) => setSettingsForm({ ...settingsForm, bonus_order_threshold: Number(e.target.value) })}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">المفاتيح الإضافية عند تجاوز الحد</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={settingsForm.bonus_keys_on_threshold}
                  onChange={(e) => setSettingsForm({ ...settingsForm, bonus_keys_on_threshold: Number(e.target.value) })}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">الحد الأقصى للمفاتيح لكل عميل</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={settingsForm.max_keys_per_customer}
                  onChange={(e) => setSettingsForm({ ...settingsForm, max_keys_per_customer: Number(e.target.value) })}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-xl font-bold"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-6 py-3 rounded-xl bg-[#A92224] hover:bg-[#8E1B1D] text-white text-xs font-black flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            <span>حفظ كافة الإعدادات</span>
          </button>
        </form>
      )}

      {/* TAB 3: BOXES MANAGEMENT */}
      {tab === 'boxes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleSaveBox} className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900">
              {editingBoxId ? 'تعديل صندوق المكافآت' : 'إنشاء صندوق مكافآت جديد'}
            </h3>
            <div>
              <label className="font-bold block mb-1">اسم الصندوق *</label>
              <input
                type="text"
                required
                value={boxForm.name_ar}
                onChange={(e) => setBoxForm({ ...boxForm, name_ar: e.target.value })}
                placeholder="مثال: صندوق اطلبها الذهبي"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">وصف الصندوق</label>
              <input
                type="text"
                value={boxForm.description_ar}
                onChange={(e) => setBoxForm({ ...boxForm, description_ar: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="font-bold block mb-1">المفاتيح المطلوبة</label>
                <input
                  type="number"
                  min={1}
                  value={boxForm.required_keys}
                  onChange={(e) => setBoxForm({ ...boxForm, required_keys: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">حد الفتح للعميل (0=مفتوح)</label>
                <input
                  type="number"
                  min={0}
                  value={boxForm.max_opens_per_customer}
                  onChange={(e) => setBoxForm({ ...boxForm, max_opens_per_customer: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="font-bold block mb-1">تصميم الصندوق</label>
                <select
                  value={boxForm.design_theme}
                  onChange={(e) => setBoxForm({ ...boxForm, design_theme: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                >
                  {BOX_THEMES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">الجمهور المستهدف</label>
                <select
                  value={boxForm.target_audience}
                  onChange={(e) => setBoxForm({ ...boxForm, target_audience: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                >
                  {AUDIENCE_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>{a.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="font-bold block mb-1">الحملة المرتبطة (اختياري)</label>
              <select
                value={boxForm.campaign_id}
                onChange={(e) => setBoxForm({ ...boxForm, campaign_id: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              >
                <option value="">بدون حملة محددة</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>{c.title_ar}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold block mb-1">رابط صورة مخصصة للصندوق (اختياري)</label>
              <input
                type="url"
                value={boxForm.image_url}
                onChange={(e) => setBoxForm({ ...boxForm, image_url: e.target.value })}
                placeholder="https://..."
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>

            <div>
              <label className="font-bold block mb-1.5">الجوائز المتاحة داخل الصندوق ({boxForm.prize_ids.length})</label>
              <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-xl p-2 space-y-1.5">
                {prizes.map((p) => {
                  const checked = boxForm.prize_ids.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setBoxForm((prev: any) => ({
                            ...prev,
                            prize_ids: e.target.checked
                              ? [...prev.prize_ids, p.id]
                              : prev.prize_ids.filter((id: string) => id !== p.id),
                          }));
                        }}
                      />
                      <span className="font-bold text-slate-800">{p.name_ar}</span>
                      <span className="text-[10px] text-slate-400">({p.reward_type_label_ar})</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={boxForm.is_active}
                onChange={(e) => setBoxForm({ ...boxForm, is_active: e.target.checked })}
              />
              <span>الصندوق مفعّل للعملاء</span>
            </label>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-[#A92224] text-white font-black flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{editingBoxId ? 'حفظ تعديلات الصندوق' : 'إنشاء الصندوق'}</span>
              </button>
              {editingBoxId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingBoxId(null);
                    setBoxForm({ ...boxForm, name_ar: '', description_ar: '', prize_ids: [] });
                  }}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold"
                >
                  إلغاء
                </button>
              )}
            </div>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {boxes.map((bx) => (
              <div key={bx.id} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-black text-sm text-slate-900">{bx.name_ar}</h4>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${bx.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                      {bx.is_active ? 'نشط' : 'موقوف'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                      🔑 {bx.required_keys} مفاتيح
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{bx.description_ar}</p>
                  <p className="text-[11px] text-slate-600 mt-2">
                    تم فتحه: <strong>{bx.total_opens || 0}</strong> مرة • الجوائز المرتبطة: <strong>{(bx.prizes || []).length}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBoxId(bx.id);
                      setBoxForm({
                        name_ar: bx.name_ar || '',
                        description_ar: bx.description_ar || '',
                        design_theme: bx.design_theme || 'royal_crimson',
                        image_url: bx.image_url || '',
                        campaign_id: bx.campaign_id || '',
                        required_keys: bx.required_keys || 3,
                        max_opens_per_customer: bx.max_opens_per_customer || 0,
                        eligibility_min_orders: bx.eligibility_min_orders || 0,
                        target_audience: bx.target_audience || 'all',
                        starts_at: bx.starts_at || '',
                        ends_at: bx.ends_at || '',
                        is_active: Boolean(bx.is_active),
                        prize_ids: (bx.prizes || []).map((p: any) => p.id),
                      });
                    }}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
                    title="تعديل"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBox(bx.id)}
                    className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700"
                    title="حذف (للصناديق غير المستخدمة فقط)"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: PRIZES MANAGEMENT (ALL 18 TYPES) */}
      {tab === 'prizes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleSavePrize} className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900">
              {editingPrizeId ? 'تعديل الجائزة' : 'إضافة جائزة جديدة (من بين 18 نوعاً)'}
            </h3>
            <div>
              <label className="font-bold block mb-1">نوع المكافأة (18 نوعاً مدعوماً) *</label>
              <select
                value={prizeForm.reward_type}
                onChange={(e) => {
                  const found = rewardTypes.find((t) => t.key === e.target.value);
                  setPrizeForm({
                    ...prizeForm,
                    reward_type: e.target.value,
                    value_type: found?.effect_mode || 'fixed',
                  });
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold"
              >
                {rewardTypes.map((rt) => (
                  <option key={rt.key} value={rt.key}>{rt.label_ar}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold block mb-1">اسم الجائزة الظاهر للعميل *</label>
              <input
                type="text"
                required
                value={prizeForm.name_ar}
                onChange={(e) => setPrizeForm({ ...prizeForm, name_ar: e.target.value })}
                placeholder="مثال: خصم 25 ج.م أو توصيل مجاني"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">وصف الجائزة</label>
              <input
                type="text"
                value={prizeForm.description_ar}
                onChange={(e) => setPrizeForm({ ...prizeForm, description_ar: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="font-bold block mb-1">آلية التطبيق</label>
                <select
                  value={prizeForm.value_type}
                  onChange={(e) => setPrizeForm({ ...prizeForm, value_type: e.target.value })}
                  className="w-full px-2 py-2 border border-slate-200 rounded-xl"
                >
                  <option value="fixed">مبلغ ثابت (ج.م)</option>
                  <option value="percent">نسبة مئوية (%)</option>
                  <option value="free_delivery">توصيل مجاني</option>
                  <option value="free_product">منتج مجاني 0 ج.م</option>
                  <option value="gift">هدية مجانية</option>
                  <option value="upgrade">ترقية مجانية</option>
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">القيمة / النسبة</label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={prizeForm.discount_value}
                  onChange={(e) => setPrizeForm({ ...prizeForm, discount_value: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">سقف الخصم (ج.م)</label>
                <input
                  type="number"
                  min={0}
                  value={prizeForm.max_discount_cap}
                  onChange={(e) => setPrizeForm({ ...prizeForm, max_discount_cap: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
            </div>

            {(prizeForm.value_type === 'gift' || prizeForm.value_type === 'free_product') && (
              <div>
                <label className="font-bold block mb-1">اسم الهدية / المنتج المجاني المضاف بسعر صفر</label>
                <input
                  type="text"
                  value={prizeForm.gift_item_name_ar}
                  onChange={(e) => setPrizeForm({ ...prizeForm, gift_item_name_ar: e.target.value })}
                  placeholder="مثال: بطاطس عائلي مجاني أو مشروب هدية"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
            )}

            {prizeForm.value_type === 'upgrade' && (
              <div>
                <label className="font-bold block mb-1">وصف الترقية المجانية</label>
                <input
                  type="text"
                  value={prizeForm.upgrade_label_ar}
                  onChange={(e) => setPrizeForm({ ...prizeForm, upgrade_label_ar: e.target.value })}
                  placeholder="مثال: ترقية الوجبة من وسط إلى كبير مجانًا"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="font-bold block mb-1">ربط بمتجر معين (اختياري)</label>
                <select
                  value={prizeForm.merchant_id}
                  onChange={(e) => setPrizeForm({ ...prizeForm, merchant_id: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                >
                  <option value="">كل المتاجر</option>
                  {merchants.map((m) => (
                    <option key={m.id} value={m.id}>{m.business_name_ar}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">ربط بفئة منتجات (اختياري)</label>
                <select
                  value={prizeForm.category_id}
                  onChange={(e) => setPrizeForm({ ...prizeForm, category_id: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                >
                  <option value="">كل الفئات</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name_ar}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="font-bold block mb-1">الحد الأدنى للطلب</label>
                <input
                  type="number"
                  min={0}
                  value={prizeForm.min_order_amount}
                  onChange={(e) => setPrizeForm({ ...prizeForm, min_order_amount: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">الكمية (0=مفتوح)</label>
                <input
                  type="number"
                  min={0}
                  value={prizeForm.total_quantity}
                  onChange={(e) => setPrizeForm({ ...prizeForm, total_quantity: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">الميزانية (ج.م)</label>
                <input
                  type="number"
                  min={0}
                  value={prizeForm.budget_limit}
                  onChange={(e) => setPrizeForm({ ...prizeForm, budget_limit: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="font-bold block mb-1">مدة الصلاحية (أيام)</label>
                <input
                  type="number"
                  min={1}
                  value={prizeForm.validity_days}
                  onChange={(e) => setPrizeForm({ ...prizeForm, validity_days: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">وزن الظهور / الاحتمالية</label>
                <input
                  type="number"
                  min={1}
                  value={prizeForm.weight}
                  onChange={(e) => setPrizeForm({ ...prizeForm, weight: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
            </div>

            <div>
              <label className="font-bold block mb-1">شروط الاستخدام</label>
              <input
                type="text"
                value={prizeForm.terms_ar}
                onChange={(e) => setPrizeForm({ ...prizeForm, terms_ar: e.target.value })}
                placeholder="مثال: صالحة لمرة واحدة خلال 14 يومًا"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="flex items-center gap-1.5 font-bold">
                <input
                  type="checkbox"
                  checked={prizeForm.allow_stacking_with_coupons}
                  onChange={(e) => setPrizeForm({ ...prizeForm, allow_stacking_with_coupons: e.target.checked })}
                />
                <span>الجمع مع كوبونات أخرى</span>
              </label>
              <label className="flex items-center gap-1.5 font-bold">
                <input
                  type="checkbox"
                  checked={prizeForm.auto_apply}
                  onChange={(e) => setPrizeForm({ ...prizeForm, auto_apply: e.target.checked })}
                />
                <span>تطبيق تلقائي بالسلة</span>
              </label>
              <label className="flex items-center gap-1.5 font-bold">
                <input
                  type="checkbox"
                  checked={prizeForm.requires_admin_approval}
                  onChange={(e) => setPrizeForm({ ...prizeForm, requires_admin_approval: e.target.checked })}
                />
                <span>تتطلب موافقة الإدارة</span>
              </label>
              <label className="flex items-center gap-1.5 font-bold">
                <input
                  type="checkbox"
                  checked={prizeForm.is_active}
                  onChange={(e) => setPrizeForm({ ...prizeForm, is_active: e.target.checked })}
                />
                <span>الجائزة مفعّلة</span>
              </label>
            </div>

            {!editingPrizeId && boxes.length > 0 && (
              <div>
                <label className="font-bold block mb-1">إضافة الجائزة مباشرة للصناديق:</label>
                <div className="flex flex-wrap gap-2">
                  {boxes.map((bx) => {
                    const checked = prizeForm.box_ids.includes(bx.id);
                    return (
                      <label key={bx.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setPrizeForm((prev: any) => ({
                              ...prev,
                              box_ids: e.target.checked
                                ? [...prev.box_ids, bx.id]
                                : prev.box_ids.filter((id: string) => id !== bx.id),
                            }))
                          }
                        />
                        <span>{bx.name_ar}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-[#A92224] text-white font-black flex items-center justify-center gap-1.5"
              >
                <Sparkles className="w-4 h-4" />
                <span>{editingPrizeId ? 'حفظ تعديلات الجائزة' : 'إضافة الجائزة'}</span>
              </button>
              {editingPrizeId && (
                <button
                  type="button"
                  onClick={() => setEditingPrizeId(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold"
                >
                  إلغاء
                </button>
              )}
            </div>
          </form>

          <div className="lg:col-span-7 space-y-2.5">
            {prizes.map((p) => (
              <div key={p.id} className="bg-white border border-slate-200 rounded-2xl p-4 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-black text-sm text-slate-900">{p.name_ar}</span>
                    <span className="px-2 py-0.5 rounded-lg bg-[#FFF5F5] text-[#A92224] text-[10px] font-black">
                      {p.reward_type_label_ar}
                    </span>
                    <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${p.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                      {p.is_active ? 'مفعّلة' : 'موقوفة'}
                    </span>
                  </div>
                  <p className="text-slate-500 mt-1">{p.description_ar || p.terms_ar}</p>
                  <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
                    <span>صُرفت: <strong>{p.issued_count}</strong>{Number(p.total_quantity) > 0 ? ` / ${p.total_quantity}` : ''}</span>
                    <span>استُخدمت: <strong>{p.used_count}</strong></span>
                    <span>الإنفاق: <strong>{Number(p.spent_budget || 0).toFixed(1)} ج.م</strong>{Number(p.budget_limit) > 0 ? ` / ${p.budget_limit}` : ''}</span>
                    {p.merchant_name_ar && <span>متجر: <strong>{p.merchant_name_ar}</strong></span>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPrizeId(p.id);
                    setPrizeForm({
                      name_ar: p.name_ar || '',
                      description_ar: p.description_ar || '',
                      image_url: p.image_url || '',
                      reward_type: p.reward_type || 'fixed_discount',
                      value_type: p.value_type || 'fixed',
                      discount_value: Number(p.discount_value || 0),
                      max_discount_cap: Number(p.max_discount_cap || 0),
                      merchant_id: p.merchant_id || '',
                      category_id: p.category_id || '',
                      product_id: p.product_id || '',
                      gift_item_name_ar: p.gift_item_name_ar || '',
                      upgrade_label_ar: p.upgrade_label_ar || '',
                      campaign_id: p.campaign_id || '',
                      total_quantity: Number(p.total_quantity || 0),
                      budget_limit: Number(p.budget_limit || 0),
                      min_order_amount: Number(p.min_order_amount || 0),
                      validity_days: Number(p.validity_days || 14),
                      valid_from: p.valid_from || '',
                      valid_until: p.valid_until || '',
                      max_uses_per_customer: Number(p.max_uses_per_customer || 1),
                      allow_stacking_with_coupons: Boolean(p.allow_stacking_with_coupons),
                      target_audience: p.target_audience || 'all',
                      auto_apply: Boolean(p.auto_apply),
                      requires_admin_approval: Boolean(p.requires_admin_approval),
                      terms_ar: p.terms_ar || '',
                      weight: Number(p.weight || 10),
                      is_active: Boolean(p.is_active),
                      box_ids: [],
                    });
                  }}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: CAMPAIGNS MANAGEMENT */}
      {tab === 'campaigns' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleSaveCampaign} className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900">
              {editingCampaignId ? 'تعديل الحملة' : 'إنشاء حملة مكافآت جديدة'}
            </h3>
            <div>
              <label className="font-bold block mb-1">اسم الحملة *</label>
              <input
                type="text"
                required
                value={campaignForm.title_ar}
                onChange={(e) => setCampaignForm({ ...campaignForm, title_ar: e.target.value })}
                placeholder="مثال: حملة رمضان الكبرى"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="font-bold block mb-1">نوع الحملة</label>
                <select
                  value={campaignForm.campaign_type}
                  onChange={(e) => setCampaignForm({ ...campaignForm, campaign_type: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                >
                  {CAMPAIGN_TYPES.map((ct) => (
                    <option key={ct.value} value={ct.value}>{ct.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">الجمهور المستهدف</label>
                <select
                  value={campaignForm.target_audience}
                  onChange={(e) => setCampaignForm({ ...campaignForm, target_audience: e.target.value })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                >
                  {AUDIENCE_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>{a.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="font-bold block mb-1">وصف الحملة</label>
              <input
                type="text"
                value={campaignForm.description_ar}
                onChange={(e) => setCampaignForm({ ...campaignForm, description_ar: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="font-bold block mb-1">ميزانية الحملة</label>
                <input
                  type="number"
                  min={0}
                  value={campaignForm.budget_limit}
                  onChange={(e) => setCampaignForm({ ...campaignForm, budget_limit: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">مفاتيح إضافية/طلب</label>
                <input
                  type="number"
                  min={0}
                  value={campaignForm.bonus_keys_per_order}
                  onChange={(e) => setCampaignForm({ ...campaignForm, bonus_keys_per_order: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">حد الطلب للمفاتيح</label>
                <input
                  type="number"
                  min={0}
                  value={campaignForm.min_order_for_bonus_keys}
                  onChange={(e) => setCampaignForm({ ...campaignForm, min_order_for_bonus_keys: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={campaignForm.is_active}
                onChange={(e) => setCampaignForm({ ...campaignForm, is_active: e.target.checked })}
              />
              <span>الحملة مفعّلة (مستقلة عن زر تشغيل النظام الكلي)</span>
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="flex-1 py-2.5 rounded-xl bg-[#A92224] text-white font-black">
                {editingCampaignId ? 'حفظ تعديلات الحملة' : 'إنشاء الحملة'}
              </button>
              {editingCampaignId && (
                <button type="button" onClick={() => setEditingCampaignId(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold">
                  إلغاء
                </button>
              )}
            </div>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {campaigns.map((c) => (
              <div key={c.id} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-black text-sm text-slate-900">{c.title_ar}</h4>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${c.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                      {c.is_active ? 'فعالة' : 'موقوفة'}
                    </span>
                  </div>
                  <p className="text-slate-500 mt-0.5">{c.description_ar}</p>
                  <p className="text-[11px] text-slate-600 mt-1.5">
                    الميزانية المصروفة: <strong>{Number(c.spent_budget || 0).toFixed(1)}</strong> / {Number(c.budget_limit || 0)} ج.م • مفاتيح إضافية: <strong>+{c.bonus_keys_per_order || 0}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await api.updateAdminRewardCampaign(c.id, { is_active: !c.is_active });
                      await loadOverview();
                      onNotify(c.is_active ? 'تم إيقاف الحملة' : 'تم تشغيل الحملة');
                    }}
                    className={`px-3 py-1.5 rounded-xl font-black text-[11px] ${
                      c.is_active ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {c.is_active ? 'إيقاف الحملة' : 'تشغيل الحملة'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCampaignId(c.id);
                      setCampaignForm({
                        title_ar: c.title_ar || '',
                        code: c.code || '',
                        description_ar: c.description_ar || '',
                        campaign_type: c.campaign_type || 'general',
                        image_url: c.image_url || '',
                        is_active: Boolean(c.is_active),
                        starts_at: c.starts_at || '',
                        ends_at: c.ends_at || '',
                        budget_limit: Number(c.budget_limit || 0),
                        bonus_keys_per_order: Number(c.bonus_keys_per_order || 0),
                        min_order_for_bonus_keys: Number(c.min_order_for_bonus_keys || 0),
                        target_audience: c.target_audience || 'all',
                        target_min_orders: Number(c.target_min_orders || 0),
                        max_participants: Number(c.max_participants || 0),
                      });
                    }}
                    className="p-2 rounded-xl bg-slate-100 text-slate-700"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 6: CUSTOMERS HISTORY & DIRECT GRANT */}
      {tab === 'customers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void loadCustomers(customerSearch)}
                  placeholder="ابحث باسم العميل أو رقم الهاتف أو البريد..."
                  className="w-full pr-9 pl-3 py-2 border border-slate-200 rounded-xl text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => void loadCustomers(customerSearch)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
              >
                بحث
              </button>
            </div>

            <div className="space-y-2 max-h-[460px] overflow-y-auto">
              {customersList.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={async () => {
                    setGrantForm((prev) => ({ ...prev, customer_id: c.id }));
                    const det = await api.getAdminRewardCustomerDetail(c.id);
                    setSelectedCustomerDetail(det);
                  }}
                  className={`w-full text-right p-3 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                    grantForm.customer_id === c.id
                      ? 'bg-[#FFF5F5] border-[#A92224]'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div>
                    <p className="font-black text-slate-900">{c.full_name}</p>
                    <p className="text-[11px] text-slate-500">{c.phone || c.email || c.id}</p>
                  </div>
                  <div className="text-left">
                    <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 font-black block">
                      🔑 {c.available_keys} مفاتيح
                    </span>
                    <span className="text-[10px] text-slate-500">
                      مكافآت متاحة: {c.available_rewards} | مستخدمة: {c.used_rewards}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6 space-y-4">
            {/* Direct Grant Form */}
            <form onSubmit={handleGrantToCustomer} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <Gift className="w-4 h-4 text-[#A92224]" />
                <span>منح مفاتيح أو إهداء جائزة مباشرة لعميل</span>
              </h3>
              {!grantForm.customer_id ? (
                <p className="text-slate-500">اختر عميلاً من القائمة على اليمين لعرض سجله ومنحه مفاتيح أو هدية مباشرة.</p>
              ) : (
                <>
                  <p className="font-bold text-[#A92224]">
                    العميل المحدد: {selectedCustomerDetail?.customer?.full_name || grantForm.customer_id}
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="font-bold block mb-1">عدد المفاتيح للإضافة</label>
                      <input
                        type="number"
                        value={grantForm.keys}
                        onChange={(e) => setGrantForm({ ...grantForm, keys: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl font-bold"
                      />
                    </div>
                    <div>
                      <label className="font-bold block mb-1">أو إهداء جائزة جاهزة</label>
                      <select
                        value={grantForm.prize_id}
                        onChange={(e) => setGrantForm({ ...grantForm, prize_id: e.target.value })}
                        className="w-full px-2.5 py-2 border border-slate-200 rounded-xl"
                      >
                        <option value="">بدون جائزة</option>
                        {prizes.map((p) => (
                          <option key={p.id} value={p.id}>{p.name_ar}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="font-bold block mb-1">رسالة / سبب المنحة</label>
                    <input
                      type="text"
                      value={grantForm.note_ar}
                      onChange={(e) => setGrantForm({ ...grantForm, note_ar: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-2.5 rounded-xl bg-[#A92224] text-white font-black"
                  >
                    تنفيذ المنحة وإشعار العميل الآن
                  </button>
                </>
              )}
            </form>

            {/* Selected Customer History */}
            {selectedCustomerDetail && (
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
                <h4 className="font-black text-slate-900">
                  سجل جوائز {selectedCustomerDetail.customer?.full_name} ({selectedCustomerDetail.rewards?.length || 0})
                </h4>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {(selectedCustomerDetail.rewards || []).map((rw: any) => (
                    <div key={rw.id} className="p-2.5 rounded-xl bg-slate-50 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{rw.reward_name_ar}</p>
                        <p className="text-[10px] text-slate-500">
                          {rw.issued_at ? new Date(rw.issued_at).toLocaleDateString('ar-EG') : ''}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-200 text-slate-700 font-bold text-[10px]">
                        {rw.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
