import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class FleetAndMerchantsScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final int initialTab;

  const FleetAndMerchantsScreen({
    super.key,
    required this.api,
    required this.user,
    this.initialTab = 0,
  });

  @override
  State<FleetAndMerchantsScreen> createState() => _FleetAndMerchantsScreenState();
}

class _FleetAndMerchantsScreenState extends State<FleetAndMerchantsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;
  bool _loading = true;
  String _captainFilter = 'all';
  String _merchantFilter = 'all';
  List<Map<String, dynamic>> _captains = [];
  List<Map<String, dynamic>> _merchants = [];

  @override
  void initState() {
    super.initState();
    _tabCtrl = TabController(length: 2, vsync: this, initialIndex: widget.initialTab.clamp(0, 1));
    _load();
  }

  @override
  void didUpdateWidget(covariant FleetAndMerchantsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialTab != widget.initialTab) {
      _tabCtrl.animateTo(widget.initialTab.clamp(0, 1));
    }
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final results = await Future.wait([
        if (widget.user.canViewFleet) widget.api.fetchCaptainsOverview() else Future.value(<String, dynamic>{}),
        if (widget.user.canViewMerchants) widget.api.fetchMerchantsOverview() else Future.value(<String, dynamic>{}),
      ]);
      if (!mounted) return;
      setState(() {
        _captains = ((results[0]['captains'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
        _merchants = ((results[1]['merchants'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _updateCaptainStatus(Map<String, dynamic> cap, String verificationStatus) async {
    String? reason;
    if (verificationStatus == 'rejected') {
      final ctrl = TextEditingController();
      reason = await showDialog<String>(
        context: context,
        builder: (ctx) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: const Text('سبب الرفض أو التعليق'),
            content: TextField(controller: ctrl, decoration: const InputDecoration(hintText: 'اكتب السبب بوضوح...')),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
                child: const Text('تأكيد'),
              ),
            ],
          ),
        ),
      );
      ctrl.dispose();
      if (reason == null || reason.isEmpty) return;
    }

    try {
      await widget.api.reviewCaptain(
        cap['id'].toString(),
        verificationStatus: verificationStatus,
        rejectionReason: reason,
      );
      if (mounted) showAdminSnack(context, 'تم تحديث حالة الكابتن');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _toggleMerchantOpen(Map<String, dynamic> m) async {
    final current = m['is_open_now'] == true || m['is_open_now'] == 1;
    try {
      await widget.api.updateMerchantAdmin(m['id'].toString(), {'is_open_now': !current});
      if (mounted) showAdminSnack(context, !current ? 'تم فتح المتجر' : 'تم إغلاق المتجر');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _approveMerchant(Map<String, dynamic> m) async {
    try {
      await widget.api.updateMerchantAdmin(m['id'].toString(), {'verification_status': 'approved', 'is_open_now': true});
      if (mounted) showAdminSnack(context, 'تم اعتماد المتجر بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Column(
      children: [
        Container(
          margin: const EdgeInsets.fromLTRB(14, 8, 14, 4),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: p.border),
          ),
          child: TabBar(
            controller: _tabCtrl,
            indicatorSize: TabBarIndicatorSize.tab,
            dividerColor: Colors.transparent,
            indicator: BoxDecoration(
              gradient: const LinearGradient(colors: [AdminPalette.purpleBright, AdminPalette.purple]),
              borderRadius: BorderRadius.circular(12),
            ),
            labelColor: Colors.white,
            unselectedLabelColor: p.muted,
            labelStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5),
            tabs: [
              Tab(text: 'الكباتن والأسطول (${_captains.length})'),
              Tab(text: 'المتاجر والصيدليات (${_merchants.length})'),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabCtrl,
                  children: [
                    _buildCaptainsTab(p),
                    _buildMerchantsTab(p),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _buildCaptainsTab(AdminPalette p) {
    final filtered = _captains.where((c) {
      final avail = (c['availability_status'] ?? '').toString();
      final ver = (c['verification_status'] ?? '').toString();
      if (_captainFilter == 'available') return ver == 'approved' && avail == 'available';
      if (_captainFilter == 'busy') return ver == 'approved' && avail == 'busy';
      if (_captainFilter == 'offline') return avail == 'offline';
      if (_captainFilter == 'pending') return ver != 'approved';
      return true;
    }).toList();

    return Column(
      children: [
        SizedBox(
          height: 46,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            children: [
              for (final f in [
                ('all', 'الكل'),
                ('available', 'متاح'),
                ('busy', 'مشغول'),
                ('offline', 'أوفلاين'),
                ('pending', 'تحت المراجعة'),
              ])
                Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: ChoiceChip(
                    label: Text(f.$2),
                    selected: _captainFilter == f.$1,
                    selectedColor: AdminPalette.purple,
                    labelStyle: TextStyle(
                      color: _captainFilter == f.$1 ? Colors.white : p.ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                    onSelected: (_) => setState(() => _captainFilter = f.$1),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: filtered.isEmpty
              ? const AdminEmptyState(
                  icon: Icons.delivery_dining_rounded,
                  title: 'لا يوجد كباتن في هذا التصنيف',
                  subtitle: 'اسحب للتحديث أو اختر تصنيفاً آخر',
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView.separated(
                    padding: const EdgeInsets.all(14),
                    itemCount: filtered.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (_, idx) {
                      final c = filtered[idx];
                      final ver = (c['verification_status'] ?? '').toString();
                      final avail = (c['availability_status'] ?? '').toString();
                      final activeOrders = int.tryParse('${c['active_orders_count'] ?? 0}') ?? 0;
                      return AdminSurfaceCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    (c['full_name'] ?? '').toString(),
                                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5, color: p.ink),
                                  ),
                                ),
                                StatusPill(
                                  text: ver == 'approved'
                                      ? (avail == 'available' ? 'متاح' : (avail == 'busy' ? 'مشغول' : 'أوفلاين'))
                                      : 'بانتظار الاعتماد',
                                  color: ver == 'approved'
                                      ? (avail == 'available' ? AdminPalette.emerald : AdminPalette.orange)
                                      : AdminPalette.blue,
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '${c['phone'] ?? '—'} • ${c['zone_name'] ?? '—'} • ${c['vehicle_type'] ?? ''}',
                              style: TextStyle(fontSize: 12.5, color: p.muted),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'طلبات نشطة: $activeOrders  •  المكتملة: ${c['completed_count'] ?? 0}  •  التقييم: ${c['rating_avg'] ?? 5.0}  •  الكاش: ${formatMoney(c['cash_on_hand'])}',
                              style: TextStyle(fontSize: 12, color: p.ink, fontWeight: FontWeight.w600),
                            ),
                            if (widget.user.hasAnyPermission(['captains.review', 'captains.suspend'])) ...[
                              const SizedBox(height: 10),
                              Row(
                                children: [
                                  if (ver != 'approved')
                                    FilledButton.icon(
                                      onPressed: () => _updateCaptainStatus(c, 'approved'),
                                      style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                                      icon: const Icon(Icons.verified_rounded, size: 16),
                                      label: const Text('اعتماد الكابتن'),
                                    ),
                                  if (ver == 'approved')
                                    OutlinedButton(
                                      onPressed: () => _updateCaptainStatus(c, 'rejected'),
                                      style: OutlinedButton.styleFrom(
                                        foregroundColor: AdminPalette.danger,
                                        side: const BorderSide(color: AdminPalette.danger),
                                      ),
                                      child: const Text('تعليق الحساب'),
                                    ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      );
                    },
                  ),
                ),
        ),
      ],
    );
  }

  Widget _buildMerchantsTab(AdminPalette p) {
    final filtered = _merchants.where((m) {
      final isOpen = m['is_open_now'] == true || m['is_open_now'] == 1;
      final ver = (m['verification_status'] ?? '').toString();
      if (_merchantFilter == 'open') return isOpen && ver == 'approved';
      if (_merchantFilter == 'closed') return !isOpen;
      if (_merchantFilter == 'pending') return ver != 'approved';
      return true;
    }).toList();

    return Column(
      children: [
        SizedBox(
          height: 46,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            children: [
              for (final f in [
                ('all', 'الكل'),
                ('open', 'مفتوح الآن'),
                ('closed', 'مغلق'),
                ('pending', 'تحت المراجعة'),
              ])
                Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: ChoiceChip(
                    label: Text(f.$2),
                    selected: _merchantFilter == f.$1,
                    selectedColor: AdminPalette.purple,
                    labelStyle: TextStyle(
                      color: _merchantFilter == f.$1 ? Colors.white : p.ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                    onSelected: (_) => setState(() => _merchantFilter = f.$1),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: filtered.isEmpty
              ? const AdminEmptyState(
                  icon: Icons.storefront_rounded,
                  title: 'لا توجد متاجر مطابقة',
                  subtitle: 'اسحب للتحديث أو اختر تصنيفاً آخر',
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView.separated(
                    padding: const EdgeInsets.all(14),
                    itemCount: filtered.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (_, idx) {
                      final m = filtered[idx];
                      final isOpen = m['is_open_now'] == true || m['is_open_now'] == 1;
                      final ver = (m['verification_status'] ?? '').toString();
                      return AdminSurfaceCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    (m['business_name_ar'] ?? '').toString(),
                                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5, color: p.ink),
                                  ),
                                ),
                                StatusPill(
                                  text: ver != 'approved' ? 'تحت المراجعة' : (isOpen ? 'مفتوح' : 'مغلق'),
                                  color: ver != 'approved'
                                      ? AdminPalette.orange
                                      : (isOpen ? AdminPalette.emerald : AdminColors.muted),
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '${m['merchant_type'] ?? 'store'} • ${m['zone_name'] ?? '—'} • ${m['phone'] ?? '—'}',
                              style: TextStyle(fontSize: 12.5, color: p.muted),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'طلبات نشطة: ${m['active_orders_count'] ?? 0}  •  قيد التجهيز: ${m['preparing_count'] ?? 0}  •  العمولة: ${m['commission_rate'] ?? 10}%',
                              style: TextStyle(fontSize: 12, color: p.ink, fontWeight: FontWeight.w600),
                            ),
                            if (widget.user.hasPermission('merchants.verify')) ...[
                              const SizedBox(height: 10),
                              Row(
                                children: [
                                  if (ver != 'approved')
                                    FilledButton.icon(
                                      onPressed: () => _approveMerchant(m),
                                      style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                                      icon: const Icon(Icons.check_rounded, size: 16),
                                      label: const Text('اعتماد المتجر'),
                                    ),
                                  if (ver == 'approved')
                                    OutlinedButton.icon(
                                      onPressed: () => _toggleMerchantOpen(m),
                                      icon: Icon(isOpen ? Icons.lock_outline : Icons.lock_open, size: 16),
                                      label: Text(isOpen ? 'إغلاق مؤقت' : 'فتح المتجر'),
                                    ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      );
                    },
                  ),
                ),
        ),
      ],
    );
  }
}
