import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

/// Handles remaining Group 3 (المالية والنظام) services:
/// - pricing_finance: التسعير والتوزيع والمالية
/// - services_zones: الخدمات ومناطق المنزلة
/// - cloud_database: قاعدة البيانات السحابية
class SystemAndPricingServicesScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String serviceKey;

  const SystemAndPricingServicesScreen({
    super.key,
    required this.api,
    required this.user,
    required this.serviceKey,
  });

  @override
  State<SystemAndPricingServicesScreen> createState() => _SystemAndPricingServicesScreenState();
}

class _SystemAndPricingServicesScreenState extends State<SystemAndPricingServicesScreen> {
  bool _loading = true;
  bool _saving = false;
  String? _error;

  // Unified Commissions
  Map<String, dynamic> _commissionSettings = {};
  List<Map<String, dynamic>> _commissionMerchants = [];
  String _merchantSearch = '';
  String _merchantTypeFilter = 'all';

  // Pricing, Dispatch & Financial Model
  List<Map<String, dynamic>> _pricingRules = [];
  Map<String, dynamic> _dispatchConfig = {};

  // Services & Zones
  List<Map<String, dynamic>> _services = [];
  List<Map<String, dynamic>> _zones = [];

  // Cloud Database Sync
  Map<String, dynamic> _cloudStatus = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant SystemAndPricingServicesScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.serviceKey != widget.serviceKey) {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      switch (widget.serviceKey) {
        case 'pricing_finance':
          final res = await Future.wait<Object>([
            widget.api.fetchCommissions().catchError((_) => <String, dynamic>{}),
            widget.api.fetchPricingRules().catchError((_) => <Map<String, dynamic>>[]),
            widget.api.fetchDispatchConfig().catchError((_) => <String, dynamic>{}),
          ]);
          if (!mounted) return;
          final commPayload = res[0] as Map<String, dynamic>;
          final rawSettings = commPayload['settings'];
          final rawMerchants = commPayload['merchants'];
          setState(() {
            _commissionSettings = rawSettings is Map
                ? Map<String, dynamic>.from(rawSettings)
                : <String, dynamic>{};
            _commissionMerchants = rawMerchants is List
                ? rawMerchants
                    .whereType<Map>()
                    .map((e) => Map<String, dynamic>.from(e))
                    .toList()
                : <Map<String, dynamic>>[];
            _pricingRules = res[1] as List<Map<String, dynamic>>;
            _dispatchConfig = res[2] as Map<String, dynamic>;
          });
          break;
        case 'services_zones':
          final res = await Future.wait([
            widget.api.fetchServices(),
            widget.api.fetchZones(),
          ]);
          if (!mounted) return;
          setState(() {
            _services = res[0];
            _zones = res[1];
          });
          break;
        case 'cloud_database':
          final status = await widget.api.fetchCloudSyncStatus();
          if (!mounted) return;
          setState(() => _cloudStatus = status);
          break;
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openAddZoneDialog() async {
    final nameCtrl = TextEditingController();
    final baseCtrl = TextEditingController(text: '15');
    final perKmCtrl = TextEditingController(text: '3');
    final radiusCtrl = TextEditingController(text: '5');
    String zoneType = 'city_center';

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: const Text('إضافة منطقة جديدة بالمنزلة', style: TextStyle(fontWeight: FontWeight.w900)),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'اسم المنطقة / القرية')),
                  const SizedBox(height: 8),
                  DropdownButtonFormField<String>(
                    value: zoneType,
                    decoration: const InputDecoration(labelText: 'النوع'),
                    items: const [
                      DropdownMenuItem(value: 'city_center', child: Text('داخل المدينة')),
                      DropdownMenuItem(value: 'village', child: Text('قرية مجاورة')),
                      DropdownMenuItem(value: 'highway', child: Text('طريق سريع')),
                    ],
                    onChanged: (v) {
                      if (v != null) setDlg(() => zoneType = v);
                    },
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: baseCtrl,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: 'سعر التوصيل الأساسي (ج.م)'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: perKmCtrl,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: 'سعر الكيلومتر (ج.م)'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: radiusCtrl,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: 'نصف القطر (كم)'),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              FilledButton(
                onPressed: () async {
                  if (nameCtrl.text.trim().isEmpty) return;
                  try {
                    await widget.api.createZone(
                      nameAr: nameCtrl.text.trim(),
                      zoneType: zoneType,
                      baseDeliveryFee: double.tryParse(baseCtrl.text) ?? 15,
                      perKmFee: double.tryParse(perKmCtrl.text) ?? 3,
                      radiusKm: double.tryParse(radiusCtrl.text) ?? 5,
                    );
                    if (ctx.mounted) Navigator.pop(ctx, true);
                  } catch (e) {
                    if (ctx.mounted) showAdminSnack(ctx, e.toString(), isError: true);
                  }
                },
                child: const Text('إضافة'),
              ),
            ],
          ),
        ),
      ),
    );
    nameCtrl.dispose();
    baseCtrl.dispose();
    perKmCtrl.dispose();
    radiusCtrl.dispose();
    if (saved == true) {
      if (mounted) showAdminSnack(context, 'تمت إضافة المنطقة بنجاح');
      _load();
    }
  }

  Future<void> _openEditPricingRuleDialog(Map<String, dynamic> rule) async {
    final baseCtrl = TextEditingController(text: '${rule['base_fare'] ?? 0}');
    final perKmCtrl = TextEditingController(text: '${rule['per_km_rate'] ?? 0}');
    final minCtrl = TextEditingController(text: '${rule['min_fare'] ?? 0}');

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: Text('تعديل تسعير: ${rule['name_ar'] ?? rule['service_key'] ?? ''}'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: baseCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'السعر الأساسي (ج.م)'),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: perKmCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'سعر الكيلومتر (ج.م)'),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: minCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'الحد الأدنى (ج.م)'),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            FilledButton(
              onPressed: () async {
                try {
                  final payload = Map<String, dynamic>.from(rule);
                  payload['base_fare'] = double.tryParse(baseCtrl.text) ?? rule['base_fare'];
                  payload['per_km_rate'] = double.tryParse(perKmCtrl.text) ?? rule['per_km_rate'];
                  payload['min_fare'] = double.tryParse(minCtrl.text) ?? rule['min_fare'];
                  await widget.api.updatePricingRule(rule['id'].toString(), payload);
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } catch (e) {
                  if (ctx.mounted) showAdminSnack(ctx, e.toString(), isError: true);
                }
              },
              child: const Text('حفظ'),
            ),
          ],
        ),
      ),
    );
    baseCtrl.dispose();
    perKmCtrl.dispose();
    minCtrl.dispose();
    if (saved == true) {
      if (mounted) showAdminSnack(context, 'تم تحديث قاعدة التسعير');
      _load();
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
      case 'pricing_finance':
        return _buildPricingAndDispatch(p);
      case 'services_zones':
        return _buildServicesAndZones(p);
      case 'cloud_database':
        return _buildCloudDatabase(p);
      default:
        return const AdminEmptyState(
          icon: Icons.settings_rounded,
          title: 'إعدادات النظام',
          subtitle: 'اختر خدمة من القائمة الجانبية',
        );
    }
  }

  double _commVal(String key, double fallback) {
    final v = _commissionSettings[key];
    if (v is num) return v.toDouble();
    return double.tryParse('$v') ?? fallback;
  }

  String _fmtPct(double v) {
    return v == v.roundToDouble() ? '${v.toInt()}%' : '${v.toStringAsFixed(1)}%';
  }

  String _merchantTypeLabel(String type) {
    switch (type) {
      case 'restaurant':
        return 'مطعم';
      case 'pharmacy':
        return 'صيدلية';
      case 'supermarket':
      case 'grocery':
        return 'سوبر ماركت';
      default:
        return 'متجر';
    }
  }

  Future<void> _openEditCommissionsDialog() async {
    final captainCtrl = TextEditingController(text: '${_commVal('captain_delivery_commission_pct', 15)}');
    final defaultMerchCtrl = TextEditingController(text: '${_commVal('default_merchant_commission_pct', 12)}');
    final parcelsCtrl = TextEditingController(text: '${_commVal('parcels_commission_pct', 15)}');
    final ridesCtrl = TextEditingController(text: '${_commVal('rides_commission_pct', 15)}');
    final travelCtrl = TextEditingController(text: '${_commVal('travel_commission_pct', 10)}');
    final cargoCtrl = TextEditingController(text: '${_commVal('cargo_commission_pct', 15)}');
    final homeCtrl = TextEditingController(text: '${_commVal('home_services_commission_pct', 15)}');
    final marketCtrl = TextEditingController(text: '${_commVal('market_commission_pct', 10)}');

    double parsePct(TextEditingController c, double fb) {
      final parsed = double.tryParse(c.text.trim()) ?? fb;
      return parsed.clamp(0.0, 100.0).toDouble();
    }

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تعديل نسب العمولات الرسمية', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: captainCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(
                    labelText: 'عمولة الطيار (من رسوم التوصيل فقط %)',
                    helperText: 'تُخصم من مبلغ التوصيل فقط بعيداً عن قيمة المنتجات',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: defaultMerchCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(
                    labelText: 'عمولة التاجر الافتراضية للمنضمين الجدد (%)',
                    helperText: 'على المنتجات المباعة فقط — ولكل تاجر نسبته الخاصة',
                  ),
                ),
                const SizedBox(height: 12),
                const Align(
                  alignment: Alignment.centerRight,
                  child: Text(
                    'عمولة المنصة على كامل قيمة الخدمة (%)',
                    style: TextStyle(fontWeight: FontWeight.w900, fontSize: 13),
                  ),
                ),
                const SizedBox(height: 6),
                TextField(
                  controller: parcelsCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'الطرود — اطلبها أي حاجة (%)'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: ridesCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'المشاوير — اطلبها مشوار (%)'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: travelCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'حجز السفر والمواصلات (%)'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: cargoCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'انقل أشيائك — النقل والعفش (%)'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: homeCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'اطلبها خدمات — الصنايعية والمنزل (%)'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: marketCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'السوق المحلي (%)'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            FilledButton(
              onPressed: () async {
                try {
                  await widget.api.updateCommissions({
                    'captain_delivery_commission_pct': parsePct(captainCtrl, 15),
                    'default_merchant_commission_pct': parsePct(defaultMerchCtrl, 12),
                    'parcels_commission_pct': parsePct(parcelsCtrl, 15),
                    'rides_commission_pct': parsePct(ridesCtrl, 15),
                    'travel_commission_pct': parsePct(travelCtrl, 10),
                    'cargo_commission_pct': parsePct(cargoCtrl, 15),
                    'home_services_commission_pct': parsePct(homeCtrl, 15),
                    'market_commission_pct': parsePct(marketCtrl, 10),
                  });
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } catch (e) {
                  if (ctx.mounted) showAdminSnack(ctx, e.toString(), isError: true);
                }
              },
              child: const Text('حفظ العمولات'),
            ),
          ],
        ),
      ),
    );
    captainCtrl.dispose();
    defaultMerchCtrl.dispose();
    parcelsCtrl.dispose();
    ridesCtrl.dispose();
    travelCtrl.dispose();
    cargoCtrl.dispose();
    homeCtrl.dispose();
    marketCtrl.dispose();

    if (saved == true) {
      if (mounted) showAdminSnack(context, 'تم تحديث نسب العمولات الرسمية بنجاح');
      _load();
    }
  }

  Future<void> _openEditMerchantCommissionDialog(Map<String, dynamic> m) async {
    final currentRate = (m['commission_rate'] is num)
        ? (m['commission_rate'] as num).toDouble()
        : (double.tryParse('${m['commission_rate']}') ?? 12.0);
    final rateCtrl = TextEditingController(text: '$currentRate');
    final name = (m['business_name_ar'] ?? m['name'] ?? 'تاجر').toString();

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: Text('عمولة: $name', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'تُحسب هذه العمولة على قيمة المنتجات المباعة فقط (بعيداً عن رسوم التوصيل).',
                style: TextStyle(fontSize: 12),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: rateCtrl,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(
                  labelText: 'نسبة العمولة المخصصة (%)',
                  suffixText: '%',
                ),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            FilledButton(
              onPressed: () async {
                final val = double.tryParse(rateCtrl.text.trim());
                if (val == null || val < 0 || val > 100) {
                  if (ctx.mounted) showAdminSnack(ctx, 'أدخل نسبة صحيحة بين 0 و 100', isError: true);
                  return;
                }
                try {
                  await widget.api.updateMerchantCommission(m['id'].toString(), val);
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } catch (e) {
                  if (ctx.mounted) showAdminSnack(ctx, e.toString(), isError: true);
                }
              },
              child: const Text('حفظ النسبة'),
            ),
          ],
        ),
      ),
    );
    rateCtrl.dispose();
    if (saved == true) {
      if (mounted) showAdminSnack(context, 'تم تحديث عمولة $name بنجاح');
      _load();
    }
  }

  Widget _buildPricingAndDispatch(AdminPalette p) {
    final captainPct = _commVal('captain_delivery_commission_pct', 15);
    final captainNetPct = (100.0 - captainPct).clamp(0.0, 100.0).toDouble();
    final exampleFee = 20.0;
    final examplePlatform = (exampleFee * captainPct / 100.0);
    final exampleCaptain = exampleFee - examplePlatform;

    final serviceItems = <Map<String, dynamic>>[
      {'label': 'الطرود (اطلبها أي حاجة)', 'pct': _commVal('parcels_commission_pct', 15), 'icon': Icons.inventory_2_rounded},
      {'label': 'المشاوير (اطلبها مشوار)', 'pct': _commVal('rides_commission_pct', 15), 'icon': Icons.directions_car_rounded},
      {'label': 'حجز السفر والمواصلات', 'pct': _commVal('travel_commission_pct', 10), 'icon': Icons.directions_bus_rounded},
      {'label': 'انقل أشيائك (النقل والعفش)', 'pct': _commVal('cargo_commission_pct', 15), 'icon': Icons.local_shipping_rounded},
      {'label': 'اطلبها خدمات (الصنايعية)', 'pct': _commVal('home_services_commission_pct', 15), 'icon': Icons.handyman_rounded},
      {'label': 'السوق المحلي', 'pct': _commVal('market_commission_pct', 10), 'icon': Icons.storefront_rounded},
    ];

    final q = _merchantSearch.trim().toLowerCase();
    final filteredMerchants = _commissionMerchants.where((m) {
      final type = (m['merchant_type'] ?? 'store').toString();
      if (_merchantTypeFilter != 'all' && type != _merchantTypeFilter) return false;
      if (q.isEmpty) return true;
      final name = (m['business_name_ar'] ?? '').toString().toLowerCase();
      final phone = (m['phone'] ?? '').toString().toLowerCase();
      return name.contains(q) || phone.contains(q);
    }).toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          const SkylineSectionBanner(
            title: 'نظام العمولات الرسمي والتسعير',
            subtitle: 'الطيار على التوصيل فقط • التاجر مخصص على المنتجات فقط • باقي الخدمات على كامل الخدمة',
            icon: Icons.percent_rounded,
            iconColor: AdminPalette.emerald,
          ),
          const SizedBox(height: 12),

          // 1. Captain Delivery-Only Commission
          Row(
            children: [
              Expanded(
                child: Text(
                  '1. عمولة الطيار (رسوم التوصيل فقط)',
                  style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900),
                ),
              ),
              FilledButton.icon(
                onPressed: _openEditCommissionsDialog,
                icon: const Icon(Icons.edit_rounded, size: 16),
                label: const Text('تعديل النسب'),
                style: FilledButton.styleFrom(
                  backgroundColor: AdminPalette.emerald,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  textStyle: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          StatusAccentCard(
            accentColor: AdminPalette.emerald,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('نسبة المنصة من التوصيل', style: TextStyle(color: p.muted, fontSize: 11.5)),
                          Text(
                            _fmtPct(captainPct),
                            style: const TextStyle(color: AdminPalette.emerald, fontSize: 22, fontWeight: FontWeight.w900),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('صافي الطيار من التوصيل', style: TextStyle(color: p.muted, fontSize: 11.5)),
                          Text(
                            _fmtPct(captainNetPct),
                            style: TextStyle(color: p.ink, fontSize: 22, fontWeight: FontWeight.w900),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: p.surfaceAlt,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: p.border),
                  ),
                  child: Text(
                    'مثال: طلب توصيله ${exampleFee.toInt()} ج.م ← المنصة ${examplePlatform.toStringAsFixed(1)} ج.م • الطيار ${exampleCaptain.toStringAsFixed(1)} ج.م (لا تُخصم عمولة التاجر من الطيار أبداً)',
                    style: TextStyle(color: p.muted, fontSize: 11.5, height: 1.4),
                  ),
                ),
              ],
            ),
          ),

          const SizedBox(height: 16),

          // 2. Full-service commissions (Parcels, Rides, Travel, Cargo, Home Services, Market)
          Text(
            '2. الطرود والمشاوير وباقي الخدمات (على كامل الخدمة)',
            style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900),
          ),
          const SizedBox(height: 8),
          AdminSurfaceCard(
            padding: const EdgeInsets.all(12),
            child: Column(
              children: [
                ...serviceItems.map((item) => Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Row(
                        children: [
                          Icon(item['icon'] as IconData, size: 18, color: AdminPalette.purpleGlow),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              item['label'] as String,
                              style: TextStyle(color: p.ink, fontSize: 13, fontWeight: FontWeight.w700),
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: AdminPalette.purple.withOpacity(0.15),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              _fmtPct(item['pct'] as double),
                              style: const TextStyle(
                                color: AdminPalette.purpleGlow,
                                fontWeight: FontWeight.w900,
                                fontSize: 13,
                              ),
                            ),
                          ),
                        ],
                      ),
                    )),
                Divider(color: p.border, height: 18),
                Row(
                  children: [
                    const Icon(Icons.add_business_rounded, size: 18, color: AdminPalette.orange),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'العمولة الافتراضية للتاجر الجديد (منتجات فقط)',
                        style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                    ),
                    Text(
                      _fmtPct(_commVal('default_merchant_commission_pct', 12)),
                      style: const TextStyle(color: AdminPalette.orange, fontWeight: FontWeight.w900, fontSize: 13.5),
                    ),
                  ],
                ),
              ],
            ),
          ),

          const SizedBox(height: 16),

          // 3. Per-merchant custom commissions (Products only)
          Text(
            '3. عمولات التجار المخصصة — منتجات فقط (${filteredMerchants.length})',
            style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900),
          ),
          const SizedBox(height: 4),
          Text(
            'كل مطعم أو متجر أو صيدلية له عمولة خاصة على قيمة المنتجات المباعة فقط بعيداً عن رسوم التوصيل',
            style: TextStyle(color: p.muted, fontSize: 11.5),
          ),
          const SizedBox(height: 8),
          TextField(
            decoration: InputDecoration(
              hintText: 'ابحث باسم المطعم أو المتجر...',
              prefixIcon: const Icon(Icons.search_rounded, size: 20),
              isDense: true,
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
            ),
            onChanged: (v) => setState(() => _merchantSearch = v),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final entry in const [
                ['all', 'الكل'],
                ['restaurant', 'المطاعم'],
                ['store', 'المتاجر'],
                ['pharmacy', 'الصيدليات'],
              ])
                ChoiceChip(
                  label: Text(entry[1]),
                  selected: _merchantTypeFilter == entry[0],
                  onSelected: (_) => setState(() => _merchantTypeFilter = entry[0]),
                ),
            ],
          ),
          const SizedBox(height: 8),
          if (filteredMerchants.isEmpty)
            AdminSurfaceCard(
              padding: const EdgeInsets.all(14),
              child: Text('لا يوجد تجار مطابقون للبحث', style: TextStyle(color: p.muted, fontSize: 12.5)),
            )
          else
            ...filteredMerchants.map((m) {
              final rate = (m['commission_rate'] is num)
                  ? (m['commission_rate'] as num).toDouble()
                  : (double.tryParse('${m['commission_rate']}') ?? 12.0);
              final typeStr = _merchantTypeLabel((m['merchant_type'] ?? 'store').toString());
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: AdminPalette.blueSky,
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              (m['business_name_ar'] ?? 'متجر').toString(),
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w800, fontSize: 13.5),
                            ),
                            Text(
                              '$typeStr • عمولة على المنتجات فقط',
                              style: TextStyle(color: p.muted, fontSize: 11.5),
                            ),
                          ],
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(
                          color: AdminPalette.blue.withOpacity(0.15),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          _fmtPct(rate),
                          style: const TextStyle(color: AdminPalette.blueSky, fontWeight: FontWeight.w900, fontSize: 13.5),
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.edit_rounded, color: AdminPalette.purpleGlow),
                        onPressed: () => _openEditMerchantCommissionDialog(m),
                      ),
                    ],
                  ),
                ),
              );
            }),

          const SizedBox(height: 16),

          // Delivery & Distance Fare Rules (separate from Commissions)
          Text('قواعد تسعيرة التوصيل والمسافات (${_pricingRules.length})',
              style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          ..._pricingRules.map((r) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: AdminPalette.orange,
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              (r['name_ar'] ?? r['service_key'] ?? 'قاعدة تسعير').toString(),
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w800),
                            ),
                            Text(
                              'أساسي: ${r['base_fare'] ?? 0} ج.م • لكل كم: ${r['per_km_rate'] ?? 0} ج.م • حد أدنى: ${r['min_fare'] ?? 0} ج.م',
                              style: TextStyle(color: p.muted, fontSize: 11.5),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.edit_rounded, color: AdminPalette.purpleGlow),
                        onPressed: () => _openEditPricingRuleDialog(r),
                      ),
                    ],
                  ),
                ),
              )),
          if (_dispatchConfig.isNotEmpty) ...[
            const SizedBox(height: 12),
            Text('إعدادات التوزيع التلقائي (Dispatch)',
                style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900)),
            const SizedBox(height: 8),
            AdminSurfaceCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                children: _dispatchConfig.entries.take(8).map((e) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(child: Text(e.key, style: TextStyle(color: p.muted, fontSize: 12))),
                        Text('${e.value}', style: TextStyle(color: p.ink, fontWeight: FontWeight.w800, fontSize: 12.5)),
                      ],
                    ),
                  );
                }).toList(),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Future<void> _openEditServiceDialog(Map<String, dynamic> s) async {
    final nameCtrl = TextEditingController(text: (s['name_ar'] ?? '').toString());
    final msgCtrl = TextEditingController(
      text: ((s['maintenance_msg_ar'] ?? '').toString().trim().isNotEmpty)
          ? s['maintenance_msg_ar'].toString()
          : 'الخدمة متوقفة مؤقتاً، نأسف على إزعاجكم، سيتم الإصلاح في أقرب وقت',
    );
    bool enabled = s['is_enabled'] == true || s['is_enabled'] == 1;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: Text('تعديل الخدمة (${s['service_key'] ?? ''})', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(labelText: 'اسم الخدمة الظاهر للعملاء'),
                  ),
                  const SizedBox(height: 10),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(enabled ? 'الخدمة تعمل الآن' : 'إيقاف مؤقت للخدمة'),
                    value: enabled,
                    activeColor: AdminPalette.emerald,
                    onChanged: (v) => setDlg(() => enabled = v),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: msgCtrl,
                    maxLines: 3,
                    decoration: const InputDecoration(labelText: 'رسالة الإيقاف المؤقت عند فتح الخدمة'),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              FilledButton(
                onPressed: () async {
                  if (nameCtrl.text.trim().isEmpty) return;
                  try {
                    await widget.api.updateService(s['service_key'].toString(), {
                      'name_ar': nameCtrl.text.trim(),
                      'is_enabled': enabled,
                      'maintenance_msg_ar': msgCtrl.text.trim().isNotEmpty
                          ? msgCtrl.text.trim()
                          : 'الخدمة متوقفة مؤقتاً، نأسف على إزعاجكم، سيتم الإصلاح في أقرب وقت',
                    });
                    if (ctx.mounted) Navigator.pop(ctx, true);
                  } catch (e) {
                    if (ctx.mounted) showAdminSnack(ctx, e.toString(), isError: true);
                  }
                },
                child: const Text('حفظ التعديلات'),
              ),
            ],
          ),
        ),
      ),
    );
    nameCtrl.dispose();
    msgCtrl.dispose();
    if (saved == true) {
      if (mounted) showAdminSnack(context, 'تم تحديث إعدادات الخدمة بنجاح');
      _load();
    }
  }

  Widget _buildServicesAndZones(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          SkylineSectionBanner(
            title: 'إدارة جميع الخدمات ومناطق المنزلة',
            subtitle: 'تشغيل وإيقاف مؤقت وتعديل أسماء جميع خدمات المنظومة في صفحة واحدة',
            icon: Icons.map_rounded,
            iconColor: AdminPalette.emerald,
            trailing: IconButton(
              icon: const Icon(Icons.add_location_alt_rounded, color: Colors.white),
              onPressed: _openAddZoneDialog,
            ),
          ),
          const SizedBox(height: 12),
          Text('جميع خدمات المنظومة (${_services.length})',
              style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          ..._services.map((s) {
            final enabled = s['is_enabled'] == true || s['is_enabled'] == 1;
            return Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: StatusAccentCard(
                accentColor: enabled ? AdminPalette.emerald : AdminPalette.danger,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text((s['name_ar'] ?? s['service_key'] ?? '').toString(),
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
                          Text(
                            enabled
                                ? 'تعمل الآن • ${(s['service_key'] ?? '').toString()}'
                                : 'متوقفة مؤقتاً • ${(s['maintenance_msg_ar'] ?? 'الخدمة متوقفة مؤقتاً، نأسف على إزعاجكم، سيتم الإصلاح في أقرب وقت').toString()}',
                            style: TextStyle(color: enabled ? p.muted : AdminPalette.danger, fontSize: 11),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () => _openEditServiceDialog(s),
                      icon: Icon(Icons.edit_rounded, size: 19, color: p.muted),
                      tooltip: 'تعديل الاسم والرسالة',
                    ),
                    Switch(
                      value: enabled,
                      activeColor: AdminPalette.emerald,
                      onChanged: (next) async {
                        try {
                          await widget.api.toggleService(s['service_key'].toString(), next);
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
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: Text('مناطق وقرى المنزلة (${_zones.length})',
                    style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900)),
              ),
              TextButton.icon(
                onPressed: _openAddZoneDialog,
                icon: const Icon(Icons.add_rounded, size: 18),
                label: const Text('إضافة منطقة'),
              ),
            ],
          ),
          const SizedBox(height: 6),
          ..._zones.map((z) {
            final active = z['is_active'] == true || z['is_active'] == 1;
            return Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: StatusAccentCard(
                accentColor: active ? AdminPalette.blueSky : AdminPalette.danger,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text((z['name_ar'] ?? '').toString(),
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
                          Text(
                            'التوصيل: ${z['base_delivery_fee'] ?? 0} ج.م + ${z['per_km_rate'] ?? z['per_km_fee'] ?? 0}/كم • نصف القطر: ${z['radius_km'] ?? 5} كم',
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
                          await widget.api.updateZone(z['id'].toString(), {'is_active': next});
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

  Widget _buildCloudDatabase(AdminPalette p) {
    final tables = (_cloudStatus['tables'] is Map)
        ? Map<String, dynamic>.from(_cloudStatus['tables'] as Map)
        : (_cloudStatus['counts'] is Map ? Map<String, dynamic>.from(_cloudStatus['counts'] as Map) : <String, dynamic>{});

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          const SkylineSectionBanner(
            title: 'قاعدة البيانات السحابية',
            subtitle: 'مراقبة النسخ الاحتياطي السحابي ومزامنة الجداول الحية',
            icon: Icons.cloud_sync_rounded,
            iconColor: AdminPalette.blueSky,
          ),
          const SizedBox(height: 12),
          AdminSurfaceCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Icon(Icons.cloud_done_rounded, color: AdminPalette.emerald, size: 24),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('حالة قاعدة البيانات والمزامنة',
                              style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900)),
                          Text(
                            'آخر مزامنة: ${formatShortTimestamp(_cloudStatus['last_synced_at'] ?? _cloudStatus['timestamp'])}',
                            style: TextStyle(color: p.muted, fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    const StatusPill(text: 'متصل', color: AdminPalette.emerald, solid: true),
                  ],
                ),
                const SizedBox(height: 12),
                GlowingActionPillButton(
                  label: _saving ? 'جارٍ التحديث...' : 'تأكيد وتحديث نقطة المزامنة السحابية',
                  icon: Icons.sync_rounded,
                  gradient: const [Color(0xFF2563EB), Color(0xFF7C3AED)],
                  onTap: _saving
                      ? null
                      : () async {
                          setState(() => _saving = true);
                          try {
                            await widget.api.markCloudSynced();
                            if (mounted) showAdminSnack(context, 'تم تسجيل نقطة المزامنة السحابية بنجاح');
                            _load();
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
          if (tables.isNotEmpty) ...[
            const SizedBox(height: 12),
            Text('إحصائيات الجداول', style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w900)),
            const SizedBox(height: 8),
            AdminSurfaceCard(
              padding: const EdgeInsets.all(12),
              child: Column(
                children: tables.entries.map((e) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(child: Text(e.key, style: TextStyle(color: p.muted, fontSize: 12.5))),
                        StatusPill(text: '${e.value}', color: AdminPalette.purpleGlow),
                      ],
                    ),
                  );
                }).toList(),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
