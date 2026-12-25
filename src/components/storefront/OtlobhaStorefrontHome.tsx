import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Apple,
  Bell,
  Car,
  ChefHat,
  Gift,
  ChevronDown,
  ChevronLeft,
  Fish,
  Flame,
  Home,
  LayoutGrid,
  MapPin,
  Menu,
  Navigation,
  Package,
  PenLine,
  Pill,
  Search,
  Settings2,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  UtensilsCrossed,
  Wrench,
  BusFront,
  X,
} from 'lucide-react';
import type {
  MainCategoryInternalNode,
  MerchantRecord,
  PlatformMainCategory,
  ServiceZone,
  StorefrontBannerRecord,
  StorefrontCategoryRecord,
  StorefrontProductCard,
} from '../../shared/types';
import { OtlobhaProductCard } from './OtlobhaProductCard';
import { useTypewriterPlaceholder } from '../../hooks/useTypewriterPlaceholder';

const MAIN_CAT_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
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


/* «حبات السبحة» المستقيمة لشريط الأقسام اللي تحت الشريط الرفيع:
   الحبات على خط مستقيم واحد من غير قوس ولا فوق وتحت، «الكل» في
   المنتصف أكبر وبارزة، وكل ما بعدنا على الجانبين الحبات بتصغر،
   والسحب يلفّ الحبات والمختارة تثبت في المنتصف.
   الفلاتر رمز ثابت في الجانب الأيمن بره السبحة. */
