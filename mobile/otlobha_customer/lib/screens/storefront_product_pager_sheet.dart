import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/api_client.dart';
import '../core/cart_addons_helper.dart';

class _ProductCardSavedState {
  int qty;
  String selectedStoreProductId;
  String activeImage;
  String selectedGiftId;
  Set<String> bundleSelectedIds;
  List<String> selectedAddonKeys;

  _ProductCardSavedState({
    this.qty = 1,
    this.selectedStoreProductId = '',
    this.activeImage = '',
    this.selectedGiftId = '',
    Set<String>? bundleSelectedIds,
    List<String>? selectedAddonKeys,
  })  : bundleSelectedIds = bundleSelectedIds ?? <String>{},
        selectedAddonKeys = selectedAddonKeys ?? <String>[];
}

/// Opens the native Horizontal Swipe Product Navigation modal pager (PageView with peeking adjacent cards)
/// over a dimmed backdrop, preserving the caller's exact scroll position when dismissed.
Future<void> showStorefrontProductPager({
  required BuildContext context,
  required OtlobhaCustomerApi api,
  required List<Map<String, dynamic>> products,
  required int initialIndex,
  required int Function() getCartCount,
  required void Function(Map<String, dynamic> product, int quantity) onAddToCart,
  required VoidCallback onOpenCart,
  required void Function(String brand) onSelectBrand,
  required void Function(String merchantId, String merchantName) onSelectStore,
  Future<List<Map<String, dynamic>>> Function()? onLoadMore,
}) async {
  if (products.isEmpty) return;
  final safeInitial = initialIndex.clamp(0, products.length - 1);

  await showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'إغلاق تفاصيل المنتج',
    barrierColor: const Color(0x990F172A),
    transitionDuration: const Duration(milliseconds: 240),
    pageBuilder: (dialogCtx, _, __) {
      return _StorefrontProductPagerOverlay(
        api: api,
        initialProducts: List<Map<String, dynamic>>.from(products),
        initialIndex: safeInitial,
        getCartCount: getCartCount,
        onAddToCart: onAddToCart,
        onOpenCart: onOpenCart,
        onSelectBrand: onSelectBrand,
        onSelectStore: onSelectStore,
        onLoadMore: onLoadMore,
      );
    },
    transitionBuilder: (ctx, anim, __, child) {
      final curved = CurvedAnimation(parent: anim, curve: Curves.easeOutCubic);
      return FadeTransition(
        opacity: curved,
        child: SlideTransition(
          position: Tween<Offset>(
            begin: const Offset(0, 0.06),
            end: Offset.zero,
          ).animate(curved),
          child: child,
        ),
      );
    },
  );
}

class _StorefrontProductPagerOverlay extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final List<Map<String, dynamic>> initialProducts;
  final int initialIndex;
  final int Function() getCartCount;
  final void Function(Map<String, dynamic> product, int quantity) onAddToCart;
  final VoidCallback onOpenCart;
  final void Function(String brand) onSelectBrand;
  final void Function(String merchantId, String merchantName) onSelectStore;
  final Future<List<Map<String, dynamic>>> Function()? onLoadMore;

  const _StorefrontProductPagerOverlay({
    required this.api,
    required this.initialProducts,
    required this.initialIndex,
    required this.getCartCount,
    required this.onAddToCart,
    required this.onOpenCart,
    required this.onSelectBrand,
    required this.onSelectStore,
    this.onLoadMore,
  });

  @override
  State<_StorefrontProductPagerOverlay> createState() => _StorefrontProductPagerOverlayState();
}

class _StorefrontProductPagerOverlayState extends State<_StorefrontProductPagerOverlay> {
  static const String _favPrefKey = 'otlobha_favorite_products_v1';
  static final Map<String, Map<String, dynamic>> _sessionDetailsCache = {};

  late final PageController _pageController;
  late List<Map<String, dynamic>> _products;
  late int _currentIndex;

  final Map<String, Map<String, dynamic>> _detailsMap = {};
  final Set<String> _loadingIds = {};
  final Map<String, String?> _errorMap = {};
  final Map<String, _ProductCardSavedState> _savedStates = {};
  Set<String> _favorites = {};
  bool _loadingMore = false;
  int _liveCartCount = 0;

