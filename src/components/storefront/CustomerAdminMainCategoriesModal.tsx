import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  FolderTree,
  ImagePlus,
  LayoutGrid,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Store,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import type { PlatformMainCategory } from '../../shared/types';

interface Props {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  onNotify: (msg: string) => void;
}

interface AdminMerchantOption {
  id: string;
  business_name_ar: string;
  merchant_type?: string;
  image_url?: string;
  is_open_now?: boolean;
}

interface MerchantLinkItem {
  id: string;
  main_category_id: string;
  merchant_id: string;
  include_all_categories: boolean;
  sort_order: number;
  merchant_name: string;
  merchant_image: string;
  merchant_is_open: boolean;
}

interface InternalLinkItem {
  id: string;
  main_category_id: string;
  merchant_id: string;
  internal_category_id: string;
  include_descendants: boolean;
  link_type: 'include' | 'exclude';
  category_name_ar: string;
  category_full_path_ar: string;
  category_level: number;
  merchant_name: string;
}

interface MerchantInternalCatItem {
  id: string;
  parent_id: string | null;
  level: number;
  name_ar: string;
  full_path_ar: string;
  products_count: number;
  children_count: number;
  is_linked_to_main: boolean;
  is_excluded_from_main: boolean;
  is_merchant_owned?: boolean;
}

const ICON_OPTIONS = [
  { key: 'offers', label: 'عروض' },
  { key: 'shopping_basket', label: 'سوبر ماركت' },
  { key: 'meat', label: 'لحوم' },
  { key: 'produce', label: 'خضار وفاكهة' },
  { key: 'fish', label: 'أسماك' },
  { key: 'detergents', label: 'منظفات' },
  { key: 'electronics', label: 'إلكترونيات' },
  { key: 'perfumes', label: 'عطور' },
  { key: 'restaurants', label: 'مطاعم' },
  { key: 'home', label: 'أدوات منزلية' },
  { key: 'clothing', label: 'ملابس' },
  { key: 'general', label: 'عام' },
];

const ACCENT_PRESETS = [
  '#A92224',
  '#DC2626',
  '#15803D',
  '#0369A1',
  '#0284C7',
  '#1D4ED8',
  '#7E22CE',
  '#EA580C',
  '#B45309',
  '#BE185D',
  '#334155',
];

function isRenderableImage(url: string): boolean {
  return /^(https?:\/\/|\/(?!\/)|data:image\/(jpeg|jpg|png|webp|gif);base64,)/i.test(url.trim());
}

