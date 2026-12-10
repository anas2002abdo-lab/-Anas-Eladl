import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';
import 'rapid_pricing_screen.dart';

/// Handles Group 1 (رئيسية وربط المتاجر):
/// - central_catalog: الكتالوج المركزي والمقارنة
/// - merchant_products: منتجات المتاجر والأقسام
/// - smart_recipes: الوصفات الذكية
/// - invoice_design: تصميم فاتورة العميل
class CatalogAndStoresServicesScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String serviceKey;

  const CatalogAndStoresServicesScreen({
    super.key,
    required this.api,
    required this.user,
    required this.serviceKey,
  });

  @override
  State<CatalogAndStoresServicesScreen> createState() => _CatalogAndStoresServicesScreenState();
}

class _CatalogAndStoresServicesScreenState extends State<CatalogAndStoresServicesScreen> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  bool _saving = false;
  String? _error;

  // Central catalog
  List<Map<String, dynamic>> _masterProducts = [];
  List<Map<String, dynamic>> _matchingRequests = [];
  int _catalogSubTab = 0;

  // Merchant products & categories
  List<Map<String, dynamic>> _products = [];
  List<Map<String, dynamic>> _categories = [];
  String _selectedCatId = 'all';

  // Smart recipes
  List<Map<String, dynamic>> _recipes = [];

  // Invoice design
  final _invStoreCtrl = TextEditingController();
  final _invHeaderCtrl = TextEditingController();
  final _invFooterCtrl = TextEditingController();
  final _invPhoneCtrl = TextEditingController();
  bool _invShowLogo = true;
  bool _invShowQr = true;
  bool _invShowTax = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant CatalogAndStoresServicesScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.serviceKey != widget.serviceKey) {
      _searchCtrl.clear();
      _load();
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _invStoreCtrl.dispose();
    _invHeaderCtrl.dispose();
    _invFooterCtrl.dispose();
    _invPhoneCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      switch (widget.serviceKey) {
        case 'central_catalog':
          final mp = await widget.api.fetchMasterProducts(q: _searchCtrl.text.trim());
          final mr = await widget.api.fetchMatchingRequests(status: 'pending');
          if (!mounted) return;
          setState(() {
            _masterProducts = ((mp['items'] ?? mp['products'] ?? []) as List)
                .map((e) => Map<String, dynamic>.from(e as Map))
                .toList();
            _matchingRequests = ((mr['items'] ?? mr['requests'] ?? []) as List)
                .map((e) => Map<String, dynamic>.from(e as Map))
                .toList();
          });
          break;
        case 'merchant_products':
          final res = await Future.wait([
            widget.api.fetchProducts(q: _searchCtrl.text.trim()),
            widget.api.fetchCategories(),
          ]);
          if (!mounted) return;
          setState(() {
            _products = res[0];
            _categories = res[1];
          });
          break;
        case 'smart_recipes':
          final list = await widget.api.fetchRecipes();
          if (!mounted) return;
          setState(() => _recipes = list);
          break;
        case 'invoice_design':
          final design = await widget.api.fetchInvoiceDesign();
          final d = design['design'] is Map ? Map<String, dynamic>.from(design['design'] as Map) : design;
          if (!mounted) return;
          setState(() {
            _invStoreCtrl.text = (d['brand_name_ar'] ?? d['store_name'] ?? 'اطلبها').toString();
            _invHeaderCtrl.text = (d['header_text'] ?? d['tagline_ar'] ?? 'فاتورة طلب إلكترونية').toString();
            _invFooterCtrl.text = (d['footer_text'] ?? 'شكراً لتسوقك عبر اطلبها').toString();
            _invPhoneCtrl.text = (d['support_phone'] ?? '').toString();
            _invShowLogo = d['show_logo'] != false && d['show_logo'] != 0;
            _invShowQr = d['show_qr'] != false && d['show_qr'] != 0;
            _invShowTax = d['show_tax'] == true || d['show_tax'] == 1;
          });
          break;
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_error!, style: const TextStyle(color: AdminPalette.danger)),
              const SizedBox(height: 10),
              OutlinedButton(onPressed: _load, child: const Text('إعادة المحاولة')),
            ],
          ),
        ),
      );
    }

    switch (widget.serviceKey) {
      case 'central_catalog':
        return _buildCentralCatalog(p);
      case 'merchant_products':
        return _buildMerchantProducts(p);
      case 'smart_recipes':
        return _buildSmartRecipes(p);
      case 'invoice_design':
        return _buildInvoiceDesign(p);
      default:
        return const AdminEmptyState(
          icon: Icons.category_rounded,
          title: 'الخدمة غير محددة',
          subtitle: 'اختر خدمة من القائمة الجانبية',
        );
    }
  }

  Widget _buildCentralCatalog(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'الكتالوج المركزي والمقارنة',
            subtitle: 'توحيد المنتجات المركزية ومراجعة طلبات الربط من المتاجر',
            icon: Icons.compare_arrows_rounded,
            iconColor: AdminPalette.purpleGlow,
            trailing: StatusPill(text: '${_matchingRequests.length} للربط', color: AdminPalette.orange, solid: true),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: ChoiceChip(
                  label: Text('المنتجات المركزية (${_masterProducts.length})'),
                  selected: _catalogSubTab == 0,
                  selectedColor: AdminPalette.purple,
                  labelStyle: TextStyle(
                      color: _catalogSubTab == 0 ? Colors.white : p.ink, fontWeight: FontWeight.w800, fontSize: 12),
                  onSelected: (_) => setState(() => _catalogSubTab = 0),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ChoiceChip(
                  label: Text('طلبات الربط (${_matchingRequests.length})'),
                  selected: _catalogSubTab == 1,
                  selectedColor: AdminPalette.orange,
                  labelStyle: TextStyle(
                      color: _catalogSubTab == 1 ? Colors.white : p.ink, fontWeight: FontWeight.w800, fontSize: 12),
                  onSelected: (_) => setState(() => _catalogSubTab = 1),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (_catalogSubTab == 0) ...[
            TextField(
              controller: _searchCtrl,
              style: TextStyle(color: p.ink),
              onSubmitted: (_) => _load(),
              decoration: const InputDecoration(
                hintText: 'ابحث في الكتالوج المركزي بالاسم أو الباركود...',
                prefixIcon: Icon(Icons.search_rounded),
              ),
            ),
            const SizedBox(height: 10),
            if (_masterProducts.isEmpty)
              const AdminEmptyState(
                icon: Icons.inventory_2_outlined,
                title: 'لا توجد منتجات مركزية مطابقة',
                subtitle: 'ابحث بكلمة أخرى أو اسحب للتحديث',
              )
            else
              ..._masterProducts.map((mp) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: StatusAccentCard(
                      accentColor: AdminPalette.purpleGlow,
                      padding: const EdgeInsets.all(12),
                      child: Row(
                        children: [
                          Container(
                            width: 42,
                            height: 42,
                            decoration: BoxDecoration(
                              color: AdminPalette.purple.withValues(alpha: 0.16),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: const Icon(Icons.inventory_2_rounded, color: AdminPalette.purpleGlow),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  (mp['canonical_name_ar'] ?? mp['name_ar'] ?? 'منتج مركزي').toString(),
                                  style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800),
                                ),
                                Text(
                                  '${mp['brand'] ?? 'بدون علامة'} • ${mp['unit'] ?? ''} • عروض المتاجر: ${mp['listings_count'] ?? 0}',
                                  style: TextStyle(color: p.muted, fontSize: 11.5),
                                ),
                              ],
                            ),
                          ),
                          if (mp['min_price'] != null)
                            StatusPill(text: formatMoney(mp['min_price']), color: AdminPalette.emerald),
                        ],
                      ),
                    ),
                  )),
          ] else ...[
            if (_matchingRequests.isEmpty)
              const AdminEmptyState(
                icon: Icons.check_circle_outline_rounded,
                title: 'لا توجد طلبات ربط معلّقة',
                subtitle: 'تمت مراجعة جميع طلبات ربط منتجات المتاجر',
              )
            else
              ..._matchingRequests.map((req) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: StatusAccentCard(
                      accentColor: AdminPalette.orange,
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            (req['product_name_ar'] ?? req['merchant_product_name'] ?? 'طلب ربط منتج').toString(),
                            style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w900),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'المتجر: ${req['merchant_name_ar'] ?? '—'} • المقترح: ${req['master_name_ar'] ?? 'منتج جديد'}',
                            style: TextStyle(color: p.muted, fontSize: 12),
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: GlowingActionPillButton(
                                  compact: true,
                                  label: 'اعتماد الربط',
                                  icon: Icons.check_rounded,
                                  gradient: const [Color(0xFF10B981), Color(0xFF047857)],
                                  onTap: () async {
                                    try {
                                      await widget.api.reviewMatchingRequest(req['id'].toString(), action: 'approve');
                                      if (mounted) showAdminSnack(context, 'تم اعتماد طلب الربط');
                                      _load();
                                    } catch (e) {
                                      if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                    }
                                  },
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: OutlinedButton.icon(
                                  style: OutlinedButton.styleFrom(
                                    foregroundColor: AdminPalette.danger,
                                    side: const BorderSide(color: AdminPalette.danger),
                                  ),
                                  onPressed: () async {
                                    try {
                                      await widget.api.reviewMatchingRequest(req['id'].toString(), action: 'reject');
                                      if (mounted) showAdminSnack(context, 'تم رفض طلب الربط');
                                      _load();
                                    } catch (e) {
                                      if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                    }
                                  },
                                  icon: const Icon(Icons.close_rounded, size: 16),
                                  label: const Text('رفض'),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  )),
          ],
        ],
      ),
    );
  }

  Widget _buildMerchantProducts(AdminPalette p) {
    final filtered = _selectedCatId == 'all'
        ? _products
        : _products.where((pr) => (pr['category_id'] ?? '').toString() == _selectedCatId).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'منتجات المتاجر والأقسام',
            subtitle: '${_products.length} منتج • ${_categories.length} قسم مسجل',
            icon: Icons.inventory_rounded,
            iconColor: AdminPalette.emerald,
          ),
          const SizedBox(height: 10),
          ElevatedButton.icon(
            onPressed: () {
              Navigator.of(context)
                  .push(
                    MaterialPageRoute<void>(
                      builder: (_) => RapidPricingScreen(
                        api: widget.api,
                        user: widget.user,
                        standalone: true,
                      ),
                    ),
                  )
                  .then((_) {
                    if (mounted) _load();
                  });
            },
            icon: const Icon(Icons.bolt_rounded, size: 19),
            label: const Text(
              'فتح مركز التسعير السريع (Enter / جماعي / Excel)',
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
            ),
            style: ElevatedButton.styleFrom(
              backgroundColor: AdminPalette.purple,
              foregroundColor: Colors.white,
              minimumSize: const Size.fromHeight(44),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _searchCtrl,
            style: TextStyle(color: p.ink),
            onSubmitted: (_) => _load(),
            decoration: const InputDecoration(
              hintText: 'ابحث باسم المنتج أو المتجر...',
              prefixIcon: Icon(Icons.search_rounded),
            ),
          ),
          if (_categories.isNotEmpty) ...[
            const SizedBox(height: 10),
            SizedBox(
              height: 38,
              child: ListView(
                scrollDirection: Axis.horizontal,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(left: 6),
                    child: ChoiceChip(
                      label: const Text('كل الأقسام'),
                      selected: _selectedCatId == 'all',
                      selectedColor: AdminPalette.purple,
                      labelStyle: TextStyle(
                          color: _selectedCatId == 'all' ? Colors.white : p.ink, fontWeight: FontWeight.w700),
                      onSelected: (_) => setState(() => _selectedCatId = 'all'),
                    ),
                  ),
                  ..._categories.take(15).map((cat) {
                    final cid = (cat['id'] ?? '').toString();
                    final sel = _selectedCatId == cid;
                    return Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text((cat['name_ar'] ?? '').toString()),
                        selected: sel,
                        selectedColor: AdminPalette.purple,
                        labelStyle: TextStyle(color: sel ? Colors.white : p.ink, fontWeight: FontWeight.w700),
                        onSelected: (_) => setState(() => _selectedCatId = cid),
                      ),
                    );
                  }),
                ],
              ),
            ),
          ],
          const SizedBox(height: 10),
          if (filtered.isEmpty)
            const AdminEmptyState(
              icon: Icons.shopping_bag_outlined,
              title: 'لا توجد منتجات مطابقة',
              subtitle: 'اختر قسماً آخر أو ابحث باسم مختلف',
            )
          else
            ...filtered.take(60).map((pr) {
              final avail = pr['is_available'] == true || pr['is_available'] == 1;
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: avail ? AdminPalette.emerald : AdminPalette.danger,
                  padding: const EdgeInsets.all(11),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              (pr['name_ar'] ?? '').toString(),
                              style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800),
                            ),
                            Text(
                              '${pr['merchant_name'] ?? 'متجر'} • ${formatMoney(pr['price'])}',
                              style: TextStyle(color: p.muted, fontSize: 11.5),
                            ),
                          ],
                        ),
                      ),
                      Switch(
                        value: avail,
                        activeColor: AdminPalette.emerald,
                        onChanged: (next) async {
                          try {
                            await widget.api.updateProduct(pr['id'].toString(), {'is_available': next});
                            _load();
                          } catch (e) {
                            if (mounted) showAdminSnack(context, e.toString(), isError: true);
                          }
                        },
                      ),
                    ],
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildSmartRecipes(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'الوصفات الذكية',
            subtitle: 'إدارة وصفات اطلبها المرتبطة بالمكونات والمنتجات (${_recipes.length})',
            icon: Icons.auto_awesome_rounded,
            iconColor: AdminPalette.orange,
          ),
          const SizedBox(height: 12),
          if (_recipes.isEmpty)
            const AdminEmptyState(
              icon: Icons.restaurant_rounded,
              title: 'لا توجد وصفات مسجلة',
              subtitle: 'اسحب للتحديث لعرض الوصفات الذكية من السيرفر',
            )
          else
            ..._recipes.map((r) {
              final active = r['is_active'] == true || r['is_active'] == 1;
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: active ? AdminPalette.emerald : AdminPalette.danger,
                  padding: const EdgeInsets.all(12),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              (r['title_ar'] ?? r['name_ar'] ?? 'وصفة').toString(),
                              style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w800),
                            ),
                            Text(
                              '${r['category'] ?? 'عام'} • المكونات: ${r['ingredients_count'] ?? (r['ingredients'] is List ? (r['ingredients'] as List).length : 0)}',
                              style: TextStyle(color: p.muted, fontSize: 11.5),
                            ),
                          ],
                        ),
                      ),
                      Switch(
                        value: active,
                        activeColor: AdminPalette.emerald,
                        onChanged: (next) async {
                          try {
                            await widget.api.toggleRecipe(r['id'].toString(), next);
                            _load();
                          } catch (e) {
                            if (mounted) showAdminSnack(context, e.toString(), isError: true);
                          }
                        },
                      ),
                      IconButton(
                        icon: const Icon(Icons.delete_outline_rounded, color: AdminPalette.danger, size: 20),
                        onPressed: () async {
                          try {
                            await widget.api.deleteRecipe(r['id'].toString());
                            if (mounted) showAdminSnack(context, 'تم حذف الوصفة');
                            _load();
                          } catch (e) {
                            if (mounted) showAdminSnack(context, e.toString(), isError: true);
                          }
                        },
                      ),
                    ],
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildInvoiceDesign(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          const SkylineSectionBanner(
            title: 'تصميم فاتورة العميل',
            subtitle: 'تخصيص ترويسة وتذييل وهوية فواتير طلبات اطلبها',
            icon: Icons.receipt_long_rounded,
            iconColor: AdminPalette.blueSky,
          ),
          const SizedBox(height: 12),

          // Live Preview Card
          AdminSurfaceCard(
            borderColor: AdminPalette.purpleGlow.withValues(alpha: 0.5),
            padding: const EdgeInsets.all(14),
            child: Column(
              children: [
                if (_invShowLogo) const OtlobhaBrandMark(size: 32, showSubtitle: false),
                const SizedBox(height: 6),
                Text(
                  _invStoreCtrl.text.isEmpty ? 'اطلبها' : _invStoreCtrl.text,
                  style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900),
                ),
                Text(
                  _invHeaderCtrl.text,
                  style: TextStyle(color: p.muted, fontSize: 12),
                  textAlign: TextAlign.center,
                ),
                const Divider(height: 18),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text('معاينة بند تجريبي × 1', style: TextStyle(color: p.ink, fontSize: 12.5)),
                    Text('120 ج.م', style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
                  ],
                ),
                if (_invShowTax) ...[
                  const SizedBox(height: 4),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('الضريبة / الخدمة', style: TextStyle(color: p.muted, fontSize: 12)),
                      Text('0 ج.م', style: TextStyle(color: p.muted, fontSize: 12)),
                    ],
                  ),
                ],
                const Divider(height: 18),
                Text(
                  _invFooterCtrl.text,
                  style: TextStyle(color: p.muted, fontSize: 11.5, fontWeight: FontWeight.w600),
                  textAlign: TextAlign.center,
                ),
                if (_invPhoneCtrl.text.isNotEmpty)
                  Text(
                    'الدعم: ${_invPhoneCtrl.text}',
                    style: const TextStyle(color: AdminPalette.purpleGlow, fontSize: 11, fontWeight: FontWeight.w700),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          AdminSurfaceCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: _invStoreCtrl,
                  style: TextStyle(color: p.ink),
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: 'اسم العلامة في الفاتورة'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _invHeaderCtrl,
                  style: TextStyle(color: p.ink),
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: 'نص الترويسة (Header)'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _invFooterCtrl,
                  style: TextStyle(color: p.ink),
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: 'نص التذييل (Footer)'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _invPhoneCtrl,
                  style: TextStyle(color: p.ink),
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: 'هاتف الدعم في الفاتورة'),
                ),
                const SizedBox(height: 8),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('إظهار شعار اطلبها', style: TextStyle(color: p.ink, fontSize: 13)),
                  value: _invShowLogo,
                  onChanged: (v) => setState(() => _invShowLogo = v),
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('إظهار رمز QR للتحقق', style: TextStyle(color: p.ink, fontSize: 13)),
                  value: _invShowQr,
                  onChanged: (v) => setState(() => _invShowQr = v),
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('إظهار بند الضريبة', style: TextStyle(color: p.ink, fontSize: 13)),
                  value: _invShowTax,
                  onChanged: (v) => setState(() => _invShowTax = v),
                ),
                const SizedBox(height: 10),
                GlowingActionPillButton(
                  label: _saving ? 'جارٍ الحفظ...' : 'حفظ تصميم الفاتورة',
                  icon: Icons.save_rounded,
                  gradient: const [Color(0xFF9333EA), Color(0xFF6D28D9)],
                  onTap: _saving
                      ? null
                      : () async {
                          setState(() => _saving = true);
                          try {
                            await widget.api.updateInvoiceDesign({
                              'brand_name_ar': _invStoreCtrl.text.trim(),
                              'header_text': _invHeaderCtrl.text.trim(),
                              'footer_text': _invFooterCtrl.text.trim(),
                              'support_phone': _invPhoneCtrl.text.trim(),
                              'show_logo': _invShowLogo,
                              'show_qr': _invShowQr,
                              'show_tax': _invShowTax,
                            });
                            if (mounted) showAdminSnack(context, 'تم حفظ تصميم الفاتورة بنجاح');
                          } catch (e) {
                            if (mounted) showAdminSnack(context, e.toString(), isError: true);
                          } finally {
                            if (mounted) setState(() => _saving = false);
                          }
                        },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
