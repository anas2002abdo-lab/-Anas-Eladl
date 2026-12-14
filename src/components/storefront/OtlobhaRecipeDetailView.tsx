import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Image as ImageIcon,
  Info,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Share2,
  ShoppingBag,
  Timer,
  Trash2,
  Users,
  Video,
} from 'lucide-react';
import { api } from '../../lib/api';
import type { RecipeDetail, RecipeIngredient, RecipeLinkedProduct } from '../../shared/types';

export interface SelectedRecipeCartItem {
  product: RecipeLinkedProduct;
  qty: number;
}

interface Props {
  recipeId: string;
  onBack: () => void;
  onAddIngredientsToCart: (items: SelectedRecipeCartItem[]) => void;
  onNotify?: (msg: string) => void;
}

function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getEmbedVideoUrl(url: string): { kind: 'iframe' | 'video'; src: string } | null {
  const clean = String(url || '').trim();
  if (!clean) return null;
  const ytMatch = clean.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/
  );
  if (ytMatch) {
    return { kind: 'iframe', src: `https://www.youtube.com/embed/${ytMatch[1]}` };
  }
  const vimeoMatch = clean.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vimeoMatch) {
    return { kind: 'iframe', src: `https://player.vimeo.com/video/${vimeoMatch[1]}` };
  }
  return { kind: 'video', src: clean };
}

function resolveWeightedStep(prod: RecipeLinkedProduct): number {
  if (!prod.is_weighted) return 1;
  const raw = Number(prod.weight_step || 0.25);
  if (!Number.isFinite(raw) || raw <= 0) return 0.25;
  return Math.min(0.25, Math.max(0.05, raw));
}

function formatRecipeQty(qty: number, isWeighted: boolean, weightUnit?: string): string {
  const clean = Math.round(qty * 1000) / 1000;
  if (!isWeighted) return `${Math.max(1, Math.round(clean))}`;
  const numText = Number.isInteger(clean) ? `${clean}` : `${clean}`;
  const unit = (weightUnit || 'كجم').trim() || 'كجم';
  return `${numText} ${unit}`;
}

function getAllIngredientProducts(ing: RecipeIngredient): RecipeLinkedProduct[] {
  const seen = new Set<string>();
  const combined: RecipeLinkedProduct[] = [];
  for (const p of [...(ing.products || []), ...(ing.suggested_alternatives || [])]) {
    if (p.product_id && !seen.has(p.product_id)) {
      seen.add(p.product_id);
      combined.push(p);
    }
  }
  return combined;
}

const WEIGHT_QUICK_PRESETS: Array<{ label: string; value: number }> = [
  { label: 'ربع', value: 0.25 },
  { label: 'نص', value: 0.5 },
  { label: '¾', value: 0.75 },
  { label: '1 كجم', value: 1 },
];