  @override
  void initState() {
    super.initState();
    _products = List<Map<String, dynamic>>.from(widget.initialProducts);
    _currentIndex = widget.initialIndex.clamp(0, _products.length - 1);
    _liveCartCount = widget.getCartCount();
    _pageController = PageController(
      initialPage: _currentIndex,
      viewportFraction: 0.87,
    );
    _loadFavorites();
    _prefetchWindow(_currentIndex);
  }

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  Future<void> _loadFavorites() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_favPrefKey);
      if (raw != null && raw.isNotEmpty) {
        final decoded = jsonDecode(raw);
        if (decoded is List && mounted) {
          setState(() {
            _favorites = decoded.map((e) => e.toString()).toSet();
          });
        }
      }
    } catch (_) {}
  }

  Future<void> _toggleFavorite(String productId) async {
    final existed = _favorites.contains(productId);
    setState(() {
      if (existed) {
        _favorites.remove(productId);
      } else {
        _favorites.add(productId);
      }
    });
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_favPrefKey, jsonEncode(_favorites.toList()));
    } catch (_) {}
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        duration: const Duration(milliseconds: 1400),
        content: Text(existed ? 'تمت إزالة المنتج من المفضلة' : 'تمت إضافة المنتج إلى المفضلة ❤️'),
      ),
    );
  }

  void _prefetchWindow(int index) {
    final indices = [index, index + 1, index - 1];
    for (final idx in indices) {
      if (idx >= 0 && idx < _products.length) {
        final id = _products[idx]['id']?.toString() ?? '';
        if (id.isNotEmpty) {
          _fetchDetails(id);
        }
      }
    }

    if (widget.onLoadMore != null && !_loadingMore && index >= _products.length - 3) {
      _triggerLoadMore();
    }
  }

  Future<void> _triggerLoadMore() async {
    if (_loadingMore || widget.onLoadMore == null) return;
    _loadingMore = true;
    try {
      final more = await widget.onLoadMore!();
      if (!mounted || more.isEmpty) return;
      final existingIds = _products.map((e) => e['id']?.toString()).toSet();
      final additions = more.where((m) => existingIds.add(m['id']?.toString())).toList();
      if (additions.isNotEmpty) {
        setState(() {
          _products.addAll(additions);
        });
      }
    } catch (_) {
    } finally {
      _loadingMore = false;
    }
  }

  Future<void> _fetchDetails(String productId) async {
    if (_sessionDetailsCache.containsKey(productId)) {
      if (!_detailsMap.containsKey(productId) && mounted) {
        setState(() {
          _detailsMap[productId] = _sessionDetailsCache[productId]!;
        });
      }
      return;
    }
    if (_loadingIds.contains(productId)) return;

    _loadingIds.add(productId);
    if (mounted) {
      setState(() {
        _errorMap.remove(productId);
      });
    }
    try {
      final data = await widget.api.getStorefrontProductDetails(productId);
      _sessionDetailsCache[productId] = data;
      if (mounted) {
        setState(() {
          _detailsMap[productId] = data;
          _loadingIds.remove(productId);
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loadingIds.remove(productId);
          _errorMap[productId] = e.toString().replaceFirst('Exception: ', '');
        });
      }
    }
  }

  void _jumpOrAppendProduct(Map<String, dynamic> targetProduct) {
    final targetId = targetProduct['id']?.toString() ?? '';
    if (targetId.isEmpty) return;
    final existingIdx = _products.indexWhere((p) => p['id']?.toString() == targetId);
    if (existingIdx >= 0) {
      _pageController.animateToPage(
        existingIdx,
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeOutCubic,
      );
      return;
    }
    final insertIdx = (_currentIndex + 1).clamp(0, _products.length);
    setState(() {
      _products.insert(insertIdx, Map<String, dynamic>.from(targetProduct));
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_pageController.hasClients) {
        _pageController.animateToPage(
          insertIdx,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOutCubic,
        );
      }
    });
  }

  Future<void> _openAdminEditProduct(String targetProductId, String cardProductId) async {
    if (!widget.api.canAdminEditProducts) return;
    final updated = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _AdminProductEditBottomSheet(
        api: widget.api,
        productId: targetProductId,
      ),
    );
    if (updated == null || !mounted) return;

    _sessionDetailsCache.remove(targetProductId);
    _sessionDetailsCache.remove(cardProductId);

    final freshDetails = updated['details'] is Map
        ? Map<String, dynamic>.from(updated['details'] as Map)
        : null;
    final updatedProduct = updated['product'] is Map
        ? Map<String, dynamic>.from(updated['product'] as Map)
        : null;

    setState(() {
      if (freshDetails != null) {
        _sessionDetailsCache[targetProductId] = freshDetails;
        _detailsMap[targetProductId] = freshDetails;
        if (cardProductId == targetProductId) {
          _savedStates[cardProductId]?.activeImage =
              OtlobhaCustomerApi.resolveMediaUrl((freshDetails['product'] as Map?)?['image_url']);
        }
      }
      if (updatedProduct != null) {
        for (int i = 0; i < _products.length; i++) {
          if (_products[i]['id']?.toString() == targetProductId) {
            final basePrice = updatedProduct['base_price'];
            final salePrice = updatedProduct['sale_price'];
            final baseNum = basePrice is num ? basePrice.toDouble() : double.tryParse('$basePrice') ?? 0;
            final saleNum = salePrice is num ? salePrice.toDouble() : double.tryParse('$salePrice');
            final effPrice = (saleNum != null && saleNum > 0 && saleNum < baseNum) ? saleNum : baseNum;
            _products[i] = {
              ..._products[i],
              'name_ar': updatedProduct['name_ar'] ?? _products[i]['name_ar'],
              'name_en': updatedProduct['name_en'] ?? _products[i]['name_en'],
              'brand': updatedProduct['brand'] ?? _products[i]['brand'],
              'size_label': updatedProduct['size_label'] ?? _products[i]['size_label'],
              'image_url': updatedProduct['image_url'] ?? _products[i]['image_url'],
              'base_price': baseNum,
              'sale_price': saleNum,
              'effective_price': effPrice,
              'is_available': updatedProduct['is_available'] ?? _products[i]['is_available'],
            };
          }
        }
      }
    });

    if (cardProductId != targetProductId) {
      await _fetchDetails(cardProductId);
    } else if (freshDetails == null) {
      await _fetchDetails(targetProductId);
    }
  }

  void _openZoomLightbox(String imageUrl, String title) {
    showDialog<void>(
      context: context,
      barrierColor: Colors.black87,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: Scaffold(
          backgroundColor: Colors.transparent,
          body: Stack(
            children: [
              GestureDetector(
                onTap: () => Navigator.of(ctx).pop(),
                child: Container(color: Colors.transparent),
              ),
              Center(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: InteractiveViewer(
                    minScale: 1,
                    maxScale: 4,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(20),
                      child: Container(
                        color: Colors.white,
                        padding: const EdgeInsets.all(14),
                        child: Image.network(imageUrl, fit: BoxFit.contain),
                      ),
                    ),
                  ),
                ),
              ),
              Positioned(
                top: 44,
                left: 16,
                child: IconButton(
                  style: IconButton.styleFrom(
                    backgroundColor: Colors.white24,
                    foregroundColor: Colors.white,
                  ),
                  onPressed: () => Navigator.of(ctx).pop(),
                  icon: const Icon(Icons.close, size: 26),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final total = _products.length;
    const maxDots = 7;
    final halfDots = maxDots ~/ 2;
    int dotStart = (_currentIndex - halfDots).clamp(0, total > 0 ? total - 1 : 0);
    final dotEnd = (dotStart + maxDots - 1).clamp(0, total > 0 ? total - 1 : 0);
    dotStart = (dotEnd - maxDots + 1).clamp(0, total > 0 ? total - 1 : 0);

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Material(
        type: MaterialType.transparency,
        child: SafeArea(
          child: Column(
            children: [
              // Compact Top Pager Position & Swipe Cue Bar
              if (total > 1)
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 8, 22, 8),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                    decoration: BoxDecoration(
                      color: const Color(0x990F172A),
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: Colors.white24),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          '${_currentIndex + 1} / $total',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            for (int d = dotStart; d <= dotEnd; d++)
                              AnimatedContainer(
                                duration: const Duration(milliseconds: 200),
                                margin: const EdgeInsets.symmetric(horizontal: 2.5),
                                height: 6,
                                width: d == _currentIndex ? 18 : 6,
                                decoration: BoxDecoration(
                                  color: d == _currentIndex
                                      ? const Color(0xFFF5A623)
                                      : Colors.white38,
                                  borderRadius: BorderRadius.circular(6),
                                ),
                              ),
                          ],
                        ),
                        const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.chevron_right, size: 14, color: Color(0xFFF5A623)),
                            Text(
                              'اسحب للتنقل',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 10.5,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            Icon(Icons.chevron_left, size: 14, color: Color(0xFFF5A623)),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),

              // Native Horizontal Swipe PageView with Peeking Adjacent Rounded Cards
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: PageView.builder(
                    controller: _pageController,
                    physics: const BouncingScrollPhysics(),
                    itemCount: total,
                    onPageChanged: (idx) {
                      setState(() => _currentIndex = idx);
                      _prefetchWindow(idx);
                    },
                    itemBuilder: (ctx, index) {
                      final preview = _products[index];
                      final pid = preview['id']?.toString() ?? '';
                      final details = _detailsMap[pid] ?? _sessionDetailsCache[pid];
                      final isLoading = _loadingIds.contains(pid);
                      final error = _errorMap[pid];
                      final saved = _savedStates.putIfAbsent(
                        pid,
                        () => _ProductCardSavedState(
                          activeImage: OtlobhaCustomerApi.resolveMediaUrl(preview['image_url']),
                        ),
                      );

                      return AnimatedBuilder(
                        animation: _pageController,
                        builder: (context, child) {
                          double dist = (index - _currentIndex).abs().toDouble();
                          if (_pageController.hasClients &&
                              _pageController.position.hasContentDimensions) {
                            final currentPage = _pageController.page ?? _currentIndex.toDouble();
                            dist = (index - currentPage).abs().clamp(0.0, 1.5);
                          }
                          final scale = 1.0 - (dist.clamp(0.0, 1.0) * 0.055);
                          final opacity = 1.0 - (dist.clamp(0.0, 1.0) * 0.14);

                          return Transform.scale(
                            scale: scale,
                            child: Opacity(
                              opacity: opacity,
                              child: Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 6),
                                child: child,
                              ),
                            ),
                          );
                        },
                        child: _ProductDetailPageCard(
                          key: ValueKey('pager_card_$pid'),
                          api: widget.api,
                          productId: pid,
                          preview: preview,
                          details: details,
                          isLoading: isLoading,
                          error: error,
                          isActive: index == _currentIndex,
                          isFavorite: _favorites.contains(pid),
                          cartCount: _liveCartCount,
                          savedState: saved,
                          onSelectPeekingCard: () {
                            _pageController.animateToPage(
                              index,
                              duration: const Duration(milliseconds: 280),
                              curve: Curves.easeOutCubic,
                            );
                          },
                          onClose: () => Navigator.of(context).pop(),
                          onOpenCart: () {
                            Navigator.of(context).pop();
                            widget.onOpenCart();
                          },
                          onToggleFavorite: () => _toggleFavorite(pid),
                          onZoomImage: _openZoomLightbox,
                          onOpenRelatedProduct: _jumpOrAppendProduct,
                          onSelectBrand: (brand) {
                            Navigator.of(context).pop();
                            widget.onSelectBrand(brand);
                          },
                          onSelectStore: (merchantId, merchantName) {
                            Navigator.of(context).pop();
                            widget.onSelectStore(merchantId, merchantName);
                          },
                          onAddToCart: (productPayload, quantity) {
                            widget.onAddToCart(productPayload, quantity);
                            setState(() {
                              _liveCartCount = widget.getCartCount();
                            });
                          },
                          canAdminEdit: widget.api.canAdminEditProducts,
                          onAdminEditProduct: widget.api.canAdminEditProducts
                              ? (targetId) => _openAdminEditProduct(targetId, pid)
                              : null,
                        ),
                      );
                    },
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ProductDetailPageCard extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String productId;
  final Map<String, dynamic> preview;
  final Map<String, dynamic>? details;
  final bool isLoading;
  final String? error;
  final bool isActive;
  final bool isFavorite;
  final int cartCount;
  final _ProductCardSavedState savedState;
  final VoidCallback onSelectPeekingCard;
  final VoidCallback onClose;
  final VoidCallback onOpenCart;
  final VoidCallback onToggleFavorite;
  final void Function(String imageUrl, String title) onZoomImage;
  final void Function(Map<String, dynamic> product) onOpenRelatedProduct;
  final void Function(String brand) onSelectBrand;
  final void Function(String merchantId, String merchantName) onSelectStore;
  final void Function(Map<String, dynamic> product, int quantity) onAddToCart;
  final bool canAdminEdit;
  final void Function(String productId)? onAdminEditProduct;

  const _ProductDetailPageCard({
    super.key,
    required this.api,
    required this.productId,
    required this.preview,
    required this.details,
    required this.isLoading,
    required this.error,
    required this.isActive,
    required this.isFavorite,
    required this.cartCount,
    required this.savedState,
    required this.onSelectPeekingCard,
    required this.onClose,
    required this.onOpenCart,
    required this.onToggleFavorite,
    required this.onZoomImage,
    required this.onOpenRelatedProduct,
    required this.onSelectBrand,
    required this.onSelectStore,
    required this.onAddToCart,
    this.canAdminEdit = false,
    this.onAdminEditProduct,
  });

  @override
  State<_ProductDetailPageCard> createState() => _ProductDetailPageCardState();
}

class _ProductDetailPageCardState extends State<_ProductDetailPageCard> {
  bool _justAdded = false;
  bool _hydratedDefaults = false;

  @override
  void initState() {
    super.initState();
    _syncDefaultsFromDetails();
  }

  @override
  void didUpdateWidget(covariant _ProductDetailPageCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.details != widget.details) {
      _syncDefaultsFromDetails();
    }
  }

  double _toDouble(dynamic v) {
    if (v is num) return v.toDouble();
    return double.tryParse((v ?? '').toString()) ?? 0;
  }

  String _formatPrice(double value) {
    if (value == value.roundToDouble()) return value.toInt().toString();
    return value.toStringAsFixed(2);
  }

  bool _isStoreOpenFlag(dynamic v) => !(v == false || v == 0 || v == '0' || v == 'false');

  List<Map<String, dynamic>> _extractList(dynamic raw) {
    if (raw is! List) return const [];
    return raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  void _syncDefaultsFromDetails() {
    final details = widget.details;
    if (details == null || _hydratedDefaults) return;
    _hydratedDefaults = true;

    final prod = details['product'] is Map
        ? Map<String, dynamic>.from(details['product'] as Map)
        : widget.preview;
    final comp = details['comparison'] is Map
        ? Map<String, dynamic>.from(details['comparison'] as Map)
        : <String, dynamic>{};
    final availStores = _extractList(comp['available_stores']);
    final deals = _extractList(details['deals']);

    if (widget.savedState.activeImage.isEmpty) {
      final firstImg = OtlobhaCustomerApi.resolveMediaUrl(prod['image_url']);
      if (firstImg.isNotEmpty) {
        widget.savedState.activeImage = firstImg;
      }
    }
    if (widget.savedState.selectedStoreProductId.isEmpty && availStores.isNotEmpty) {
      final openStore = availStores.firstWhere(
        (s) => !s.containsKey('merchant_is_open') || _isStoreOpenFlag(s['merchant_is_open']),
        orElse: () => availStores.first,
      );
      widget.savedState.selectedStoreProductId = openStore['product_id']?.toString() ?? '';
    }
    if (widget.savedState.selectedGiftId.isEmpty) {
      for (final d in deals) {
        final gifts = _extractList(d['gift_products']);
        if (gifts.isNotEmpty) {
          widget.savedState.selectedGiftId = gifts.first['id']?.toString() ?? '';
          break;
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final details = widget.details;
    final product = details != null && details['product'] is Map
        ? Map<String, dynamic>.from(details['product'] as Map)
        : widget.preview;
    final comparison = details != null && details['comparison'] is Map
        ? Map<String, dynamic>.from(details['comparison'] as Map)
        : <String, dynamic>{};
    final availableStores = _extractList(comparison['available_stores']);
    final unavailableStores = _extractList(comparison['unavailable_stores']);
    final deals = _extractList(details?['deals']);
    final attributes = _extractList(details?['attributes']);
    final cheaperAlts = _extractList(details?['cheaper_alternatives']);
    final sameBrandProds = _extractList(details?['same_brand_products']);
    final compProds = _extractList(details?['complementary_products']);

    Map<String, dynamic>? selectedStore;
    for (final st in availableStores) {
      if (st['product_id']?.toString() == widget.savedState.selectedStoreProductId) {
        selectedStore = st;
        break;
      }
    }
    selectedStore ??= availableStores.isNotEmpty ? availableStores.first : null;

    final displayName = (product['name_ar'] ?? widget.preview['name_ar'] ?? 'منتج في اطلبها').toString();
    final displayBrand = (product['brand'] ?? widget.preview['brand'] ?? '').toString().trim();
    final displaySize = (product['size_label'] ?? widget.preview['size_label'] ?? '').toString().trim();
    final gallery = ((product['images'] as List?) ?? [])
        .map((e) => OtlobhaCustomerApi.resolveMediaUrl(e))
        .where((e) => e.isNotEmpty)
        .toList();
    final displayImage = widget.savedState.activeImage.isNotEmpty
        ? widget.savedState.activeImage
        : OtlobhaCustomerApi.resolveMediaUrl(product['image_url'] ?? widget.preview['image_url']);

    final activeEffectivePrice = selectedStore != null
        ? _toDouble(selectedStore['effective_price'])
        : _toDouble(product['effective_price'] ?? product['sale_price'] ?? product['base_price']);
    final activeBasePrice = selectedStore != null
        ? _toDouble(selectedStore['base_price'])
        : _toDouble(product['base_price'] ?? activeEffectivePrice);
    final activeMerchantName = selectedStore != null
        ? (selectedStore['merchant_name'] ?? '').toString()
        : (product['merchant_name'] ?? widget.preview['merchant_name'] ?? '').toString();
    final activeMerchantId = selectedStore != null
        ? (selectedStore['merchant_id'] ?? '').toString()
        : (product['merchant_id'] ?? widget.preview['merchant_id'] ?? '').toString();
    final activeListingId = selectedStore != null
        ? (selectedStore['product_id'] ?? widget.productId).toString()
        : (product['id'] ?? widget.productId).toString();
    final activeAvailable = selectedStore != null
        ? (selectedStore['is_available'] == true || selectedStore['is_available'] == 1)
        : (product['is_available'] == null ||
            product['is_available'] == true ||
            product['is_available'] == 1);
    final activeStoreOpen = selectedStore != null
        ? (!selectedStore.containsKey('merchant_is_open') || _isStoreOpenFlag(selectedStore['merchant_is_open']))
        : (!product.containsKey('merchant_is_open') || _isStoreOpenFlag(product['merchant_is_open']));
    final canAddToCart = activeAvailable && activeStoreOpen;

    final hasDiscount = activeBasePrice > activeEffectivePrice && activeBasePrice > 0;
    final discountPct = hasDiscount
        ? (((activeBasePrice - activeEffectivePrice) / activeBasePrice) * 100).round()
        : ((product['discount_percent'] as num?)?.toInt() ?? 0);
    final availableAddons = extractProductAddons(product, fallbackPreview: widget.preview);
    final selectedAddonKeySet = widget.savedState.selectedAddonKeys.map(normalizeAddonLabelKey).toSet();
    final selectedAddons = availableAddons
        .where((a) => selectedAddonKeySet.contains(
              normalizeAddonLabelKey((a['label'] ?? a['name_ar'] ?? '').toString()),
            ))
        .toList();
    final addonsTotal = computeAddonsTotal(selectedAddons);
    final unitWithAddons = double.parse((activeEffectivePrice + addonsTotal).toStringAsFixed(2));
    final unitBaseWithAddons = double.parse((activeBasePrice + addonsTotal).toStringAsFixed(2));
    final qty = widget.savedState.qty;
    final totalLinePrice = double.parse((unitWithAddons * qty).toStringAsFixed(2));
    final totalBasePrice = double.parse((unitBaseWithAddons * qty).toStringAsFixed(2));
    final purchaseCount = (product['purchase_count'] as num?)?.toInt() ?? 0;
    final maxSavings = _toDouble(comparison['max_savings']);
    final hasMultiStore = comparison['has_multi_store'] == true || availableStores.length > 1;
    final storesCount = (comparison['stores_count'] as num?)?.toInt() ?? availableStores.length;

    return Container(
      decoration: BoxDecoration(
        color: const Color(0xFFF6F7F9),
        borderRadius: BorderRadius.circular(28),
        border: Border.all(
          color: widget.isActive ? Colors.white : Colors.white38,
          width: 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: Color(widget.isActive ? 0x550F172A : 0x330F172A),
            blurRadius: widget.isActive ? 28 : 14,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        children: [
          Column(
            children: [
              // Drag Handle
              Container(
                color: Colors.white,
                padding: const EdgeInsets.only(top: 10, bottom: 4),
                child: Center(
                  child: Container(
                    width: 40,
                    height: 5,
                    decoration: BoxDecoration(
                      color: const Color(0xFFCBD5E1),
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                ),
              ),

              // Vertically Scrollable Details Body
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.only(bottom: 18),
                  physics: const BouncingScrollPhysics(),
                  children: [
                    // 1. HERO IMAGE + FLOATING ACTIONS
                    Container(
                      padding: const EdgeInsets.fromLTRB(16, 6, 16, 18),
                      decoration: const BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.vertical(bottom: Radius.circular(24)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(
                            height: 215,
                            child: Stack(
                              children: [
                                // Main Zoomable Image
                                Positioned.fill(
                                  child: GestureDetector(
                                    onTap: displayImage.isNotEmpty
                                        ? () => widget.onZoomImage(displayImage, displayName)
                                        : null,
                                    child: Center(
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(horizontal: 42, vertical: 8),
                                        child: displayImage.isNotEmpty
                                            ? _buildSmartImage(displayImage)
                                            : _heroPlaceholder(),
                                      ),
                                    ),
                                  ),
                                ),

                                // Close Button (Top-Left in RTL)
                                Positioned(
                                  top: 2,
                                  left: 0,
                                  child: _circleActionButton(
                                    icon: Icons.close,
                                    color: const Color(0xFF334155),
                                    onTap: widget.onClose,
                                  ),
                                ),

                                // Action Stack (Top-Right in RTL: Cart, Favorite, Share)
                                Positioned(
                                  top: 2,
                                  right: 0,
                                  child: Column(
                                    children: [
                                      Stack(
                                        clipBehavior: Clip.none,
                                        children: [
                                          _circleActionButton(
                                            icon: Icons.shopping_cart_outlined,
                                            color: const Color(0xFF334155),
                                            onTap: widget.onOpenCart,
                                          ),
                                          if (widget.cartCount > 0)
                                            Positioned(
                                              top: -4,
                                              right: -4,
                                              child: Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                                decoration: BoxDecoration(
                                                  color: const Color(0xFFA92224),
                                                  borderRadius: BorderRadius.circular(10),
                                                ),
                                                child: Text(
                                                  '${widget.cartCount}',
                                                  style: const TextStyle(
                                                    color: Colors.white,
                                                    fontSize: 10,
                                                    fontWeight: FontWeight.w900,
                                                  ),
                                                ),
                                              ),
                                            ),
                                        ],
                                      ),
                                      const SizedBox(height: 8),
                                      _circleActionButton(
                                        icon: widget.isFavorite ? Icons.favorite : Icons.favorite_border,
                                        color: widget.isFavorite
                                            ? const Color(0xFFA92224)
                                            : const Color(0xFF475569),
                                        onTap: widget.onToggleFavorite,
                                      ),
                                      const SizedBox(height: 8),
                                      _circleActionButton(
                                        icon: Icons.share_outlined,
                                        color: const Color(0xFF475569),
                                        onTap: () {
                                          final text =
                                              '$displayName — بسعر ${_formatPrice(activeEffectivePrice)} ج.م عبر تطبيق اطلبها Otlobha';
                                          Clipboard.setData(ClipboardData(text: text));
                                          ScaffoldMessenger.of(context).showSnackBar(
                                            const SnackBar(
                                              duration: Duration(milliseconds: 1400),
                                              content: Text('تم نسخ تفاصيل المنتج للمشاركة'),
                                            ),
                                          );
                                        },
                                      ),
                                      if (widget.canAdminEdit && widget.onAdminEditProduct != null) ...[
                                        const SizedBox(height: 8),
                                        Material(
                                          color: const Color(0xFFA92224),
                                          shape: const CircleBorder(),
                                          elevation: 3,
                                          child: InkWell(
                                            customBorder: const CircleBorder(),
                                            onTap: () => widget.onAdminEditProduct!(activeListingId),
                                            child: const SizedBox(
                                              width: 38,
                                              height: 38,
                                              child: Icon(
                                                Icons.edit_rounded,
                                                size: 18,
                                                color: Colors.white,
                                              ),
                                            ),
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),

                                if (displayImage.isNotEmpty)
                                  Positioned(
                                    bottom: 4,
                                    left: 4,
                                    child: GestureDetector(
                                      onTap: () => widget.onZoomImage(displayImage, displayName),
                                      child: Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                        decoration: BoxDecoration(
                                          color: const Color(0xB30F172A),
                                          borderRadius: BorderRadius.circular(14),
                                        ),
                                        child: const Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Icon(Icons.zoom_in, size: 13, color: Colors.white),
                                            SizedBox(width: 4),
                                            Text(
                                              'تكبير',
                                              style: TextStyle(
                                                color: Colors.white,
                                                fontSize: 10,
                                                fontWeight: FontWeight.bold,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),

                          if (gallery.length > 1) ...[
                            const SizedBox(height: 8),
                            SizedBox(
                              height: 48,
                              child: ListView.separated(
                                scrollDirection: Axis.horizontal,
                                itemCount: gallery.length,
                                separatorBuilder: (_, __) => const SizedBox(width: 8),
                                itemBuilder: (_, i) {
                                  final url = gallery[i];
                                  final selected = displayImage == url;
                                  return GestureDetector(
                                    onTap: () => setState(() => widget.savedState.activeImage = url),
                                    child: Container(
                                      width: 48,
                                      padding: const EdgeInsets.all(4),
                                      decoration: BoxDecoration(
                                        color: Colors.white,
                                        borderRadius: BorderRadius.circular(12),
                                        border: Border.all(
                                          color: selected
                                              ? const Color(0xFFA92224)
                                              : const Color(0xFFE2E8F0),
                                          width: selected ? 2 : 1,
                                        ),
                                      ),
                                      child: Image.network(url, fit: BoxFit.contain),
                                    ),
                                  );
                                },
                              ),
                            ),
                          ],

                          const SizedBox(height: 12),

                          // 2. CORE PRODUCT INFO
                          Wrap(
                            spacing: 8,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              if (discountPct > 0)
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFFA92224),
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Text(
                                    'خصم $discountPct%',
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 11,
                                      fontWeight: FontWeight.w900,
                                    ),
                                  ),
                                ),
                              if (displayBrand.isNotEmpty)
                                InkWell(
                                  onTap: () => widget.onSelectBrand(displayBrand),
                                  child: Text(
                                    displayBrand,
                                    style: const TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      color: Color(0xFFA92224),
                                    ),
                                  ),
                                ),
                              if (displaySize.isNotEmpty)
                                Text(
                                  '· $displaySize',
                                  style: const TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                    color: Color(0xFF475569),
                                  ),
                                ),
                              Text(
                                !activeStoreOpen
                                    ? '· المتجر مغلق حاليًا'
                                    : (activeAvailable ? '· متوفر الآن' : '· غير متوفر حاليًا'),
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: canAddToCart
                                      ? const Color(0xFF047857)
                                      : const Color(0xFFA92224),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Text(
                            displayName,
                            style: const TextStyle(
                              fontSize: 17.5,
                              fontWeight: FontWeight.w900,
                              color: Color(0xFF0F172A),
                              height: 1.3,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.baseline,
                                textBaseline: TextBaseline.alphabetic,
                                children: [
                                  Text(
                                    _formatPrice(unitWithAddons),
                                    style: const TextStyle(
                                      fontSize: 23,
                                      fontWeight: FontWeight.w900,
                                      color: Color(0xFF0F172A),
                                    ),
                                  ),
                                  const SizedBox(width: 4),
                                  const Text(
                                    'ج.م',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: Color(0xFF475569),
                                    ),
                                  ),
                                  if (hasDiscount) ...[
                                    const SizedBox(width: 8),
                                    Text(
                                      '${_formatPrice(unitBaseWithAddons)} ج.م',
                                      style: const TextStyle(
                                        fontSize: 13,
                                        color: Color(0xFF94A3B8),
                                        decoration: TextDecoration.lineThrough,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                              if (purchaseCount > 0)
                                Text(
                                  'اشتراه +$purchaseCount عميل',
                                  style: const TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w700,
                                    color: Color(0xFF64748B),
                                  ),
                                ),
                            ],
                          ),
                          if (selectedAddons.isNotEmpty) ...[
                            const SizedBox(height: 6),
                            Text(
                              addonsTotal > 0
                                  ? 'السعر الأساسي ${_formatPrice(activeEffectivePrice)} + إضافات ${_formatPrice(addonsTotal)} ج.م (${selectedAddons.length} اختيار)'
                                  : 'تم اختيار ${selectedAddons.length} إضافات مجانية بدون رسوم إضافية',
                              style: const TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w800,
                                color: Color(0xFF92400E),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),

                    if (availableAddons.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        child: Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(22),
                            border: Border.all(color: const Color(0xFFFDE68A)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  const Icon(Icons.playlist_add_check_rounded, size: 18, color: Color(0xFFB45309)),
                                  const SizedBox(width: 6),
                                  const Expanded(
                                    child: Text(
                                      'إضافات وخيارات الطلب',
                                      style: TextStyle(
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w900,
                                        color: Color(0xFF0F172A),
                                      ),
                                    ),
                                  ),
                                  if (addonsTotal > 0)
                                    Text(
                                      '+${_formatPrice(addonsTotal)} ج.م',
                                      style: const TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w900,
                                        color: Color(0xFFA92224),
                                      ),
                                    ),
                                ],
                              ),
                              const SizedBox(height: 3),
                              const Text(
                                'اختر ما يناسبك من الإضافات بسعر أو الخيارات المجانية (مثل بدون مخلل أو شطة):',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w600,
                                  color: Color(0xFF64748B),
                                ),
                              ),
                              const SizedBox(height: 10),
                              ...availableAddons.map((addon) {
                                final label = (addon['label'] ?? addon['name_ar'] ?? '').toString().trim();
                                final price = addon['price'] is num
                                    ? (addon['price'] as num).toDouble()
                                    : (double.tryParse('${addon['price'] ?? 0}') ?? 0.0);
                                final key = normalizeAddonLabelKey(label);
                                final isChecked = selectedAddonKeySet.contains(key);
                                return InkWell(
                                  borderRadius: BorderRadius.circular(12),
                                  onTap: () {
                                    setState(() {
                                      final current = widget.savedState.selectedAddonKeys.toList();
                                      if (isChecked) {
                                        current.removeWhere((k) => normalizeAddonLabelKey(k) == key);
                                      } else {
                                        current.add(key);
                                      }
                                      widget.savedState.selectedAddonKeys = current;
                                    });
                                  },
                                  child: Container(
                                    margin: const EdgeInsets.only(bottom: 7),
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                                    decoration: BoxDecoration(
                                      color: isChecked ? const Color(0xFFFFFBEB) : const Color(0xFFF8FAFC),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(
                                        color: isChecked ? const Color(0xFFF59E0B) : const Color(0xFFE2E8F0),
                                      ),
                                    ),
                                    child: Row(
                                      children: [
                                        Icon(
                                          isChecked ? Icons.check_box_rounded : Icons.check_box_outline_blank_rounded,
                                          size: 20,
                                          color: isChecked ? const Color(0xFFB45309) : const Color(0xFF94A3B8),
                                        ),
                                        const SizedBox(width: 8),
                                        Expanded(
                                          child: Text(
                                            label,
                                            style: const TextStyle(
                                              fontSize: 12.5,
                                              fontWeight: FontWeight.w800,
                                              color: Color(0xFF0F172A),
                                            ),
                                          ),
                                        ),
                                        Container(
                                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                          decoration: BoxDecoration(
                                            color: price > 0 ? const Color(0xFFFEF2F2) : const Color(0xFFECFDF5),
                                            borderRadius: BorderRadius.circular(8),
                                            border: Border.all(
                                              color: price > 0 ? const Color(0xFFFECACA) : const Color(0xFFA7F3D0),
                                            ),
                                          ),
                                          child: Text(
                                            formatAddonPriceTag(price),
                                            style: TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.w900,
                                              color: price > 0 ? const Color(0xFF9F1D20) : const Color(0xFF047857),
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                );
                              }),
                            ],
                          ),
                        ),
                      ),
                    ],

                    const SizedBox(height: 12),

                    // Loading / Error / Detailed Sections
                    if (widget.isLoading && details == null)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 28),
                        child: Center(
                          child: CircularProgressIndicator(color: Color(0xFFA92224)),
                        ),
                      )
                    else if (widget.error != null && details == null)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        child: Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(18),
                            border: Border.all(color: const Color(0xFFFECACA)),
                          ),
                          child: Text(
                            widget.error!,
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: Color(0xFFA92224),
                            ),
                          ),
                        ),
                      )
                    else if (details != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            // 3. MULTI-STORE PRICE COMPARISON
                            Container(
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(22),
                                border: Border.all(color: const Color(0xFFE2E8F0)),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Row(
                                              children: [
                                                const Icon(Icons.trending_down,
                                                    size: 17, color: Color(0xFFA92224)),
                                                const SizedBox(width: 6),
                                                Expanded(
                                                  child: Text(
                                                    hasMultiStore
                                                        ? 'مقارنة الأسعار بين المتاجر ($storesCount متاجر)'
                                                        : 'المتجر الموفّر للمنتج',
                                                    style: const TextStyle(
                                                      fontSize: 13.5,
                                                      fontWeight: FontWeight.w900,
                                                      color: Color(0xFF0F172A),
                                                    ),
                                                  ),
                                                ),
                                              ],
                                            ),
                                            const SizedBox(height: 2),
                                            Text(
                                              hasMultiStore
                                                  ? 'مرتّبة تلقائيًا من الأقل سعرًا للأعلى لنفس العلامة والحجم'
                                                  : 'سعر وتوفر هذا المنتج في المتجر المعتمد',
                                              style: const TextStyle(
                                                fontSize: 11,
                                                color: Color(0xFF64748B),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      if (maxSavings > 0)
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                              horizontal: 8, vertical: 5),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFFFFFBEB),
                                            borderRadius: BorderRadius.circular(10),
                                            border: Border.all(color: const Color(0x99F5A623)),
                                          ),
                                          child: Text(
                                            'وفّر حتى ${_formatPrice(maxSavings)} ج.م',
                                            style: const TextStyle(
                                              fontSize: 10.5,
                                              fontWeight: FontWeight.w900,
                                              color: Color(0xFF92400E),
                                            ),
                                          ),
                                        ),
                                    ],
                                  ),
                                  const SizedBox(height: 10),
                                  ...availableStores.map((st) {
                                    final stProdId = st['product_id']?.toString() ?? '';
                                    final isSelected = selectedStore?['product_id']?.toString() == stProdId;
                                    final isLowest = st['is_lowest'] == true;
                                    final stEff = _toDouble(st['effective_price']);
                                    final savingsVsHighest = _toDouble(st['savings_vs_highest']);
                                    final diffFromLowest = _toDouble(st['price_diff_from_lowest']);
                                    final stImg = OtlobhaCustomerApi.resolveMediaUrl(st['image_url']);
                                    return GestureDetector(
                                      onTap: () => setState(
                                        () => widget.savedState.selectedStoreProductId = stProdId,
                                      ),
                                      child: Container(
                                        margin: const EdgeInsets.only(bottom: 8),
                                        padding: const EdgeInsets.all(10),
                                        decoration: BoxDecoration(
                                          color: isSelected
                                              ? const Color(0x99FEF2F2)
                                              : Colors.white,
                                          borderRadius: BorderRadius.circular(16),
                                          border: Border.all(
                                            color: isSelected
                                                ? const Color(0xFFA92224)
                                                : const Color(0xFFE2E8F0),
                                            width: isSelected ? 1.8 : 1,
                                          ),
                                        ),
                                        child: Row(
                                          children: [
                                            Container(
                                              width: 38,
                                              height: 38,
                                              decoration: BoxDecoration(
                                                color: Colors.white,
                                                borderRadius: BorderRadius.circular(10),
                                                border: Border.all(color: const Color(0xFFE2E8F0)),
                                              ),
                                              child: stImg.isNotEmpty
                                                  ? Padding(
                                                      padding: const EdgeInsets.all(3),
                                                      child: Image.network(stImg, fit: BoxFit.contain),
                                                    )
                                                  : const Icon(Icons.storefront,
                                                      size: 20, color: Color(0xFFA92224)),
                                            ),
                                            const SizedBox(width: 10),
                                            Expanded(
                                              child: Column(
                                                crossAxisAlignment: CrossAxisAlignment.start,
                                                children: [
                                                  Row(
                                                    children: [
                                                      Flexible(
                                                        child: Text(
                                                          (st['merchant_name'] ?? '').toString(),
                                                          maxLines: 1,
                                                          overflow: TextOverflow.ellipsis,
                                                          style: const TextStyle(
                                                            fontSize: 13,
                                                            fontWeight: FontWeight.w800,
                                                            color: Color(0xFF0F172A),
                                                          ),
                                                        ),
                                                      ),
                                                      if (isLowest && availableStores.length > 1)
                                                        const Text(
                                                          ' · أقل سعر',
                                                          style: TextStyle(
                                                            fontSize: 10.5,
                                                            fontWeight: FontWeight.w900,
                                                            color: Color(0xFF047857),
                                                          ),
                                                        ),
                                                    ],
                                                  ),
                                                  const SizedBox(height: 2),
                                                  Builder(
                                                    builder: (_) {
                                                      final stOpen = !st.containsKey('merchant_is_open') ||
                                                          _isStoreOpenFlag(st['merchant_is_open']);
                                                      final sizeTxt = (st['size_label'] ?? displaySize).toString().isNotEmpty
                                                          ? (st['size_label'] ?? displaySize)
                                                          : 'نفس العبوة';
                                                      return Text(
                                                        '$sizeTxt · ${stOpen ? 'متوفر ومفتوح' : 'المتجر مغلق حاليًا'}',
                                                        style: TextStyle(
                                                          fontSize: 11,
                                                          fontWeight: stOpen ? FontWeight.w500 : FontWeight.w800,
                                                          color: stOpen ? const Color(0xFF64748B) : const Color(0xFFBE123C),
                                                        ),
                                                      );
                                                    },
                                                  ),
                                                ],
                                              ),
                                            ),
                                            Column(
                                              crossAxisAlignment: CrossAxisAlignment.end,
                                              children: [
                                                Text(
                                                  '${_formatPrice(stEff)} ج.م',
                                                  style: const TextStyle(
                                                    fontSize: 15,
                                                    fontWeight: FontWeight.w900,
                                                    color: Color(0xFFA92224),
                                                  ),
                                                ),
                                                if (isLowest && savingsVsHighest > 0)
                                                  Text(
                                                    'توفّر ${_formatPrice(savingsVsHighest)} ج.م',
                                                    style: const TextStyle(
                                                      fontSize: 10,
                                                      fontWeight: FontWeight.w900,
                                                      color: Color(0xFF047857),
                                                    ),
                                                  )
                                                else if (diffFromLowest > 0)
                                                  Text(
                                                    '+${_formatPrice(diffFromLowest)} ج.م فرق',
                                                    style: const TextStyle(
                                                      fontSize: 10,
                                                      color: Color(0xFF94A3B8),
                                                    ),
                                                  ),
                                              ],
                                            ),
                                          ],
                                        ),
                                      ),
                                    );
                                  }),
                                  if (unavailableStores.isNotEmpty) ...[
                                    const Divider(height: 16),
                                    const Text(
                                      'غير متوفر حاليًا في:',
                                      style: TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w700,
                                        color: Color(0xFF94A3B8),
                                      ),
                                    ),
                                    const SizedBox(height: 6),
                                    ...unavailableStores.map((st) => Container(
                                          margin: const EdgeInsets.only(bottom: 6),
                                          padding: const EdgeInsets.symmetric(
                                              horizontal: 10, vertical: 8),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFFF8FAFC),
                                            borderRadius: BorderRadius.circular(12),
                                            border: Border.all(color: const Color(0xFFE2E8F0)),
                                          ),
                                          child: Row(
                                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                            children: [
                                              Text(
                                                (st['merchant_name'] ?? '').toString(),
                                                style: const TextStyle(
                                                  fontSize: 11.5,
                                                  fontWeight: FontWeight.w700,
                                                  color: Color(0xFF94A3B8),
                                                ),
                                              ),
                                              Text(
                                                'غير متاح · ${_formatPrice(_toDouble(st['effective_price']))} ج.م',
                                                style: const TextStyle(
                                                  fontSize: 11,
                                                  color: Color(0xFF94A3B8),
                                                ),
                                              ),
                                            ],
                                          ),
                                        )),
                                  ],
                                ],
                              ),
                            ),

                            // 4. SAVINGS DEALS & FREE GIFTS
                            if (deals.isNotEmpty) ...[
                              const SizedBox(height: 10),
                              ...deals.map((deal) {
                                final reqQty = ((deal['required_qty'] as num?)?.toInt() ?? 1).clamp(1, 99);
                                final gifts = _extractList(deal['gift_products']);
                                final bundleProds = _extractList(deal['bundle_products']);
                                final chosenCount = bundleProds.isNotEmpty
                                    ? widget.savedState.bundleSelectedIds.length
                                    : qty.clamp(0, reqQty);
                                final remaining = (reqQty - chosenCount).clamp(0, reqQty);
                                final progress = (chosenCount / reqQty).clamp(0.0, 1.0);
                                final discAmt = _toDouble(deal['discount_amount']);

                                return Container(
                                  margin: const EdgeInsets.only(bottom: 10),
                                  padding: const EdgeInsets.all(14),
                                  decoration: BoxDecoration(
                                    color: Colors.white,
                                    borderRadius: BorderRadius.circular(22),
                                    border: Border.all(color: const Color(0x88F5A623)),
                                  ),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Container(
                                            width: 34,
                                            height: 34,
                                            decoration: BoxDecoration(
                                              color: const Color(0xFFFEF2F2),
                                              borderRadius: BorderRadius.circular(10),
                                            ),
                                            child: Icon(
                                              deal['deal_type'] == 'free_gift'
                                                  ? Icons.card_giftcard
                                                  : Icons.local_offer_outlined,
                                              size: 18,
                                              color: const Color(0xFFA92224),
                                            ),
                                          ),
                                          const SizedBox(width: 10),
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment: CrossAxisAlignment.start,
                                              children: [
                                                Text(
                                                  (deal['title_ar'] ?? '').toString(),
                                                  style: const TextStyle(
                                                    fontSize: 13.5,
                                                    fontWeight: FontWeight.w900,
                                                    color: Color(0xFF0F172A),
                                                  ),
                                                ),
                                                if ((deal['subtitle_ar'] ?? '').toString().isNotEmpty)
                                                  Text(
                                                    deal['subtitle_ar'].toString(),
                                                    style: const TextStyle(
                                                      fontSize: 11,
                                                      color: Color(0xFF64748B),
                                                    ),
                                                  ),
                                              ],
                                            ),
                                          ),
                                          if (discAmt > 0)
                                            Container(
                                              padding: const EdgeInsets.symmetric(
                                                  horizontal: 8, vertical: 4),
                                              decoration: BoxDecoration(
                                                color: const Color(0xFFA92224),
                                                borderRadius: BorderRadius.circular(8),
                                              ),
                                              child: Text(
                                                'وفّر ${_formatPrice(discAmt)} ج.م',
                                                style: const TextStyle(
                                                  color: Colors.white,
                                                  fontSize: 10.5,
                                                  fontWeight: FontWeight.w900,
                                                ),
                                              ),
                                            ),
                                        ],
                                      ),
                                      if (reqQty > 1) ...[
                                        const SizedBox(height: 10),
                                        Container(
                                          padding: const EdgeInsets.all(10),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFFF8FAFC),
                                            borderRadius: BorderRadius.circular(14),
                                          ),
                                          child: Column(
                                            children: [
                                              Row(
                                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                                children: [
                                                  Text(
                                                    'المختار: $chosenCount من $reqQty',
                                                    style: const TextStyle(
                                                      fontSize: 11,
                                                      fontWeight: FontWeight.w700,
                                                      color: Color(0xFF334155),
                                                    ),
                                                  ),
                                                  Text(
                                                    remaining == 0
                                                        ? 'اكتمل العرض ✓'
                                                        : 'المتبقي $remaining لإكمال العرض',
                                                    style: const TextStyle(
                                                      fontSize: 11,
                                                      fontWeight: FontWeight.w800,
                                                      color: Color(0xFFA92224),
                                                    ),
                                                  ),
                                                ],
                                              ),
                                              const SizedBox(height: 6),
                                              ClipRRect(
                                                borderRadius: BorderRadius.circular(6),
                                                child: LinearProgressIndicator(
                                                  value: progress,
                                                  minHeight: 7,
                                                  backgroundColor: const Color(0xFFE2E8F0),
                                                  valueColor: const AlwaysStoppedAnimation<Color>(
                                                    Color(0xFFA92224),
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                      if (gifts.isNotEmpty) ...[
                                        const SizedBox(height: 10),
                                        const Text(
                                          'اختر هديتك المجانية مع هذا المنتج:',
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w800,
                                            color: Color(0xFF334155),
                                          ),
                                        ),
                                        const SizedBox(height: 6),
                                        ...gifts.map((gift) {
                                          final gid = gift['id']?.toString() ?? '';
                                          final picked = widget.savedState.selectedGiftId == gid;
                                          final gImg = OtlobhaCustomerApi.resolveMediaUrl(gift['image_url']);
                                          return GestureDetector(
                                            onTap: () => setState(
                                              () => widget.savedState.selectedGiftId = gid,
                                            ),
                                            child: Container(
                                              margin: const EdgeInsets.only(bottom: 6),
                                              padding: const EdgeInsets.all(9),
                                              decoration: BoxDecoration(
                                                color: picked
                                                    ? const Color(0x99FEF2F2)
                                                    : Colors.white,
                                                borderRadius: BorderRadius.circular(14),
                                                border: Border.all(
                                                  color: picked
                                                      ? const Color(0xFFA92224)
                                                      : const Color(0xFFE2E8F0),
                                                ),
                                              ),
                                              child: Row(
                                                children: [
                                                  if (gImg.isNotEmpty)
                                                    Image.network(gImg,
                                                        width: 32, height: 32, fit: BoxFit.contain)
                                                  else
                                                    const Icon(Icons.card_giftcard,
                                                        size: 20, color: Color(0xFFA92224)),
                                                  const SizedBox(width: 8),
                                                  Expanded(
                                                    child: Text(
                                                      (gift['name_ar'] ?? '').toString(),
                                                      maxLines: 1,
                                                      overflow: TextOverflow.ellipsis,
                                                      style: const TextStyle(
                                                        fontSize: 12,
                                                        fontWeight: FontWeight.w700,
                                                      ),
                                                    ),
                                                  ),
                                                  const Text(
                                                    'مجانًا',
                                                    style: TextStyle(
                                                      fontSize: 11,
                                                      fontWeight: FontWeight.w900,
                                                      color: Color(0xFF047857),
                                                    ),
                                                  ),
                                                  const SizedBox(width: 6),
                                                  Icon(
                                                    Icons.check_circle,
                                                    size: 18,
                                                    color: picked
                                                        ? const Color(0xFFA92224)
                                                        : const Color(0xFFCBD5E1),
                                                  ),
                                                ],
                                              ),
                                            ),
                                          );
                                        }),
                                      ],
                                      if (bundleProds.isNotEmpty) ...[
                                        const SizedBox(height: 8),
                                        const Text(
                                          'اختر منتجات الباقة:',
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w800,
                                            color: Color(0xFF334155),
                                          ),
                                        ),
                                        const SizedBox(height: 6),
                                        ...bundleProds.map((bp) {
                                          final bpId = bp['id']?.toString() ?? '';
                                          final picked =
                                              widget.savedState.bundleSelectedIds.contains(bpId);
                                          return GestureDetector(
                                            onTap: () => setState(() {
                                              if (picked) {
                                                widget.savedState.bundleSelectedIds.remove(bpId);
                                              } else {
                                                widget.savedState.bundleSelectedIds.add(bpId);
                                              }
                                            }),
                                            child: Container(
                                              margin: const EdgeInsets.only(bottom: 6),
                                              padding: const EdgeInsets.symmetric(
                                                  horizontal: 10, vertical: 8),
                                              decoration: BoxDecoration(
                                                color: picked
                                                    ? const Color(0x99FEF2F2)
                                                    : Colors.white,
                                                borderRadius: BorderRadius.circular(12),
                                                border: Border.all(
                                                  color: picked
                                                      ? const Color(0xFFA92224)
                                                      : const Color(0xFFE2E8F0),
                                                ),
                                              ),
                                              child: Row(
                                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                                children: [
                                                  Expanded(
                                                    child: Text(
                                                      (bp['name_ar'] ?? '').toString(),
                                                      maxLines: 1,
                                                      overflow: TextOverflow.ellipsis,
                                                      style: const TextStyle(
                                                        fontSize: 12,
                                                        fontWeight: FontWeight.w700,
                                                      ),
                                                    ),
                                                  ),
                                                  Icon(
                                                    Icons.check_circle,
                                                    size: 18,
                                                    color: picked
                                                        ? const Color(0xFFA92224)
                                                        : const Color(0xFFCBD5E1),
                                                  ),
                                                ],
                                              ),
                                            ),
                                          );
                                        }),
                                      ],
                                    ],
                                  ),
                                );
                              }),
                            ],

                            // 5. DESCRIPTION & SPECIFICATIONS
                            if ((product['description'] ?? '').toString().trim().isNotEmpty ||
                                (product['usage_notes'] ?? '').toString().trim().isNotEmpty ||
                                (product['ingredients'] ?? '').toString().trim().isNotEmpty ||
                                attributes.isNotEmpty) ...[
                              const SizedBox(height: 10),
                              Container(
                                padding: const EdgeInsets.all(14),
                                decoration: BoxDecoration(
                                  color: Colors.white,
                                  borderRadius: BorderRadius.circular(22),
                                  border: Border.all(color: const Color(0xFFE2E8F0)),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Row(
                                      children: [
                                        Icon(Icons.info_outline,
                                            size: 17, color: Color(0xFFA92224)),
                                        SizedBox(width: 6),
                                        Text(
                                          'وصف المنتج والمواصفات',
                                          style: TextStyle(
                                            fontSize: 13.5,
                                            fontWeight: FontWeight.w900,
                                            color: Color(0xFF0F172A),
                                          ),
                                        ),
                                      ],
                                    ),
                                    if ((product['description'] ?? '').toString().trim().isNotEmpty) ...[
                                      const SizedBox(height: 8),
                                      Text(
                                        product['description'].toString(),
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: Color(0xFF475569),
                                          height: 1.5,
                                        ),
                                      ),
                                    ],
                                    if ((product['usage_notes'] ?? '').toString().trim().isNotEmpty) ...[
                                      const SizedBox(height: 6),
                                      Text(
                                        'الاستخدامات: ${product['usage_notes']}',
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: Color(0xFF334155),
                                        ),
                                      ),
                                    ],
                                    if ((product['ingredients'] ?? '').toString().trim().isNotEmpty) ...[
                                      const SizedBox(height: 6),
                                      Text(
                                        'المكونات: ${product['ingredients']}',
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: Color(0xFF334155),
                                        ),
                                      ),
                                    ],
                                    if (attributes.isNotEmpty ||
                                        displaySize.isNotEmpty ||
                                        (product['barcode'] ?? '').toString().isNotEmpty) ...[
                                      const SizedBox(height: 10),
                                      Wrap(
                                        spacing: 8,
                                        runSpacing: 8,
                                        children: [
                                          if (displaySize.isNotEmpty)
                                            _specBox('الحجم / الوزن', displaySize),
                                          if ((product['barcode'] ?? '').toString().isNotEmpty)
                                            _specBox('الباركود', product['barcode'].toString()),
                                          ...attributes.map((a) => _specBox(
                                                (a['attr_key'] ?? '').toString(),
                                                (a['attr_value'] ?? '').toString(),
                                              )),
                                        ],
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                            ],

                            // 5B. INDEPENDENT PRODUCT REVIEWS (verified purchasers only)
                            const SizedBox(height: 10),
                            _ProductReviewsSection(
                              key: ValueKey('prod_reviews_$activeListingId'),
                              api: widget.api,
                              productId: activeListingId,
                              productName: displayName,
                              onZoomImage: widget.onZoomImage,
                            ),

                            // 6. BRAND & STORE NAVIGATION CARDS
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                if (displayBrand.isNotEmpty)
                                  Expanded(
                                    child: _navCard(
                                      subtitle: 'العلامة التجارية',
                                      title: displayBrand,
                                      cta: 'اكتشف المزيد',
                                      onTap: () => widget.onSelectBrand(displayBrand),
                                    ),
                                  ),
                                if (displayBrand.isNotEmpty && activeMerchantName.isNotEmpty)
                                  const SizedBox(width: 8),
                                if (activeMerchantName.isNotEmpty)
                                  Expanded(
                                    child: _navCard(
                                      subtitle: 'المتجر المختار',
                                      title: activeMerchantName,
                                      cta: 'تصفّح المتجر',
                                      onTap: () => widget.onSelectStore(
                                        activeMerchantId,
                                        activeMerchantName,
                                      ),
                                    ),
                                  ),
                              ],
                            ),

                            // 7. ALTERNATIVE & COMPLEMENTARY PRODUCTS
                            _miniHorizontalStrip('بدائل مشابهة بسعر أقل', cheaperAlts),
                            _miniHorizontalStrip(
                              'منتجات أخرى من ${displayBrand.isNotEmpty ? displayBrand : 'نفس العلامة'}',
                              sameBrandProds,
                            ),
                            _miniHorizontalStrip('منتجات مكملة يمكنك شراؤها معًا', compProds),
                          ],
                        ),
                      ),
                  ],
                ),
              ),

              // 8. STICKY BOTTOM ADD-TO-CART BAR
              Container(
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
                decoration: const BoxDecoration(
                  color: Colors.white,
                  border: Border(top: BorderSide(color: Color(0xFFE2E8F0))),
                  boxShadow: [
                    BoxShadow(
                      color: Color(0x100F172A),
                      blurRadius: 12,
                      offset: Offset(0, -3),
                    ),
                  ],
                ),
                child: Row(
                  children: [
                    // Quantity Stepper
                    Container(
                      padding: const EdgeInsets.all(4),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF1F5F9),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          InkWell(
                            onTap: () => setState(() => widget.savedState.qty++),
                            borderRadius: BorderRadius.circular(10),
                            child: Container(
                              width: 34,
                              height: 34,
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: const Icon(Icons.add, size: 17, color: Color(0xFFA92224)),
                            ),
                          ),
                          SizedBox(
                            width: 28,
                            child: Text(
                              '$qty',
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ),
                          InkWell(
                            onTap: () => setState(() {
                              if (widget.savedState.qty > 1) widget.savedState.qty--;
                            }),
                            borderRadius: BorderRadius.circular(10),
                            child: Container(
                              width: 34,
                              height: 34,
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: const Icon(Icons.remove, size: 17, color: Color(0xFF334155)),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),

                    // Primary Add CTA
                    Expanded(
                      child: SizedBox(
                        height: 46,
                        child: ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: !canAddToCart
                                ? const Color(0xFFE2E8F0)
                                : (_justAdded
                                    ? const Color(0xFF059669)
                                    : const Color(0xFFA92224)),
                            foregroundColor:
                                canAddToCart ? Colors.white : const Color(0xFF64748B),
                            elevation: canAddToCart ? 2 : 0,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14),
                            ),
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                          ),
                          onPressed: !canAddToCart
                              ? null
                              : () {
                                  widget.onAddToCart(
                                    {
                                      'id': activeListingId,
                                      'merchant_id': activeMerchantId,
                                      'merchant_name': activeMerchantName,
                                      'merchant_is_open': activeStoreOpen,
                                      'name_ar': displayName,
                                      'base_price': activeBasePrice > 0
                                          ? activeBasePrice
                                          : activeEffectivePrice,
                                      'sale_price': hasDiscount ? activeEffectivePrice : null,
                                      'effective_price': activeEffectivePrice,
                                      'image_url': displayImage,
                                      'addons': availableAddons,
                                      'selected_addons': selectedAddons,
                                    },
                                    qty,
                                  );
                                  setState(() => _justAdded = true);
                                  final addonSummary = formatSelectedAddonsSummary(selectedAddons);
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      duration: const Duration(milliseconds: 1400),
                                      content: Text(
                                        addonSummary.isNotEmpty
                                            ? 'تمت إضافة $qty × $displayName ($addonSummary) للسلة'
                                            : 'تمت إضافة $qty × $displayName للسلة',
                                      ),
                                    ),
                                  );
                                  Future.delayed(const Duration(milliseconds: 1400), () {
                                    if (mounted) setState(() => _justAdded = false);
                                  });
                                },
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Flexible(
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    if (_justAdded) ...[
                                      const Icon(Icons.check, size: 16),
                                      const SizedBox(width: 4),
                                    ],
                                    Flexible(
                                      child: Text(
                                        !activeStoreOpen
                                            ? 'المتجر مغلق'
                                            : (!activeAvailable
                                                ? 'غير متوفر'
                                                : (_justAdded ? 'تمت الإضافة' : 'أضف للسلة')),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w900,
                                          fontSize: 13,
                                        ),
                                      ),
                                    ),
                                    if (!_justAdded &&
                                        canAddToCart &&
                                        widget.savedState.selectedGiftId.isNotEmpty) ...[
                                      const SizedBox(width: 5),
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                            horizontal: 5, vertical: 2),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFFF5A623),
                                          borderRadius: BorderRadius.circular(6),
                                        ),
                                        child: const Text(
                                          '+1 هدية',
                                          style: TextStyle(
                                            color: Color(0xFF3B180E),
                                            fontSize: 9.5,
                                            fontWeight: FontWeight.w900,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              Row(
                                mainAxisSize: MainAxisSize.min,
                                crossAxisAlignment: CrossAxisAlignment.baseline,
                                textBaseline: TextBaseline.alphabetic,
                                children: [
                                  Text(
                                    '${_formatPrice(totalLinePrice)} ج.م',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w900,
                                      fontSize: 13,
                                    ),
                                  ),
                                  if (hasDiscount) ...[
                                    const SizedBox(width: 4),
                                    Text(
                                      _formatPrice(totalBasePrice),
                                      style: const TextStyle(
                                        fontSize: 10.5,
                                        color: Colors.white70,
                                        decoration: TextDecoration.lineThrough,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),

          // Tapping a peeking adjacent card glides straight to it
          if (!widget.isActive)
            Positioned.fill(
              child: GestureDetector(
                onTap: widget.onSelectPeekingCard,
                child: Container(color: const Color(0x120F172A)),
              ),
            ),
        ],
      ),
    );
  }

  Widget _circleActionButton({
    required IconData icon,
    required Color color,
    required VoidCallback onTap,
  }) {
    return Material(
      color: Colors.white.withOpacity(0.95),
      shape: const CircleBorder(),
      elevation: 3,
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onTap,
        child: Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(color: const Color(0xFFE2E8F0)),
          ),
          child: Icon(icon, size: 19, color: color),
        ),
      ),
    );
  }

  Widget _heroPlaceholder() {
    return Container(
      width: 110,
      height: 110,
      decoration: BoxDecoration(
        color: const Color(0xFFFEF2F2),
        borderRadius: BorderRadius.circular(26),
      ),
      child: const Icon(Icons.inventory_2_outlined, size: 52, color: Color(0xFFA92224)),
    );
  }

  Widget _buildSmartImage(String src) {
    if (src.startsWith('data:image/')) {
      final commaIdx = src.indexOf(',');
      if (commaIdx > 0) {
        try {
          final bytes = base64Decode(src.substring(commaIdx + 1));
          return Image.memory(
            bytes,
            fit: BoxFit.contain,
            errorBuilder: (_, __, ___) => _heroPlaceholder(),
          );
        } catch (_) {
          return _heroPlaceholder();
        }
      }
    }
    return Image.network(
      src,
      fit: BoxFit.contain,
      errorBuilder: (_, __, ___) => _heroPlaceholder(),
    );
  }

  Widget _specBox(String label, String value) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(label, style: const TextStyle(fontSize: 10, color: Color(0xFF94A3B8))),
          Text(
            value,
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w800,
              color: Color(0xFF1E293B),
            ),
          ),
        ],
      ),
    );
  }

  Widget _navCard({
    required String subtitle,
    required String title,
    required String cta,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xFFE2E8F0)),
        ),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(subtitle,
                      style: const TextStyle(
                          fontSize: 10, fontWeight: FontWeight.w700, color: Color(0xFF94A3B8))),
                  const SizedBox(height: 2),
                  Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w900,
                      color: Color(0xFF0F172A),
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    cta,
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      color: Color(0xFFA92224),
                    ),
                  ),
                ],
              ),
            ),
            const Icon(Icons.chevron_left, size: 18, color: Color(0xFF94A3B8)),
          ],
        ),
      ),
    );
  }

  Widget _miniHorizontalStrip(String title, List<Map<String, dynamic>> items) {
    if (items.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w900,
              color: Color(0xFF0F172A),
            ),
          ),
          const SizedBox(height: 8),
          SizedBox(
            height: 162,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              physics: const BouncingScrollPhysics(),
              itemCount: items.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, i) {
                final item = items[i];
                final img = OtlobhaCustomerApi.resolveMediaUrl(item['image_url']);
                final base = _toDouble(item['base_price']);
                final sale = item['sale_price'] != null ? _toDouble(item['sale_price']) : null;
                final eff = (sale != null && sale > 0 && sale < base) ? sale : base;
                return InkWell(
                  onTap: () => widget.onOpenRelatedProduct(item),
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    width: 118,
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: const Color(0xFFE2E8F0)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Container(
                            width: double.infinity,
                            padding: const EdgeInsets.all(6),
                            decoration: BoxDecoration(
                              color: const Color(0xFFF9FAFB),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: img.isNotEmpty
                                ? Image.network(img, fit: BoxFit.contain)
                                : const Icon(Icons.inventory_2_outlined,
                                    color: Color(0xFFA92224)),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          (item['name_ar'] ?? '').toString(),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF0F172A),
                            height: 1.2,
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          '${_formatPrice(eff)} ج.م',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w900,
                            color: Color(0xFFA92224),
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _ProductReviewsSection extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String productId;
  final String productName;
  final void Function(String imageUrl, String title) onZoomImage;

  const _ProductReviewsSection({
    super.key,
    required this.api,
    required this.productId,
    required this.productName,
    required this.onZoomImage,
  });

  @override
  State<_ProductReviewsSection> createState() => _ProductReviewsSectionState();
}

class _ProductReviewsSectionState extends State<_ProductReviewsSection> {
  bool _loading = true;
  double _ratingAvg = 0;
  int _ratingCount = 0;
  List<Map<String, dynamic>> _reviews = [];
  List<Map<String, dynamic>> _eligibleOrders = [];
  String _sort = 'newest';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (widget.productId.isEmpty) {
      if (mounted) setState(() => _loading = false);
      return;
    }
    try {
      final res = await widget.api.getProductReviews(
        widget.productId,
        sort: _sort,
        limit: 10,
      );
      if (!mounted) return;
      final summary = res['summary'] is Map
          ? Map<String, dynamic>.from(res['summary'] as Map)
          : <String, dynamic>{};
      final rawItems = (res['reviews'] as List?) ?? (res['items'] as List?) ?? [];
      final rawEligible = (res['eligible_orders'] as List?) ?? [];
      setState(() {
        _ratingAvg = (summary['rating_avg'] as num?)?.toDouble() ??
            (res['rating_avg'] as num?)?.toDouble() ??
            0;
        _ratingCount = (summary['rating_count'] as num?)?.toInt() ??
            (res['rating_count'] as num?)?.toInt() ??
            0;
        _reviews = rawItems.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        _eligibleOrders = rawEligible.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openWriteDialog() async {
    if (!widget.api.hasTokens) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('يرجى تسجيل الدخول لتقييم المنتج')),
      );
      return;
    }
    if (_eligibleOrders.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('يمكن تقييم المنتج فقط بعد إتمام طلب مكتمل يحتوي على هذا المنتج'),
        ),
      );
      return;
    }

    int stars = 5;
    String selectedOrderId = (_eligibleOrders.first['order_id'] ?? '').toString();
    final commentCtrl = TextEditingController();
    final List<String> imagesBase64 = [];
    final picker = ImagePicker();
    bool submitting = false;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
            title: Text(
              'تقييم المنتج: ${widget.productName}',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w900),
            ),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_eligibleOrders.length > 1) ...[
                    DropdownButtonFormField<String>(
                      value: selectedOrderId,
                      decoration: const InputDecoration(
                        labelText: 'الطلب المكتمل',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      items: _eligibleOrders
                          .map((o) => DropdownMenuItem<String>(
                                value: (o['order_id'] ?? '').toString(),
                                child: Text('طلب #${o['order_number'] ?? o['order_id']}'),
                              ))
                          .toList(),
                      onChanged: (v) {
                        if (v != null) setModalState(() => selectedOrderId = v);
                      },
                    ),
                    const SizedBox(height: 10),
                  ],
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: List.generate(5, (i) {
                      final s = i + 1;
                      return IconButton(
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
                        onPressed: () => setModalState(() => stars = s),
                        icon: Icon(
                          s <= stars ? Icons.star_rounded : Icons.star_border_rounded,
                          color: const Color(0xFFF5A623),
                          size: 32,
                        ),
                      );
                    }),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: commentCtrl,
                    maxLines: 3,
                    maxLength: 500,
                    decoration: const InputDecoration(
                      border: OutlineInputBorder(),
                      labelText: 'رأيك في جودة المنتج (اختياري)',
                      hintText: 'هل المنتج طازج ومطابق للوصف؟',
                    ),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'صور المنتج (اختياري - حتى 4)',
                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF475569)),
                      ),
                      if (imagesBase64.length < 4)
                        TextButton.icon(
                          onPressed: () async {
                            try {
                              final picked = await picker.pickImage(
                                source: ImageSource.gallery,
                                maxWidth: 960,
                                imageQuality: 72,
                              );
                              if (picked == null) return;
                              final bytes = await picked.readAsBytes();
                              final ext = picked.path.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
                              setModalState(() {
                                imagesBase64.add('data:image/$ext;base64,${base64Encode(bytes)}');
                              });
                            } catch (_) {}
                          },
                          icon: const Icon(Icons.add_a_photo_outlined, size: 16),
                          label: const Text('إضافة صورة', style: TextStyle(fontSize: 12)),
                        ),
                    ],
                  ),
                  if (imagesBase64.isNotEmpty)
                    SizedBox(
                      height: 60,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        itemCount: imagesBase64.length,
                        separatorBuilder: (_, __) => const SizedBox(width: 8),
                        itemBuilder: (_, idx) {
                          final raw = imagesBase64[idx];
                          final b64 = raw.split(',').last;
                          return Stack(
                            clipBehavior: Clip.none,
                            children: [
                              ClipRRect(
                                borderRadius: BorderRadius.circular(10),
                                child: Image.memory(
                                  base64Decode(b64),
                                  width: 56,
                                  height: 56,
                                  fit: BoxFit.cover,
                                ),
                              ),
                              Positioned(
                                top: -6,
                                left: -6,
                                child: GestureDetector(
                                  onTap: () => setModalState(() => imagesBase64.removeAt(idx)),
                                  child: Container(
                                    width: 20,
                                    height: 20,
                                    decoration: const BoxDecoration(
                                      color: Color(0xFFA92224),
                                      shape: BoxShape.circle,
                                    ),
                                    child: const Icon(Icons.close, size: 13, color: Colors.white),
                                  ),
                                ),
                              ),
                            ],
                          );
                        },
                      ),
                    ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: submitting ? null : () => Navigator.pop(ctx, false),
                child: const Text('إلغاء'),
              ),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFFA92224),
                  foregroundColor: Colors.white,
                ),
                onPressed: submitting
                    ? null
                    : () async {
                        setModalState(() => submitting = true);
                        try {
                          await widget.api.submitProductReview(
                            widget.productId,
                            orderId: selectedOrderId,
                            rating: stars,
                            comment: commentCtrl.text.trim(),
                            imageUrls: imagesBase64,
                          );
                          if (ctx.mounted) Navigator.pop(ctx, true);
                        } catch (e) {
                          setModalState(() => submitting = false);
                          if (mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
                            );
                          }
                        }
                      },
                child: Text(submitting ? 'جاري الإرسال...' : 'نشر تقييم المنتج'),
              ),
            ],
          ),
        ),
      ),
    );
    commentCtrl.dispose();
    if (saved == true) {
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تم حفظ تقييم المنتج بنجاح ✓')),
        );
      }
    }
  }

  Future<void> _reportReview(String reviewId) async {
    if (!widget.api.hasTokens) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('يرجى تسجيل الدخول للإبلاغ عن تعليق')),
      );
      return;
    }
    String reason = 'تعليق مسيء أو غير لائق';
    final detailsCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: const Text('الإبلاغ عن تعليق', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w900)),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  value: reason,
                  decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true, labelText: 'سبب البلاغ'),
                  items: const [
                    DropdownMenuItem(value: 'تعليق مسيء أو غير لائق', child: Text('تعليق مسيء أو غير لائق')),
                    DropdownMenuItem(value: 'تقييم وهمي أو مضلل', child: Text('تقييم وهمي أو مضلل')),
                    DropdownMenuItem(value: 'محتوى غير متعلق بالمنتج', child: Text('محتوى غير متعلق بالمنتج')),
                  ],
                  onChanged: (v) {
                    if (v != null) setModalState(() => reason = v);
                  },
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: detailsCtrl,
                  decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true, labelText: 'تفاصيل إضافية (اختياري)'),
                ),
              ],
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              ElevatedButton(
                style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFA92224), foregroundColor: Colors.white),
                onPressed: () async {
                  try {
                    await widget.api.reportReview(
                      reviewType: 'product',
                      reviewId: reviewId,
                      reason: reason,
                      details: detailsCtrl.text.trim(),
                    );
                    if (ctx.mounted) Navigator.pop(ctx, true);
                  } catch (e) {
                    if (mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
                      );
                    }
                  }
                },
                child: const Text('إرسال البلاغ'),
              ),
            ],
          ),
        ),
      ),
    );
    detailsCtrl.dispose();
    if (ok == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تم استلام البلاغ وسيتم مراجعته من الإدارة ✓')),
      );
    }
  }

  Widget _buildReviewPhotoThumb(String rawUrl) {
    final resolved = OtlobhaCustomerApi.resolveMediaUrl(rawUrl);
    if (resolved.startsWith('data:image')) {
      try {
        final b64 = resolved.split(',').last;
        return ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: Image.memory(base64Decode(b64), width: 54, height: 54, fit: BoxFit.cover),
        );
      } catch (_) {
        return const SizedBox.shrink();
      }
    }
    if (resolved.isEmpty) return const SizedBox.shrink();
    return GestureDetector(
      onTap: () => widget.onZoomImage(resolved, widget.productName),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: Image.network(
          resolved,
          width: 54,
          height: 54,
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => const SizedBox.shrink(),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.star_rounded, size: 19, color: Color(0xFFF5A623)),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  _ratingCount > 0
                      ? 'تقييمات المنتج (${_ratingAvg.toStringAsFixed(1)} · $_ratingCount)'
                      : 'تقييمات المنتج',
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w900,
                    color: Color(0xFF0F172A),
                  ),
                ),
              ),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: const Color(0xFFA92224),
                  side: const BorderSide(color: Color(0xFFFECACA)),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  minimumSize: Size.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                onPressed: _openWriteDialog,
                icon: const Icon(Icons.rate_review_outlined, size: 14),
                label: const Text('قيّم المنتج', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800)),
              ),
            ],
          ),
          if (_reviews.length > 1) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                ChoiceChip(
                  label: const Text('الأحدث', style: TextStyle(fontSize: 11)),
                  selected: _sort == 'newest',
                  onSelected: (_) {
                    setState(() => _sort = 'newest');
                    _load();
                  },
                ),
                const SizedBox(width: 6),
                ChoiceChip(
                  label: const Text('الأعلى تقييمًا', style: TextStyle(fontSize: 11)),
                  selected: _sort == 'highest',
                  onSelected: (_) {
                    setState(() => _sort = 'highest');
                    _load();
                  },
                ),
              ],
            ),
          ],
          const SizedBox(height: 8),
          if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 12),
              child: Center(child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))),
            )
          else if (_reviews.isEmpty)
            const Text(
              'لا توجد تقييمات لهذا المنتج بعد. كن أول من يقيّمه بعد شرائه واستلامه.',
              style: TextStyle(fontSize: 11.5, color: Color(0xFF64748B)),
            )
          else
            Column(
              children: _reviews.take(5).map((r) {
                final rating = (r['rating'] as num?)?.toInt() ?? 5;
                final comment = (r['comment'] ?? '').toString().trim();
                final photos = ((r['image_urls'] as List?) ?? (r['images'] as List?) ?? [])
                    .map((e) => e.toString())
                    .toList();
                return Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF8FAFC),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              (r['customer_name_display'] ?? 'عميل اطلبها').toString(),
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF0F172A)),
                            ),
                          ),
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: List.generate(
                              5,
                              (i) => Icon(
                                i < rating ? Icons.star_rounded : Icons.star_border_rounded,
                                size: 13,
                                color: const Color(0xFFF5A623),
                              ),
                            ),
                          ),
                          const SizedBox(width: 4),
                          InkWell(
                            onTap: () => _reportReview((r['id'] ?? '').toString()),
                            child: const Padding(
                              padding: EdgeInsets.all(2),
                              child: Icon(Icons.flag_outlined, size: 14, color: Color(0xFF94A3B8)),
                            ),
                          ),
                        ],
                      ),
                      if (comment.isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Text(
                          comment,
                          style: const TextStyle(fontSize: 11.5, color: Color(0xFF334155), height: 1.4),
                        ),
                      ],
                      if (photos.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: photos.map(_buildReviewPhotoThumb).toList(),
                        ),
                      ],
                    ],
                  ),
                );
              }).toList(),
            ),
        ],
      ),
    );
  }
}