const CAT_SIBHA_ITEM_W = 68;
const CategoriesSibhaStrip: React.FC<{
  mainCategories: PlatformMainCategory[];
  selectedMainCategoryId: string;
  hasScopedFilter: boolean;
  onSelectMainCategory: (id: string) => void;
  onClearAllFilters: () => void;
  onOpenFilters: () => void;
  canAdminManageMainCategories?: boolean;
  onOpenManageMainCategories?: () => void;
}> = ({
  mainCategories,
  selectedMainCategoryId,
  hasScopedFilter,
  onSelectMainCategory,
  onClearAllFilters,
  onOpenFilters,
  canAdminManageMainCategories = false,
  onOpenManageMainCategories,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [centerFloat, setCenterFloat] = useState(0);
  const programmaticUntilRef = useRef(0);
  const settleTimerRef = useRef<number | null>(null);
  const syncedKeyRef = useRef('');

  type Bead = {
    id: string;
    name: string;
    image: string;
    iconKey: string;
    accent: string;
    kind: 'all' | 'category' | 'manage';
  };
  // Logical order: «الكل» first, then the main categories (supermarket,
  // restaurants, ...), then «إدارة الأقسام» for admins. Reversed inside an
  // LTR scroller so the first bead sits at the right like the design.
  const beads = useMemo<Bead[]>(
    () =>
      [
        { id: '', name: 'الكل', image: '', iconKey: 'general', accent: '#A92224', kind: 'all' as const },
        ...mainCategories.map((mc) => ({
          id: mc.id,
          name: mc.name_ar,
          image: mc.image_url || '',
          iconKey: mc.icon_key || 'general',
          accent: mc.accent_color || '#A92224',
          kind: 'category' as const,
        })),
        ...(canAdminManageMainCategories && onOpenManageMainCategories
          ? [{ id: '__manage__', name: 'إدارة الأقسام', image: '', iconKey: 'general', accent: '#0F172A', kind: 'manage' as const }]
          : []),
      ].reverse(),
    [mainCategories, canAdminManageMainCategories, onOpenManageMainCategories]
  );
  const selectedIndex = Math.max(
    0,
    beads.findIndex((b) => b.kind !== 'manage' && b.id === selectedMainCategoryId)
  );

  const scrollToIndex = useCallback((idx: number, smooth: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticUntilRef.current = Date.now() + (smooth ? 650 : 120);
    el.scrollTo({ left: idx * CAT_SIBHA_ITEM_W, behavior: smooth ? 'smooth' : 'auto' });
    setCenterFloat(idx);
  }, []);

  // «الكل» starts in the center; re-center when the bead list arrives.
  useEffect(() => {
    const key = beads.map((b) => b.id || 'all').join('|');
    if (beads.length > 1 && syncedKeyRef.current !== key) {
      syncedKeyRef.current = key;
      requestAnimationFrame(() => scrollToIndex(selectedIndex, false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beads]);

  const applyBead = (bead: Bead, idx: number) => {
    if (bead.kind === 'manage') {
      onOpenManageMainCategories?.();
      scrollToIndex(selectedIndex, true);
      return;
    }
    if (bead.kind === 'all') {
      if (hasScopedFilter) onClearAllFilters();
      onSelectMainCategory('');
    } else {
      onSelectMainCategory(bead.id === selectedMainCategoryId ? '' : bead.id);
      if (bead.id === selectedMainCategoryId) {
        const allIdx = beads.findIndex((b) => b.kind === 'all');
        scrollToIndex(allIdx, true);
        return;
      }
    }
    scrollToIndex(idx, true);
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const idxFloat = el.scrollLeft / CAT_SIBHA_ITEM_W;
    setCenterFloat(idxFloat);
    if (Date.now() < programmaticUntilRef.current) return;
    if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      if (Date.now() < programmaticUntilRef.current) return;
      const nearest = Math.min(beads.length - 1, Math.max(0, Math.round(idxFloat)));
      const bead = beads[nearest];
      if (!bead) return;
      if (bead.kind === 'manage') {
        onOpenManageMainCategories?.();
        scrollToIndex(selectedIndex, true);
        return;
      }
      if (bead.id !== selectedMainCategoryId) {
        if (bead.kind === 'all') {
          if (hasScopedFilter) onClearAllFilters();
          onSelectMainCategory('');
        } else {
          onSelectMainCategory(bead.id);
        }
      }
      scrollToIndex(nearest, true);
    }, 140);
  };

  return (
    <div className="relative">
      {/* Filters: icon only, fixed at the right side outside the beads */}
      <button
        type="button"
        onClick={onOpenFilters}
        aria-label="الفلاتر"
        className={`absolute right-1 top-1 z-10 w-9 h-9 rounded-full border flex items-center justify-center shadow-[0_8px_18px_rgba(15,23,42,0.22)] cursor-pointer ${
          hasScopedFilter
            ? 'bg-[#86191B] border-[#86191B] text-[#F5A623]'
            : 'bg-white border-slate-200/90 text-slate-800'
        }`}
      >
        <SlidersHorizontal className="w-[15px] h-[15px]" />
      </button>
      <div
        ref={scrollRef}
        dir="ltr"
        role="tablist"
        aria-label="الأقسام الرئيسية"
        onScroll={handleScroll}
        className="w-full overflow-x-auto no-scrollbar snap-x snap-mandatory"
        style={{ paddingInline: `calc(50% - ${CAT_SIBHA_ITEM_W / 2}px)` }}
      >
        <div className="flex items-start" style={{ width: 'max-content' }}>
          {beads.map((bead, idx) => {
            const dist = Math.abs(idx - centerFloat);
            const scale = Math.max(0.62, 1 - dist * 0.16);
            // Straight sibha (أنس: «وخلي السبحة مستقيمة»): every bead on
            // one straight line — no ∩ arc, nothing moves up or down.
            const isSelected = bead.kind !== 'manage' && bead.id === selectedMainCategoryId;
            const Icon = bead.kind === 'manage' ? Settings2 : MAIN_CAT_ICONS[bead.iconKey] || LayoutGrid;
            const circle = 54;
            return (
              <button
                key={bead.id || 'all'}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={bead.name}
                onClick={() => applyBead(bead, idx)}
                className="snap-center shrink-0 flex flex-col items-center cursor-pointer bg-transparent border-0 pt-1 pb-0.5"
                style={{ width: CAT_SIBHA_ITEM_W }}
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
                      ? '0 14px 30px rgba(169,34,36,0.42), 0 4px 10px rgba(15,23,42,0.18)'
                      : '0 8px 18px rgba(15,23,42,0.22), 0 2px 6px rgba(15,23,42,0.12)',
                  }}
                >
                  <span
                    className={`block w-full h-full rounded-full overflow-hidden flex items-center justify-center ${
                      isSelected ? 'ring-[3px] ring-[#A92224] bg-[#FEF2F2]' : 'ring-1 ring-slate-200 bg-white'
                    }`}
                  >
                    {bead.image ? (
                      <img
                        src={bead.image}
                        alt={bead.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        draggable={false}
                      />
                    ) : (
                      <span style={{ color: bead.kind === 'manage' ? '#B45309' : bead.accent }}>
                        <Icon className="w-6 h-6" />
                      </span>
                    )}
                  </span>
                </span>
                <span
                  dir="rtl"
                  className={`mt-0.5 max-w-full truncate leading-tight ${
                    isSelected
                      ? 'text-[12px] font-black text-[#A92224]'
                      : 'text-[10.5px] font-extrabold text-slate-700'
                  }`}
                  style={{
                    opacity: Math.max(0.5, 1 - dist * 0.22),
                    textShadow: '0 1px 6px rgba(255,255,255,0.95), 0 0 2px rgba(255,255,255,0.9)',
                  }}
                >
                  {bead.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface Props {
  zones: ServiceZone[];
  selectedZoneId: string;
  onChangeZone: (zoneId: string) => void;
  merchants: MerchantRecord[];
  banners: StorefrontBannerRecord[];
  mainCategories: PlatformMainCategory[];
  linkedCategories?: MainCategoryInternalNode[];
  categories: StorefrontCategoryRecord[];
  products: StorefrontProductCard[];
  brands: string[];
  loading: boolean;
  hasMore: boolean;
  activeFilter: 'for_you' | 'fresh' | 'groceries' | 'offers' | 'free_delivery';
  selectedMainCategoryId: string;
  selectedCategoryId: string;
  selectedBrand: string;
  selectedMerchantId: string;
  cartQtyMap: Record<string, number>;
  unreadNotifCount: number;
  liveTrackingCount?: number;
  onOpenLiveTracking?: () => void;
  onOpenMenu?: () => void;
  onChangeFilter: (f: 'for_you' | 'fresh' | 'groceries' | 'offers' | 'free_delivery') => void;
  onSelectMainCategory: (mainCatId: string) => void;
  onSelectCategory: (catId: string) => void;
  onSelectBrand: (brand: string) => void;
  onSelectMerchant: (merchantId: string) => void;
  onClearAllFilters: () => void;
  onLoadMore: () => void;
  onOpenSearch: () => void;
  onOpenProduct: (productId: string) => void;
  onOpenNotifications: () => void;
  onOpenService: (service: 'pharmacy' | 'rides' | 'parcels' | 'market' | 'free_order' | 'stores' | 'recipes' | 'travel' | 'home_services' | 'hub' | 'rewards') => void;
  onAddProduct: (product: StorefrontProductCard) => void;
  onDecrementProduct: (productId: string) => void;
  canAdminManageMainCategories?: boolean;
  onOpenManageMainCategories?: () => void;
  enabledServices?: Record<string, boolean>;
  rewardsHomeTile?: { label: string; subtitle: string } | null;
  selectedStripSectionId?: string;
  onSelectStripSection?: (sectionId: string) => boolean;
}

const FALLBACK_HERO_IMAGES = [
  '/src/assets/images/hero_otlobha_fresh_1795511317922.jpg',
  '/src/assets/images/hero_otlobha_offers_1795511319332.jpg',
];

const FALLBACK_HERO_SLIDES: Array<Partial<StorefrontBannerRecord> & { id: string; title_ar: string }> = [
  {
    id: 'fallback_hero_1',
    title_ar: 'كل احتياجات بيتك بأقل سعر في المنزلة',
    subtitle_ar: 'قارن أسعار السوبر ماركت والمنتجات الطازجة وتصلك لباب البيت في دقائق',
    cta_label: 'اكتشف العروض',
    target_filter: 'offers',
    image_url: FALLBACK_HERO_IMAGES[0],
  },
  {
    id: 'fallback_hero_2',
    title_ar: 'توصيل فوري للمقاضي والصيدليات والمشاوير',
    subtitle_ar: 'منصة واحدة تجمع متاجر مدينتك مع تتبع مباشر حتى لحظة الاستلام',
    cta_label: 'تسوّق الطازج',
    target_filter: 'fresh',
    image_url: FALLBACK_HERO_IMAGES[1],
  },
];

export const OtlobhaStorefrontHome: React.FC<Props> = ({
  zones,
  selectedZoneId,
  onChangeZone,
  merchants,
  banners,
  mainCategories,
  linkedCategories = [],
  categories,
  products,
  brands,
  loading,
  hasMore,
  selectedMainCategoryId,
  selectedCategoryId,
  selectedBrand,
  selectedMerchantId,
  cartQtyMap,
  unreadNotifCount,
  liveTrackingCount = 0,
  onOpenLiveTracking,
  onOpenMenu,
  onChangeFilter,
  onSelectMainCategory,
  onSelectCategory,
  onSelectBrand,
  onSelectMerchant,
  onClearAllFilters,
  onLoadMore,
  onOpenSearch,
  onOpenProduct,
  onOpenNotifications,
  onOpenService,
  onAddProduct,
  onDecrementProduct,
  canAdminManageMainCategories = false,
  onOpenManageMainCategories,
  enabledServices,
  rewardsHomeTile,
  selectedStripSectionId,
  onSelectStripSection,
}) => {
  const isServiceVisible = (key: string) => enabledServices?.[key] !== false;
  const [zonePickerOpen, setZonePickerOpen] = useState(false);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [floatingOffset, setFloatingOffset] = useState(82);
  const [isSearchPinned, setIsSearchPinned] = useState(false);
  // Sibha hides while scrolling down and reappears while scrolling up
  // (أنس: «السبحة تختفي وانت نازل وتظهر وانت طالع»).
  const [sibhaVisible, setSibhaVisible] = useState(true);
  const sibhaRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledRef = useRef(0);
  const scrollDownAccumRef = useRef(0);
  const scrollUpAccumRef = useRef(0);
  const heroSectionRef = useRef<HTMLElement | null>(null);
  const initialHeroTopRef = useRef<number | null>(null);
  const { text: searchPlaceholder, isAnimating: isSearchPlaceholderAnimating } = useTypewriterPlaceholder({
    active: true,
  });

  const activeZone = zones.find((z) => z.id === selectedZoneId) || zones[0];
  const heroSlides = useMemo(() => {
    const dbHeroes = banners.filter((b) => b.banner_type === 'hero' || !b.banner_type);
    if (dbHeroes.length > 0) {
      return dbHeroes.map((b, idx) => ({
        ...b,
        resolvedImage: b.image_url || FALLBACK_HERO_IMAGES[idx % FALLBACK_HERO_IMAGES.length],
      }));
    }
    return FALLBACK_HERO_SLIDES.map((b, idx) => ({
      ...b,
      resolvedImage: b.image_url || FALLBACK_HERO_IMAGES[idx % FALLBACK_HERO_IMAGES.length],
    }));
  }, [banners]);

  useEffect(() => {
    setActiveSlideIdx(0);
  }, [heroSlides.length]);

  useEffect(() => {
    if (selectedStripSectionId === 'sections') {
      setSibhaVisible(true);
      scrollDownAccumRef.current = 0;
      scrollUpAccumRef.current = 0;
    }
  }, [selectedStripSectionId]);

  useEffect(() => {
    if (heroSlides.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveSlideIdx((prev) => (prev + 1) % heroSlides.length);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [heroSlides.length]);

  useEffect(() => {
    const getRestOffset = () => (window.innerWidth >= 640 ? 90 : 62);

    const updateFloatingPosition = () => {
      const heroEl = heroSectionRef.current;
      const restOffset = getRestOffset();
      if (!heroEl) {
        setFloatingOffset(restOffset);
        setIsSearchPinned(false);
        return;
      }
      const rectTop = heroEl.getBoundingClientRect().top;
      if (initialHeroTopRef.current === null || rectTop > initialHeroTopRef.current) {
        initialHeroTopRef.current = rectTop;
      }
      const scrolled = Math.max(0, initialHeroTopRef.current - rectTop);
      const nextOffset = Math.max(0, restOffset - scrolled);
      setFloatingOffset(nextOffset);
      setIsSearchPinned(nextOffset <= 0);

      // Hide the pinned sibha while scrolling down, show it scrolling up.
      // Direction is accumulated so small jitter does not flicker it, and
      // it only hides once it has reached its sticky spot under the search
      // bar — before that it simply scrolls with the page.
      const delta = scrolled - lastScrolledRef.current;
      lastScrolledRef.current = scrolled;
      if (delta > 0) {
        scrollDownAccumRef.current += delta;
        scrollUpAccumRef.current = 0;
      } else if (delta < 0) {
        scrollUpAccumRef.current += -delta;
        scrollDownAccumRef.current = 0;
      }
      const sibhaTop = sibhaRef.current?.getBoundingClientRect().top;
      const stickyTop = window.innerWidth >= 640 ? 72 : 62;
      const sibhaPinned = sibhaTop !== undefined && sibhaTop <= stickyTop + 4;
      if (scrolled <= 10 || !sibhaPinned) {
        setSibhaVisible(true);
      } else if (scrollDownAccumRef.current > 24) {
        setSibhaVisible(false);
      } else if (scrollUpAccumRef.current > 12) {
        setSibhaVisible(true);
      }
    };

    updateFloatingPosition();
    window.addEventListener('scroll', updateFloatingPosition, { passive: true, capture: true });
    window.addEventListener('resize', updateFloatingPosition, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateFloatingPosition, true);
      window.removeEventListener('resize', updateFloatingPosition);
    };
  }, []);

  const hasScopedFilter = Boolean(
    selectedMainCategoryId || selectedCategoryId || selectedBrand || selectedMerchantId
  );

  // Build hierarchical tree for linked categories under the selected Main Category
  // Row 2: Level 1 linked categories (compact 30px pills)
  // Row 3: Level 2+ child subcategories under the active linked category (ultra-compact 26px pills)
  const linkedHierarchy = useMemo(() => {
    const byId = new Map<string, MainCategoryInternalNode>();
    const childrenByParent = new Map<string, MainCategoryInternalNode[]>();
    for (const node of linkedCategories) {
      byId.set(node.id, node);
    }
    for (const node of linkedCategories) {
      const pid = node.parent_id && byId.has(node.parent_id) ? node.parent_id : '__root__';
      const arr = childrenByParent.get(pid) || [];
      arr.push(node);
      childrenByParent.set(pid, arr);
    }
    const level1Nodes = childrenByParent.get('__root__') || [];

    // Reconstruct active ancestry path [L1, L2, L3...] from selectedCategoryId
    const pathIds: string[] = [];
    if (selectedCategoryId && byId.has(selectedCategoryId)) {
      const seen = new Set<string>();
      let cur: string | null = selectedCategoryId;
      while (cur && byId.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        pathIds.unshift(cur);
        const parentId: string | null = byId.get(cur)?.parent_id ?? null;
        cur = parentId && byId.has(parentId) ? parentId : null;
      }
    }

    const activeLevel1Id = pathIds[0] || '';
    let subParentId = '';
    let subNodes: MainCategoryInternalNode[] = [];
    let subBackParentId = '';
    let subBackLabel = '';

    if (activeLevel1Id) {
      const deepestId = pathIds[pathIds.length - 1];
      const deepestKids = childrenByParent.get(deepestId) || [];
      if (pathIds.length === 1) {
        subParentId = activeLevel1Id;
        subNodes = deepestKids;
      } else if (deepestKids.length > 0) {
        // Deepest selected subcategory also has children -> drill cleanly into Row 3 without adding a 4th row
        subParentId = deepestId;
        subNodes = deepestKids;
        subBackParentId = pathIds[pathIds.length - 2] || activeLevel1Id;
        subBackLabel = byId.get(deepestId)?.name_ar || '';
      } else {
        // Show sibling subcategories at the deepest selected level
        subParentId = pathIds[pathIds.length - 2] || activeLevel1Id;
        subNodes = childrenByParent.get(subParentId) || [];
        if (pathIds.length >= 3) {
          subBackParentId = pathIds[pathIds.length - 3] || activeLevel1Id;
          subBackLabel = byId.get(subParentId)?.name_ar || '';
        }
      }
    }

    const formatRowLabels = (nodes: MainCategoryInternalNode[]) => {
      const nameCounts = new Map<string, number>();
      for (const n of nodes) {
        const key = (n.name_ar || '').trim();
        nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
      }
      const labels = new Map<string, string>();
      for (const n of nodes) {
        const base = (n.name_ar || '').trim();
        const dup = (nameCounts.get(base) || 0) > 1;
        const mer = (n.merchant_name || '').trim();
        labels.set(n.id, dup && mer ? `${base} · ${mer}` : base);
      }
      return labels;
    };

    return {
      byId,
      childrenByParent,
      level1Nodes,
      level1Labels: formatRowLabels(level1Nodes),
      pathIds,
      activeLevel1Id,
      subParentId,
      subNodes,
      subLabels: formatRowLabels(subNodes),
      subBackParentId,
      subBackLabel,
    };
  }, [linkedCategories, selectedCategoryId]);

  const handleBannerClick = (b: Partial<StorefrontBannerRecord>) => {
    const tf = String(b.target_filter || '').trim();
    const serviceKey = (b.target_service || (tf.startsWith('service:') ? tf.slice('service:'.length) : '')).trim();
    if (serviceKey) {
      if (
        serviceKey === 'pharmacy' ||
        serviceKey === 'rides' ||
        serviceKey === 'parcels' ||
        serviceKey === 'market' ||
        serviceKey === 'free_order' ||
        serviceKey === 'stores' ||
        serviceKey === 'recipes' ||
        serviceKey === 'hub'
      ) {
        onOpenService(serviceKey);
        return;
      }
      onOpenService('hub');
      return;
    }
    if (b.target_category_id) {
      onSelectCategory(b.target_category_id);
      return;
    }
    if (b.target_merchant_id) {
      onSelectMerchant(b.target_merchant_id);
      return;
    }
    if (tf === 'fresh') onChangeFilter('fresh');
    else if (tf === 'groceries') onChangeFilter('groceries');
    else if (tf === 'free_delivery') onChangeFilter('free_delivery');
    else if (tf === 'for_you') onChangeFilter('for_you');
    else onChangeFilter('offers');
  };

  const currentHero = heroSlides[activeSlideIdx % heroSlides.length] || heroSlides[0];

  const otlobhaServices: Array<{
    id: 'free_order' | 'pharmacy' | 'rides' | 'parcels' | 'market' | 'stores' | 'recipes' | 'travel' | 'home_services';
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    accentBg: string;
    accentText: string;
  }> = [
    {
      id: 'recipes',
      label: 'الوصفات الذكية',
      subtitle: 'تسوق واطبخ',
      icon: UtensilsCrossed,
      accentBg: 'bg-[#A92224]/10',
      accentText: 'text-[#A92224]',
    },
    {
      id: 'free_order',
      label: 'طلب نصي حر',
      subtitle: 'اكتب طلبك براحتك',
      icon: PenLine,
      accentBg: 'bg-[#FEF2F2]',
      accentText: 'text-[#A92224]',
    },
    {
      id: 'pharmacy',
      label: 'الصيدليات',
      subtitle: 'روشتة وأدوية',
      icon: Pill,
      accentBg: 'bg-[#0D9488]/10',
      accentText: 'text-[#0D9488]',
    },
    {
      id: 'rides',
      label: 'اطلبها مشوار',
      subtitle: 'توصيل فوري',
      icon: Car,
      accentBg: 'bg-[#D97706]/10',
      accentText: 'text-[#D97706]',
    },
    {
      id: 'travel',
      label: 'حجز للسفر',
      subtitle: 'سفر بين المحافظات',
      icon: BusFront,
      accentBg: 'bg-[#4F46E5]/10',
      accentText: 'text-[#4F46E5]',
    },
    {
      id: 'parcels',
      label: 'اطلبها طرود',
      subtitle: 'طرود وانقل أشيائك',
      icon: Package,
      accentBg: 'bg-[#EA580C]/10',
      accentText: 'text-[#EA580C]',
    },
    {
      id: 'home_services',
      label: 'اطلبها خدمات',
      subtitle: 'سباكة وكهرباء وصيانة',
      icon: Wrench,
      accentBg: 'bg-[#0F766E]/10',
      accentText: 'text-[#0F766E]',
    },
    {
      id: 'market',
      label: 'سوق اطلبها',
      subtitle: 'عروض ومنتجات',
      icon: ShoppingBag,
      accentBg: 'bg-[#4F46E5]/10',
      accentText: 'text-[#4F46E5]',
    },
    {
      id: 'stores',
      label: 'كل المتاجر',
      subtitle: 'متاجر المنزلة',
      icon: Store,
      accentBg: 'bg-[#334155]/10',
      accentText: 'text-[#334155]',
    },
  ];

  const visibleOtlobhaServices = otlobhaServices.filter((srv) => isServiceVisible(srv.id));

  // Two-half services strip (website trial): current section on the white
  // half, next section under the platform-colour half. Dragging slides the
  // labels across the colour boundary; a clipped white copy of the labels
  // sits over the coloured half so the words visibly pass under the colour.
  const stripItems: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    // «الأقسام» is the opening section of the site: first in the strip and
    // selected when the site opens, before «افتحها».
    { id: 'sections', label: 'الأقسام', icon: LayoutGrid },
    ...(rewardsHomeTile
      ? [{ id: 'rewards', label: rewardsHomeTile.label, icon: Gift }]
      : []),
    ...visibleOtlobhaServices.map((srv) => ({
      id: srv.id,
      label: srv.label,
      icon: srv.icon,
    })),
  ];
  const [uncontrolledStripIndex, setUncontrolledStripIndex] = useState(0);
  const [stripDragPx, setStripDragPx] = useState(0);
  const [stripDragging, setStripDragging] = useState(false);
  const [stripDragBaseIndex, setStripDragBaseIndex] = useState<number | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const stripDragRef = useRef<{ startX: number; moved: boolean; baseIndex: number } | null>(null);
  const rejectedStripIndexRef = useRef<number | null>(null);
  const stripHalfPx = () => (stripRef.current?.clientWidth || 0) / 2;
  const stripMaxIndex = Math.max(0, stripItems.length - 1);
  const controlledStripIndex = selectedStripSectionId
    ? stripItems.findIndex((item) => item.id === selectedStripSectionId)
    : -1;
  const clampedStripIndex = Math.min(
    controlledStripIndex >= 0 ? controlledStripIndex : uncontrolledStripIndex,
    stripMaxIndex
  );
  const visualStripIndex = stripDragBaseIndex ?? clampedStripIndex;

  const handleStripPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    stripDragRef.current = { startX: e.clientX, moved: false, baseIndex: clampedStripIndex };
    rejectedStripIndexRef.current = null;
    setStripDragBaseIndex(clampedStripIndex);
    setStripDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const handleStripPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = stripDragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 6) drag.moved = true;
    const half = stripHalfPx();
    if (!half) return;
    const raw = drag.baseIndex * half + dx;
    const clamped = Math.max(0, Math.min(stripMaxIndex * half, raw));
    setStripDragPx(clamped - drag.baseIndex * half);
    // The actual page under the strip follows the nearest section while
    // dragging, not only after the finger is released.
    const nearest = Math.max(0, Math.min(stripMaxIndex, Math.round(clamped / half)));
    if (nearest === clampedStripIndex) {
      rejectedStripIndexRef.current = null;
    } else if (rejectedStripIndexRef.current !== nearest) {
      if (!selectStripIndex(nearest, false)) rejectedStripIndexRef.current = nearest;
    }
  };
  // Choosing anything other than «الأقسام» scrolls the page up by itself so
  // the search stays and the strip sits right under it, as if the customer
  // had scrolled there; they can scroll back up themselves.
  const scrollStripUnderSearch = () => {
    const el = stripRef.current;
    if (!el) return;
    const offset = 64;
    let node: HTMLElement | null = el.parentElement;
    while (node) {
      const style = window.getComputedStyle(node);
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
        const top = el.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop - offset;
        node.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        return;
      }
      node = node.parentElement;
    }
    const top = el.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  };
  const selectStripIndex = (idx: number, scroll = true): boolean => {
    const item = stripItems[idx];
    if (!item) return false;
    if (idx !== clampedStripIndex && onSelectStripSection && !onSelectStripSection(item.id)) {
      return false;
    }
    if (controlledStripIndex < 0) setUncontrolledStripIndex(idx);
    if (scroll && idx > 0) window.setTimeout(scrollStripUnderSearch, 60);
    return true;
  };
  const endStripDrag = () => {
    const drag = stripDragRef.current;
    if (!drag) return;
    const half = stripHalfPx() || 1;
    const next = Math.max(
      0,
      Math.min(stripMaxIndex, Math.round((drag.baseIndex * half + stripDragPx) / half))
    );
    if (next !== clampedStripIndex && rejectedStripIndexRef.current !== next) selectStripIndex(next);
    else if (drag.moved && clampedStripIndex > 0) {
      window.setTimeout(scrollStripUnderSearch, 60);
    }
    setStripDragPx(0);
    setStripDragging(false);
    setStripDragBaseIndex(null);
    // Keep `moved` readable for the click that follows pointerup.
    window.setTimeout(() => {
      stripDragRef.current = null;
    }, 0);
  };
  const handleStripItemClick = (idx: number) => {
    if (stripDragRef.current?.moved) return;
    if (idx === clampedStripIndex) {
      // The selected section's actual page is already open under the strip.
      if (idx > 0) scrollStripUnderSearch();
    } else selectStripIndex(idx);
  };
  const renderStripLabels = (onColour: boolean) => (
    <div
      className="flex h-full will-change-transform"
      style={{
        transform: `translate3d(calc(${visualStripIndex * 50}% + ${stripDragPx}px), 0, 0)`,
        transition: stripDragging ? 'none' : 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      {stripItems.map((item, idx) => {
        const Icon = item.icon;
        const content = (
          <>
            <Icon className={`w-4 h-4 shrink-0 ${onColour ? 'text-white' : 'text-[#D97706]'}`} />
            <span className="text-[12.5px] font-black whitespace-nowrap truncate">{item.label}</span>
          </>
        );
        const cls = `w-1/2 shrink-0 h-full flex items-center justify-center gap-1.5 px-2 ${
          onColour ? 'text-white' : 'text-slate-900'
        }`;
        return onColour ? (
          <span key={item.id} aria-hidden="true" className={cls}>
            {content}
          </span>
        ) : (
          <button
            key={item.id}
            type="button"
            aria-label={item.label}
            onClick={() => handleStripItemClick(idx)}
            className={`${cls} cursor-pointer`}
          >
            {content}
          </button>
        );
      })}
    </div>
  );

  const isSectionsSelected = clampedStripIndex === 0;

  return (
    <div
      className={`relative ${isSectionsSelected ? 'pb-36' : 'pb-0'} -mx-2 -mt-2 sm:mx-0 sm:mt-0`}
      dir="rtl"
    >
      {/* SINGLE TRULY FLOATING OVAL SEARCH BAR (82% width, hovers independently over Hero & stays pinned on scroll while offers scroll behind it) */}
      <div
        className={`sticky top-[10px] sm:top-3 h-0 overflow-visible pointer-events-none flex justify-center !mt-0 !mb-0 ${
          zonePickerOpen ? 'z-10' : 'z-40'
        }`}
      >
        <div
          style={{ transform: `translate3d(0, ${floatingOffset}px, 0)` }}
          className="w-[82%] max-w-[680px] pointer-events-auto will-change-transform"
        >
          <button
            type="button"
            onClick={onOpenSearch}
            className={`w-full rounded-full backdrop-blur-xl px-2.5 sm:px-5 flex items-center justify-between gap-2 text-slate-500 transition-[height,background-color,box-shadow,border-color] duration-200 cursor-pointer ${
              isSearchPinned
                ? 'h-[44px] sm:h-[52px] bg-white/[0.96] border-[1.2px] border-slate-200 shadow-[0_8px_18px_rgba(0,0,0,0.16)]'
                : 'h-[48px] sm:h-[56px] lg:h-[60px] bg-white/[0.98] border-[1.2px] border-white/95 shadow-[0_8px_22px_rgba(0,0,0,0.22)] hover:bg-white'
            }`}
          >
            <span className="flex-1 flex items-center gap-[9px] min-w-0">
              <span
                className={`rounded-full bg-[#A92224] text-white flex items-center justify-center shrink-0 shadow-sm transition-all duration-200 ${
                  isSearchPinned ? 'w-8 h-8' : 'w-[34px] h-[34px] sm:w-9 sm:h-9'
                }`}
              >
                <Search className="w-[18px] h-[18px] stroke-[2.4]" />
              </span>
              <span
                dir="rtl"
                className="flex-1 min-w-0 text-right text-[13px] sm:text-base font-extrabold text-slate-700 truncate leading-6"
              >
                {searchPlaceholder || '\u200B'}
                {isSearchPlaceholderAnimating && (
                  <span
                    aria-hidden="true"
                    className="inline-block w-[1.5px] h-[1em] align-[-0.15em] mr-0.5 bg-[#A92224]/75 animate-pulse"
                  />
                )}
              </span>
            </span>
            <span className="text-[11px] font-black text-[#A92224] bg-[#FEF2F2] rounded-full px-[9px] py-1 shrink-0">
              بحث
            </span>
          </button>
        </div>
      </div>

      {/* 1. IMMERSIVE FULL-BLEED HERO BANNER WITH FLOATING HEADER (~612px) */}
      <section
        ref={heroSectionRef}
        className="relative w-full h-[clamp(355px,86vw,505px)] sm:h-[540px] lg:h-[612px] rounded-b-[34px] sm:rounded-[32px] overflow-hidden bg-[#1A0D0E] !mt-0"
      >
        {/* Auto-Fading Background Slides */}
        {heroSlides.map((slide, idx) => {
          const isCurrent = idx === activeSlideIdx % heroSlides.length;
          return (
            <div
              key={slide.id || idx}
              aria-hidden={!isCurrent}
              className={`absolute inset-0 transition-opacity duration-700 ease-in-out ${
                isCurrent ? 'opacity-100 z-[1]' : 'opacity-0 z-0 pointer-events-none'
              }`}
            >
              <img
                src={slide.resolvedImage}
                alt={slide.title_ar || 'عروض اطلبها'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.01]"
              />
              {/* Measured Contrast Scrim for Crisp Floating White Overlay Text */}
              <div className="absolute inset-0 bg-gradient-to-b from-black/[0.58] via-black/[0.24] to-black/[0.76]" />
            </div>
          );
        })}

        {/* Floating Overlay Top Row: Store Logo + Delivery Location + Functional Header Actions */}
        <div className="relative z-20 px-3.5 pt-2 sm:p-6 flex items-center gap-2 sm:gap-2.5">
          <div className="flex items-center gap-[9px] min-w-0 flex-1">
            <img
              src="/assets/aistudio/Picsart_25-11-19_14-05-26-471_82d5a262.jpg"
              alt="شعار اطلبها"
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-[14px] object-contain bg-white p-[2.5px] shadow-[0_4px_12px_rgba(0,0,0,0.2)] shrink-0"
            />
            <button
              type="button"
              onClick={() => setZonePickerOpen((p) => !p)}
              className="min-w-0 flex-1 text-right bg-black/[0.32] hover:bg-black/50 backdrop-blur-md border border-white/[0.24] rounded-2xl px-2.5 py-[5px] transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <MapPin className="w-[17px] h-[17px] text-[#F5A623] shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-[9.5px] font-bold text-slate-200 leading-[1.1]">التوصيل إلى</span>
                <span className="block text-[12.5px] sm:text-sm font-black text-white truncate leading-tight">
                  {activeZone?.name_ar || 'وسط مدينة المنزلة'}
                </span>
              </span>
              <ChevronDown className="w-[18px] h-[18px] text-[#F5A623] shrink-0" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenLiveTracking && (
              <button
                type="button"
                onClick={onOpenLiveTracking}
                aria-label="تتبع GPS والشات مع الطيار"
                className="relative w-[38px] h-[38px] rounded-full bg-black/[0.32] hover:bg-black/50 backdrop-blur-md border border-white/[0.24] text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Navigation className="w-5 h-5 text-white" />
                {liveTrackingCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-500 text-white text-[10px] font-black flex items-center justify-center tabular-nums">
                    {liveTrackingCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label="الإشعارات"
              className="relative w-[38px] h-[38px] rounded-full bg-black/[0.32] hover:bg-black/50 backdrop-blur-md border border-white/[0.24] text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Bell className="w-5 h-5" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#F5A623] text-slate-800 text-[9.5px] font-black flex items-center justify-center tabular-nums">
                  {unreadNotifCount}
                </span>
              )}
            </button>

            {onOpenMenu && (
              <button
                type="button"
                onClick={onOpenMenu}
                aria-label="القائمة الجانبية"
                className="w-[38px] h-[38px] rounded-full bg-black/[0.32] hover:bg-black/50 backdrop-blur-md border border-white/[0.24] text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Floating Delivery Zone Picker Dropdown */}
        {zonePickerOpen && zones.length > 0 && (
          <div className="absolute top-[82px] right-4 left-4 sm:right-6 sm:left-auto sm:w-80 z-30 bg-white/98 backdrop-blur-xl rounded-2xl border border-slate-200 p-2 shadow-2xl space-y-1 max-h-60 overflow-y-auto">
            {zones.map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => {
                  onChangeZone(z.id);
                  setZonePickerOpen(false);
                }}
                className={`w-full text-right px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                  z.id === selectedZoneId
                    ? 'bg-[#FEF2F2] text-[#A92224]'
                    : 'hover:bg-slate-50 text-slate-700'
                }`}
              >
                <span>{z.name_ar}</span>
                {z.remote_area_fee > 0 && (
                  <span className="text-[11px] text-slate-400 tabular-nums">+{z.remote_area_fee} ج.م</span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Floating Lower Overlay: Editorial Hero Offers Copy (cleanly separated from floating search above) */}
        <div className="absolute inset-x-0 bottom-0 z-20 px-[18px] sm:px-8 pb-5 sm:pb-10 flex flex-col items-start sm:items-center">
          {/* Active Slide Headline & Action */}
          <div
            onClick={() => handleBannerClick(currentHero)}
            className="w-full max-w-2xl text-right sm:text-center cursor-pointer"
          >
            {currentHero?.badge_ar && (
              <span className="inline-block mb-2 px-2.5 py-1 rounded-[10px] bg-white/[0.16] border border-[#F5A623]/65 text-[#FDE68A] text-[11px] font-black">
                {currentHero.badge_ar}
              </span>
            )}
            <h1 className="text-[22px] sm:text-3xl lg:text-4xl font-black text-white leading-[1.25] drop-shadow-[0_3px_12px_rgba(0,0,0,0.4)] text-balance">
              {currentHero?.title_ar || 'كل احتياجات بيتك بأقل سعر في المنزلة'}
            </h1>
            {currentHero?.subtitle_ar && (
              <p className="text-[12.5px] sm:text-sm text-slate-100 font-semibold leading-[1.35] max-w-xl sm:mx-auto line-clamp-2 mt-1.5 drop-shadow-[0_1px_6px_rgba(0,0,0,0.4)]">
                {currentHero.subtitle_ar}
              </p>
            )}
            <div className="mt-2 flex items-center justify-between sm:justify-center gap-3 w-full">
              <span className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-[#F5A623] hover:bg-[#E0951A] text-[#3B180E] text-xs font-black shadow-[0_4px_12px_rgba(0,0,0,0.25)] transition-colors">
                <span>{currentHero?.cta_label || 'تسوّق الآن'}</span>
                <ChevronLeft className="w-[11px] h-[11px]" />
              </span>
              {heroSlides.length > 1 && (
                <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {heroSlides.map((s, idx) => (
                    <button
                      key={s.id || idx}
                      type="button"
                      aria-label={`عرض ${idx + 1}`}
                      onClick={() => setActiveSlideIdx(idx)}
                      className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                        idx === activeSlideIdx % heroSlides.length
                          ? 'w-[22px] bg-[#F5A623]'
                          : 'w-[7px] bg-white/[0.42] hover:bg-white/80'
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. TWO-HALF SERVICES STRIP DIRECTLY BELOW HERO (website trial, no gaps) */}
      {stripItems.length > 0 && (
        <section aria-label="خدمات اطلبها" className="mt-0 px-4 sm:px-0">
          <div
            ref={stripRef}
            role="group"
            aria-label="اسحب للتنقل بين الأقسام"
            onPointerDown={handleStripPointerDown}
            onPointerMove={handleStripPointerMove}
            onPointerUp={endStripDrag}
            onPointerCancel={endStripDrag}
            className="relative h-[36px] rounded-xl border border-[#EAECEF] overflow-hidden select-none touch-pan-y shadow-[0_2px_6px_rgba(15,23,42,0.04)]"
          >
            {/* Halves: white = current (right in RTL), platform colour = next */}
            <div aria-hidden="true" className="absolute inset-0 flex">
              <div className="w-1/2 bg-white" />
              <div className="w-1/2 bg-gradient-to-l from-[#F5A623] via-[#E4572E] to-[#A92224]" />
            </div>
            {/* Labels sliding across the boundary */}
            <div className="absolute inset-0">{renderStripLabels(false)}</div>
            {/* White copy clipped to the coloured half: words pass under the colour */}
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none"
              style={{ clipPath: 'inset(0 50% 0 0)' }}
            >
              {renderStripLabels(true)}
            </div>
          </div>
        </section>
      )}

      {/* For any section other than «الأقسام», the parent renders that
          section's actual page immediately after this home block, directly
          under the strip. No summary panel and no open button. */}

      {isSectionsSelected && (
        <>
      {/* 3. PLATFORM MAIN CATEGORIES HEADER + STICKY FLOATING HORIZONTAL STRIP (EXACT 68px CARD HEIGHT) */}
      <div className="hidden sm:flex items-center justify-between gap-2 px-1 mt-0">
        <h2 className="text-base font-black text-slate-900">تصفح حسب القسم</h2>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-semibold text-slate-500 tabular-nums">
            {mainCategories.length} قسم رئيسي
          </span>
        </div>
      </div>

      {/* No white rectangle behind the sibha: beads float on the page
          background, each with its own soft shadow.
          The SIBHA itself is the pinned part: it stays fixed under the
          search bar while the subcategory rows and products scroll
          underneath it (أنس: «السبحة تثبت والأقسام تتحرك»). */}
      <div
        ref={sibhaRef}
        role="region"
        aria-label="الأقسام الرئيسية"
        style={{
          position: 'sticky',
          transform: sibhaVisible ? 'translateY(0)' : 'translateY(-125%)',
          opacity: sibhaVisible ? 1 : 0,
          pointerEvents: sibhaVisible ? 'auto' : 'none',
          transition: 'transform 220ms ease-out, opacity 220ms ease-out',
        }}
        className={`top-[62px] sm:top-[72px] mt-0 sm:!mt-0 px-0 sm:px-1.5 py-0 sm:py-1 sm:-mx-1.5 bg-transparent ${
          zonePickerOpen ? 'z-10' : 'z-30'
        }`}
      >
        <CategoriesSibhaStrip
          mainCategories={mainCategories}
          selectedMainCategoryId={selectedMainCategoryId}
          hasScopedFilter={hasScopedFilter}
          onSelectMainCategory={onSelectMainCategory}
          onClearAllFilters={onClearAllFilters}
          onOpenFilters={() => setFilterDrawerOpen(true)}
          canAdminManageMainCategories={canAdminManageMainCategories}
          onOpenManageMainCategories={onOpenManageMainCategories}
        />
      </div>

      {/* Subcategory rows are NOT pinned with the sibha: only they and the
          products move under it while scrolling. */}
      {(selectedMainCategoryId && (linkedHierarchy.level1Nodes.length > 0 || linkedHierarchy.subNodes.length > 0)) && (
        <div className="static px-0 sm:px-1.5">
        {/* Row 2: Compact Linked Categories Strip (shown when a Main Category is selected and has linked categories) */}
        {selectedMainCategoryId && linkedHierarchy.level1Nodes.length > 0 && (
          <div className="mt-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar snap-x">
            <button
              type="button"
              onClick={() => onSelectCategory('')}
              className={`snap-start h-[30px] px-3 rounded-full text-[11px] font-extrabold whitespace-nowrap shrink-0 border transition-all cursor-pointer ${
                !linkedHierarchy.activeLevel1Id
                  ? 'bg-[#A92224] border-[#A92224] text-white shadow-xs'
                  : 'bg-white border-slate-200/90 text-slate-700 hover:border-[#A92224]/50'
              }`}
            >
              الكل
            </button>
            {linkedHierarchy.level1Nodes.map((node) => {
              const isSelected = linkedHierarchy.activeLevel1Id === node.id;
              const hasKids = (linkedHierarchy.childrenByParent.get(node.id) || []).length > 0;
              const label = linkedHierarchy.level1Labels.get(node.id) || node.name_ar;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onSelectCategory(isSelected && selectedCategoryId === node.id ? '' : node.id)}
                  className={`snap-start h-[30px] px-3 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 border inline-flex items-center gap-1 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#A92224] border-[#A92224] text-white shadow-xs'
                      : 'bg-white border-slate-200/90 text-slate-700 hover:border-[#A92224]/50'
                  }`}
                >
                  <span>{label}</span>
                  {hasKids && (
                    <ChevronDown
                      className={`w-3 h-3 shrink-0 transition-transform ${
                        isSelected ? 'rotate-180 text-amber-200' : 'text-slate-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Row 3: Ultra-Compact Subcategories Strip (shown when a Linked Category has child subcategories) */}
        {selectedMainCategoryId && linkedHierarchy.subNodes.length > 0 && (
          <div className="mt-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar snap-x">
            {linkedHierarchy.subBackParentId ? (
              <button
                type="button"
                onClick={() => onSelectCategory(linkedHierarchy.subBackParentId)}
                className="snap-start h-[26px] px-2.5 rounded-full text-[10.5px] font-extrabold whitespace-nowrap shrink-0 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200/80 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>←</span>
                <span>{linkedHierarchy.subBackLabel || 'رجوع'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSelectCategory(linkedHierarchy.subParentId)}
                className={`snap-start h-[26px] px-2.5 rounded-full text-[10.5px] font-extrabold whitespace-nowrap shrink-0 border transition-all cursor-pointer ${
                  selectedCategoryId === linkedHierarchy.subParentId
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-slate-50 border-slate-200/90 text-slate-600 hover:border-slate-400'
                }`}
              >
                الكل
              </button>
            )}
            {linkedHierarchy.subNodes.map((sub) => {
              const isSubSelected = selectedCategoryId === sub.id;
              const hasSubKids = (linkedHierarchy.childrenByParent.get(sub.id) || []).length > 0;
              const label = linkedHierarchy.subLabels.get(sub.id) || sub.name_ar;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() =>
                    onSelectCategory(isSubSelected ? linkedHierarchy.subParentId : sub.id)
                  }
                  className={`snap-start h-[26px] px-2.5 rounded-full text-[10.5px] font-bold whitespace-nowrap shrink-0 border inline-flex items-center gap-1 transition-all cursor-pointer ${
                    isSubSelected
                      ? 'bg-slate-900 border-slate-900 text-white shadow-xs'
                      : 'bg-slate-50 border-slate-200/90 text-slate-700 hover:border-[#A92224]/50 hover:bg-white'
                  }`}
                >
                  <span>{label}</span>
                  {hasSubKids && (
                    <ChevronDown
                      className={`w-2.5 h-2.5 shrink-0 ${
                        isSubSelected ? 'text-amber-300' : 'text-slate-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
        </div>
      )}

      {/* 4. PRODUCTS GRID: 2 EQUAL COLUMNS WITH EXACT 16px GAP (gap-4) & LARGE CRISP IMAGES */}
      <section aria-label="المنتجات" className="mt-0 sm:mt-2 sm:space-y-3">
        <div className="hidden sm:flex items-center justify-between px-1">
          <h2 className="text-base font-black text-slate-900">منتجات مختارة لك</h2>
          {!loading && (
            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              {products.length} منتج
            </span>
          )}
        </div>

        {loading && products.length === 0 ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 px-4 sm:px-0">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="bg-white rounded-[22px] border border-slate-200/80 p-3 space-y-2.5 animate-pulse"
              >
                <div className="aspect-square rounded-2xl bg-slate-100" />
                <div className="h-3 bg-slate-100 rounded w-1/2" />
                <div className="h-4 bg-slate-100 rounded w-full" />
                <div className="h-4 bg-slate-100 rounded w-2/3" />
              </div>
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-3">
            <Package className="w-10 h-10 mx-auto text-[#A92224]/40" />
            <h4 className="font-black text-slate-900">لا توجد منتجات في هذا التصنيف حاليًا</h4>
            <p className="text-xs text-slate-500">جرّب تصفح قسم آخر أو استخدم البحث الذكي أو الطلب النصي الحر.</p>
            <div className="flex justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClearAllFilters}
                className="px-4 py-2.5 rounded-xl bg-[#A92224] text-white text-xs font-bold cursor-pointer"
              >
                عرض جميع المنتجات
              </button>
              {isServiceVisible('free_order') && (
                <button
                  type="button"
                  onClick={() => onOpenService('free_order')}
                  className="px-4 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#F5A623] text-[#92400E] text-xs font-bold cursor-pointer"
                >
                  طلب نصي حر
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 px-4 sm:px-0">
              {products.map((product) => (
                <OtlobhaProductCard
                  key={product.id}
                  product={product}
                  cartQty={cartQtyMap[product.id] || 0}
                  onOpenDetails={onOpenProduct}
                  onAdd={onAddProduct}
                  onDecrement={onDecrementProduct}
                />
              ))}
            </div>

            {hasMore && (
              <div className="flex justify-center pt-3">
                <button
                  type="button"
                  onClick={onLoadMore}
                  disabled={loading}
                  className="px-7 py-3 rounded-full bg-white border border-slate-300 hover:border-[#A92224] text-xs font-black text-slate-800 shadow-xs cursor-pointer transition-colors"
                >
                  {loading ? 'جاري التحميل...' : 'عرض المزيد من المنتجات'}
                </button>
              </div>
            )}
          </>
        )}
      </section>

        </>
      )}

      {/* FILTER DRAWER MODAL (Preserved 100%) */}
      {filterDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setFilterDrawerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">تصفية منتجات المتجر</h3>
              <button
                type="button"
                onClick={() => setFilterDrawerOpen(false)}
                className="w-9 h-9 rounded-full hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-black text-slate-700 block mb-1.5">المتجر</label>
                <select
                  value={selectedMerchantId}
                  onChange={(e) => onSelectMerchant(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white"
                >
                  <option value="">كل المتاجر المتاحة</option>
                  {merchants.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.business_name_ar}
                    </option>
                  ))}
                </select>
              </div>

              {mainCategories.length > 0 && (
                <div>
                  <label className="text-xs font-black text-slate-700 block mb-1.5">القسم الرئيسي</label>
                  <select
                    value={selectedMainCategoryId}
                    onChange={(e) => onSelectMainCategory(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="">كل الأقسام الرئيسية</option>
                    {mainCategories.map((mc) => (
                      <option key={mc.id} value={mc.id}>
                        {mc.name_ar}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs font-black text-slate-700 block mb-1.5">القسم الفرعي</label>
                <select
                  value={selectedCategoryId}
                  onChange={(e) => onSelectCategory(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white"
                >
                  <option value="">كل الأقسام الفرعية</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {(c.full_path_ar || c.name_ar).replace(/;$/, '')}
                    </option>
                  ))}
                </select>
              </div>

              {brands.length > 0 && (
                <div>
                  <label className="text-xs font-black text-slate-700 block mb-1.5">العلامة التجارية</label>
                  <select
                    value={selectedBrand}
                    onChange={(e) => onSelectBrand(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="">كل الماركات</option>
                    {brands.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  onClearAllFilters();
                  setFilterDrawerOpen(false);
                }}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-extrabold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                مسح الكل
              </button>
              <button
                type="button"
                onClick={() => setFilterDrawerOpen(false)}
                className="flex-[2] py-2.5 rounded-xl bg-[#A92224] text-white text-xs font-black hover:bg-[#86191B] cursor-pointer"
              >
                تطبيق الفلاتر
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
