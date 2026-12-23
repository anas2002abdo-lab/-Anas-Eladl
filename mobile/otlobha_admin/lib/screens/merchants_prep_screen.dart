import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class MerchantsPrepScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;

  const MerchantsPrepScreen({
    super.key,
    required this.api,
    required this.user,
  });

  @override
  State<MerchantsPrepScreen> createState() => _MerchantsPrepScreenState();
}

class _MerchantsPrepScreenState extends State<MerchantsPrepScreen> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  String? _error;
  String _zoneFilter = 'all';
  String _statusFilter = 'all'; // all | open | delayed | closed | pending
  List<Map<String, dynamic>> _merchants = [];
  Map<String, dynamic>? _selectedMerchant;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.fetchMerchantsOverview();
      final list = ((res['merchants'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (!mounted) return;
      setState(() {
        _merchants = list;
        if (list.isNotEmpty) {
          _selectedMerchant ??= list.first;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  bool _isOpen(Map<String, dynamic> m) => m['is_open_now'] == true || m['is_open_now'] == 1;
  bool _isApproved(Map<String, dynamic> m) => (m['verification_status'] ?? '').toString() == 'approved';
  bool _hasDelay(Map<String, dynamic> m) =>
      m['has_delay'] == true ||
      (int.tryParse('${m['delayed_alerts_count'] ?? 0}') ?? 0) > 0;

  String _effectiveState(Map<String, dynamic> m) {
    if (!_isApproved(m)) return 'pending';
    if (!_isOpen(m)) return 'closed';
    if (_hasDelay(m)) return 'delayed';
    return 'open';
  }

  Color _stateColor(String st) {
    switch (st) {
      case 'open':
        return AdminPalette.emerald;
      case 'delayed':
        return AdminPalette.orange;
      case 'pending':
        return AdminPalette.purpleGlow;
      default:
        return AdminPalette.danger;
    }
  }

  String _stateLabel(String st) {
    switch (st) {
      case 'open':
        return 'متصل الآن';
      case 'delayed':
        return 'متأخر في التجهيز';
      case 'pending':
        return 'قيد المراجعة';
      default:
        return 'متوقف';
    }
  }

  String _merchantTypeAr(String raw) {
    switch (raw.toLowerCase()) {
      case 'restaurant':
        return 'مطعم ومأكولات';
      case 'pharmacy':
        return 'صيدلية ومستحضرات طبية';
      case 'supermarket':
      case 'grocery':
        return 'مواد غذائية وسوبر ماركت';
      case 'bakery':
        return 'مخبوزات ومعجنات';
      case 'electronics':
        return 'موبايلات وإلكترونيات';
      default:
        return raw.isEmpty ? 'متجر محلي' : raw;
    }
  }

  List<String> get _zones {
    final set = <String>{};
    for (final m in _merchants) {
      final z = (m['zone_name'] ?? '').toString().trim();
      if (z.isNotEmpty) set.add(z);
    }
    return set.toList()..sort();
  }

  List<Map<String, dynamic>> get _filteredMerchants {
    final q = _searchCtrl.text.trim().toLowerCase();
    return _merchants.where((m) {
      final st = _effectiveState(m);
      if (_statusFilter != 'all' && st != _statusFilter) return false;
      if (_zoneFilter != 'all' && (m['zone_name'] ?? '').toString().trim() != _zoneFilter) return false;
      if (q.isNotEmpty) {
        final hay = '${m['business_name_ar'] ?? ''} ${m['zone_name'] ?? ''} ${m['phone'] ?? ''} ${m['merchant_type'] ?? ''}'
            .toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();
  }

  Future<void> _toggleMerchantOpen(Map<String, dynamic> m) async {
    final currentlyOpen = _isOpen(m);
    try {
      await widget.api.updateMerchantAdmin(m['id'].toString(), {'is_open_now': !currentlyOpen});
      if (mounted) {
        showAdminSnack(
          context,
          !currentlyOpen ? 'تم تشغيل المتجر واستقبال الطلبات' : 'تم إيقاف المتجر مؤقتاً',
        );
      }
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _approveMerchant(Map<String, dynamic> m) async {
    try {
      await widget.api.updateMerchantAdmin(m['id'].toString(), {
        'verification_status': 'approved',
        'is_open_now': true,
      });
      if (mounted) showAdminSnack(context, 'تم اعتماد وتشغيل المتجر بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _changeMerchantPhone(Map<String, dynamic> m) async {
    final ctrl = TextEditingController(text: (m['phone'] ?? '').toString());
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('تغيير رقم التاجر', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('هيوصل إشعار للتاجر إن رقمه اتغيّر.'),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(labelText: 'رقم الهاتف الجديد', border: OutlineInputBorder()),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('تغيير الرقم')),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.api.changeMerchantPhone(m['id'].toString(), ctrl.text.trim());
      if (mounted) showAdminSnack(context, 'تم تغيير رقم التاجر وبعتناله إشعار');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  void _openMerchantDetailSheet(Map<String, dynamic> m) {
    final st = _effectiveState(m);
    final phone = (m['phone'] ?? '').toString();
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 22),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: _stateColor(st).withValues(alpha: 0.18),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Icon(Icons.storefront_rounded, color: _stateColor(st)),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            (m['business_name_ar'] ?? '').toString(),
                            style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900),
                          ),
                          Text(
                            '${_merchantTypeAr((m['merchant_type'] ?? '').toString())} • ${m['zone_name'] ?? 'المنزلة'}',
                            style: TextStyle(color: p.muted, fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    StatusPill(text: _stateLabel(st), color: _stateColor(st), solid: true),
                  ],
                ),
                const SizedBox(height: 12),
                AdminSurfaceCard(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    children: [
                      _MerchantStatLine('الطلبات النشطة', '${m['active_orders_count'] ?? 0}'),
                      _MerchantStatLine('طلبات جديدة بانتظار القبول', '${m['new_orders_count'] ?? 0}'),
                      _MerchantStatLine('قيد التجهيز حالياً', '${m['preparing_count'] ?? 0}'),
                      _MerchantStatLine('نسبة العمولة', '${m['commission_rate'] ?? 10}%'),
                      _MerchantStatLine('التقييم', '⭐ ${m['rating_avg'] ?? 4.8} (${m['rating_count'] ?? 0} تقييم)'),
                      _MerchantStatLine('رقم الهاتف', phone.isEmpty ? '—' : phone),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    if (phone.isNotEmpty)
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () {
                            Clipboard.setData(ClipboardData(text: phone));
                            Navigator.pop(ctx);
                            showAdminSnack(context, 'تم نسخ رقم المتجر: $phone');
                          },
                          icon: const Icon(Icons.phone_rounded, size: 16),
                          label: const Text('نسخ الهاتف'),
                        ),
                      ),
                    if (widget.user.hasPermission('merchants.verify')) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        child: !_isApproved(m)
                            ? FilledButton.icon(
                                style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                                onPressed: () {
                                  Navigator.pop(ctx);
                                  _approveMerchant(m);
                                },
                                icon: const Icon(Icons.verified_rounded, size: 16),
                                label: const Text('اعتماد المتجر'),
                              )
                            : FilledButton.icon(
                                style: FilledButton.styleFrom(
                                  backgroundColor: _isOpen(m) ? AdminPalette.orange : AdminPalette.purple,
                                ),
                                onPressed: () {
                                  Navigator.pop(ctx);
                                  _toggleMerchantOpen(m);
                                },
                                icon: Icon(_isOpen(m) ? Icons.pause_rounded : Icons.play_arrow_rounded, size: 18),
                                label: Text(_isOpen(m) ? 'إيقاف مؤقت' : 'تشغيل المتجر'),
                              ),
                      ),
                    ],
                  ],
                ),
                if (widget.user.hasPermission('merchants.verify')) ...[
                  const SizedBox(height: 8),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: () {
                        Navigator.pop(ctx);
                        _changeMerchantPhone(m);
                      },
                      icon: const Icon(Icons.edit_rounded, size: 16),
                      label: const Text('تغيير رقم الهاتف'),
                    ),
                  ),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  void _openMerchantsMapSheet() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return Directionality(
          textDirection: TextDirection.rtl,
          child: SizedBox(
            height: MediaQuery.of(ctx).size.height * 0.65,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.map_rounded, color: AdminPalette.purpleGlow),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text('توزيع المتاجر والصيدليات حسب المناطق',
                            style: TextStyle(color: p.ink, fontSize: 15.5, fontWeight: FontWeight.w900)),
                      ),
                      IconButton(icon: const Icon(Icons.close_rounded), onPressed: () => Navigator.pop(ctx)),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: ListView.separated(
                      itemCount: _merchants.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 8),
                      itemBuilder: (_, idx) {
                        final m = _merchants[idx];
                        final st = _effectiveState(m);
                        return AdminSurfaceCard(
                          padding: const EdgeInsets.all(12),
                          child: Row(
                            children: [
                              Icon(Icons.storefront_rounded, color: _stateColor(st)),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text((m['business_name_ar'] ?? '').toString(),
                                        style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
                                    Text(
                                      '${m['zone_name'] ?? 'المنزلة'} • طلبات نشطة: ${m['active_orders_count'] ?? 0}',
                                      style: TextStyle(color: p.muted, fontSize: 11.5),
                                    ),
                                  ],
                                ),
                              ),
                              StatusPill(text: _stateLabel(st), color: _stateColor(st)),
                            ],
                          ),
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final total = _merchants.length;
    final openCount = _merchants.where((m) => _effectiveState(m) == 'open').length;
    final delayedCount = _merchants.where((m) => _effectiveState(m) == 'delayed').length;
    final closedCount = _merchants.where((m) => _effectiveState(m) == 'closed' || _effectiveState(m) == 'pending').length;
    final filtered = _filteredMerchants;
    final focusStore = _selectedMerchant ?? (filtered.isNotEmpty ? filtered.first : null);
    final zoneOptions = _zones;
    if (_zoneFilter != 'all' && !zoneOptions.contains(_zoneFilter)) {
      _zoneFilter = 'all';
    }

    return RefreshIndicator(
      onRefresh: _load,
      color: AdminPalette.purpleGlow,
      child: CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
            sliver: SliverToBoxAdapter(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // Dusk Skyline Header Banner (Mockup 3)
                  const SkylineSectionBanner(
                    title: 'إدارة المتاجر والتجهيز',
                    subtitle: 'متابعة المتاجر والصيدليات وحالة التجهيز لحظياً',
                    icon: Icons.storefront_rounded,
                    iconColor: AdminPalette.blueSky,
                  ),
                  const SizedBox(height: 12),

                  // 4 Glowing Gradient KPI Cards (Mockup 3)
                  LayoutBuilder(
                    builder: (context, c) {
                      final isWide = c.maxWidth >= 640;
                      return GridView.count(
                        crossAxisCount: isWide ? 4 : 2,
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        crossAxisSpacing: 10,
                        mainAxisSpacing: 10,
                        childAspectRatio: isWide ? 1.6 : 2.15,
                        children: [
                          MockupKpiTile(
                            title: 'إجمالي المتاجر',
                            value: '$total',
                            icon: Icons.store_mall_directory_rounded,
                            gradient: const [Color(0xFFD92323), Color(0xFF7F1D1D)],
                            onTap: () => setState(() => _statusFilter = 'all'),
                          ),
                          MockupKpiTile(
                            title: 'متجر متصل',
                            value: '$openCount',
                            icon: Icons.check_circle_rounded,
                            gradient: const [Color(0xFF10B981), Color(0xFF047857)],
                            onTap: () => setState(() => _statusFilter = 'open'),
                          ),
                          MockupKpiTile(
                            title: 'متجر به تأخير',
                            value: '$delayedCount',
                            icon: Icons.access_time_filled_rounded,
                            gradient: const [Color(0xFFF97316), Color(0xFFC2410C)],
                            onTap: () => setState(() => _statusFilter = 'delayed'),
                          ),
                          MockupKpiTile(
                            title: 'متجر متوقف',
                            value: '$closedCount',
                            icon: Icons.pause_circle_filled_rounded,
                            gradient: const [Color(0xFFEF4444), Color(0xFF991B1B)],
                            onTap: () => setState(() => _statusFilter = 'closed'),
                          ),
                        ],
                      );
                    },
                  ),
                  const SizedBox(height: 12),

                  // Zone Dropdown + Search Bar (Mockup 3)
                  Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        decoration: BoxDecoration(
                          color: p.surfaceAlt,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: p.border),
                        ),
                        child: DropdownButtonHideUnderline(
                          child: DropdownButton<String>(
                            value: _zoneFilter,
                            dropdownColor: p.surface,
                            style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w800),
                            items: [
                              const DropdownMenuItem(value: 'all', child: Text('كل المناطق')),
                              ...zoneOptions.map((z) => DropdownMenuItem(value: z, child: Text(z))),
                            ],
                            onChanged: (v) {
                              if (v != null) setState(() => _zoneFilter = v);
                            },
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: _searchCtrl,
                          style: TextStyle(color: p.ink, fontSize: 13),
                          onChanged: (_) => setState(() {}),
                          decoration: const InputDecoration(
                            hintText: 'البحث باسم المتجر أو المنطقة...',
                            prefixIcon: Icon(Icons.search_rounded, size: 19),
                            contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),

          if (_loading)
            const SliverFillRemaining(
              hasScrollBody: false,
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_error != null)
            SliverFillRemaining(
              hasScrollBody: false,
              child: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(_error!, style: const TextStyle(color: AdminPalette.danger)),
                    const SizedBox(height: 10),
                    OutlinedButton(onPressed: _load, child: const Text('إعادة المحاولة')),
                  ],
                ),
              ),
            )
          else if (filtered.isEmpty)
            const SliverFillRemaining(
              hasScrollBody: false,
              child: AdminEmptyState(
                icon: Icons.storefront_rounded,
                title: 'لا توجد متاجر مطابقة',
                subtitle: 'جرّب اختيار منطقة أخرى أو اسحب للتحديث',
              ),
            )
          else
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 2, 14, 12),
              sliver: SliverList.separated(
                itemCount: filtered.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (_, idx) => _buildMerchantCard(filtered[idx], p),
              ),
            ),

          // Bottom Quick Stats Donut + Merchants Map Preview (Mockup 3)
          if (!_loading && _error == null)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
              sliver: SliverToBoxAdapter(
                child: Column(
                  children: [
                    DonutStatusChart(
                      title: 'إحصائيات سريعة',
                      centerNumber: '$openCount',
                      centerLabel: 'متصل',
                      segments: [
                        DonutSegmentData(label: 'متصل', count: openCount, color: AdminPalette.emerald),
                        DonutSegmentData(label: 'متأخر', count: delayedCount, color: AdminPalette.orange),
                        DonutSegmentData(label: 'متوقف / مراجعة', count: closedCount, color: AdminPalette.danger),
                      ],
                    ),
                    const SizedBox(height: 10),
                    LiveGeoMapPreviewCard(
                      height: 152,
                      calloutTitle: focusStore != null
                          ? (focusStore['business_name_ar'] ?? 'متجر').toString()
                          : 'خريطة المتاجر',
                      calloutSubtitle:
                          focusStore != null ? _stateLabel(_effectiveState(focusStore)) : 'متاجر المنزلة',
                      calloutColor:
                          focusStore != null ? _stateColor(_effectiveState(focusStore)) : AdminPalette.emerald,
                      buttonLabel: 'عرض الخريطة',
                      onOpenMap: _openMerchantsMapSheet,
                      pins: _merchants.take(5).map((m) {
                        final st = _effectiveState(m);
                        return GeoMapPinData(
                          label: (m['business_name_ar'] ?? '').toString(),
                          subtitle: _stateLabel(st),
                          color: _stateColor(st),
                          icon: Icons.storefront_rounded,
                        );
                      }).toList(),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildMerchantCard(Map<String, dynamic> m, AdminPalette p) {
    final st = _effectiveState(m);
    final edge = _stateColor(st);
    final isOpen = _isOpen(m);
    final approved = _isApproved(m);
    final activeOrders = int.tryParse('${m['active_orders_count'] ?? 0}') ?? 0;
    final newOrders = int.tryParse('${m['new_orders_count'] ?? 0}') ?? 0;
    final rating = m['rating_avg'] ?? 4.7;
    final ratingCount = m['rating_count'] ?? 0;
    final imgUrl = (m['image_url'] ?? '').toString().trim();
    final fullImgUrl = imgUrl.startsWith('http')
        ? imgUrl
        : (imgUrl.startsWith('/') ? '${OtlobhaAdminApi.baseUrl}$imgUrl' : '');

    return StatusAccentCard(
      accentColor: edge,
      onTap: () {
        setState(() => _selectedMerchant = m);
        _openMerchantDetailSheet(m);
      },
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Store Thumbnail
              ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  width: 54,
                  height: 54,
                  color: edge.withValues(alpha: 0.14),
                  child: fullImgUrl.isNotEmpty
                      ? Image.network(
                          fullImgUrl,
                          fit: BoxFit.cover,
                          errorBuilder: (_, __, ___) => Icon(Icons.storefront_rounded, color: edge, size: 26),
                        )
                      : Icon(Icons.storefront_rounded, color: edge, size: 26),
                ),
              ),
              const SizedBox(width: 10),
              // Name, Category, Zone, Rating
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            (m['business_name_ar'] ?? '').toString(),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900),
                          ),
                        ),
                        const SizedBox(width: 6),
                        StatusPill(text: _stateLabel(st), color: edge, solid: true),
                      ],
                    ),
                    const SizedBox(height: 3),
                    Text(
                      _merchantTypeAr((m['merchant_type'] ?? '').toString()),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: p.muted, fontSize: 11.5, fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        const Icon(Icons.star_rounded, color: AdminPalette.warning, size: 14),
                        const SizedBox(width: 2),
                        Text('$rating ($ratingCount)',
                            style: TextStyle(color: p.ink, fontSize: 11, fontWeight: FontWeight.w800)),
                        const SizedBox(width: 8),
                        const Icon(Icons.location_on_rounded, color: AdminPalette.purpleGlow, size: 13),
                        const SizedBox(width: 2),
                        Expanded(
                          child: Text(
                            (m['zone_name'] ?? 'المنزلة').toString(),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: p.muted, fontSize: 11, fontWeight: FontWeight.w600),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),

          // Active Orders + Instant Toggle + Details CTA (Mockup 3)
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: p.surfaceAlt,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: p.border),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      'الطلبات: $activeOrders',
                      style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w900),
                    ),
                    if (newOrders > 0) ...[
                      const SizedBox(width: 6),
                      Text(
                        '(+$newOrders جديدة)',
                        style: const TextStyle(
                          color: AdminPalette.emerald,
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const Spacer(),
              if (widget.user.hasPermission('merchants.verify')) ...[
                GlowingActionPillButton(
                  compact: true,
                  label: !approved
                      ? 'اعتماد المتجر'
                      : (st == 'delayed'
                          ? 'إيقاف مؤقت'
                          : (isOpen ? 'مستقبل الطلبات' : 'تشغيل المتجر')),
                  icon: !approved
                      ? Icons.verified_rounded
                      : (st == 'delayed'
                          ? Icons.pause_rounded
                          : (isOpen ? Icons.play_arrow_rounded : Icons.power_settings_new_rounded)),
                  gradient: !approved
                      ? const [Color(0xFF10B981), Color(0xFF047857)]
                      : (st == 'delayed'
                          ? const [Color(0xFFF97316), Color(0xFFC2410C)]
                          : (isOpen
                              ? const [Color(0xFF16A34A), Color(0xFF047857)]
                              : const [Color(0xFFB91C1C), Color(0xFF991B1B)])),
                  onTap: () => !approved ? _approveMerchant(m) : _toggleMerchantOpen(m),
                ),
                const SizedBox(width: 6),
              ],
              OutlinedButton(
                onPressed: () => _openMerchantDetailSheet(m),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  side: BorderSide(color: p.border),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                child: Text('التفاصيل', style: TextStyle(color: p.ink, fontSize: 11.5, fontWeight: FontWeight.w800)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _MerchantStatLine extends StatelessWidget {
  final String label;
  final String value;

  const _MerchantStatLine(this.label, this.value);

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(child: Text(label, style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700))),
          Text(value, style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w800)),
        ],
      ),
    );
  }
}
