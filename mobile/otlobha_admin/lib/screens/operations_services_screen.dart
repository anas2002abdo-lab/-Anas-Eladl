import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

/// Handles remaining Group 2 (التشغيل والعملاء) services:
/// - merchant_requests: طلبات انضمام التجار
/// - store_reviews: تقييمات المتاجر والرقابة
/// - rides: إدارة المشاوير
/// - parcels: اطلبها طرود وانقل أشيائك
/// - services_craftsmen: اطلبها خدمات والصنايعية
/// - customers: العملاء والمستخدمون
/// - market_management: إدارة السوق
/// - auto_chat_messages: رسائل الشات التلقائية
class OperationsServicesScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String serviceKey;

  const OperationsServicesScreen({
    super.key,
    required this.api,
    required this.user,
    required this.serviceKey,
  });

  @override
  State<OperationsServicesScreen> createState() => _OperationsServicesScreenState();
}

class _OperationsServicesScreenState extends State<OperationsServicesScreen> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  bool _saving = false;
  String? _error;

  // Merchant onboarding
  List<Map<String, dynamic>> _applications = [];
  String _appStatusFilter = 'all';

  // Store reviews & reports
  Map<String, dynamic> _reviewsKpis = {};
  List<Map<String, dynamic>> _reviews = [];
  List<Map<String, dynamic>> _reviewReports = [];
  int _reviewsSubTab = 0;

  // Rides
  Map<String, dynamic> _ridesDash = {};
  List<Map<String, dynamic>> _trips = [];
  List<Map<String, dynamic>> _rideDisputes = [];
  int _ridesSubTab = 0;

  // Parcels
  List<Map<String, dynamic>> _parcels = [];

  // Home services & craftsmen
  List<Map<String, dynamic>> _hsProviders = [];
  List<Map<String, dynamic>> _hsRequests = [];
  int _hsSubTab = 0;

  // Customers
  List<Map<String, dynamic>> _customers = [];

  // Market
  List<Map<String, dynamic>> _marketListings = [];

  // Auto-chat config
  Map<String, dynamic> _autoChatConfig = {};
  final Map<String, TextEditingController> _autoChatCtrls = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant OperationsServicesScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.serviceKey != widget.serviceKey) {
      _searchCtrl.clear();
      _load();
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    for (final c in _autoChatCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      switch (widget.serviceKey) {
        case 'merchant_requests':
          final res = await widget.api.fetchMerchantApplications(
            status: _appStatusFilter,
            q: _searchCtrl.text.trim(),
          );
          if (!mounted) return;
          setState(() {
            _applications = ((res['applications'] as List?) ?? [])
                .map((e) => Map<String, dynamic>.from(e as Map))
                .toList();
          });
          break;
        case 'store_reviews':
          final res = await Future.wait<Object>([
            widget.api.fetchStoreReviewsOverview(),
            widget.api.fetchStoreReviews(q: _searchCtrl.text.trim()),
            widget.api.fetchReviewReports(status: 'open'),
          ]);
          if (!mounted) return;
          final ov = res[0] as Map<String, dynamic>;
          setState(() {
            _reviewsKpis = ov['kpis'] is Map ? Map<String, dynamic>.from(ov['kpis'] as Map) : {};
            _reviews = res[1] as List<Map<String, dynamic>>;
            _reviewReports = res[2] as List<Map<String, dynamic>>;
          });
          break;
        case 'rides':
          final res = await Future.wait<Object>([
            widget.api.fetchRidesDashboard().catchError((_) => <String, dynamic>{}),
            widget.api.fetchRidesTrips(),
            widget.api.fetchRidesDisputes().catchError((_) => <Map<String, dynamic>>[]),
          ]);
          if (!mounted) return;
          setState(() {
            _ridesDash = res[0] as Map<String, dynamic>;
            _trips = res[1] as List<Map<String, dynamic>>;
            _rideDisputes = res[2] as List<Map<String, dynamic>>;
          });
          break;
        case 'parcels':
          final list = await widget.api.fetchParcels();
          if (!mounted) return;
          setState(() => _parcels = list);
          break;
        case 'services_craftsmen':
          final res = await Future.wait([
            widget.api.fetchHomeServiceProviders(),
            widget.api.fetchHomeServiceRequests().catchError((_) => <Map<String, dynamic>>[]),
          ]);
          if (!mounted) return;
          setState(() {
            _hsProviders = res[0];
            _hsRequests = res[1];
          });
          break;
        case 'customers':
          final list = await widget.api.fetchCustomers(q: _searchCtrl.text.trim());
          if (!mounted) return;
          setState(() => _customers = list);
          break;
        case 'market_management':
          final list = await widget.api.fetchMarketListings();
          if (!mounted) return;
          setState(() => _marketListings = list);
          break;
        case 'auto_chat_messages':
          final cfg = await widget.api.fetchAutoChatConfig();
          final inner = cfg['config'] is Map ? Map<String, dynamic>.from(cfg['config'] as Map) : cfg;
          if (!mounted) return;
          for (final c in _autoChatCtrls.values) {
            c.dispose();
          }
          _autoChatCtrls.clear();
          inner.forEach((k, v) {
            if (v is String) {
              _autoChatCtrls[k] = TextEditingController(text: v);
            }
          });
          setState(() => _autoChatConfig = inner);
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
      case 'merchant_requests':
        return _buildMerchantRequests(p);
      case 'store_reviews':
        return _buildStoreReviews(p);
      case 'rides':
        return _buildRides(p);
      case 'parcels':
        return _buildParcels(p);
      case 'services_craftsmen':
        return _buildCraftsmen(p);
      case 'customers':
        return _buildCustomers(p);
      case 'market_management':
        return _buildMarket(p);
      case 'auto_chat_messages':
        return _buildAutoChat(p);
      default:
        return const AdminEmptyState(
          icon: Icons.apps_rounded,
          title: 'اختر خدمة من القائمة',
          subtitle: 'جميع خدمات التشغيل متصلة بالسيرفر مباشرة',
        );
    }
  }

  // 1. طلبات انضمام التجار
  Widget _buildMerchantRequests(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'طلبات انضمام التجار',
            subtitle: 'مراجعة واعتماد أو استكمال طلبات المتاجر الجديدة (${_applications.length})',
            icon: Icons.store_mall_directory_rounded,
            iconColor: AdminPalette.emerald,
          ),
          const SizedBox(height: 10),
          SizedBox(
            height: 38,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                for (final f in [
                  ('all', 'الكل'),
                  ('under_review', 'قيد المراجعة'),
                  ('needs_completion', 'يحتاج استكمال'),
                  ('approved', 'مقبول'),
                  ('rejected', 'مرفوض'),
                ])
                  Padding(
                    padding: const EdgeInsets.only(left: 6),
                    child: ChoiceChip(
                      label: Text(f.$2),
                      selected: _appStatusFilter == f.$1,
                      selectedColor: AdminPalette.purple,
                      labelStyle: TextStyle(
                          color: _appStatusFilter == f.$1 ? Colors.white : p.ink, fontWeight: FontWeight.w800),
                      onSelected: (_) {
                        setState(() => _appStatusFilter = f.$1);
                        _load();
                      },
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 10),
          if (_applications.isEmpty)
            const AdminEmptyState(
              icon: Icons.assignment_turned_in_outlined,
              title: 'لا توجد طلبات انضمام في هذا التصنيف',
              subtitle: 'اسحب للتحديث لعرض أحدث الطلبات',
            )
          else
            ..._applications.map((a) {
              final st = (a['status'] ?? '').toString();
              final c = st == 'approved' || st == 'activated'
                  ? AdminPalette.emerald
                  : (st == 'rejected' ? AdminPalette.danger : AdminPalette.orange);
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: StatusAccentCard(
                  accentColor: c,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              (a['business_name_ar'] ?? 'متجر جديد').toString(),
                              style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900),
                            ),
                          ),
                          StatusPill(text: st, color: c, solid: true),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'المالك: ${a['owner_name'] ?? '—'} • ${a['phone'] ?? '—'} • ${a['activity_category'] ?? ''}',
                        style: TextStyle(color: p.muted, fontSize: 12),
                      ),
                      if (st == 'under_review' || st == 'needs_completion') ...[
                        const SizedBox(height: 10),
                        Row(
                          children: [
                            Expanded(
                              child: GlowingActionPillButton(
                                compact: true,
                                label: 'اعتماد الطلب',
                                icon: Icons.verified_rounded,
                                gradient: const [Color(0xFF10B981), Color(0xFF047857)],
                                onTap: () async {
                                  try {
                                    await widget.api.decideMerchantApplication(a['id'].toString(), action: 'approve');
                                    if (mounted) showAdminSnack(context, 'تم اعتماد طلب التاجر');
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
                                    await widget.api.decideMerchantApplication(
                                      a['id'].toString(),
                                      action: 'reject',
                                      rejectionReason: 'عدم استيفاء متطلبات التسجيل',
                                    );
                                    if (mounted) showAdminSnack(context, 'تم رفض الطلب');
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
                    ],
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  // 2. تقييمات المتاجر والرقابة
  Widget _buildStoreReviews(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'تقييمات المتاجر والرقابة',
            subtitle: 'متوسط التقييم: ⭐ ${_reviewsKpis['overall_store_avg'] ?? 0} • بلاغات مفتوحة: ${_reviewReports.length}',
            icon: Icons.star_rate_rounded,
            iconColor: AdminPalette.warning,
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: ChoiceChip(
                  label: Text('التقييمات (${_reviews.length})'),
                  selected: _reviewsSubTab == 0,
                  selectedColor: AdminPalette.purple,
                  labelStyle: TextStyle(color: _reviewsSubTab == 0 ? Colors.white : p.ink, fontWeight: FontWeight.w800),
                  onSelected: (_) => setState(() => _reviewsSubTab = 0),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ChoiceChip(
                  label: Text('البلاغات (${_reviewReports.length})'),
                  selected: _reviewsSubTab == 1,
                  selectedColor: AdminPalette.danger,
                  labelStyle: TextStyle(color: _reviewsSubTab == 1 ? Colors.white : p.ink, fontWeight: FontWeight.w800),
                  onSelected: (_) => setState(() => _reviewsSubTab = 1),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (_reviewsSubTab == 0)
            ...(_reviews.isEmpty
                ? [
                    const AdminEmptyState(
                      icon: Icons.reviews_outlined,
                      title: 'لا توجد تقييمات بعد',
                      subtitle: 'تظهر تقييمات المتاجر والمنتجات هنا فور نشرها',
                    )
                  ]
                : _reviews.take(50).map((r) {
                    final hidden = (r['status'] ?? '') == 'hidden';
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: StatusAccentCard(
                        accentColor: hidden ? AdminPalette.danger : AdminPalette.warning,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '${r['merchant_name_ar'] ?? 'متجر'} • ⭐ ${r['rating'] ?? 5}',
                                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w800, fontSize: 13.5),
                                  ),
                                ),
                                StatusPill(
                                  text: hidden ? 'مخفي' : 'ظاهر',
                                  color: hidden ? AdminPalette.danger : AdminPalette.emerald,
                                ),
                              ],
                            ),
                            if ((r['comment'] ?? '').toString().isNotEmpty) ...[
                              const SizedBox(height: 4),
                              Text((r['comment'] ?? '').toString(), style: TextStyle(color: p.muted, fontSize: 12.5)),
                            ],
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                Text('${r['customer_name_display'] ?? 'عميل'}',
                                    style: TextStyle(color: p.muted, fontSize: 11)),
                                const Spacer(),
                                TextButton.icon(
                                  onPressed: () async {
                                    try {
                                      await widget.api.moderateStoreReview(
                                        (r['review_type'] ?? 'store').toString(),
                                        r['id'].toString(),
                                        status: hidden ? 'visible' : 'hidden',
                                      );
                                      _load();
                                    } catch (e) {
                                      if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                    }
                                  },
                                  icon: Icon(hidden ? Icons.visibility_rounded : Icons.visibility_off_rounded, size: 16),
                                  label: Text(hidden ? 'إظهار' : 'إخفاء'),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    );
                  }))
          else
            ...(_reviewReports.isEmpty
                ? [
                    const AdminEmptyState(
                      icon: Icons.verified_user_outlined,
                      title: 'لا توجد بلاغات مفتوحة',
                      subtitle: 'جميع بلاغات التقييمات تمت معالجتها',
                    )
                  ]
                : _reviewReports.map((rep) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: StatusAccentCard(
                        accentColor: AdminPalette.danger,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'بلاغ على ${rep['merchant_name_ar'] ?? 'تقييم'}',
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w800),
                            ),
                            Text('السبب: ${rep['reason'] ?? '—'}', style: TextStyle(color: p.muted, fontSize: 12)),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                FilledButton(
                                  style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
                                  onPressed: () async {
                                    await widget.api.resolveReviewReport(rep['id'].toString(),
                                        status: 'resolved', hideReview: true);
                                    _load();
                                  },
                                  child: const Text('إخفاء التقييم وإغلاق'),
                                ),
                                const SizedBox(width: 8),
                                OutlinedButton(
                                  onPressed: () async {
                                    await widget.api.resolveReviewReport(rep['id'].toString(),
                                        status: 'dismissed', hideReview: false);
                                    _load();
                                  },
                                  child: const Text('رفض البلاغ'),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ))),
        ],
      ),
    );
  }

  // 3. إدارة المشاوير
  Widget _buildRides(AdminPalette p) {
    final activeTrips = _ridesDash['active_trips'] ?? _trips.length;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'إدارة المشاوير',
            subtitle: 'متابعة الرحلات المباشرة والنزاعات ($activeTrips رحلة)',
            icon: Icons.local_taxi_rounded,
            iconColor: AdminPalette.blueSky,
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: ChoiceChip(
                  label: Text('الرحلات (${_trips.length})'),
                  selected: _ridesSubTab == 0,
                  selectedColor: AdminPalette.purple,
                  labelStyle: TextStyle(color: _ridesSubTab == 0 ? Colors.white : p.ink, fontWeight: FontWeight.w800),
                  onSelected: (_) => setState(() => _ridesSubTab = 0),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ChoiceChip(
                  label: Text('النزاعات (${_rideDisputes.length})'),
                  selected: _ridesSubTab == 1,
                  selectedColor: AdminPalette.danger,
                  labelStyle: TextStyle(color: _ridesSubTab == 1 ? Colors.white : p.ink, fontWeight: FontWeight.w800),
                  onSelected: (_) => setState(() => _ridesSubTab = 1),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (_ridesSubTab == 0)
            ...(_trips.isEmpty
                ? [
                    const AdminEmptyState(
                      icon: Icons.directions_car_outlined,
                      title: 'لا توجد رحلات مشاوير حالياً',
                      subtitle: 'تظهر جميع رحلات اطلبها مشاوير هنا فور إنشائها',
                    )
                  ]
                : _trips.take(50).map((t) {
                    final st = (t['status'] ?? '').toString();
                    final c = st == 'completed'
                        ? AdminPalette.emerald
                        : (st == 'cancelled' ? AdminPalette.danger : AdminPalette.blueSky);
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: StatusAccentCard(
                        accentColor: c,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    'رحلة #${t['trip_number'] ?? t['id']}',
                                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w900),
                                  ),
                                ),
                                StatusPill(text: st, color: c, solid: true),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'من: ${t['pickup_address'] ?? '—'}\nإلى: ${t['dropoff_address'] ?? '—'}',
                              style: TextStyle(color: p.muted, fontSize: 12),
                            ),
                            const SizedBox(height: 6),
                            Row(
                              children: [
                                Text(
                                  'الأجرة: ${formatMoney(t['fare_amount'] ?? t['estimated_fare'])}',
                                  style: const TextStyle(color: AdminPalette.orange, fontWeight: FontWeight.w800),
                                ),
                                const Spacer(),
                                if (!['completed', 'cancelled'].contains(st))
                                  TextButton(
                                    onPressed: () async {
                                      try {
                                        await widget.api.cancelTrip(t['id'].toString(), reason: 'إلغاء إداري');
                                        if (mounted) showAdminSnack(context, 'تم إلغاء الرحلة');
                                        _load();
                                      } catch (e) {
                                        if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                      }
                                    },
                                    child: const Text('إلغاء الرحلة', style: TextStyle(color: AdminPalette.danger)),
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    );
                  }))
          else
            ...(_rideDisputes.isEmpty
                ? [
                    const AdminEmptyState(
                      icon: Icons.gavel_rounded,
                      title: 'لا توجد نزاعات مشاوير',
                      subtitle: 'كل النزاعات محلولة حالياً',
                    )
                  ]
                : _rideDisputes.map((d) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: StatusAccentCard(
                        accentColor: AdminPalette.danger,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('نزاع رحلة #${d['trip_id'] ?? d['id']}',
                                style: TextStyle(color: p.ink, fontWeight: FontWeight.w900)),
                            Text((d['reason'] ?? d['description'] ?? '—').toString(),
                                style: TextStyle(color: p.muted, fontSize: 12)),
                            const SizedBox(height: 8),
                            FilledButton(
                              onPressed: () async {
                                await widget.api.resolveRideDispute(d['id'].toString(), status: 'resolved');
                                _load();
                              },
                              child: const Text('تم الحل والإغلاق'),
                            ),
                          ],
                        ),
                      ),
                    ))),
        ],
      ),
    );
  }

  // 4. اطلبها طرود وانقل أشيائك
  Widget _buildParcels(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'اطلبها طرود وانقل أشيائك',
            subtitle: 'متابعة شحنات الطرود ونقل الأشياء (${_parcels.length})',
            icon: Icons.local_shipping_rounded,
            iconColor: AdminPalette.orange,
          ),
          const SizedBox(height: 12),
          if (_parcels.isEmpty)
            const AdminEmptyState(
              icon: Icons.inventory_2_outlined,
              title: 'لا توجد طلبات طرود حالياً',
              subtitle: 'ستظهر طلبات شحن الطرود ونقل الأشياء هنا مباشرة',
            )
          else
            ..._parcels.map((pr) {
              final st = (pr['status'] ?? 'pending').toString();
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: st == 'delivered' ? AdminPalette.emerald : AdminPalette.orange,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              'طرد #${pr['parcel_code'] ?? pr['id']}',
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w900),
                            ),
                          ),
                          StatusPill(text: st, color: AdminPalette.orange, solid: true),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'من: ${pr['pickup_address'] ?? pr['sender_name'] ?? '—'} ← إلى: ${pr['dropoff_address'] ?? pr['receiver_name'] ?? '—'}',
                        style: TextStyle(color: p.muted, fontSize: 12),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'الرسوم: ${formatMoney(pr['delivery_fee'] ?? pr['price'] ?? 0)}',
                        style: const TextStyle(color: AdminPalette.emerald, fontWeight: FontWeight.w800, fontSize: 12.5),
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

  // 5. اطلبها خدمات والصنايعية
  Widget _buildCraftsmen(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'اطلبها خدمات والصنايعية',
            subtitle: 'مقدمو الخدمات المنزلية والطلبات (${_hsProviders.length} صنايعي • ${_hsRequests.length} طلب)',
            icon: Icons.handyman_rounded,
            iconColor: AdminPalette.purpleGlow,
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: ChoiceChip(
                  label: Text('الصنايعية (${_hsProviders.length})'),
                  selected: _hsSubTab == 0,
                  selectedColor: AdminPalette.purple,
                  labelStyle: TextStyle(color: _hsSubTab == 0 ? Colors.white : p.ink, fontWeight: FontWeight.w800),
                  onSelected: (_) => setState(() => _hsSubTab = 0),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ChoiceChip(
                  label: Text('طلبات الخدمات (${_hsRequests.length})'),
                  selected: _hsSubTab == 1,
                  selectedColor: AdminPalette.orange,
                  labelStyle: TextStyle(color: _hsSubTab == 1 ? Colors.white : p.ink, fontWeight: FontWeight.w800),
                  onSelected: (_) => setState(() => _hsSubTab = 1),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (_hsSubTab == 0)
            ...(_hsProviders.isEmpty
                ? [
                    const AdminEmptyState(
                      icon: Icons.engineering_outlined,
                      title: 'لا يوجد صنايعية مسجلون',
                      subtitle: 'يظهر مقدمو الخدمات المنزلية هنا للاعتماد والإدارة',
                    )
                  ]
                : _hsProviders.map((pr) {
                    final st = (pr['verification_status'] ?? pr['status'] ?? 'pending').toString();
                    final approved = st == 'approved';
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: StatusAccentCard(
                        accentColor: approved ? AdminPalette.emerald : AdminPalette.orange,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    (pr['full_name'] ?? pr['name'] ?? 'فني').toString(),
                                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w900),
                                  ),
                                ),
                                StatusPill(
                                  text: approved ? 'معتمد' : 'تحت المراجعة',
                                  color: approved ? AdminPalette.emerald : AdminPalette.orange,
                                  solid: true,
                                ),
                              ],
                            ),
                            Text(
                              '${pr['category_name_ar'] ?? pr['specialty'] ?? 'خدمة منزلية'} • ${pr['phone'] ?? '—'}',
                              style: TextStyle(color: p.muted, fontSize: 12),
                            ),
                            if (!approved) ...[
                              const SizedBox(height: 8),
                              Row(
                                children: [
                                  FilledButton(
                                    style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                                    onPressed: () async {
                                      await widget.api.reviewHomeServiceProvider(pr['id'].toString(), status: 'approved');
                                      _load();
                                    },
                                    child: const Text('اعتماد'),
                                  ),
                                  const SizedBox(width: 8),
                                  OutlinedButton(
                                    onPressed: () async {
                                      await widget.api.reviewHomeServiceProvider(pr['id'].toString(),
                                          status: 'rejected', reason: 'غير مستوفٍ');
                                      _load();
                                    },
                                    child: const Text('رفض'),
                                  ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      ),
                    );
                  }))
          else
            ...(_hsRequests.isEmpty
                ? [
                    const AdminEmptyState(
                      icon: Icons.home_repair_service_outlined,
                      title: 'لا توجد طلبات خدمات حالياً',
                      subtitle: 'ستظهر طلبات العملاء للصنايعية هنا',
                    )
                  ]
                : _hsRequests.map((req) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: StatusAccentCard(
                        accentColor: AdminPalette.blueSky,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    (req['category_name_ar'] ?? 'طلب خدمة').toString(),
                                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w800),
                                  ),
                                ),
                                StatusPill(text: (req['status'] ?? 'open').toString(), color: AdminPalette.blueSky),
                              ],
                            ),
                            Text(
                              'العميل: ${req['customer_name'] ?? '—'} • ${req['address'] ?? req['zone_name'] ?? 'المنزلة'}',
                              style: TextStyle(color: p.muted, fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                    ))),
        ],
      ),
    );
  }

  // 6. العملاء والمستخدمون
  Widget _buildCustomers(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'العملاء والمستخدمون',
            subtitle: 'قاعدة عملاء اطلبها وسجل الطلبات (${_customers.length})',
            icon: Icons.people_alt_rounded,
            iconColor: AdminPalette.blue,
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _searchCtrl,
            style: TextStyle(color: p.ink),
            onSubmitted: (_) => _load(),
            decoration: const InputDecoration(
              hintText: 'ابحث باسم العميل أو رقم الهاتف...',
              prefixIcon: Icon(Icons.search_rounded),
            ),
          ),
          const SizedBox(height: 10),
          if (_customers.isEmpty)
            const AdminEmptyState(
              icon: Icons.person_search_rounded,
              title: 'لا يوجد عملاء مطابقون',
              subtitle: 'ابحث بالاسم أو الهاتف أو اسحب للتحديث',
            )
          else
            ..._customers.take(80).map((c) {
              final phone = (c['phone'] ?? '').toString();
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: AdminPalette.blueSky,
                  padding: const EdgeInsets.all(11),
                  child: Row(
                    children: [
                      CircleAvatar(
                        backgroundColor: AdminPalette.blue.withValues(alpha: 0.18),
                        child: const Icon(Icons.person_rounded, color: AdminPalette.blueSky),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              (c['full_name'] ?? c['name'] ?? 'عميل').toString(),
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w800, fontSize: 13.5),
                            ),
                            Text(
                              '${phone.isEmpty ? '—' : phone} • طلبات: ${c['orders_count'] ?? 0}',
                              style: TextStyle(color: p.muted, fontSize: 11.5),
                            ),
                          ],
                        ),
                      ),
                      if (phone.isNotEmpty)
                        IconButton(
                          icon: const Icon(Icons.copy_rounded, size: 18, color: AdminPalette.purpleGlow),
                          onPressed: () {
                            Clipboard.setData(ClipboardData(text: phone));
                            showAdminSnack(context, 'تم نسخ رقم العميل: $phone');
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

  // 7. إدارة السوق
  Widget _buildMarket(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'إدارة السوق',
            subtitle: 'مراجعة والرقابة على إعلانات سوق المنزلة (${_marketListings.length})',
            icon: Icons.storefront_rounded,
            iconColor: AdminPalette.emerald,
          ),
          const SizedBox(height: 12),
          if (_marketListings.isEmpty)
            const AdminEmptyState(
              icon: Icons.local_mall_outlined,
              title: 'لا توجد إعلانات في السوق',
              subtitle: 'ستظهر إعلانات السوق المفتوح هنا للمراجعة والاعتماد',
            )
          else
            ..._marketListings.map((item) {
              final st = (item['status'] ?? 'pending').toString();
              final c = st == 'approved'
                  ? AdminPalette.emerald
                  : (st == 'rejected' ? AdminPalette.danger : AdminPalette.orange);
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: c,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              (item['title'] ?? item['title_ar'] ?? 'إعلان').toString(),
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w900),
                            ),
                          ),
                          StatusPill(text: st, color: c, solid: true),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${item['category'] ?? ''} • السعر: ${formatMoney(item['price'])}',
                        style: TextStyle(color: p.muted, fontSize: 12),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          if (st != 'approved')
                            FilledButton(
                              style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                              onPressed: () async {
                                await widget.api.moderateMarketListing(item['id'].toString(), status: 'approved');
                                _load();
                              },
                              child: const Text('اعتماد'),
                            ),
                          const SizedBox(width: 8),
                          OutlinedButton(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: AdminPalette.danger,
                              side: const BorderSide(color: AdminPalette.danger),
                            ),
                            onPressed: () async {
                              await widget.api.moderateMarketListing(item['id'].toString(),
                                  status: 'rejected', reason: 'مخالف لشروط السوق');
                              _load();
                            },
                            child: const Text('رفض / إخفاء'),
                          ),
                        ],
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

  // 8. رسائل الشات التلقائية
  Widget _buildAutoChat(AdminPalette p) {
    final labels = {
      'welcome_message_ar': 'رسالة الترحيب التلقائية',
      'preparing_message_ar': 'رسالة بدء التجهيز',
      'captain_assigned_message_ar': 'رسالة تعيين الكابتن',
      'on_the_way_message_ar': 'رسالة خروج الكابتن للتوصيل',
      'delivered_message_ar': 'رسالة إتمام التسليم',
      'delay_apology_message_ar': 'رسالة الاعتذار عند التأخير',
    };

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          const SkylineSectionBanner(
            title: 'رسائل الشات التلقائية',
            subtitle: 'تخصيص الردود الآلية المرسلة للعملاء في مراحل الطلب',
            icon: Icons.smart_toy_rounded,
            iconColor: AdminPalette.purpleGlow,
          ),
          const SizedBox(height: 12),
          AdminSurfaceCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_autoChatCtrls.isEmpty)
                  Text('لا توجد حقول نصية قابلة للتعديل حالياً.', style: TextStyle(color: p.muted))
                else
                  ..._autoChatCtrls.entries.map((entry) {
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: TextField(
                        controller: entry.value,
                        style: TextStyle(color: p.ink, fontSize: 13),
                        maxLines: 2,
                        decoration: InputDecoration(
                          labelText: labels[entry.key] ?? entry.key,
                        ),
                      ),
                    );
                  }),
                GlowingActionPillButton(
                  label: _saving ? 'جارٍ الحفظ...' : 'حفظ رسائل الشات التلقائية',
                  icon: Icons.save_rounded,
                  gradient: const [Color(0xFF9333EA), Color(0xFF6D28D9)],
                  onTap: _saving
                      ? null
                      : () async {
                          setState(() => _saving = true);
                          try {
                            final next = Map<String, dynamic>.from(_autoChatConfig);
                            _autoChatCtrls.forEach((k, ctrl) => next[k] = ctrl.text.trim());
                            await widget.api.updateAutoChatConfig(next);
                            if (mounted) showAdminSnack(context, 'تم حفظ رسائل الشات التلقائية بنجاح');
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
