import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChefHat,
  ChevronRight,
  Clock,
  Play,
  Search,
  ShoppingBag,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import type { RecipeSummary } from '../../shared/types';
import {
  OtlobhaRecipeDetailView,
  type SelectedRecipeCartItem,
} from './OtlobhaRecipeDetailView';

interface Props {
  onBack: () => void;
  onAddIngredientsToCart: (items: SelectedRecipeCartItem[]) => void;
  onNotify?: (msg: string) => void;
  initialRecipeId?: string | null;
}

function splitPriceParts(amount: number): { whole: string; decimals: string } {
  const fixed = Math.max(0, amount).toFixed(2);
  const [whole, decimals] = fixed.split('.');
  return { whole, decimals };
}

export const OtlobhaRecipesView: React.FC<Props> = ({
  onBack,
  onAddIngredientsToCart,
  onNotify,
  initialRecipeId = null,
}) => {
  const [allRecipes, setAllRecipes] = useState<RecipeSummary[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRecipeId, setActiveRecipeId] = useState<string | null>(initialRecipeId);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialRecipeId) setActiveRecipeId(initialRecipeId);
  }, [initialRecipeId]);

  const loadRecipes = () => {
    setLoading(true);
    setError(null);
    return api
      .getRecipes({})
      .then((res) => {
        const list = res.recipes || [];
        setAllRecipes(list);
        const derivedCats = Array.from(
          new Set(
            [
              ...(res.categories || []),
              ...list.map((r) => (r.category_ar || 'وصفات متنوعة').trim()),
            ].filter(Boolean)
          )
        );
        setCategories(derivedCats);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'تعذر تحميل الوصفات');
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    loadRecipes();
  }, []);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [searchOpen]);

  const countByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of allRecipes) {
      const cat = (r.category_ar || 'وصفات متنوعة').trim();
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [allRecipes]);

  const filteredRecipes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRecipes.filter((r) => {
      const cat = (r.category_ar || 'وصفات متنوعة').trim();
      if (selectedCategory !== 'all' && cat !== selectedCategory) return false;
      if (!q) return true;
      return (
        r.title_ar.toLowerCase().includes(q) ||
        (r.description_ar || '').toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        (r.source_name || '').toLowerCase().includes(q)
      );
    });
  }, [allRecipes, selectedCategory, searchQuery]);

  const groupedSections = useMemo(() => {
    const map = new Map<string, RecipeSummary[]>();
    for (const cat of categories) {
      map.set(cat, []);
    }
    for (const r of filteredRecipes) {
      const cat = (r.category_ar || 'وصفات متنوعة').trim();
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(r);
    }
    return Array.from(map.entries())
      .filter(([, list]) => list.length > 0)
      .map(([category, items]) => ({ category, items }));
  }, [filteredRecipes, categories]);

  if (activeRecipeId) {
    return (
      <OtlobhaRecipeDetailView
        recipeId={activeRecipeId}
        onBack={() => setActiveRecipeId(null)}
        onAddIngredientsToCart={onAddIngredientsToCart}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="min-h-[75vh] pb-24 -mx-1 sm:mx-0" dir="rtl">
      {/* Sticky Single-Row Top Bar: Back + Category Chips w/ Counts + Search Trigger */}
      <div className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-100 rounded-t-2xl sm:rounded-2xl shadow-[0_2px_10px_rgba(15,23,42,0.03)] mb-5">
        <div className="flex items-center gap-2 px-2.5 sm:px-3.5 py-2.5">
          {/* Back Arrow (RTL right) */}
          <button
            type="button"
            onClick={onBack}
            aria-label="رجوع"
            className="w-10 h-10 rounded-full hover:bg-slate-100 active:bg-slate-200/70 text-slate-800 flex items-center justify-center shrink-0 cursor-pointer transition"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          {/* Horizontal Scrollable Category Pills with Icons & Count Circles */}
          <div className="flex-1 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`h-10 px-3 rounded-xl border text-xs sm:text-[13px] font-extrabold whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer transition ${
                selectedCategory === 'all'
                  ? 'border-[#A92224] bg-[#FFF5F5] text-[#A92224]'
                  : 'border-slate-200/90 bg-white text-slate-700 hover:border-slate-300'
              }`}
            >
              <UtensilsCrossed
                className={`w-4 h-4 shrink-0 ${
                  selectedCategory === 'all' ? 'text-[#A92224]' : 'text-slate-400'
                }`}
              />
              <span>الكل</span>
              <span
                className={`min-w-[22px] h-[22px] px-1.5 rounded-full text-[11px] font-black inline-flex items-center justify-center tabular-nums ${
                  selectedCategory === 'all'
                    ? 'bg-[#A92224] text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {allRecipes.length}
              </span>
            </button>

            {categories.map((cat) => {
              const active = selectedCategory === cat;
              const count = countByCategory[cat] || 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`h-10 px-3 rounded-xl border text-xs sm:text-[13px] font-extrabold whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer transition ${
                    active
                      ? 'border-[#A92224] bg-[#FFF5F5] text-[#A92224]'
                      : 'border-slate-200/90 bg-white text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <UtensilsCrossed
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#A92224]' : 'text-slate-400'
                    }`}
                  />
                  <span>{cat}</span>
                  <span
                    className={`min-w-[22px] h-[22px] px-1.5 rounded-full text-[11px] font-black inline-flex items-center justify-center tabular-nums ${
                      active
                        ? 'bg-[#A92224] text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search Icon Toggle (RTL left) */}
          <button
            type="button"
            onClick={() => {
              if (searchOpen && searchQuery) {
                setSearchQuery('');
              }
              setSearchOpen((v) => !v);
            }}
            aria-label="بحث في الوصفات"
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition ${
              searchOpen || searchQuery
                ? 'bg-[#FFF5F5] text-[#A92224]'
                : 'hover:bg-slate-100 text-slate-700'
            }`}
          >
            {searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
          </button>
        </div>

        {/* Expandable Search Input */}
        {searchOpen && (
          <div className="px-3 pb-3 pt-0.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#A92224] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                dir="rtl"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن وصفة أو أكلة..."
                className="w-full h-10 pr-10 pl-9 rounded-xl bg-[#F6F7F9] border border-slate-200 focus:border-[#A92224] focus:bg-white focus:outline-none text-sm font-semibold text-slate-900"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="w-7 h-7 rounded-full hover:bg-slate-200 flex items-center justify-center absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Loading Skeleton (2-col portrait cards) */}
      {loading && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4 px-1">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="space-y-2.5 animate-pulse">
              <div className="aspect-[4/5] rounded-[22px] bg-slate-200" />
              <div className="h-4 bg-slate-200 rounded w-4/5" />
              <div className="flex gap-1.5">
                <div className="h-5 bg-slate-100 rounded-lg w-12" />
                <div className="h-5 bg-slate-100 rounded-lg w-10" />
                <div className="h-5 bg-slate-100 rounded-lg w-10" />
              </div>
              <div className="h-5 bg-slate-200 rounded w-1/2" />
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="bg-white rounded-3xl border border-rose-200 p-8 text-center space-y-3">
          <p className="text-sm font-bold text-rose-700">{error}</p>
          <button
            type="button"
            onClick={() => loadRecipes()}
            className="px-5 py-2.5 rounded-xl bg-[#A92224] text-white text-xs font-extrabold cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && groupedSections.length === 0 && (
        <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center space-y-2.5">
          <ChefHat className="w-11 h-11 text-slate-300 mx-auto" />
          <h3 className="text-sm font-black text-slate-800">لا توجد وصفات مطابقة لبحثك حاليًا</h3>
          <p className="text-xs text-slate-500">جرّب البحث باسم مختلف أو تصفح كل التصنيفات.</p>
          {(searchQuery || selectedCategory !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('all');
              }}
              className="mt-1 px-4 py-2 rounded-xl bg-[#A92224] text-white text-xs font-extrabold cursor-pointer"
            >
              عرض جميع الوصفات
            </button>
          )}
        </div>
      )}

      {/* Category-Grouped Sections with 2-Column Portrait Recipe Cards */}
      {!loading && !error && groupedSections.length > 0 && (
        <div className="space-y-7 px-1">
          {groupedSections.map(({ category, items }) => (
            <section key={category} className="space-y-3.5">
              {/* Section Heading */}
              <div className="flex items-center justify-between gap-2 px-0.5">
                <div className="flex items-center gap-2">
                  <UtensilsCrossed className="w-5 h-5 text-[#A92224] shrink-0" />
                  <h2 className="text-base sm:text-lg font-black text-slate-900">
                    {category}
                  </h2>
                </div>
                {selectedCategory === 'all' && items.length > 0 && (
                  <span className="text-xs font-bold text-slate-400 tabular-nums">
                    {items.length} وصفة
                  </span>
                )}
              </div>

              {/* Portrait Cards Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
                {items.map((r) => {
                  const hasPrice = r.estimated_total > 0;
                  const priceParts = splitPriceParts(r.estimated_total);
                  return (
                    <article
                      key={r.id}
                      onClick={() => setActiveRecipeId(r.id)}
                      className="group cursor-pointer flex flex-col"
                    >
                      {/* Portrait Rounded Image */}
                      <div className="relative aspect-[4/5] w-full rounded-[22px] overflow-hidden bg-slate-100 shadow-[0_4px_16px_rgba(15,23,42,0.06)]">
                        {r.image_url ? (
                          <img
                            src={r.image_url}
                            alt={r.title_ar}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-[#3D1214] to-[#A92224] flex items-center justify-center text-white/85">
                            <ChefHat className="w-10 h-10" />
                          </div>
                        )}

                        {/* Subtle bottom scrim for source pill legibility */}
                        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/35 to-transparent pointer-events-none" />

                        {/* Top-Left Video Badge */}
                        {r.video_url && (
                          <div className="absolute top-2.5 left-2.5 bg-black/60 backdrop-blur-sm text-white px-2 py-0.5 rounded-lg text-[11px] font-bold flex items-center gap-1">
                            <Play className="w-3 h-3 fill-white" />
                            <span>فيديو</span>
                          </div>
                        )}

                        {/* Bottom-Right Floating Source Pill */}
                        <div className="absolute bottom-2.5 right-2.5 max-w-[85%] bg-white/95 backdrop-blur-sm rounded-full pl-2.5 pr-1 py-1 shadow-sm flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded-full bg-[#FFF5F5] border border-[#A92224]/20 text-[#A92224] flex items-center justify-center shrink-0">
                            <ChefHat className="w-3 h-3" />
                          </span>
                          <span className="text-[11px] font-extrabold text-slate-800 truncate">
                            {r.source_name || 'وصفات اطلبها'}
                          </span>
                        </div>
                      </div>

                      {/* Clean Unboxed Info Block Below Image */}
                      <div className="pt-2.5 px-0.5 space-y-1.5">
                        <h3 className="text-[13.5px] sm:text-sm font-black text-slate-900 leading-snug line-clamp-1 group-hover:text-[#A92224] transition-colors">
                          {r.title_ar}
                        </h3>

                        {/* 3 Inline Compact Metadata Chips (Time · Products · Servings) */}
                        <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-[#FFF5F5] text-slate-700 text-[11px] font-bold">
                            <Clock className="w-3 h-3 text-[#A92224] shrink-0" />
                            <span>{r.prep_time_minutes} د</span>
                          </span>
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-[#FFF5F5] text-slate-700 text-[11px] font-bold">
                            <ShoppingBag className="w-3 h-3 text-[#A92224] shrink-0" />
                            <span>{r.products_count}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-[#FFF5F5] text-slate-700 text-[11px] font-bold">
                            <Users className="w-3 h-3 text-[#A92224] shrink-0" />
                            <span>{r.servings}</span>
                          </span>
                        </div>

                        {/* Estimated Price Line */}
                        <div className="flex items-baseline gap-1 text-[#A92224] tabular-nums pt-0.5">
                          {hasPrice ? (
                            <>
                              <span className="text-xs font-extrabold opacity-80">≈</span>
                              <span className="text-[16px] font-black leading-none">
                                {priceParts.whole}
                              </span>
                              <span className="text-[11px] font-extrabold leading-none">
                                .{priceParts.decimals}
                              </span>
                              <span className="text-[11px] font-extrabold mr-0.5">ج.م</span>
                            </>
                          ) : (
                            <span className="text-xs font-extrabold text-slate-500">
                              حسب اختيارك
                            </span>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
