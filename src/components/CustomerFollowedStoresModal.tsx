import React, { useCallback, useEffect, useState } from 'react';
import { Heart, Minus, Plus, Star, Store, X } from 'lucide-react';
import { api } from '../lib/api.ts';

type Props = {
  open: boolean;
  onClose: () => void;
  onOpenStore: (merchantId: string, merchantName: string) => void;
  cartQtyByProduct: Record<string, number>;
  onAddProduct: (product: any, delta: number) => void;
  notify: (message: string) => void;
};

export const CustomerFollowedStoresModal: React.FC<Props> = ({
  open,
  onClose,
  onOpenStore,
  cartQtyByProduct,
  onAddProduct,
  notify,
}) => {
  const [stores, setStores] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getFollowedStores();
      setStores(Array.isArray(res?.stores) ? res.stores : []);
      setProducts(Array.isArray(res?.products_and_offers) ? res.products_and_offers : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر تحميل المتاجر المتابَعة');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  if (!open) return null;

  const unfollow = async (merchantId: string) => {
    try {
      await api.unfollowStore(merchantId);
      setStores((prev) => prev.filter((s) => String(s.id) !== merchantId));
      setProducts((prev) => prev.filter((p) => String(p.merchant_id) !== merchantId));
      notify('تمت إزالة المتجر من قائمة المتابعة');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'تعذر إلغاء المتابعة');
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="المتاجر المفضلة والمتابعة">
      <div className="bg-slate-50 w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl shadow-2xl">
        <header className="sticky top-0 z-10 bg-[#A92224] text-white px-5 py-4 flex items-center justify-between">
          <h3 className="font-black">المتاجر المفضلة والمتابعة</h3>
          <button type="button" onClick={onClose} className="p-2 rounded-xl bg-white/15" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </header>
        <div className="p-4">
          {loading ? (
            <p className="text-center py-16 text-slate-500">جاري تحميل متاجرك المفضلة...</p>
          ) : error ? (
            <div className="text-center py-16">
              <p className="text-slate-700">{error}</p>
              <button type="button" onClick={() => void load()} className="mt-4 rounded-xl bg-[#A92224] text-white px-5 py-2.5 font-bold">إعادة المحاولة</button>
            </div>
          ) : stores.length === 0 ? (
            <div className="text-center py-16 px-6">
              <Heart className="w-14 h-14 mx-auto text-slate-400" />
              <h4 className="mt-3 font-black text-slate-800">لم تقم بمتابعة أي متجر بعد</h4>
              <p className="mt-2 text-sm leading-6 text-slate-500">افتح صفحة أي متجر واضغط «متابعة وإضافة للمفضلة» لتصلك أحدث عروضه ومنتجاته أولًا بأول.</p>
            </div>
          ) : (
            <>
              <h4 className="font-black text-slate-900">المتاجر التي تتابعها ({stores.length})</h4>
              <div className="mt-3 space-y-2.5">
                {stores.map((store) => {
                  const id = String(store.id || '');
                  const name = String(store.business_name_ar || 'متجر اطلبها');
                  const isOpen = store.is_open_now === true || store.is_open_now === 1 || store.is_open === true || store.is_open === 1;
                  const ratingCount = Number(store.rating_count || 0);
                  return (
                    <div key={id} className="bg-white border border-slate-200 rounded-2xl p-3 flex items-center gap-3">
                      <button type="button" onClick={() => { onClose(); onOpenStore(id, name); }} className="flex items-center gap-3 flex-1 min-w-0 text-right">
                        {store.image_url ? (
                          <img src={store.image_url} alt={name} className="w-12 h-12 rounded-xl object-cover bg-slate-100 shrink-0" />
                        ) : (
                          <span className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center shrink-0"><Store className="w-6 h-6 text-[#A92224]" /></span>
                        )}
                        <span className="min-w-0">
                          <span className="block font-black truncate">{name}</span>
                          <span className="flex items-center gap-1 text-xs text-slate-500">
                            {isOpen ? 'مفتوح' : 'مغلق'} ·
                            {ratingCount > 0 ? <><Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> {Number(store.rating_avg || 0).toFixed(1)} ({ratingCount})</> : 'جديد'}
                            {Number(store.offers_count || 0) > 0 ? ` · ${store.offers_count} عروض` : ''}
                          </span>
                        </span>
                      </button>
                      <button type="button" onClick={() => void unfollow(id)} className="p-2 text-[#A92224]" aria-label={`إلغاء متابعة ${name}`} title="إلغاء المتابعة">
                        <Heart className="w-6 h-6 fill-[#A92224]" />
                      </button>
                    </div>
                  );
                })}
              </div>
              {products.length > 0 && (
                <>
                  <h4 className="font-black text-slate-900 mt-6">أحدث المنتجات والعروض من متاجرك المفضلة</h4>
                  <div className="grid grid-cols-2 gap-3 mt-3">
                    {products.map((product) => {
                      const id = String(product.id || '');
                      const qty = cartQtyByProduct[id] || 0;
                      const price = product.effective_price ?? product.sale_price ?? product.base_price ?? product.price;
                      return (
                        <article key={id} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                          <button type="button" onClick={() => { onClose(); onOpenStore(String(product.merchant_id || ''), String(product.merchant_name_ar || '')); }} className="block w-full text-right">
                            {product.image_url ? <img src={product.image_url} alt={product.name_ar || ''} className="w-full h-28 object-cover bg-slate-100" /> : <span className="w-full h-28 bg-slate-100 flex items-center justify-center"><Store className="w-8 h-8 text-slate-400" /></span>}
                            <span className="block p-3">
                              <span className="block text-sm font-bold line-clamp-2">{product.name_ar}</span>
                              <span className="block text-xs text-slate-500 mt-1">{product.merchant_name_ar}</span>
                              <span className="block font-black text-[#A92224] mt-1">{price} ج.م</span>
                            </span>
                          </button>
                          <div className="px-3 pb-3 flex items-center justify-between">
                            <button type="button" disabled={!qty} onClick={() => onAddProduct(product, -1)} className="w-9 h-9 rounded-full border border-slate-300 flex items-center justify-center disabled:opacity-30" aria-label="إنقاص من السلة"><Minus className="w-4 h-4" /></button>
                            <strong>{qty}</strong>
                            <button type="button" onClick={() => onAddProduct(product, 1)} className="w-9 h-9 rounded-full bg-[#A92224] text-white flex items-center justify-center" aria-label="إضافة إلى السلة"><Plus className="w-4 h-4" /></button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
