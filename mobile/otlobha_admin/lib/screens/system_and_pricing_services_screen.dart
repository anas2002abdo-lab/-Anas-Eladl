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

  // Pricing, Dispatch & Financial Model
  List<Map<String, dynamic>> _pricingRules = [];
  Map<String, dynamic> _dispatchConfig = {};
  Map<String, dynamic> _financialModel = {};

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
            widget.api.fetchPricingRules().catchError((_) => <Map<String, dynamic>>[]),
            widget.api.fetchDispatchConfig().catchError((_) => <String, dynamic>{}),
            widget.api.fetchFinancialModel().catchError((_) => <String, dynamic>{}),
          ]);
          if (!mounted) return;
          setState(() {
            _pricingRules = res[0] as List<Map<String, dynamic>>;
            _dispatchConfig = res[1] as Map<String, dynamic>;
            _financialModel = res[2] as Map<String, dynamic>;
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

  Widget _buildPricingAndDispatch(AdminPalette p) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          const SkylineSectionBanner(
            title: 'التسعير والتوزيع والمالية',
            subtitle: 'قواعد التسعير، إعدادات التوزيع الذكي، والنموذج المالي',
            icon: Icons.price_change_rounded,
            iconColor: AdminPalette.orange,
          ),
          const SizedBox(height: 12),
          Text('قواعد التسعير (${_pricingRules.length})',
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
          if (_financialModel.isNotEmpty) ...[
            const SizedBox(height: 12),
            Text('النموذج المالي ونسب العمولات',
                style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900)),
            const SizedBox(height: 8),
            AdminSurfaceCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                children: _financialModel.entries.take(8).map((e) {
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
