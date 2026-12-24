import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Ticket, KeyRound, Copy, Check } from 'lucide-react';
import { api } from '../../lib/api.ts';

/**
 * «كوبون الخدش» inside «افتحها» (web): spend keys, scratch the golden
 * coating with finger/mouse, prize is revealed and saved as a personal
 * coupon code for checkout.
 */
export const ScratchCouponCard: React.FC<{ onKeysChanged?: () => void; onRequireLogin?: () => void }> = ({ onKeysChanged, onRequireLogin }) => {
  const [data, setData] = useState<any | null>(null);
  const [activeCard, setActiveCard] = useState<any | null>(null);
  const [revealed, setRevealed] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scratchingRef = useRef(false);
  const firedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await api.getMyScratchCoupons();
      setData(res);
      const pending = (res.cards || []).find((c: any) => c.status === 'issued');
      setActiveCard((prev: any) => prev || pending || null);
    } catch {
      setData(null);
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Paint the golden coating whenever a fresh card appears.
  useEffect(() => {
    if (!activeCard || revealed) return;
    firedRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    const grad = ctx.createLinearGradient(width, 0, 0, height);
    grad.addColorStop(0, '#F59E0B');
    grad.addColorStop(0.55, '#D97706');
    grad.addColorStop(1, '#FBBF24');
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    let seed = 7;
    for (let i = 0; i < 120; i += 1) {
      seed = (seed * 16807) % 2147483647;
      const x = (seed / 2147483647) * width;
      seed = (seed * 16807) % 2147483647;
      const y = (seed / 2147483647) * height;
      ctx.beginPath();
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = '900 26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('اخدش واكسب 🎟️', width / 2, height / 2);
  }, [activeCard, revealed]);

  if (!data) {
    if (!loadFailed) return null;
    return (
      <div className="bg-white border border-slate-200 rounded-3xl p-6 text-center space-y-3">
        <Ticket className="w-10 h-10 mx-auto text-[#A92224]" />
        <h3 className="font-black text-slate-900">سجل دخولك واخدش</h3>
        <p className="text-sm text-slate-500">كوبون الخدش متاح للعملاء المسجلين بمفاتيح «افتحها».</p>
        {onRequireLogin && (
          <button type="button" onClick={onRequireLogin} className="rounded-xl bg-[#A92224] text-white px-6 py-3 font-black">تسجيل الدخول</button>
        )}
      </div>
    );
  }
  if (!data.enabled) {
    return (
      <div className="bg-white border border-slate-200 rounded-3xl p-6 text-center space-y-2">
        <Ticket className="w-10 h-10 mx-auto text-slate-400" />
        <h3 className="font-black text-slate-900">كوبون الخدش متوقف حاليًا</h3>
        <p className="text-sm text-slate-500">تابعنا قريبًا، هيرجع بمفاجآت جديدة.</p>
      </div>
    );
  }

  const issue = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    setRevealed(null);
    try {
      const res = await api.issueScratchCoupon();
      setActiveCard(res.card);
      onKeysChanged?.();
      void load();
    } catch (err: any) {
      setError(err?.message || 'تعذر إصدار كوبون الخدش');
    } finally {
      setBusy(false);
    }
  };

  const reveal = async () => {
    if (!activeCard || busy) return;
    setBusy(true);
    try {
      const res = await api.revealScratchCoupon(String(activeCard.id));
      setRevealed(res.card);
      setActiveCard(null);
      onKeysChanged?.();
      void load();
    } catch (err: any) {
      setError(err?.message || 'تعذر إظهار الجائزة');
      firedRef.current = false;
    } finally {
      setBusy(false);
    }
  };

  const scratchAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(x, y, 34, 0, Math.PI * 2);
    ctx.fill();

    if (firedRef.current) return;
    // Erased-area estimate from a sampled grid.
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let cleared = 0;
    let total = 0;
    for (let i = 3; i < img.length; i += 4 * 37) {
      total += 1;
      if (img[i] === 0) cleared += 1;
    }
    if (total > 0 && cleared / total >= 0.45) {
      firedRef.current = true;
      void reveal();
    }
  };

  const shareCode = async (code: string, prizeName: string) => {
    const text = `🎁 هدية من اطلبها: ${prizeName}\nاستخدم رمز الهدية ده وانت بتأكد طلبك: ${code}\nالرمز بيشتغل مرة واحدة بس، فاستخدمه قبل ما حد تاني يسبقك!`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'هدية من اطلبها', text });
        return;
      }
    } catch {
      /* user cancelled share sheet */
      return;
    }
    await copyCode(text);
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const myCards = (data.cards || []).filter((c: any) => c.status === 'scratched');

  return (
    <div className="mx-3 mt-3 rounded-3xl bg-white border border-amber-200 shadow-sm p-4" dir="rtl">
      <div className="flex items-center gap-2">
        <div className="w-10 h-10 rounded-2xl bg-[#A92224] text-white flex items-center justify-center">
          <Ticket className="w-5 h-5" />
        </div>
        <div>
          <h3 className="font-black text-slate-900">كوبون الخدش 🎟️</h3>
          <p className="text-[11px] font-bold text-slate-500">
            اخدش الكوبون بإصبعك واكتشف جائزتك — الكوبون بـ {data.keys_per_card}{' '}
            {data.keys_per_card === 1 ? 'مفتاح' : 'مفاتيح'} ومعاك {data.available_keys} مفتاح
            {data.max_cards_per_customer_per_day > 0
              ? ` — النهاردة ${data.cards_today} من ${data.max_cards_per_customer_per_day}`
              : ''}
            {Number(data.validity_days || 0) > 0 ? ` — صلاحية الجائزة ${data.validity_days} يوم` : ''}
          </p>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700">
          {error}
        </div>
      )}

      <div className="mt-3">
        {revealed?.prize ? (
          <div className="rounded-2xl bg-amber-50 border border-amber-300 p-5 text-center">
            <p className="text-sm font-black text-amber-800">🎉 مبروك! جائزتك</p>
            <p className="mt-1 text-2xl font-black text-[#A92224]">{revealed.prize.name_ar}</p>
            <button
              type="button"
              onClick={() => void copyCode(String(revealed.prize.coupon_code))}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-white border border-amber-400 px-4 py-2 font-black tracking-wider"
            >
              {revealed.prize.coupon_code}
              {copied === revealed.prize.coupon_code ? (
                <Check className="w-4 h-4 text-emerald-600" />
              ) : (
                <Copy className="w-4 h-4 text-amber-600" />
              )}
            </button>
            <p className="mt-2 text-[11px] font-bold text-stone-500">
              الهدية اتضافت لمكافآتك. استخدم رمز الهدية ده بنفسك وانت بتأكد طلبك، أو ابعته لحد من أصحابك يستخدمه — الرمز بيشتغل مرة واحدة بس.
            </p>
            {revealed.prize.shareable !== false && (
              <button
                type="button"
                onClick={() => void shareCode(String(revealed.prize.coupon_code), String(revealed.prize.name_ar))}
                className="mt-3 ml-2 rounded-xl bg-[#A92224] text-white px-4 py-2 text-sm font-black"
              >
                ابعت الهدية لصاحبك 🎁
              </button>
            )}
            <button
              type="button"
              onClick={() => setRevealed(null)}
              className="mt-3 rounded-xl border border-slate-200 px-4 py-2 text-sm font-black text-slate-700"
            >
              تمام
            </button>
          </div>
        ) : activeCard ? (
          <div>
            <p className="mb-2 text-center text-sm font-black text-[#A92224]">اخدش هنا بإصبعك 👆</p>
            <div className="relative overflow-hidden rounded-3xl" style={{ height: 190 }}>
              <div className="absolute inset-0 bg-amber-50 flex flex-col items-center justify-center border-4 border-dashed border-amber-300 rounded-3xl">
                <span className="text-5xl">🎟️</span>
                <span className="mt-2 font-black text-amber-800">الكوبون تحت الخدش</span>
                <span className="text-[11px] font-bold text-stone-500">اخدش عشان يظهر رمز الهدية</span>
              </div>
              <canvas
                ref={canvasRef}
                width={640}
                height={190}
                className="absolute inset-0 h-full w-full touch-none"
                onPointerDown={(e) => {
                  scratchingRef.current = true;
                  scratchAt(e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (scratchingRef.current) scratchAt(e.clientX, e.clientY);
                }}
                onPointerUp={() => {
                  scratchingRef.current = false;
                }}
                onPointerLeave={() => {
                  scratchingRef.current = false;
                }}
              />
              {busy && (
                <div className="absolute inset-0 bg-white/60 flex items-center justify-center font-black text-[#A92224]">
                  بنظهر جائزتك…
                </div>
              )}
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void issue()}
            className="w-full rounded-2xl bg-[#A92224] py-3.5 text-white font-black flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <KeyRound className="w-5 h-5" />
            خد كوبون واخدش بـ {data.keys_per_card} {data.keys_per_card === 1 ? 'مفتاح' : 'مفاتيح'}
          </button>
        )}
      </div>

      {Array.isArray(data.possible_prizes) && data.possible_prizes.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {data.possible_prizes.map((p: any, i: number) => (
            <span
              key={i}
              className="rounded-lg bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] font-extrabold text-amber-800"
            >
              {p.name_ar}
              {Number(p.min_order_amount || 0) > 0 ? ` (طلب فوق ${Number(p.min_order_amount)} ج.م)` : ''}
            </span>
          ))}
        </div>
      )}

      {myCards.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-black text-slate-900">هدايا الخدش في مكافآتي</p>
          <div className="mt-2 space-y-2">
            {myCards.map((c: any) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2"
              >
                <div>
                  <p className="text-sm font-black">{c.prize?.name_ar}</p>
                  <p className="text-[11px] font-bold text-slate-500">
                    {c.prize?.coupon_used ? 'الكوبون اتستخدم' : `الكود: ${c.prize?.coupon_code}`}
                  </p>
                </div>
                {!c.prize?.coupon_used && c.prize?.shareable !== false && (
                  <button
                    type="button"
                    onClick={() => void shareCode(String(c.prize?.coupon_code || ''), String(c.prize?.name_ar || ''))}
                    className="text-[#A92224] text-xs font-black"
                  >
                    ابعتها لصاحبك
                  </button>
                )}
                {!c.prize?.coupon_used && (
                  <button
                    type="button"
                    onClick={() => void copyCode(String(c.prize?.coupon_code || ''))}
                    className="text-amber-600"
                    aria-label="نسخ الكود"
                  >
                    {copied === c.prize?.coupon_code ? <Check className="w-5 h-5 text-emerald-600" /> : <Copy className="w-5 h-5" />}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
