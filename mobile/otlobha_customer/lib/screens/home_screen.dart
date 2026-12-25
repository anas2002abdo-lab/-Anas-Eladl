import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui';
import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/cart_addons_helper.dart';
import '../widgets/storefront_product_card.dart';
import '../widgets/animated_typewriter_placeholder.dart';
import 'storefront_product_pager_sheet.dart';
import 'admin_main_categories_sheet.dart';

class HomeScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final String selectedZoneId;
  final void Function(String zoneId) onChangeZone;
  final Map<String, int> cart;
  final Map<String, Map<String, dynamic>> cartProductsCache;
  final String storefrontFilter;
  final String selectedMainCategoryId;
  final String selectedMainCategoryName;
  final String selectedCategoryId;
  final String selectedCategoryName;
  final String selectedBrand;
  final String selectedMerchantId;
  final String selectedMerchantName;
  final void Function(String filter) onChangeFilter;
  final void Function(String mainCategoryId, String mainCategoryName)?
      onSelectMainCategory;
  final void Function(String categoryId, String categoryName) onSelectCategory;
  final void Function(String brand) onSelectBrand;
  final void Function(String merchantId, String merchantName) onSelectMerchant;
  final VoidCallback onClearAllFilters;
  final void Function(List<Map<String, dynamic>> categories) onCategoriesLoaded;
  final VoidCallback onOpenSearch;
  final void Function(Map<String, dynamic> product, int delta) onAddProduct;
  final VoidCallback onOpenCart;
  final VoidCallback onOpenFreeOrderCart;
  final void Function(String serviceSubView) onOpenService;
  final VoidCallback onOpenOffers;
  final void Function(Map<String, dynamic> target) onRateCaptain;
  final int unreadCount;
  final int liveTrackingCount;
  final VoidCallback? onOpenLiveTracking;
  final VoidCallback? onOpenNotifications;
  final VoidCallback? onOpenDrawer;
  final VoidCallback? onOpenRecipes;
  final VoidCallback? onOpenRewards;
  final Map<String, dynamic>? rewardsConfig;

  const HomeScreen({
    super.key,
    required this.api,
    required this.bootstrap,
    required this.selectedZoneId,
    required this.onChangeZone,
    required this.cart,
    required this.cartProductsCache,
    required this.storefrontFilter,
    this.selectedMainCategoryId = '',
    this.selectedMainCategoryName = '',
    required this.selectedCategoryId,
    required this.selectedCategoryName,
    required this.selectedBrand,
    required this.selectedMerchantId,
    required this.selectedMerchantName,
    required this.onChangeFilter,
    this.onSelectMainCategory,
    required this.onSelectCategory,
    required this.onSelectBrand,
    required this.onSelectMerchant,
    required this.onClearAllFilters,
    required this.onCategoriesLoaded,
    required this.onOpenSearch,
    required this.onAddProduct,
    required this.onOpenCart,
    required this.onOpenFreeOrderCart,
    required this.onOpenService,
    required this.onOpenOffers,
    required this.onRateCaptain,
    this.unreadCount = 0,
    this.liveTrackingCount = 0,
    this.onOpenLiveTracking,
    this.onOpenNotifications,
    this.onOpenDrawer,
    this.onOpenRecipes,
    this.onOpenRewards,
    this.rewardsConfig,
  });

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  final ScrollController _scrollCtrl = ScrollController();
  final ScrollController _sibhaCtrl = ScrollController();

  // Straight sibha state: selected bead settles in the center. A notifier
  // so dragging the sibha repaints only the beads, never the whole home
  // screen (that full rebuild was the lag that whitened the beads).
  // Discrete center bead only: notifying on every scroll pixel rebuilt
  // every bead (heavy shadows + scaled images) and whitened them while
  // moving (أنس 2026-12-25). Scale changes only when the center bead
  // changes, animated by AnimatedScale.
  final ValueNotifier<int> _sibhaCenterIndex = ValueNotifier<int>(0);
  bool _sibhaUserDrag = false;
  DateTime? _sibhaProgrammaticUntil;
  String _sibhaSyncedKey = '';
  Timer? _sibhaSettleTimer;
  final GlobalKey _homeStackKey = GlobalKey();
  final GlobalKey _categoriesSlotKey = GlobalKey();

  bool _loading = true;
  // Switching category while products are on screen: keep the old grid
  // visible (small chip only) instead of an empty loading screen that
  // collapses the page and jumps to the top (أنس 2026-12-25).
  bool _switchingProducts = false;
  bool _loadingMore = false;
  bool _hasMore = false;
  int _page = 1;
  int _fetchSeq = 0;
  DateTime? _loadingStartedAt;
  String _shuffleSeed = '';
  DateTime? _pausedAt;
  String? _error;

  List<Map<String, dynamic>> _banners = [];
  List<Map<String, dynamic>> _mainCategories = [];
  List<Map<String, dynamic>> _categories = [];
  List<Map<String, dynamic>> _linkedCategories = [];
  List<Map<String, dynamic>> _products = [];
  List<String> _brands = [];

  Timer? _heroFadeTimer;
  int _heroIndex = 0;
  double _scrollOffset = 0;
  // Top of the single categories overlay (sibha + subcategory rows). The
  // block is rendered once, in the overlay, and follows its slot until it
  // reaches the pin line under the search bar, then stays fixed there:
  // it is never recreated while scrolling, so the subcategory rows truly
  // stay at the top and only the products move underneath.
  final ValueNotifier<double?> _categoriesOverlayTop =
      ValueNotifier<double?>(null);
  // Scroll position at which the categories block (sibha + subcategory
  // rows) reaches its pinned line under the search bar. Remembered while
  // the inline slot is measurable so pinning survives the slot being
  // disposed after a fast scroll: the rows stay fixed at the top and
  // only the products move underneath (أنس 2026-12-25).
  double? _categoriesPinScrollOffset;

  static const List<Map<String, dynamic>> _fallbackHeroSlides = [
    {
      'id': 'fallback-1',
      'badge_ar': 'عروض اطلبها الحصرية',
      'title_ar': 'تسوق مقاضي البيت بأفضل سعر في المنزلة',
      'subtitle_ar':
          'قارن أسعار السوبر ماركت ووفّر على كل طلب مع توصيل سريع لباب البيت',
      'cta_label': 'تسوّق العروض',
      'target_filter': 'offers',
    },
    {
      'id': 'fallback-2',
      'badge_ar': 'طازج يوميًا',
      'title_ar': 'المخبوزات والخضار والألبان طازجة يوميًا',
      'subtitle_ar':
          'توصيل فوري بمتابعة مباشرة مع الطيار لحظة بلحظة حتى الاستلام',
      'cta_label': 'تصفح الطازج',
      'target_filter': 'fresh',
    },
  ];

  bool get _isFlutterTest => Platform.environment.containsKey('FLUTTER_TEST');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scrollCtrl.addListener(_handleScroll);
    _sibhaCtrl.addListener(_handleSibhaScroll);
    if (_isFlutterTest) {
      _loading = false;
    } else {
      _fetchStorefront(reset: true);
      _startHeroTimer();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached ||
        state == AppLifecycleState.hidden) {
      _pausedAt = DateTime.now();
      _heroFadeTimer?.cancel();
      _heroFadeTimer = null;
      return;
    }
    if (state == AppLifecycleState.resumed) {
      _startHeroTimer();
      final pausedAt = _pausedAt;
      _pausedAt = null;
      final elapsed = pausedAt != null
          ? DateTime.now().difference(pausedAt)
          : Duration.zero;
      final isStuckLoading = _loading &&
          (_loadingStartedAt == null ||
              DateTime.now().difference(_loadingStartedAt!).inSeconds >= 6);
      if (isStuckLoading ||
          _products.isEmpty ||
          (elapsed.inSeconds >= 3 && _isAllHomeFeed)) {
        widget.api.resetConnectionPool();
        _fetchStorefront(reset: true, silent: _products.isNotEmpty);
      }
    }
  }

  @override
  void didUpdateWidget(covariant HomeScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.storefrontFilter != widget.storefrontFilter ||
        oldWidget.selectedMainCategoryId != widget.selectedMainCategoryId ||
        oldWidget.selectedCategoryId != widget.selectedCategoryId ||
        oldWidget.selectedBrand != widget.selectedBrand ||
        oldWidget.selectedMerchantId != widget.selectedMerchantId) {
      if (oldWidget.selectedMainCategoryId != widget.selectedMainCategoryId &&
          _linkedCategories.isNotEmpty) {
        _linkedCategories = [];
      }
      // Deep in a category and choosing another: glide smoothly to the
      // start of the new category under the pinned rows, never jump to
      // the very top (أنس 2026-12-25).
      if (_scrollCtrl.hasClients && _categoriesPinScrollOffset != null) {
        final target = _categoriesPinScrollOffset!;
        if (_scrollCtrl.position.pixels > target + 40) {
          _scrollCtrl.animateTo(
            target,
            duration: const Duration(milliseconds: 380),
            curve: Curves.easeOutCubic,
          );
        }
      }
      _fetchStorefront(reset: true);
      WidgetsBinding.instance
          .addPostFrameCallback((_) => _updateCategoriesPinnedState());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _heroFadeTimer?.cancel();
    _scrollCtrl.removeListener(_handleScroll);
    _scrollCtrl.dispose();
    _sibhaSettleTimer?.cancel();
    _sibhaCtrl.removeListener(_handleSibhaScroll);
    _sibhaCtrl.dispose();
    _sibhaCenterIndex.dispose();
    _categoriesOverlayTop.dispose();
    super.dispose();
  }

  List<Map<String, dynamic>> get _heroSlides {
    final heroOnly = _banners.where((b) {
      final placement =
          (b['placement'] ?? 'hero').toString().trim().toLowerCase();
      return placement.isEmpty || placement == 'hero';
    }).toList();
    if (heroOnly.isNotEmpty) return heroOnly;
    if (_banners.isNotEmpty) return _banners;
    return _fallbackHeroSlides;
  }

  void _startHeroTimer() {
    _heroFadeTimer?.cancel();
    _heroFadeTimer = Timer.periodic(const Duration(milliseconds: 4600), (_) {
      if (!mounted) return;
      final slides = _heroSlides;
      if (slides.length <= 1) return;
      setState(() {
        _heroIndex = (_heroIndex + 1) % slides.length;
      });
    });
  }

  double _computeHeroHeight(BuildContext context) {
    final media = MediaQuery.of(context);
    final scaled = (media.size.width * 0.86).clamp(355.0, 505.0).toDouble();
    return scaled + media.padding.top;
  }

  void _updateCategoriesPinnedState() {
    if (!mounted || !_scrollCtrl.hasClients) return;
    final topPadding = MediaQuery.of(context).padding.top;
    // Floating pinned search bar ends at topPadding + 10 + 44 = topPadding + 54; leave 8px clean breathing gap
    final pinnedTop = topPadding + 62.0;
    final pixels = _scrollCtrl.position.pixels;

    final slotBox =
        _categoriesSlotKey.currentContext?.findRenderObject() as RenderBox?;
    final stackBox =
        _homeStackKey.currentContext?.findRenderObject() as RenderBox?;
    double slotDy;
    if (slotBox != null &&
        slotBox.attached &&
        stackBox != null &&
        stackBox.attached) {
      slotDy = slotBox.localToGlobal(Offset.zero, ancestor: stackBox).dy;
      // Remember the pin point only while the block is still travelling
      // toward it. Once pinned, never re-derive it from measurements:
      // hero/banner height drift must not drag the strip under the
      // sibha down with the scroll (أنس 2026-12-25).
      if (slotDy > pinnedTop) {
        _categoriesPinScrollOffset = pixels + (slotDy - pinnedTop);
      }
    } else if (_categoriesPinScrollOffset != null) {
      slotDy = pinnedTop + (_categoriesPinScrollOffset! - pixels);
    } else {
      return;
    }
    // Past the pin point the block (sibha + the strip under it) stays
    // fixed at pinnedTop exactly, however far the customer scrolls
    // down; only the products move underneath.
    final pinOffset = _categoriesPinScrollOffset;
    final nextTop = (pinOffset != null && pixels >= pinOffset)
        ? pinnedTop
        : (slotDy < pinnedTop ? pinnedTop : slotDy);
    if (_categoriesOverlayTop.value == null ||
        (_categoriesOverlayTop.value! - nextTop).abs() > 0.5) {
      _categoriesOverlayTop.value = nextTop;
    }
  }

  void _handleScroll() {
    if (!_scrollCtrl.hasClients) return;
    final pos = _scrollCtrl.position;

    // Smoothly track scroll offset over the floating travel range (0..120px)
    final clamped = pos.pixels.clamp(0.0, 120.0);
    if ((clamped - _scrollOffset).abs() >= 0.5 && mounted) {
      setState(() => _scrollOffset = clamped);
    }

    _updateCategoriesPinnedState();

    if (_loading || _loadingMore || !_hasMore) return;
    if (pos.pixels >= pos.maxScrollExtent - 360) {
      _fetchStorefront(reset: false);
    }
  }

  Future<List<Map<String, dynamic>>> _loadMoreForPager() async {
    if (_loadingMore || !_hasMore) return _products;
    await _fetchStorefront(reset: false);
    return List<Map<String, dynamic>>.from(_products);
  }

  Future<void> _fetchStorefront(
      {required bool reset, bool silent = false}) async {
    final seq = ++_fetchSeq;
    if (reset) {
      _shuffleSeed =
          '${DateTime.now().microsecondsSinceEpoch}_${math.Random().nextInt(1 << 30)}';
      _loadingStartedAt = DateTime.now();
      if (mounted) {
        setState(() {
          if (_products.isEmpty) {
            if (!silent) _loading = true;
          } else {
            _switchingProducts = true;
          }
          _error = null;
          _page = 1;
        });
      }
    } else {
      if (_loadingMore || !_hasMore) return;
      if (_shuffleSeed.isEmpty) {
        _shuffleSeed =
            '${DateTime.now().microsecondsSinceEpoch}_${math.Random().nextInt(1 << 30)}';
      }
      if (mounted) setState(() => _loadingMore = true);
    }

    final targetPage = reset ? 1 : _page + 1;
    try {
      final res = await widget.api
          .getStorefrontHome(
            filter: widget.storefrontFilter,
            mainCategoryId: widget.selectedMainCategoryId.isNotEmpty
                ? widget.selectedMainCategoryId
                : null,
            categoryId: widget.selectedCategoryId.isNotEmpty
                ? widget.selectedCategoryId
                : null,
            brand:
                widget.selectedBrand.isNotEmpty ? widget.selectedBrand : null,
            merchantId: widget.selectedMerchantId.isNotEmpty
                ? widget.selectedMerchantId
                : null,
            page: targetPage,
            limit: 24,
            shuffleSeed: _shuffleSeed,
          )
          .timeout(const Duration(seconds: 20));
      if (!mounted || seq != _fetchSeq) return;

      final rawBanners = (res['banners'] as List?) ?? [];
      final rawMainCats = (res['main_categories'] as List?) ?? [];
      final rawCats = (res['categories'] as List?) ?? [];
      final rawLinkedCats = (res['linked_categories'] as List?) ?? [];
      final rawProducts = (res['products'] as List?) ?? [];
      final rawBrands = (res['brands'] as List?) ?? [];
      final pagination = res['pagination'] is Map
          ? Map<String, dynamic>.from(res['pagination'] as Map)
          : <String, dynamic>{};

      final parsedProducts = rawProducts
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final serverSeed = (res['shuffle_seed'] ?? '').toString().trim();
      if (reset &&
          _isAllHomeFeed &&
          serverSeed.isEmpty &&
          parsedProducts.length > 1) {
        parsedProducts.shuffle(math.Random());
      }
      final parsedMainCats = rawMainCats
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final parsedCats = rawCats
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final parsedLinkedCats = rawLinkedCats
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final parsedBanners = rawBanners
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final parsedBrands = rawBrands
          .map((e) => e.toString().trim())
          .where((s) => s.isNotEmpty)
          .toList();

      if (reset) {
        widget.onCategoriesLoaded(parsedCats);
      }

      _loadingStartedAt = null;
      setState(() {
        if (reset) {
          _products = parsedProducts;
          _banners = parsedBanners;
          _mainCategories = parsedMainCats;
          _categories = parsedCats;
          _linkedCategories =
              widget.selectedMainCategoryId.isNotEmpty ? parsedLinkedCats : [];
          _brands = parsedBrands;
          if (_heroIndex >= _heroSlides.length) _heroIndex = 0;
        } else {
          final existingIds =
              _products.map((p) => (p['id'] ?? '').toString()).toSet();
          for (final p in parsedProducts) {
            final pid = (p['id'] ?? '').toString();
            if (pid.isEmpty || !existingIds.contains(pid)) {
              _products.add(p);
              if (pid.isNotEmpty) existingIds.add(pid);
            }
          }
        }
        _page = targetPage;
        _hasMore = pagination['has_more'] == true;
        _loading = false;
        _loadingMore = false;
        _switchingProducts = false;
        _error = null;
      });
      WidgetsBinding.instance
          .addPostFrameCallback((_) => _updateCategoriesPinnedState());
    } catch (e) {
      if (!mounted || seq != _fetchSeq) return;
      _loadingStartedAt = null;
      setState(() {
        _loading = false;
        _loadingMore = false;
        _switchingProducts = false;
        if (reset && _products.isEmpty) {
          _error = e.toString().replaceFirst('Exception: ', '');
        }
      });
    }
  }

  int _getCartTotalQty() =>
      widget.cart.values.fold<int>(0, (sum, q) => sum + q);

  bool get _hasScopedFilter =>
      widget.selectedMainCategoryId.isNotEmpty ||
      widget.selectedCategoryId.isNotEmpty ||
      widget.selectedBrand.isNotEmpty ||
      widget.selectedMerchantId.isNotEmpty;

  bool get _isAllHomeFeed =>
      !_hasScopedFilter &&
      (widget.storefrontFilter.isEmpty ||
          widget.storefrontFilter == 'for_you' ||
          widget.storefrontFilter == 'all');

  void _openFilterModal() {
    final merchants = ((widget.bootstrap['merchants'] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    String tempMainCatId = widget.selectedMainCategoryId;
    String tempMainCatName = widget.selectedMainCategoryName;
    String tempCatId = widget.selectedCategoryId;
    String tempCatName = widget.selectedCategoryName;
    String tempBrand = widget.selectedBrand;
    String tempMerchantId = widget.selectedMerchantId;
    String tempMerchantName = widget.selectedMerchantName;

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Directionality(
          textDirection: TextDirection.rtl,
          child: Container(
            decoration: const BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
            ),
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 24),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Center(
                    child: Container(
                      width: 42,
                      height: 4,
                      decoration: BoxDecoration(
                        color: const Color(0xFFCBD5E1),
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      const Icon(Icons.tune_rounded, color: Color(0xFFA92224)),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'تصفية المنتجات بدقة',
                          style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w900,
                              color: Color(0xFF0F172A)),
                        ),
                      ),
                      TextButton(
                        onPressed: () {
                          Navigator.pop(ctx);
                          widget.onClearAllFilters();
                        },
                        style: TextButton.styleFrom(
                            foregroundColor: const Color(0xFFA92224)),
                        child: const Text('مسح الكل',
                            style: TextStyle(fontWeight: FontWeight.w800)),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (merchants.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      value: merchants.any((m) =>
                              (m['id'] ?? '').toString() == tempMerchantId)
                          ? tempMerchantId
                          : '',
                      isExpanded: true,
                      decoration: const InputDecoration(
                        labelText: 'تصفية حسب المتجر',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      items: [
                        const DropdownMenuItem(
                            value: '', child: Text('كل المتاجر')),
                        ...merchants.map(
                          (m) => DropdownMenuItem(
                            value: (m['id'] ?? '').toString(),
                            child: Text(
                              (m['name_ar'] ?? '').toString(),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ),
                      ],
                      onChanged: (val) {
                        final id = val ?? '';
                        final match = merchants
                            .where((m) => (m['id'] ?? '').toString() == id);
                        setModalState(() {
                          tempMerchantId = id;
                          tempMerchantName = match.isNotEmpty
                              ? (match.first['name_ar'] ?? '').toString()
                              : '';
                        });
                      },
                    ),
                    const SizedBox(height: 12),
                  ],
                  if (_mainCategories.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      value: _mainCategories.any((c) =>
                              (c['id'] ?? '').toString() == tempMainCatId)
                          ? tempMainCatId
                          : '',
                      isExpanded: true,
                      decoration: const InputDecoration(
                        labelText: 'تصفية حسب القسم الرئيسي',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      items: [
                        const DropdownMenuItem(
                            value: '', child: Text('كل الأقسام الرئيسية')),
                        ..._mainCategories.map(
                          (c) => DropdownMenuItem(
                            value: (c['id'] ?? '').toString(),
                            child: Text(
                              (c['name_ar'] ?? '').toString(),
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12.5),
                            ),
                          ),
                        ),
                      ],
                      onChanged: (val) {
                        final id = val ?? '';
                        final match = _mainCategories
                            .where((c) => (c['id'] ?? '').toString() == id);
                        setModalState(() {
                          tempMainCatId = id;
                          tempMainCatName = match.isNotEmpty
                              ? (match.first['name_ar'] ?? '').toString()
                              : '';
                        });
                      },
                    ),
                    const SizedBox(height: 12),
                  ],
                  if (_categories.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      value: _categories.any(
                              (c) => (c['id'] ?? '').toString() == tempCatId)
                          ? tempCatId
                          : '',
                      isExpanded: true,
                      decoration: const InputDecoration(
                        labelText: 'تصفية حسب القسم الفرعي',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      items: [
                        const DropdownMenuItem(
                            value: '', child: Text('كل الأقسام الفرعية')),
                        ..._categories.map(
                          (c) => DropdownMenuItem(
                            value: (c['id'] ?? '').toString(),
                            child: Text(
                              (c['full_path_ar'] ?? c['name_ar'] ?? '')
                                  .toString(),
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12.5),
                            ),
                          ),
                        ),
                      ],
                      onChanged: (val) {
                        final id = val ?? '';
                        final match = _categories
                            .where((c) => (c['id'] ?? '').toString() == id);
                        setModalState(() {
                          tempCatId = id;
                          tempCatName = match.isNotEmpty
                              ? (match.first['name_ar'] ?? '').toString()
                              : '';
                        });
                      },
                    ),
                    const SizedBox(height: 12),
                  ],
                  if (_brands.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      value: _brands.contains(tempBrand) ? tempBrand : '',
                      isExpanded: true,
                      decoration: const InputDecoration(
                        labelText: 'تصفية حسب العلامة التجارية',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      items: [
                        const DropdownMenuItem(
                            value: '', child: Text('كل الماركات')),
                        ..._brands.map(
                          (b) => DropdownMenuItem(
                            value: b,
                            child: Text(b, overflow: TextOverflow.ellipsis),
                          ),
                        ),
                      ],
                      onChanged: (val) =>
                          setModalState(() => tempBrand = val ?? ''),
                    ),
                    const SizedBox(height: 14),
                  ],
                  SizedBox(
                    width: double.infinity,
                    height: 48,
                    child: ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFA92224),
                        foregroundColor: Colors.white,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: () {
                        Navigator.pop(ctx);
                        if (tempMainCatId != widget.selectedMainCategoryId) {
                          widget.onSelectMainCategory
                              ?.call(tempMainCatId, tempMainCatName);
                        }
                        if (tempMerchantId != widget.selectedMerchantId) {
                          widget.onSelectMerchant(
                              tempMerchantId, tempMerchantName);
                        }
                        if (tempCatId != widget.selectedCategoryId) {
                          widget.onSelectCategory(tempCatId, tempCatName);
                        }
                        if (tempBrand != widget.selectedBrand) {
                          widget.onSelectBrand(tempBrand);
                        }
                      },
                      child: const Text('تطبيق الفلاتر',
                          style: TextStyle(
                              fontSize: 14, fontWeight: FontWeight.w900)),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _openProductPager(int idx) async {
    await showStorefrontProductPager(
      context: context,
      api: widget.api,
      products: _products,
      initialIndex: idx,
      getCartCount: _getCartTotalQty,
      onAddToCart: (product, qty) {
        widget.onAddProduct(product, qty);
      },
      onOpenCart: widget.onOpenCart,
      onSelectBrand: (brand) => widget.onSelectBrand(brand),
      onSelectStore: (mId, mName) => widget.onSelectMerchant(mId, mName),
      onLoadMore: _hasMore ? _loadMoreForPager : null,
    );
  }

  void _handleBannerTap(Map<String, dynamic> b) {
    final targetFilter =
        (b['target_filter'] ?? b['action_filter'] ?? '').toString().trim();
    final rawService = (b['target_service'] ?? '').toString().trim();
    final serviceKey = rawService.isNotEmpty
        ? rawService
        : (targetFilter.startsWith('service:')
            ? targetFilter.substring('service:'.length).trim()
            : '');

    if (serviceKey.isNotEmpty) {
      if (serviceKey == 'free_order') {
        widget.onOpenFreeOrderCart();
        return;
      }
      if (serviceKey == 'rides' || serviceKey == 'rides_parcels') {
        widget.onOpenService('rides');
        return;
      }
      if (serviceKey == 'parcels' || serviceKey == 'cargo_move') {
        widget.onOpenService(serviceKey);
        return;
      }
      if (serviceKey == 'pharmacy' ||
          serviceKey == 'market' ||
          serviceKey == 'stores' ||
          serviceKey == 'hub' ||
          serviceKey == 'travel' ||
          serviceKey == 'home_services') {
        widget.onOpenService(serviceKey);
        return;
      }
      widget.onOpenService('hub');
      return;
    }

    final catId = (b['target_category_id'] ?? '').toString().trim();
    if (catId.isNotEmpty) {
      final matched = _categories.firstWhere(
        (c) => (c['id'] ?? '').toString() == catId,
        orElse: () => <String, dynamic>{},
      );
      final catName =
          (matched['name_ar'] ?? b['title_ar'] ?? b['title'] ?? 'قسم')
              .toString();
      widget.onSelectCategory(catId, catName);
      return;
    }

    final merchantId = (b['target_merchant_id'] ?? '').toString().trim();
    if (merchantId.isNotEmpty) {
      final merchants = (widget.bootstrap['merchants'] as List?) ?? [];
      String merchantName = (b['title_ar'] ?? b['title'] ?? 'متجر').toString();
      for (final m in merchants) {
        if (m is Map && (m['id'] ?? '').toString() == merchantId) {
          merchantName = (m['business_name_ar'] ?? m['name_ar'] ?? merchantName)
              .toString();
          break;
        }
      }
      widget.onSelectMerchant(merchantId, merchantName);
      return;
    }

    final resolvedFilter = targetFilter.isNotEmpty ? targetFilter : 'offers';
    widget.onChangeFilter(resolvedFilter);
  }

  Widget _buildOvalSearchPill(
      {required double screenWidth, required bool sticky}) {
    final barWidth = screenWidth * 0.82;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: widget.onOpenSearch,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          width: barWidth,
          height: sticky ? 44 : 48,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            color: Colors.white.withOpacity(sticky ? 0.96 : 0.98),
            borderRadius: BorderRadius.circular(999),
            border: Border.all(
              color: sticky
                  ? const Color(0xFFE2E8F0)
                  : Colors.white.withOpacity(0.95),
              width: 1.2,
            ),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withOpacity(sticky ? 0.16 : 0.22),
                blurRadius: sticky ? 18 : 22,
                offset: const Offset(0, 8),
              ),
            ],
          ),
          child: Row(
            children: [
              Container(
                width: sticky ? 32 : 34,
                height: sticky ? 32 : 34,
                decoration: const BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topRight,
                    end: Alignment.bottomLeft,
                    colors: [Color(0xFFA92224), Color(0xFF86191B)],
                  ),
                  shape: BoxShape.circle,
                ),
                child: const Icon(Icons.search_rounded,
                    color: Colors.white, size: 18),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: AnimatedTypewriterPlaceholderText(
                  active: !_isFlutterTest,
                  style: const TextStyle(
                    fontSize: 13,
                    color: Color(0xFF334155),
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                decoration: BoxDecoration(
                  color: const Color(0xFFFEF2F2),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: const Text(
                  'بحث',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w900,
                    color: Color(0xFFA92224),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildHeroActionIcon({
    required IconData icon,
    required String tooltip,
    required VoidCallback? onTap,
    int badgeCount = 0,
    Color badgeColor = const Color(0xFFF5A623),
    Color badgeTextColor = const Color(0xFF1E293B),
  }) {
    return Tooltip(
      message: tooltip,
      child: Material(
        color: Colors.black.withOpacity(0.32),
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              border: Border.all(color: Colors.white.withOpacity(0.24)),
            ),
            child: Center(
              child: Badge(
                backgroundColor: badgeColor,
                textColor: badgeTextColor,
                isLabelVisible: badgeCount > 0,
                label: Text(
                  '$badgeCount',
                  style: const TextStyle(
                      fontSize: 9.5, fontWeight: FontWeight.w900),
                ),
                child: Icon(icon, color: Colors.white, size: 20),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildImmersiveHeroHeader(
      BuildContext context, List<Map<String, dynamic>> zones) {
    final media = MediaQuery.of(context);
    final topPadding = media.padding.top;
    final heroHeight = _computeHeroHeight(context);

    final slides = _heroSlides;
    final safeIdx = _heroIndex % slides.length;
    final activeSlide = slides[safeIdx];
    final slideBadge = (activeSlide['badge_ar'] ??
            activeSlide['badge'] ??
            activeSlide['tag_ar'] ??
            'عرض اطلبها')
        .toString()
        .trim();
    final slideTitle = (activeSlide['title_ar'] ??
            activeSlide['title'] ??
            'تسوق أفضل العروض في المنزلة')
        .toString();
    final slideSubtitle =
        (activeSlide['subtitle_ar'] ?? activeSlide['subtitle'] ?? '')
            .toString();
    final rawTargetFilter =
        (activeSlide['target_filter'] ?? activeSlide['action_filter'] ?? '')
            .toString()
            .trim();
    final isServiceBanner =
        (activeSlide['target_service'] ?? '').toString().trim().isNotEmpty ||
            rawTargetFilter.startsWith('service:');
    final rawCta = (activeSlide['cta_label'] ?? '').toString().trim();
    final ctaLabel = rawCta.isNotEmpty
        ? rawCta
        : (isServiceBanner ? 'اطلب الخدمة' : 'تسوّق الآن');
    final imgUrl = OtlobhaCustomerApi.resolveMediaUrl(activeSlide['image_url']);
    final isAlt = safeIdx.isOdd;

    return SizedBox(
      height: heroHeight,
      width: double.infinity,
      child: ClipRRect(
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(34)),
        child: Stack(
          fit: StackFit.expand,
          children: [
            // 1. Auto-fading Full-Bleed Hero Banner Background (extends behind entire header!)
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 700),
              switchInCurve: Curves.easeOut,
              switchOutCurve: Curves.easeIn,
              transitionBuilder: (child, animation) =>
                  FadeTransition(opacity: animation, child: child),
              child: Container(
                key: ValueKey(
                    'hero-slide-$safeIdx-${activeSlide['id'] ?? slideTitle}'),
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topRight,
                    end: Alignment.bottomLeft,
                    colors: isAlt
                        ? const [
                            Color(0xFF7C1618),
                            Color(0xFFA92224),
                            Color(0xFFB45309)
                          ]
                        : const [
                            Color(0xFF6B1113),
                            Color(0xFFA92224),
                            Color(0xFFC2410C)
                          ],
                  ),
                ),
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    if (imgUrl.isNotEmpty)
                      Image.network(
                        imgUrl,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                      ),
                    // Editorial decorative radial glow when banner has no photo
                    if (imgUrl.isEmpty) ...[
                      Positioned(
                        top: -50,
                        left: -40,
                        child: Container(
                          width: 240,
                          height: 240,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: const Color(0xFFF5A623).withOpacity(0.18),
                          ),
                        ),
                      ),
                      Positioned(
                        bottom: 40,
                        right: -50,
                        child: Container(
                          width: 200,
                          height: 200,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: Colors.white.withOpacity(0.08),
                          ),
                        ),
                      ),
                    ],
                    // Contrast scrim so header, copy, and floating oval search stay razor sharp
                    Container(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          stops: const [0.0, 0.35, 0.72, 1.0],
                          colors: [
                            Colors.black.withOpacity(0.58),
                            Colors.black.withOpacity(0.24),
                            Colors.black.withOpacity(0.45),
                            Colors.black.withOpacity(0.76),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // 2. Floating Overlay Layer directly over Hero Banner (Logo + Location + Actions + Copy + 82% Oval Search)
            Positioned.fill(
              child: Padding(
                padding: EdgeInsets.fromLTRB(14, topPadding + 8, 14, 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // Floating Top Header Row (Logo + Delivery Location + Action Icons)
                    Row(
                      children: [
                        // Store Logo
                        Container(
                          width: 44,
                          height: 44,
                          padding: const EdgeInsets.all(2.5),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(14),
                            boxShadow: const [
                              BoxShadow(
                                color: Color(0x33000000),
                                blurRadius: 12,
                                offset: Offset(0, 4),
                              ),
                            ],
                          ),
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(11),
                            child: Image.asset(
                              'assets/images/otlobha_logo.jpg',
                              fit: BoxFit.contain,
                            ),
                          ),
                        ),
                        const SizedBox(width: 9),

                        // Floating Delivery Location Selector
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 10, vertical: 5),
                            decoration: BoxDecoration(
                              color: Colors.black.withOpacity(0.32),
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(
                                  color: Colors.white.withOpacity(0.24)),
                            ),
                            child: Row(
                              children: [
                                const Icon(Icons.location_on_rounded,
                                    size: 17, color: Color(0xFFF5A623)),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      const Text(
                                        'التوصيل إلى',
                                        style: TextStyle(
                                          fontSize: 9.5,
                                          fontWeight: FontWeight.w700,
                                          color: Color(0xFFE2E8F0),
                                          height: 1.1,
                                        ),
                                      ),
                                      zones.isNotEmpty
                                          ? DropdownButtonHideUnderline(
                                              child: DropdownButton<String>(
                                                value: zones.any((z) =>
                                                        (z['id'] ?? '')
                                                            .toString() ==
                                                        widget.selectedZoneId)
                                                    ? widget.selectedZoneId
                                                    : (zones.first['id'] ?? '')
                                                        .toString(),
                                                isDense: true,
                                                isExpanded: true,
                                                dropdownColor:
                                                    const Color(0xFF1E293B),
                                                icon: const Icon(
                                                  Icons
                                                      .keyboard_arrow_down_rounded,
                                                  color: Color(0xFFF5A623),
                                                  size: 18,
                                                ),
                                                style: const TextStyle(
                                                  fontSize: 12.5,
                                                  fontWeight: FontWeight.w900,
                                                  color: Colors.white,
                                                ),
                                                items: zones
                                                    .map(
                                                      (z) => DropdownMenuItem<
                                                          String>(
                                                        value: (z['id'] ?? '')
                                                            .toString(),
                                                        child: Text(
                                                          (z['name_ar'] ??
                                                                  'المنزلة')
                                                              .toString(),
                                                          overflow: TextOverflow
                                                              .ellipsis,
                                                          style:
                                                              const TextStyle(
                                                            fontSize: 12.5,
                                                            fontWeight:
                                                                FontWeight.w800,
                                                            color: Colors.white,
                                                          ),
                                                        ),
                                                      ),
                                                    )
                                                    .toList(),
                                                onChanged: (v) {
                                                  if (v != null)
                                                    widget.onChangeZone(v);
                                                },
                                              ),
                                            )
                                          : const Text(
                                              'المنزلة – وسط المدينة',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                fontSize: 12.5,
                                                fontWeight: FontWeight.w900,
                                                color: Colors.white,
                                              ),
                                            ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),

                        // Live Tracking + Notifications + Menu Drawer
                        if (widget.onOpenLiveTracking != null) ...[
                          _buildHeroActionIcon(
                            icon: Icons.navigation_outlined,
                            tooltip: 'تتبع GPS والشات مع الطيار',
                            onTap: widget.onOpenLiveTracking,
                            badgeCount: widget.liveTrackingCount,
                            badgeColor: const Color(0xFF10B981),
                            badgeTextColor: Colors.white,
                          ),
                          const SizedBox(width: 6),
                        ],
                        if (widget.onOpenNotifications != null) ...[
                          _buildHeroActionIcon(
                            icon: Icons.notifications_outlined,
                            tooltip: 'الإشعارات',
                            onTap: widget.onOpenNotifications,
                            badgeCount: widget.unreadCount,
                          ),
                          const SizedBox(width: 6),
                        ],
                        if (widget.onOpenDrawer != null)
                          _buildHeroActionIcon(
                            icon: Icons.menu_rounded,
                            tooltip: 'القائمة الجانبية',
                            onTap: widget.onOpenDrawer,
                          ),
                      ],
                    ),

                    const Spacer(),

                    // Active Hero Offer Content (tappable)
                    GestureDetector(
                      onTap: () => _handleBannerTap(activeSlide),
                      behavior: HitTestBehavior.opaque,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 4),
                        child: AnimatedSwitcher(
                          duration: const Duration(milliseconds: 500),
                          transitionBuilder: (child, anim) =>
                              FadeTransition(opacity: anim, child: child),
                          child: Column(
                            key: ValueKey('hero-copy-$safeIdx-$slideTitle'),
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (slideBadge.isNotEmpty)
                                Container(
                                  margin: const EdgeInsets.only(bottom: 8),
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 10, vertical: 4),
                                  decoration: BoxDecoration(
                                    color: Colors.white.withOpacity(0.16),
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(
                                        color: const Color(0xFFF5A623)
                                            .withOpacity(0.65)),
                                  ),
                                  child: Text(
                                    slideBadge,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      color: Color(0xFFFDE68A),
                                      fontSize: 11,
                                      fontWeight: FontWeight.w900,
                                    ),
                                  ),
                                ),
                              Text(
                                slideTitle,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 22,
                                  fontWeight: FontWeight.w900,
                                  height: 1.25,
                                  shadows: [
                                    Shadow(
                                        color: Color(0x66000000),
                                        blurRadius: 12,
                                        offset: Offset(0, 3)),
                                  ],
                                ),
                              ),
                              if (slideSubtitle.isNotEmpty) ...[
                                const SizedBox(height: 6),
                                Text(
                                  slideSubtitle,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    color: Color(0xFFF1F5F9),
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w600,
                                    height: 1.35,
                                  ),
                                ),
                              ],
                              const SizedBox(height: 8),
                              Row(
                                children: [
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 14, vertical: 8),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFF5A623),
                                      borderRadius: BorderRadius.circular(999),
                                      boxShadow: const [
                                        BoxShadow(
                                          color: Color(0x40000000),
                                          blurRadius: 12,
                                          offset: Offset(0, 4),
                                        ),
                                      ],
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Text(
                                          ctaLabel,
                                          style: const TextStyle(
                                            color: Color(0xFF3B180E),
                                            fontSize: 12,
                                            fontWeight: FontWeight.w900,
                                          ),
                                        ),
                                        const SizedBox(width: 4),
                                        const Icon(
                                          Icons.arrow_back_ios_new_rounded,
                                          size: 11,
                                          color: Color(0xFF3B180E),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const Spacer(),
                                  if (slides.length > 1)
                                    Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children:
                                          List.generate(slides.length, (i) {
                                        final isCurr = i == safeIdx;
                                        return GestureDetector(
                                          onTap: () =>
                                              setState(() => _heroIndex = i),
                                          child: AnimatedContainer(
                                            duration: const Duration(
                                                milliseconds: 280),
                                            margin: const EdgeInsets.symmetric(
                                                horizontal: 3),
                                            height: 6,
                                            width: isCurr ? 22 : 7,
                                            decoration: BoxDecoration(
                                              color: isCurr
                                                  ? const Color(0xFFF5A623)
                                                  : Colors.white
                                                      .withOpacity(0.42),
                                              borderRadius:
                                                  BorderRadius.circular(999),
                                            ),
                                          ),
                                        );
                                      }),
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                    const SizedBox(height: 6),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildServicesStrip() {
    final rawServices = (widget.bootstrap['services'] as List?) ?? const [];
    final serviceEnabledMap = <String, bool>{};
    for (final s in rawServices) {
      if (s is Map) {
        final key = (s['service_key'] ?? '').toString().trim();
        if (key.isEmpty) continue;
        final raw = s['is_enabled'];
        serviceEnabledMap[key] =
            raw == true || raw == 1 || raw == '1' || raw == 'true';
      }
    }
    bool isEnabled(String key) => serviceEnabledMap[key] ?? true;

    final rewardsEnabled = widget.rewardsConfig != null &&
        widget.rewardsConfig!['enabled'] == true &&
        widget.rewardsConfig!['show_on_home'] != false;
    final rewardsCust = (widget.rewardsConfig?['customer'] is Map)
        ? Map<String, dynamic>.from(widget.rewardsConfig!['customer'] as Map)
        : null;
    final readyBoxes = (rewardsCust?['ready_boxes_count'] is num)
        ? (rewardsCust!['ready_boxes_count'] as num).toInt()
        : 0;

    final services = [
      if (widget.onOpenRewards != null && rewardsEnabled)
        (
          label:
              '${widget.rewardsConfig?['system_name_ar'] ?? 'افتحها من اطلبها'}',
          subtitle: readyBoxes > 0
              ? '🎁 صندوقك جاهز للفتح!'
              : (rewardsCust != null
                  ? '🔑 ${rewardsCust['available_keys'] ?? 0} مفاتيح'
                  : 'مفاتيح وهدايا حقيقية'),
          icon: Icons.card_giftcard_rounded,
          color: const Color(0xFFD97706),
          onTap: widget.onOpenRewards!,
        ),
      if (widget.onOpenRecipes != null && isEnabled('recipes'))
        (
          label: 'الوصفات الذكية',
          subtitle: 'تسوق واطبخ',
          icon: Icons.restaurant_menu_rounded,
          color: const Color(0xFFA92224),
          onTap: widget.onOpenRecipes!,
        ),
      if (isEnabled('free_order'))
        (
          label: 'طلب نصي حر',
          subtitle: 'اكتب طلبك براحتك',
          icon: Icons.edit_note_rounded,
          color: const Color(0xFFA92224),
          onTap: widget.onOpenFreeOrderCart,
        ),
      if (isEnabled('pharmacy'))
        (
          label: 'الصيدليات',
          subtitle: 'روشتة وأدوية',
          icon: Icons.medication_rounded,
          color: const Color(0xFF0D9488),
          onTap: () => widget.onOpenService('pharmacy'),
        ),
      if (isEnabled('rides'))
        (
          label: 'اطلبها مشوار',
          subtitle: 'توصيل فوري',
          icon: Icons.directions_car_rounded,
          color: const Color(0xFFD97706),
          onTap: () => widget.onOpenService('rides'),
        ),
      if (isEnabled('travel'))
        (
          label: 'حجز للسفر',
          subtitle: 'سفر بين المحافظات',
          icon: Icons.commute_rounded,
          color: const Color(0xFF4F46E5),
          onTap: () => widget.onOpenService('travel'),
        ),
      if (isEnabled('parcels'))
        (
          label: 'اطلبها طرود',
          subtitle: 'طرود وانقل أشيائك',
          icon: Icons.inventory_2_rounded,
          color: const Color(0xFFEA580C),
          onTap: () => widget.onOpenService('parcels'),
        ),
      if (isEnabled('home_services'))
        (
          label: 'اطلبها خدمات',
          subtitle: 'سباكة وكهرباء وصيانة',
          icon: Icons.handyman_rounded,
          color: const Color(0xFF0F766E),
          onTap: () => widget.onOpenService('home_services'),
        ),
      if (isEnabled('market'))
        (
          label: 'سوق اطلبها',
          subtitle: 'عروض ومنتجات',
          icon: Icons.shopping_bag_rounded,
          color: const Color(0xFF4F46E5),
          onTap: () => widget.onOpenService('market'),
        ),
      if (isEnabled('stores'))
        (
          label: 'كل المتاجر',
          subtitle: 'متاجر المنزلة',
          icon: Icons.storefront_rounded,
          color: const Color(0xFF334155),
          onTap: () => widget.onOpenService('stores'),
        ),
    ];

    if (services.isEmpty) {
      return const SizedBox.shrink();
    }

    return SizedBox(
      height: 112,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        physics: const BouncingScrollPhysics(),
        padding: const EdgeInsets.symmetric(horizontal: 16),
        itemCount: services.length,
        separatorBuilder: (_, __) => const SizedBox(width: 12),
        itemBuilder: (_, idx) {
          final svc = services[idx];
          return Material(
            color: Colors.white,
            borderRadius: BorderRadius.circular(20),
            child: InkWell(
              onTap: svc.onTap,
              borderRadius: BorderRadius.circular(20),
              child: Container(
                width: 118,
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: const Color(0xFFEAECEF)),
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x0A0F172A),
                      blurRadius: 12,
                      offset: Offset(0, 4),
                    ),
                  ],
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Container(
                      width: 42,
                      height: 42,
                      decoration: BoxDecoration(
                        color: svc.color.withOpacity(0.11),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Icon(svc.icon, size: 22, color: svc.color),
                    ),
                    const SizedBox(height: 7),
                    Text(
                      svc.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFF0F172A),
                      ),
                    ),
                    const SizedBox(height: 1),
                    Text(
                      svc.subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 9.5,
                        fontWeight: FontWeight.w600,
                        color: Color(0xFF64748B),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  IconData _mainCategoryIconForKey(String key) {
    switch (key) {
      case 'offers':
        return Icons.local_offer_rounded;
      case 'shopping_basket':
        return Icons.shopping_basket_rounded;
      case 'meat':
        return Icons.local_fire_department_rounded;
      case 'produce':
        return Icons.eco_rounded;
      case 'fish':
        return Icons.set_meal_rounded;
      case 'detergents':
        return Icons.cleaning_services_rounded;
      case 'electronics':
        return Icons.devices_other_rounded;
      case 'perfumes':
        return Icons.auto_awesome_rounded;
      case 'restaurants':
        return Icons.restaurant_rounded;
      case 'home':
        return Icons.kitchen_rounded;
      case 'clothing':
        return Icons.checkroom_rounded;
      default:
        return Icons.grid_view_rounded;
    }
  }

  Color _parseMainCategoryAccent(String? hex,
      {Color fallback = const Color(0xFFA92224)}) {
    final clean = (hex ?? '').trim().replaceFirst('#', '');
    if (clean.length == 6) {
      final val = int.tryParse('FF$clean', radix: 16);
      if (val != null) return Color(val);
    }
    return fallback;
  }

  Widget _buildMainCategoryThumb(
      String rawUrl, String iconKey, Color accent, bool active) {
    final trimmed = rawUrl.trim();
    Widget fallback() => Center(
          child: Icon(
            _mainCategoryIconForKey(iconKey),
            size: 13,
            color: active ? Colors.white : accent,
          ),
        );
    if (trimmed.isEmpty) return fallback();
    if (trimmed.startsWith('data:image/')) {
      final idx = trimmed.indexOf(',');
      if (idx > 0) {
        try {
          return Image.memory(
            base64Decode(trimmed.substring(idx + 1)),
            fit: BoxFit.cover,
            gaplessPlayback: true,
            errorBuilder: (_, __, ___) => fallback(),
          );
        } catch (_) {
          return fallback();
        }
      }
      return fallback();
    }
    final resolved = OtlobhaCustomerApi.resolveMediaUrl(trimmed);
    if (resolved.isEmpty) return fallback();
    // Icon stays behind the image and gaplessPlayback keeps the previous
    // frame, so a bead never flashes white while moving.
    return Stack(
      fit: StackFit.expand,
      children: [
        fallback(),
        Image.network(
          resolved,
          fit: BoxFit.cover,
          cacheWidth: 162,
          gaplessPlayback: true,
          errorBuilder: (_, __, ___) => const SizedBox.shrink(),
        ),
      ],
    );
  }

  static const double _sibhaItemW = 68;
  static const double _sibhaHeight = 80;

  List<Map<String, dynamic>> _sibhaBeads() {
    final platformMainCats = _mainCategories.isNotEmpty
        ? _mainCategories
            .where((c) => (c['name_ar'] ?? '').toString().trim().isNotEmpty)
            .toList()
        : <Map<String, dynamic>>[
            {
              'id': 'mcat_offers',
              'name_ar': 'العروض',
              'icon_key': 'offers',
              'accent_color': '#DC2626'
            },
            {
              'id': 'mcat_supermarket',
              'name_ar': 'السوبر ماركت',
              'icon_key': 'shopping_basket',
              'accent_color': '#A92224'
            },
            {
              'id': 'mcat_meat',
              'name_ar': 'اللحوم',
              'icon_key': 'meat',
              'accent_color': '#B91C1C'
            },
            {
              'id': 'mcat_produce',
              'name_ar': 'الخضار والفاكهة',
              'icon_key': 'produce',
              'accent_color': '#15803D'
            },
            {
              'id': 'mcat_fish',
              'name_ar': 'الأسماك',
              'icon_key': 'fish',
              'accent_color': '#0369A1'
            },
            {
              'id': 'mcat_detergents',
              'name_ar': 'المنظفات',
              'icon_key': 'detergents',
              'accent_color': '#0284C7'
            },
            {
              'id': 'mcat_electronics',
              'name_ar': 'الإلكترونيات',
              'icon_key': 'electronics',
              'accent_color': '#1D4ED8'
            },
            {
              'id': 'mcat_perfumes',
              'name_ar': 'العطور والبرفانات',
              'icon_key': 'perfumes',
              'accent_color': '#7E22CE'
            },
            {
              'id': 'mcat_restaurants',
              'name_ar': 'المطاعم',
              'icon_key': 'restaurants',
              'accent_color': '#EA580C'
            },
            {
              'id': 'mcat_home_appliances',
              'name_ar': 'الأدوات المنزلية',
              'icon_key': 'home',
              'accent_color': '#B45309'
            },
            {
              'id': 'mcat_clothing',
              'name_ar': 'الملابس',
              'icon_key': 'clothing',
              'accent_color': '#BE185D'
            },
            {
              'id': 'mcat_general',
              'name_ar': 'العام',
              'icon_key': 'general',
              'accent_color': '#334155'
            },
          ];
    return [
      {
        'id': '',
        'name_ar': 'الكل',
        'icon_key': 'general',
        'accent_color': '#A92224',
        '_kind': 'all'
      },
      ...platformMainCats.map((c) => {...c, '_kind': 'category'}),
      if (widget.api.canAdminEditProducts)
        {
          'id': '__manage__',
          'name_ar': 'إدارة الأقسام',
          'icon_key': 'general',
          'accent_color': '#0F172A',
          '_kind': 'manage'
        },
    ];
  }

  int _sibhaSelectedIndex(List<Map<String, dynamic>> beads) {
    final idx = beads.indexWhere(
      (b) =>
          b['_kind'] != 'manage' &&
          (b['id'] ?? '').toString() == widget.selectedMainCategoryId,
    );
    return idx >= 0 ? idx : 0;
  }

  void _scrollSibhaToIndex(int idx, {required bool smooth}) {
    if (!_sibhaCtrl.hasClients) return;
    _sibhaProgrammaticUntil =
        DateTime.now().add(Duration(milliseconds: smooth ? 650 : 120));
    final target = (idx * _sibhaItemW)
        .clamp(0.0, _sibhaCtrl.position.maxScrollExtent)
        .toDouble();
    if (smooth) {
      _sibhaCtrl.animateTo(
        target,
        duration: const Duration(milliseconds: 350),
        curve: Curves.easeOutCubic,
      );
    } else {
      _sibhaCtrl.jumpTo(target);
    }
    _sibhaCenterIndex.value = idx;
  }

  void _handleSibhaScroll() {
    if (!_sibhaCtrl.hasClients) return;
    // Visual selection follows the center bead continuously while moving.
    final nearest = (_sibhaCtrl.offset / _sibhaItemW).round();
    if (_sibhaCenterIndex.value != nearest) {
      _sibhaCenterIndex.value = nearest;
    }
  }

  void _applySibhaBead(Map<String, dynamic> bead, int idx,
      List<Map<String, dynamic>> beads) async {
    final kind = (bead['_kind'] ?? '').toString();
    if (kind == 'manage') {
      final changed = await AdminMainCategoriesSheet.show(context, widget.api);
      if (changed && mounted) _fetchStorefront(reset: true);
      if (mounted)
        _scrollSibhaToIndex(_sibhaSelectedIndex(beads), smooth: true);
      return;
    }
    if (kind == 'all') {
      if (_hasScopedFilter) widget.onClearAllFilters();
      widget.onSelectMainCategory?.call('', '');
      widget.onSelectCategory('', '');
      widget.onChangeFilter('all');
      _scrollSibhaToIndex(idx, smooth: true);
      return;
    }
    final id = (bead['id'] ?? '').toString();
    final name = (bead['name_ar'] ?? '').toString().trim();
    if (id == widget.selectedMainCategoryId) {
      // Stay on the chosen category: tapping it again never returns to
      // the first bead (أنس 2026-12-25).
      _scrollSibhaToIndex(idx, smooth: true);
      return;
    }
    widget.onSelectMainCategory?.call(id, name);
    _scrollSibhaToIndex(idx, smooth: true);
  }

  void _settleSibha(List<Map<String, dynamic>> beads) {
    if (!_sibhaCtrl.hasClients || beads.isEmpty) return;
    if (!_sibhaUserDrag) return;
    _sibhaUserDrag = false;
    if (_sibhaProgrammaticUntil != null &&
        DateTime.now().isBefore(_sibhaProgrammaticUntil!)) {
      return;
    }
    final nearest =
        (_sibhaCtrl.offset / _sibhaItemW).round().clamp(0, beads.length - 1);
    final bead = beads[nearest];
    final kind = (bead['_kind'] ?? '').toString();
    if (kind == 'manage') {
      _applySibhaBead(bead, nearest, beads);
      return;
    }
    final id = (bead['id'] ?? '').toString();
    if (id != widget.selectedMainCategoryId) {
      if (kind == 'all') {
        if (_hasScopedFilter) widget.onClearAllFilters();
        widget.onSelectMainCategory?.call('', '');
        widget.onSelectCategory('', '');
        widget.onChangeFilter('all');
      } else {
        widget.onSelectMainCategory
            ?.call(id, (bead['name_ar'] ?? '').toString().trim());
      }
    }
    _scrollSibhaToIndex(nearest, smooth: true);
  }

  // Straight sibha transferred from the website: every bead on one straight
  // line (no arc, nothing moves up or down), «الكل» starts in the center,
  // the selected bead is bigger and prominent, beads shrink towards the
  // sides, dragging rotates them and the selected settles in the center.
  // No white rectangle behind it: beads float on the page background, each
  // with its own soft shadow. Filters are an icon fixed at the right side.
  Widget _buildCategoriesSibha() {
    final beads = _sibhaBeads();
    final selectedIndex = _sibhaSelectedIndex(beads);

    // «الكل» starts in the center; re-center when the bead list arrives.
    final syncKey = beads.map((b) => (b['id'] ?? '').toString()).join('|');
    if (beads.length > 1 && _sibhaSyncedKey != syncKey) {
      _sibhaSyncedKey = syncKey;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _scrollSibhaToIndex(selectedIndex, smooth: false);
      });
    }

    return SizedBox(
      height: _sibhaHeight,
      child: Stack(
        children: [
          NotificationListener<ScrollNotification>(
            onNotification: (notification) {
              if (notification is ScrollStartNotification &&
                  notification.dragDetails != null &&
                  notification.metrics.axis == Axis.horizontal) {
                _sibhaUserDrag = true;
                _sibhaProgrammaticUntil = null;
              }
              if (notification is ScrollEndNotification &&
                  notification.metrics.axis == Axis.horizontal) {
                _sibhaSettleTimer?.cancel();
                _sibhaSettleTimer = Timer(
                  const Duration(milliseconds: 60),
                  () {
                    if (mounted) _settleSibha(beads);
                  },
                );
              }
              return false;
            },
            child: ValueListenableBuilder<int>(
              valueListenable: _sibhaCenterIndex,
              builder: (context, centerIndex, _) => LayoutBuilder(
                builder: (context, constraints) {
                  final sidePadding = ((constraints.maxWidth - _sibhaItemW) / 2)
                      .clamp(0.0, double.infinity);
                  return ListView.builder(
                    controller: _sibhaCtrl,
                    scrollDirection: Axis.horizontal,
                    // Keep every bead alive so images never reload (whiten)
                    // while dragging or scrolling.
                    cacheExtent: 2400,
                    physics: const BouncingScrollPhysics(),
                    padding: EdgeInsets.symmetric(horizontal: sidePadding),
                    itemCount: beads.length,
                    itemBuilder: (context, idx) {
                      final bead = beads[idx];
                      final kind = (bead['_kind'] ?? '').toString();
                      final id = (bead['id'] ?? '').toString();
                      final name = (bead['name_ar'] ?? '').toString().trim();
                      final accent = _parseMainCategoryAccent(
                          bead['accent_color']?.toString());
                      final isCenter = idx == centerIndex;
                      final isSelected = kind != 'manage' &&
                          (isCenter || id == widget.selectedMainCategoryId);
                      final dist = (idx - centerIndex).abs().toDouble();
                      final scale = math.max(0.62, 1 - dist * 0.16);

                      return SizedBox(
                        width: _sibhaItemW,
                        child: InkWell(
                          onTap: () => _applySibhaBead(bead, idx, beads),
                          borderRadius: BorderRadius.circular(16),
                          child: Padding(
                            padding: const EdgeInsets.only(top: 4, bottom: 2),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                RepaintBoundary(
                                  child: AnimatedScale(
                                  scale: scale,
                                  duration: const Duration(milliseconds: 160),
                                  curve: Curves.easeOut,
                                  child: Container(
                                    width: 54,
                                    height: 54,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      // Tinted, never white: even if an
                                      // image lags a frame, no white bead.
                                      color: accent.withOpacity(0.15),
                                      border: Border.all(
                                        color: isSelected
                                            ? const Color(0xFFA92224)
                                            : const Color(0xFFE2E8F0),
                                        width: isSelected ? 3 : 1,
                                      ),
                                      boxShadow: [
                                        BoxShadow(
                                          color: isSelected
                                              ? const Color(0xFFA92224)
                                                  .withOpacity(0.42)
                                              : Colors.black.withOpacity(0.22),
                                          blurRadius: isSelected ? 16 : 10,
                                          offset:
                                              Offset(0, isSelected ? 8 : 5),
                                        ),
                                        BoxShadow(
                                          color: Colors.black.withOpacity(0.12),
                                          blurRadius: 6,
                                          offset: const Offset(0, 2),
                                        ),
                                      ],
                                    ),
                                    clipBehavior: Clip.antiAlias,
                                    child: _buildMainCategoryThumb(
                                      (bead['image_url'] ?? '').toString(),
                                      kind == 'manage'
                                          ? 'manage'
                                          : (bead['icon_key'] ?? '')
                                              .toString()
                                              .trim(),
                                      kind == 'manage'
                                          ? const Color(0xFFB45309)
                                          : accent,
                                      false,
                                    ),
                                  ),
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    fontSize: isSelected ? 12 : 10.5,
                                    fontWeight: isSelected
                                        ? FontWeight.w900
                                        : FontWeight.w800,
                                    color: isSelected
                                        ? const Color(0xFFA92224)
                                        : const Color(0xFF334155),
                                    shadows: const [
                                      Shadow(
                                        color: Color(0xF2FFFFFF),
                                        blurRadius: 6,
                                        offset: Offset(0, 1),
                                      ),
                                      Shadow(
                                          color: Color(0xE6FFFFFF),
                                          blurRadius: 2),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  );
                },
              ),
            ),
          ),
          // Filters: icon only, fixed at the right side outside the beads.
          Positioned(
            right: 4,
            top: 4,
            child: Material(
              color: _hasScopedFilter ? const Color(0xFF86191B) : Colors.white,
              shape: CircleBorder(
                side: BorderSide(
                  color: _hasScopedFilter
                      ? const Color(0xFF86191B)
                      : const Color(0xE6E2E8F0),
                ),
              ),
              elevation: 6,
              shadowColor: Colors.black.withOpacity(0.22),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: _openFilterModal,
                child: SizedBox(
                  width: 36,
                  height: 36,
                  child: Icon(
                    Icons.tune_rounded,
                    size: 15,
                    color: _hasScopedFilter
                        ? const Color(0xFFF5A623)
                        : const Color(0xFF1E293B),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  _LinkedHierarchyData _resolveLinkedHierarchy() {
    if (widget.selectedMainCategoryId.isEmpty || _linkedCategories.isEmpty) {
      return const _LinkedHierarchyData.empty();
    }

    final byId = <String, Map<String, dynamic>>{};
    for (final node in _linkedCategories) {
      final id = (node['id'] ?? '').toString().trim();
      if (id.isNotEmpty) byId[id] = node;
    }

    final level1Nodes = <Map<String, dynamic>>[];
    final childrenByParent = <String, List<Map<String, dynamic>>>{};

    for (final node in byId.values) {
      final pid = (node['parent_id'] ?? '').toString().trim();
      if (pid.isNotEmpty && byId.containsKey(pid)) {
        childrenByParent
            .putIfAbsent(pid, () => <Map<String, dynamic>>[])
            .add(node);
      } else {
        level1Nodes.add(node);
      }
    }

    int compareNodes(Map<String, dynamic> a, Map<String, dynamic> b) {
      final sa =
          (a['sort_order'] is num) ? (a['sort_order'] as num).toDouble() : 0.0;
      final sb =
          (b['sort_order'] is num) ? (b['sort_order'] as num).toDouble() : 0.0;
      if (sa != sb) return sa.compareTo(sb);
      return (a['name_ar'] ?? '')
          .toString()
          .compareTo((b['name_ar'] ?? '').toString());
    }

    level1Nodes.sort(compareNodes);
    for (final list in childrenByParent.values) {
      list.sort(compareNodes);
    }

    final duplicateNameCounts = <String, int>{};
    for (final node in level1Nodes) {
      final n = (node['name_ar'] ?? '').toString().trim();
      if (n.isNotEmpty) {
        duplicateNameCounts[n] = (duplicateNameCounts[n] ?? 0) + 1;
      }
    }

    final pathList = <String>[];
    final pathIds = <String>{};
    final selectedId = widget.selectedCategoryId.trim();
    if (selectedId.isNotEmpty && byId.containsKey(selectedId)) {
      String cur = selectedId;
      final seen = <String>{};
      while (cur.isNotEmpty && byId.containsKey(cur) && !seen.contains(cur)) {
        seen.add(cur);
        pathList.insert(0, cur);
        pathIds.add(cur);
        cur = (byId[cur]?['parent_id'] ?? '').toString().trim();
      }
    }

    final activeLevel1Id = pathList.isNotEmpty ? pathList.first : '';
    String subParentId = '';
    List<Map<String, dynamic>> subNodes = const [];
    String? subBackParentId;
    String subBackLabel = '';

    if (activeLevel1Id.isNotEmpty) {
      final selectedKids =
          childrenByParent[selectedId] ?? const <Map<String, dynamic>>[];
      if (selectedId != activeLevel1Id && selectedKids.isNotEmpty) {
        subParentId = selectedId;
        subNodes = selectedKids;
        final parentOfSelected =
            (byId[selectedId]?['parent_id'] ?? '').toString().trim();
        subBackParentId =
            (parentOfSelected.isNotEmpty && byId.containsKey(parentOfSelected))
                ? parentOfSelected
                : activeLevel1Id;
        subBackLabel =
            (byId[subBackParentId]?['name_ar'] ?? 'رجوع').toString().trim();
      } else if (pathList.length >= 2) {
        final parentOfSelected = pathList[pathList.length - 2];
        subParentId = parentOfSelected;
        subNodes = childrenByParent[parentOfSelected] ??
            const <Map<String, dynamic>>[];
        if (parentOfSelected != activeLevel1Id) {
          final grandParent =
              (byId[parentOfSelected]?['parent_id'] ?? '').toString().trim();
          subBackParentId =
              (grandParent.isNotEmpty && byId.containsKey(grandParent))
                  ? grandParent
                  : activeLevel1Id;
          subBackLabel =
              (byId[subBackParentId]?['name_ar'] ?? 'رجوع').toString().trim();
        }
      } else {
        subParentId = activeLevel1Id;
        subNodes =
            childrenByParent[activeLevel1Id] ?? const <Map<String, dynamic>>[];
      }
    }

    return _LinkedHierarchyData(
      level1Nodes: level1Nodes,
      childrenByParent: childrenByParent,
      byId: byId,
      pathIds: pathIds,
      activeLevel1Id: activeLevel1Id,
      subParentId: subParentId,
      subNodes: subNodes,
      subBackParentId: subBackParentId,
      subBackLabel: subBackLabel,
      duplicateNameCounts: duplicateNameCounts,
    );
  }

  String _formatLinkedNodeLabel(
      Map<String, dynamic> node, _LinkedHierarchyData hierarchy) {
    final name = (node['name_ar'] ?? '').toString().trim();
    final merchantName = (node['merchant_name'] ?? '').toString().trim();
    if (merchantName.isNotEmpty &&
        (hierarchy.duplicateNameCounts[name] ?? 0) > 1) {
      return '$name ($merchantName)';
    }
    return name;
  }

  Widget _buildCompactLinkedCategoriesStrip({
    required _LinkedHierarchyData hierarchy,
    required bool sticky,
  }) {
    final isAllActive = widget.selectedCategoryId.isEmpty;

    return SizedBox(
      height: 31,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        physics: const BouncingScrollPhysics(),
        padding: EdgeInsets.symmetric(horizontal: sticky ? 8 : 16),
        child: Row(
          children: [
            // All within active Main Category
            Padding(
              padding: const EdgeInsets.only(left: 6),
              child: InkWell(
                onTap: () => widget.onSelectCategory('', ''),
                borderRadius: BorderRadius.circular(999),
                child: Container(
                  height: 30,
                  padding: const EdgeInsets.symmetric(horizontal: 11),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: isAllActive ? const Color(0xFFA92224) : Colors.white,
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(
                      color: isAllActive
                          ? const Color(0xFFA92224)
                          : const Color(0xFFE2E8F0),
                    ),
                  ),
                  child: Text(
                    'الكل',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      color:
                          isAllActive ? Colors.white : const Color(0xFF334155),
                    ),
                  ),
                ),
              ),
            ),
            ...hierarchy.level1Nodes.map((node) {
              final id = (node['id'] ?? '').toString().trim();
              final label = _formatLinkedNodeLabel(node, hierarchy);
              final isSelected = widget.selectedCategoryId == id;
              final isInPath = hierarchy.pathIds.contains(id);
              final hasKids =
                  (hierarchy.childrenByParent[id] ?? const []).isNotEmpty;

              return Padding(
                padding: const EdgeInsets.only(left: 6),
                child: InkWell(
                  onTap: () {
                    if (isSelected) {
                      widget.onSelectCategory('', '');
                    } else {
                      widget.onSelectCategory(
                          id, (node['name_ar'] ?? '').toString().trim());
                    }
                  },
                  borderRadius: BorderRadius.circular(999),
                  child: Container(
                    height: 30,
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    decoration: BoxDecoration(
                      color: isInPath ? const Color(0xFFA92224) : Colors.white,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: isInPath
                            ? const Color(0xFFA92224)
                            : const Color(0xFFE2E8F0),
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 132),
                          child: Text(
                            label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              color: isInPath
                                  ? Colors.white
                                  : const Color(0xFF334155),
                            ),
                          ),
                        ),
                        if (hasKids) ...[
                          const SizedBox(width: 2),
                          Icon(
                            Icons.keyboard_arrow_down_rounded,
                            size: 14,
                            color: isInPath
                                ? Colors.white.withOpacity(0.92)
                                : const Color(0xFF94A3B8),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              );
            }),
          ],
        ),
      ),
    );
  }

  Widget _buildCompactSubcategoriesStrip({
    required _LinkedHierarchyData hierarchy,
    required bool sticky,
  }) {
    final parentNode = hierarchy.byId[hierarchy.subParentId];
    final parentName = (parentNode?['name_ar'] ?? '').toString().trim();
    final isAllSubsActive = widget.selectedCategoryId == hierarchy.subParentId;

    return SizedBox(
      height: 27,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        physics: const BouncingScrollPhysics(),
        padding: EdgeInsets.symmetric(horizontal: sticky ? 8 : 16),
        child: Row(
          children: [
            if (hierarchy.subBackParentId != null)
              Padding(
                padding: const EdgeInsets.only(left: 5),
                child: InkWell(
                  onTap: () => widget.onSelectCategory(
                    hierarchy.subBackParentId!,
                    hierarchy.subBackLabel,
                  ),
                  borderRadius: BorderRadius.circular(999),
                  child: Container(
                    height: 26,
                    padding: const EdgeInsets.symmetric(horizontal: 9),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFEF2F2),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: const Color(0xFFFECACA)),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.arrow_forward_rounded,
                            size: 12, color: Color(0xFFA92224)),
                        const SizedBox(width: 3),
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 92),
                          child: Text(
                            hierarchy.subBackLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w800,
                              color: Color(0xFFA92224),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              )
            else
              Padding(
                padding: const EdgeInsets.only(left: 5),
                child: InkWell(
                  onTap: () => widget.onSelectCategory(
                      hierarchy.subParentId, parentName),
                  borderRadius: BorderRadius.circular(999),
                  child: Container(
                    height: 26,
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: isAllSubsActive
                          ? const Color(0xFF1E293B)
                          : const Color(0xFFF8FAFC),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: isAllSubsActive
                            ? const Color(0xFF1E293B)
                            : const Color(0xFFE2E8F0),
                      ),
                    ),
                    child: Text(
                      'الكل',
                      style: TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w800,
                        color: isAllSubsActive
                            ? Colors.white
                            : const Color(0xFF475569),
                      ),
                    ),
                  ),
                ),
              ),
            ...hierarchy.subNodes.map((node) {
              final id = (node['id'] ?? '').toString().trim();
              final name = (node['name_ar'] ?? '').toString().trim();
              final isSelected = widget.selectedCategoryId == id;
              final hasKids =
                  (hierarchy.childrenByParent[id] ?? const []).isNotEmpty;

              return Padding(
                padding: const EdgeInsets.only(left: 5),
                child: InkWell(
                  onTap: () {
                    if (isSelected) {
                      widget.onSelectCategory(
                          hierarchy.subParentId, parentName);
                    } else {
                      widget.onSelectCategory(id, name);
                    }
                  },
                  borderRadius: BorderRadius.circular(999),
                  child: Container(
                    height: 26,
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    decoration: BoxDecoration(
                      color: isSelected
                          ? const Color(0xFF1E293B)
                          : const Color(0xFFF8FAFC),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: isSelected
                            ? const Color(0xFF1E293B)
                            : const Color(0xFFE2E8F0),
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 120),
                          child: Text(
                            name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: isSelected
                                  ? FontWeight.w800
                                  : FontWeight.w700,
                              color: isSelected
                                  ? Colors.white
                                  : const Color(0xFF475569),
                            ),
                          ),
                        ),
                        if (hasKids) ...[
                          const SizedBox(width: 2),
                          Icon(
                            Icons.chevron_left_rounded,
                            size: 13,
                            color: isSelected
                                ? Colors.white.withOpacity(0.9)
                                : const Color(0xFF94A3B8),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              );
            }),
          ],
        ),
      ),
    );
  }

  Widget _buildCategoriesBlock({
    required bool sticky,
    required _LinkedHierarchyData hierarchy,
  }) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _buildCategoriesSibha(),
        if (hierarchy.hasLevel1) ...[
          const SizedBox(height: 6),
          _buildCompactLinkedCategoriesStrip(
              hierarchy: hierarchy, sticky: sticky),
        ],
        if (hierarchy.hasSubs) ...[
          const SizedBox(height: 5),
          _buildCompactSubcategoriesStrip(hierarchy: hierarchy, sticky: sticky),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final topPadding = media.padding.top;
    final bottomSafe = media.padding.bottom;
    final screenWidth = media.size.width;

    final zones = ((widget.bootstrap['zones'] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final pendingRatings =
        ((widget.bootstrap['pending_ratings'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
    final linkedHierarchy = _resolveLinkedHierarchy();
    final categoriesBlockHeight = 80.0 +
        (linkedHierarchy.hasLevel1 ? 37.0 : 0.0) +
        (linkedHierarchy.hasSubs ? 32.0 : 0.0);
    // Keep the pinned categories block (sibha + main-category rows +
    // subcategory rows) glued under the search bar after every rebuild,
    // e.g. when the rows appear while already scrolled down.
    WidgetsBinding.instance
        .addPostFrameCallback((_) => _updateCategoriesPinnedState());

    return Container(
      color: const Color(0xFFF7F7F8),
      child: Stack(
        key: _homeStackKey,
        children: [
          RefreshIndicator(
            color: const Color(0xFFA92224),
            edgeOffset: topPadding + 16,
            onRefresh: () => _fetchStorefront(reset: true),
            child: NotificationListener<ScrollMetricsNotification>(
              onNotification: (notification) {
                if (notification.metrics.axis == Axis.vertical) {
                  WidgetsBinding.instance.addPostFrameCallback(
                      (_) => _updateCategoriesPinnedState());
                }
                return false;
              },
              child: CustomScrollView(
                controller: _scrollCtrl,
                physics: const AlwaysScrollableScrollPhysics(),
                slivers: [
                  // 1. Immersive Full-Bleed Auto-Fading Hero Banner with Floating Header & 82% Oval Search Bar
                  SliverToBoxAdapter(
                    child: _buildImmersiveHeroHeader(context, zones),
                  ),

                  // 2. Pending Captain Ratings Banner (Preserved from Mobile App)
                  if (pendingRatings.isNotEmpty)
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                        child: Container(
                          padding: const EdgeInsets.all(13),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFFFBEB),
                            borderRadius: BorderRadius.circular(18),
                            border: Border.all(color: const Color(0xFFF5A623)),
                          ),
                          child: Row(
                            children: [
                              const Icon(Icons.star_rounded,
                                  color: Color(0xFFD97706), size: 26),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Text(
                                      'قيّم الطيار بعد آخر طلب',
                                      style: TextStyle(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w900,
                                        color: Color(0xFF86191B),
                                      ),
                                    ),
                                    Text(
                                      'الطيار ${pendingRatings.first['captain_name'] ?? ''} · ${pendingRatings.first['ref_number'] ?? ''}',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                          fontSize: 11.5,
                                          color: Color(0xFF78350F)),
                                    ),
                                  ],
                                ),
                              ),
                              ElevatedButton(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFFA92224),
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 12, vertical: 6),
                                  minimumSize: Size.zero,
                                ),
                                onPressed: () =>
                                    widget.onRateCaptain(pendingRatings.first),
                                child: const Text('تقييم',
                                    style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w800)),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                  // 3. Services Horizontal Swipeable Cards Directly Below Hero
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: _buildServicesStrip(),
                    ),
                  ),

                  // 4. Categories Horizontal Scrollable Strip + Compact Linked & Sub-Category Strips (pins right under floating Search Bar on scroll)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: SizedBox(
                        key: _categoriesSlotKey,
                        height: categoriesBlockHeight,
                      ),
                    ),
                  ),

                  // 6. Compact spacing before Products Grid
                  const SliverToBoxAdapter(child: SizedBox(height: 10)),

                  // 7. Products 2-Column Grid with 16px Gap
                  if (_loading && _products.isEmpty)
                    const SliverToBoxAdapter(
                      child: Padding(
                        padding: EdgeInsets.symmetric(vertical: 54),
                        child: Center(
                            child: CircularProgressIndicator(
                                color: Color(0xFFA92224))),
                      ),
                    )
                  else if (_error != null && _products.isEmpty)
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Center(
                          child: Column(
                            children: [
                              const Icon(Icons.cloud_off_rounded,
                                  size: 42, color: Color(0xFFA92224)),
                              const SizedBox(height: 8),
                              Text(_error!,
                                  textAlign: TextAlign.center,
                                  style: const TextStyle(fontSize: 13)),
                              const SizedBox(height: 12),
                              ElevatedButton(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFFA92224),
                                  foregroundColor: Colors.white,
                                ),
                                onPressed: () => _fetchStorefront(reset: true),
                                child: const Text('إعادة المحاولة'),
                              ),
                            ],
                          ),
                        ),
                      ),
                    )
                  else if (_products.isEmpty)
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 24, vertical: 38),
                        child: Column(
                          children: [
                            Container(
                              width: 64,
                              height: 64,
                              decoration: BoxDecoration(
                                color: const Color(0xFFFEF2F2),
                                borderRadius: BorderRadius.circular(18),
                              ),
                              child: const Icon(Icons.inventory_2_outlined,
                                  size: 32, color: Color(0xFFA92224)),
                            ),
                            const SizedBox(height: 10),
                            const Text(
                              'لا توجد منتجات في هذا التصنيف حاليًا',
                              style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w900,
                                  color: Color(0xFF0F172A)),
                            ),
                            const SizedBox(height: 10),
                            ElevatedButton(
                              style: ElevatedButton.styleFrom(
                                backgroundColor: const Color(0xFFA92224),
                                foregroundColor: Colors.white,
                              ),
                              onPressed: widget.onClearAllFilters,
                              child: const Text('عرض كل المنتجات'),
                            ),
                          ],
                        ),
                      ),
                    )
                  else
                    SliverPadding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      sliver: SliverGrid(
                        gridDelegate:
                            const SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: 2,
                          crossAxisSpacing: 16,
                          mainAxisSpacing: 16,
                          childAspectRatio: 0.57,
                        ),
                        delegate: SliverChildBuilderDelegate(
                          (ctx, idx) {
                            final prod = _products[idx];
                            final pid = (prod['id'] ?? '').toString();
                            return StorefrontProductCardWidget(
                              product: prod,
                              cartQty: getCartProductTotalQty(widget.cart, pid),
                              onTapDetails: () => _openProductPager(idx),
                              onAdd: () => widget.onAddProduct(prod, 1),
                              onDecrement: () => widget.onAddProduct(prod, -1),
                            );
                          },
                          childCount: _products.length,
                        ),
                      ),
                    ),

                  // 8. Load More + Generous Scroll Space so products scroll cleanly behind Floating Bottom Dock
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(
                        16,
                        20,
                        16,
                        bottomSafe + 124,
                      ),
                      child: _loadingMore
                          ? const Center(
                              child: Padding(
                                padding: EdgeInsets.all(10),
                                child: CircularProgressIndicator(
                                    strokeWidth: 2.5, color: Color(0xFFA92224)),
                              ),
                            )
                          : (_hasMore && !_switchingProducts && !_loading)
                              ? Center(
                                  child: OutlinedButton.icon(
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: const Color(0xFFA92224),
                                      side: const BorderSide(
                                          color: Color(0xFFA92224)),
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 24, vertical: 11),
                                      shape: RoundedRectangleBorder(
                                          borderRadius:
                                              BorderRadius.circular(16)),
                                    ),
                                    onPressed: () =>
                                        _fetchStorefront(reset: false),
                                    icon: const Icon(Icons.expand_more_rounded),
                                    label: const Text('عرض المزيد من المنتجات',
                                        style: TextStyle(
                                            fontWeight: FontWeight.w800)),
                                  ),
                                )
                              : const SizedBox.shrink(),
                    ),
                  ),
                ],
              ),
            ),
          ),

          // Pinned categories block: sibha + subcategory rows (أطعمة معلبة
          // وآيس كريم والأجبان... وتحتها أسماك معلبة وتونة...) fixed at
          // the top right below the search bar; only products scroll
          // underneath (أنس 2026-12-25).
          ValueListenableBuilder<double?>(
            valueListenable: _categoriesOverlayTop,
            builder: (context, overlayTop, child) {
              if (overlayTop == null) return const SizedBox.shrink();
              return Positioned(
                top: overlayTop,
                left: 0,
                right: 0,
                child: child!,
              );
            },
            child: _buildCategoriesBlock(
              sticky: true,
              hierarchy: linkedHierarchy,
            ),
          ),

          // Small switching chip: old products stay visible underneath,
          // no empty loading screen while the new category loads.
          if (_switchingProducts)
            Positioned(
              top: topPadding + 70 + categoriesBlockHeight,
              left: 0,
              right: 0,
              child: Center(
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(999),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withOpacity(0.16),
                        blurRadius: 14,
                        offset: const Offset(0, 4),
                      ),
                    ],
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.4,
                          color: Color(0xFFA92224),
                        ),
                      ),
                      SizedBox(width: 8),
                      Text(
                        'جاري تحميل القسم...',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: Color(0xFF334155),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),

          // Single Truly Floating 82% Oval Search Bar hovering independently over Hero & gliding smoothly to top-pinned on scroll
          Positioned(
            top: ((topPadding + 72.0) - _scrollOffset)
                .clamp(topPadding + 10.0, topPadding + 72.0)
                .toDouble(),
            left: 0,
            right: 0,
            child: Center(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(999),
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
                  child: _buildOvalSearchPill(
                    screenWidth: screenWidth,
                    sticky: _scrollOffset > 54.0,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _LinkedHierarchyData {
  final List<Map<String, dynamic>> level1Nodes;
  final Map<String, List<Map<String, dynamic>>> childrenByParent;
  final Map<String, Map<String, dynamic>> byId;
  final Set<String> pathIds;
  final String activeLevel1Id;
  final String subParentId;
  final List<Map<String, dynamic>> subNodes;
  final String? subBackParentId;
  final String subBackLabel;
  final Map<String, int> duplicateNameCounts;

  const _LinkedHierarchyData({
    required this.level1Nodes,
    required this.childrenByParent,
    required this.byId,
    required this.pathIds,
    required this.activeLevel1Id,
    required this.subParentId,
    required this.subNodes,
    required this.subBackParentId,
    required this.subBackLabel,
    required this.duplicateNameCounts,
  });

  const _LinkedHierarchyData.empty()
      : level1Nodes = const [],
        childrenByParent = const {},
        byId = const {},
        pathIds = const {},
        activeLevel1Id = '',
        subParentId = '',
        subNodes = const [],
        subBackParentId = null,
        subBackLabel = '',
        duplicateNameCounts = const {};

  bool get hasLevel1 => level1Nodes.isNotEmpty;
  bool get hasSubs => subNodes.isNotEmpty;
}
