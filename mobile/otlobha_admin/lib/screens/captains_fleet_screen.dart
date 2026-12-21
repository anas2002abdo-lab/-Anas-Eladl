import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class CaptainsFleetScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;

  const CaptainsFleetScreen({
    super.key,
    required this.api,
    required this.user,
  });

  @override
  State<CaptainsFleetScreen> createState() => _CaptainsFleetScreenState();
}

class _CaptainsFleetScreenState extends State<CaptainsFleetScreen> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  String? _error;
  String _statusFilter = 'all'; // all | available | busy | offline | pending
  List<Map<String, dynamic>> _captains = [];
  Map<String, dynamic>? _selectedCaptain;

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
      final res = await widget.api.fetchCaptainsOverview();
      final list = ((res['captains'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (!mounted) return;
      setState(() {
        _captains = list;
        if (list.isNotEmpty) {
          _selectedCaptain ??= list.first;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _effectiveState(Map<String, dynamic> c) {
    final ver = (c['verification_status'] ?? '').toString();
    if (ver != 'approved') return 'pending';
    final avail = (c['availability_status'] ?? '').toString();
    if (avail == 'available') return 'available';
    if (avail == 'busy') return 'busy';
    return 'offline';
  }

  Color _stateColor(String st) {
    switch (st) {
      case 'available':
        return AdminPalette.emerald;
      case 'busy':
        return AdminPalette.orange;
      case 'pending':
        return AdminPalette.purpleGlow;
      default:
        return AdminPalette.danger;
    }
  }

  String _stateLabel(String st) {
    switch (st) {
      case 'available':
        return 'متاح الآن';
      case 'busy':
        return 'في الطريق';
      case 'pending':
        return 'تحت التوثيق';
      default:
        return 'غير متاح';
    }
  }

  String _vehicleLabelAr(String raw) {
    switch (raw.toLowerCase()) {
      case 'motorcycle':
      case 'bike':
        return 'دراجة نارية';
      case 'car':
        return 'سيارة';
      case 'tuk_tuk':
      case 'tuktuk':
        return 'توكتوك';
      case 'van':
      case 'pickup':
        return 'نقل / فان';
      default:
        return raw.isEmpty ? 'دراجة نارية' : raw;
    }
  }

  List<Map<String, dynamic>> get _filteredCaptains {
    final q = _searchCtrl.text.trim().toLowerCase();
    return _captains.where((c) {
      final st = _effectiveState(c);
      if (_statusFilter != 'all' && st != _statusFilter) return false;
      if (q.isNotEmpty) {
        final hay = '${c['full_name'] ?? ''} ${c['phone'] ?? ''} ${c['id'] ?? ''} ${c['zone_name'] ?? ''} ${c['plate_number'] ?? ''}'
            .toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();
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
            title: const Text('تعليق / رفض حساب الكابتن', style: TextStyle(fontWeight: FontWeight.w900)),
            content: TextField(
              controller: ctrl,
              maxLines: 2,
              decoration: const InputDecoration(hintText: 'اكتب السبب بوضوح...'),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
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
      if (mounted) showAdminSnack(context, 'تم تحديث حالة الكابتن بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _confirmAndResetCashDue(Map<String, dynamic> cap) async {
    final currentCash = (cap['cash_on_hand'] is num)
        ? (cap['cash_on_hand'] as num).toDouble()
        : (double.tryParse('${cap['cash_on_hand']}') ?? 0.0);
    final name = (cap['full_name'] ?? 'الكابتن').toString();
    final noteCtrl = TextEditingController();

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تصفير الكاش المستحق للمنصة', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'هل تريد تصفير عهدة الكاش للطيار $name من ${currentCash.toStringAsFixed(2)} ج.م إلى 0.00 ج.م؟',
                style: const TextStyle(fontSize: 13),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: noteCtrl,
                decoration: const InputDecoration(labelText: 'ملاحظة التوريد (اختياري)'),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('تأكيد التصفير'),
            ),
          ],
        ),
      ),
    );
    final note = noteCtrl.text.trim();
    noteCtrl.dispose();
    if (ok != true) return;
    try {
      await widget.api.resetCaptainCashDue(cap['id'].toString(), note: note);
      if (mounted) showAdminSnack(context, 'تم تصفير الكاش المستحق للطيار $name بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _changeCaptainPhone(Map<String, dynamic> cap) async {
    final ctrl = TextEditingController(text: (cap['phone'] ?? '').toString());
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('تغيير رقم الكابتن', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('هيوصل إشعار للكابتن إن رقمه اتغيّر.'),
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
      await widget.api.changeCaptainPhone(cap['id'].toString(), ctrl.text.trim());
      if (mounted) showAdminSnack(context, 'تم تغيير رقم الكابتن وبعتناله إشعار');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  void _openCaptainDetailSheet(Map<String, dynamic> cap) {
    final st = _effectiveState(cap);
    final ver = (cap['verification_status'] ?? '').toString();
    final phone = (cap['phone'] ?? '').toString();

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
                    CircleAvatar(
                      radius: 24,
                      backgroundColor: _stateColor(st).withValues(alpha: 0.2),
                      child: Icon(Icons.two_wheeler_rounded, color: _stateColor(st), size: 24),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            (cap['full_name'] ?? '').toString(),
                            style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900),
                          ),
                          Text(
                            'كود #${cap['id']} • ${cap['zone_name'] ?? 'المنزلة'}',
                            style: TextStyle(color: p.muted, fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    StatusPill(text: _stateLabel(st), color: _stateColor(st), solid: true),
                  ],
                ),
                const SizedBox(height: 14),
                AdminSurfaceCard(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    children: [
                      _RowStat('رقم الهاتف', phone.isEmpty ? '—' : phone),
                      _RowStat('المركبة واللوحة', '${_vehicleLabelAr((cap['vehicle_type'] ?? '').toString())} • ${cap['plate_number'] ?? '—'}'),
                      _RowStat('الطلبات النشطة / المكتملة', '${cap['active_orders_count'] ?? 0} نشط • ${cap['completed_count'] ?? 0} مكتمل'),
                      _RowStat('كاش مستحق للمنصة (من العملاء)', formatMoney(cap['cash_on_hand'])),
                      _RowStat('التقييم', '⭐ ${cap['rating_avg'] ?? 5.0}'),
                      _RowStat('آخر تحديث موقع', formatRelativeAr(cap['last_location_at'] ?? cap['updated_at'])),
                    ],
                  ),
                ),
                const SizedBox(height: 10),
                if (widget.user.hasAnyPermission(['captains.monitor', 'captains.review', 'settlements.approve', 'wallet.adjust_with_reason']))
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: AdminPalette.emerald,
                      minimumSize: const Size.fromHeight(44),
                    ),
                    onPressed: () {
                      Navigator.pop(ctx);
                      _confirmAndResetCashDue(cap);
                    },
                    icon: const Icon(Icons.restart_alt_rounded, size: 18),
                    label: Text(
                      'تصفير الكاش المستحق (${formatMoney(cap['cash_on_hand'])})',
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                  ),
                const SizedBox(height: 10),
                if (widget.user.hasPermission('captains.review')) ...[
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: () {
                        Navigator.pop(ctx);
                        _changeCaptainPhone(cap);
                      },
                      icon: const Icon(Icons.edit_rounded, size: 16),
                      label: const Text('تغيير رقم الهاتف'),
                    ),
                  ),
                  const SizedBox(height: 10),
                ],
                Row(
                  children: [
                    if (phone.isNotEmpty)
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () {
                            Clipboard.setData(ClipboardData(text: phone));
                            Navigator.pop(ctx);
                            showAdminSnack(context, 'تم نسخ رقم الكابتن: $phone');
                          },
                          icon: const Icon(Icons.phone_rounded, size: 16),
                          label: const Text('نسخ الرقم'),
                        ),
                      ),
                    if (widget.user.hasAnyPermission(['captains.review', 'captains.suspend'])) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        child: ver != 'approved'
                            ? FilledButton.icon(
                                style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                                onPressed: () {
                                  Navigator.pop(ctx);
                                  _updateCaptainStatus(cap, 'approved');
                                },
                                icon: const Icon(Icons.verified_rounded, size: 16),
                                label: const Text('اعتماد الكابتن'),
                              )
                            : FilledButton.icon(
                                style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
                                onPressed: () {
                                  Navigator.pop(ctx);
                                  _updateCaptainStatus(cap, 'rejected');
                                },
                                icon: const Icon(Icons.block_rounded, size: 16),
                                label: const Text('تعليق الحساب'),
                              ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  void _openFleetMapSheet() {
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
                        child: Text('خريطة ومواقع الكباتن المباشرة',
                            style: TextStyle(color: p.ink, fontSize: 15.5, fontWeight: FontWeight.w900)),
                      ),
                      IconButton(icon: const Icon(Icons.close_rounded), onPressed: () => Navigator.pop(ctx)),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: ListView.separated(
                      itemCount: _captains.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 8),
                      itemBuilder: (_, idx) {
                        final c = _captains[idx];
                        final st = _effectiveState(c);
                        return AdminSurfaceCard(
                          padding: const EdgeInsets.all(12),
                          child: Row(
                            children: [
                              Icon(Icons.location_on_rounded, color: _stateColor(st)),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text((c['full_name'] ?? '').toString(),
                                        style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
                                    Text(
                                      '${c['zone_name'] ?? 'المنزلة'} • آخر نشاط: ${formatRelativeAr(c['last_location_at'] ?? c['updated_at'])}',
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
    final total = _captains.length;
    final availableCount = _captains.where((c) => _effectiveState(c) == 'available').length;
    final busyCount = _captains.where((c) => _effectiveState(c) == 'busy').length;
    final offlineCount = _captains.where((c) => _effectiveState(c) == 'offline').length;
    final pendingCount = _captains.where((c) => _effectiveState(c) == 'pending').length;
    final filtered = _filteredCaptains;
    final focusCap = _selectedCaptain ?? (filtered.isNotEmpty ? filtered.first : null);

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
                  // Dusk Skyline Header Banner (Mockup 2)
                  SkylineSectionBanner(
                    title: 'إدارة الكباتن والأسطول',
                    subtitle: 'متابعة التوفر، التوثيق، والمركبات لحظياً',
                    icon: Icons.two_wheeler_rounded,
                    iconColor: AdminPalette.orange,
                    trailing: pendingCount > 0
                        ? StatusPill(text: '$pendingCount للتوثيق', color: AdminPalette.orange, solid: true)
                        : null,
                  ),
                  const SizedBox(height: 12),

                  // 4 Glowing Gradient KPI Cards (Mockup 2)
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
                            title: 'إجمالي الكباتن',
                            value: '$total',
                            icon: Icons.groups_rounded,
                            gradient: const [Color(0xFF7C3AED), Color(0xFF4C1D95)],
                            onTap: () => setState(() => _statusFilter = 'all'),
                          ),
                          MockupKpiTile(
                            title: 'متاح الآن',
                            value: '$availableCount',
                            icon: Icons.check_circle_rounded,
                            gradient: const [Color(0xFF10B981), Color(0xFF047857)],
                            onTap: () => setState(() => _statusFilter = 'available'),
                          ),
                          MockupKpiTile(
                            title: 'في الطريق',
                            value: '$busyCount',
                            icon: Icons.two_wheeler_rounded,
                            gradient: const [Color(0xFFF97316), Color(0xFFC2410C)],
                            onTap: () => setState(() => _statusFilter = 'busy'),
                          ),
                          MockupKpiTile(
                            title: 'غير متاح',
                            value: '${offlineCount + pendingCount}',
                            icon: Icons.pause_circle_filled_rounded,
                            gradient: const [Color(0xFFEF4444), Color(0xFF991B1B)],
                            onTap: () => setState(() => _statusFilter = 'offline'),
                          ),
                        ],
                      );
                    },
                  ),
                  const SizedBox(height: 12),

                  // Filter Bar: Status Dropdown + Search + Pending CTA (Mockup 2)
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
                            value: _statusFilter,
                            dropdownColor: p.surface,
                            style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w800),
                            items: const [
                              DropdownMenuItem(value: 'all', child: Text('كل الحالات')),
                              DropdownMenuItem(value: 'available', child: Text('متاح الآن')),
                              DropdownMenuItem(value: 'busy', child: Text('في الطريق')),
                              DropdownMenuItem(value: 'offline', child: Text('غير متاح')),
                              DropdownMenuItem(value: 'pending', child: Text('تحت التوثيق')),
                            ],
                            onChanged: (v) {
                              if (v != null) setState(() => _statusFilter = v);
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
                            hintText: 'البحث بالاسم أو الرقم...',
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
                icon: Icons.two_wheeler_rounded,
                title: 'لا يوجد كباتن مطابقون',
                subtitle: 'غيّر الفلتر أو اسحب للأسفل لتحديث حالة الأسطول',
              ),
            )
          else
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 2, 14, 12),
              sliver: SliverList.separated(
                itemCount: filtered.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (_, idx) => _buildCaptainCard(filtered[idx], p),
              ),
            ),

          // Bottom Analytics: Donut Chart + Live Fleet Map Preview (Mockup 2)
          if (!_loading && _error == null)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
              sliver: SliverToBoxAdapter(
                child: Column(
                  children: [
                    DonutStatusChart(
                      title: 'حالة الأسطول الآن',
                      centerNumber: '$total',
                      centerLabel: 'كابتن',
                      segments: [
                        DonutSegmentData(label: 'متاح الآن', count: availableCount, color: AdminPalette.emerald),
                        DonutSegmentData(label: 'في الطريق', count: busyCount, color: AdminPalette.orange),
                        DonutSegmentData(
                            label: 'غير متاح / مراجعة', count: offlineCount + pendingCount, color: AdminPalette.danger),
                      ],
                    ),
                    const SizedBox(height: 10),
                    LiveGeoMapPreviewCard(
                      height: 152,
                      calloutTitle: focusCap != null ? (focusCap['full_name'] ?? 'كابتن').toString() : 'الأسطول',
                      calloutSubtitle: focusCap != null ? _stateLabel(_effectiveState(focusCap)) : 'توزيع مباشر',
                      calloutColor: focusCap != null ? _stateColor(_effectiveState(focusCap)) : AdminPalette.emerald,
                      buttonLabel: 'عرض الخريطة',
                      onOpenMap: _openFleetMapSheet,
                      pins: _captains.take(5).map((c) {
                        final st = _effectiveState(c);
                        return GeoMapPinData(
                          label: (c['full_name'] ?? '').toString(),
                          subtitle: _stateLabel(st),
                          color: _stateColor(st),
                          icon: Icons.two_wheeler_rounded,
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

  Widget _buildCaptainCard(Map<String, dynamic> c, AdminPalette p) {
    final st = _effectiveState(c);
    final edge = _stateColor(st);
    final phone = (c['phone'] ?? '').toString();
    final rating = c['rating_avg'] ?? 5.0;
    final completed = c['completed_count'] ?? 0;

    return StatusAccentCard(
      accentColor: edge,
      onTap: () {
        setState(() => _selectedCaptain = c);
        _openCaptainDetailSheet(c);
      },
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Top: Avatar + Name + #ID + Rating + Status Pill
          Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: LinearGradient(colors: [AdminPalette.purpleBright, edge]),
                  border: Border.all(color: Colors.white.withValues(alpha: 0.35), width: 2),
                ),
                child: const Icon(Icons.person_rounded, color: Colors.white, size: 22),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      (c['full_name'] ?? '').toString(),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900),
                    ),
                    Row(
                      children: [
                        Text(
                          '#${c['id']}',
                          style: const TextStyle(
                            color: AdminPalette.purpleGlow,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(width: 8),
                        const Icon(Icons.star_rounded, color: AdminPalette.warning, size: 14),
                        const SizedBox(width: 2),
                        Text(
                          '$rating ($completed رحلة)',
                          style: TextStyle(color: p.muted, fontSize: 11, fontWeight: FontWeight.w700),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              StatusPill(text: _stateLabel(st), color: edge, solid: st != 'offline'),
            ],
          ),
          const SizedBox(height: 8),

          // Middle: Vehicle + Plate + Zone + Last Activity
          Row(
            children: [
              Icon(Icons.two_wheeler_rounded, size: 14, color: p.muted),
              const SizedBox(width: 5),
              Expanded(
                child: Text(
                  '${_vehicleLabelAr((c['vehicle_type'] ?? '').toString())} • ${c['plate_number'] ?? 'بدون لوحة'} • ${c['zone_name'] ?? 'المنزلة'}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(color: p.muted, fontSize: 11.5, fontWeight: FontWeight.w600),
                ),
              ),
              Text(
                'آخر نشاط: ${formatRelativeAr(c['last_location_at'] ?? c['updated_at'])}',
                style: TextStyle(color: edge, fontSize: 10.5, fontWeight: FontWeight.w700),
              ),
            ],
          ),
          const SizedBox(height: 10),

          // Bottom Action Pills: عرض الموقع | تواصل | المزيد (Mockup 2)
          Row(
            children: [
              Expanded(
                child: GlowingActionPillButton(
                  compact: true,
                  label: 'عرض الموقع',
                  icon: Icons.location_on_rounded,
                  gradient: const [Color(0xFF2563EB), Color(0xFF1D4ED8)],
                  onTap: () {
                    setState(() => _selectedCaptain = c);
                    _openFleetMapSheet();
                  },
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: GlowingActionPillButton(
                  compact: true,
                  label: 'تواصل',
                  icon: Icons.phone_rounded,
                  gradient: const [Color(0xFF9333EA), Color(0xFF6D28D9)],
                  onTap: () {
                    if (phone.isEmpty) {
                      showAdminSnack(context, 'لا يوجد رقم مسجل للكابتن', isError: true);
                      return;
                    }
                    Clipboard.setData(ClipboardData(text: phone));
                    showAdminSnack(context, 'تم نسخ رقم الكابتن: $phone');
                  },
                ),
              ),
              const SizedBox(width: 6),
              OutlinedButton.icon(
                onPressed: () => _openCaptainDetailSheet(c),
                style: OutlinedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  side: BorderSide(color: p.border),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                icon: Icon(Icons.more_horiz_rounded, size: 16, color: p.ink),
                label: Text('المزيد', style: TextStyle(color: p.ink, fontSize: 11.5, fontWeight: FontWeight.w800)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _RowStat extends StatelessWidget {
  final String label;
  final String value;

  const _RowStat(this.label, this.value);

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(child: Text(label, style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700))),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.left,
              style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w800),
            ),
          ),
        ],
      ),
    );
  }
}
