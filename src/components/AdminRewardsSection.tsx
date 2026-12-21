import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Gift,
  KeyRound,
  Megaphone,
  Package,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { RadarAdminPanel } from './RadarAdminPanel.tsx';
import { AbandonedCartAdminPanel } from './AbandonedCartAdminPanel.tsx';
import { ScratchCouponAdminPanel } from './ScratchCouponAdminPanel.tsx';
import type { CategoryRecord, Language, MerchantRecord } from '../shared/types.ts';

interface Props {
  lang: Language;
  merchants: MerchantRecord[];
  categories: CategoryRecord[];
  onNotify: (msg: string) => void;
}

type AdminRewardsTab = 'boxes_prizes' | 'customers' | 'campaigns' | 'settings';

interface ProductPickItem {
  id: string;
  name_ar: string;
  name_en: string;
  merchant_id: string;
  merchant_name_ar: string;
  category_id: string;
  category_name_ar: string;
  base_price: number;
  sale_price: number | null;
  effective_price: number;
  image_url: string;
  stock_quantity: number;
  is_available: boolean;
}

interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

const PRODUCT_GIFT_TYPES = new Set([
  'free_product',
  'free_merchant_gift',
  'bogo',
  'threshold_gift',
]);

const QUICK_PRIZE_TYPES = [
  { key: 'free_product', label: 'منتج هدية مجاني', desc: 'يُضاف للسلة بسعر 0', icon: '🎁' },
  { key: 'fixed_discount', label: 'خصم مبلغ ثابت', desc: 'مثلاً خصم 25 ج.م', icon: '💵' },
  { key: 'percentage_discount', label: 'خصم نسبة %', desc: 'مثلاً خصم 15%', icon: '🏷️' },
  { key: 'free_delivery', label: 'توصيل مجاني', desc: 'إلغاء رسوم التوصيل', icon: '🚚' },
  { key: 'free_upgrade', label: 'ترقية مجانية', desc: 'ترقية حجم أو خدمة', icon: '⬆️' },
];

const AUDIENCE_OPTIONS = [
  { value: 'all', label: 'جميع العملاء' },
  { value: 'new', label: 'عملاء جدد (أول طلبات)' },
  { value: 'active', label: 'عملاء نشطون' },
  { value: 'vip', label: 'عملاء VIP (طلبات متكررة)' },
  { value: 'inactive', label: 'عملاء عائدون بعد انقطاع' },
];

