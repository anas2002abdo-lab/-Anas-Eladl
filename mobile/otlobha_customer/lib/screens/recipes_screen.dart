import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api_client.dart';
import '../widgets/cached_catalog_image.dart';

class RecipesHubScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final void Function(List<Map<String, dynamic>> selectedItems) onAddItemsToCart;

  const RecipesHubScreen({
    super.key,
    required this.api,
    required this.onAddItemsToCart,
  });

  @override
  State<RecipesHubScreen> createState() => _RecipesHubScreenState();
}

class _RecipesHubScreenState extends State<RecipesHubScreen> {
  static const Color _brandCrimson = Color(0xFFA92224);
  static const Color _brandTint = Color(0xFFFFF5F5);
  static const Color _canvasBg = Color(0xFFFFFFFF);

  final TextEditingController _searchCtrl = TextEditingController();
  final FocusNode _searchFocus = FocusNode();

  bool _loading = true;
  bool _searchOpen = false;
  String? _error;
  List<Map<String, dynamic>> _allRecipes = [];
  List<String> _categories = [];
  String _selectedCategory = 'all';

  @override
  void initState() {
    super.initState();
    _loadRecipes();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _searchFocus.dispose();
    super.dispose();
  }

  Future<void> _loadRecipes() async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.getRecipes(q: '', category: 'all');
      if (!mounted) return;
      final list = ((res['recipes'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();

      final catSet = <String>{};
      for (final raw in ((res['categories'] as List?) ?? [])) {
        final c = raw.toString().trim();
        if (c.isNotEmpty) catSet.add(c);
      }
      for (final r in list) {
        final c = (r['category_ar'] ?? '').toString().trim();
        if (c.isNotEmpty) catSet.add(c);
      }

      setState(() {
        _allRecipes = list;
        _categories = catSet.toList();
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'تعذر تحميل الوصفات حاليًا، حاول مرة أخرى';
        _loading = false;
      });
    }
  }

  Map<String, int> _categoryCounts() {
    final map = <String, int>{};
    for (final r in _allRecipes) {
      final cat = (r['category_ar'] ?? 'وصفات متنوعة').toString().trim();
      final key = cat.isEmpty ? 'وصفات متنوعة' : cat;
      map[key] = (map[key] ?? 0) + 1;
    }
    return map;
  }

  List<MapEntry<String, List<Map<String, dynamic>>>> _groupedRecipes() {
    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = _allRecipes.where((r) {
      final rawCat = (r['category_ar'] ?? '').toString().trim();
      final cat = rawCat.isEmpty ? 'وصفات متنوعة' : rawCat;
      if (_selectedCategory != 'all' && cat != _selectedCategory) return false;
      if (q.isEmpty) return true;
      final title = (r['title_ar'] ?? '').toString().toLowerCase();
      final desc = (r['description_ar'] ?? '').toString().toLowerCase();
      final src = (r['source_name'] ?? '').toString().toLowerCase();
      return title.contains(q) || desc.contains(q) || cat.toLowerCase().contains(q) || src.contains(q);
    }).toList();

    final grouped = <String, List<Map<String, dynamic>>>{};
    for (final c in _categories) {
      grouped[c] = [];
    }
    for (final r in filtered) {
      final rawCat = (r['category_ar'] ?? '').toString().trim();
      final cat = rawCat.isEmpty ? 'وصفات متنوعة' : rawCat;
      grouped.putIfAbsent(cat, () => []).add(r);
    }

    return grouped.entries.where((e) => e.value.isNotEmpty).toList();
  }

  void _openRecipeDetail(Map<String, dynamic> recipe) {
    final id = (recipe['id'] ?? '').toString();
    if (id.isEmpty) return;
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => RecipeDetailScreen(
          api: widget.api,
          recipeId: id,
          initialTitle: (recipe['title_ar'] ?? '').toString(),
          onAddItemsToCart: (items) {
            widget.onAddItemsToCart(items);
            if (Navigator.of(context).canPop()) {
              Navigator.of(context).pop();
            }
          },
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final counts = _categoryCounts();
    final sections = _groupedRecipes();

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _canvasBg,
        body: SafeArea(
          bottom: false,
          child: Column(
            children: [
              // Single-Row Top Bar: Back + Category Chips w/ Counts + Search Trigger
              Container(
                color: Colors.white,
                padding: const EdgeInsets.fromLTRB(8, 8, 8, 10),
                child: Column(
                  children: [
                    Row(
                      children: [
                        // Back arrow (RTL right)
                        IconButton(
                          onPressed: () => Navigator.of(context).maybePop(),
                          icon: const Icon(
                            Icons.chevron_right_rounded,
                            size: 28,
                            color: Color(0xFF0F172A),
                          ),
                          tooltip: 'رجوع',
                          constraints: const BoxConstraints(minWidth: 40, minHeight: 40),
                          padding: EdgeInsets.zero,
                        ),
                        const SizedBox(width: 2),
                        // Horizontal Scrollable Categories w/ Icons & Count Circles
                        Expanded(
                          child: SizedBox(
                            height: 40,
                            child: ListView(
                              scrollDirection: Axis.horizontal,
                              physics: const BouncingScrollPhysics(),
                              children: [
                                _buildCategoryPill('all', 'الكل', _allRecipes.length),
                                for (final cat in _categories)
                                  _buildCategoryPill(cat, cat, counts[cat] ?? 0),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 4),
                        // Search Trigger (RTL left)
                        InkWell(
                          onTap: () {
                            setState(() {
                              if (_searchOpen && _searchCtrl.text.isNotEmpty) {
                                _searchCtrl.clear();
                              }
                              _searchOpen = !_searchOpen;
                            });
                            if (_searchOpen) {
                              Future.delayed(const Duration(milliseconds: 60), () {
                                if (mounted) _searchFocus.requestFocus();
                              });
                            }
                          },
                          borderRadius: BorderRadius.circular(20),
                          child: Container(
                            width: 40,
                            height: 40,
                            decoration: BoxDecoration(
                              color: _searchOpen || _searchCtrl.text.isNotEmpty
                                  ? _brandTint
                                  : Colors.transparent,
                              shape: BoxShape.circle,
                            ),
                            child: Icon(
                              _searchOpen ? Icons.close_rounded : Icons.search_rounded,
                              size: 22,
                              color: _searchOpen || _searchCtrl.text.isNotEmpty
                                  ? _brandCrimson
                                  : const Color(0xFF0F172A),
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (_searchOpen) ...[
                      const SizedBox(height: 8),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        child: TextField(
                          controller: _searchCtrl,
                          focusNode: _searchFocus,
                          onChanged: (_) => setState(() {}),
                          decoration: InputDecoration(
                            hintText: 'ابحث عن وصفة أو أكلة...',
                            hintStyle: const TextStyle(fontSize: 13, color: Color(0xFF94A3B8)),
                            prefixIcon: const Icon(Icons.search_rounded, color: _brandCrimson, size: 20),
                            suffixIcon: _searchCtrl.text.isNotEmpty
                                ? IconButton(
                                    icon: const Icon(Icons.close_rounded, size: 18),
                                    onPressed: () {
                                      _searchCtrl.clear();
                                      setState(() {});
                                    },
                                  )
                                : null,
                            filled: true,
                            fillColor: const Color(0xFFF6F7F9),
                            contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            border: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(14),
                              borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
                            ),
                            enabledBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(14),
                              borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
                            ),
                            focusedBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(14),
                              borderSide: const BorderSide(color: _brandCrimson, width: 1.4),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const Divider(height: 1, color: Color(0xFFF1F5F9)),

              // Body Content
              Expanded(
                child: _loading
                    ? const Center(child: CircularProgressIndicator(color: _brandCrimson))
                    : _error != null
                        ? Center(
                            child: Padding(
                              padding: const EdgeInsets.all(24),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Icon(Icons.wifi_off_rounded, size: 42, color: Color(0xFF94A3B8)),
                                  const SizedBox(height: 10),
                                  Text(
                                    _error!,
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(fontWeight: FontWeight.w700, color: Color(0xFF475569)),
                                  ),
                                  const SizedBox(height: 12),
                                  ElevatedButton(
                                    onPressed: _loadRecipes,
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: _brandCrimson,
                                      foregroundColor: Colors.white,
                                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                    ),
                                    child: const Text('إعادة المحاولة'),
                                  ),
                                ],
                              ),
                            ),
                          )
                        : sections.isEmpty
                            ? Center(
                                child: Padding(
                                  padding: const EdgeInsets.all(28),
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      const Icon(Icons.restaurant_menu_rounded, size: 44, color: Color(0xFFCBD5E1)),
                                      const SizedBox(height: 10),
                                      const Text(
                                        'لا توجد وصفات مطابقة لبحثك حاليًا',
                                        style: TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF475569)),
                                      ),
                                      if (_selectedCategory != 'all' || _searchCtrl.text.isNotEmpty) ...[
                                        const SizedBox(height: 12),
                                        ElevatedButton(
                                          onPressed: () {
                                            setState(() {
                                              _selectedCategory = 'all';
                                              _searchCtrl.clear();
                                            });
                                          },
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor: _brandCrimson,
                                            foregroundColor: Colors.white,
                                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                          ),
                                          child: const Text('عرض كل الوصفات'),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              )
                            : RefreshIndicator(
                                color: _brandCrimson,
                                onRefresh: _loadRecipes,
                                child: ListView(
                                  padding: const EdgeInsets.fromLTRB(14, 14, 14, 32),
                                  physics: const AlwaysScrollableScrollPhysics(
                                    parent: BouncingScrollPhysics(),
                                  ),
                                  children: [
                                    for (int sIdx = 0; sIdx < sections.length; sIdx++) ...[
                                      _buildSectionHeader(sections[sIdx].key),
                                      const SizedBox(height: 12),
                                      _buildTwoColumnGrid(sections[sIdx].value),
                                      if (sIdx < sections.length - 1) const SizedBox(height: 22),
                                    ],
                                  ],
                                ),
                              ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildCategoryPill(String value, String label, int count) {
    final selected = _selectedCategory == value;
    return Padding(
      padding: const EdgeInsetsDirectional.only(end: 8),
      child: InkWell(
        onTap: () => setState(() => _selectedCategory = value),
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 11),
          decoration: BoxDecoration(
            color: selected ? _brandTint : Colors.white,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected ? _brandCrimson : const Color(0xFFE2E8F0),
              width: selected ? 1.5 : 1.0,
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.restaurant_rounded,
                size: 16,
                color: selected ? _brandCrimson : const Color(0xFF64748B),
              ),
              const SizedBox(width: 6),
              Text(
                label,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w800,
                  color: selected ? _brandCrimson : const Color(0xFF334155),
                ),
              ),
              const SizedBox(width: 6),
              Container(
                constraints: const BoxConstraints(minWidth: 22, minHeight: 22),
                padding: const EdgeInsets.symmetric(horizontal: 5),
                decoration: BoxDecoration(
                  color: selected ? _brandCrimson : const Color(0xFFF1F5F9),
                  borderRadius: BorderRadius.circular(11),
                ),
                alignment: Alignment.center,
                child: Text(
                  '$count',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w900,
                    color: selected ? Colors.white : const Color(0xFF64748B),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildSectionHeader(String category) {
    return Row(
      children: [
        const Icon(Icons.restaurant_rounded, size: 20, color: _brandCrimson),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            category,
            style: const TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w900,
              color: Color(0xFF0F172A),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildTwoColumnGrid(List<Map<String, dynamic>> items) {
    final rows = <Widget>[];
    for (int i = 0; i < items.length; i += 2) {
      final first = items[i];
      final second = (i + 1 < items.length) ? items[i + 1] : null;
      rows.add(
        Padding(
          padding: EdgeInsets.only(bottom: i + 2 < items.length ? 18 : 0),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: _buildPortraitRecipeCard(first)),
              const SizedBox(width: 12),
              Expanded(
                child: second != null
                    ? _buildPortraitRecipeCard(second)
                    : const SizedBox.shrink(),
              ),
            ],
          ),
        ),
      );
    }
    return Column(children: rows);
  }

  Widget _buildPortraitRecipeCard(Map<String, dynamic> recipe) {
    final imgUrl = OtlobhaCustomerApi.resolveMediaUrl((recipe['image_url'] ?? '').toString());
    final title = (recipe['title_ar'] ?? '').toString();
    final source = (recipe['source_name'] ?? 'وصفات اطلبها').toString();
    final prepMinutes = int.tryParse('${recipe['prep_time_minutes'] ?? 30}') ?? 30;
    final servings = int.tryParse('${recipe['servings'] ?? 2}') ?? 2;
    final productsCount = int.tryParse('${recipe['products_count'] ?? 0}') ?? 0;
    final hasVideo = (recipe['video_url'] ?? '').toString().trim().isNotEmpty;
    final estTotal = double.tryParse('${recipe['estimated_total'] ?? 0}') ?? 0;
    final priceFixed = estTotal.toStringAsFixed(2);
    final priceParts = priceFixed.split('.');

    return InkWell(
      onTap: () => _openRecipeDetail(recipe),
      borderRadius: BorderRadius.circular(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Portrait Rounded Image (4:5 aspect ratio)
          AspectRatio(
            aspectRatio: 4 / 5,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(20),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  if (imgUrl.isNotEmpty)
                    CachedCatalogImage(
                      imgUrl,
                      mediaWidth: 720,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => _imageFallback(),
                    )
                  else
                    _imageFallback(),
                  // Subtle bottom scrim
                  Positioned(
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: 60,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: [
                            Colors.transparent,
                            Colors.black.withOpacity(0.32),
                          ],
                        ),
                      ),
                    ),
                  ),
                  // Top-Left Video Badge
                  if (hasVideo)
                    Positioned(
                      top: 9,
                      left: 9,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(
                          color: Colors.black.withOpacity(0.62),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.play_arrow_rounded, color: Colors.white, size: 13),
                            SizedBox(width: 2),
                            Text(
                              'فيديو',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 10.5,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  // Bottom-Right Floating Source Pill
                  Positioned(
                    bottom: 9,
                    right: 9,
                    left: 9,
                    child: Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: Container(
                        padding: const EdgeInsetsDirectional.fromSTEB(4, 3, 10, 3),
                        decoration: BoxDecoration(
                          color: Colors.white.withOpacity(0.95),
                          borderRadius: BorderRadius.circular(20),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withOpacity(0.10),
                              blurRadius: 6,
                              offset: const Offset(0, 2),
                            ),
                          ],
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: 20,
                              height: 20,
                              decoration: BoxDecoration(
                                color: _brandTint,
                                shape: BoxShape.circle,
                                border: Border.all(color: _brandCrimson.withOpacity(0.2)),
                              ),
                              child: const Icon(
                                Icons.restaurant_rounded,
                                size: 11,
                                color: _brandCrimson,
                              ),
                            ),
                            const SizedBox(width: 5),
                            Flexible(
                              child: Text(
                                source,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w800,
                                  color: Color(0xFF1E293B),
                                ),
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
          ),
          const SizedBox(height: 8),
          // Recipe Title
          Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w900,
              color: Color(0xFF0F172A),
            ),
          ),
          const SizedBox(height: 6),
          // 3 Compact Stat Chips in One Row
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: AlignmentDirectional.centerStart,
            child: Row(
              children: [
                _statChip(Icons.timer_outlined, '$prepMinutes د'),
                const SizedBox(width: 5),
                _statChip(Icons.shopping_bag_outlined, '$productsCount'),
                const SizedBox(width: 5),
                _statChip(Icons.people_outline_rounded, '$servings'),
              ],
            ),
          ),
          const SizedBox(height: 6),
          // Estimated Price Line
          if (estTotal > 0)
            Row(
              crossAxisAlignment: CrossAxisAlignment.baseline,
              textBaseline: TextBaseline.alphabetic,
              children: [
                const Text(
                  '≈ ',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: _brandCrimson,
                  ),
                ),
                Text(
                  priceParts[0],
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w900,
                    color: _brandCrimson,
                  ),
                ),
                Text(
                  '.${priceParts[1]}',
                  style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: _brandCrimson,
                  ),
                ),
                const SizedBox(width: 3),
                const Text(
                  'ج.م',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: _brandCrimson,
                  ),
                ),
              ],
            )
          else
            const Text(
              'حسب اختيارك',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w800,
                color: Color(0xFF64748B),
              ),
            ),
        ],
      ),
    );
  }

  Widget _statChip(IconData icon, String label) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(
        color: _brandTint,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 12.5, color: _brandCrimson),
          const SizedBox(width: 3),
          Text(
            label,
            style: const TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w800,
              color: Color(0xFF1E293B),
            ),
          ),
        ],
      ),
    );
  }

  Widget _imageFallback() {
    return Container(
      color: const Color(0xFFF1F5F9),
      alignment: Alignment.center,
      child: const Icon(Icons.restaurant_menu_rounded, size: 40, color: Color(0xFF94A3B8)),
    );
  }
}

class _IngredientSelection {
  final String? productId;
  final double qty;
  final bool haveAtHome;
  final bool removed;

  const _IngredientSelection({
    required this.productId,
    required this.qty,
    required this.haveAtHome,
    required this.removed,
  });

  _IngredientSelection copyWith({
    String? productId,
    double? qty,
    bool? haveAtHome,
    bool? removed,
  }) {
    return _IngredientSelection(
      productId: productId ?? this.productId,
      qty: qty ?? this.qty,
      haveAtHome: haveAtHome ?? this.haveAtHome,
      removed: removed ?? this.removed,
    );
  }
}

class RecipeDetailScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String recipeId;
  final String initialTitle;
  final void Function(List<Map<String, dynamic>> selectedItems) onAddItemsToCart;

  const RecipeDetailScreen({
    super.key,
    required this.api,
    required this.recipeId,
    this.initialTitle = '',
    required this.onAddItemsToCart,
  });

  @override
  State<RecipeDetailScreen> createState() => _RecipeDetailScreenState();
}

class _RecipeDetailScreenState extends State<RecipeDetailScreen> {
  static const Color _brandCrimson = Color(0xFFA92224);
  static const Color _brandTint = Color(0xFFFFF5F5);
  static const Color _canvasBg = Color(0xFFF8F9FB);

  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _recipe;
  int _activeTab = 0; // 0 = تسوق المكونات, 1 = اطبخ خطوة بخطوة

  // Ingredient shopping state (preserved across tab switches)
  final Map<String, _IngredientSelection> _selections = {};

  // Step-by-step cooking state (preserved across tab switches)
  final Set<String> _completedSteps = {};
  final Map<String, int> _timerRemaining = {};
  final Set<String> _runningTimers = {};
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    _loadDetail();
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || _runningTimers.isEmpty) return;
      final finished = <String>[];
      setState(() {
        for (final stepId in _runningTimers.toList()) {
          final rem = _timerRemaining[stepId] ?? 0;
          if (rem <= 1) {
            _timerRemaining[stepId] = 0;
            _runningTimers.remove(stepId);
            finished.add(stepId);
          } else {
            _timerRemaining[stepId] = rem - 1;
          }
        }
      });
      if (finished.isNotEmpty && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('انتهى وقت خطوة التحضير!'),
            backgroundColor: Color(0xFF059669),
            duration: Duration(seconds: 3),
          ),
        );
      }
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  Future<void> _loadDetail() async {
    if (!mounted) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.getRecipeDetail(widget.recipeId);
      if (!mounted) return;
      final recipe = res['recipe'] is Map
          ? Map<String, dynamic>.from(res['recipe'] as Map)
          : Map<String, dynamic>.from(res);

      _selections.clear();
      _timerRemaining.clear();

      final groups = ((recipe['groups'] as List?) ?? []).whereType<Map>();
      for (final g in groups) {
        final ings = ((g['ingredients'] as List?) ?? []).whereType<Map>();
        for (final ing in ings) {
          final ingMap = Map<String, dynamic>.from(ing);
          final ingId = (ingMap['id'] ?? '').toString();
          final allOpts = _allOptionsForIngredient(ingMap);

          Map<String, dynamic>? picked;
          final defProdId = (ingMap['default_product_id'] ?? '').toString();
          if (defProdId.isNotEmpty) {
            picked = allOpts.cast<Map<String, dynamic>?>().firstWhere(
                  (p) =>
                      p != null &&
                      (p['product_id'] ?? '').toString() == defProdId &&
                      p['is_available'] == true,
                  orElse: () => null,
                );
          }
          picked ??= allOpts.cast<Map<String, dynamic>?>().firstWhere(
                (p) => p != null && p['is_available'] == true && p['is_recommended'] == true,
                orElse: () => null,
              );
          picked ??= allOpts.cast<Map<String, dynamic>?>().firstWhere(
                (p) => p != null && p['is_available'] == true,
                orElse: () => null,
              );

          final isWeighted = _isWeightedProduct(picked);
          final step = _weightStepFor(picked);
          final defaultQtyRaw = double.tryParse(
                '${picked?['default_qty'] ?? picked?['default_quantity'] ?? (isWeighted ? step : 1)}',
              ) ??
              (isWeighted ? step : 1.0);
          final defaultQty = isWeighted
              ? double.parse(
                  (defaultQtyRaw >= step ? defaultQtyRaw : step).clamp(step, 20.0).toStringAsFixed(3),
                )
              : defaultQtyRaw.round().clamp(1, 50).toDouble();

          _selections[ingId] = _IngredientSelection(
            productId: picked != null ? (picked['product_id'] ?? '').toString() : null,
            qty: defaultQty,
            haveAtHome: false,
            removed: false,
          );
        }
      }

      final steps = ((recipe['steps'] as List?) ?? []).whereType<Map>();
      for (final s in steps) {
        final sid = (s['id'] ?? '').toString();
        final secs = int.tryParse('${s['timer_seconds'] ?? 0}') ?? 0;
        if (secs > 0) {
          _timerRemaining[sid] = secs;
        }
      }

      setState(() {
        _recipe = recipe;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'تعذر تحميل تفاصيل الوصفة، حاول مرة أخرى';
        _loading = false;
      });
    }
  }

  bool _isWeightedProduct(Map<String, dynamic>? prod) {
    if (prod == null) return false;
    return prod['is_weighted'] == true || prod['is_weighted'] == 1;
  }

  double _weightStepFor(Map<String, dynamic>? prod) {
    if (!_isWeightedProduct(prod)) return 1.0;
    final raw = prod?['weight_step'];
    final parsed = raw is num ? raw.toDouble() : (double.tryParse('${raw ?? ''}') ?? 0.25);
    if (parsed <= 0) return 0.25;
    return parsed < 0.25 ? parsed.clamp(0.05, 0.25).toDouble() : 0.25;
  }

  String _weightUnitFor(Map<String, dynamic>? prod) {
    final u = (prod?['weight_unit'] ?? '').toString().trim();
    return u.isNotEmpty ? u : 'كجم';
  }

  String _formatQtyLabel(double qty, bool isWeighted, String unit) {
    final clean = double.parse(qty.toStringAsFixed(3));
    if (!isWeighted) return '${clean.round()}';
    final numStr = clean == clean.roundToDouble()
        ? '${clean.round()}'
        : clean.toStringAsFixed(2).replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '');
    return '$numStr $unit';
  }

