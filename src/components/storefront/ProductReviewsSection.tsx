import React, { useCallback, useEffect, useState } from 'react';
import { Flag, ImagePlus, Star, X } from 'lucide-react';
import { api } from '../../lib/api.ts';

export const ProductReviewsSection: React.FC<{ productId: string; onNotify: (msg: string) => void }> = ({ productId, onNotify }) => {
  const [data, setData] = useState<any>(null);
  const [sort, setSort] = useState<'newest' | 'highest'>('newest');
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getProductReviews(productId, { sort, limit: 20 }));
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [productId, sort]);

  useEffect(() => { void load(); }, [load]);

  const summary = data?.summary || {};
  const reviews: any[] = Array.isArray(data?.reviews) ? data.reviews : [];
  const eligible: any[] = Array.isArray(data?.eligible_orders) ? data.eligible_orders : [];

  const pickImages = async (files: FileList | null) => {
    if (!files) return;
    const next = [...images];
    for (const file of Array.from(files).slice(0, 4 - next.length)) {
      if (file.size > 450_000) {
        onNotify('الصورة كبيرة، اختر صورة أصغر من 450 كيلوبايت');
        continue;
      }
      const url = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });
      if (url) next.push(url);
    }
    setImages(next.slice(0, 4));
  };

  const submit = async () => {
    const orderId = String(eligible[0]?.order_id || eligible[0]?.id || '');
    if (!orderId) return;
    setSubmitting(true);
    try {
      await api.submitProductReview(productId, { order_id: orderId, rating, comment: comment.trim(), image_urls: images });
      onNotify('تم نشر تقييمك للمنتج');
      setComment('');
      setImages([]);
      await load();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'تعذر نشر التقييم');
    } finally {
      setSubmitting(false);
    }
  };

  const report = async (reviewId: string) => {
    try {
      await api.reportReview({ review_type: 'product', review_id: reviewId, reason: 'محتوى غير مناسب' });
      onNotify('تم إرسال البلاغ للإدارة');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'تعذر إرسال البلاغ');
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-black text-slate-900">تقييمات المنتج</h3>
        <select value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'highest')} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-bold">
          <option value="newest">الأحدث</option>
          <option value="highest">الأعلى تقييمًا</option>
        </select>
      </div>
      {loading ? (
        <p className="text-sm text-slate-500">جاري تحميل التقييمات...</p>
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm">
            <Star className="w-5 h-5 fill-amber-400 text-amber-400" />
            <strong>{Number(summary.average || summary.avg || 0).toFixed(1)}</strong>
            <span className="text-slate-500">({Number(summary.count || reviews.length)} تقييم)</span>
          </div>
          {data?.can_review && eligible.length > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
              <p className="text-sm font-black">قيّم المنتج</p>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((s) => (
                  <button key={s} type="button" onClick={() => setRating(s)} aria-label={`${s} نجوم`}>
                    <Star className={`w-7 h-7 ${s <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                  </button>
                ))}
              </div>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} rows={2} placeholder="اكتب رأيك في المنتج" className="w-full rounded-xl border border-slate-200 p-2.5 text-sm" />
              <div className="flex flex-wrap gap-2">
                {images.map((src, i) => (
                  <span key={i} className="relative">
                    <img src={src} alt="" className="w-16 h-16 rounded-xl object-cover" />
                    <button type="button" onClick={() => setImages(images.filter((_, x) => x !== i))} className="absolute -top-1 -left-1 bg-slate-900 text-white rounded-full p-0.5" aria-label="حذف الصورة"><X className="w-3 h-3" /></button>
                  </span>
                ))}
                {images.length < 4 && (
                  <label className="w-16 h-16 rounded-xl border border-dashed border-slate-300 flex flex-col items-center justify-center text-[10px] font-bold text-slate-500 cursor-pointer">
                    <ImagePlus className="w-5 h-5" /> صورة
                    <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => void pickImages(e.target.files)} />
                  </label>
                )}
              </div>
              <button type="button" disabled={submitting} onClick={() => void submit()} className="w-full rounded-xl bg-[#A92224] text-white py-2.5 font-black disabled:opacity-60">
                {submitting ? 'جاري النشر...' : 'نشر التقييم'}
              </button>
            </div>
          )}
          {reviews.length === 0 ? (
            <p className="text-sm text-slate-500">لا توجد تقييمات بعد. التقييم متاح بعد شراء المنتج واستلامه.</p>
          ) : reviews.map((r) => (
            <article key={r.id} className="border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm">{r.customer_name_display || r.customer_name || 'عميل اطلبها'}</strong>
                <span className="flex items-center gap-1 text-xs font-bold"><Star className="w-4 h-4 fill-amber-400 text-amber-400" />{r.rating}</span>
              </div>
              {r.comment && <p className="text-sm text-slate-700 leading-6 mt-1">{r.comment}</p>}
              {Array.isArray(r.image_urls) && r.image_urls.length > 0 && (
                <div className="flex gap-2 mt-2">
                  {r.image_urls.map((src: string, i: number) => <img key={i} src={src} alt="" className="w-16 h-16 rounded-xl object-cover" />)}
                </div>
              )}
              <button type="button" onClick={() => void report(String(r.id))} className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-slate-400">
                <Flag className="w-3 h-3" /> إبلاغ عن التعليق
              </button>
            </article>
          ))}
        </>
      )}
    </section>
  );
};
