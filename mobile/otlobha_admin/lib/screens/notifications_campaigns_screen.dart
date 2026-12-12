import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';
import 'alerts_center_screen.dart';

class NotificationsCampaignsScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final int initialTab; // 0 = broadcaster, 1 = smart alerts & inbox

  const NotificationsCampaignsScreen({
    super.key,
    required this.api,
    required this.user,
    this.initialTab = 0,
  });

  @override
  State<NotificationsCampaignsScreen> createState() => _NotificationsCampaignsScreenState();
}

class _NotificationsCampaignsScreenState extends State<NotificationsCampaignsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;
  final _titleCtrl = TextEditingController();
  final _bodyCtrl = TextEditingController();
  final _deepLinkCtrl = TextEditingController();

  String _audience = 'customer'; // customer | captain | merchant | admin | all
  String _zone = 'الكل';
  String _category = 'general';
  String _selectedRecipientId = '';
  String _selectedRecipientName = '';

  bool _loading = true;
  bool _sending = false;
  bool _probingFcm = false;
  bool _clearingAll = false;
  String? _deletingId;
  Map<String, dynamic>? _fcmStatus;
  List<Map<String, dynamic>> _history = [];
  List<Map<String, dynamic>> _zones = [];
  List<Map<String, dynamic>> _staff = [];

  static const _audiences = [
    ('customer', 'العملاء', Icons.people_rounded, AdminPalette.blue),
    ('captain', 'الكباتن', Icons.two_wheeler_rounded, AdminPalette.emerald),
    ('merchant', 'التجار', Icons.storefront_rounded, AdminPalette.orange),
    ('admin', 'العاملين والإدارة', Icons.admin_panel_settings_rounded, AdminPalette.purpleGlow),
    ('all', 'الجميع', Icons.campaign_rounded, AdminPalette.purpleBright),
  ];

  @override
  void initState() {
    super.initState();
    final canBroadcast = widget.user.canSendNotifications;
    _tabCtrl = TabController(
      length: canBroadcast ? 2 : 1,
      vsync: this,
      initialIndex: canBroadcast ? widget.initialTab.clamp(0, 1) : 0,
    );
    if (canBroadcast) {
      _loadBroadcasterData();
    } else {
      _loading = false;
    }
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    _titleCtrl.dispose();
    _bodyCtrl.dispose();
    _deepLinkCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadBroadcasterData() async {
    setState(() => _loading = true);
    try {
      final results = await Future.wait<Object>([
        widget.api.fetchNotificationsHistory().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchZones().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchFcmStatus().catchError((_) => <String, dynamic>{}),
        widget.api.fetchStaffUsers().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _history = results[0] as List<Map<String, dynamic>>;
        _zones = results[1] as List<Map<String, dynamic>>;
        _fcmStatus = results[2] as Map<String, dynamic>;
        _staff = results[3] as List<Map<String, dynamic>>;
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _deleteSingleNotification(String id) async {
    setState(() => _deletingId = id);
    try {
      await widget.api.deleteNotification(id);
      if (!mounted) return;
      setState(() {
        _history.removeWhere((item) => '${item['id']}' == id);
      });
      showAdminSnack(context, 'تم حذف الإشعار بنجاح');
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _deletingId = null);
    }
  }

  Future<void> _confirmAndClearAllNotifications() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('مسح كل الإشعارات؟'),
          content: const Text(
            'سيتم مسح جميع الإشعارات المحفوظة في المنظومة بالكامل بشكل نهائي.',
          ),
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
    if (confirmed != true || !mounted) return;

    setState(() => _clearingAll = true);
    try {
      final res = await widget.api.clearNotifications(keep: 0);
      if (!mounted) return;
      setState(() => _history = []);
      showAdminSnack(context, 'تم مسح ${res['deleted'] ?? 0} إشعار بنجاح');
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _clearingAll = false);
    }
  }

  Future<void> _probeFcm() async {
    setState(() => _probingFcm = true);
    try {
      final res = await widget.api.fetchFcmStatus(probe: true);
      if (!mounted) return;
      setState(() => _fcmStatus = res);
      final ok = res['fcm_ready'] == true || res['configured'] == true;
      showAdminSnack(
        context,
        ok ? 'نظام Firebase FCM متصل وجاهز للإرسال الفوري' : 'FCM يعمل بوضع الإشعارات الداخلية فقط حالياً',
        isError: !ok,
      );
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _probingFcm = false);
    }
  }

  Future<void> _sendBroadcast() async {
    final title = _titleCtrl.text.trim();
    final body = _bodyCtrl.text.trim();
    if (title.isEmpty || body.isEmpty) {
      showAdminSnack(context, 'يرجى إدخال عنوان ونص الإشعار أولاً', isError: true);
      return;
    }

    setState(() => _sending = true);
    try {
      final res = await widget.api.sendNotificationCampaign(
        titleAr: title,
        bodyAr: body,
        targetAudience: _audience,
        targetZone: _zone,
        targetRecipientId: _selectedRecipientId.isEmpty ? null : _selectedRecipientId,
        targetRecipientName: _selectedRecipientName.isEmpty ? null : _selectedRecipientName,
        category: _category,
        deepLink: _deepLinkCtrl.text.trim().isEmpty ? null : _deepLinkCtrl.text.trim(),
      );
      if (!mounted) return;
      _titleCtrl.clear();
      _bodyCtrl.clear();
      _deepLinkCtrl.clear();
      setState(() {
        _selectedRecipientId = '';
        _selectedRecipientName = '';
      });
      final delivered = res['delivered_count'] ?? res['fcm_sent'] ?? '';
      showAdminSnack(
        context,
        'تم إرسال الإشعار بنجاح${delivered.toString().isNotEmpty ? ' ($delivered)' : ''}',
      );
      await _loadBroadcasterData();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  String _audienceLabelAr(String code) {
    switch (code) {
      case 'customer':
        return 'العملاء';
      case 'captain':
        return 'الكباتن';
      case 'merchant':
        return 'التجار';
      case 'admin':
        return 'العاملين والإدارة';
      case 'all':
        return 'الجميع';
      default:
        return code;
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final canBroadcast = widget.user.canSendNotifications;

    if (!canBroadcast) {
      return AlertsCenterScreen(api: widget.api, user: widget.user);
    }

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
            tabs: const [
              Tab(text: 'إرسال إشعار وحملة'),
              Tab(text: 'التنبيهات الذكية وإشعاراتي'),
            ],
          ),
        ),
        Expanded(
          child: TabBarView(
            controller: _tabCtrl,
            children: [
              _buildBroadcasterTab(p),
              AlertsCenterScreen(api: widget.api, user: widget.user),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildBroadcasterTab(AdminPalette p) {
    if (_loading) return const Center(child: CircularProgressIndicator());

    final fcmReady = _fcmStatus?['fcm_ready'] == true || _fcmStatus?['configured'] == true;
    final zoneNames = <String>{'الكل'};
    for (final z in _zones) {
      final n = (z['name_ar'] ?? '').toString().trim();
      if (n.isNotEmpty) zoneNames.add(n);
    }
    if (!zoneNames.contains(_zone)) _zone = 'الكل';

    return RefreshIndicator(
      onRefresh: _loadBroadcasterData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          // Banner
          SkylineSectionBanner(
            title: 'أداة إرسال الإشعارات والحملات',
            subtitle: 'إرسال فوري للعملاء، الكباتن، التجار، والعاملين عبر Push + التطبيق',
            icon: Icons.campaign_rounded,
            iconColor: AdminPalette.purpleGlow,
            trailing: IconButton(
              tooltip: 'فحص حالة FCM',
              onPressed: _probingFcm ? null : _probeFcm,
              icon: _probingFcm
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                    )
                  : Icon(
                      fcmReady ? Icons.verified_rounded : Icons.notifications_active_rounded,
                      color: fcmReady ? AdminPalette.emerald : AdminPalette.orange,
                    ),
            ),
          ),
          const SizedBox(height: 12),

          // Audience Picker Cards
          AdminSurfaceCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('1. اختر الفئة المستهدفة',
                    style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w900)),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: _audiences.map((item) {
                    final (code, label, icon, color) = item;
                    final selected = _audience == code;
                    return InkWell(
                      onTap: () {
                        setState(() {
                          _audience = code;
                          if (code != 'admin') {
                            _selectedRecipientId = '';
                            _selectedRecipientName = '';
                          }
                        });
                      },
                      borderRadius: BorderRadius.circular(14),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                        decoration: BoxDecoration(
                          gradient: selected
                              ? LinearGradient(colors: [color, Color.lerp(color, AdminPalette.purple, 0.35)!])
                              : null,
                          color: selected ? null : p.surfaceAlt,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: selected ? color : p.border),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(icon, size: 16, color: selected ? Colors.white : color),
                            const SizedBox(width: 6),
                            Text(
                              label,
                              style: TextStyle(
                                color: selected ? Colors.white : p.ink,
                                fontSize: 12,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  }).toList(),
                ),
                const SizedBox(height: 12),

                // Zone & Category dropdowns
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        value: _zone,
                        dropdownColor: p.surface,
                        decoration: const InputDecoration(
                          labelText: 'النطاق / المنطقة',
                          contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        ),
                        items: zoneNames
                            .map((z) => DropdownMenuItem(value: z, child: Text(z, overflow: TextOverflow.ellipsis)))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) setState(() => _zone = v);
                        },
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        value: _category,
                        dropdownColor: p.surface,
                        decoration: const InputDecoration(
                          labelText: 'نوع الإشعار',
                          contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        ),
                        items: const [
                          DropdownMenuItem(value: 'general', child: Text('عام')),
                          DropdownMenuItem(value: 'promo', child: Text('عرض / حملة')),
                          DropdownMenuItem(value: 'ops', child: Text('تشغيلي')),
                          DropdownMenuItem(value: 'urgent', child: Text('عاجل')),
                        ],
                        onChanged: (v) {
                          if (v != null) setState(() => _category = v);
                        },
                      ),
                    ),
                  ],
                ),

                // Optional Specific Employee Picker when targeting admin/staff
                if (_audience == 'admin' && _staff.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    value: _selectedRecipientId,
                    dropdownColor: p.surface,
                    decoration: const InputDecoration(
                      labelText: 'تخصيص موظف محدد (اختياري)',
                      contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    ),
                    items: [
                      const DropdownMenuItem(value: '', child: Text('جميع العاملين بالإدارة')),
                      ..._staff.map(
                        (s) => DropdownMenuItem(
                          value: (s['id'] ?? '').toString(),
                          child: Text(
                            '${s['full_name'] ?? ''} (${roleLabelAr((s['role_code'] ?? '').toString())})',
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    ],
                    onChanged: (v) {
                      final id = v ?? '';
                      String name = '';
                      for (final s in _staff) {
                        if ((s['id'] ?? '').toString() == id) {
                          name = (s['full_name'] ?? '').toString();
                          break;
                        }
                      }
                      setState(() {
                        _selectedRecipientId = id;
                        _selectedRecipientName = name;
                      });
                    },
                  ),
                ],

                const SizedBox(height: 14),
                Text('2. محتوى الإشعار',
                    style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w900)),
                const SizedBox(height: 8),
                TextField(
                  controller: _titleCtrl,
                  style: TextStyle(color: p.ink),
                  decoration: const InputDecoration(
                    labelText: 'عنوان الإشعار',
                    hintText: 'مثال: عروض المنزلة اليوم • خصم 20% على التوصيل',
                    prefixIcon: Icon(Icons.title_rounded),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _bodyCtrl,
                  style: TextStyle(color: p.ink),
                  maxLines: 3,
                  decoration: const InputDecoration(
                    labelText: 'نص الرسالة',
                    hintText: 'اكتب تفاصيل الإشعار أو التعليمات الموجهة للفئة المختارة...',
                    alignLabelWithHint: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _deepLinkCtrl,
                  style: TextStyle(color: p.ink),
                  decoration: const InputDecoration(
                    labelText: 'رابط داخلي عند الضغط (اختياري)',
                    hintText: 'مثال: /orders أو /offers',
                    prefixIcon: Icon(Icons.link_rounded),
                  ),
                ),
                const SizedBox(height: 14),
                GlowingActionPillButton(
                  label: _sending ? 'جارٍ الإرسال...' : 'إرسال الإشعار الآن',
                  subtitle: 'يصل فوراً عبر إشعارات الخلفية FCM + التطبيق',
                  icon: Icons.send_rounded,
                  gradient: const [Color(0xFF9333EA), Color(0xFFF97316)],
                  onTap: _sending ? null : _sendBroadcast,
                ),
              ],
            ),
          ),

          const SizedBox(height: 16),
          Row(
            children: [
              const Icon(Icons.history_rounded, color: AdminPalette.purpleGlow, size: 19),
              const SizedBox(width: 6),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'سجل الحملات والإشعارات (${_history.length})',
                      style: TextStyle(color: p.ink, fontSize: 14.5, fontWeight: FontWeight.w900),
                    ),
                    Text(
                      'حذف تلقائي: يحتفظ النظام بآخر 20 إشعاراً فقط ويمسح الأقدم',
                      style: TextStyle(color: p.muted, fontSize: 11),
                    ),
                  ],
                ),
              ),
              if (_history.isNotEmpty)
                TextButton.icon(
                  onPressed: _clearingAll ? null : _confirmAndClearAllNotifications,
                  icon: const Icon(Icons.delete_sweep_rounded, size: 18, color: AdminPalette.danger),
                  label: Text(
                    _clearingAll ? 'جارٍ المسح...' : 'مسح الكل',
                    style: const TextStyle(color: AdminPalette.danger, fontWeight: FontWeight.w800, fontSize: 12),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          if (_history.isEmpty)
            const AdminEmptyState(
              icon: Icons.notifications_none_rounded,
              title: 'لا توجد حملات مرسلة بعد',
              subtitle: 'ستظهر كل الإشعارات المرسلة للعملاء والعاملين هنا (بحد أقصى آخر 20 إشعاراً)',
            )
          else
            ..._history.take(30).map((n) {
              final aud = (n['target_app'] ?? n['target_audience'] ?? 'all').toString();
              final notifId = '${n['id'] ?? ''}';
              final isDeleting = _deletingId == notifId;
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: StatusAccentCard(
                  accentColor: aud == 'admin'
                      ? AdminPalette.purpleGlow
                      : (aud == 'captain' ? AdminPalette.emerald : AdminPalette.orange),
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              (n['title_ar'] ?? n['title'] ?? '').toString(),
                              style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800),
                            ),
                          ),
                          StatusPill(
                            text: _audienceLabelAr(aud),
                            color: AdminPalette.purpleGlow,
                          ),
                          if (notifId.isNotEmpty)
                            IconButton(
                              onPressed: isDeleting || _clearingAll
                                  ? null
                                  : () => _deleteSingleNotification(notifId),
                              icon: Icon(
                                Icons.delete_outline_rounded,
                                size: 18,
                                color: isDeleting ? p.muted : AdminPalette.danger,
                              ),
                              tooltip: 'حذف الإشعار',
                              constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
                              padding: const EdgeInsets.only(right: 4),
                            ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        (n['body_ar'] ?? n['body'] ?? '').toString(),
                        style: TextStyle(color: p.muted, fontSize: 12.5),
                      ),
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          Text(
                            'النطاق: ${n['target_zone'] ?? 'الكل'}',
                            style: TextStyle(color: p.muted, fontSize: 11, fontWeight: FontWeight.w600),
                          ),
                          const Spacer(),
                          Text(
                            formatShortTimestamp(n['created_at']),
                            style: TextStyle(color: p.muted, fontSize: 11),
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
}
