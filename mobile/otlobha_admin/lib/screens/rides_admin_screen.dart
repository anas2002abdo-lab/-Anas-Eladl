import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_page_kit.dart';
import '../widgets/admin_ui.dart';

/// إدارة المشاوير في تطبيق الإدارة زي إدارة الطلبات (طلب أنس 2026-12-24):
/// فلاتر وبحث وعدّادات، كل مشوار بمعلوماته كاملة كل معلومة في خانة،
/// إسناد/تغيير كابتن، اتصال، وإلغاء بتأكيد.
class RidesAdminScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  const RidesAdminScreen({super.key, required this.api, required this.user});

  @override
  State<RidesAdminScreen> createState() => _RidesAdminScreenState();
}

class _RidesAdminScreenState extends State<RidesAdminScreen> {
  bool _loading = true;
  String? _error;
  String _filter = 'all';
  String _query = '';
  List<Map<String, dynamic>> _trips = [];
  List<Map<String, dynamic>> _disputes = [];

  static const _searching = ['searching', 'offered', 'no_driver', 'expired'];
  static const _active = ['accepted', 'captain_accepted', 'arrived', 'captain_arrived', 'in_progress'];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        widget.api.fetchRidesTrips(),
        widget.api.fetchRidesDisputes().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _trips = results[0];
        _disputes = results[1];
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  int _count(List<String> statuses) =>
      _trips.where((t) => statuses.contains('${t['status']}')).length;

  List<Map<String, dynamic>> get _filtered {
    final q = _query.trim();
    return _trips.where((t) {
      final st = '${t['status']}';
      final inFilter = switch (_filter) {
        'searching' => _searching.contains(st),
        'active' => _active.contains(st),
        'completed' => st == 'completed',
        'cancelled' => st == 'cancelled',
        _ => true,
      };
      if (!inFilter) return false;
      if (q.isEmpty) return true;
      final hay = '${t['trip_number']} ${t['customer_name']} ${t['customer_phone']} '
          '${t['captain_name']} ${t['pickup_address']} ${t['dropoff_address']}';
      return hay.contains(q);
    }).toList();
  }

  String _statusAr(String st) => switch (st) {
        'searching' => 'بيدور على كابتن',
        'offered' => 'العرض عند كابتن',
        'no_driver' || 'expired' => 'من غير كابتن',
        'accepted' || 'captain_accepted' => 'الكابتن قبل',
        'arrived' || 'captain_arrived' => 'الكابتن وصل',
        'in_progress' => 'المشوار شغال',
        'completed' => 'خلص',
        'cancelled' => 'اتلغى',
        _ => st,
      };

  Color _statusColor(String st) => switch (st) {
        'completed' => AdminPalette.emerald,
        'cancelled' || 'no_driver' || 'expired' => AdminPalette.danger,
        'in_progress' => AdminPalette.brandAmber,
        _ => AdminPalette.brandRed,
      };

  String _vehicleAr(Map<String, dynamic> t) {
    final name = strVal(t['vehicle_name_ar']);
    if (name.isNotEmpty) return name;
    return switch ('${t['vehicle_type']}') {
      'tuk_tuk' || 'tuktuk' || 'auto_rickshaw' => 'توك توك',
      'motorcycle' || 'bike' => 'موتوسيكل',
      _ => strVal(t['vehicle_type'], '—'),
    };
  }

  String _elapsed(Map<String, dynamic> t) {
    final secs = intVal(t['waiting_seconds']);
    if (secs < 60) return 'الآن';
    final mins = secs ~/ 60;
    if (mins < 60) return 'من $mins دقيقة';
    final hrs = mins ~/ 60;
    if (hrs < 24) return 'من $hrs ساعة';
    return 'من ${hrs ~/ 24} يوم';
  }

  List<String> _stops(Map<String, dynamic> t) {
    final raw = t['stops'];
    if (raw is List) {
      return raw
          .map((e) => e is Map ? strVal(e['address'] ?? e['name']) : '$e')
          .where((e) => e.isNotEmpty)
          .toList();
    }
    final wp = strVal(t['waypoint_address']);
    return wp.isEmpty ? const [] : [wp];
  }

  Future<void> _call(String phone) async {
    if (phone.isEmpty) return;
    final ok = await launchUrl(Uri.parse('tel:$phone'));
    if (!ok && mounted) showAdminSnack(context, 'مش قادر أفتح الاتصال', isError: true);
  }