class _AdminProductEditBottomSheet extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String productId;

  const _AdminProductEditBottomSheet({
    required this.api,
    required this.productId,
  });

  @override
  State<_AdminProductEditBottomSheet> createState() => _AdminProductEditBottomSheetState();
}

class _AdminProductEditBottomSheetState extends State<_AdminProductEditBottomSheet> {
  final _nameArCtrl = TextEditingController();
  final _nameEnCtrl = TextEditingController();
  final _basePriceCtrl = TextEditingController();
  final _salePriceCtrl = TextEditingController();
  final _stockCtrl = TextEditingController();
  final _brandCtrl = TextEditingController();
  final _sizeCtrl = TextEditingController();
  final _barcodeCtrl = TextEditingController();
  final _descCtrl = TextEditingController();
  final _imageUrlCtrl = TextEditingController();
  final _weightStepCtrl = TextEditingController(text: '0.25');
  final _minOrderQtyCtrl = TextEditingController(text: '1');
  final _newAddonLabelCtrl = TextEditingController();
  final _newAddonPriceCtrl = TextEditingController(text: '0');

  bool _loading = true;
  bool _saving = false;
  String? _error;
  String _merchantName = '';
  String _selectedCategoryId = '';
  List<Map<String, dynamic>> _categories = [];
  List<Map<String, dynamic>> _addons = [];
  bool _isAvailable = true;
  bool _isOffer = false;
  bool _isWeighted = false;
  String _weightUnit = 'كجم';

