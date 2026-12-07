import React, { useEffect, useState } from 'react';
import { ImagePlus, Loader2, Pencil, Save, X } from 'lucide-react';
import { api } from '../../lib/api';
import {
  formatProductAddonsText,
  normalizeProductAddonsList,
} from '../../shared/productAddons';
import type {
  ProductAddonOption,
  StorefrontProductDetailsResponse,
} from '../../shared/types';
import { ProductAddonsBuilder } from '../ProductAddonsBuilder';

interface Props {
  productId: string | null;
  onClose: () => void;
  onSaved: (productId: string, updatedDetails: StorefrontProductDetailsResponse | null) => void;
  onNotify: (msg: string) => void;
}

interface EditableCategoryOption {
  id: string;
  name_ar: string;
  full_path_ar: string;
  parent_id: string | null;
  is_offers_section: boolean;
}

async function compressImageToDataUrl(file: File): Promise<string> {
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

export const CustomerAdminProductEditModal: React.FC<Props> = ({
  productId,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [merchantName, setMerchantName] = useState('');
  const [merchantType, setMerchantType] = useState('');
  const [categories, setCategories] = useState<EditableCategoryOption[]>([]);

  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [productCode, setProductCode] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [basePrice, setBasePrice] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [stockQty, setStockQty] = useState('0');
  const [brand, setBrand] = useState('');
  const [sizeLabel, setSizeLabel] = useState('');
  const [barcode, setBarcode] = useState('');
  const [addons, setAddons] = useState<ProductAddonOption[]>([]);
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [isAvailable, setIsAvailable] = useState(true);
  const [isOffer, setIsOffer] = useState(false);
  const [isWeighted, setIsWeighted] = useState(false);
  const [weightStep, setWeightStep] = useState('0.25');
  const [weightUnit, setWeightUnit] = useState('كجم');
  const [minOrderQty, setMinOrderQty] = useState('1');

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .getCustomerAdminProductEditMeta(productId)
      .then((res) => {
        if (cancelled) return;
        const p = res.product || {};
        setMerchantName(String(p.merchant_name || ''));
        setMerchantType(String(p.merchant_type || ''));
        setCategories(Array.isArray(res.categories) ? res.categories : []);
        setNameAr(String(p.name_ar || ''));
        setNameEn(String(p.name_en || ''));
        setProductCode(String(p.product_code || ''));
        setCategoryId(String(p.category_id || ''));
        setBasePrice(p.base_price != null ? String(p.base_price) : '0');
        setSalePrice(p.sale_price != null && p.sale_price !== '' ? String(p.sale_price) : '');
        setStockQty(p.stock_quantity != null ? String(p.stock_quantity) : '0');
        setBrand(String(p.brand || ''));
        setSizeLabel(String(p.size_label || ''));
        setBarcode(String(p.barcode || ''));
        setAddons(normalizeProductAddonsList(p.addons, p.addons_text));
        setDescription(String(p.description || ''));
        setImageUrl(String(p.image_url || ''));
        setIsAvailable(Boolean(p.is_available));
        setIsOffer(Boolean(p.is_offer));
        const weighted = Boolean(p.is_weighted);
        setIsWeighted(weighted);
        const loadedStep = Number(p.weight_step);
        setWeightStep(
          Number.isFinite(loadedStep) && loadedStep > 0 ? String(loadedStep) : weighted ? '0.25' : '1'
        );
        setWeightUnit(String(p.weight_unit || 'كجم').trim() || 'كجم');
        const loadedMinQty = Number(p.min_order_qty);
        setMinOrderQty(
          Number.isFinite(loadedMinQty) && loadedMinQty > 0
            ? String(loadedMinQty)
            : weighted
            ? '0.25'
            : '1'
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setError((err as Error).message || 'تعذر تحميل بيانات المنتج للتعديل');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [productId]);

  if (!productId) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nameAr.trim();
    if (!cleanName) {
      setError('اسم المنتج بالعربية مطلوب');
      return;
    }
    const parsedBase = Number(basePrice);
    if (!Number.isFinite(parsedBase) || parsedBase < 0) {
      setError('يرجى إدخال سعر أساسي صالح');
      return;
    }
    const trimmedSale = salePrice.trim();
    const parsedSale = trimmedSale === '' ? null : Number(trimmedSale);
    if (parsedSale !== null && (!Number.isFinite(parsedSale) || parsedSale < 0 || parsedSale > parsedBase)) {
      setError('سعر العرض يجب أن يكون أقل من أو يساوي السعر الأساسي');
      return;
    }
    const parsedStock = Math.max(0, Math.floor(Number(stockQty || 0)));
    const parsedStep = isWeighted ? Number(weightStep || 0.25) : 1;
    if (isWeighted && (!Number.isFinite(parsedStep) || parsedStep < 0.05 || parsedStep > 10)) {
      setError('مقدار الزيادة بالوزن يجب أن يكون بين 0.05 و 10');
      return;
    }
    const parsedMinQty = isWeighted ? Number(minOrderQty || parsedStep) : 1;
    if (isWeighted && (!Number.isFinite(parsedMinQty) || parsedMinQty < 0.05 || parsedMinQty > 100)) {
      setError('الحد الأدنى للطلب بالوزن يجب أن يكون قيمة موجبة صالحة');
      return;
    }
    const cleanWeightUnit = weightUnit.trim() || 'كجم';

    setSaving(true);
    setError(null);
    try {
      const res = await api.updateProductAsCustomerAdmin(productId, {
        name_ar: cleanName,
        name_en: nameEn.trim(),
        product_code: productCode.trim(),
        category_id: categoryId || undefined,
        base_price: parsedBase,
        sale_price: parsedSale,
        stock_quantity: Number.isFinite(parsedStock) ? parsedStock : 0,
        brand: brand.trim(),
        size_label: sizeLabel.trim(),
        barcode: barcode.trim(),
        addons: addons.filter((a) => a.label.trim().length > 0),
        addons_text: formatProductAddonsText(addons),
        description: description.trim(),
        image_url: imageUrl.trim(),
        is_available: isAvailable,
        is_offer: isOffer,
        is_weighted: isWeighted,
        weight_step: isWeighted ? parsedStep : 1,
        weight_unit: cleanWeightUnit,
        min_order_qty: isWeighted ? parsedMinQty : 1,
      });
      onNotify('تم حفظ تعديلات المنتج بنجاح');
      onSaved(productId, (res.details as StorefrontProductDetailsResponse) || null);
      onClose();
    } catch (err) {
      setError((err as Error).message || 'تعذر حفظ تعديلات المنتج');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      dir="rtl"
      onClick={(e) => {
        e.stopPropagation();
        if (!saving) onClose();
      }}
      className="fixed inset-0 z-[80] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full sm:max-w-lg max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3.5 bg-[#A92224] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Pencil className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black truncate">تعديل المنتج (صلاحية الإدارة)</h3>
              {merchantName && (
                <p className="text-[11px] text-white/80 truncate">{merchantName}</p>
              )}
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

        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-[#A92224]" />
              <span className="text-xs font-bold">جاري تحميل بيانات المنتج...</span>
            </div>
          ) : (
            <>
              {error && (
                <div className="px-3 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700">
                  {error}
                </div>
              )}

              {/* Image preview & upload */}
              <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="w-16 h-16 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                  {/^(https?:\/\/|\/(?!\/)|data:image\/(jpeg|jpg|png|webp|gif);base64,)/i.test(imageUrl.trim()) ? (
                    <img
                      src={imageUrl.trim()}
                      alt={nameAr || 'صورة المنتج'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <ImagePlus className="w-5 h-5 text-slate-400" />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <label className="block text-[11px] font-bold text-slate-600">صورة المنتج</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="https://..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-[11px]"
                    />
                    <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer shrink-0">
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>تغيير</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const dataUrl = await compressImageToDataUrl(file);
                            setImageUrl(dataUrl);
                          } catch (err) {
                            setError((err as Error).message || 'تعذر رفع الصورة');
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">اسم المنتج بالعربية *</label>
                  <input
                    type="text"
                    required
                    value={nameAr}
                    onChange={(e) => setNameAr(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">السعر الأساسي (ج.م) *</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    required
                    value={basePrice}
                    onChange={(e) => setBasePrice(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-bold tabular-nums focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">سعر العرض / الخصم (ج.م)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={salePrice}
                    onChange={(e) => setSalePrice(e.target.value)}
                    placeholder="اختياري"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-bold tabular-nums focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">القسم داخل المتجر</label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold bg-white focus:outline-none focus:border-[#A92224]"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_path_ar || c.name_ar}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الماركة / العلامة التجارية</label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الحجم / الوزن</label>
                  <input
                    type="text"
                    value={sizeLabel}
                    onChange={(e) => setSizeLabel(e.target.value)}
                    placeholder="مثال: 1 لتر / 500 جم"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الاسم بالإنجليزية</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={nameEn}
                    onChange={(e) => setNameEn(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الباركود / الكود</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs tabular-nums focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">وصف المنتج</label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-[#A92224]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <ProductAddonsBuilder
                    addons={addons}
                    onChange={setAddons}
                    isRestaurant={['restaurant', 'cafe', 'coffee_shop', 'fast_food', 'sweets', 'restaurant_cafe'].includes(
                      merchantType
                    )}
                  />
                </div>

                <div className="sm:col-span-2 flex flex-wrap items-center gap-4 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isAvailable}
                      onChange={(e) => setIsAvailable(e.target.checked)}
                      className="w-4 h-4 accent-[#A92224] rounded"
                    />
                    <span>متاح للطلب</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isOffer}
                      onChange={(e) => setIsOffer(e.target.checked)}
                      className="w-4 h-4 accent-[#A92224] rounded"
                    />
                    <span>ضمن العروض</span>
                  </label>
                </div>

                {/* Weighted product controls */}
                <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/90 p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-black text-slate-900">البيع بالوزن</div>
                      <div className="text-[11px] font-medium text-slate-500">
                        فعّل هذا الخيار إذا كان المنتج يُباع بالربع أو النصف أو الكيلو
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={isWeighted}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setIsWeighted(checked);
                          if (checked) {
                            const curStep = Number(weightStep);
                            if (!Number.isFinite(curStep) || curStep <= 0 || curStep >= 1) {
                              setWeightStep('0.25');
                              setMinOrderQty('0.25');
                            }
                            if (!weightUnit.trim()) setWeightUnit('كجم');
                          } else {
                            setMinOrderQty('1');
                          }
                        }}
                        className="w-4 h-4 accent-[#A92224] rounded"
                      />
                      <span className="text-xs font-black text-[#A92224]">
                        {isWeighted ? 'يُباع بالوزن' : 'بالقطعة'}
                      </span>
                    </label>
                  </div>

                  {isWeighted && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-200/80">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-bold text-slate-600 ml-1">زيادة سريعة:</span>
                        {[
                          { val: '0.25', label: 'ربع (0.25)' },
                          { val: '0.5', label: 'نص (0.5)' },
                          { val: '1', label: 'واحد (1)' },
                        ].map((opt) => (
                          <button
                            key={opt.val}
                            type="button"
                            onClick={() => {
                              setWeightStep(opt.val);
                              setMinOrderQty(opt.val);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition cursor-pointer ${
                              weightStep === opt.val
                                ? 'bg-[#A92224] text-white border-[#A92224]'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-[#A92224]/50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            مقدار الزيادة
                          </label>
                          <input
                            type="number"
                            step="0.05"
                            min="0.05"
                            max="10"
                            value={weightStep}
                            onChange={(e) => setWeightStep(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold tabular-nums focus:outline-none focus:border-[#A92224]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            الوحدة
                          </label>
                          <select
                            value={weightUnit}
                            onChange={(e) => setWeightUnit(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:border-[#A92224]"
                          >
                            <option value="كجم">كجم</option>
                            <option value="جم">جم</option>
                            <option value="لتر">لتر</option>
                            <option value="علبة">علبة</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            أقل كمية
                          </label>
                          <input
                            type="number"
                            step="0.05"
                            min="0.05"
                            max="100"
                            value={minOrderQty}
                            onChange={(e) => setMinOrderQty(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold tabular-nums focus:outline-none focus:border-[#A92224]"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer transition"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={loading || saving}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#A92224] hover:bg-[#86191B] text-white text-xs font-black shadow-sm disabled:opacity-60 cursor-pointer transition"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