  Future<void> _assignBest(Map<String, dynamic> t) async {
    try {
      final res = await widget.api.assignRideCaptain('${t['id']}');
      if (!mounted) return;
      showAdminSnack(context, 'اتبعت عرض المشوار #${t['trip_number']} لأقرب كابتن مؤهل');
      debugPrint('$res');
      _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _pickCaptain(Map<String, dynamic> t) async {
    List<Map<String, dynamic>> captains = [];
    List<String> reasons = [];
    try {
      final res = await widget.api.fetchRideEligibleCaptains('${t['id']}');
      captains = asMapList(res['captains']);
      reasons = (res['reasons'] as List? ?? []).map((e) => '$e').toList();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
      return;
    }
    if (!mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('اختار كابتن للمشوار #${t['trip_number']}',
                    style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900)),
                const SizedBox(height: 6),
                Text('دول المؤهلين بس: نفس المركبة، متاحين، ومحفظتهم موجبة، مرتبين بالأقرب.',
                    style: TextStyle(color: p.muted, fontSize: 12.5)),
                const SizedBox(height: 12),
                if (captains.isEmpty) ...[
                  Text('ما فيش كابتن مؤهل متاح دلوقتي.',
                      style: TextStyle(color: AdminPalette.danger, fontWeight: FontWeight.w800)),
                  for (final r in reasons)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text('• $r', style: TextStyle(color: p.muted, fontSize: 12.5)),
                    ),
                ] else
                  Flexible(
                    child: ListView.builder(
                      shrinkWrap: true,
                      itemCount: captains.length,
                      itemBuilder: (_, i) {
                        final c = captains[i];
                        return ListTile(
                          leading: const Icon(Icons.two_wheeler_rounded, color: AdminPalette.brandAmber),
                          title: Text(strVal(c['full_name'], 'كابتن'),
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
                          subtitle: Text(
                              'يبعد ${numVal(c['distance_km']).toStringAsFixed(1)} كم · وصوله ${intVal(c['eta_min'])} دقيقة · محفظته ${formatMoney(c['wallet_balance'])}',
                              style: TextStyle(color: p.muted, fontSize: 12)),
                          trailing: const Icon(Icons.send_rounded, color: AdminPalette.brandRed),
                          onTap: () async {
                            Navigator.of(ctx).pop();
                            try {
                              await widget.api.assignRideCaptain('${t['id']}', captainId: '${c['id']}');
                              if (mounted) {
                                showAdminSnack(context, 'اتبعت العرض للكابتن ${c['full_name']}');
                                _load();
                              }
                            } catch (e) {
                              if (mounted) showAdminSnack(context, e.toString(), isError: true);
                            }
                          },
                        );
                      },
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _cancel(Map<String, dynamic> t) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('إلغاء المشوار؟'),
        content: Text('هيتلغي مشوار #${t['trip_number']} وهيوصل إشعار للعميل والكابتن. متأكد؟'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('لا')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('أيوه، إلغاء'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await widget.api.cancelTrip('${t['id']}', reason: 'إلغاء من إدارة اطلبها');
      if (mounted) {
        showAdminSnack(context, 'اتلغى المشوار #${t['trip_number']}');
        _load();
      }
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Widget _tripCard(Map<String, dynamic> t, int index) {
    final p = AdminPalette.of(context);
    final st = '${t['status']}';
    final stops = _stops(t);
    final captainName = strVal(t['captain_name']);
    final offer = asMap(t['active_offer']);
    final delay = strVal(t['delay_reason_ar']);
    final reasons = (t['dispatch_reasons'] as List? ?? []).map((e) => '$e').toList();
    final canAssign = !_active.contains(st) || st == 'accepted' || st == 'captain_accepted';
    final canCancel = st != 'completed' && st != 'cancelled';
    return StaggeredEntrance(
      index: index,
      child: AdminRowCard(
        title: 'مشوار #${t['trip_number'] ?? t['id']}',
        subtitle: '${strVal(t['customer_name'], 'عميل')} · ${_elapsed(t)}',
        icon: Icons.local_taxi_rounded,
        badge: _statusAr(st),
        badgeColor: _statusColor(st),
        tiles: [
          AdminInfoTile(label: 'العميل', value: strVal(t['customer_name'], '—'), icon: Icons.person_rounded),
          AdminInfoTile(label: 'رقم العميل', value: strVal(t['customer_phone'], '—'), icon: Icons.phone_rounded),
          AdminInfoTile(label: 'المركبة', value: _vehicleAr(t), icon: Icons.two_wheeler_rounded),
          AdminInfoTile(
              label: 'الأجرة',
              value: formatMoney(t['final_fare'] ?? t['estimated_fare']),
              icon: Icons.payments_rounded,
              color: AdminPalette.emerald),
          AdminInfoTile(
              label: 'الكابتن',
              value: captainName.isNotEmpty
                  ? captainName
                  : (offer.isNotEmpty ? 'العرض عند ${strVal(offer['captain_name'], 'كابتن')}' : 'لسه ما فيش'),
              icon: Icons.badge_rounded,
              color: captainName.isEmpty ? AdminPalette.danger : AdminPalette.emerald),
          AdminInfoTile(label: 'رقم الكابتن', value: strVal(t['captain_phone'], '—'), icon: Icons.call_rounded),
          AdminInfoTile(label: 'وقت الطلب', value: _elapsed(t), icon: Icons.schedule_rounded),
          AdminInfoTile(label: 'المحطات', value: '${stops.length}', icon: Icons.pin_drop_rounded),
        ],
        footer: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _routeLine(Icons.trip_origin_rounded, 'الانطلاق', strVal(t['pickup_address'], '—'), AdminPalette.emerald),
            for (var i = 0; i < stops.length; i++)
              _routeLine(Icons.place_rounded, 'محطة ${i + 1}', stops[i], AdminPalette.brandAmber),
            _routeLine(Icons.flag_rounded, 'الوجهة', strVal(t['dropoff_address'], '—'), AdminPalette.brandRed),
            if (delay.isNotEmpty) ...[
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: AdminPalette.danger.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  [delay, ...reasons].join('\n'),
                  style: TextStyle(color: p.ink, fontSize: 12, height: 1.5),
                ),
              ),
            ],
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (canAssign && st != 'in_progress') ...[
                  FilledButton.icon(
                    style: FilledButton.styleFrom(backgroundColor: AdminPalette.brandRed),
                    onPressed: () => _assignBest(t),
                    icon: const Icon(Icons.bolt_rounded, size: 18),
                    label: Text(captainName.isEmpty ? 'إسناد الأقرب' : 'تغيير الكابتن'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _pickCaptain(t),
                    icon: const Icon(Icons.person_search_rounded, size: 18),
                    label: const Text('اختيار كابتن'),
                  ),
                ],
                OutlinedButton.icon(
                  onPressed: () => _call(strVal(t['customer_phone'])),
                  icon: const Icon(Icons.call_rounded, size: 18),
                  label: const Text('اتصال بالعميل'),
                ),
                if (strVal(t['captain_phone']).isNotEmpty)
                  OutlinedButton.icon(
                    onPressed: () => _call(strVal(t['captain_phone'])),
                    icon: const Icon(Icons.two_wheeler_rounded, size: 18),
                    label: const Text('اتصال بالكابتن'),
                  ),
                if (canCancel)
                  TextButton.icon(
                    onPressed: () => _cancel(t),
                    icon: const Icon(Icons.block_rounded, size: 18, color: AdminPalette.danger),
                    label: const Text('إلغاء المشوار', style: TextStyle(color: AdminPalette.danger)),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _routeLine(IconData icon, String label, String value, Color color) {
    final p = AdminPalette.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color, size: 17),
          const SizedBox(width: 6),
          Text('$label: ', style: TextStyle(color: p.muted, fontSize: 12.5, fontWeight: FontWeight.w800)),
          Expanded(child: Text(value, style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w700))),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final items = _filtered;
    return RefreshIndicator(
      onRefresh: _load,
      color: AdminPalette.brandRed,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          AdminPageHeader(
            title: 'إدارة المشاوير',
            subtitle: 'كل مشوار بمعلوماته وتحكمه زي الطلبات · محمود ماسك المتابعة والإسناد',
            icon: Icons.local_taxi_rounded,
            actions: [
              IconButton(
                onPressed: _load,
                icon: const Icon(Icons.refresh_rounded, color: Colors.white),
                tooltip: 'تحديث',
              ),
            ],
          ),
          const SizedBox(height: 12),
          AdminSearchField(
            hint: 'ابحث برقم المشوار أو العميل أو الكابتن أو المكان',
            onChanged: (v) => setState(() => _query = v),
          ),
          const SizedBox(height: 10),
          AdminFilterChips(
            selected: _filter,
            onSelected: (v) => setState(() => _filter = v),
            options: [
              ('all', 'الكل (${_trips.length})'),
              ('searching', 'بيدور على كابتن (${_count(_searching)})'),
              ('active', 'شغال (${_count(_active)})'),
              ('completed', 'خلص (${_count(['completed'])})'),
              ('cancelled', 'اتلغى (${_count(['cancelled'])})'),
            ],
          ),
          const SizedBox(height: 12),
          if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 40),
              child: Center(child: CircularProgressIndicator(color: AdminPalette.brandRed)),
            )
          else if (_error != null)
            AdminEmptyState(
              icon: Icons.cloud_off_rounded,
              title: 'مش قادر أجيب المشاوير',
              subtitle: _error!,
            )
          else if (items.isEmpty)
            const AdminEmptyState(
              icon: Icons.local_taxi_outlined,
              title: 'ما فيش مشاوير هنا',
              subtitle: 'المشاوير الجديدة هتظهر هنا فور إنشائها',
            )
          else
            for (var i = 0; i < items.length; i++) _tripCard(items[i], i),
          if (_disputes.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('نزاعات المشاوير (${_disputes.length})',
                style: TextStyle(
                    color: AdminPalette.of(context).ink, fontSize: 15, fontWeight: FontWeight.w900)),
            const SizedBox(height: 8),
            for (final d in _disputes)
              AdminRowCard(
                title: 'نزاع مشوار #${d['trip_id'] ?? d['id']}',
                subtitle: strVal(d['reason'] ?? d['description'], '—'),
                icon: Icons.gavel_rounded,
                badge: 'نزاع',
                badgeColor: AdminPalette.danger,
                footer: FilledButton(
                  onPressed: () async {
                    await widget.api.resolveRideDispute('${d['id']}', status: 'resolved');
                    _load();
                  },
                  child: const Text('تم الحل والإغلاق'),
                ),
              ),
          ],
        ],
      ),
    );
  }
}