  @override
  void initState() {
    super.initState();
    _loadMeta();
  }

  @override
  void dispose() {
    _nameArCtrl.dispose();
    _nameEnCtrl.dispose();
    _basePriceCtrl.dispose();
    _salePriceCtrl.dispose();
    _stockCtrl.dispose();
    _brandCtrl.dispose();
    _sizeCtrl.dispose();
    _barcodeCtrl.dispose();
    _descCtrl.dispose();
    _imageUrlCtrl.dispose();
    _weightStepCtrl.dispose();
    _minOrderQtyCtrl.dispose();
    _newAddonLabelCtrl.dispose();
    _newAddonPriceCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadMeta() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.getCustomerAdminProductEditMeta(widget.productId);
      if (!mounted) return;
      final p = res['product'] is Map
          ? Map<String, dynamic>.from(res['product'] as Map)
          : <String, dynamic>{};
      final cats = ((res['categories'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();

      _merchantName = (p['merchant_name'] ?? '').toString();
      _categories = cats;
      _nameArCtrl.text = (p['name_ar'] ?? '').toString();
      _nameEnCtrl.text = (p['name_en'] ?? '').toString();
      _basePriceCtrl.text = p['base_price'] != null ? '${p['base_price']}' : '0';
      _salePriceCtrl.text =
          p['sale_price'] != null && p['sale_price'].toString().isNotEmpty ? '${p['sale_price']}' : '';
      _stockCtrl.text = p['stock_quantity'] != null ? '${p['stock_quantity']}' : '0';
      _brandCtrl.text = (p['brand'] ?? '').toString();
      _sizeCtrl.text = (p['size_label'] ?? '').toString();
      _barcodeCtrl.text = (p['barcode'] ?? '').toString();
      _descCtrl.text = (p['description'] ?? '').toString();
      _imageUrlCtrl.text = (p['image_url'] ?? '').toString();
      _selectedCategoryId = (p['category_id'] ?? '').toString();
      _isAvailable = p['is_available'] == true || p['is_available'] == 1;
      _isOffer = p['is_offer'] == true || p['is_offer'] == 1;
      _isWeighted = p['is_weighted'] == true || p['is_weighted'] == 1;
      final loadedStep = (p['weight_step'] is num)
          ? (p['weight_step'] as num).toDouble()
          : double.tryParse((p['weight_step'] ?? '').toString());
      _weightStepCtrl.text = (loadedStep != null && loadedStep > 0)
          ? '$loadedStep'
          : (_isWeighted ? '0.25' : '1');
      final rawUnit = (p['weight_unit'] ?? 'كجم').toString().trim();
      _weightUnit = rawUnit.isNotEmpty ? rawUnit : 'كجم';
      final loadedMinQty = (p['min_order_qty'] is num)
          ? (p['min_order_qty'] as num).toDouble()
          : double.tryParse((p['min_order_qty'] ?? '').toString());
      _minOrderQtyCtrl.text = (loadedMinQty != null && loadedMinQty > 0)
          ? '$loadedMinQty'
          : (_isWeighted ? '0.25' : '1');
      _addons = normalizeProductAddonsList(p['addons'], p['addons_text']);

      setState(() => _loading = false);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _pickImageFromGallery() async {
    try {
      final picker = ImagePicker();
      final picked = await picker.pickImage(
        source: ImageSource.gallery,
        maxWidth: 900,
        maxHeight: 900,
        imageQuality: 80,
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      final encoded = base64Encode(bytes);
      final lower = picked.path.toLowerCase();
      final mime = lower.endsWith('.png')
          ? 'image/png'
          : lower.endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
      if (!mounted) return;
      setState(() {
        _imageUrlCtrl.text = 'data:$mime;base64,$encoded';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'تعذر اختيار الصورة من المعرض';
      });
    }
  }

  Future<void> _save() async {
    final nameAr = _nameArCtrl.text.trim();
    if (nameAr.isEmpty) {
      setState(() => _error = 'اسم المنتج بالعربية مطلوب');
      return;
    }
    final basePrice = double.tryParse(_basePriceCtrl.text.trim());
    if (basePrice == null || basePrice < 0) {
      setState(() => _error = 'السعر الأساسي غير صالح');
      return;
    }
    final rawSale = _salePriceCtrl.text.trim();
    final double? salePrice = rawSale.isEmpty ? null : double.tryParse(rawSale);
    if (rawSale.isNotEmpty && (salePrice == null || salePrice < 0 || salePrice > basePrice)) {
      setState(() => _error = 'سعر العرض يجب أن يكون أقل من أو يساوي السعر الأساسي');
      return;
    }
    final stockQty = int.tryParse(_stockCtrl.text.trim()) ?? 0;
    final parsedWeightStep = _isWeighted
        ? (double.tryParse(_weightStepCtrl.text.trim()) ?? -1)
        : 1.0;
    if (_isWeighted && (parsedWeightStep < 0.05 || parsedWeightStep > 10)) {
      setState(() => _error = 'مقدار الزيادة بالوزن يجب أن يكون بين 0.05 و 10');
      return;
    }
    final parsedMinQty = _isWeighted
        ? (double.tryParse(_minOrderQtyCtrl.text.trim()) ?? parsedWeightStep)
        : 1.0;
    if (_isWeighted && (parsedMinQty < 0.05 || parsedMinQty > 100)) {
      setState(() => _error = 'أقل كمية بالوزن غير صالحة');
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final cleanAddons = normalizeProductAddonsList(_addons);
      final res = await widget.api.updateProductAsCustomerAdmin(widget.productId, {
        'name_ar': nameAr,
        'name_en': _nameEnCtrl.text.trim(),
        'base_price': basePrice,
        'sale_price': salePrice,
        'stock_quantity': stockQty < 0 ? 0 : stockQty,
        if (_selectedCategoryId.isNotEmpty) 'category_id': _selectedCategoryId,
        'brand': _brandCtrl.text.trim(),
        'size_label': _sizeCtrl.text.trim(),
        'barcode': _barcodeCtrl.text.trim(),
        'description': _descCtrl.text.trim(),
        'image_url': _imageUrlCtrl.text.trim(),
        'is_available': _isAvailable,
        'is_offer': _isOffer,
        'is_weighted': _isWeighted,
        'weight_step': _isWeighted ? parsedWeightStep : 1,
        'weight_unit': _weightUnit,
        'min_order_qty': _isWeighted ? parsedMinQty : 1,
        'addons': cleanAddons,
        'addons_text': formatMerchantAddonsTextCustomer(cleanAddons),
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          duration: Duration(milliseconds: 1800),
          content: Text('تم حفظ تعديلات المنتج بنجاح'),
        ),
      );
      Navigator.of(context).pop(res);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Widget _buildPreviewThumb(String rawUrl) {
    final trimmed = rawUrl.trim();
    if (trimmed.isEmpty) {
      return const Icon(Icons.image_outlined, color: Color(0xFF94A3B8), size: 26);
    }
    if (trimmed.startsWith('data:image/')) {
      final idx = trimmed.indexOf(',');
      if (idx > 0) {
        try {
          return Image.memory(
            base64Decode(trimmed.substring(idx + 1)),
            fit: BoxFit.contain,
            errorBuilder: (_, __, ___) => const Icon(Icons.broken_image_outlined, color: Color(0xFF94A3B8)),
          );
        } catch (_) {
          return const Icon(Icons.broken_image_outlined, color: Color(0xFF94A3B8));
        }
      }
    }
    final resolved = OtlobhaCustomerApi.resolveMediaUrl(trimmed);
    return Image.network(
      resolved,
      fit: BoxFit.contain,
      errorBuilder: (_, __, ___) => const Icon(Icons.broken_image_outlined, color: Color(0xFF94A3B8)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    final hasValidCategory = _categories.any((c) => (c['id'] ?? '').toString() == _selectedCategoryId);

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Container(
        margin: EdgeInsets.only(top: MediaQuery.of(context).padding.top + 28),
        padding: EdgeInsets.only(bottom: bottomInset),
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              decoration: const BoxDecoration(
                color: Color(0xFFA92224),
                borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: Colors.white.withOpacity(0.18),
                      borderRadius: BorderRadius.circular(11),
                    ),
                    child: const Icon(Icons.edit_rounded, color: Colors.white, size: 18),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'تعديل المنتج (صلاحية الإدارة)',
                          style: TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w900),
                        ),
                        if (_merchantName.isNotEmpty)
                          Text(
                            _merchantName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(color: Color(0xFFFECACA), fontSize: 11, fontWeight: FontWeight.w600),
                          ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: _saving ? null : () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close_rounded, color: Colors.white),
                  ),
                ],
              ),
            ),
            Flexible(
              child: _loading
                  ? const Padding(
                      padding: EdgeInsets.symmetric(vertical: 48),
                      child: CircularProgressIndicator(color: Color(0xFFA92224)),
                    )
                  : SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(16, 14, 16, 20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (_error != null) ...[
                            Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: const Color(0xFFFEF2F2),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(color: const Color(0xFFFECACA)),
                              ),
                              child: Text(
                                _error!,
                                style: const TextStyle(
                                  color: Color(0xFFB91C1C),
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            const SizedBox(height: 12),
                          ],
                          Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: const Color(0xFFF8FAFC),
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(color: const Color(0xFFE2E8F0)),
                            ),
                            child: Row(
                              children: [
                                Container(
                                  width: 58,
                                  height: 58,
                                  decoration: BoxDecoration(
                                    color: Colors.white,
                                    borderRadius: BorderRadius.circular(12),
                                    border: Border.all(color: const Color(0xFFE2E8F0)),
                                  ),
                                  clipBehavior: Clip.antiAlias,
                                  child: _buildPreviewThumb(_imageUrlCtrl.text),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: TextField(
                                    controller: _imageUrlCtrl,
                                    textDirection: TextDirection.ltr,
                                    onChanged: (_) => setState(() {}),
                                    decoration: const InputDecoration(
                                      labelText: 'رابط الصورة',
                                      isDense: true,
                                      border: OutlineInputBorder(),
                                    ),
                                    style: const TextStyle(fontSize: 11.5),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                ElevatedButton.icon(
                                  onPressed: _saving ? null : _pickImageFromGallery,
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor: const Color(0xFF0F172A),
                                    foregroundColor: Colors.white,
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                  ),
                                  icon: const Icon(Icons.photo_library_outlined, size: 16),
                                  label: const Text('صورة', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800)),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _nameArCtrl,
                            decoration: const InputDecoration(
                              labelText: 'اسم المنتج بالعربية *',
                              border: OutlineInputBorder(),
                              isDense: true,
                            ),
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _basePriceCtrl,
                                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                  decoration: const InputDecoration(
                                    labelText: 'السعر الأساسي (ج.م) *',
                                    border: OutlineInputBorder(),
                                    isDense: true,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: TextField(
                                  controller: _salePriceCtrl,
                                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                  decoration: const InputDecoration(
                                    labelText: 'سعر العرض (اختياري)',
                                    border: OutlineInputBorder(),
                                    isDense: true,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _sizeCtrl,
                            decoration: const InputDecoration(
                              labelText: 'الحجم / الوزن',
                              border: OutlineInputBorder(),
                              isDense: true,
                            ),
                          ),
                          const SizedBox(height: 10),
                          if (_categories.isNotEmpty) ...[
                            DropdownButtonFormField<String>(
                              value: hasValidCategory ? _selectedCategoryId : null,
                              isExpanded: true,
                              decoration: const InputDecoration(
                                labelText: 'القسم داخل المتجر',
                                border: OutlineInputBorder(),
                                isDense: true,
                              ),
                              items: _categories
                                  .map(
                                    (c) => DropdownMenuItem<String>(
                                      value: (c['id'] ?? '').toString(),
                                      child: Text(
                                        (c['full_path_ar'] ?? c['name_ar'] ?? '').toString(),
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(fontSize: 12.5),
                                      ),
                                    ),
                                  )
                                  .toList(),
                              onChanged: (v) {
                                if (v != null) setState(() => _selectedCategoryId = v);
                              },
                            ),
                            const SizedBox(height: 10),
                          ],
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _brandCtrl,
                                  decoration: const InputDecoration(
                                    labelText: 'الماركة',
                                    border: OutlineInputBorder(),
                                    isDense: true,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: TextField(
                                  controller: _barcodeCtrl,
                                  textDirection: TextDirection.ltr,
                                  decoration: const InputDecoration(
                                    labelText: 'الباركود',
                                    border: OutlineInputBorder(),
                                    isDense: true,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _nameEnCtrl,
                            textDirection: TextDirection.ltr,
                            decoration: const InputDecoration(
                              labelText: 'الاسم بالإنجليزية',
                              border: OutlineInputBorder(),
                              isDense: true,
                            ),
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _descCtrl,
                            maxLines: 2,
                            decoration: const InputDecoration(
                              labelText: 'وصف المنتج',
                              border: OutlineInputBorder(),
                              isDense: true,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              Expanded(
                                child: CheckboxListTile(
                                  contentPadding: EdgeInsets.zero,
                                  dense: true,
                                  activeColor: const Color(0xFFA92224),
                                  title: const Text('متاح للطلب', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800)),
                                  value: _isAvailable,
                                  onChanged: (v) => setState(() => _isAvailable = v ?? true),
                                ),
                              ),
                              Expanded(
                                child: CheckboxListTile(
                                  contentPadding: EdgeInsets.zero,
                                  dense: true,
                                  activeColor: const Color(0xFFA92224),
                                  title: const Text('ضمن العروض', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800)),
                                  value: _isOffer,
                                  onChanged: (v) => setState(() => _isOffer = v ?? false),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: const Color(0xFFF8FAFC),
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(color: const Color(0xFFE2E8F0)),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Row(
                                  children: [
                                    const Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            'البيع بالوزن',
                                            style: TextStyle(
                                              fontSize: 12.5,
                                              fontWeight: FontWeight.w900,
                                              color: Color(0xFF0F172A),
                                            ),
                                          ),
                                          SizedBox(height: 2),
                                          Text(
                                            'فعّل الخيار إذا كان المنتج يُباع بالربع أو النصف أو الكيلو',
                                            style: TextStyle(
                                              fontSize: 10.5,
                                              color: Color(0xFF64748B),
                                              fontWeight: FontWeight.w600,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    Switch(
                                      value: _isWeighted,
                                      activeColor: const Color(0xFFA92224),
                                      onChanged: (val) {
                                        setState(() {
                                          _isWeighted = val;
                                          if (val) {
                                            final cur = double.tryParse(_weightStepCtrl.text.trim()) ?? 0;
                                            if (cur <= 0 || cur >= 1) {
                                              _weightStepCtrl.text = '0.25';
                                              _minOrderQtyCtrl.text = '0.25';
                                            }
                                            if (_weightUnit.trim().isEmpty) _weightUnit = 'كجم';
                                          } else {
                                            _minOrderQtyCtrl.text = '1';
                                          }
                                        });
                                      },
                                    ),
                                  ],
                                ),
                                if (_isWeighted) ...[
                                  const SizedBox(height: 8),
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 6,
                                    children: [
                                      for (final opt in const [
                                        {'v': '0.25', 'l': 'ربع (0.25)'},
                                        {'v': '0.5', 'l': 'نص (0.5)'},
                                        {'v': '1', 'l': 'واحد (1)'},
                                      ])
                                        ChoiceChip(
                                          label: Text(
                                            opt['l']!,
                                            style: TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.w800,
                                              color: _weightStepCtrl.text.trim() == opt['v']
                                                  ? Colors.white
                                                  : const Color(0xFF334155),
                                            ),
                                          ),
                                          selected: _weightStepCtrl.text.trim() == opt['v'],
                                          selectedColor: const Color(0xFFA92224),
                                          backgroundColor: Colors.white,
                                          onSelected: (_) {
                                            setState(() {
                                              _weightStepCtrl.text = opt['v']!;
                                              _minOrderQtyCtrl.text = opt['v']!;
                                            });
                                          },
                                        ),
                                    ],
                                  ),
                                  const SizedBox(height: 10),
                                  Row(
                                    children: [
                                      Expanded(
                                        child: TextField(
                                          controller: _weightStepCtrl,
                                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                          decoration: const InputDecoration(
                                            labelText: 'الزيادة',
                                            border: OutlineInputBorder(),
                                            isDense: true,
                                            filled: true,
                                            fillColor: Colors.white,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      Expanded(
                                        child: DropdownButtonFormField<String>(
                                          value: const ['كجم', 'جم', 'لتر', 'علبة'].contains(_weightUnit)
                                              ? _weightUnit
                                              : 'كجم',
                                          isExpanded: true,
                                          decoration: const InputDecoration(
                                            labelText: 'الوحدة',
                                            border: OutlineInputBorder(),
                                            isDense: true,
                                            filled: true,
                                            fillColor: Colors.white,
                                          ),
                                          items: const ['كجم', 'جم', 'لتر', 'علبة']
                                              .map((u) => DropdownMenuItem<String>(value: u, child: Text(u)))
                                              .toList(),
                                          onChanged: (v) {
                                            if (v != null) setState(() => _weightUnit = v);
                                          },
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      Expanded(
                                        child: TextField(
                                          controller: _minOrderQtyCtrl,
                                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                          decoration: const InputDecoration(
                                            labelText: 'أقل كمية',
                                            border: OutlineInputBorder(),
                                            isDense: true,
                                            filled: true,
                                            fillColor: Colors.white,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          ),
                          const SizedBox(height: 10),
                          _buildAdminAddonsEditorCard(),
                          const SizedBox(height: 12),
                          SizedBox(
                            height: 48,
                            child: ElevatedButton.icon(
                              onPressed: _saving ? null : _save,
                              style: ElevatedButton.styleFrom(
                                backgroundColor: const Color(0xFFA92224),
                                foregroundColor: Colors.white,
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                              ),
                              icon: _saving
                                  ? const SizedBox(
                                      width: 18,
                                      height: 18,
                                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                    )
                                  : const Icon(Icons.save_rounded, size: 18),
                              label: Text(
                                _saving ? 'جاري الحفظ...' : 'حفظ التعديلات',
                                style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w900),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildAdminAddonsEditorCard() {
    const presets = [
      {'label': 'إضافة كاتشب', 'price': 5.0},
      {'label': 'إضافة شطة', 'price': 0.0},
      {'label': 'بدون مخلل', 'price': 0.0},
      {'label': 'بدون خس', 'price': 0.0},
      {'label': 'جبنة زيادة', 'price': 15.0},
    ];
    final existingKeys = _addons
        .map((a) => normalizeAddonLabelKey((a['label'] ?? a['name_ar'] ?? '').toString()))
        .toSet();

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFBEB),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFFFDE68A)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.playlist_add_check_rounded, size: 18, color: Color(0xFFB45309)),
              const SizedBox(width: 6),
              const Expanded(
                child: Text(
                  'إضافات وخيارات المنتج (بسعر أو مجانًا)',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900, color: Color(0xFF78350F)),
                ),
              ),
              Text(
                '${_addons.length} خيار',
                style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Color(0xFF92400E)),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: presets.map((preset) {
              final label = preset['label'].toString();
              final price = (preset['price'] as num).toDouble();
              final added = existingKeys.contains(normalizeAddonLabelKey(label));
              return ActionChip(
                backgroundColor: added ? const Color(0xFFECFDF5) : Colors.white,
                side: BorderSide(color: added ? const Color(0xFFA7F3D0) : const Color(0xFFFDE68A)),
                label: Text(
                  price > 0 ? '$label (+${price.toInt()} ج)' : '$label (مجانًا)',
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w800,
                    color: added ? const Color(0xFF047857) : const Color(0xFF78350F),
                  ),
                ),
                onPressed: () {
                  if (added) return;
                  setState(() {
                    _addons = [
                      ..._addons,
                      {'label': label, 'name_ar': label, 'price': price},
                    ];
                  });
                },
              );
            }).toList(),
          ),
          if (_addons.isNotEmpty) ...[
            const SizedBox(height: 8),
            ...List.generate(_addons.length, (i) {
              final item = _addons[i];
              final label = (item['label'] ?? item['name_ar'] ?? '').toString();
              final price = item['price'] is num
                  ? (item['price'] as num).toDouble()
                  : (double.tryParse('${item['price'] ?? 0}') ?? 0.0);
              return Container(
                margin: const EdgeInsets.only(bottom: 6),
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        label,
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF0F172A)),
                      ),
                    ),
                    Text(
                      formatAddonPriceTag(price),
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w900,
                        color: price > 0 ? const Color(0xFFA92224) : const Color(0xFF047857),
                      ),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      icon: const Icon(Icons.delete_outline_rounded, size: 18, color: Color(0xFFDC2626)),
                      onPressed: () {
                        setState(() {
                          _addons = List<Map<String, dynamic>>.from(_addons)..removeAt(i);
                        });
                      },
                    ),
                  ],
                ),
              );
            }),
          ],
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                flex: 5,
                child: TextField(
                  controller: _newAddonLabelCtrl,
                  decoration: const InputDecoration(
                    labelText: 'اسم الإضافة (مثال: بدون ثوم)',
                    border: OutlineInputBorder(),
                    isDense: true,
                    filled: true,
                    fillColor: Colors.white,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                flex: 3,
                child: TextField(
                  controller: _newAddonPriceCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(
                    labelText: 'السعر (0 مجانًا)',
                    border: OutlineInputBorder(),
                    isDense: true,
                    filled: true,
                    fillColor: Colors.white,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: const Color(0xFFA92224),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                ),
                onPressed: () {
                  final label = _newAddonLabelCtrl.text.trim();
                  if (label.isEmpty) return;
                  final price = double.tryParse(_newAddonPriceCtrl.text.trim().replaceAll(',', '.')) ?? 0.0;
                  final key = normalizeAddonLabelKey(label);
                  setState(() {
                    final next = List<Map<String, dynamic>>.from(_addons)
                      ..removeWhere((a) => normalizeAddonLabelKey((a['label'] ?? a['name_ar'] ?? '').toString()) == key)
                      ..add({'label': label, 'name_ar': label, 'price': price > 0 ? price : 0.0});
                    _addons = next;
                  });
                  _newAddonLabelCtrl.clear();
                  _newAddonPriceCtrl.text = '0';
                },
                child: const Text('أضف', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w900)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