async function compressMainCatImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('صيغة الصورة غير مدعومة'));
      img.onload = () => {
        const maxDim = 900;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر ضغط الصورة'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const CustomerAdminMainCategoriesModal: React.FC<Props> = ({
  open,
  onClose,
  onChanged,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'categories' | 'links'>('categories');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [mainCategories, setMainCategories] = useState<PlatformMainCategory[]>([]);
  const [merchants, setMerchants] = useState<AdminMerchantOption[]>([]);

  // Create / Edit category form state
  const [editorMode, setEditorMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formNameAr, setFormNameAr] = useState('');
  const [formNameEn, setFormNameEn] = useState('');
  const [formDescAr, setFormDescAr] = useState('');
  const [formImageUrl, setFormImageUrl] = useState('');
  const [formIconKey, setFormIconKey] = useState('general');
  const [formAccentColor, setFormAccentColor] = useState('#A92224');
  const [formIsActive, setFormIsActive] = useState(true);

  // Links tab state
  const [selectedMainCatId, setSelectedMainCatId] = useState<string>('');
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [merchantLinks, setMerchantLinks] = useState<MerchantLinkItem[]>([]);
  const [internalLinks, setInternalLinks] = useState<InternalLinkItem[]>([]);

  // Store picker & internal categories selector
  const [merchantSearch, setMerchantSearch] = useState('');
  const [pickedMerchantId, setPickedMerchantId] = useState('');
  const [linkScope, setLinkScope] = useState<'all' | 'specific'>('all');
  const [includeDescendants, setIncludeDescendants] = useState(true);
  const [loadingMerchantCats, setLoadingMerchantCats] = useState(false);
  const [merchantInternalCats, setMerchantInternalCats] = useState<MerchantInternalCatItem[]>([]);
  const [internalCatSearch, setInternalCatSearch] = useState('');
  const [selectedInternalCatIds, setSelectedInternalCatIds] = useState<string[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.adminGetMainCategories();
      const list = Array.isArray(res.main_categories) ? res.main_categories : [];
      setMainCategories(list);
      setMerchants(Array.isArray(res.merchants) ? res.merchants : []);
      setSelectedMainCatId((prev) => {
        if (prev && list.some((m) => m.id === prev)) return prev;
        const firstLinkable = list.find((m) => !m.is_general) || list[0];
        return firstLinkable?.id || '';
      });
    } catch (err) {
      setError((err as Error).message || 'تعذر تحميل الأقسام الرئيسية');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLinksForMainCat = useCallback(async (mcId: string) => {
    if (!mcId) {
      setMerchantLinks([]);
      setInternalLinks([]);
      return;
    }
    setLoadingLinks(true);
    setError(null);
    try {
      const res = await api.adminGetMainCategoryLinks(mcId);
      setMerchantLinks(Array.isArray(res.merchant_links) ? res.merchant_links : []);
      setInternalLinks(Array.isArray(res.internal_links) ? res.internal_links : []);
    } catch (err) {
      setError((err as Error).message || 'تعذر تحميل روابط القسم الرئيسي');
    } finally {
      setLoadingLinks(false);
    }
  }, []);

  const loadMerchantInternalCats = useCallback(async (merchantId: string, mcId: string) => {
    if (!merchantId) {
      setMerchantInternalCats([]);
      setSelectedInternalCatIds([]);
      return;
    }
    setLoadingMerchantCats(true);
    try {
      const res = await api.adminGetMerchantInternalCategories(merchantId, mcId || undefined);
      const cats = Array.isArray(res.categories) ? res.categories : [];
      setMerchantInternalCats(cats);
      const preLinked = cats.filter((c) => c.is_linked_to_main).map((c) => c.id);
      setSelectedInternalCatIds(preLinked);
      if (res.existing_link) {
        setLinkScope(res.existing_link.include_all_categories ? 'all' : 'specific');
      } else {
        setLinkScope(preLinked.length > 0 ? 'specific' : 'all');
      }
    } catch (err) {
      setError((err as Error).message || 'تعذر تحميل أقسام المتجر الداخلية');
      setMerchantInternalCats([]);
    } finally {
      setLoadingMerchantCats(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setEditorMode('closed');
    setError(null);
    void loadAll();
  }, [open, loadAll]);

  useEffect(() => {
    if (!open || activeTab !== 'links' || !selectedMainCatId) return;
    void loadLinksForMainCat(selectedMainCatId);
  }, [open, activeTab, selectedMainCatId, loadLinksForMainCat]);

  useEffect(() => {
    if (!open || activeTab !== 'links' || !pickedMerchantId || !selectedMainCatId) {
      if (!pickedMerchantId) {
        setMerchantInternalCats([]);
        setSelectedInternalCatIds([]);
      }
      return;
    }
    void loadMerchantInternalCats(pickedMerchantId, selectedMainCatId);
  }, [open, activeTab, pickedMerchantId, selectedMainCatId, loadMerchantInternalCats]);

  const filteredMerchants = useMemo(() => {
    const q = merchantSearch.trim().toLowerCase();
    if (!q) return merchants;
    return merchants.filter(
      (m) =>
        m.business_name_ar.toLowerCase().includes(q) ||
        String(m.merchant_type || '').toLowerCase().includes(q)
    );
  }, [merchants, merchantSearch]);

  const filteredInternalCats = useMemo(() => {
    const q = internalCatSearch.trim().toLowerCase();
    if (!q) return merchantInternalCats;
    return merchantInternalCats.filter(
      (c) =>
        c.name_ar.toLowerCase().includes(q) ||
        String(c.full_path_ar || '').toLowerCase().includes(q)
    );
  }, [merchantInternalCats, internalCatSearch]);

  const selectedMainCat = useMemo(
    () => mainCategories.find((m) => m.id === selectedMainCatId) || null,
    [mainCategories, selectedMainCatId]
  );

  if (!open) return null;

  const openCreateForm = () => {
    setEditorMode('create');
    setEditingId(null);
    setFormNameAr('');
    setFormNameEn('');
    setFormDescAr('');
    setFormImageUrl('');
    setFormIconKey('general');
    setFormAccentColor('#A92224');
    setFormIsActive(true);
    setError(null);
  };

  const openEditForm = (mc: PlatformMainCategory) => {
    setEditorMode('edit');
    setEditingId(mc.id);
    setFormNameAr(mc.name_ar || '');
    setFormNameEn(mc.name_en || '');
    setFormDescAr(mc.description_ar || '');
    setFormImageUrl(mc.image_url || '');
    setFormIconKey(mc.icon_key || 'general');
    setFormAccentColor(mc.accent_color || '#A92224');
    setFormIsActive(Boolean(mc.is_active));
    setError(null);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formNameAr.trim();
    if (!cleanName) {
      setError('اسم القسم الرئيسي بالعربية مطلوب');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editorMode === 'create') {
        await api.adminCreateMainCategory({
          name_ar: cleanName,
          name_en: formNameEn.trim(),
          description_ar: formDescAr.trim(),
          image_url: formImageUrl.trim(),
          icon_key: formIconKey,
          accent_color: formAccentColor,
          is_active: formIsActive,
        });
        onNotify('تم إنشاء القسم الرئيسي بنجاح');
      } else if (editingId) {
        await api.adminUpdateMainCategory(editingId, {
          name_ar: cleanName,
          name_en: formNameEn.trim(),
          description_ar: formDescAr.trim(),
          image_url: formImageUrl.trim(),
          icon_key: formIconKey,
          accent_color: formAccentColor,
          is_active: formIsActive,
        });
        onNotify('تم حفظ تعديلات القسم الرئيسي بنجاح');
      }
      setEditorMode('closed');
      setEditingId(null);
      await loadAll();
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر حفظ القسم الرئيسي');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickImageUpload = async (mc: PlatformMainCategory, file: File) => {
    setSaving(true);
    setError(null);
    try {
      const dataUrl = await compressMainCatImageToDataUrl(file);
      await api.adminUpdateMainCategory(mc.id, { image_url: dataUrl });
      onNotify(`تم تحديث صورة قسم «${mc.name_ar}»`);
      await loadAll();
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر رفع صورة القسم');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (mc: PlatformMainCategory) => {
    setSaving(true);
    setError(null);
    try {
      await api.adminUpdateMainCategory(mc.id, { is_active: !mc.is_active });
      onNotify(mc.is_active ? `تم إخفاء «${mc.name_ar}»` : `تم إظهار «${mc.name_ar}»`);
      await loadAll();
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر تغيير حالة القسم');
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= mainCategories.length) return;
    const next = [...mainCategories];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    setMainCategories(next);
    setSaving(true);
    setError(null);
    try {
      await api.adminReorderMainCategories(next.map((m) => m.id));
      onNotify('تم تحديث ترتيب الأقسام الرئيسية');
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر إعادة الترتيب');
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCategory = async (mc: PlatformMainCategory) => {
    if (mc.is_general) return;
    setSaving(true);
    setError(null);
    try {
      await api.adminDeleteMainCategory(mc.id);
      onNotify(`تم حذف قسم «${mc.name_ar}» دون المساس بالمنتجات`);
      await loadAll();
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر حذف القسم الرئيسي');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMerchantLink = async () => {
    if (!selectedMainCatId) {
      setError('يرجى اختيار قسم رئيسي أولاً');
      return;
    }
    if (!pickedMerchantId) {
      setError('يرجى اختيار متجر للربط');
      return;
    }
    if (linkScope === 'specific' && selectedInternalCatIds.length === 0) {
      setError('يرجى اختيار قسم داخلي واحد على الأقل من أقسام المتجر');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.adminLinkMerchantToMainCategory(selectedMainCatId, {
        merchant_id: pickedMerchantId,
        include_all_categories: linkScope === 'all',
        internal_category_ids: linkScope === 'specific' ? selectedInternalCatIds : undefined,
        include_descendants: includeDescendants,
      });
      onNotify('تم حفظ الربط بالقسم الرئيسي بنجاح');
      await Promise.all([loadLinksForMainCat(selectedMainCatId), loadAll()]);
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر حفظ الربط');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlinkMerchant = async (merchantId: string) => {
    if (!selectedMainCatId) return;
    setSaving(true);
    setError(null);
    try {
      await api.adminUnlinkMerchantFromMainCategory(selectedMainCatId, merchantId);
      onNotify('تم إلغاء ربط المتجر من القسم الرئيسي');
      await Promise.all([loadLinksForMainCat(selectedMainCatId), loadAll()]);
      if (pickedMerchantId === merchantId) {
        setSelectedInternalCatIds([]);
      }
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر إلغاء ربط المتجر');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlinkInternalCat = async (linkId: string) => {
    if (!selectedMainCatId) return;
    setSaving(true);
    setError(null);
    try {
      await api.adminUnlinkInternalCategoryFromMainCategory(selectedMainCatId, linkId);
      onNotify('تم إزالة ربط القسم الداخلي');
      await Promise.all([loadLinksForMainCat(selectedMainCatId), loadAll()]);
      if (pickedMerchantId) {
        await loadMerchantInternalCats(pickedMerchantId, selectedMainCatId);
      }
      onChanged();
    } catch (err) {
      setError((err as Error).message || 'تعذر إزالة ربط القسم الداخلي');
    } finally {
      setSaving(false);
    }
  };

  const toggleInternalCatId = (catId: string) => {
    setSelectedInternalCatIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  return (
    <div
      dir="rtl"
      onClick={() => {
        if (!saving) onClose();
      }}
      className="fixed inset-0 z-[85] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl h-[92vh] sm:max-h-[90vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-[#A92224] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <LayoutGrid className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black truncate">إدارة الأقسام الرئيسية والربط</h3>
              <p className="text-[11px] text-white/80 truncate">صلاحية الإدارة داخل تطبيق العميل</p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-4 pt-3 pb-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab('categories');
              setError(null);
            }}
            className={`flex-1 h-10 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition cursor-pointer ${
              activeTab === 'categories'
                ? 'bg-[#A92224] text-white border-[#A92224] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:border-[#A92224]/40'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>الأقسام والصور ({mainCategories.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('links');
              setError(null);
            }}
            className={`flex-1 h-10 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition cursor-pointer ${
              activeTab === 'links'
                ? 'bg-[#A92224] text-white border-[#A92224] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:border-[#A92224]/40'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>الربط بالمتاجر والأقسام</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div className="px-3 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700">
              {error}
            </div>
          )}

          {loading && mainCategories.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-[#A92224]" />
              <span className="text-xs font-bold">جاري تحميل الأقسام الرئيسية...</span>
            </div>
          ) : activeTab === 'categories' ? (
            <>
              {/* Create / Edit Form */}
              {editorMode !== 'closed' ? (
                <form
                  onSubmit={handleSaveCategory}
                  className="rounded-2xl border border-[#A92224]/30 bg-[#FEF2F2]/40 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-slate-900">
                      {editorMode === 'create' ? 'إضافة قسم رئيسي جديد' : 'تعديل القسم الرئيسي وصورته'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditorMode('closed')}
                      className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>

                  {/* Image Picker */}
                  <div className="flex items-center gap-3 p-2.5 rounded-xl bg-white border border-slate-200">
                    <div className="w-16 h-16 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                      {isRenderableImage(formImageUrl) ? (
                        <img
                          src={formImageUrl.trim()}
                          alt={formNameAr || 'صورة القسم'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImagePlus className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <label className="block text-[11px] font-bold text-slate-600">
                        صورة القسم الرئيسي
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          dir="ltr"
                          value={formImageUrl}
                          onChange={(e) => setFormImageUrl(e.target.value)}
                          placeholder="https://... أو ارفع من جهازك"
                          className="flex-1 min-w-0 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px]"
                        />
                        <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer shrink-0">
                          <ImagePlus className="w-3.5 h-3.5" />
                          <span>رفع صورة</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              try {
                                const dataUrl = await compressMainCatImageToDataUrl(file);
                                setFormImageUrl(dataUrl);
                              } catch (err) {
                                setError((err as Error).message || 'تعذر قراءة الصورة');
                              }
                            }}
                          />
                        </label>
                        {formImageUrl && (
                          <button
                            type="button"
                            onClick={() => setFormImageUrl('')}
                            title="إزالة الصورة"
                            className="w-8 h-8 rounded-xl border border-slate-200 bg-white hover:bg-red-50 text-slate-500 hover:text-red-600 flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        الاسم بالعربية *
                      </label>
                      <input
                        type="text"
                        required
                        value={formNameAr}
                        onChange={(e) => setFormNameAr(e.target.value)}
                        placeholder="مثال: اللحوم والدواجن"
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:border-[#A92224]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        الاسم بالإنجليزية
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={formNameEn}
                        onChange={(e) => setFormNameEn(e.target.value)}
                        placeholder="Optional"
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-[#A92224]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        الأيقونة الافتراضية
                      </label>
                      <select
                        value={formIconKey}
                        onChange={(e) => setFormIconKey(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:border-[#A92224]"
                      >
                        {ICON_OPTIONS.map((opt) => (
                          <option key={opt.key} value={opt.key}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        لون التمييز
                      </label>
                      <div className="flex items-center gap-1.5 flex-wrap pt-1">
                        {ACCENT_PRESETS.map((clr) => (
                          <button
                            key={clr}
                            type="button"
                            onClick={() => setFormAccentColor(clr)}
                            className={`w-6 h-6 rounded-full border-2 cursor-pointer transition ${
                              formAccentColor === clr ? 'border-slate-900 scale-110' : 'border-white'
                            }`}
                            style={{ backgroundColor: clr }}
                            aria-label={clr}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        وصف مختصر (اختياري)
                      </label>
                      <input
                        type="text"
                        value={formDescAr}
                        onChange={(e) => setFormDescAr(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-[#A92224]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formIsActive}
                        onChange={(e) => setFormIsActive(e.target.checked)}
                        className="w-4 h-4 accent-[#A92224] rounded"
                      />
                      <span>ظاهر للعملاء</span>
                    </label>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#A92224] hover:bg-[#86191B] text-white text-xs font-black cursor-pointer disabled:opacity-60"
                    >
                      {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      <span>{editorMode === 'create' ? 'إنشاء القسم' : 'حفظ التعديلات'}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="w-full py-2.5 rounded-2xl border-2 border-dashed border-[#A92224]/40 bg-[#FEF2F2]/50 hover:bg-[#FEF2F2] text-[#A92224] text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة قسم رئيسي جديد</span>
                </button>
              )}

              {/* Categories List */}
              <div className="space-y-2.5">
                {mainCategories.map((mc, idx) => (
                  <div
                    key={mc.id}
                    className={`rounded-2xl border p-3 bg-white flex items-center gap-3 transition ${
                      mc.is_active ? 'border-slate-200' : 'border-slate-200/70 opacity-65 bg-slate-50'
                    }`}
                  >
                    {/* Thumbnail + quick image upload */}
                    <label
                      title="اضغط لتغيير صورة القسم مباشرة"
                      className="relative w-14 h-14 rounded-xl border border-slate-200 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer group"
                      style={{ backgroundColor: `${mc.accent_color || '#A92224'}14` }}
                    >
                      {isRenderableImage(mc.image_url || '') ? (
                        <img
                          src={mc.image_url}
                          alt={mc.name_ar}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImagePlus className="w-5 h-5" style={{ color: mc.accent_color || '#A92224' }} />
                      )}
                      <span className="absolute inset-0 bg-slate-900/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                        <ImagePlus className="w-4 h-4 text-white" />
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={saving}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) void handleQuickImageUpload(mc, file);
                        }}
                      />
                    </label>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-black text-slate-900 truncate">{mc.name_ar}</span>
                        {mc.is_general && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold shrink-0">
                            افتراضي
                          </span>
                        )}
                        {!mc.is_active && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                            مخفي
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 mt-0.5 tabular-nums">
                        {mc.merchants_count} متجر · {mc.products_count.toLocaleString('ar-EG')} منتج
                      </div>
                      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => openEditForm(mc)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10.5px] font-bold cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>تعديل / صورة</span>
                        </button>
                        {!mc.is_general && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMainCatId(mc.id);
                              setActiveTab('links');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#FEF2F2] hover:bg-red-100 text-[#A92224] text-[10.5px] font-bold cursor-pointer"
                          >
                            <Link2 className="w-3 h-3" />
                            <span>ربط متاجر</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleToggleActive(mc)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10.5px] font-bold cursor-pointer"
                        >
                          {mc.is_active ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                          <span>{mc.is_active ? 'إخفاء' : 'إظهار'}</span>
                        </button>
                        {!mc.is_general && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDeleteCategory(mc)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[10.5px] font-bold cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>حذف</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Reorder arrows */}
                    <div className="flex flex-col gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={saving || idx === 0}
                        onClick={() => void handleMove(idx, -1)}
                        aria-label="تحريك لأعلى"
                        className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 disabled:opacity-35 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving || idx === mainCategories.length - 1}
                        onClick={() => void handleMove(idx, 1)}
                        aria-label="تحريك لأسفل"
                        className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 disabled:opacity-35 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            /* TAB 2: Store & Internal Category Linking */
            <div className="space-y-4">
              {/* Select Main Category */}
              <div>
                <label className="block text-xs font-black text-slate-800 mb-1.5">
                  اختر القسم الرئيسي المراد ربطه
                </label>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {mainCategories
                    .filter((mc) => !mc.is_general)
                    .map((mc) => {
                      const active = mc.id === selectedMainCatId;
                      return (
                        <button
                          key={mc.id}
                          type="button"
                          onClick={() => {
                            setSelectedMainCatId(mc.id);
                            setPickedMerchantId('');
                          }}
                          className={`px-3 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap border transition cursor-pointer ${
                            active
                              ? 'bg-[#A92224] text-white border-[#A92224] shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-[#A92224]/50'
                          }`}
                        >
                          {mc.name_ar} ({mc.merchants_count})
                        </button>
                      );
                    })}
                </div>
              </div>

              {selectedMainCat && (
                <>
                  {/* Add / Update Store or Internal Categories Link */}
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-black text-slate-900">
                      <Store className="w-4 h-4 text-[#A92224]" />
                      <span>ربط متجر أو أقسام داخلية بقسم «{selectedMainCat.name_ar}»</span>
                    </div>

                    {/* Merchant search + select */}
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={merchantSearch}
                          onChange={(e) => setMerchantSearch(e.target.value)}
                          placeholder="ابحث عن متجر..."
                          className="w-full pr-8 pl-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-[#A92224]"
                        />
                      </div>
                      <select
                        value={pickedMerchantId}
                        onChange={(e) => setPickedMerchantId(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:border-[#A92224]"
                      >
                        <option value="">-- اختر المتجر --</option>
                        {filteredMerchants.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.business_name_ar}
                          </option>
                        ))}
                      </select>
                    </div>

                    {pickedMerchantId && (
                      <div className="space-y-3 pt-1">
                        {/* Scope selector */}
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setLinkScope('all')}
                            className={`py-2 px-3 rounded-xl text-xs font-extrabold border text-center cursor-pointer transition ${
                              linkScope === 'all'
                                ? 'bg-[#A92224] text-white border-[#A92224]'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            ربط المتجر بالكامل
                          </button>
                          <button
                            type="button"
                            onClick={() => setLinkScope('specific')}
                            className={`py-2 px-3 rounded-xl text-xs font-extrabold border text-center cursor-pointer transition ${
                              linkScope === 'specific'
                                ? 'bg-[#A92224] text-white border-[#A92224]'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            أقسام داخلية محددة
                          </button>
                        </div>

                        {linkScope === 'specific' && (
                          <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-black text-slate-700 flex items-center gap-1">
                                <FolderTree className="w-3.5 h-3.5 text-[#A92224]" />
                                <span>الأقسام الداخلية للمتجر ({selectedInternalCatIds.length} محدد)</span>
                              </span>
                              <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={includeDescendants}
                                  onChange={(e) => setIncludeDescendants(e.target.checked)}
                                  className="w-3.5 h-3.5 accent-[#A92224]"
                                />
                                <span>شامل الفرعية</span>
                              </label>
                            </div>

                            <input
                              type="text"
                              value={internalCatSearch}
                              onChange={(e) => setInternalCatSearch(e.target.value)}
                              placeholder="ابحث داخل أقسام المتجر..."
                              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px]"
                            />

                            {loadingMerchantCats ? (
                              <div className="py-5 flex justify-center">
                                <Loader2 className="w-4 h-4 animate-spin text-[#A92224]" />
                              </div>
                            ) : filteredInternalCats.length === 0 ? (
                              <p className="text-[11px] text-slate-500 text-center py-3">
                                لا توجد أقسام داخلية مطابقة لهذا المتجر
                              </p>
                            ) : (
                              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                                {filteredInternalCats.map((cat) => {
                                  const checked = selectedInternalCatIds.includes(cat.id);
                                  return (
                                    <button
                                      key={cat.id}
                                      type="button"
                                      onClick={() => toggleInternalCatId(cat.id)}
                                      className={`w-full text-right py-2 px-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer ${
                                        checked ? 'bg-[#FEF2F2]/60' : ''
                                      }`}
                                      style={{ paddingRight: `${8 + Math.min(cat.level, 4) * 14}px` }}
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span
                                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                            checked
                                              ? 'bg-[#A92224] border-[#A92224] text-white'
                                              : 'border-slate-300 bg-white'
                                          }`}
                                        >
                                          {checked && <Check className="w-3 h-3" />}
                                        </span>
                                        <span className="text-xs font-bold text-slate-800 truncate">
                                          {cat.name_ar}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-bold text-slate-400 tabular-nums shrink-0">
                                        {cat.products_count} منتج
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveMerchantLink()}
                          className="w-full py-2.5 rounded-xl bg-[#A92224] hover:bg-[#86191B] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                          <span>حفظ الربط بالقسم الرئيسي</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Current Links List */}
                  <div className="space-y-3">
                    <div className="text-xs font-black text-slate-900">
                      الروابط الحالية في «{selectedMainCat.name_ar}»
                    </div>

                    {loadingLinks ? (
                      <div className="py-8 flex justify-center">
                        <Loader2 className="w-5 h-5 animate-spin text-[#A92224]" />
                      </div>
                    ) : merchantLinks.length === 0 && internalLinks.length === 0 ? (
                      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs font-bold text-slate-500">
                        لا توجد متاجر أو أقسام مربوطة بهذا القسم الرئيسي بعد
                      </div>
                    ) : (
                      <>
                        {merchantLinks.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-extrabold text-slate-500">
                              المتاجر المربوطة ({merchantLinks.length})
                            </div>
                            {merchantLinks.map((ml) => (
                              <div
                                key={ml.id}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-black text-slate-900 truncate">
                                    {ml.merchant_name}
                                  </div>
                                  <div className="text-[10.5px] font-semibold text-slate-500">
                                    {ml.include_all_categories
                                      ? 'مربوط بالكامل (كل أقسام المتجر)'
                                      : 'مربوط بأقسام داخلية محددة'}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setPickedMerchantId(ml.merchant_id)}
                                    className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10.5px] font-bold cursor-pointer"
                                  >
                                    تعديل
                                  </button>
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => void handleUnlinkMerchant(ml.merchant_id)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[10.5px] font-bold cursor-pointer"
                                  >
                                    <Unlink className="w-3 h-3" />
                                    <span>فصل</span>
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {internalLinks.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-extrabold text-slate-500">
                              الأقسام الداخلية المربوطة ({internalLinks.length})
                            </div>
                            {internalLinks.map((il) => (
                              <div
                                key={il.id}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-black text-slate-900 truncate">
                                    {il.category_name_ar}
                                  </div>
                                  <div className="text-[10.5px] font-semibold text-slate-500 truncate">
                                    {il.merchant_name}
                                    {il.include_descendants ? ' · شامل الفرعية' : ''}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleUnlinkInternalCat(il.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[10.5px] font-bold shrink-0 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>حذف</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
