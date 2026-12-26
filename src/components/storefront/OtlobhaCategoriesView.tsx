import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Apple,
  Fish,
  Flame,
  Home,
  LayoutGrid,
  Loader2,
  MapPin,
  Package,
  Search,
  Settings2,
  Shirt,
  ShoppingBasket,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  UtensilsCrossed,
} from 'lucide-react';
import { api } from '../../lib/api';
import type {
  MainCategoryExploreMerchant,
  MainCategoryInternalNode,
  MerchantRecord,
  PlatformMainCategory,
  StorefrontCategoryRecord,
  StorefrontProductCard,
} from '../../shared/types';
import { OtlobhaProductCard } from './OtlobhaProductCard';
import { useTypewriterPlaceholder } from '../../hooks/useTypewriterPlaceholder';
import { sizedMediaUrl } from '../../lib/mediaUrl';

// Merchant logo with a clean icon fallback when the stored logo file is
// missing on the server (404) instead of a broken-image glyph.
const MerchantBeadLogo: React.FC<{ image: string; name: string }> = ({ image, name }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  if (!image || failed) return <Store className="w-9 h-9 text-[#A92224]" />;
  return (
    <img
      src={sizedMediaUrl(image, 240)}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="w-full h-full object-cover"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
};

interface Props {
  categories: StorefrontCategoryRecord[];
  merchants?: Array<MerchantRecord & { rating_avg?: number; is_open?: boolean }>;
  zoneName: string;
  cartQtyMap: Record<string, number>;
  onOpenSearch: () => void;
  onOpenProduct: (productId: string, list: StorefrontProductCard[]) => void;
  onAddProduct: (product: StorefrontProductCard) => void;
  onDecrementProduct: (productId: string) => void;
  onSelectGroup?: (groupKey: string) => void;
  onSelectStore?: (merchantId: string, merchantName: string) => void;
  onOpenAllStores?: () => void;
  canAdminManageMainCategories?: boolean;
  onOpenManageMainCategories?: () => void;
  refreshKey?: number;
}

const MAIN_CAT_ICONS: Record<string, React.ComponentType<any>> = {
  offers: Tag,
  shopping_basket: ShoppingBasket,
  meat: Flame,
  produce: Apple,
  fish: Fish,
  detergents: Sparkles,
  electronics: Smartphone,
  perfumes: Sparkles,
  restaurants: UtensilsCrossed,
  home: Home,
  clothing: Shirt,
  general: LayoutGrid,
};


/* «حبات السبحة» — شريط المحلات المعتمد: دوائر بلوجو كل مطعم واسمه تحتها،
   المختار ثابت في المنتصف أكبر كأنه أقرب دائرة للشاشة وبإطار أحمر بارز،
   وكل ما بعدنا عن المنتصف الدوائر بتصغر تدريجيًا، والسحب يلفّ الحبات. */
const SIBHA_ITEM_W = 92;
const SibhaMerchantStrip: React.FC<{
  merchants: MainCategoryExploreMerchant[];
  selectedMerchantId: string | null;
  onSelectMerchant: (merchantId: string | null) => void;
}> = ({ merchants, selectedMerchantId, onSelectMerchant }) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [centerFloat, setCenterFloat] = useState(0);
  const programmaticUntilRef = useRef(0);
  const settleTimerRef = useRef<number | null>(null);
  const syncedKeyRef = useRef('');

  // Display order is reversed inside an LTR scroller so the first bead
  // («الكل» ثم أول مطعم) sits at the right edge like the approved design.
  const beads = useMemo(
    () =>
      [
        { id: null as string | null, name: 'الكل', image: '', isOpen: true },
        ...merchants.map((m) => ({
          id: m.id as string | null,
          name: m.business_name_ar,
          image: m.image_url || '',
          isOpen: Boolean(m.is_open_now),
        })),
      ].reverse(),
    [merchants]
  );
  const selectedIndex = Math.max(
    0,
    beads.findIndex((b) => b.id === selectedMerchantId)
  );

  const scrollToIndex = useCallback((idx: number, smooth: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticUntilRef.current = Date.now() + (smooth ? 650 : 120);
    el.scrollTo({ left: idx * SIBHA_ITEM_W, behavior: smooth ? 'smooth' : 'auto' });
    setCenterFloat(idx);
  }, []);

  // Center the selected bead when the merchant list first arrives / changes.
  useEffect(() => {
    const key = beads.map((b) => b.id || 'all').join('|');
    if (beads.length > 1 && syncedKeyRef.current !== key) {
      syncedKeyRef.current = key;
      requestAnimationFrame(() => scrollToIndex(selectedIndex, false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beads]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const idxFloat = el.scrollLeft / SIBHA_ITEM_W;
    setCenterFloat(idxFloat);
    if (Date.now() < programmaticUntilRef.current) return;
    if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      if (Date.now() < programmaticUntilRef.current) return;
      const nearest = Math.min(beads.length - 1, Math.max(0, Math.round(idxFloat)));
      const bead = beads[nearest];
      if (bead && bead.id !== selectedMerchantId) onSelectMerchant(bead.id);
    }, 140);
  };

  const handleTap = (idx: number) => {
    const bead = beads[idx];
    if (!bead) return;
    if (bead.id !== null && bead.id === selectedMerchantId) {
      // Tapping the centered merchant again returns to «الكل».
      const allIdx = beads.findIndex((b) => b.id === null);
      onSelectMerchant(null);
      scrollToIndex(allIdx, true);
      return;
    }
    if (bead.id !== selectedMerchantId) onSelectMerchant(bead.id);
    scrollToIndex(idx, true);
  };

  if (beads.length <= 1) return null;

  return (
    <div
      ref={scrollRef}
      dir="ltr"
      role="tablist"
      aria-label="اختيار المتجر"
      onScroll={handleScroll}
      className="w-full overflow-x-auto no-scrollbar snap-x snap-mandatory"
      style={{ paddingInline: `calc(50% - ${SIBHA_ITEM_W / 2}px)` }}
    >
      <div className="flex items-start" style={{ width: 'max-content' }}>
        {beads.map((bead, idx) => {
          const dist = Math.abs(idx - centerFloat);
          const scale = Math.max(0.58, 1 - dist * 0.17);
          const isSelected = bead.id === selectedMerchantId;
          const circle = 82;
          return (
            <button
              key={bead.id || 'all'}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-label={bead.id === null ? 'كل المتاجر' : `${bead.name} (${bead.isOpen ? 'مفتوح' : 'مغلق'})`}
              onClick={() => handleTap(idx)}
              className="snap-center shrink-0 flex flex-col items-center cursor-pointer bg-transparent border-0 pt-2 pb-1.5"
              style={{ width: SIBHA_ITEM_W }}
            >
              <span
                className="relative block rounded-full"
                style={{
                  width: circle,
                  height: circle,
                  transform: `scale(${scale})`,
                  transformOrigin: 'center',
                  opacity: Math.max(0.55, 1 - dist * 0.18),
                  transition: 'transform 90ms linear, opacity 90ms linear',
                  boxShadow: isSelected
                    ? '0 10px 24px rgba(169,34,36,0.35)'
                    : '0 3px 10px rgba(15,23,42,0.12)',
                }}
              >
                <span
                  className={`block w-full h-full rounded-full overflow-hidden bg-[#FEF2F2] flex items-center justify-center ${
                    isSelected ? 'ring-4 ring-[#A92224]' : 'ring-1 ring-slate-200'
                  }`}
                >
                  {bead.image ? (
                    <MerchantBeadLogo image={bead.image} name={bead.name} />
                  ) : bead.id === null ? (
                    <LayoutGrid className="w-9 h-9 text-[#A92224]" />
                  ) : (
                    <Store className="w-9 h-9 text-[#A92224]" />
                  )}
                </span>
                {bead.id !== null && (
                  <span
                    title={bead.isOpen ? 'مفتوح الآن' : 'مغلق حاليًا'}
                    className={`absolute bottom-1 left-1 w-3.5 h-3.5 rounded-full border-2 border-white ${
                      bead.isOpen ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                )}
              </span>
              <span
                dir="rtl"
                className={`mt-1 max-w-full truncate leading-tight ${
                  isSelected
                    ? 'text-[13.5px] font-black text-[#A92224]'
                    : 'text-[11.5px] font-extrabold text-slate-700'
                }`}
                style={{ opacity: Math.max(0.5, 1 - dist * 0.22) }}
              >
                {bead.name}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const OtlobhaCategoriesView: React.FC<Props> = ({
  zoneName,
  cartQtyMap,
  onOpenSearch,
  onOpenProduct,
  onAddProduct,
  onDecrementProduct,
  canAdminManageMainCategories = false,
  onOpenManageMainCategories,
  refreshKey = 0,
}) => {
  // Step 1: Platform Main Categories
  const [mainCategories, setMainCategories] = useState<PlatformMainCategory[]>([]);
  const [loadingMainCats, setLoadingMainCats] = useState(true);
  const [mainCatsError, setMainCatsError] = useState<string | null>(null);

  // Step 2: Active Main Category -> Linked Merchants Strip -> Selected Store -> Internal L1/L2/L3+ Hierarchy -> Products
  const [selectedMainCat, setSelectedMainCat] = useState<PlatformMainCategory | null>(null);
  const [linkedMerchants, setLinkedMerchants] = useState<MainCategoryExploreMerchant[]>([]);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string | null>(null);

  const [internalCategories, setInternalCategories] = useState<MainCategoryInternalNode[]>([]);
  // Supports unlimited depth via breadcrumb path of selected internal category IDs [L1, L2, L3, ...]
  const [internalPathIds, setInternalPathIds] = useState<string[]>([]);

  const [products, setProducts] = useState<StorefrontProductCard[]>([]);
  const [loadingExplore, setLoadingExplore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exploreError, setExploreError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const fetchSeqRef = useRef(0);

  const { text: searchPlaceholder, isAnimating: isSearchPlaceholderAnimating } = useTypewriterPlaceholder({
    active: !selectedMainCat,
  });

  const loadMainCategories = useCallback(async () => {
    setLoadingMainCats(true);
    setMainCatsError(null);
    try {
      const res = await api.getMainCategories();
      setMainCategories(res.main_categories || []);
    } catch (err: any) {
      setMainCatsError(err?.message || 'تعذر تحميل الأقسام الرئيسية حاليًا');
    } finally {
      setLoadingMainCats(false);
    }
  }, []);

  useEffect(() => {
    void loadMainCategories();
  }, [loadMainCategories, refreshKey]);

  const activeInternalCategoryId =
    internalPathIds.length > 0 ? internalPathIds[internalPathIds.length - 1] : null;

  const fetchExplore = useCallback(
    async (
      mainCatId: string,
      merchantId: string | null,
      internalCatId: string | null,
      targetPage: number,
      append: boolean
    ) => {
      const seq = ++fetchSeqRef.current;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoadingExplore(true);
        setExploreError(null);
      }
      try {
        const res = await api.exploreMainCategory(mainCatId, {
          merchant_id: merchantId,
          internal_category_id: internalCatId,
          page: targetPage,
          limit: 24,
        });
        if (seq !== fetchSeqRef.current) return;

        setLinkedMerchants(res.merchants || []);
        setInternalCategories(res.internal_categories || []);
        const nextProducts = (res.products || []) as StorefrontProductCard[];
        setProducts((prev) => {
          if (!append) return nextProducts;
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...nextProducts.filter((p) => !seen.has(p.id))];
        });
        setPage(targetPage);
        setHasMore(Boolean(res.pagination?.has_more));
      } catch (err: any) {
        if (seq !== fetchSeqRef.current) return;
        if (!append) {
          setExploreError(err?.message || 'تعذر تحميل محتوى القسم حاليًا');
          setProducts([]);
        }
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoadingExplore(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!selectedMainCat) {
      fetchSeqRef.current += 1;
      setLinkedMerchants([]);
      setInternalCategories([]);
      setProducts([]);
      setHasMore(false);
      setPage(1);
      setExploreError(null);
      return;
    }
    void fetchExplore(selectedMainCat.id, selectedMerchantId, activeInternalCategoryId, 1, false);
  }, [selectedMainCat, selectedMerchantId, activeInternalCategoryId, fetchExplore]);

  // Build parent -> children map for internal categories (preserves L1 -> L2 -> L3+ hierarchy)
  const internalTree = useMemo(() => {
    const byId = new Map<string, MainCategoryInternalNode>();
    const childrenByParent = new Map<string, MainCategoryInternalNode[]>();
    for (const c of internalCategories) {
      byId.set(c.id, c);
    }
    for (const c of internalCategories) {
      const pid = c.parent_id && byId.has(c.parent_id) ? c.parent_id : '__root__';
      const arr = childrenByParent.get(pid) || [];
      arr.push(c);
      childrenByParent.set(pid, arr);
    }
    return { byId, childrenByParent };
  }, [internalCategories]);

  // Compute dynamic horizontal strips for each level in the active path:
  // Level 0 = roots; Level 1 = children of path[0]; Level 2 = children of path[1]; etc.
  const categoryLevels = useMemo(() => {
    const levels: Array<{
      depth: number;
      parentId: string | null;
      selectedId: string | null;
      items: MainCategoryInternalNode[];
    }> = [];
    const roots = internalTree.childrenByParent.get('__root__') || [];
    if (roots.length === 0) return levels;

    levels.push({
      depth: 0,
      parentId: null,
      selectedId: internalPathIds[0] || null,
      items: roots,
    });

    for (let i = 0; i < internalPathIds.length; i++) {
      const curId = internalPathIds[i];
      const kids = internalTree.childrenByParent.get(curId) || [];
      if (kids.length > 0) {
        levels.push({
          depth: i + 1,
          parentId: curId,
          selectedId: internalPathIds[i + 1] || null,
          items: kids,
        });
      }
    }
    return levels;
  }, [internalTree, internalPathIds]);

  const selectedMerchant = useMemo(
    () => linkedMerchants.find((m) => m.id === selectedMerchantId) || null,
    [linkedMerchants, selectedMerchantId]
  );

  const handleOpenMainCat = (mc: PlatformMainCategory) => {
    setSelectedMainCat(mc);
    setSelectedMerchantId(null);
    setInternalPathIds([]);
  };

  const handleSelectMerchantDirect = (merchantId: string | null) => {
    setSelectedMerchantId(merchantId);
    setInternalPathIds([]);
  };

  const handleSelectInternalAtDepth = (depth: number, catId: string | null) => {
    setInternalPathIds((prev) => {
      const next = prev.slice(0, depth);
      if (catId) next.push(catId);
      return next;
    });
  };

  return (
    <div className="pb-24" dir="rtl">
      {/* Top Sticky Header */}
      <div className="sticky top-0 z-20 bg-[#F6F7F9]/95 backdrop-blur-md border-b border-slate-200/80">
        {selectedMainCat ? (
          <div>
            {/* «حبات السبحة» — شريط المحلات بعرض الشاشة كله، من غير اسم القسم */}
            <SibhaMerchantStrip
              merchants={linkedMerchants}
              selectedMerchantId={selectedMerchantId}
              onSelectMerchant={handleSelectMerchantDirect}
            />

            {/* Multi-level Internal Categories Horizontal Strips (shown when store is selected or General has categories) */}
            {categoryLevels.map((lvl) => (
              <div
                key={`lvl-${lvl.depth}-${lvl.parentId || 'root'}`}
                role="tablist"
                aria-label={lvl.depth === 0 ? 'الأقسام الداخلية للمتجر' : 'الأقسام الفرعية'}
                className={`flex items-center gap-1.5 overflow-x-auto no-scrollbar px-1 ${
                  lvl.depth === 0
                    ? 'pb-2.5 pt-0.5'
                    : 'py-2 border-t border-slate-200/70 bg-white/80'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={lvl.selectedId === null}
                  onClick={() => handleSelectInternalAtDepth(lvl.depth, null)}
                  className={`whitespace-nowrap shrink-0 rounded-lg font-extrabold transition-colors cursor-pointer ${
                    lvl.depth === 0 ? 'h-9 px-3.5 text-xs' : 'h-8 px-3 text-[11.5px]'
                  } ${
                    lvl.selectedId === null
                      ? lvl.depth === 0
                        ? 'bg-[#A92224] text-white shadow-xs'
                        : 'bg-[#FEF2F2] text-[#A92224] border border-[#A92224]'
                      : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'
                  }`}
                >
                  الكل
                </button>
                {lvl.items.map((node) => {
                  const isActive = lvl.selectedId === node.id;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => handleSelectInternalAtDepth(lvl.depth, node.id)}
                      className={`whitespace-nowrap shrink-0 rounded-lg font-extrabold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        lvl.depth === 0 ? 'h-9 px-3.5 text-xs' : 'h-8 px-3 text-[11.5px]'
                      } ${
                        isActive
                          ? lvl.depth === 0
                            ? 'bg-[#A92224] text-white shadow-xs'
                            : 'bg-[#FEF2F2] text-[#A92224] border border-[#A92224]'
                          : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span>{node.name_ar}</span>
                      {node.products_count > 0 && (
                        <span
                          className={`text-[10px] tabular-nums ${
                            isActive && lvl.depth === 0 ? 'text-white/80' : 'text-slate-400'
                          }`}
                        >
                          ({node.products_count})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        ) : (
          /* Root Platform Main Categories Sticky Header */
          <div className="pt-2 pb-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src="/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg"
                  alt="اطلبها"
                  className="w-8 h-8 rounded-xl object-contain bg-white p-0.5 border border-slate-200 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-[13px] font-black text-slate-900 truncate">الأقسام الرئيسية</div>
                  <div className="text-[11px] font-semibold text-slate-500 truncate flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-[#A92224] shrink-0" />
                    <span className="truncate">{zoneName}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {canAdminManageMainCategories && onOpenManageMainCategories && (
                  <button
                    type="button"
                    onClick={onOpenManageMainCategories}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#A92224] hover:bg-[#86191B] text-white text-[11px] font-black shadow-xs transition cursor-pointer"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    <span>إدارة الأقسام</span>
                  </button>
                )}
                <span className="text-xs font-bold text-slate-500 tabular-nums shrink-0">
                  {mainCategories.length} قسم رئيسي
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenSearch}
              className="w-full h-11 rounded-2xl bg-white border border-slate-200/90 px-3.5 flex items-center gap-2.5 text-slate-500 text-sm shadow-xs hover:border-[#A92224]/40 transition cursor-pointer"
            >
              <Search className="w-4 h-4 text-[#A92224] shrink-0" />
              <span dir="rtl" className="flex-1 min-w-0 text-right font-semibold truncate leading-5">
                {searchPlaceholder || '\u200B'}
                {isSearchPlaceholderAnimating && (
                  <span
                    aria-hidden="true"
                    className="inline-block w-[1.5px] h-[1em] align-[-0.15em] mr-0.5 bg-[#A92224]/75 animate-pulse"
                  />
                )}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* BODY */}
      {selectedMainCat ? (
        <div className="pt-3 space-y-3">
          {/* Products Grid */}
          {loadingExplore ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-white rounded-2xl border border-slate-200/70 overflow-hidden animate-pulse"
                >
                  <div className="aspect-square bg-slate-100" />
                  <div className="p-3 space-y-2">
                    <div className="h-3 w-1/2 bg-slate-100 rounded" />
                    <div className="h-3.5 w-full bg-slate-100 rounded" />
                    <div className="h-4 w-1/3 bg-slate-200/80 rounded mt-2" />
                  </div>
                </div>
              ))}
            </div>
          ) : exploreError ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-3">
              <p className="text-sm font-bold text-slate-700">{exploreError}</p>
              <button
                type="button"
                onClick={() =>
                  void fetchExplore(
                    selectedMainCat.id,
                    selectedMerchantId,
                    activeInternalCategoryId,
                    1,
                    false
                  )
                }
                className="px-4 py-2 rounded-xl bg-[#A92224] text-white text-xs font-extrabold cursor-pointer"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : products.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] text-[#A92224] mx-auto flex items-center justify-center">
                <Package className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-black text-slate-900">
                  لا توجد منتجات متاحة حاليًا في هذا الاختيار
                </p>
                <p className="text-xs text-slate-500">
                  {selectedMerchant
                    ? `جرب اختيار قسم داخلي آخر أو عرض كل متاجر ${selectedMainCat.name_ar}`
                    : `سيتم عرض منتجات ${selectedMainCat.name_ar} فور ربطها من لوحة الإدارة`}
                </p>
              </div>
              {(selectedMerchantId || internalPathIds.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMerchantId(null);
                    setInternalPathIds([]);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#A92224] text-white text-xs font-extrabold cursor-pointer"
                >
                  عرض كل منتجات {selectedMainCat.name_ar}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {products.map((prod) => (
                  <OtlobhaProductCard
                    key={prod.id}
                    product={prod}
                    cartQty={cartQtyMap[prod.id] || 0}
                    onOpenDetails={(pid) => onOpenProduct(pid, products)}
                    onAdd={onAddProduct}
                    onDecrement={onDecrementProduct}
                  />
                ))}
              </div>

              {hasMore && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() =>
                      void fetchExplore(
                        selectedMainCat.id,
                        selectedMerchantId,
                        activeInternalCategoryId,
                        page + 1,
                        true
                      )
                    }
                    className="h-11 px-6 rounded-xl bg-white border border-slate-200 hover:border-[#A92224] text-slate-800 hover:text-[#A92224] text-xs font-extrabold inline-flex items-center gap-2 shadow-xs transition cursor-pointer disabled:opacity-60"
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>جاري تحميل المزيد...</span>
                      </>
                    ) : (
                      <span>عرض المزيد من المنتجات</span>
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        /* Step 1: Platform Main Categories Grid */
        <div className="pt-4 space-y-4">
          {loadingMainCats ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-2xl bg-white border border-slate-200/80 p-4 animate-pulse space-y-3"
                >
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 mx-auto" />
                  <div className="h-3.5 w-2/3 bg-slate-100 rounded mx-auto" />
                  <div className="h-2.5 w-1/2 bg-slate-100 rounded mx-auto" />
                </div>
              ))}
            </div>
          ) : mainCatsError ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-3">
              <p className="text-sm font-bold text-slate-700">{mainCatsError}</p>
              <button
                type="button"
                onClick={() => void loadMainCategories()}
                className="px-4 py-2 rounded-xl bg-[#A92224] text-white text-xs font-extrabold cursor-pointer"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {mainCategories.map((mc) => {
                const Icon = MAIN_CAT_ICONS[mc.icon_key] || LayoutGrid;
                const accent = mc.accent_color || '#A92224';
                return (
                  <button
                    key={mc.id}
                    type="button"
                    onClick={() => handleOpenMainCat(mc)}
                    className="group flex flex-col items-stretch text-center rounded-2xl bg-white border border-slate-200/85 hover:border-[#A92224]/60 shadow-[0_2px_10px_rgba(15,23,42,0.035)] hover:shadow-md transition-all duration-200 overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-[#A92224]"
                  >
                    <div
                      className="w-full h-24 flex items-center justify-center overflow-hidden relative"
                      style={{ backgroundColor: `${accent}12` }}
                    >
                      {mc.image_url ? (
                        <img
                          src={mc.image_url}
                          alt={mc.name_ar}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div
                          className="w-13 h-13 rounded-2xl bg-white shadow-xs flex items-center justify-center group-hover:scale-110 transition-transform duration-200"
                          style={{ color: accent }}
                        >
                          <Icon className="w-7 h-7" />
                        </div>
                      )}
                    </div>
                    <div className="px-2.5 py-3 flex-1 flex flex-col items-center justify-between gap-1 bg-white">
                      <span className="text-[13.5px] font-black text-slate-900 leading-snug line-clamp-1">
                        {mc.name_ar}
                      </span>
                      <div className="flex items-center justify-center gap-1.5 text-[10.5px] font-bold text-slate-500 tabular-nums">
                        <span>{mc.merchants_count} متجر</span>
                        <span className="text-slate-300">·</span>
                        <span>{mc.products_count.toLocaleString('ar-EG')} منتج</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