export const OtlobhaRecipeDetailView: React.FC<Props> = ({
  recipeId,
  onBack,
  onAddIngredientsToCart,
  onNotify,
}) => {
  const [recipe, setRecipe] = useState<RecipeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'ingredients' | 'steps'>('ingredients');
  const [showVideo, setShowVideo] = useState(false);

  // Ingredient shopping state: maps ingredientId -> selected productId, qty, haveAtHome, deselected/removed
  const [selectedProductByIng, setSelectedProductByIng] = useState<Record<string, string>>({});
  const [qtyByIng, setQtyByIng] = useState<Record<string, number>>({});
  const [haveAtHome, setHaveAtHome] = useState<Record<string, boolean>>({});
  const [removedIngs, setRemovedIngs] = useState<Record<string, boolean>>({});

  // Cook Step-by-Step state
  const [completedSteps, setCompletedSteps] = useState<Record<string, boolean>>({});
  const [timerRemaining, setTimerRemaining] = useState<Record<string, number>>({});
  const [runningTimers, setRunningTimers] = useState<Record<string, boolean>>({});
  const [finishedTimers, setFinishedTimers] = useState<Record<string, boolean>>({});
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setShowVideo(false);

    api
      .getRecipeDetail(recipeId)
      .then((res) => {
        if (!active) return;
        const r = res.recipe;
        setRecipe(r);

        const initSelected: Record<string, string> = {};
        const initQty: Record<string, number> = {};
        for (const grp of r.groups) {
          for (const ing of grp.ingredients) {
            const allOpts = getAllIngredientProducts(ing);
            let picked: RecipeLinkedProduct | undefined;
            if (ing.default_product_id) {
              picked = allOpts.find(
                (p) => p.product_id === ing.default_product_id && p.is_available
              );
            }
            if (!picked) {
              picked = allOpts.find((p) => p.is_available && p.is_recommended);
            }
            if (!picked) {
              picked = allOpts.find((p) => p.is_available);
            }
            if (picked) {
              initSelected[ing.id] = picked.product_id;
              const step = resolveWeightedStep(picked);
              const defQty = Number(picked.default_qty || (picked.is_weighted ? step : 1));
              initQty[ing.id] = Math.round(Math.max(step, defQty) * 1000) / 1000;
            }
          }
        }
        setSelectedProductByIng(initSelected);
        setQtyByIng(initQty);
        setHaveAtHome({});
        setRemovedIngs({});

        let restoredCompleted: Record<string, boolean> = {};
        try {
          const saved = sessionStorage.getItem(`otlobha_recipe_steps_${r.id}`);
          if (saved) restoredCompleted = JSON.parse(saved);
        } catch {
          // ignore
        }
        setCompletedSteps(restoredCompleted);

        const initTimers: Record<string, number> = {};
        for (const st of r.steps) {
          if (st.timer_seconds > 0) initTimers[st.id] = st.timer_seconds;
        }
        setTimerRemaining(initTimers);
        setRunningTimers({});
        setFinishedTimers({});
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'تعذر تحميل تفاصيل الوصفة');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [recipeId]);

  useEffect(() => {
    if (!recipe) return;
    try {
      sessionStorage.setItem(`otlobha_recipe_steps_${recipe.id}`, JSON.stringify(completedSteps));
    } catch {
      // ignore
    }
  }, [recipe, completedSteps]);

  const hasAnyRunningTimer = useMemo(
    () => Object.values(runningTimers).some(Boolean),
    [runningTimers]
  );

  useEffect(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (!hasAnyRunningTimer) return;

    intervalRef.current = setInterval(() => {
      setTimerRemaining((prev) => {
        let changed = false;
        const next = { ...prev };
        const newlyFinished: string[] = [];

        for (const [stepId, isRun] of Object.entries(runningTimers)) {
          if (!isRun) continue;
          const cur = Number(prev[stepId] ?? 0);
          if (cur > 1) {
            next[stepId] = cur - 1;
            changed = true;
          } else if (cur === 1) {
            next[stepId] = 0;
            newlyFinished.push(stepId);
            changed = true;
          }
        }

        if (newlyFinished.length > 0) {
          setRunningTimers((rt) => {
            const copy = { ...rt };
            for (const sid of newlyFinished) copy[sid] = false;
            return copy;
          });
          setFinishedTimers((ft) => {
            const copy = { ...ft };
            for (const sid of newlyFinished) copy[sid] = true;
            return copy;
          });
          onNotify?.('انتهى مؤقت خطوة الطبخ!');
        }

        return changed ? next : prev;
      });
    }, 1000);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [hasAnyRunningTimer, runningTimers, onNotify]);

  // Compute live selected shopping basket summary
  const shoppingSummary = useMemo(() => {
    if (!recipe) {
      return {
        items: [] as SelectedRecipeCartItem[],
        totalAmount: 0,
        totalItems: 0,
        storesCount: 0,
        storeNames: [] as string[],
      };
    }
    const selectedItems: SelectedRecipeCartItem[] = [];
    const storesMap = new Map<string, string>();
    let totalAmount = 0;

    for (const grp of recipe.groups) {
      for (const ing of grp.ingredients) {
        if (haveAtHome[ing.id] || removedIngs[ing.id]) continue;
        const pid = selectedProductByIng[ing.id];
        if (!pid) continue;
        const allOpts = getAllIngredientProducts(ing);
        const prod = allOpts.find((p) => p.product_id === pid);
        if (!prod || !prod.is_available) continue;
        const qty = Number(qtyByIng[ing.id] ?? prod.default_qty ?? 1);
        if (qty <= 0) continue;
        selectedItems.push({ product: prod, qty });
        totalAmount += prod.effective_price * qty;
        storesMap.set(prod.merchant_id, prod.merchant_name);
      }
    }

    return {
      items: selectedItems,
      totalAmount: Math.round(totalAmount * 100) / 100,
      totalItems: selectedItems.length,
      storesCount: storesMap.size,
      storeNames: Array.from(storesMap.values()),
    };
  }, [recipe, haveAtHome, removedIngs, selectedProductByIng, qtyByIng]);

  const completedStepsCount = useMemo(() => {
    if (!recipe) return 0;
    return recipe.steps.filter((s) => Boolean(completedSteps[s.id])).length;
  }, [recipe, completedSteps]);

  const handleSelectProductForIng = (ingId: string, prod: RecipeLinkedProduct) => {
    if (!prod.is_available) return;
    const isSameProduct = selectedProductByIng[ingId] === prod.product_id && !removedIngs[ingId];
    setSelectedProductByIng((prev) => ({ ...prev, [ingId]: prod.product_id }));
    setRemovedIngs((prev) => ({ ...prev, [ingId]: false }));
    setHaveAtHome((prev) => ({ ...prev, [ingId]: false }));
    setQtyByIng((prev) => {
      if (isSameProduct && prev[ingId] && prev[ingId] > 0) return prev;
      const step = resolveWeightedStep(prod);
      const fallback = prod.default_qty && prod.default_qty > 0 ? prod.default_qty : step;
      return {
        ...prev,
        [ingId]: Math.round(Math.max(step, fallback) * 1000) / 1000,
      };
    });
  };

  const handleSetExactQty = (ingId: string, nextQty: number) => {
    const clean = Math.round(nextQty * 1000) / 1000;
    if (clean <= 0.001) return;
    setRemovedIngs((prev) => ({ ...prev, [ingId]: false }));
    setHaveAtHome((prev) => ({ ...prev, [ingId]: false }));
    setQtyByIng((prev) => ({ ...prev, [ingId]: clean }));
  };

  const handleStepQty = (ingId: string, prod: RecipeLinkedProduct, dir: 1 | -1) => {
    const step = resolveWeightedStep(prod);
    const cur = Number(qtyByIng[ingId] ?? prod.default_qty ?? step);
    const next = Math.round((cur + dir * step) * 1000) / 1000;
    if (next <= 0.001) {
      setRemovedIngs((r) => ({ ...r, [ingId]: true }));
      setQtyByIng((prev) => ({ ...prev, [ingId]: step }));
      return;
    }
    setQtyByIng((prev) => ({ ...prev, [ingId]: Math.min(20, next) }));
  };

  const handleShare = async () => {
    if (!recipe) return;
    const shareText = `${recipe.title_ar} — تسوق مكوناتها واطبخها خطوة بخطوة على منصة اطلبها`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: recipe.title_ar,
          text: shareText,
          url: window.location.href,
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareText}\n${window.location.href}`);
        onNotify?.('تم نسخ رابط الوصفة للمشاركة');
      }
    } catch {
      // cancelled
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 pb-28" dir="rtl">
        <div className="h-60 rounded-b-[28px] bg-slate-200 animate-pulse" />
        <div className="h-12 rounded-2xl bg-slate-100 animate-pulse" />
        <div className="h-56 rounded-[22px] bg-white border border-slate-200 animate-pulse" />
        <div className="h-56 rounded-[22px] bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (error || !recipe) {
    return (
      <div
        className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-3"
        dir="rtl"
      >
        <ChefHat className="w-10 h-10 text-slate-300 mx-auto" />
        <p className="text-sm font-bold text-slate-700">{error || 'الوصفة غير متاحة حاليًا'}</p>
        <button
          type="button"
          onClick={onBack}
          className="px-5 py-2.5 rounded-xl bg-[#A92224] text-white text-xs font-extrabold cursor-pointer"
        >
          العودة لقائمة الوصفات
        </button>
      </div>
    );
  }

  const videoInfo = getEmbedVideoUrl(recipe.video_url);
  const progressPct =
    recipe.steps.length > 0 ? Math.round((completedStepsCount / recipe.steps.length) * 100) : 0;
  const multipleGroups = recipe.groups.length > 1;

  return (
    <div className="space-y-4 pb-32 max-w-3xl mx-auto" dir="rtl">
      {/* 1. HERO PHOTO / VIDEO WITH ROUNDED BOTTOM & FLOATING CONTROLS */}
      <div className="relative rounded-[26px] overflow-hidden bg-slate-900 shadow-[0_12px_32px_rgba(15,23,42,0.12)]">
        <div className="relative aspect-[16/10] sm:aspect-[16/9] w-full">
          {showVideo && videoInfo ? (
            videoInfo.kind === 'iframe' ? (
              <iframe
                src={videoInfo.src}
                title={recipe.title_ar}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <video
                src={videoInfo.src}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-cover bg-black"
              />
            )
          ) : recipe.image_url ? (
            <img
              src={recipe.image_url}
              alt={recipe.title_ar}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#3D1214] via-[#7A1A1D] to-[#A92224] flex flex-col items-center justify-center text-white/90 gap-2">
              <ChefHat className="w-12 h-12" />
              <span className="text-sm font-black">{recipe.title_ar}</span>
            </div>
          )}

          {!showVideo && (
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/25 pointer-events-none" />
          )}

          {/* Top Floating Circular Controls */}
          <div className="absolute top-3.5 inset-x-3.5 flex items-center justify-between gap-2 z-20">
            <button
              type="button"
              onClick={onBack}
              className="w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
              aria-label="رجوع"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2">
              {videoInfo && (
                <button
                  type="button"
                  onClick={() => setShowVideo((v) => !v)}
                  className="h-10 px-3.5 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md text-white text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                >
                  {showVideo ? (
                    <ImageIcon className="w-4 h-4" />
                  ) : (
                    <Video className="w-4 h-4" />
                  )}
                  <span>{showVideo ? 'الصورة' : 'الفيديو'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleShare}
                className="w-10 h-10 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
                aria-label="مشاركة الوصفة"
              >
                <Share2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Bottom Centered-Right Title & Source Overlay */}
          {!showVideo && (
            <div className="absolute bottom-0 inset-x-0 px-4 sm:px-5 pb-4 pt-10 z-10 text-white">
              <h1 className="text-xl sm:text-2xl font-black leading-snug drop-shadow-xs">
                {recipe.title_ar}
              </h1>
              <p className="text-xs font-bold text-white/85 mt-1">
                {recipe.source_name || 'وصفات اطلبها'} · {recipe.prep_time_minutes} دقيقة
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 2. FLOATING SEGMENTED 2-TAB SWITCHER (تسوّق المكونات | اطبخ خطوة بخطوة) */}
      <div className="bg-slate-100/95 p-1.5 rounded-2xl grid grid-cols-2 gap-1.5 sticky top-2 z-20 backdrop-blur-md shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
        <button
          type="button"
          onClick={() => setActiveTab('ingredients')}
          className={`h-11 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition cursor-pointer ${
            activeTab === 'ingredients'
              ? 'bg-white text-[#A92224] shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ShoppingBag className="w-4 h-4 shrink-0" />
          <span>تسوّق المكونات</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('steps')}
          className={`h-11 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition cursor-pointer ${
            activeTab === 'steps'
              ? 'bg-white text-[#A92224] shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ChefHat className="w-4 h-4 shrink-0" />
          <span>اطبخ خطوة بخطوة</span>
          {recipe.steps.length > 0 && completedStepsCount > 0 && (
            <span className="text-[11px] font-bold opacity-80 tabular-nums">
              ({completedStepsCount}/{recipe.steps.length})
            </span>
          )}
        </button>
      </div>

      {/* 3. 3-ITEM HORIZONTAL METADATA CAPSULES STRIP */}
      <div className="flex items-center justify-center gap-2 sm:gap-3 flex-wrap tabular-nums">
        <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#FFF5F5] border border-[#A92224]/10 text-slate-800 text-xs font-extrabold">
          <Clock className="w-4 h-4 text-[#A92224] shrink-0" />
          <span>{recipe.prep_time_minutes} دقيقة</span>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#FFF5F5] border border-[#A92224]/10 text-slate-800 text-xs font-extrabold">
          <Users className="w-4 h-4 text-[#A92224] shrink-0" />
          <span>{recipe.servings} أشخاص</span>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#FFF5F5] border border-[#A92224]/10 text-slate-800 text-xs font-extrabold">
          <ShoppingBag className="w-4 h-4 text-[#A92224] shrink-0" />
          <span>{recipe.products_count} منتجات</span>
        </div>
      </div>

      {/* Optional Recipe Description */}
      {recipe.description_ar && (
        <p className="text-xs sm:text-[13px] text-slate-600 leading-relaxed font-medium text-center px-2">
          {recipe.description_ar}
        </p>
      )}

      {/* 4A. TAB 1: SHOP INGREDIENTS (GROUPED CARDS + HORIZONTAL SWIPEABLE PRODUCTS) */}
      {activeTab === 'ingredients' && (
        <div className="space-y-5">
          {/* Main Section Heading */}
          {!multipleGroups && (
            <div className="flex items-center gap-2 px-1">
              <ShoppingBag className="w-5 h-5 text-[#A92224] shrink-0" />
              <h2 className="text-base sm:text-lg font-black text-slate-900">المكونات</h2>
            </div>
          )}

          {recipe.groups.map((grp) => (
            <section key={grp.id} className="space-y-3">
              {multipleGroups && (
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="w-5 h-5 text-[#A92224] shrink-0" />
                    <h2 className="text-base font-black text-slate-900">{grp.title_ar}</h2>
                  </div>
                  <span className="text-xs font-bold text-slate-400 tabular-nums">
                    {grp.ingredients.length} مكونات
                  </span>
                </div>
              )}

              <div className="space-y-3.5">
                {grp.ingredients.map((ing) => {
                  const owned = Boolean(haveAtHome[ing.id]);
                  const removed = Boolean(removedIngs[ing.id]);
                  const allProducts = getAllIngredientProducts(ing);
                  const activeProdId = removed ? '' : selectedProductByIng[ing.id] || '';
                  const activeProd =
                    allProducts.find((p) => p.product_id === activeProdId && p.is_available) ||
                    null;

                  // Put the currently selected available product first in the horizontal strip (like screenshot 2)
                  const orderedProducts = [...allProducts].sort((a, b) => {
                    const aSel = activeProd?.product_id === a.product_id ? 1 : 0;
                    const bSel = activeProd?.product_id === b.product_id ? 1 : 0;
                    if (aSel !== bSel) return bSel - aSel;
                    const aRec = a.is_recommended ? 1 : 0;
                    const bRec = b.is_recommended ? 1 : 0;
                    if (aRec !== bRec) return bRec - aRec;
                    return Number(b.is_available) - Number(a.is_available);
                  });

                  const currentQty = Number(
                    qtyByIng[ing.id] ??
                      activeProd?.default_qty ??
                      (activeProd?.is_weighted ? activeProd.weight_step : 1)
                  );

                  const primaryProdName =
                    allProducts.find((p) => p.is_recommended && !p.is_available)?.name_ar ||
                    allProducts.find((p) => !p.is_available)?.name_ar ||
                    'المنتج الأساسي';

                  return (
                    <div
                      key={ing.id}
                      className={`bg-white rounded-[22px] border transition-colors p-3.5 sm:p-4 space-y-3 shadow-[0_2px_12px_rgba(15,23,42,0.03)] ${
                        owned ? 'border-slate-200/70 bg-slate-50/50' : 'border-slate-200/85'
                      }`}
                    >
                      {/* Ingredient Card Header: Name on Right + Segmented (أحتاجه | عندي) on Left */}
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <h3
                            className={`text-[15px] font-black leading-snug ${
                              owned ? 'text-slate-400 line-through' : 'text-slate-900'
                            }`}
                          >
                            {ing.name_ar}
                          </h3>
                          {(ing.quantity || ing.unit_ar || ing.is_optional) && (
                            <p className="text-[11.5px] font-semibold text-slate-400 mt-0.5 tabular-nums">
                              {ing.quantity ? `${ing.quantity} ` : ''}
                              {ing.unit_ar || ''}
                              {ing.is_optional ? ' · اختياري' : ''}
                            </p>
                          )}
                        </div>

                        {/* Segmented Toggle: أحتاجه | عندي */}
                        <div className="bg-slate-100 p-1 rounded-xl flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setHaveAtHome((prev) => ({ ...prev, [ing.id]: false }));
                              if (removed && !selectedProductByIng[ing.id]) {
                                const firstAvail = allProducts.find((p) => p.is_available);
                                if (firstAvail) handleSelectProductForIng(ing.id, firstAvail);
                              } else {
                                setRemovedIngs((prev) => ({ ...prev, [ing.id]: false }));
                              }
                            }}
                            className={`h-8 px-3 rounded-lg text-xs font-black transition cursor-pointer whitespace-nowrap ${
                              !owned
                                ? 'bg-white text-[#A92224] shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            أحتاجه
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHaveAtHome((prev) => ({ ...prev, [ing.id]: true }));
                              setRemovedIngs((prev) => ({ ...prev, [ing.id]: false }));
                            }}
                            className={`h-8 px-3 rounded-lg text-xs font-black transition cursor-pointer whitespace-nowrap ${
                              owned
                                ? 'bg-white text-[#A92224] shadow-xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            عندي
                          </button>
                        </div>
                      </div>

                      {ing.notes_ar && !owned && (
                        <p className="text-[11.5px] text-slate-500 leading-snug -mt-1">
                          {ing.notes_ar}
                        </p>
                      )}

                      {/* Owned Collapse State */}
                      {owned && (
                        <div className="rounded-xl bg-slate-100/80 px-3 py-2 text-[11.5px] font-bold text-slate-500">
                          تم استبعاده من السلة لأنك تملكه في المنزل.
                        </div>
                      )}

                      {/* Unavailable Primary Product Warm Amber Banner */}
                      {!owned && ing.primary_unavailable && (
                        <div className="rounded-xl bg-[#FFF7ED] border border-[#FDBA74] px-3 py-2.5 text-[11.5px] text-[#9A3412] font-bold flex items-start gap-2 leading-relaxed">
                          <Info className="w-4 h-4 text-[#EA580C] shrink-0 mt-0.5" />
                          <span>
                            {primaryProdName} غير متوفر حاليًا — اخترنا لك أقرب بديل، وتقدر تغيّره
                          </span>
                        </div>
                      )}

                      {/* HORIZONTAL SWIPEABLE PRODUCT CARDS STRIP */}
                      {!owned && orderedProducts.length === 0 && (
                        <p className="text-xs text-slate-400 font-semibold py-1">
                          لا توجد منتجات مرتبطة بهذا المكون حاليًا في المتاجر.
                        </p>
                      )}

                      {!owned && orderedProducts.length > 0 && (
                        <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1 snap-x">
                          {orderedProducts.map((prod) => {
                            const isSelected =
                              !removed &&
                              prod.is_available &&
                              activeProd?.product_id === prod.product_id;
                            const step = resolveWeightedStep(prod);
                            const isAtMinStep = currentQty <= step + 0.001;
                            const hasDiscount =
                              prod.is_offer &&
                              prod.sale_price !== null &&
                              prod.sale_price < prod.base_price;
                            const savingsAmount = hasDiscount
                              ? Math.round((prod.base_price - prod.effective_price) * 100) / 100
                              : 0;
                            const weightUnitLabel = (prod.weight_unit || 'كجم').trim() || 'كجم';
                            const lineSubtotal =
                              Math.round(prod.effective_price * currentQty * 100) / 100;

                            return (
                              <div
                                key={prod.product_id}
                                onClick={() =>
                                  prod.is_available &&
                                  !isSelected &&
                                  handleSelectProductForIng(ing.id, prod)
                                }
                                className={`w-[140px] sm:w-[150px] shrink-0 snap-start flex flex-col ${
                                  prod.is_available ? 'cursor-pointer' : 'cursor-default'
                                }`}
                              >
                                {/* Square Product Image Box with Floating Action Controls */}
                                <div
                                  className={`relative aspect-square w-full rounded-2xl bg-white overflow-hidden transition-all ${
                                    isSelected
                                      ? 'border-2 border-[#A92224] shadow-[0_4px_14px_rgba(169,34,36,0.12)]'
                                      : 'border border-slate-200/90'
                                  }`}
                                >
                                  <div
                                    className={`w-full h-full flex items-center justify-center p-2.5 ${
                                      !prod.is_available ? 'opacity-40 grayscale-[45%]' : ''
                                    }`}
                                  >
                                    {prod.image_url ? (
                                      <img
                                        src={prod.image_url}
                                        alt={prod.name_ar}
                                        referrerPolicy="no-referrer"
                                        className="w-full h-full object-contain"
                                      />
                                    ) : (
                                      <ShoppingBag className="w-8 h-8 text-slate-300" />
                                    )}
                                  </div>

                                  {/* Top-Right Tag: موصى به / بديل */}
                                  {prod.is_recommended && (
                                    <span
                                      className={`absolute top-2 right-2 px-2 py-0.5 rounded-lg text-[10px] font-black text-white ${
                                        prod.is_available ? 'bg-[#A92224]' : 'bg-[#A92224]/55'
                                      }`}
                                    >
                                      موصى به
                                    </span>
                                  )}
                                  {!prod.is_recommended &&
                                    prod.is_suggested_alternative &&
                                    prod.is_available && (
                                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded-lg text-[10px] font-black bg-amber-600 text-white">
                                        بديل
                                      </span>
                                    )}

                                  {/* Floating Bottom Overlay Inside Image Box */}
                                  {prod.is_available && isSelected && (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="absolute inset-x-2 bottom-2 h-9 rounded-xl bg-[#A92224] text-white px-1.5 flex items-center justify-between shadow-md"
                                    >
                                      <button
                                        type="button"
                                        onClick={() => handleStepQty(ing.id, prod, 1)}
                                        aria-label="زيادة الكمية"
                                        className="w-7 h-7 rounded-lg hover:bg-white/15 active:bg-white/25 flex items-center justify-center cursor-pointer transition"
                                      >
                                        <Plus className="w-4 h-4 stroke-[2.5]" />
                                      </button>

                                      <span className="text-[11.5px] font-black tabular-nums px-0.5 whitespace-nowrap">
                                        {formatRecipeQty(
                                          currentQty,
                                          prod.is_weighted,
                                          prod.weight_unit
                                        )}
                                      </span>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          isAtMinStep
                                            ? setRemovedIngs((prev) => ({
                                                ...prev,
                                                [ing.id]: true,
                                              }))
                                            : handleStepQty(ing.id, prod, -1)
                                        }
                                        aria-label={isAtMinStep ? 'حذف المنتج' : 'تقليل الكمية'}
                                        className="w-7 h-7 rounded-lg hover:bg-white/15 active:bg-white/25 flex items-center justify-center cursor-pointer transition"
                                      >
                                        {isAtMinStep ? (
                                          <Trash2 className="w-3.5 h-3.5" />
                                        ) : (
                                          <Minus className="w-4 h-4 stroke-[2.5]" />
                                        )}
                                      </button>
                                    </div>
                                  )}

                                  {prod.is_available && !isSelected && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleSelectProductForIng(ing.id, prod);
                                      }}
                                      aria-label={`اختيار ${prod.name_ar}`}
                                      className="absolute bottom-2 left-2 w-9 h-9 rounded-xl bg-white hover:bg-[#FFF5F5] text-[#A92224] border border-slate-200/90 shadow-md flex items-center justify-center cursor-pointer transition active:scale-95"
                                    >
                                      <Plus className="w-5 h-5 stroke-[2.5]" />
                                    </button>
                                  )}
                                </div>

                                {/* Compact Product Info Below Image */}
                                <div className="pt-2 px-0.5 space-y-0.5 text-right">
                                  {/* Merchant / Brand Row */}
                                  <div className="flex items-center gap-0.5 text-[11px] font-semibold text-slate-400">
                                    <span className="truncate">{prod.merchant_name}</span>
                                    <ChevronLeft className="w-3 h-3 shrink-0 opacity-75" />
                                  </div>

                                  {/* Product Name */}
                                  <div
                                    className={`text-[12.5px] font-extrabold leading-snug line-clamp-1 ${
                                      prod.is_available ? 'text-slate-900' : 'text-slate-400'
                                    }`}
                                  >
                                    {prod.name_ar}
                                  </div>

                                  {/* Size / Weight Unit */}
                                  <div className="text-[11px] font-semibold text-slate-400 truncate">
                                    {prod.size_label
                                      ? prod.size_label
                                      : prod.is_weighted
                                      ? `بالوزن · ${weightUnitLabel}`
                                      : 'عبوة'}
                                  </div>

                                  {/* Price / Availability Row */}
                                  <div className="pt-0.5 tabular-nums">
                                    {!prod.is_available ? (
                                      <span className="text-xs font-extrabold text-slate-400">
                                        غير متوفر
                                      </span>
                                    ) : (
                                      <div className="space-y-1">
                                        <div className="flex items-baseline gap-1.5 flex-wrap">
                                          <span
                                            className={`text-[13.5px] font-black leading-none ${
                                              hasDiscount ? 'text-[#A92224]' : 'text-slate-900'
                                            }`}
                                          >
                                            {prod.effective_price.toFixed(2)}
                                            <span className="text-[10.5px] font-extrabold mr-0.5">
                                              ج.م
                                            </span>
                                          </span>
                                          {hasDiscount && (
                                            <span className="text-[11px] font-semibold text-slate-400 line-through">
                                              {prod.base_price.toFixed(2)}
                                            </span>
                                          )}
                                        </div>

                                        {savingsAmount > 0 && (
                                          <div className="inline-flex items-center gap-0.5 text-[10.5px] font-black text-[#A92224]">
                                            <Flame className="w-3 h-3 text-orange-500 fill-orange-500" />
                                            <span>وفر {savingsAmount.toFixed(2)} ج.م</span>
                                          </div>
                                        )}

                                        {isSelected && prod.is_weighted && (
                                          <div className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#FFF5F5] border border-[#A92224]/20 text-[10.5px] font-black text-[#A92224]">
                                            = {lineSubtotal.toFixed(2)} ج.م
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Compact Weight Quick-Select Strip for Weighted Selected Products */}
                      {!owned && !removed && activeProd && activeProd.is_available && activeProd.is_weighted && (
                        <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-extrabold text-slate-500 ml-0.5">
                              الوزن:
                            </span>
                            {WEIGHT_QUICK_PRESETS.map((preset) => {
                              const activePreset = Math.abs(currentQty - preset.value) < 0.01;
                              const unitLbl = (activeProd.weight_unit || 'كجم').trim() || 'كجم';
                              const presetLabel =
                                preset.value === 1 ? `1 ${unitLbl}` : preset.label;
                              return (
                                <button
                                  key={preset.value}
                                  type="button"
                                  onClick={() => handleSetExactQty(ing.id, preset.value)}
                                  className={`h-7 px-2.5 rounded-lg text-[11px] font-extrabold border transition cursor-pointer ${
                                    activePreset
                                      ? 'bg-[#A92224] border-[#A92224] text-white'
                                      : 'bg-white border-slate-200 text-slate-700 hover:border-[#A92224]/50'
                                  }`}
                                >
                                  {presetLabel}
                                </button>
                              );
                            })}
                          </div>
                          <span className="text-xs font-black text-[#A92224] tabular-nums">
                            الإجمالي: {(Math.round(activeProd.effective_price * currentQty * 100) / 100).toFixed(2)} ج.م
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* 4B. TAB 2: COOK STEP BY STEP */}
      {activeTab === 'steps' && (
        <div className="space-y-4">
          {/* Cooking Progress Card */}
          <div className="bg-white rounded-[22px] border border-slate-200/85 p-4 space-y-2.5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black text-slate-900">تقدم تحضير الوصفة</h2>
                <p className="text-xs text-slate-500 font-semibold mt-0.5 tabular-nums">
                  أكملت {completedStepsCount} من {recipe.steps.length} خطوات
                </p>
              </div>
              <span className="text-lg font-black text-[#A92224] tabular-nums">
                {progressPct}%
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  progressPct === 100 ? 'bg-emerald-500' : 'bg-[#A92224]'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {progressPct === 100 && recipe.steps.length > 0 && (
              <p className="text-xs font-extrabold text-emerald-700">
                بالهنا والشفا! تم إكمال جميع خطوات الوصفة بنجاح.
              </p>
            )}
          </div>

          {/* Ordered Steps List */}
          <div className="space-y-3">
            {recipe.steps.map((step) => {
              const isDone = Boolean(completedSteps[step.id]);
              const hasTimer = step.timer_seconds > 0;
              const remSec = Number(timerRemaining[step.id] ?? step.timer_seconds);
              const isRunning = Boolean(runningTimers[step.id]);
              const isFinished =
                Boolean(finishedTimers[step.id]) || (hasTimer && remSec === 0);

              return (
                <div
                  key={step.id}
                  className={`bg-white rounded-[22px] border p-4 space-y-3 transition ${
                    isDone ? 'border-emerald-300 bg-emerald-50/30' : 'border-slate-200/85'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setCompletedSteps((prev) => ({
                          ...prev,
                          [step.id]: !prev[step.id],
                        }))
                      }
                      aria-label={isDone ? 'إلغاء إكمال الخطوة' : 'تحديد الخطوة كمكتملة'}
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border-2 font-black text-xs transition cursor-pointer mt-0.5 ${
                        isDone
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:border-[#A92224]'
                      }`}
                    >
                      {isDone ? <Check className="w-4 h-4 stroke-[3]" /> : step.step_number}
                    </button>

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3
                          className={`text-sm font-black ${
                            isDone ? 'line-through text-emerald-900/70' : 'text-slate-900'
                          }`}
                        >
                          {step.step_number}. {step.title_ar}
                        </h3>
                        {isDone && (
                          <span className="text-[11px] font-extrabold text-emerald-700 flex items-center gap-1 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>مكتملة</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs sm:text-sm text-slate-700 leading-relaxed font-medium">
                        {step.instruction_ar}
                      </p>
                      {step.tip_ar && (
                        <p className="text-[11.5px] text-[#9A3412] bg-[#FFF7ED] border border-[#FDBA74]/60 rounded-xl px-3 py-2 font-semibold mt-1.5">
                          نصيحة الشيف: {step.tip_ar}
                        </p>
                      )}
                    </div>
                  </div>

                  {hasTimer && (
                    <div
                      className={`rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 border ${
                        isFinished
                          ? 'bg-emerald-50 border-emerald-200'
                          : isRunning
                          ? 'bg-[#FFF5F5] border-[#A92224]/30'
                          : 'bg-slate-50 border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Timer
                          className={`w-4 h-4 ${
                            isFinished
                              ? 'text-emerald-600'
                              : isRunning
                              ? 'text-[#A92224]'
                              : 'text-slate-500'
                          }`}
                        />
                        <span className="text-base font-black font-mono tabular-nums text-slate-900">
                          {formatTimerClock(remSec)}
                        </span>
                        <span className="text-[11px] font-bold text-slate-500">
                          {isFinished
                            ? 'انتهى الوقت'
                            : isRunning
                            ? 'المؤقت يعمل'
                            : 'مؤقت الخطوة'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (remSec <= 0) {
                              setTimerRemaining((p) => ({
                                ...p,
                                [step.id]: step.timer_seconds,
                              }));
                              setFinishedTimers((p) => ({ ...p, [step.id]: false }));
                              setRunningTimers((p) => ({ ...p, [step.id]: true }));
                            } else {
                              setRunningTimers((p) => ({ ...p, [step.id]: !p[step.id] }));
                            }
                          }}
                          className={`h-8 px-3 rounded-lg text-xs font-extrabold flex items-center gap-1 cursor-pointer transition ${
                            isRunning
                              ? 'bg-slate-900 text-white'
                              : 'bg-[#A92224] hover:bg-[#8E1B1D] text-white'
                          }`}
                        >
                          {isRunning ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>{isRunning ? 'إيقاف' : 'تشغيل'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRunningTimers((p) => ({ ...p, [step.id]: false }));
                            setFinishedTimers((p) => ({ ...p, [step.id]: false }));
                            setTimerRemaining((p) => ({
                              ...p,
                              [step.id]: step.timer_seconds,
                            }));
                          }}
                          aria-label="إعادة ضبط المؤقت"
                          className="w-8 h-8 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 5. FLOATING FULL-WIDTH BOTTOM CTA BAR (MATCHING SCREENSHOT IN #A92224) */}
      <div className="fixed bottom-16 lg:bottom-4 inset-x-0 z-30 px-3 sm:px-4 pointer-events-none">
        <div className="max-w-3xl mx-auto pointer-events-auto">
          <button
            type="button"
            disabled={shoppingSummary.totalItems === 0}
            onClick={() => onAddIngredientsToCart(shoppingSummary.items)}
            className={`w-full h-[54px] rounded-2xl px-4 flex items-center justify-between gap-3 transition-all shadow-[0_10px_28px_rgba(169,34,36,0.28)] ${
              shoppingSummary.totalItems === 0
                ? 'bg-slate-300 text-slate-500 cursor-not-allowed shadow-none'
                : 'bg-[#A92224] hover:bg-[#8E1B1D] active:scale-[0.99] text-white cursor-pointer'
            }`}
          >
            {/* Right (RTL start): White Count Circle + CTA Text */}
            <div className="flex items-center gap-2.5">
              <span
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black tabular-nums ${
                  shoppingSummary.totalItems === 0
                    ? 'bg-white/60 text-slate-500'
                    : 'bg-white text-[#A92224]'
                }`}
              >
                {shoppingSummary.totalItems}
              </span>
              <span className="text-sm sm:text-[15px] font-black">
                أضف المكونات للسلة
              </span>
            </div>

            {/* Left (RTL end): Total Price */}
            <span className="text-base sm:text-[17px] font-black tabular-nums">
              {shoppingSummary.totalAmount.toFixed(2)} ج.م
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