  List<Map<String, dynamic>> _allOptionsForIngredient(Map<String, dynamic> ing) {
    final products = ((ing['products'] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final alts = ((ing['suggested_alternatives'] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final seen = <String>{};
    final out = <Map<String, dynamic>>[];
    for (final p in [...products, ...alts]) {
      final pid = (p['product_id'] ?? '').toString();
      if (pid.isNotEmpty && seen.add(pid)) {
        out.add(p);
      }
    }
    return out;
  }

  List<Map<String, dynamic>> _computeSelectedCartItems() {
    if (_recipe == null) return const [];
    final out = <Map<String, dynamic>>[];
    final groups = ((_recipe!['groups'] as List?) ?? []).whereType<Map>();
    for (final g in groups) {
      final ings = ((g['ingredients'] as List?) ?? []).whereType<Map>();
      for (final ing in ings) {
        final ingMap = Map<String, dynamic>.from(ing);
        final ingId = (ingMap['id'] ?? '').toString();
        final sel = _selections[ingId];
        if (sel == null || sel.haveAtHome || sel.removed || sel.productId == null || sel.qty <= 0) {
          continue;
        }
        final opts = _allOptionsForIngredient(ingMap);
        final prod = opts.cast<Map<String, dynamic>?>().firstWhere(
              (p) =>
                  p != null &&
                  (p['product_id'] ?? '').toString() == sel.productId &&
                  p['is_available'] == true,
              orElse: () => null,
            );
        if (prod == null) continue;
        out.add({
          'product': prod,
          'qty': sel.qty,
        });
      }
    }
    return out;
  }

  String _formatTimer(int seconds) {
    final s = seconds.clamp(0, 86400).toInt();
    final m = (s ~/ 60).toString().padLeft(2, '0');
    final r = (s % 60).toString().padLeft(2, '0');
    return '$m:$r';
  }

  Future<void> _openVideoUrl(String url) async {
    final uri = Uri.tryParse(url.trim());
    if (uri == null) return;
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    }
  }

  Future<void> _shareRecipe(Map<String, dynamic> recipe) async {
    final title = (recipe['title_ar'] ?? '').toString();
    final text = '$title — تسوّق مكوناتها واطبخها خطوة بخطوة على تطبيق اطلبها';
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('تم نسخ تفاصيل الوصفة للمشاركة'),
        duration: Duration(seconds: 2),
      ),
    );
  }

  void _selectProduct(String ingId, Map<String, dynamic> prod) {
    if (prod['is_available'] != true) return;
    final pid = (prod['product_id'] ?? '').toString();
    final prev = _selections[ingId];
    final isWeighted = _isWeightedProduct(prod);
    final step = _weightStepFor(prod);
    final defRaw = double.tryParse(
          '${prod['default_qty'] ?? prod['default_quantity'] ?? (isWeighted ? step : 1)}',
        ) ??
        (isWeighted ? step : 1.0);
    final initQty = isWeighted
        ? double.parse((defRaw >= step ? defRaw : step).clamp(step, 20.0).toStringAsFixed(3))
        : defRaw.round().clamp(1, 50).toDouble();

    final sameAlreadyActive =
        prev != null && prev.productId == pid && !prev.removed && !prev.haveAtHome && prev.qty > 0;
    setState(() {
      _selections[ingId] = _IngredientSelection(
        productId: pid,
        qty: sameAlreadyActive ? prev.qty : initQty,
        haveAtHome: false,
        removed: false,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final selectedItems = _computeSelectedCartItems();
    double totalPrice = 0;
    for (final item in selectedItems) {
      final prod = item['product'] as Map<String, dynamic>;
      final rawQty = item['qty'];
      final qty = rawQty is num ? rawQty.toDouble() : (double.tryParse('$rawQty') ?? 1.0);
      final effPrice = double.tryParse('${prod['effective_price'] ?? prod['base_price'] ?? 0}') ?? 0;
      totalPrice += effPrice * qty;
    }

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _canvasBg,
        body: _loading
            ? const Center(child: CircularProgressIndicator(color: _brandCrimson))
            : _error != null || _recipe == null
                ? SafeArea(
                    child: Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              _error ?? 'الوصفة غير متوفرة',
                              style: const TextStyle(fontWeight: FontWeight.w700),
                            ),
                            const SizedBox(height: 12),
                            ElevatedButton(
                              onPressed: _loadDetail,
                              style: ElevatedButton.styleFrom(
                                backgroundColor: _brandCrimson,
                                foregroundColor: Colors.white,
                              ),
                              child: const Text('إعادة المحاولة'),
                            ),
                          ],
                        ),
                      ),
                    ),
                  )
                : Stack(
                    children: [
                      ListView(
                        padding: const EdgeInsets.only(bottom: 112),
                        physics: const BouncingScrollPhysics(),
                        children: [
                          _buildHeroHeader(_recipe!),
                          const SizedBox(height: 14),
                          _buildSegmentedTabs(_recipe!),
                          const SizedBox(height: 14),
                          _buildMetadataPills(_recipe!),
                          const SizedBox(height: 16),
                          if (_activeTab == 0)
                            _buildIngredientsTab(_recipe!)
                          else
                            _buildStepsTab(_recipe!),
                        ],
                      ),
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: _buildFloatingBottomBar(selectedItems, totalPrice),
                      ),
                    ],
                  ),
      ),
    );
  }

  Widget _buildHeroHeader(Map<String, dynamic> recipe) {
    final topPad = MediaQuery.of(context).padding.top;
    final imgUrl = OtlobhaCustomerApi.resolveMediaUrl((recipe['image_url'] ?? '').toString());
    final videoUrl = (recipe['video_url'] ?? '').toString().trim();
    final title = (recipe['title_ar'] ?? widget.initialTitle).toString();
    final source = (recipe['source_name'] ?? 'وصفات اطلبها').toString();
    final prep = int.tryParse('${recipe['prep_time_minutes'] ?? 30}') ?? 30;

    return ClipRRect(
      borderRadius: const BorderRadius.vertical(bottom: Radius.circular(28)),
      child: SizedBox(
        height: 225 + topPad,
        width: double.infinity,
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (imgUrl.isNotEmpty)
              CachedCatalogImage(
                imgUrl,
                mediaWidth: 900,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => Container(
                  color: const Color(0xFF3D1214),
                  child: const Icon(Icons.restaurant_menu_rounded, size: 52, color: Colors.white54),
                ),
              )
            else
              Container(
                color: const Color(0xFF3D1214),
                child: const Icon(Icons.restaurant_menu_rounded, size: 52, color: Colors.white54),
              ),
            // Dark gradient scrim for title & button contrast
            Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [
                      Colors.black.withOpacity(0.32),
                      Colors.black.withOpacity(0.08),
                      Colors.black.withOpacity(0.75),
                    ],
                  ),
                ),
              ),
            ),
            // Top Floating Buttons (Back on right, Video & Share on left)
            Positioned(
              top: topPad + 10,
              right: 14,
              left: 14,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  _circleHeroButton(
                    icon: Icons.chevron_right_rounded,
                    iconSize: 26,
                    onTap: () => Navigator.of(context).maybePop(),
                  ),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (videoUrl.isNotEmpty) ...[
                        InkWell(
                          onTap: () => _openVideoUrl(videoUrl),
                          borderRadius: BorderRadius.circular(20),
                          child: Container(
                            height: 40,
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                            decoration: BoxDecoration(
                              color: Colors.black.withOpacity(0.45),
                              borderRadius: BorderRadius.circular(20),
                            ),
                            child: const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.play_arrow_rounded, color: Colors.white, size: 18),
                                SizedBox(width: 4),
                                Text(
                                  'الفيديو',
                                  style: TextStyle(
                                    color: Colors.white,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                      ],
                      _circleHeroButton(
                        icon: Icons.share_outlined,
                        iconSize: 20,
                        onTap: () => _shareRecipe(recipe),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            // Bottom Title & Source Subtitle
            Positioned(
              bottom: 16,
              right: 18,
              left: 18,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 22,
                      fontWeight: FontWeight.w900,
                      height: 1.25,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    '$source · $prep دقيقة',
                    style: TextStyle(
                      color: Colors.white.withOpacity(0.88),
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _circleHeroButton({
    required IconData icon,
    required double iconSize,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(22),
      child: Container(
        width: 42,
        height: 42,
        decoration: BoxDecoration(
          color: Colors.black.withOpacity(0.42),
          shape: BoxShape.circle,
        ),
        alignment: Alignment.center,
        child: Icon(icon, color: Colors.white, size: iconSize),
      ),
    );
  }

  Widget _buildSegmentedTabs(Map<String, dynamic> recipe) {
    final stepsCount = ((recipe['steps'] as List?) ?? []).length;
    final doneSteps = _completedSteps.length;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Container(
        padding: const EdgeInsets.all(5),
        decoration: BoxDecoration(
          color: const Color(0xFFEEEFF2),
          borderRadius: BorderRadius.circular(18),
        ),
        child: Row(
          children: [
            Expanded(
              child: _segmentTabButton(
                index: 0,
                icon: Icons.shopping_bag_outlined,
                label: 'تسوّق المكونات',
              ),
            ),
            const SizedBox(width: 4),
            Expanded(
              child: _segmentTabButton(
                index: 1,
                icon: Icons.soup_kitchen_outlined,
                label: stepsCount > 0 && doneSteps > 0
                    ? 'اطبخ خطوة بخطوة ($doneSteps/$stepsCount)'
                    : 'اطبخ خطوة بخطوة',
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _segmentTabButton({
    required int index,
    required IconData icon,
    required String label,
  }) {
    final active = _activeTab == index;
    return InkWell(
      onTap: () => setState(() => _activeTab = index),
      borderRadius: BorderRadius.circular(14),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 8),
        decoration: BoxDecoration(
          color: active ? Colors.white : Colors.transparent,
          borderRadius: BorderRadius.circular(14),
          boxShadow: active
              ? [
                  BoxShadow(
                    color: Colors.black.withOpacity(0.06),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ]
              : null,
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              icon,
              size: 18,
              color: active ? _brandCrimson : const Color(0xFF475569),
            ),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w900,
                  color: active ? _brandCrimson : const Color(0xFF475569),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMetadataPills(Map<String, dynamic> recipe) {
    final prep = int.tryParse('${recipe['prep_time_minutes'] ?? 30}') ?? 30;
    final servings = int.tryParse('${recipe['servings'] ?? 2}') ?? 2;
    final productsCount = int.tryParse('${recipe['products_count'] ?? 0}') ?? 0;
    final desc = (recipe['description_ar'] ?? '').toString().trim();

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Column(
        children: [
          Wrap(
            alignment: WrapAlignment.center,
            spacing: 8,
            runSpacing: 8,
            children: [
              _metaCapsule(Icons.timer_outlined, '$prep دقيقة'),
              _metaCapsule(Icons.people_outline_rounded, '$servings أشخاص'),
              _metaCapsule(Icons.shopping_bag_outlined, '$productsCount منتجات'),
            ],
          ),
          if (desc.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              desc,
              textAlign: TextAlign.center,
              style: const TextStyle(
                fontSize: 12.5,
                color: Color(0xFF64748B),
                height: 1.45,
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _metaCapsule(IconData icon, String label) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
      decoration: BoxDecoration(
        color: _brandTint,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: _brandCrimson.withOpacity(0.10)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 15, color: _brandCrimson),
          const SizedBox(width: 5),
          Text(
            label,
            style: const TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w800,
              color: Color(0xFF1E293B),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildIngredientsTab(Map<String, dynamic> recipe) {
    final groups = ((recipe['groups'] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final multipleGroups = groups.length > 1;

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!multipleGroups)
            const Padding(
              padding: EdgeInsets.only(bottom: 12),
              child: Row(
                children: [
                  Icon(Icons.shopping_bag_outlined, size: 22, color: _brandCrimson),
                  SizedBox(width: 8),
                  Text(
                    'المكونات',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w900,
                      color: Color(0xFF0F172A),
                    ),
                  ),
                ],
              ),
            ),
          for (final group in groups) ...[
            if (multipleGroups)
              Padding(
                padding: const EdgeInsets.only(top: 4, bottom: 10),
                child: Row(
                  children: [
                    const Icon(Icons.shopping_bag_outlined, size: 20, color: _brandCrimson),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        (group['title_ar'] ?? 'المكونات').toString(),
                        style: const TextStyle(
                          fontSize: 16.5,
                          fontWeight: FontWeight.w900,
                          color: Color(0xFF0F172A),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            for (final rawIng in ((group['ingredients'] as List?) ?? []).whereType<Map>())
              _buildIngredientCard(Map<String, dynamic>.from(rawIng)),
          ],
        ],
      ),
    );
  }

  Widget _buildIngredientCard(Map<String, dynamic> ing) {
    final ingId = (ing['id'] ?? '').toString();
    final nameAr = (ing['name_ar'] ?? '').toString();
    final qtyVal = ing['quantity'];
    final qtyText = qtyVal != null ? '$qtyVal' : '';
    final unitText = (ing['unit_ar'] ?? '').toString();
    final notesAr = (ing['notes_ar'] ?? '').toString().trim();
    final primaryUnavailable = ing['primary_unavailable'] == true;
    final options = _allOptionsForIngredient(ing);
    final sel = _selections[ingId] ??
        const _IngredientSelection(productId: null, qty: 1.0, haveAtHome: false, removed: false);

    final activeProd = (!sel.removed && !sel.haveAtHome && sel.productId != null)
        ? options.cast<Map<String, dynamic>?>().firstWhere(
              (p) =>
                  p != null &&
                  (p['product_id'] ?? '').toString() == sel.productId &&
                  p['is_available'] == true,
              orElse: () => null,
            )
        : null;

    // Order: currently selected available product first, then recommended, then available, then unavailable
    final orderedOptions = List<Map<String, dynamic>>.from(options)
      ..sort((a, b) {
        final aSel = activeProd != null &&
                (a['product_id'] ?? '').toString() == (activeProd['product_id'] ?? '').toString()
            ? 1
            : 0;
        final bSel = activeProd != null &&
                (b['product_id'] ?? '').toString() == (activeProd['product_id'] ?? '').toString()
            ? 1
            : 0;
        if (aSel != bSel) return bSel.compareTo(aSel);
        final aRec = a['is_recommended'] == true ? 1 : 0;
        final bRec = b['is_recommended'] == true ? 1 : 0;
        if (aRec != bRec) return bRec.compareTo(aRec);
        final aAvail = a['is_available'] == true ? 1 : 0;
        final bAvail = b['is_available'] == true ? 1 : 0;
        return bAvail.compareTo(aAvail);
      });

    final unavailablePrimary = options.cast<Map<String, dynamic>?>().firstWhere(
          (p) => p != null && p['is_recommended'] == true && p['is_available'] != true,
          orElse: () => options.cast<Map<String, dynamic>?>().firstWhere(
                (p) => p != null && p['is_available'] != true,
                orElse: () => null,
              ),
        );
    final primaryProdName =
        (unavailablePrimary?['name_ar'] ?? 'المنتج الأساسي').toString().trim();

    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: sel.haveAtHome ? const Color(0xFFF8FAFC) : Colors.white,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(
          color: sel.haveAtHome ? const Color(0xFFE2E8F0) : const Color(0xFFEAECEF),
        ),
        boxShadow: sel.haveAtHome
            ? null
            : [
                BoxShadow(
                  color: const Color(0xFF0F172A).withOpacity(0.03),
                  blurRadius: 12,
                  offset: const Offset(0, 3),
                ),
              ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Header Row: Ingredient Name on Right + Segmented (أحتاجه | عندي) on Left
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      nameAr,
                      style: TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w900,
                        color: sel.haveAtHome
                            ? const Color(0xFF94A3B8)
                            : const Color(0xFF0F172A),
                        decoration: sel.haveAtHome ? TextDecoration.lineThrough : null,
                      ),
                    ),
                    if (qtyText.isNotEmpty || unitText.isNotEmpty)
                      Text(
                        '$qtyText $unitText'.trim(),
                        style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: Color(0xFF94A3B8),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              // Segmented Toggle: أحتاجه | عندي
              Container(
                padding: const EdgeInsets.all(3),
                decoration: BoxDecoration(
                  color: const Color(0xFFF1F5F9),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    _needToggleBtn(
                      label: 'أحتاجه',
                      active: !sel.haveAtHome,
                      onTap: () {
                        setState(() {
                          if (sel.removed && sel.productId == null) {
                            final firstAvail = options.cast<Map<String, dynamic>?>().firstWhere(
                                  (p) => p != null && p['is_available'] == true,
                                  orElse: () => null,
                                );
                            if (firstAvail != null) {
                              _selectProduct(ingId, firstAvail);
                              return;
                            }
                          }
                          _selections[ingId] = sel.copyWith(haveAtHome: false, removed: false);
                        });
                      },
                    ),
                    const SizedBox(width: 2),
                    _needToggleBtn(
                      label: 'عندي',
                      active: sel.haveAtHome,
                      onTap: () {
                        setState(() {
                          _selections[ingId] = sel.copyWith(haveAtHome: true, removed: false);
                        });
                      },
                    ),
                  ],
                ),
              ),
            ],
          ),

          if (notesAr.isNotEmpty && !sel.haveAtHome)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                notesAr,
                style: const TextStyle(fontSize: 11.5, color: Color(0xFF64748B)),
              ),
            ),

          if (sel.haveAtHome)
            Container(
              margin: const EdgeInsets.only(top: 10),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xFFF1F5F9),
                borderRadius: BorderRadius.circular(10),
              ),
              child: const Text(
                'تم استبعاده من السلة لأنك تملكه في المنزل.',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFF64748B),
                ),
              ),
            )
          else ...[
            // Warm Amber Alert Banner when primary product is unavailable
            if (primaryUnavailable)
              Container(
                margin: const EdgeInsets.only(top: 10),
                padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
                decoration: BoxDecoration(
                  color: const Color(0xFFFFF7ED),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: const Color(0xFFFDBA74)),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Padding(
                      padding: EdgeInsets.only(top: 1),
                      child: Icon(Icons.info_outline_rounded, size: 17, color: Color(0xFFEA580C)),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        '$primaryProdName غير متوفر حاليًا - اخترنا لك أقرب بديل، وتقدر تغيّره',
                        style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF9A3412),
                          height: 1.4,
                        ),
                      ),
                    ),
                  ],
                ),
              ),

            const SizedBox(height: 12),

            // HORIZONTAL SWIPEABLE PRODUCT CARDS STRIP
            if (orderedOptions.isEmpty)
              const Text(
                'لا توجد منتجات متاحة حاليًا لهذا المكون.',
                style: TextStyle(fontSize: 12, color: Color(0xFF94A3B8)),
              )
            else
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                physics: const BouncingScrollPhysics(),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (int i = 0; i < orderedOptions.length; i++) ...[
                      _buildSwipeProductCard(ingId, orderedOptions[i], sel),
                      if (i < orderedOptions.length - 1) const SizedBox(width: 11),
                    ],
                  ],
                ),
              ),

            // Compact Weight Quick-Select Row (ONLY when selected product is sold by weight)
            if (activeProd != null && _isWeightedProduct(activeProd)) ...[
              const SizedBox(height: 11),
              const Divider(height: 1, color: Color(0xFFF1F5F9)),
              const SizedBox(height: 9),
              _buildWeightQuickSelector(ingId, activeProd, sel),
            ],
          ],
        ],
      ),
    );
  }

  Widget _needToggleBtn({
    required String label,
    required bool active,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(9),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: active ? Colors.white : Colors.transparent,
          borderRadius: BorderRadius.circular(9),
          boxShadow: active
              ? [
                  BoxShadow(
                    color: Colors.black.withOpacity(0.06),
                    blurRadius: 4,
                    offset: const Offset(0, 1),
                  ),
                ]
              : null,
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w900,
            color: active ? _brandCrimson : const Color(0xFF64748B),
          ),
        ),
      ),
    );
  }

  Widget _buildSwipeProductCard(
    String ingId,
    Map<String, dynamic> prod,
    _IngredientSelection sel,
  ) {
    final pid = (prod['product_id'] ?? '').toString();
    final available = prod['is_available'] == true;
    final selected = available && !sel.removed && sel.productId == pid;
    final isRecommended = prod['is_recommended'] == true;
    final isAlternative =
        prod['is_alternative'] == true || prod['is_suggested_alternative'] == true;
    final isOffer = prod['is_offer'] == true;
    final basePrice = double.tryParse('${prod['base_price'] ?? 0}') ?? 0;
    final effPrice = double.tryParse('${prod['effective_price'] ?? basePrice}') ?? basePrice;
    final hasDiscount = isOffer && effPrice < basePrice;
    final savings = hasDiscount ? (basePrice - effPrice) : 0.0;
    final imgUrl = OtlobhaCustomerApi.resolveMediaUrl((prod['image_url'] ?? '').toString());
    final storeName = (prod['merchant_name'] ?? 'اطلبها').toString();
    final prodName = (prod['name_ar'] ?? '').toString();
    final sizeLabel = (prod['size_label'] ?? '').toString().trim();
    final isWeighted = _isWeightedProduct(prod);
    final weightStep = _weightStepFor(prod);
    final weightUnit = _weightUnitFor(prod);
    final isAtMinStep = sel.qty <= weightStep + 0.001;
    final lineSubtotal = effPrice * sel.qty;

    return SizedBox(
      width: 136,
      child: InkWell(
        onTap: available && !selected ? () => _selectProduct(ingId, prod) : null,
        borderRadius: BorderRadius.circular(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Square Image Box with Floating Controls Inside
            Container(
              width: 136,
              height: 136,
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: selected ? _brandCrimson : const Color(0xFFE2E8F0),
                  width: selected ? 1.8 : 1.0,
                ),
                boxShadow: selected
                    ? [
                        BoxShadow(
                          color: _brandCrimson.withOpacity(0.10),
                          blurRadius: 10,
                          offset: const Offset(0, 3),
                        ),
                      ]
                    : null,
              ),
              clipBehavior: Clip.antiAlias,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Opacity(
                    opacity: available ? 1.0 : 0.38,
                    child: Padding(
                      padding: const EdgeInsets.all(10),
                      child: imgUrl.isNotEmpty
                          ? CachedCatalogImage(
                              imgUrl,
                              mediaWidth: 240,
                              fit: BoxFit.contain,
                              errorBuilder: (_, __, ___) => _miniImgPlaceholder(),
                            )
                          : _miniImgPlaceholder(),
                    ),
                  ),
                  // Top-Right Badge: موصى به / بديل
                  if (isRecommended)
                    Positioned(
                      top: 7,
                      right: 7,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                        decoration: BoxDecoration(
                          color: available ? _brandCrimson : _brandCrimson.withOpacity(0.55),
                          borderRadius: BorderRadius.circular(7),
                        ),
                        child: const Text(
                          'موصى به',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 9.5,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                      ),
                    )
                  else if (isAlternative && available)
                    Positioned(
                      top: 7,
                      right: 7,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                        decoration: BoxDecoration(
                          color: const Color(0xFFD97706),
                          borderRadius: BorderRadius.circular(7),
                        ),
                        child: const Text(
                          'بديل',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 9.5,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                      ),
                    ),

                  // Bottom Floating Action Overlay INSIDE Image Box
                  if (available && selected)
                    Positioned(
                      left: 7,
                      right: 7,
                      bottom: 7,
                      child: Container(
                        height: 34,
                        padding: const EdgeInsets.symmetric(horizontal: 4),
                        decoration: BoxDecoration(
                          color: _brandCrimson,
                          borderRadius: BorderRadius.circular(10),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withOpacity(0.16),
                              blurRadius: 6,
                              offset: const Offset(0, 2),
                            ),
                          ],
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            // Right (RTL start): +
                            InkWell(
                              onTap: () {
                                setState(() {
                                  final maxVal = isWeighted ? 20.0 : 50.0;
                                  final next = double.parse(
                                    (sel.qty + weightStep)
                                        .clamp(weightStep, maxVal)
                                        .toStringAsFixed(3),
                                  );
                                  _selections[ingId] = sel.copyWith(qty: next, removed: false);
                                });
                              },
                              borderRadius: BorderRadius.circular(8),
                              child: const SizedBox(
                                width: 28,
                                height: 28,
                                child: Icon(Icons.add_rounded, color: Colors.white, size: 18),
                              ),
                            ),
                            // Center: Qty label
                            Flexible(
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Text(
                                  _formatQtyLabel(sel.qty, isWeighted, weightUnit),
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                              ),
                            ),
                            // Left (RTL end): Trash (at min) or Minus
                            InkWell(
                              onTap: () {
                                setState(() {
                                  if (isAtMinStep) {
                                    _selections[ingId] = sel.copyWith(removed: true);
                                  } else {
                                    final next = double.parse(
                                      (sel.qty - weightStep).toStringAsFixed(3),
                                    );
                                    if (next < 0.01) {
                                      _selections[ingId] = sel.copyWith(removed: true);
                                    } else {
                                      _selections[ingId] = sel.copyWith(qty: next);
                                    }
                                  }
                                });
                              },
                              borderRadius: BorderRadius.circular(8),
                              child: SizedBox(
                                width: 28,
                                height: 28,
                                child: Icon(
                                  isAtMinStep
                                      ? Icons.delete_outline_rounded
                                      : Icons.remove_rounded,
                                  color: Colors.white,
                                  size: 17,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    )
                  else if (available && !selected)
                    Positioned(
                      left: 7,
                      bottom: 7,
                      child: InkWell(
                        onTap: () => _selectProduct(ingId, prod),
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          width: 34,
                          height: 34,
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: const Color(0xFFE2E8F0)),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withOpacity(0.10),
                                blurRadius: 6,
                                offset: const Offset(0, 2),
                              ),
                            ],
                          ),
                          child: const Icon(Icons.add_rounded, color: _brandCrimson, size: 21),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 7),
            // Store / Brand Name with mini chevron
            Row(
              children: [
                Flexible(
                  child: Text(
                    storeName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF94A3B8),
                    ),
                  ),
                ),
                const Icon(Icons.chevron_left_rounded, size: 13, color: Color(0xFF94A3B8)),
              ],
            ),
            const SizedBox(height: 2),
            // Product Title
            Text(
              prodName,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w900,
                color: available ? const Color(0xFF0F172A) : const Color(0xFF94A3B8),
              ),
            ),
            const SizedBox(height: 2),
            // Size / Weight Unit
            Text(
              sizeLabel.isNotEmpty
                  ? sizeLabel
                  : (isWeighted ? 'بالوزن · $weightUnit' : 'عبوة'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w600,
                color: Color(0xFF94A3B8),
              ),
            ),
            const SizedBox(height: 4),
            // Price / Availability Line
            if (!available)
              const Text(
                'غير متوفر',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  color: Color(0xFF94A3B8),
                ),
              )
            else ...[
              Wrap(
                spacing: 5,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    '${effPrice.toStringAsFixed(2)} ج.م',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w900,
                      color: hasDiscount ? _brandCrimson : const Color(0xFF0F172A),
                    ),
                  ),
                  if (hasDiscount)
                    Text(
                      basePrice.toStringAsFixed(2),
                      style: const TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w600,
                        color: Color(0xFF94A3B8),
                        decoration: TextDecoration.lineThrough,
                      ),
                    ),
                ],
              ),
              if (savings > 0.01) ...[
                const SizedBox(height: 3),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.local_fire_department_rounded, size: 13, color: Color(0xFFF97316)),
                    const SizedBox(width: 2),
                    Text(
                      'وفر ${savings.toStringAsFixed(2)} ج.م',
                      style: const TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w900,
                        color: _brandCrimson,
                      ),
                    ),
                  ],
                ),
              ],
              if (selected && isWeighted) ...[
                const SizedBox(height: 4),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                    color: _brandTint,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: _brandCrimson.withOpacity(0.2)),
                  ),
                  child: Text(
                    '= ${lineSubtotal.toStringAsFixed(2)} ج.م',
                    style: const TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w900,
                      color: _brandCrimson,
                    ),
                  ),
                ),
              ],
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildWeightQuickSelector(
    String ingId,
    Map<String, dynamic> activeProd,
    _IngredientSelection sel,
  ) {
    final unit = _weightUnitFor(activeProd);
    final effPrice = double.tryParse('${activeProd['effective_price'] ?? activeProd['base_price'] ?? 0}') ?? 0;
    final subtotal = effPrice * sel.qty;
    final presets = <Map<String, dynamic>>[
      {'label': 'ربع', 'value': 0.25},
      {'label': 'نص', 'value': 0.5},
      {'label': '¾', 'value': 0.75},
      {'label': '1 $unit', 'value': 1.0},
    ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            const Text(
              'اختر الوزن السريع:',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w800,
                color: Color(0xFF475569),
              ),
            ),
            Text(
              'الإجمالي: ${subtotal.toStringAsFixed(2)} ج.م',
              style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w900,
                color: _brandCrimson,
              ),
            ),
          ],
        ),
        const SizedBox(height: 7),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final preset in presets)
              InkWell(
                onTap: () {
                  final v = (preset['value'] as double);
                  setState(() {
                    _selections[ingId] = sel.copyWith(qty: v, removed: false, haveAtHome: false);
                  });
                },
                borderRadius: BorderRadius.circular(9),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                  decoration: BoxDecoration(
                    color: (sel.qty - (preset['value'] as double)).abs() < 0.01
                        ? _brandCrimson
                        : Colors.white,
                    borderRadius: BorderRadius.circular(9),
                    border: Border.all(
                      color: (sel.qty - (preset['value'] as double)).abs() < 0.01
                          ? _brandCrimson
                          : const Color(0xFFE2E8F0),
                    ),
                  ),
                  child: Text(
                    preset['label'] as String,
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w800,
                      color: (sel.qty - (preset['value'] as double)).abs() < 0.01
                          ? Colors.white
                          : const Color(0xFF334155),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }

  Widget _miniImgPlaceholder() {
    return Container(
      color: const Color(0xFFF1F5F9),
      alignment: Alignment.center,
      child: const Icon(Icons.shopping_bag_outlined, size: 28, color: Color(0xFFCBD5E1)),
    );
  }

  Widget _buildStepsTab(Map<String, dynamic> recipe) {
    final steps = ((recipe['steps'] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final total = steps.length;
    final done = _completedSteps.length;
    final ratio = total > 0 ? (done / total).clamp(0.0, 1.0).toDouble() : 0.0;

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: const Color(0xFFEAECEF)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'تقدم التحضير',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFF0F172A),
                      ),
                    ),
                    Text(
                      '$done من $total خطوات',
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w900,
                        color: _brandCrimson,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: LinearProgressIndicator(
                    value: ratio,
                    minHeight: 8,
                    backgroundColor: const Color(0xFFE2E8F0),
                    valueColor: const AlwaysStoppedAnimation<Color>(_brandCrimson),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          for (var i = 0; i < steps.length; i++) _buildStepCard(steps[i], i + 1),
        ],
      ),
    );
  }

  Widget _buildStepCard(Map<String, dynamic> step, int number) {
    final sid = (step['id'] ?? 'step_$number').toString();
    final title = (step['title_ar'] ?? '').toString();
    final instruction = (step['instruction_ar'] ?? '').toString();
    final tip = (step['tip_ar'] ?? '').toString().trim();
    final initialSeconds = int.tryParse('${step['timer_seconds'] ?? 0}') ?? 0;
    final remaining = _timerRemaining[sid] ?? initialSeconds;
    final running = _runningTimers.contains(sid);
    final completed = _completedSteps.contains(sid);

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: completed ? const Color(0xFFF0FDF4) : Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: completed ? const Color(0xFF86EFAC) : const Color(0xFFEAECEF),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InkWell(
            onTap: () {
              setState(() {
                if (completed) {
                  _completedSteps.remove(sid);
                } else {
                  _completedSteps.add(sid);
                }
              });
            },
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 30,
                  height: 30,
                  decoration: BoxDecoration(
                    color: completed ? const Color(0xFF16A34A) : _brandTint,
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: completed ? const Color(0xFF16A34A) : _brandCrimson.withOpacity(0.25),
                    ),
                  ),
                  alignment: Alignment.center,
                  child: completed
                      ? const Icon(Icons.check_rounded, size: 17, color: Colors.white)
                      : Text(
                          '$number',
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w900,
                            color: _brandCrimson,
                          ),
                        ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (title.isNotEmpty)
                        Text(
                          title,
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w900,
                            color: completed ? const Color(0xFF15803D) : const Color(0xFF0F172A),
                            decoration: completed ? TextDecoration.lineThrough : null,
                          ),
                        ),
                      if (instruction.isNotEmpty) ...[
                        if (title.isNotEmpty) const SizedBox(height: 4),
                        Text(
                          instruction,
                          style: TextStyle(
                            fontSize: 13,
                            height: 1.5,
                            color: completed ? const Color(0xFF166534) : const Color(0xFF334155),
                            decoration: completed ? TextDecoration.lineThrough : null,
                          ),
                        ),
                      ],
                      if (tip.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFFF7ED),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: const Color(0xFFFDBA74)),
                          ),
                          child: Text(
                            'نصيحة الشيف: $tip',
                            style: const TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: Color(0xFF9A3412),
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (initialSeconds > 0) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: running ? _brandTint : _canvasBg,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: running ? _brandCrimson.withOpacity(0.3) : const Color(0xFFE2E8F0),
                ),
              ),
              child: Row(
                children: [
                  Icon(
                    Icons.timer_outlined,
                    size: 18,
                    color: running ? _brandCrimson : const Color(0xFF475569),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    _formatTimer(remaining),
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w900,
                      color: running ? _brandCrimson : const Color(0xFF0F172A),
                    ),
                  ),
                  const Spacer(),
                  TextButton.icon(
                    onPressed: () {
                      setState(() {
                        if (running) {
                          _runningTimers.remove(sid);
                        } else {
                          if ((_timerRemaining[sid] ?? 0) <= 0) {
                            _timerRemaining[sid] = initialSeconds;
                          }
                          _runningTimers.add(sid);
                        }
                      });
                    },
                    icon: Icon(
                      running ? Icons.pause_rounded : Icons.play_arrow_rounded,
                      size: 18,
                      color: _brandCrimson,
                    ),
                    label: Text(
                      running ? 'إيقاف' : 'ابدأ المؤقت',
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        color: _brandCrimson,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'إعادة ضبط',
                    onPressed: () {
                      setState(() {
                        _runningTimers.remove(sid);
                        _timerRemaining[sid] = initialSeconds;
                      });
                    },
                    icon: const Icon(Icons.refresh_rounded, size: 18, color: Color(0xFF64748B)),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildFloatingBottomBar(
    List<Map<String, dynamic>> selectedItems,
    double totalPrice,
  ) {
    final count = selectedItems.length;
    final disabled = count == 0;
    final bottomPad = MediaQuery.of(context).padding.bottom;

    return Container(
      padding: EdgeInsets.fromLTRB(16, 10, 16, bottomPad + 12),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            Colors.white.withOpacity(0.0),
            Colors.white.withOpacity(0.95),
            Colors.white,
          ],
        ),
      ),
      child: Material(
        color: disabled ? const Color(0xFFCBD5E1) : _brandCrimson,
        borderRadius: BorderRadius.circular(18),
        elevation: disabled ? 0 : 6,
        shadowColor: _brandCrimson.withOpacity(0.35),
        child: InkWell(
          onTap: disabled ? null : () => widget.onAddItemsToCart(selectedItems),
          borderRadius: BorderRadius.circular(18),
          child: Container(
            height: 54,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                // RTL Start (Right): White Count Circle + CTA Text
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 28,
                      height: 28,
                      decoration: BoxDecoration(
                        color: disabled ? Colors.white.withOpacity(0.6) : Colors.white,
                        shape: BoxShape.circle,
                      ),
                      alignment: Alignment.center,
                      child: Text(
                        '$count',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w900,
                          color: disabled ? const Color(0xFF64748B) : _brandCrimson,
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Text(
                      'أضف المكونات للسلة',
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w900,
                        color: disabled ? const Color(0xFF475569) : Colors.white,
                      ),
                    ),
                  ],
                ),
                // RTL End (Left): Total Price
                Text(
                  '${totalPrice.toStringAsFixed(2)} ج.م',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w900,
                    color: disabled ? const Color(0xFF475569) : Colors.white,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