const BOX_THEMES = [
  { value: 'royal_crimson', label: 'صندوق اطلبها الملكي (قرمزي وذهبي)', accent: 'from-[#A92224] to-[#7F1D1D]' },
  { value: 'golden_vault', label: 'الخزنة الذهبية الفاخرة', accent: 'from-amber-600 to-amber-800' },
  { value: 'ramadan_crescent', label: 'صندوق رمضان والمناسبات', accent: 'from-emerald-700 to-teal-900' },
  { value: 'eid_spark', label: 'صندوق احتفالات العيد', accent: 'from-rose-600 to-amber-600' },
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

function createEmptyBoxForm() {
  return {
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
  };
}

function createEmptyPrizeForm() {
  return {
    name_ar: '',
    description_ar: '',
    image_url: '',
    reward_type: 'free_product',
    value_type: 'free_item',
    discount_value: 0,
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
  };
}

function createEmptyCampaignForm() {
  return {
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
  };
}

function defaultValueTypeForReward(rewardType: string): string {
  if (rewardType === 'percentage_discount') return 'percentage';
  if (rewardType === 'free_delivery') return 'free_delivery';
  if (PRODUCT_GIFT_TYPES.has(rewardType)) return 'free_item';
  if (rewardType === 'free_upgrade') return 'upgrade';
  return 'fixed';
}

function summarizePrizeValue(p: any): string {
  if (p.reward_type === 'free_delivery') return 'توصيل مجاني بالكامل';
  if (p.reward_type === 'free_upgrade') return p.upgrade_label_ar || 'ترقية مجانية';
  if (PRODUCT_GIFT_TYPES.has(p.reward_type)) {
    const prodLabel = p.product_name_ar || p.gift_item_name_ar || 'منتج هدية';
    const pricePart = Number(p.product_price || p.max_discount_cap || 0) > 0
      ? ` (بقيمة ${Number(p.product_price || p.max_discount_cap)} ج.م)`
      : '';
    return `هدية: ${prodLabel}${pricePart}`;
  }
  if (p.value_type === 'percentage' || p.reward_type === 'percentage_discount') {
    const cap = Number(p.max_discount_cap || 0) > 0 ? ` — حد أقصى ${p.max_discount_cap} ج.م` : '';
    return `خصم ${Number(p.discount_value || 0)}%${cap}`;
  }
  return `خصم ${Number(p.discount_value || 0)} ج.م`;
}

export const AdminRewardsSection: React.FC<Props> = ({ lang, merchants, categories, onNotify }) => {
  const isAr = lang === 'ar';
  const [tab, setTab] = useState<AdminRewardsTab>('boxes_prizes');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [overview, setOverview] = useState<any | null>(null);

  // Sub-filters inside Boxes & Prizes
  const [prizeSearch, setPrizeSearch] = useState('');
  const [prizeFilter, setPrizeFilter] = useState<'all' | 'active' | 'inactive' | 'gifts' | 'discounts'>('all');
  const [attachSelectionByBox, setAttachSelectionByBox] = useState<Record<string, { prizeId: string; weight: number }>>({});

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

  // Modals state
  const [boxModalOpen, setBoxModalOpen] = useState(false);
  const [editingBoxId, setEditingBoxId] = useState<string | null>(null);
  const [boxForm, setBoxForm] = useState<any>(createEmptyBoxForm());
  const [boxShowAdvanced, setBoxShowAdvanced] = useState(false);

  const [prizeModalOpen, setPrizeModalOpen] = useState(false);
  const [editingPrizeId, setEditingPrizeId] = useState<string | null>(null);
  const [prizeForm, setPrizeForm] = useState<any>(createEmptyPrizeForm());
  const [prizeShowAdvanced, setPrizeShowAdvanced] = useState(false);
  const [prizeShowProductPickerAnyway, setPrizeShowProductPickerAnyway] = useState(false);

  // Real store product picker state inside Prize Modal
  const [productSearchQuery, setProductSearchQuery] = useState('');
  const [productMerchantFilter, setProductMerchantFilter] = useState('');
  const [productResults, setProductResults] = useState<ProductPickItem[]>([]);
  const [productSearching, setProductSearching] = useState(false);
  const [selectedProductPreview, setSelectedProductPreview] = useState<ProductPickItem | null>(null);

  // Campaign Modal state
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [campaignForm, setCampaignForm] = useState<any>(createEmptyCampaignForm());

  // Customers & Direct Control state
  const [customerSearch, setCustomerSearch] = useState('');
  const [customersList, setCustomersList] = useState<any[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState<any | null>(null);
  const [loadingCustomerDetail, setLoadingCustomerDetail] = useState(false);
  const [exactKeysInput, setExactKeysInput] = useState('');
  const [deltaKeysInput, setDeltaKeysInput] = useState('1');
  const [grantNote, setGrantNote] = useState('تعديل إداري من لوحة اطلبها');
  const [giftPrizeId, setGiftPrizeId] = useState('');

  // In-app confirmation / force-delete dialog (never uses window.confirm)
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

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
          keys_per_completed_order: Number(res.settings.keys_per_completed_order || 1),
          bonus_order_threshold: Number(res.settings.bonus_order_threshold || 0),
          bonus_keys_on_threshold: Number(res.settings.bonus_keys_on_threshold || 0),
          max_keys_per_customer: Number(res.settings.max_keys_per_customer || 100),
        });
      }
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تحميل بيانات نظام المكافآت');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const loadCustomers = async (q = customerSearch) => {
    setLoadingCustomers(true);
    try {
      const res = await api.searchAdminRewardCustomers(q);
      setCustomersList(res.customers || []);
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تحميل قائمة العملاء');
    } finally {
      setLoadingCustomers(false);
    }
  };

  useEffect(() => {
    if (tab === 'customers' && customersList.length === 0) {
      loadCustomers('');
    }
  }, [tab]);

  const loadCustomerDetail = async (customerId: string) => {
    setLoadingCustomerDetail(true);
    try {
      const res = await api.getAdminRewardCustomerDetail(customerId);
      setSelectedCustomerDetail(res);
      setExactKeysInput(String(res.account?.available_keys ?? 0));
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تحميل ملف العميل');
    } finally {
      setLoadingCustomerDetail(false);
    }
  };

  // Auto-load real store products when Prize Modal opens for a product-gift type or search changes
  const shouldShowProductPicker =
    prizeModalOpen && (PRODUCT_GIFT_TYPES.has(prizeForm.reward_type) || prizeShowProductPickerAnyway);

  useEffect(() => {
    if (!shouldShowProductPicker) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setProductSearching(true);
      try {
        const res = await api.searchAdminRewardProducts({
          q: productSearchQuery,
          merchant_id: productMerchantFilter,
          limit: 30,
        });
        if (!cancelled) {
          setProductResults(res.products || []);
        }
      } catch {
        if (!cancelled) setProductResults([]);
      } finally {
        if (!cancelled) setProductSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [shouldShowProductPicker, productSearchQuery, productMerchantFilter]);

  const boxes: any[] = overview?.boxes || [];
  const prizes: any[] = overview?.prizes || [];
  const campaigns: any[] = overview?.campaigns || [];
  const rewardTypes: Array<{ key: string; label_ar: string; effect_mode: string }> = overview?.reward_types || [];
  const analytics = overview?.analytics || {};
  const pendingApprovals: any[] = overview?.pending_approvals || [];
  const auditLogs: any[] = overview?.audit_logs || [];

  const boxNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of boxes) m.set(String(b.id), String(b.name_ar || ''));
    return m;
  }, [boxes]);

  const filteredPrizes = useMemo(() => {
    const q = prizeSearch.trim().toLowerCase();
    return prizes.filter((p) => {
      if (prizeFilter === 'active' && !p.is_active) return false;
      if (prizeFilter === 'inactive' && p.is_active) return false;
      if (prizeFilter === 'gifts' && !PRODUCT_GIFT_TYPES.has(p.reward_type) && p.reward_type !== 'free_upgrade') return false;
      if (prizeFilter === 'discounts' && (PRODUCT_GIFT_TYPES.has(p.reward_type) || p.reward_type === 'free_upgrade')) return false;
      if (!q) return true;
      const hay = `${p.name_ar || ''} ${p.reward_type_label_ar || ''} ${p.product_name_ar || ''} ${p.gift_item_name_ar || ''} ${p.product_merchant_name_ar || ''} ${p.merchant_name_ar || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [prizes, prizeSearch, prizeFilter]);

  // ===== Actions =====
  const toggleMasterSystem = async () => {
    setSaving(true);
    try {
      const next = !settingsForm.is_enabled;
      await api.updateAdminRewardsSettings({ ...settingsForm, is_enabled: next });
      setSettingsForm((prev: any) => ({ ...prev, is_enabled: next }));
      onNotify(next ? 'تم تشغيل نظام المكافآت «افتحها من اطلبها»' : 'تم إيقاف نظام المكافآت مؤقتًا');
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تغيير حالة النظام');
    } finally {
      setSaving(false);
    }
  };

  const saveSettings = async () => {
    setSaving(true);
    try {
      await api.updateAdminRewardsSettings(settingsForm);
      onNotify('تم حفظ إعدادات نظام المكافآت بنجاح');
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الإعدادات');
    } finally {
      setSaving(false);
    }
  };

  // ----- Box Actions -----
  const openCreateBoxModal = () => {
    setEditingBoxId(null);
    setBoxForm(createEmptyBoxForm());
    setBoxShowAdvanced(false);
    setBoxModalOpen(true);
  };

  const openEditBoxModal = (b: any) => {
    setEditingBoxId(String(b.id));
    setBoxForm({
      name_ar: b.name_ar || '',
      description_ar: b.description_ar || '',
      design_theme: b.design_theme || 'royal_crimson',
      image_url: b.image_url || '',
      campaign_id: b.campaign_id || '',
      required_keys: Number(b.required_keys || 3),
      max_opens_per_customer: Number(b.max_opens_per_customer || 0),
      eligibility_min_orders: Number(b.eligibility_min_orders || 0),
      target_audience: b.target_audience || 'all',
      starts_at: b.starts_at || '',
      ends_at: b.ends_at || '',
      is_active: Boolean(b.is_active),
      prize_ids: (b.prizes || []).map((p: any) => String(p.id)),
    });
    setBoxShowAdvanced(false);
    setBoxModalOpen(true);
  };

  const saveBox = async () => {
    if (!boxForm.name_ar.trim()) {
      onNotify('يرجى كتابة اسم الصندوق');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...boxForm,
        required_keys: Math.max(1, Number(boxForm.required_keys || 1)),
        max_opens_per_customer: Math.max(0, Number(boxForm.max_opens_per_customer || 0)),
        eligibility_min_orders: Math.max(0, Number(boxForm.eligibility_min_orders || 0)),
      };
      if (editingBoxId) {
        await api.updateAdminRewardBox(editingBoxId, payload);
        onNotify('تم تحديث الصندوق بنجاح');
      } else {
        await api.createAdminRewardBox(payload);
        onNotify('تم إنشاء الصندوق الجديد بنجاح');
      }
      setBoxModalOpen(false);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الصندوق');
    } finally {
      setSaving(false);
    }
  };

  const toggleBoxActive = async (b: any) => {
    setSaving(true);
    try {
      await api.updateAdminRewardBox(String(b.id), { is_active: !b.is_active });
      onNotify(!b.is_active ? `تم تفعيل صندوق «${b.name_ar}»` : `تم إيقاف صندوق «${b.name_ar}» مؤقتًا`);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تغيير حالة الصندوق');
    } finally {
      setSaving(false);
    }
  };

  const requestDeleteBox = (b: any) => {
    setConfirmDialog({
      title: `حذف الصندوق «${b.name_ar}»`,
      message: 'هل تريد حذف هذا الصندوق؟ إذا كان قد فُتح سابقًا سيُطلب تأكيد الحذف النهائي.',
      confirmLabel: 'حذف الصندوق',
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteAdminRewardBox(String(b.id), false);
          onNotify(`تم حذف الصندوق «${b.name_ar}» بنجاح`);
          setConfirmDialog(null);
          await loadOverview();
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (msg.includes('تأكيد الحذف النهائي') || msg.includes('سابقًا')) {
            setConfirmDialog({
              title: `تأكيد الحذف النهائي لصندوق «${b.name_ar}»`,
              message: msg,
              confirmLabel: 'تأكيد الحذف النهائي بالقوة',
              danger: true,
              onConfirm: async () => {
                await api.deleteAdminRewardBox(String(b.id), true);
                onNotify(`تم الحذف النهائي لصندوق «${b.name_ar}»`);
                setConfirmDialog(null);
                await loadOverview();
              },
            });
          } else {
            onNotify(msg || 'تعذر حذف الصندوق');
            setConfirmDialog(null);
          }
        }
      },
    });
  };

  const handleAttachPrizeToBox = async (boxId: string) => {
    const sel = attachSelectionByBox[boxId];
    if (!sel?.prizeId) {
      onNotify('اختر جائزة أولاً لإضافتها إلى الصندوق');
      return;
    }
    setSaving(true);
    try {
      await api.attachPrizeToRewardBox(boxId, sel.prizeId, Number(sel.weight || 20));
      setAttachSelectionByBox((prev) => ({ ...prev, [boxId]: { prizeId: '', weight: 20 } }));
      onNotify('تمت إضافة الجائزة إلى الصندوق بنجاح');
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر إضافة الجائزة للصندوق');
    } finally {
      setSaving(false);
    }
  };

  const handleDetachPrizeFromBox = async (boxId: string, prizeId: string) => {
    setSaving(true);
    try {
      await api.detachPrizeFromRewardBox(boxId, prizeId);
      onNotify('تمت إزالة الجائزة من الصندوق');
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر إزالة الجائزة من الصندوق');
    } finally {
      setSaving(false);
    }
  };

  // ----- Prize Actions -----
  const openCreatePrizeModal = (preselectedBoxId?: string) => {
    setEditingPrizeId(null);
    const fresh = createEmptyPrizeForm();
    if (preselectedBoxId) {
      fresh.box_ids = [preselectedBoxId];
    } else if (boxes.length === 1) {
      fresh.box_ids = [String(boxes[0].id)];
    }
    setPrizeForm(fresh);
    setSelectedProductPreview(null);
    setProductSearchQuery('');
    setProductMerchantFilter('');
    setPrizeShowAdvanced(false);
    setPrizeShowProductPickerAnyway(false);
    setPrizeModalOpen(true);
  };

  const openEditPrizeModal = (p: any) => {
    setEditingPrizeId(String(p.id));
    setPrizeForm({
      name_ar: p.name_ar || '',
      description_ar: p.description_ar || '',
      image_url: p.image_url || '',
      reward_type: p.reward_type || 'fixed_discount',
      value_type: p.value_type || defaultValueTypeForReward(p.reward_type || 'fixed_discount'),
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
      weight: Number(p.weight || 20),
      is_active: Boolean(p.is_active),
      box_ids: Array.isArray(p.box_ids) ? p.box_ids.map(String) : [],
    });
    if (p.product_id) {
      setSelectedProductPreview({
        id: String(p.product_id),
        name_ar: String(p.product_name_ar || p.gift_item_name_ar || 'منتج مختار'),
        name_en: '',
        merchant_id: String(p.merchant_id || ''),
        merchant_name_ar: String(p.product_merchant_name_ar || p.merchant_name_ar || ''),
        category_id: String(p.category_id || ''),
        category_name_ar: '',
        base_price: Number(p.product_price || 0),
        sale_price: null,
        effective_price: Number(p.product_price || p.max_discount_cap || 0),
        image_url: String(p.product_image_url || p.image_url || ''),
        stock_quantity: 1,
        is_available: true,
      });
    } else {
      setSelectedProductPreview(null);
    }
    setProductSearchQuery('');
    setProductMerchantFilter(p.merchant_id || '');
    setPrizeShowAdvanced(false);
    setPrizeShowProductPickerAnyway(Boolean(p.product_id));
    setPrizeModalOpen(true);
  };

  const handleSelectRewardType = (rewardType: string) => {
    const nextValueType = defaultValueTypeForReward(rewardType);
    setPrizeForm((prev: any) => ({
      ...prev,
      reward_type: rewardType,
      value_type: nextValueType,
      discount_value:
        nextValueType === 'percentage' && Number(prev.discount_value || 0) === 0
          ? 15
          : nextValueType === 'fixed' && Number(prev.discount_value || 0) === 0
          ? 25
          : prev.discount_value,
    }));
  };

  const handlePickProduct = (prod: ProductPickItem) => {
    setSelectedProductPreview(prod);
    setPrizeForm((prev: any) => ({
      ...prev,
      product_id: prod.id,
      gift_item_name_ar: prod.name_ar,
      image_url: prod.image_url || prev.image_url,
      max_discount_cap: prod.effective_price > 0 ? prod.effective_price : prev.max_discount_cap,
      name_ar: prev.name_ar.trim() ? prev.name_ar : `هدية مجانية: ${prod.name_ar}`,
      description_ar: prev.description_ar.trim()
        ? prev.description_ar
        : `احصل على ${prod.name_ar} مجانًا بسعر 0 ج.م مع طلبك`,
      merchant_id: prev.merchant_id || prod.merchant_id || '',
    }));
  };

  const handleClearPickedProduct = () => {
    setSelectedProductPreview(null);
    setPrizeForm((prev: any) => ({
      ...prev,
      product_id: '',
    }));
  };

  const savePrize = async () => {
    if (!prizeForm.name_ar.trim()) {
      onNotify('يرجى كتابة اسم الجائزة');
      return;
    }
    if (PRODUCT_GIFT_TYPES.has(prizeForm.reward_type) && !prizeForm.product_id && !prizeForm.gift_item_name_ar.trim()) {
      onNotify('يرجى اختيار منتج من المتاجر أو كتابة اسم المنتج الهدية');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...prizeForm,
        discount_value: Number(prizeForm.discount_value || 0),
        max_discount_cap: Number(prizeForm.max_discount_cap || 0),
        min_order_amount: Number(prizeForm.min_order_amount || 0),
        validity_days: Math.max(1, Number(prizeForm.validity_days || 14)),
        total_quantity: Math.max(0, Number(prizeForm.total_quantity || 0)),
        budget_limit: Math.max(0, Number(prizeForm.budget_limit || 0)),
        max_uses_per_customer: Math.max(1, Number(prizeForm.max_uses_per_customer || 1)),
        weight: Math.max(1, Number(prizeForm.weight || 10)),
      };
      if (editingPrizeId) {
        await api.updateAdminRewardPrize(editingPrizeId, payload);
        onNotify('تم حفظ تعديلات الجائزة وتحديث ربط الصناديق بنجاح');
      } else {
        await api.createAdminRewardPrize(payload);
        onNotify('تم إنشاء الجائزة الجديدة بنجاح');
      }
      setPrizeModalOpen(false);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الجائزة');
    } finally {
      setSaving(false);
    }
  };

  const togglePrizeActive = async (p: any) => {
    setSaving(true);
    try {
      await api.updateAdminRewardPrize(String(p.id), { is_active: !p.is_active });
      onNotify(!p.is_active ? `تم تفعيل الجائزة «${p.name_ar}»` : `تم إيقاف الجائزة «${p.name_ar}» مؤقتًا`);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تغيير حالة الجائزة');
    } finally {
      setSaving(false);
    }
  };

  const requestDeletePrize = (p: any) => {
    setConfirmDialog({
      title: `حذف الجائزة «${p.name_ar}»`,
      message: 'سيتم حذف الجائزة وفك ربطها من جميع الصناديق. هل تريد المتابعة؟',
      confirmLabel: 'حذف الجائزة',
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteAdminRewardPrize(String(p.id), false);
          onNotify(`تم حذف الجائزة «${p.name_ar}» بنجاح`);
          setConfirmDialog(null);
          await loadOverview();
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (msg.includes('تأكيد الحذف النهائي') || msg.includes('سابقًا')) {
            setConfirmDialog({
              title: `تأكيد الحذف النهائي لجائزة «${p.name_ar}»`,
              message: msg,
              confirmLabel: 'تأكيد الحذف النهائي بالقوة',
              danger: true,
              onConfirm: async () => {
                await api.deleteAdminRewardPrize(String(p.id), true);
                onNotify(`تم الحذف النهائي لجائزة «${p.name_ar}»`);
                setConfirmDialog(null);
                await loadOverview();
              },
            });
          } else {
            onNotify(msg || 'تعذر حذف الجائزة');
            setConfirmDialog(null);
          }
        }
      },
    });
  };

  // ----- Campaign Actions -----
  const openCreateCampaignModal = () => {
    setEditingCampaignId(null);
    setCampaignForm(createEmptyCampaignForm());
    setCampaignModalOpen(true);
  };

  const openEditCampaignModal = (c: any) => {
    setEditingCampaignId(String(c.id));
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
    setCampaignModalOpen(true);
  };

  const saveCampaign = async () => {
    if (!campaignForm.title_ar.trim()) {
      onNotify('يرجى كتابة اسم الحملة');
      return;
    }
    setSaving(true);
    try {
      if (editingCampaignId) {
        await api.updateAdminRewardCampaign(editingCampaignId, campaignForm);
        onNotify('تم تحديث الحملة بنجاح');
      } else {
        await api.createAdminRewardCampaign(campaignForm);
        onNotify('تم إنشاء الحملة الجديدة بنجاح');
      }
      setCampaignModalOpen(false);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر حفظ الحملة');
    } finally {
      setSaving(false);
    }
  };

  const toggleCampaignActive = async (c: any) => {
    setSaving(true);
    try {
      await api.updateAdminRewardCampaign(String(c.id), { is_active: !c.is_active });
      onNotify(!c.is_active ? `تم تفعيل حملة «${c.title_ar}»` : `تم إيقاف حملة «${c.title_ar}»`);
      await loadOverview();
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تغيير حالة الحملة');
    } finally {
      setSaving(false);
    }
  };

  const requestDeleteCampaign = (c: any) => {
    setConfirmDialog({
      title: `حذف الحملة «${c.title_ar}»`,
      message: 'سيتم حذف الحملة وفك ربطها عن الصناديق والجوائز المرتبطة بها دون حذف الصناديق نفسها.',
      confirmLabel: 'حذف الحملة',
      danger: true,
      onConfirm: async () => {
        await api.deleteAdminRewardCampaign(String(c.id));
        onNotify(`تم حذف الحملة «${c.title_ar}» بنجاح`);
        setConfirmDialog(null);
        await loadOverview();
      },
    });
  };

  // ----- Customer Direct Control Actions -----
  const handleQuickKeysAdjust = async (mode: 'add' | 'set', keysValue: number, customNote?: string) => {
    const cid = selectedCustomerDetail?.customer?.id;
    if (!cid) return;
    setSaving(true);
    try {
      await api.grantAdminReward({
        customer_id: String(cid),
        keys: keysValue,
        mode,
        note_ar: customNote || grantNote || 'تعديل إداري لرصيد المفاتيح',
      });
      onNotify(
        mode === 'set'
          ? `تم تعيين رصيد مفاتيح العميل إلى ${keysValue}`
          : keysValue >= 0
          ? `تمت إضافة ${keysValue} مفتاح إلى رصيد العميل`
          : `تم خصم ${Math.abs(keysValue)} مفتاح من رصيد العميل`
      );
      await Promise.all([loadCustomerDetail(String(cid)), loadCustomers(customerSearch), loadOverview()]);
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تعديل مفاتيح العميل');
    } finally {
      setSaving(false);
    }
  };

  const handleGiftPrizeToCustomer = async () => {
    const cid = selectedCustomerDetail?.customer?.id;
    if (!cid || !giftPrizeId) {
      onNotify('اختر جائزة أولاً لإهدائها للعميل');
      return;
    }
    setSaving(true);
    try {
      await api.grantAdminReward({
        customer_id: String(cid),
        prize_id: giftPrizeId,
        note_ar: grantNote || 'هدية خاصة من إدارة اطلبها',
      });
      setGiftPrizeId('');
      onNotify('تم منح الجائزة للعميل وإرسال إشعار فوري له');
      await Promise.all([loadCustomerDetail(String(cid)), loadCustomers(customerSearch), loadOverview()]);
    } catch (err: any) {
      onNotify(err?.message || 'تعذر إهداء الجائزة');
    } finally {
      setSaving(false);
    }
  };

  const handleApprovalDecision = async (rewardId: string, decision: 'approved' | 'rejected') => {
    setSaving(true);
    try {
      await api.updateCustomerRewardApproval(rewardId, decision);
      onNotify(decision === 'approved' ? 'تم اعتماد الجائزة للعميل بنجاح' : 'تم رفض الجائزة');
      await loadOverview();
      if (selectedCustomerDetail?.customer?.id) {
        await loadCustomerDetail(String(selectedCustomerDetail.customer.id));
      }
    } catch (err: any) {
      onNotify(err?.message || 'تعذر تنفيذ القرار');
    } finally {
      setSaving(false);
    }
  };

  const requestDeleteCustomerReward = (rw: any) => {
    const cid = selectedCustomerDetail?.customer?.id;
    setConfirmDialog({
      title: 'حذف / سحب جائزة من العميل',
      message: `هل تريد حذف الجائزة «${rw.title_ar}» من حساب هذا العميل نهائيًا؟`,
      confirmLabel: 'حذف الجائزة من العميل',
      danger: true,
      onConfirm: async () => {
        await api.deleteAdminCustomerReward(String(rw.id));
        onNotify('تم حذف الجائزة من حساب العميل');
        setConfirmDialog(null);
        await loadOverview();
        if (cid) await loadCustomerDetail(String(cid));
      },
    });
  };

  const handleClearPendingReveal = async () => {
    const cid = selectedCustomerDetail?.customer?.id;
    if (!cid) return;
    setSaving(true);
    try {
      await api.resetAdminCustomerBoxOpens(String(cid), { clear_pending_only: true });
      onNotify('تم إنهاء شاشة الكشف المعلقة بنجاح');
      await loadCustomerDetail(String(cid));
    } catch (err: any) {
      onNotify(err?.message || 'تعذر إنهاء الحالة المعلقة');
    } finally {
      setSaving(false);
    }
  };

  const requestResetCustomerOpens = () => {
    const cid = selectedCustomerDetail?.customer?.id;
    if (!cid) return;
    setConfirmDialog({
      title: 'إعادة تعيين مرات فتح الصناديق',
      message: 'سيتم تصفير سجل فتح الصناديق لهذا العميل ليتمكن من فتح الصناديق المحدودة من جديد (لن تُحذف مفاتيحه الحالية).',
      confirmLabel: 'إعادة تعيين الآن',
      danger: true,
      onConfirm: async () => {
        await api.resetAdminCustomerBoxOpens(String(cid), { clear_pending_only: false });
        onNotify('تمت إعادة تعيين مرات فتح الصناديق للعميل');
        setConfirmDialog(null);
        await Promise.all([loadCustomerDetail(String(cid)), loadOverview()]);
      },
    });
  };

  const executeConfirmDialog = async () => {
    if (!confirmDialog || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmDialog.onConfirm();
    } catch (err: any) {
      onNotify(err?.message || 'حدث خطأ أثناء تنفيذ العملية');
      setConfirmDialog(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="space-y-5" dir={isAr ? 'rtl' : 'ltr'}>
      <RadarAdminPanel onNotify={onNotify} />
      <AbandonedCartAdminPanel onNotify={onNotify} />
      <ScratchCouponAdminPanel onNotify={onNotify} />
      {/* Header & Quick Master Controls */}
      <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#A92224] to-[#D97706] text-white flex items-center justify-center shadow-md shrink-0">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-extrabold text-slate-900">
                  {settingsForm.system_name_ar || 'افتحها من اطلبها'}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                    settingsForm.is_enabled
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${settingsForm.is_enabled ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  {settingsForm.is_enabled ? 'مفعّل ويعمل' : 'متوقف مؤقتًا'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                تحكم كامل وسهل في الصناديق والجوائز ومنتجات الهدايا ومفاتيح العملاء — محفوظة دائمًا في قاعدة البيانات
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openCreatePrizeModal.bind(null, undefined)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#A92224] hover:bg-[#8E1C1E] text-white text-sm font-bold shadow-sm transition-colors"
            >
              <Plus className="w-4 h-4" />
              جائزة جديدة
            </button>
            <button
              type="button"
              onClick={openCreateBoxModal}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold shadow-sm transition-colors"
            >
              <Plus className="w-4 h-4" />
              صندوق جديد
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={toggleMasterSystem}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-sm font-bold border transition-colors ${
                settingsForm.is_enabled
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
              }`}
              title="تشغيل أو إيقاف نظام المكافآت بالكامل"
            >
              <Power className="w-4 h-4" />
              {settingsForm.is_enabled ? 'إيقاف النظام' : 'تشغيل النظام'}
            </button>
            <button
              type="button"
              onClick={loadOverview}
              disabled={loading}
              className="inline-flex items-center justify-center p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
              title="تحديث البيانات"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Compact 4-KPI Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-100">
          <div className="rounded-2xl bg-amber-50/70 border border-amber-200/60 px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-amber-800">المفاتيح الحالية / الإجمالية</p>
              <p className="text-xl font-black text-slate-900 mt-0.5">
                {Number(analytics.available_keys_outstanding || 0)}
                <span className="text-xs font-semibold text-slate-500 mr-1.5">
                  / {Number(analytics.total_keys_awarded || 0)}
                </span>
              </p>
            </div>
            <KeyRound className="w-7 h-7 text-amber-600/80" />
          </div>
          <div className="rounded-2xl bg-rose-50/70 border border-rose-200/60 px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-[#A92224]">الصناديق النشطة / المفتوحة</p>
              <p className="text-xl font-black text-slate-900 mt-0.5">
                {Number(analytics.active_boxes_count || 0)}
                <span className="text-xs font-semibold text-slate-500 mr-1.5">
                  ({Number(analytics.boxes_opened || 0)} فتحة)
                </span>
              </p>
            </div>
            <Gift className="w-7 h-7 text-[#A92224]/80" />
          </div>
          <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200/60 px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-emerald-800">جوائز متاحة / مستخدمة</p>
              <p className="text-xl font-black text-slate-900 mt-0.5">
                {Number(analytics.rewards_available || 0)}
                <span className="text-xs font-semibold text-slate-500 mr-1.5">
                  / {Number(analytics.rewards_used || 0)} مستخدمة
                </span>
              </p>
            </div>
            <Award className="w-7 h-7 text-emerald-600/80" />
          </div>
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-slate-600">التكلفة الفعلية للجوائز</p>
              <p className="text-xl font-black text-slate-900 mt-0.5">
                {Number(analytics.actual_rewards_cost || 0).toFixed(0)}
                <span className="text-xs font-bold text-slate-500 mr-1">ج.م</span>
              </p>
            </div>
            <ShieldCheck className="w-7 h-7 text-slate-500" />
          </div>
        </div>
      </div>

      {/* Pending Approvals Alert Banner (shown whenever any reward awaits admin approval) */}
      {pendingApprovals.length > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-900 font-extrabold text-sm">
            <Clock className="w-4 h-4" />
            توجد {pendingApprovals.length} جائزة بانتظار موافقة الإدارة
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingApprovals.map((rw) => (
              <div
                key={rw.id}
                className="bg-white rounded-xl border border-amber-200 p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{rw.title_ar}</p>
                  <p className="text-xs text-slate-500 truncate">
                    العميل: {rw.customer_name || 'عميل'} ({rw.customer_phone || '—'})
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleApprovalDecision(String(rw.id), 'approved')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    اعتماد
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleApprovalDecision(String(rw.id), 'rejected')}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                  >
                    رفض
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4 Clean Navigation Tabs */}
      <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-slate-200/80 shadow-sm">
        {[
          { id: 'boxes_prizes' as AdminRewardsTab, label: `الصناديق والجوائز (${boxes.length} / ${prizes.length})`, icon: Gift },
          { id: 'customers' as AdminRewardsTab, label: 'العملاء والمفاتيح', icon: Users },
          { id: 'campaigns' as AdminRewardsTab, label: `الحملات (${campaigns.length})`, icon: Megaphone },
          { id: 'settings' as AdminRewardsTab, label: 'الإعدادات والتقارير', icon: Settings },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
                active
                  ? 'bg-[#A92224] text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* ============================================================ */}
      {/* TAB 1: BOXES & PRIZES (Unified, Visual, 1-Click Controls)    */}
      {/* ============================================================ */}
      {tab === 'boxes_prizes' && (
        <div className="space-y-6">
          {/* Section A: Boxes */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Gift className="w-5 h-5 text-[#A92224]" />
                  صناديق المكافآت ({boxes.length})
                </h3>
                <p className="text-xs text-slate-500">
                  يمكنك تشغيل أو إيقاف أو حذف أي صندوق، وإضافة أو إزالة الجوائز منه مباشرة بضغطة واحدة
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateBoxModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm"
              >
                <Plus className="w-4 h-4" />
                إضافة صندوق
              </button>
            </div>

            {boxes.length === 0 ? (
              <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center">
                <p className="text-sm font-bold text-slate-700">لا توجد صناديق مكافآت حاليًا</p>
                <p className="text-xs text-slate-500 mt-1">اضغط على «صندوق جديد» لإنشاء أول صندوق وربط الجوائز به</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {boxes.map((box) => {
                  const boxPrizes: any[] = box.prizes || [];
                  const linkedIds = new Set(boxPrizes.map((p) => String(p.id)));
                  const unlinkedPrizes = prizes.filter((p) => !linkedIds.has(String(p.id)));
                  const themeObj = BOX_THEMES.find((t) => t.value === box.design_theme) || BOX_THEMES[0];
                  const attachDraft = attachSelectionByBox[String(box.id)] || { prizeId: '', weight: 20 };

                  return (
                    <div
                      key={box.id}
                      className={`rounded-2xl bg-white border shadow-sm overflow-hidden transition-all ${
                        box.is_active ? 'border-slate-200' : 'border-slate-200 opacity-75'
                      }`}
                    >
                      {/* Colored top strip */}
                      <div className={`bg-gradient-to-l ${themeObj.accent} text-white px-4 py-3 flex items-center justify-between gap-3`}>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-extrabold text-base truncate">{box.name_ar}</h4>
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                box.is_active ? 'bg-white/20 text-white' : 'bg-black/30 text-white/80'
                              }`}
                            >
                              {box.is_active ? 'نشط' : 'متوقف'}
                            </span>
                          </div>
                          {box.description_ar && (
                            <p className="text-xs text-white/85 truncate mt-0.5">{box.description_ar}</p>
                          )}
                        </div>
                        <div className="text-left shrink-0 bg-black/20 rounded-xl px-3 py-1.5">
                          <div className="flex items-center gap-1 text-amber-200 font-black text-sm">
                            <KeyRound className="w-3.5 h-3.5" />
                            {box.required_keys}
                          </div>
                          <div className="text-[10px] text-white/80">مفاتيح للفتح</div>
                        </div>
                      </div>

                      {/* Box Actions & Meta */}
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          <span className="font-semibold">مرات الفتح: {Number(box.total_opens || 0)}</span>
                          {box.campaign_title_ar && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 font-bold text-[11px]">
                              حملة: {box.campaign_title_ar}
                            </span>
                          )}
                          {Number(box.max_opens_per_customer || 0) > 0 && (
                            <span className="px-2 py-0.5 rounded-lg bg-slate-200 text-slate-700 font-semibold text-[11px]">
                              حد العميل: {box.max_opens_per_customer}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => toggleBoxActive(box)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                              box.is_active
                                ? 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            {box.is_active ? 'إيقاف' : 'تفعيل'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditBoxModal(box)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            تعديل
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => requestDeleteBox(box)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            حذف
                          </button>
                        </div>
                      </div>

                      {/* Prizes inside this box (inline detach + inline attach) */}
                      <div className="p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold text-slate-700">
                            الجوائز داخل الصندوق ({boxPrizes.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => openCreatePrizeModal(String(box.id))}
                            className="text-[11px] font-bold text-[#A92224] hover:underline inline-flex items-center gap-0.5"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            إنشاء جائزة جديدة هنا
                          </button>
                        </div>

                        {boxPrizes.length === 0 ? (
                          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 font-semibold">
                            هذا الصندوق فارغ — أضف جائزة واحدة على الأقل ليتمكن العملاء من فتحه.
                          </div>
                        ) : (
                          <div className="space-y-1.5 max-h-48 overflow-y-auto pl-1">
                            {boxPrizes.map((bp) => (
                              <div
                                key={bp.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/70"
                              >
                                <div className="min-w-0 flex items-center gap-2">
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      bp.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                                    }`}
                                  />
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-900 truncate">{bp.name_ar}</p>
                                    <p className="text-[11px] text-slate-500 truncate">
                                      {bp.reward_type_label_ar} • وزن الظهور: {bp.drop_weight}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleDetachPrizeFromBox(String(box.id), String(bp.id))}
                                  className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
                                  title="إزالة الجائزة من هذا الصندوق"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Quick inline attach existing prize */}
                        {unlinkedPrizes.length > 0 && (
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                            <select
                              value={attachDraft.prizeId}
                              onChange={(e) =>
                                setAttachSelectionByBox((prev) => ({
                                  ...prev,
                                  [String(box.id)]: { ...attachDraft, prizeId: e.target.value },
                                }))
                              }
                              className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#A92224]/20"
                            >
                              <option value="">+ اختر جائزة جاهزة لإضافتها للصندوق...</option>
                              {unlinkedPrizes.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name_ar} ({p.product_name_ar ? `منتج: ${p.product_name_ar}` : p.reward_type_label_ar})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={saving || !attachDraft.prizeId}
                              onClick={() => handleAttachPrizeToBox(String(box.id))}
                              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold shrink-0"
                            >
                              إضافة
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section B: Prizes Library */}
          <div className="rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Award className="w-5 h-5 text-amber-600" />
                  مكتبة الجوائز ({prizes.length})
                </h3>
                <p className="text-xs text-slate-500">
                  أضف جوائز خصم أو توصيل مجاني أو منتجات هدية من متاجر المنصة، وعدّلها أو احذفها في أي وقت
                </p>
              </div>
              <button
                type="button"
                onClick={() => openCreatePrizeModal()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#A92224] hover:bg-[#8E1C1E] text-white text-xs font-bold shadow-sm"
              >
                <Plus className="w-4 h-4" />
                إضافة جائزة جديدة
              </button>
            </div>

            {/* Search & Quick Filter Chips */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={prizeSearch}
                  onChange={(e) => setPrizeSearch(e.target.value)}
                  placeholder="ابحث باسم الجائزة أو المنتج أو المتجر..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pr-9 pl-3 py-2 text-xs font-medium text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A92224]/20"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'all', label: 'الكل' },
                  { id: 'gifts', label: 'منتجات وهدايا' },
                  { id: 'discounts', label: 'خصومات وتوصيل' },
                  { id: 'active', label: 'النشطة' },
                  { id: 'inactive', label: 'المتوقفة' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setPrizeFilter(f.id as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                      prizeFilter === f.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Prizes Grid */}
            {filteredPrizes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">
                لا توجد جوائز مطابقة للبحث الحالي
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {filteredPrizes.map((p) => {
                  const thumb = p.product_image_url || p.image_url || '';
                  const linkedBoxIds: string[] = Array.isArray(p.box_ids) ? p.box_ids : [];
                  return (
                    <div
                      key={p.id}
                      className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-all ${
                        p.is_active
                          ? 'bg-white border-slate-200 hover:border-slate-300'
                          : 'bg-slate-50 border-slate-200/70 opacity-75'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start gap-3">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={p.name_ar}
                              referrerPolicy="no-referrer"
                              className="w-14 h-14 rounded-xl object-cover border border-slate-200 shrink-0 bg-slate-100"
                            />
                          ) : (
                            <div className="w-14 h-14 rounded-xl bg-amber-50 border border-amber-200/70 text-amber-700 flex items-center justify-center shrink-0">
                              {PRODUCT_GIFT_TYPES.has(p.reward_type) ? (
                                <Package className="w-6 h-6" />
                              ) : (
                                <Gift className="w-6 h-6" />
                              )}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                                {p.reward_type_label_ar || p.reward_type}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-lg ${
                                  p.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {p.is_active ? 'نشطة' : 'متوقفة'}
                              </span>
                            </div>
                            <h4 className="font-extrabold text-sm text-slate-900 mt-1 line-clamp-1">{p.name_ar}</h4>
                            <p className="text-xs font-bold text-[#A92224] mt-0.5">{summarizePrizeValue(p)}</p>
                          </div>
                        </div>

                        {/* Linked Real Product Banner */}
                        {p.product_id && (
                          <div className="rounded-xl bg-emerald-50/80 border border-emerald-200/70 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="font-bold text-emerald-900 truncate flex items-center gap-1">
                                <Package className="w-3.5 h-3.5 shrink-0" />
                                {p.product_name_ar || p.gift_item_name_ar}
                              </div>
                              {p.product_merchant_name_ar && (
                                <div className="text-[11px] text-emerald-700 truncate">
                                  متجر: {p.product_merchant_name_ar}
                                </div>
                              )}
                            </div>
                            {Number(p.product_price || 0) > 0 && (
                              <span className="font-extrabold text-emerald-800 shrink-0">
                                {Number(p.product_price)} ج.م
                              </span>
                            )}
                          </div>
                        )}

                        {/* Linked Boxes Chips */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {linkedBoxIds.length > 0 ? (
                            linkedBoxIds.map((bid) => (
                              <span
                                key={bid}
                                className="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold"
                              >
                                صندوق: {boxNameMap.get(String(bid)) || 'صندوق'}
                              </span>
                            ))
                          ) : (
                            <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 font-semibold">
                              غير مربوطة بصندوق بعد
                            </span>
                          )}
                          <span className="text-slate-400 mr-auto">
                            مُنحت: {Number(p.claimed_quantity || 0)}
                            {Number(p.total_quantity || 0) > 0 ? ` / ${p.total_quantity}` : ''}
                          </span>
                        </div>
                      </div>

                      {/* Prize Card Actions */}
                      <div className="flex items-center gap-1.5 pt-2.5 border-t border-slate-100">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => togglePrizeActive(p)}
                          className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold border transition-colors ${
                            p.is_active
                              ? 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          {p.is_active ? 'إيقاف' : 'تفعيل'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditPrizeModal(p)}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          تعديل
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => requestDeletePrize(p)}
                          className="inline-flex items-center justify-center p-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors"
                          title="حذف الجائزة نهائيًا"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 2: CUSTOMERS & KEYS FULL CONTROL                         */}
      {/* ============================================================ */}
      {tab === 'customers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Customer Search & List */}
          <div className="lg:col-span-5 rounded-3xl bg-white border border-slate-200/80 shadow-sm p-4 space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') loadCustomers(customerSearch);
                  }}
                  placeholder="ابحث بالاسم أو رقم الهاتف أو البريد..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pr-9 pl-3 py-2 text-xs font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#A92224]/20"
                />
              </div>
              <button
                type="button"
                onClick={() => loadCustomers(customerSearch)}
                className="px-3.5 py-2 rounded-xl bg-[#A92224] text-white text-xs font-bold shrink-0"
              >
                بحث
              </button>
            </div>

            <div className="space-y-1.5 max-h-[540px] overflow-y-auto pl-1">
              {loadingCustomers ? (
                <div className="py-10 text-center text-xs text-slate-500">جاري تحميل العملاء...</div>
              ) : customersList.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">لا يوجد عملاء مطابقون للبحث</div>
              ) : (
                customersList.map((c) => {
                  const selected = String(selectedCustomerDetail?.customer?.id || '') === String(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => loadCustomerDetail(String(c.id))}
                      className={`w-full text-right rounded-2xl border p-3 transition-all flex items-center justify-between gap-3 ${
                        selected
                          ? 'bg-rose-50/70 border-[#A92224] shadow-sm'
                          : 'bg-white border-slate-200/80 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-slate-900 truncate">{c.full_name || 'عميل'}</p>
                        <p className="text-xs text-slate-500 truncate">{c.phone || c.email || '—'}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-100 text-amber-900 text-xs font-black">
                          <KeyRound className="w-3.5 h-3.5" />
                          {Number(c.available_keys || 0)}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">
                          <Gift className="w-3.5 h-3.5" />
                          {Number(c.available_rewards_count || 0)}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Selected Customer Control Panel */}
          <div className="lg:col-span-7 rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5">
            {loadingCustomerDetail ? (
              <div className="py-16 text-center text-sm text-slate-500">جاري تحميل ملف العميل...</div>
            ) : !selectedCustomerDetail ? (
              <div className="py-16 text-center space-y-2">
                <Users className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-700">اختر عميلاً من القائمة للتحكم الكامل في مفاتيحه وجوائزه</p>
                <p className="text-xs text-slate-500">
                  يمكنك زيادة أو خصم أو تعيين رصيد المفاتيح بالضبط، إهداء جائزة مباشرة، حذف جائزة، أو إعادة تعيين فتح الصناديق
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Customer Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <h3 className="text-lg font-extrabold text-slate-900">
                      {selectedCustomerDetail.customer?.full_name || 'عميل'}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {selectedCustomerDetail.customer?.phone || selectedCustomerDetail.customer?.email || '—'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-2 text-center">
                      <div className="text-xl font-black text-amber-800">
                        {Number(selectedCustomerDetail.account?.available_keys || 0)}
                      </div>
                      <div className="text-[10px] font-bold text-amber-700">مفاتيح متاحة</div>
                    </div>
                    <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-2 text-center">
                      <div className="text-xl font-black text-slate-800">
                        {Number(selectedCustomerDetail.account?.total_boxes_opened || 0)}
                      </div>
                      <div className="text-[10px] font-bold text-slate-600">صناديق مفتوحة</div>
                    </div>
                  </div>
                </div>

                {/* Instant Keys Controls */}
                <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-amber-600" />
                      التحكم السريع في رصيد المفاتيح
                    </h4>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[1, 3, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          disabled={saving}
                          onClick={() => handleQuickKeysAdjust('add', n, `إضافة سريعة +${n} مفاتيح من الإدارة`)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                        >
                          +{n}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleQuickKeysAdjust('add', -1, 'خصم إداري -1 مفتاح')}
                        className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold"
                      >
                        -1
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleQuickKeysAdjust('set', 0, 'تصفير رصيد المفاتيح من الإدارة')}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                      >
                        تصفير (0)
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                      <label className="text-[11px] font-bold text-slate-600 block">تعيين رصيد المفاتيح بالضبط</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          value={exactKeysInput}
                          onChange={(e) => setExactKeysInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold"
                        />
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleQuickKeysAdjust('set', Math.max(0, Number(exactKeysInput || 0)))}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0"
                        >
                          تعيين
                        </button>
                      </div>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                      <label className="text-[11px] font-bold text-slate-600 block">إضافة أو خصم عدد مخصص (مثل 10 أو -2)</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          value={deltaKeysInput}
                          onChange={(e) => setDeltaKeysInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold"
                        />
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleQuickKeysAdjust('add', Number(deltaKeysInput || 0))}
                          className="px-3 py-1.5 rounded-lg bg-[#A92224] hover:bg-[#8E1C1E] text-white text-xs font-bold shrink-0"
                        >
                          تطبيق
                        </button>
                      </div>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={grantNote}
                    onChange={(e) => setGrantNote(e.target.value)}
                    placeholder="سبب التعديل أو رسالة للعميل..."
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium"
                  />
                </div>

                {/* Direct Prize Gift + Box Reset Controls */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-4 space-y-2.5">
                    <h4 className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                      <Gift className="w-4 h-4" />
                      إهداء جائزة مباشرة للعميل
                    </h4>
                    <select
                      value={giftPrizeId}
                      onChange={(e) => setGiftPrizeId(e.target.value)}
                      className="w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs font-semibold"
                    >
                      <option value="">اختر الجائزة...</option>
                      {prizes.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name_ar} — {summarizePrizeValue(p)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={saving || !giftPrizeId}
                      onClick={handleGiftPrizeToCustomer}
                      className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-xs font-bold"
                    >
                      منح الجائزة الآن
                    </button>
                  </div>

                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                    <h4 className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                      <RotateCcw className="w-4 h-4" />
                      صلاحيات إعادة تعيين الصناديق
                    </h4>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleClearPendingReveal}
                      className="w-full py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold"
                    >
                      إنهاء شاشة الكشف المعلقة للعميل
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={requestResetCustomerOpens}
                      className="w-full py-2 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold"
                    >
                      إعادة تعيين عدد مرات فتح الصناديق
                    </button>
                  </div>
                </div>

                {/* Customer Rewards List with Delete/Revoke */}
                <div className="space-y-2.5">
                  <h4 className="text-sm font-extrabold text-slate-900">
                    جوائز العميل ({(selectedCustomerDetail.rewards || []).length})
                  </h4>
                  {(selectedCustomerDetail.rewards || []).length === 0 ? (
                    <p className="text-xs text-slate-500 py-3">لا توجد جوائز في حساب هذا العميل بعد</p>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto pl-1">
                      {(selectedCustomerDetail.rewards || []).map((rw: any) => (
                        <div
                          key={rw.id}
                          className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3 bg-white"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-extrabold text-slate-900">{rw.title_ar}</span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  rw.status === 'available'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : rw.status === 'used'
                                    ? 'bg-blue-50 text-blue-700'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {rw.status === 'available'
                                  ? 'متاحة'
                                  : rw.status === 'used'
                                  ? 'مستخدمة'
                                  : rw.status === 'expired'
                                  ? 'منتهية'
                                  : rw.status}
                              </span>
                              {rw.approval_status === 'pending' && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                  بانتظار الاعتماد
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              كود: {rw.reward_code} • {rw.source_note_ar || rw.reward_type}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {rw.approval_status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleApprovalDecision(String(rw.id), 'approved')}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                                >
                                  اعتماد
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleApprovalDecision(String(rw.id), 'rejected')}
                                  className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-bold"
                                >
                                  رفض
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => requestDeleteCustomerReward(rw)}
                              className="p-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200"
                              title="حذف / سحب الجائزة من العميل"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 3: CAMPAIGNS                                             */}
      {/* ============================================================ */}
      {tab === 'campaigns' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">الحملات التسويقية والمواسم</h3>
              <p className="text-xs text-slate-500">اربط الصناديق بمواسم أو عروض مفاتيح مضاعفة بميزانية محددة</p>
            </div>
            <button
              type="button"
              onClick={openCreateCampaignModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#A92224] hover:bg-[#8E1C1E] text-white text-xs font-bold shadow-sm"
            >
              <Plus className="w-4 h-4" />
              حملة جديدة
            </button>
          </div>

          {campaigns.length === 0 ? (
            <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              لا توجد حملات حاليًا
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {campaigns.map((c) => (
                <div
                  key={c.id}
                  className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-extrabold text-base text-slate-900">{c.title_ar}</h4>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              c.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {c.is_active ? 'نشطة' : 'متوقفة'}
                          </span>
                        </div>
                        {c.description_ar && <p className="text-xs text-slate-500 mt-1">{c.description_ar}</p>}
                      </div>
                      {c.code && (
                        <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-mono font-bold">
                          {c.code}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                      <div className="rounded-xl bg-slate-50 p-2">
                        <div className="text-xs font-black text-slate-900">+{Number(c.bonus_keys_per_order || 0)}</div>
                        <div className="text-[10px] text-slate-500">مفاتيح إضافية</div>
                      </div>
                      <div className="rounded-xl bg-slate-50 p-2">
                        <div className="text-xs font-black text-slate-900">
                          {Number(c.budget_limit || 0) > 0 ? `${c.budget_limit} ج.م` : 'مفتوحة'}
                        </div>
                        <div className="text-[10px] text-slate-500">الميزانية</div>
                      </div>
                      <div className="rounded-xl bg-slate-50 p-2">
                        <div className="text-xs font-black text-slate-900">{Number(c.spent_budget || 0)} ج.م</div>
                        <div className="text-[10px] text-slate-500">المصروف</div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-2.5 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => toggleCampaignActive(c)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl text-xs font-bold bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700"
                    >
                      <Power className="w-3.5 h-3.5" />
                      {c.is_active ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditCampaignModal(c)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      تعديل
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => requestDeleteCampaign(c)}
                      className="inline-flex items-center justify-center p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
                      title="حذف الحملة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 4: SETTINGS & REPORTS                                    */}
      {/* ============================================================ */}
      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">إعدادات قواعد المفاتيح والنظام</h3>
              <button
                type="button"
                disabled={saving}
                onClick={saveSettings}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#A92224] hover:bg-[#8E1C1E] text-white text-xs font-bold shadow-sm"
              >
                <Save className="w-4 h-4" />
                {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">اسم النظام بالعربية</label>
                <input
                  type="text"
                  value={settingsForm.system_name_ar}
                  onChange={(e) => setSettingsForm({ ...settingsForm, system_name_ar: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">عدد المفاتيح لكل طلب مكتمل</label>
                <input
                  type="number"
                  min={0}
                  value={settingsForm.keys_per_completed_order}
                  onChange={(e) => setSettingsForm({ ...settingsForm, keys_per_completed_order: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">قيمة الطلب لمنح مفاتيح إضافية (ج.م)</label>
                <input
                  type="number"
                  min={0}
                  value={settingsForm.bonus_order_threshold}
                  onChange={(e) => setSettingsForm({ ...settingsForm, bonus_order_threshold: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">عدد المفاتيح الإضافية عند تجاوز القيمة</label>
                <input
                  type="number"
                  min={0}
                  value={settingsForm.bonus_keys_on_threshold}
                  onChange={(e) => setSettingsForm({ ...settingsForm, bonus_keys_on_threshold: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الحد الأقصى للمفاتيح في رصيد العميل</label>
                <input
                  type="number"
                  min={1}
                  value={settingsForm.max_keys_per_customer}
                  onChange={(e) => setSettingsForm({ ...settingsForm, max_keys_per_customer: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">وصف مختصر يظهر للعملاء</label>
                <input
                  type="text"
                  value={settingsForm.description_ar}
                  onChange={(e) => setSettingsForm({ ...settingsForm, description_ar: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
              {[
                { key: 'show_on_home', label: 'إظهار بالرئيسية' },
                { key: 'notifications_enabled', label: 'إشعارات الجوائز' },
                { key: 'animations_enabled', label: 'الرسوم المتحركة' },
                { key: 'sound_effects_enabled', label: 'المؤثرات الصوتية' },
              ].map((t) => (
                <label
                  key={t.key}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 cursor-pointer hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(settingsForm[t.key])}
                    onChange={(e) => setSettingsForm({ ...settingsForm, [t.key]: e.target.checked })}
                    className="rounded text-[#A92224]"
                  />
                  <span className="text-xs font-bold text-slate-700">{t.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-3xl bg-white border border-slate-200/80 shadow-sm p-5 space-y-4">
            <h3 className="text-base font-extrabold text-slate-900">سجل أحدث العمليات الإدارية</h3>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد عمليات مسجلة بعد</p>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pl-1">
                {auditLogs.slice(0, 25).map((log: any) => (
                  <div key={log.id} className="rounded-xl bg-slate-50 border border-slate-200/70 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">{log.action_type}</span>
                      <span className="text-[10px] text-slate-400">
                        {log.created_at ? new Date(log.created_at).toLocaleString('ar-EG') : ''}
                      </span>
                    </div>
                    {log.details_ar && <p className="text-[11px] text-slate-600 mt-0.5">{log.details_ar}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL 1: CREATE / EDIT PRIZE (with Real Product Picker)      */}
      {/* ============================================================ */}
      {prizeModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#A92224] text-white flex items-center justify-center">
                  <Gift className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {editingPrizeId ? 'تعديل الجائزة' : 'إنشاء جائزة جديدة'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    اختر نوع الجائزة، واربطها بمنتج حقيقي من المتاجر أو قيمة خصم، وحدد الصناديق
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPrizeModalOpen(false)}
                className="p-2 rounded-xl hover:bg-slate-200 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* Step 1: Quick Type Picker + All 18 Types Dropdown */}
              <div className="space-y-2.5">
                <label className="text-xs font-extrabold text-slate-800 block">1. اختر نوع الجائزة</label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {QUICK_PRIZE_TYPES.map((qt) => {
                    const active = prizeForm.reward_type === qt.key;
                    return (
                      <button
                        key={qt.key}
                        type="button"
                        onClick={() => handleSelectRewardType(qt.key)}
                        className={`rounded-2xl border p-2.5 text-right transition-all ${
                          active
                            ? 'bg-rose-50 border-[#A92224] ring-2 ring-[#A92224]/20'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-lg">{qt.icon}</div>
                        <div className="text-xs font-extrabold text-slate-900 mt-1">{qt.label}</div>
                        <div className="text-[10px] text-slate-500">{qt.desc}</div>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-500 shrink-0">أو اختر من جميع الأنواع (18 نوع):</span>
                  <select
                    value={prizeForm.reward_type}
                    onChange={(e) => handleSelectRewardType(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800"
                  >
                    {rewardTypes.map((rt) => (
                      <option key={rt.key} value={rt.key}>
                        {rt.label_ar}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Step 2: Real Store Product Picker (Auto-shown for Gift/BOGO/Merchant Gift/Threshold Gift) */}
              {shouldShowProductPicker ? (
                <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <Package className="w-4 h-4 text-emerald-700" />
                      <span className="text-xs font-extrabold text-emerald-950">
                        2. اختر المنتج الهدية الحقيقي من متاجر المنصة
                      </span>
                    </div>
                    <span className="text-[11px] text-emerald-800 font-semibold">
                      يُضاف للسلة بسعر 0 ج.م عند استخدام العميل للجائزة
                    </span>
                  </div>

                  {/* Selected Product Highlight Card */}
                  {selectedProductPreview && (
                    <div className="rounded-xl bg-white border-2 border-emerald-500 p-3 flex items-center justify-between gap-3 shadow-xs">
                      <div className="flex items-center gap-3 min-w-0">
                        {selectedProductPreview.image_url ? (
                          <img
                            src={selectedProductPreview.image_url}
                            alt={selectedProductPreview.name_ar}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                            <Package className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span className="text-sm font-extrabold text-slate-900 truncate">
                              {selectedProductPreview.name_ar}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 truncate">
                            {selectedProductPreview.merchant_name_ar || 'متجر بالمنصة'}
                            {selectedProductPreview.effective_price > 0
                              ? ` • السعر الأصلي: ${selectedProductPreview.effective_price} ج.م`
                              : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearPickedProduct}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 shrink-0"
                      >
                        تغيير / إزالة
                      </button>
                    </div>
                  )}

                  {/* Search & Merchant Filter for Products */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <div className="sm:col-span-5 relative">
                      <Store className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                      <select
                        value={productMerchantFilter}
                        onChange={(e) => setProductMerchantFilter(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white pr-8 pl-3 py-2 text-xs font-bold text-slate-700"
                      >
                        <option value="">كل المتاجر ({merchants.length})</option>
                        {merchants.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.business_name_ar}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-7 relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={productSearchQuery}
                        onChange={(e) => setProductSearchQuery(e.target.value)}
                        placeholder="اكتب اسم المنتج للبحث الفوري في المتاجر..."
                        className="w-full rounded-xl border border-slate-200 bg-white pr-8 pl-3 py-2 text-xs font-semibold"
                      />
                    </div>
                  </div>

                  {/* Product Results Grid */}
                  <div className="max-h-52 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pl-1">
                    {productSearching ? (
                      <div className="col-span-full py-6 text-center text-xs text-slate-500">
                        جاري البحث في منتجات المتاجر...
                      </div>
                    ) : productResults.length === 0 ? (
                      <div className="col-span-full py-6 text-center text-xs text-slate-500">
                        لا توجد منتجات مطابقة — جرّب تغيير المتجر أو كلمة البحث
                      </div>
                    ) : (
                      productResults.map((prod) => {
                        const isPicked = String(prizeForm.product_id) === String(prod.id);
                        return (
                          <button
                            key={prod.id}
                            type="button"
                            onClick={() => handlePickProduct(prod)}
                            className={`text-right rounded-xl border p-2.5 flex items-center gap-2.5 transition-all ${
                              isPicked
                                ? 'bg-emerald-100/70 border-emerald-500 ring-1 ring-emerald-500'
                                : 'bg-white border-slate-200 hover:border-emerald-400'
                            }`}
                          >
                            {prod.image_url ? (
                              <img
                                src={prod.image_url}
                                alt={prod.name_ar}
                                referrerPolicy="no-referrer"
                                className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                              />
                            ) : (
                              <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
                                <Package className="w-5 h-5" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-extrabold text-slate-900 truncate">{prod.name_ar}</p>
                              <p className="text-[11px] text-slate-500 truncate">{prod.merchant_name_ar || 'متجر'}</p>
                              <div className="flex items-center justify-between mt-0.5">
                                <span className="text-xs font-black text-[#A92224]">{prod.effective_price} ج.م</span>
                                {!prod.is_available && (
                                  <span className="text-[10px] text-amber-700 font-bold">غير متوفر</span>
                                )}
                              </div>
                            </div>
                            {isPicked && <Check className="w-4 h-4 text-emerald-700 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* Manual gift name fallback + store restriction toggle */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        اسم الهدية الظاهر في السلة
                      </label>
                      <input
                        type="text"
                        value={prizeForm.gift_item_name_ar}
                        onChange={(e) => setPrizeForm({ ...prizeForm, gift_item_name_ar: e.target.value })}
                        placeholder="يُملأ تلقائيًا عند اختيار المنتج"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        تقييد بمتجر معين (اختياري)
                      </label>
                      <select
                        value={prizeForm.merchant_id}
                        onChange={(e) => setPrizeForm({ ...prizeForm, merchant_id: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                      >
                        <option value="">متاحة مع أي متجر</option>
                        {merchants.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.business_name_ar}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setPrizeShowProductPickerAnyway(true)}
                    className="text-xs font-bold text-emerald-700 hover:underline inline-flex items-center gap-1"
                  >
                    <Package className="w-3.5 h-3.5" />
                    ربط منتج معين من المتاجر بهذه الجائزة (اختياري)
                  </button>
                </div>
              )}

              {/* Step 3: Essential Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="text-xs font-extrabold text-slate-800 block mb-1">اسم الجائزة (يظهر للعميل) *</label>
                  <input
                    type="text"
                    value={prizeForm.name_ar}
                    onChange={(e) => setPrizeForm({ ...prizeForm, name_ar: e.target.value })}
                    placeholder="مثلاً: وجبة هدية مجانية أو خصم 30 ج.م"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-bold"
                  />
                </div>

                {/* Dynamic Value Fields based on reward type */}
                {!PRODUCT_GIFT_TYPES.has(prizeForm.reward_type) &&
                  prizeForm.reward_type !== 'free_delivery' &&
                  prizeForm.reward_type !== 'free_upgrade' && (
                    <>
                      <div>
                        <label className="text-xs font-bold text-slate-700 block mb-1">
                          {prizeForm.value_type === 'percentage' || prizeForm.reward_type === 'percentage_discount'
                            ? 'نسبة الخصم (%)'
                            : 'قيمة الخصم (ج.م)'}
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={prizeForm.discount_value}
                          onChange={(e) => setPrizeForm({ ...prizeForm, discount_value: Number(e.target.value) })}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-bold text-slate-700 block mb-1">
                          الحد الأقصى للخصم (0 = بلا حد)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={prizeForm.max_discount_cap}
                          onChange={(e) => setPrizeForm({ ...prizeForm, max_discount_cap: Number(e.target.value) })}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                        />
                      </div>
                    </>
                  )}

                {prizeForm.reward_type === 'free_upgrade' && (
                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold text-slate-700 block mb-1">وصف الترقية المجانية</label>
                    <input
                      type="text"
                      value={prizeForm.upgrade_label_ar}
                      onChange={(e) => setPrizeForm({ ...prizeForm, upgrade_label_ar: e.target.value })}
                      placeholder="مثلاً: ترقية مجانية للحجم العائلي أو توصيل VIP"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
                    />
                  </div>
                )}

                {prizeForm.reward_type === 'merchant_coupon' && (
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">المتجر المحدد للكوبون</label>
                    <select
                      value={prizeForm.merchant_id}
                      onChange={(e) => setPrizeForm({ ...prizeForm, merchant_id: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                    >
                      <option value="">اختر المتجر...</option>
                      {merchants.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.business_name_ar}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {prizeForm.reward_type === 'category_coupon' && (
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">القسم المحدد للكوبون</label>
                    <select
                      value={prizeForm.category_id}
                      onChange={(e) => setPrizeForm({ ...prizeForm, category_id: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                    >
                      <option value="">اختر القسم...</option>
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name_ar}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    الحد الأدنى للطلب لاستخدام الجائزة (0 = بدون حد)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={prizeForm.min_order_amount}
                    onChange={(e) => setPrizeForm({ ...prizeForm, min_order_amount: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">مدة صلاحية الجائزة (بالأيام)</label>
                  <input
                    type="number"
                    min={1}
                    value={prizeForm.validity_days}
                    onChange={(e) => setPrizeForm({ ...prizeForm, validity_days: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700 block mb-1">وصف مختصر (اختياري)</label>
                  <input
                    type="text"
                    value={prizeForm.description_ar}
                    onChange={(e) => setPrizeForm({ ...prizeForm, description_ar: e.target.value })}
                    placeholder="يظهر للعميل عند فتح الصندوق وفي قسم مكافآتي"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {/* Step 4: Link to Boxes (Works on BOTH Create & Edit!) */}
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold text-slate-800">
                    الصناديق التي تحتوي على هذه الجائزة
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-600">وزن احتمالية الظهور:</span>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={prizeForm.weight}
                      onChange={(e) => setPrizeForm({ ...prizeForm, weight: Number(e.target.value) })}
                      className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-center"
                    />
                  </div>
                </div>
                {boxes.length === 0 ? (
                  <p className="text-xs text-slate-500">لا توجد صناديق بعد — يمكنك حفظ الجائزة وإضافتها لاحقًا لأي صندوق</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {boxes.map((b) => {
                      const checked = (prizeForm.box_ids || []).includes(String(b.id));
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            const id = String(b.id);
                            setPrizeForm((prev: any) => ({
                              ...prev,
                              box_ids: checked
                                ? prev.box_ids.filter((x: string) => x !== id)
                                : [...prev.box_ids, id],
                            }));
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                            checked
                              ? 'bg-[#A92224] text-white border-[#A92224]'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                          {b.name_ar}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 5: Collapsible Advanced Settings */}
              <div className="rounded-2xl border border-slate-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPrizeShowAdvanced((v) => !v)}
                  className="w-full px-4 py-3 bg-slate-50 flex items-center justify-between text-xs font-extrabold text-slate-700 hover:bg-slate-100"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <SlidersHorizontal className="w-4 h-4" />
                    إعدادات متقدمة (الكمية، الميزانية، الفئة المستهدفة، التواريخ)
                  </span>
                  {prizeShowAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {prizeShowAdvanced && (
                  <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">الكمية المتاحة (0 = غير محدود)</label>
                      <input
                        type="number"
                        min={0}
                        value={prizeForm.total_quantity}
                        onChange={(e) => setPrizeForm({ ...prizeForm, total_quantity: Number(e.target.value) })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">سقف الميزانية بالجنيه (0 = مفتوح)</label>
                      <input
                        type="number"
                        min={0}
                        value={prizeForm.budget_limit}
                        onChange={(e) => setPrizeForm({ ...prizeForm, budget_limit: Number(e.target.value) })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">الفئة المستهدفة</label>
                      <select
                        value={prizeForm.target_audience}
                        onChange={(e) => setPrizeForm({ ...prizeForm, target_audience: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                      >
                        {AUDIENCE_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">ربط بحملة (اختياري)</label>
                      <select
                        value={prizeForm.campaign_id}
                        onChange={(e) => setPrizeForm({ ...prizeForm, campaign_id: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                      >
                        <option value="">بدون حملة</option>
                        {campaigns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title_ar}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">رابط صورة مخصصة (اختياري)</label>
                      <input
                        type="text"
                        value={prizeForm.image_url}
                        onChange={(e) => setPrizeForm({ ...prizeForm, image_url: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">شروط استخدام مختصرة</label>
                      <input
                        type="text"
                        value={prizeForm.terms_ar}
                        onChange={(e) => setPrizeForm({ ...prizeForm, terms_ar: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap gap-3 pt-1">
                      {[
                        { key: 'is_active', label: 'الجائزة نشطة فورًا' },
                        { key: 'allow_stacking_with_coupons', label: 'تسمح بالجمع مع كوبونات أخرى' },
                        { key: 'auto_apply', label: 'تطبيق تلقائي بالسلة' },
                        { key: 'requires_admin_approval', label: 'تتطلب موافقة الإدارة قبل الاستخدام' },
                      ].map((chk) => (
                        <label key={chk.key} className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(prizeForm[chk.key])}
                            onChange={(e) => setPrizeForm({ ...prizeForm, [chk.key]: e.target.checked })}
                          />
                          {chk.label}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPrizeModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-100"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={savePrize}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#A92224] hover:bg-[#8E1C1E] text-white text-xs font-bold shadow-sm"
              >
                <Save className="w-4 h-4" />
                {saving ? 'جاري الحفظ...' : editingPrizeId ? 'حفظ التعديلات' : 'إنشاء الجائزة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL 2: CREATE / EDIT BOX                                   */}
      {/* ============================================================ */}
      {boxModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <h3 className="text-base font-extrabold text-slate-900">
                {editingBoxId ? 'تعديل الصندوق' : 'إنشاء صندوق مكافآت جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setBoxModalOpen(false)}
                className="p-2 rounded-xl hover:bg-slate-200 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="text-xs font-extrabold text-slate-800 block mb-1">اسم الصندوق *</label>
                  <input
                    type="text"
                    value={boxForm.name_ar}
                    onChange={(e) => setBoxForm({ ...boxForm, name_ar: e.target.value })}
                    placeholder="مثلاً: صندوق الهدايا الملكي"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">عدد المفاتيح المطلوبة للفتح</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      value={boxForm.required_keys}
                      onChange={(e) => setBoxForm({ ...boxForm, required_keys: Number(e.target.value) })}
                      className="w-24 rounded-xl border border-slate-200 px-3 py-2 text-sm font-black text-center"
                    />
                    {[1, 3, 5, 10].map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setBoxForm({ ...boxForm, required_keys: k })}
                        className={`px-2.5 py-2 rounded-xl text-xs font-bold border ${
                          Number(boxForm.required_keys) === k
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">شكل الصندوق</label>
                  <select
                    value={boxForm.design_theme}
                    onChange={(e) => setBoxForm({ ...boxForm, design_theme: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                  >
                    {BOX_THEMES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700 block mb-1">وصف الصندوق للعميل</label>
                  <input
                    type="text"
                    value={boxForm.description_ar}
                    onChange={(e) => setBoxForm({ ...boxForm, description_ar: e.target.value })}
                    placeholder="افتح الصندوق واحصل على خصم فوري أو منتج هدية!"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {/* Prizes inside Box Selector */}
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                <label className="text-xs font-extrabold text-slate-800 block">
                  اختر الجوائز الموجودة داخل هذا الصندوق ({(boxForm.prize_ids || []).length})
                </label>
                {prizes.length === 0 ? (
                  <p className="text-xs text-slate-500">لا توجد جوائز منشأة بعد</p>
                ) : (
                  <div className="max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-1">
                    {prizes.map((p) => {
                      const checked = (boxForm.prize_ids || []).includes(String(p.id));
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            const id = String(p.id);
                            setBoxForm((prev: any) => ({
                              ...prev,
                              prize_ids: checked
                                ? prev.prize_ids.filter((x: string) => x !== id)
                                : [...prev.prize_ids, id],
                            }));
                          }}
                          className={`text-right rounded-xl border px-3 py-2 text-xs font-bold flex items-center justify-between gap-2 ${
                            checked
                              ? 'bg-rose-50 border-[#A92224] text-[#A92224]'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="truncate">{p.name_ar}</span>
                          {checked && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Advanced Box Options */}
              <div className="rounded-2xl border border-slate-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setBoxShowAdvanced((v) => !v)}
                  className="w-full px-4 py-2.5 bg-slate-50 flex items-center justify-between text-xs font-extrabold text-slate-700"
                >
                  <span>شروط إضافية للصندوق (حد الفتح، الحملة، الفئة المستهدفة)</span>
                  {boxShowAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {boxShowAdvanced && (
                  <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">أقصى مرات فتح لكل عميل (0 = مفتوح)</label>
                      <input
                        type="number"
                        min={0}
                        value={boxForm.max_opens_per_customer}
                        onChange={(e) => setBoxForm({ ...boxForm, max_opens_per_customer: Number(e.target.value) })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">أقل عدد طلبات مكتملة للفتح (0 = الكل)</label>
                      <input
                        type="number"
                        min={0}
                        value={boxForm.eligibility_min_orders}
                        onChange={(e) => setBoxForm({ ...boxForm, eligibility_min_orders: Number(e.target.value) })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">الفئة المستهدفة</label>
                      <select
                        value={boxForm.target_audience}
                        onChange={(e) => setBoxForm({ ...boxForm, target_audience: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                      >
                        {AUDIENCE_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">ربط بحملة</label>
                      <select
                        value={boxForm.campaign_id}
                        onChange={(e) => setBoxForm({ ...boxForm, campaign_id: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                      >
                        <option value="">بدون حملة</option>
                        {campaigns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title_ar}
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(boxForm.is_active)}
                        onChange={(e) => setBoxForm({ ...boxForm, is_active: e.target.checked })}
                      />
                      الصندوق نشط ومتاح للعملاء
                    </label>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBoxModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveBox}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm"
              >
                <Save className="w-4 h-4" />
                {saving ? 'جاري الحفظ...' : editingBoxId ? 'حفظ تعديلات الصندوق' : 'إنشاء الصندوق'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL 3: CREATE / EDIT CAMPAIGN                              */}
      {/* ============================================================ */}
      {campaignModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <h3 className="text-base font-extrabold text-slate-900">
                {editingCampaignId ? 'تعديل الحملة' : 'إنشاء حملة جديدة'}
              </h3>
              <button
                type="button"
                onClick={() => setCampaignModalOpen(false)}
                className="p-2 rounded-xl hover:bg-slate-200 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="text-xs font-bold text-slate-700 block mb-1">اسم الحملة *</label>
                <input
                  type="text"
                  value={campaignForm.title_ar}
                  onChange={(e) => setCampaignForm({ ...campaignForm, title_ar: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">نوع الحملة</label>
                <select
                  value={campaignForm.campaign_type}
                  onChange={(e) => setCampaignForm({ ...campaignForm, campaign_type: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                >
                  {CAMPAIGN_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">كود الحملة (اختياري)</label>
                <input
                  type="text"
                  value={campaignForm.code}
                  onChange={(e) => setCampaignForm({ ...campaignForm, code: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">مفاتيح إضافية لكل طلب</label>
                <input
                  type="number"
                  min={0}
                  value={campaignForm.bonus_keys_per_order}
                  onChange={(e) => setCampaignForm({ ...campaignForm, bonus_keys_per_order: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">سقف الميزانية (ج.م)</label>
                <input
                  type="number"
                  min={0}
                  value={campaignForm.budget_limit}
                  onChange={(e) => setCampaignForm({ ...campaignForm, budget_limit: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs font-bold text-slate-700 block mb-1">وصف الحملة</label>
                <input
                  type="text"
                  value={campaignForm.description_ar}
                  onChange={(e) => setCampaignForm({ ...campaignForm, description_ar: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(campaignForm.is_active)}
                  onChange={(e) => setCampaignForm({ ...campaignForm, is_active: e.target.checked })}
                />
                الحملة نشطة حاليًا
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCampaignModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveCampaign}
                className="px-5 py-2 rounded-xl bg-[#A92224] hover:bg-[#8E1C1E] text-white text-xs font-bold"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ الحملة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* IN-APP CONFIRMATION / FORCE-DELETE DIALOG                    */}
      {/* ============================================================ */}
      {confirmDialog && (
        <div className="fixed inset-0 z-[60] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                  confirmDialog.danger ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-base font-extrabold text-slate-900">{confirmDialog.title}</h4>
                <p className="text-xs text-slate-600 leading-relaxed">{confirmDialog.message}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmDialog(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={executeConfirmDialog}
                className={`px-4 py-2 rounded-xl text-white text-xs font-bold ${
                  confirmDialog.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#A92224] hover:bg-[#8E1C1E]'
                }`}
              >
                {confirmBusy ? 'جاري التنفيذ...' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
