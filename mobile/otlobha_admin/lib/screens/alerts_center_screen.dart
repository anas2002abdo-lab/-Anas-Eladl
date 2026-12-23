import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';
import 'order_detail_screen.dart';

class AlertsCenterScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;

  const AlertsCenterScreen({super.key, required this.api, required this.user});

  @override
  State<AlertsCenterScreen> createState() => _AlertsCenterScreenState();
}

class _AlertsCenterScreenState extends State<AlertsCenterScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;
  String _statusFilter = 'active';
  String _severityFilter = 'all';
  String _categoryFilter = 'all';
  bool _loading = true;
  bool _busy = false;
  List<Map<String, dynamic>> _alerts = [];
  List<Map<String, dynamic>> _inbox = [];

  @override
  void initState() {
    super.initState();
    _tabCtrl = TabController(length: 2, vsync: this);
    _load();
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final results = await Future.wait<Object>([
        widget.api.fetchAlerts(status: _statusFilter, severity: _severityFilter),
        widget.api.fetchAdminNotifications().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      final alertRes = results[0] as Map<String, dynamic>;
      final inboxList = results[1] as List<Map<String, dynamic>>;
      final list = ((alertRes['alerts'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (!mounted) return;
      setState(() {
        _alerts = list;
        _inbox = dedupeAdminNotifications(inboxList);
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _runSweepNow() async {
    setState(() => _busy = true);
    try {
      final res = await widget.api.triggerAlertSweep();
      if (!mounted) return;
      showAdminSnack(
        context,
        'تم الفحص: +${res['created'] ?? 0} جديد • ${res['escalated'] ?? 0} مُصعّد • ${res['auto_resolved'] ?? 0} مُغلق تلقائياً',
      );
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openSettingsSheet() async {
    Map<String, dynamic> settings;
    try {
      settings = await widget.api.fetchAlertSettings();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
      return;
    }
    if (!mounted) return;

    final unassignedCtrl = TextEditingController(text: '${settings['unassigned_alert_min'] ?? 5}');
    final urgentCtrl = TextEditingController(text: '${settings['unassigned_urgent_min'] ?? 10}');
    final attemptsCtrl = TextEditingController(text: '${settings['max_assign_attempts_urgent'] ?? 3}');
    final acceptCtrl = TextEditingController(text: '${settings['merchant_accept_delay_min'] ?? 5}');
    final prepCtrl = TextEditingController(text: '${settings['merchant_prep_delay_min'] ?? 15}');
    final stallCtrl = TextEditingController(text: '${settings['captain_stalled_min'] ?? 7}');
    final delivCtrl = TextEditingController(text: '${settings['delivery_delay_min'] ?? 35}');
    final escCtrl = TextEditingController(text: '${settings['escalation_interval_min'] ?? 5}');
    var enabled = settings['enabled'] == true || settings['enabled'] == 1;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) {
          final p = AdminPalette.of(ctx);
          return Directionality(
            textDirection: TextDirection.rtl,
            child: Padding(
              padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'إعدادات التنبيهات الذكية والتصعيد (السوبر أدمن)',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: p.ink),
                    ),
                    SwitchListTile(
                      value: enabled,
                      title: Text('تفعيل محرك المراقبة التلقائي', style: TextStyle(color: p.ink)),
                      onChanged: widget.user.isSuperAdmin ? (v) => setSheet(() => enabled = v) : null,
                    ),
                    Row(
                      children: [
                        Expanded(child: _numField(unassignedCtrl, 'تنبيه عدم الإسناد (د)')),
                        const SizedBox(width: 8),
                        Expanded(child: _numField(urgentCtrl, 'تنبيه عاجل (د)')),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(child: _numField(attemptsCtrl, 'محاولات الإسناد للعاجل')),
                        const SizedBox(width: 8),
                        Expanded(child: _numField(escCtrl, 'فاصل التصعيد (د)')),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(child: _numField(acceptCtrl, 'تأخر قبول المتجر (د)')),
                        const SizedBox(width: 8),
                        Expanded(child: _numField(prepCtrl, 'تأخر تجهيز المتجر (د)')),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(child: _numField(stallCtrl, 'توقف الكابتن (د)')),
                        const SizedBox(width: 8),
                        Expanded(child: _numField(delivCtrl, 'تأخر التسليم (د)')),
                      ],
                    ),
                    const SizedBox(height: 14),
                    if (widget.user.isSuperAdmin)
                      FilledButton(
                        onPressed: () async {
                          try {
                            await widget.api.updateAlertSettings({
                              'enabled': enabled,
                              'unassigned_alert_min': int.tryParse(unassignedCtrl.text) ?? 5,
                              'unassigned_urgent_min': int.tryParse(urgentCtrl.text) ?? 10,
                              'max_assign_attempts_urgent': int.tryParse(attemptsCtrl.text) ?? 3,
                              'merchant_accept_delay_min': int.tryParse(acceptCtrl.text) ?? 5,
                              'merchant_prep_delay_min': int.tryParse(prepCtrl.text) ?? 15,
                              'captain_stalled_min': int.tryParse(stallCtrl.text) ?? 7,
                              'delivery_delay_min': int.tryParse(delivCtrl.text) ?? 35,
                              'escalation_interval_min': int.tryParse(escCtrl.text) ?? 5,
                            });
                            if (ctx.mounted) Navigator.pop(ctx);
                            if (mounted) showAdminSnack(context, 'تم حفظ إعدادات التنبيهات');
                          } catch (e) {
                            if (mounted) showAdminSnack(context, e.toString(), isError: true);
                          }
                        },
                        style: FilledButton.styleFrom(backgroundColor: AdminPalette.purple),
                        child: const Text('حفظ الإعدادات'),
                      ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
    for (final c in [unassignedCtrl, urgentCtrl, attemptsCtrl, acceptCtrl, prepCtrl, stallCtrl, delivCtrl, escCtrl]) {
      c.dispose();
    }
  }

  Widget _numField(TextEditingController c, String label) {
    return TextField(
      controller: c,
      enabled: widget.user.isSuperAdmin,
      keyboardType: TextInputType.number,
      decoration: InputDecoration(
        labelText: label,
        isDense: true,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final unreadInbox = _inbox.where((n) => n['is_read'] != true && n['is_read'] != 1).length;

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
              gradient: const LinearGradient(
                colors: [AdminPalette.purpleBright, AdminPalette.purple],
              ),
              borderRadius: BorderRadius.circular(12),
            ),
            labelColor: Colors.white,
            unselectedLabelColor: p.muted,
            labelStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5),
            tabs: [
              Tab(text: 'التنبيهات الذكية (${_alerts.length})'),
              Tab(text: 'إشعارات السوبر أدمن${unreadInbox > 0 ? ' ($unreadInbox)' : ''}'),
            ],
          ),
        ),
        Expanded(
          child: TabBarView(
            controller: _tabCtrl,
            children: [
              _buildSmartAlertsTab(p),
              _buildPushInboxTab(p),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildSmartAlertsTab(AdminPalette p) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 8, 14, 4),
          child: Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 6,
                  children: [
                    for (final entry in [('active', 'النشطة'), ('resolved', 'المحلولة'), ('all', 'الكل')])
                      ChoiceChip(
                        label: Text(entry.$2),
                        selected: _statusFilter == entry.$1,
                        selectedColor: AdminPalette.purple,
                        labelStyle: TextStyle(
                          color: _statusFilter == entry.$1 ? Colors.white : p.ink,
                          fontWeight: FontWeight.w700,
                          fontSize: 12,
                        ),
                        onSelected: (_) {
                          setState(() => _statusFilter = entry.$1);
                          _load();
                        },
                      ),
                  ],
                ),
              ),
              if (widget.user.canAssignOrders || widget.user.isSuperAdmin)
                IconButton(
                  onPressed: _busy ? null : _runSweepNow,
                  icon: Icon(Icons.radar_rounded, color: p.ink),
                  tooltip: 'فحص الآن',
                ),
              if (widget.user.isSuperAdmin || widget.user.isOperations)
                IconButton(
                  onPressed: _openSettingsSheet,
                  icon: Icon(Icons.tune_rounded, color: p.ink),
                  tooltip: 'إعدادات التنبيهات',
                ),
            ],
          ),
        ),
        SizedBox(
          height: 38,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            children: [
              for (final sev in [('all', 'كل المستويات'), ('urgent', 'عاجل'), ('important', 'مهم'), ('normal', 'عادي')])
                Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: FilterChip(
                    label: Text(sev.$2),
                    selected: _severityFilter == sev.$1,
                    selectedColor: AdminPalette.orange,
                    labelStyle: TextStyle(
                      color: _severityFilter == sev.$1 ? Colors.white : p.ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                    onSelected: (_) {
                      setState(() => _severityFilter = sev.$1);
                      _load();
                    },
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 6),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _alerts.isEmpty
                  ? const AdminEmptyState(
                      icon: Icons.verified_outlined,
                      title: 'لا توجد تنبيهات في هذا التصنيف',
                      subtitle: 'نظام المراقبة يتابع الطلبات والشكاوى والتسويات تلقائياً',
                    )
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.separated(
                        padding: const EdgeInsets.all(14),
                        itemCount: _alerts.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 10),
                        itemBuilder: (_, idx) {
                          final al = _alerts[idx];
                          final sev = (al['severity'] ?? 'normal').toString();
                          final st = (al['status'] ?? 'open').toString();
                          final esc = int.tryParse('${al['escalation_level'] ?? 0}') ?? 0;
                          final orderId = (al['order_id'] ?? '').toString();

                          return AdminSurfaceCard(
                            borderColor: sev == 'urgent'
                                ? AdminPalette.danger.withValues(alpha: 0.65)
                                : null,
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    StatusPill(
                                      text: severityLabelAr(sev),
                                      color: severityColor(sev),
                                      solid: sev == 'urgent',
                                    ),
                                    const SizedBox(width: 6),
                                    StatusPill(text: alertStatusLabelAr(st), color: AdminColors.muted),
                                    if (esc > 0) ...[
                                      const SizedBox(width: 6),
                                      StatusPill(text: 'تصعيد م$esc', color: AdminPalette.danger),
                                    ],
                                    const Spacer(),
                                    Text(
                                      roleLabelAr((al['target_role'] ?? '').toString()),
                                      style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: p.muted),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  (al['title_ar'] ?? '').toString(),
                                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5, color: p.ink),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  (al['body_ar'] ?? '').toString(),
                                  style: TextStyle(fontSize: 13, color: p.muted, height: 1.4),
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  'وقعت: ${formatShortTimestamp(al['occurred_at'])}  •  أول إشعار: ${formatShortTimestamp(al['first_notified_at'])}',
                                  style: TextStyle(fontSize: 11, color: p.muted),
                                ),
                                if ((al['assigned_admin_name'] ?? '').toString().isNotEmpty)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 4),
                                    child: Text(
                                      'المتابع: ${al['assigned_admin_name']}  •  ${al['action_taken'] ?? ''}',
                                      style: const TextStyle(
                                        fontSize: 11.5,
                                        fontWeight: FontWeight.w700,
                                        color: AdminPalette.blueSky,
                                      ),
                                    ),
                                  ),
                                const SizedBox(height: 10),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  children: [
                                    if (orderId.isNotEmpty && widget.user.canViewOrders)
                                      OutlinedButton.icon(
                                        onPressed: () async {
                                          await Navigator.of(context).push(
                                            MaterialPageRoute(
                                              builder: (_) => OrderDetailScreen(
                                                api: widget.api,
                                                user: widget.user,
                                                orderId: orderId,
                                              ),
                                            ),
                                          );
                                          _load();
                                        },
                                        icon: const Icon(Icons.open_in_new, size: 16),
                                        label: const Text('فتح الطلب'),
                                      ),
                                    if (st != 'resolved') ...[
                                      if (st == 'open')
                                        OutlinedButton(
                                          onPressed: () async {
                                            await widget.api.ackAlert(al['id'].toString());
                                            _load();
                                          },
                                          child: const Text('استلام والمتابعة'),
                                        ),
                                      FilledButton(
                                        onPressed: () async {
                                          await widget.api.resolveAlert(
                                            al['id'].toString(),
                                            actionTaken: 'تمت المعالجة بواسطة ${widget.user.fullName}',
                                          );
                                          _load();
                                        },
                                        style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                                        child: const Text('إغلاق التنبيه'),
                                      ),
                                      if (!widget.user.isSuperAdmin)
                                        TextButton(
                                          onPressed: () async {
                                            await widget.api.escalateAlert(
                                              al['id'].toString(),
                                              targetRole: 'super_admin',
                                            );
                                            if (mounted) showAdminSnack(context, 'تم التصعيد للسوبر أدمن');
                                            _load();
                                          },
                                          child: const Text('تصعيد', style: TextStyle(color: AdminPalette.danger)),
                                        ),
                                    ],
                                  ],
                                ),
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

  Widget _buildPushInboxTab(AdminPalette p) {
    final visibleInbox = _categoryFilter == 'all'
        ? _inbox
        : _inbox.where((n) => adminNotificationCategory(n) == _categoryFilter).toList();
    return Column(
      children: [
        SizedBox(
          height: 44,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 0),
            children: [
              for (final cat in const [
                ('all', 'الكل'),
                ('urgent', 'عاجل'),
                ('operations', 'تشغيل'),
                ('finance', 'مالية'),
                ('system', 'نظام'),
              ])
                Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: ChoiceChip(
                    label: Text(cat.$2),
                    selected: _categoryFilter == cat.$1,
                    selectedColor: AdminPalette.brandRed,
                    labelStyle: TextStyle(
                      color: _categoryFilter == cat.$1 ? Colors.white : p.ink,
                      fontWeight: FontWeight.w800,
                      fontSize: 12,
                    ),
                    onSelected: (_) => setState(() => _categoryFilter = cat.$1),
                  ),
                ),
            ],
          ),
        ),
        if (_inbox.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 2),
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 4,
              children: [
                Text(
                  'الإشعارات الواردة (${_inbox.length})',
                  style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700),
                ),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    TextButton.icon(
                      onPressed: () async {
                        await widget.api.markAllAdminNotificationsRead();
                        await _load();
                      },
                      icon: const Icon(Icons.done_all_rounded, size: 16),
                      label: const Text('كمقروء', style: TextStyle(fontSize: 12)),
                    ),
                    TextButton.icon(
                      onPressed: _busy
                          ? null
                          : () async {
                              final ok = await showDialog<bool>(
                                context: context,
                                builder: (ctx) => Directionality(
                                  textDirection: TextDirection.rtl,
                                  child: AlertDialog(
                                    title: const Text('مسح إشعارات الإدارة؟'),
                                    content: const Text('سيتم مسح جميع الإشعارات الواردة للإدارة نهائياً.'),
                                    actions: [
                                      TextButton(
                                        onPressed: () => Navigator.pop(ctx, false),
                                        child: const Text('إلغاء'),
                                      ),
                                      FilledButton(
                                        onPressed: () => Navigator.pop(ctx, true),
                                        style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
                                        child: const Text('مسح الكل'),
                                      ),
                                    ],
                                  ),
                                ),
                              );
                              if (ok != true || !mounted) return;
                              setState(() => _busy = true);
                              try {
                                final res = await widget.api.clearNotifications(targetApp: 'admin', keep: 0);
                                if (mounted) {
                                  showAdminSnack(context, 'تم مسح ${res['deleted'] ?? 0} إشعار');
                                }
                                await _load();
                              } catch (e) {
                                if (mounted) showAdminSnack(context, e.toString(), isError: true);
                              } finally {
                                if (mounted) setState(() => _busy = false);
                              }
                            },
                      icon: const Icon(Icons.delete_sweep_rounded, size: 16, color: AdminPalette.danger),
                      label: const Text(
                        'مسح الكل',
                        style: TextStyle(fontSize: 12, color: AdminPalette.danger, fontWeight: FontWeight.w700),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _inbox.isEmpty
                  ? const AdminEmptyState(
                      icon: Icons.notifications_none_rounded,
                      title: 'لا توجد إشعارات إدارية واردة',
                      subtitle: 'ستظهر هنا الإشعارات المرسلة من لوحة السوبر أدمن والتكليفات الفورية',
                    )
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.separated(
                        padding: const EdgeInsets.all(14),
                        itemCount: visibleInbox.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 10),
                        itemBuilder: (_, idx) {
                          final item = visibleInbox[idx];
                          final isRead = item['is_read'] == true || item['is_read'] == 1;
                          final itemId = '${item['id'] ?? ''}';
                          return AdminSurfaceCard(
                            borderColor: !isRead ? AdminPalette.purpleGlow : null,
                            onTap: () async {
                              if (!isRead) {
                                await widget.api.markAdminNotificationRead(itemId);
                                _load();
                              }
                            },
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Container(
                                  width: 40,
                                  height: 40,
                                  decoration: BoxDecoration(
                                    color: (isRead ? p.surfaceAlt : AdminPalette.purple)
                                        .withValues(alpha: isRead ? 1 : 0.25),
                                    shape: BoxShape.circle,
                                  ),
                                  child: Icon(
                                    Icons.campaign_rounded,
                                    color: isRead ? p.muted : AdminPalette.orange,
                                    size: 20,
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              (item['title_ar'] ?? '').toString(),
                                              style: TextStyle(
                                                color: p.ink,
                                                fontSize: 14,
                                                fontWeight: FontWeight.w800,
                                              ),
                                            ),
                                          ),
                                          if (!isRead)
                                            Container(
                                              width: 8,
                                              height: 8,
                                              margin: const EdgeInsets.only(left: 6),
                                              decoration: const BoxDecoration(
                                                color: AdminPalette.orange,
                                                shape: BoxShape.circle,
                                              ),
                                            ),
                                          if (itemId.isNotEmpty)
                                            IconButton(
                                              onPressed: _busy
                                                  ? null
                                                  : () async {
                                                      try {
                                                        await widget.api.deleteNotification(itemId);
                                                        if (!mounted) return;
                                                        setState(() {
                                                          _inbox.removeWhere((n) => '${n['id']}' == itemId);
                                                        });
                                                        showAdminSnack(context, 'تم حذف الإشعار');
                                                      } catch (e) {
                                                        if (mounted) {
                                                          showAdminSnack(context, e.toString(), isError: true);
                                                        }
                                                      }
                                                    },
                                              icon: const Icon(
                                                Icons.delete_outline_rounded,
                                                size: 18,
                                                color: AdminPalette.danger,
                                              ),
                                              tooltip: 'حذف الإشعار',
                                              constraints: const BoxConstraints(minWidth: 30, minHeight: 30),
                                              padding: EdgeInsets.zero,
                                            ),
                                        ],
                                      ),
                                      const SizedBox(height: 4),
                                      StatusPill(
                                        text: adminNotificationCategoryLabel(adminNotificationCategory(item)),
                                        color: adminNotificationCategoryColor(adminNotificationCategory(item)),
                                      ),
                                      const SizedBox(height: 4),
                                      Text(
                                        (item['body_ar'] ?? '').toString(),
                                        style: TextStyle(color: p.muted, fontSize: 12.5, height: 1.4),
                                      ),
                                      const SizedBox(height: 6),
                                      Text(
                                        'بواسطة: ${item['sent_by'] ?? 'الإدارة'} • ${formatRelativeAr(item['created_at'])}',
                                        style: TextStyle(color: p.muted, fontSize: 11),
                                      ),
                                    ],
                                  ),
                                ),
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

/// تصنيف إشعارات الإدارة لأربعة أنواع بس: عاجل / تشغيل / مالية / نظام.
String adminNotificationCategory(Map<String, dynamic> item) {
  final raw = '${item['category'] ?? item['type'] ?? item['kind'] ?? ''}'.toLowerCase();
  if (raw.contains('urgent') || raw.contains('critical')) return 'urgent';
  if (raw.contains('financ') || raw.contains('wallet') || raw.contains('settlement')) return 'finance';
  if (raw.contains('system') || raw.contains('database') || raw.contains('backup')) return 'system';
  final text = '${item['title_ar'] ?? ''} ${item['body_ar'] ?? ''}';
  if (RegExp(r'عاجل|طوارئ|شكوى|إلغاء|متأخر|بدون كابتن|لا يوجد كابتن').hasMatch(text)) return 'urgent';
  if (RegExp(r'محفظة|تسوية|عمولة|رصيد|شحن|مالي|دفتر|إيراد').hasMatch(text)) return 'finance';
  if (RegExp(r'قاعدة البيانات|مزامنة|نسخ احتياطي|النظام|صيانة').hasMatch(text)) return 'system';
  return 'operations';
}

String adminNotificationCategoryLabel(String category) {
  switch (category) {
    case 'urgent':
      return 'عاجل';
    case 'finance':
      return 'مالية';
    case 'system':
      return 'نظام';
    default:
      return 'تشغيل';
  }
}

Color adminNotificationCategoryColor(String category) {
  switch (category) {
    case 'urgent':
      return AdminPalette.danger;
    case 'finance':
      return AdminPalette.emerald;
    case 'system':
      return AdminPalette.brandAmber;
    default:
      return AdminPalette.brandRed;
  }
}

/// منع تكرار نفس الإشعار في صندوق الإدارة.
List<Map<String, dynamic>> dedupeAdminNotifications(List<Map<String, dynamic>> items) {
  final seen = <String>{};
  final out = <Map<String, dynamic>>[];
  for (final item in items) {
    final id = '${item['id'] ?? ''}'.trim();
    final key = id.isNotEmpty
        ? 'id:$id'
        : '${item['title_ar'] ?? ''}|${item['body_ar'] ?? ''}|${item['created_at'] ?? ''}';
    if (seen.add(key)) out.add(item);
  }
  return out;
}
