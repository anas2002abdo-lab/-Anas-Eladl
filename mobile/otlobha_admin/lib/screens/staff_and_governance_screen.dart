import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_push_service.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class StaffAndGovernanceScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final VoidCallback onLoggedOut;

  const StaffAndGovernanceScreen({
    super.key,
    required this.api,
    required this.user,
    required this.onLoggedOut,
  });

  @override
  State<StaffAndGovernanceScreen> createState() => _StaffAndGovernanceScreenState();
}

class _StaffAndGovernanceScreenState extends State<StaffAndGovernanceScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;
  bool _loading = true;
  List<Map<String, dynamic>> _staff = [];
  List<Map<String, dynamic>> _logs = [];
  String _roleFilter = 'all';
  bool _soundEnabled = AdminPushNotificationService.instance.soundEnabled;
  bool _vibEnabled = AdminPushNotificationService.instance.vibrationEnabled;

  @override
  void initState() {
    super.initState();
    final tabCount = (widget.user.canManageStaff ? 1 : 0) + (widget.user.canViewActivity ? 1 : 0) + 1;
    _tabCtrl = TabController(length: tabCount, vsync: this);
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
      final staffFuture = widget.user.canManageStaff ? widget.api.fetchStaffUsers() : Future.value(<Map<String, dynamic>>[]);
      final logsFuture = widget.user.canViewActivity ? widget.api.fetchActivityLogs(role: _roleFilter) : Future.value(<Map<String, dynamic>>[]);
      final res = await Future.wait([staffFuture, logsFuture]);
      if (!mounted) return;
      setState(() {
        _staff = res[0];
        _logs = res[1];
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openCreateOrEditStaff({Map<String, dynamic>? existing}) async {
    final nameCtrl = TextEditingController(text: (existing?['full_name'] ?? '').toString());
    final emailCtrl = TextEditingController(text: (existing?['email'] ?? '').toString());
    final passCtrl = TextEditingController();
    var roleCode = (existing?['role_code'] ?? 'operations_manager').toString();
    final allowedRoles = [
      'operations_manager',
      'customer_support',
      'finance_manager',
      if (widget.user.isProtectedOwner) 'super_admin',
    ];
    if (!allowedRoles.contains(roleCode)) {
      roleCode = 'operations_manager';
    }
    var isActive = existing == null ? true : (existing['is_active'] == true || existing['is_active'] == 1);

    final ok = await showModalBottomSheet<bool>(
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
                      existing == null ? 'إضافة موظف إداري جديد' : 'تعديل صلاحيات الموظف',
                      style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: p.ink),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: nameCtrl,
                      decoration: const InputDecoration(labelText: 'الاسم الكامل'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: emailCtrl,
                      keyboardType: TextInputType.emailAddress,
                      textDirection: TextDirection.ltr,
                      decoration: const InputDecoration(labelText: 'البريد الإلكتروني'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: passCtrl,
                      obscureText: true,
                      textDirection: TextDirection.ltr,
                      decoration: InputDecoration(
                        labelText: existing == null ? 'كلمة المرور (6 أحرف فأكثر)' : 'كلمة مرور جديدة (اختياري)',
                      ),
                    ),
                    const SizedBox(height: 10),
                    DropdownButtonFormField<String>(
                      value: roleCode,
                      decoration: const InputDecoration(labelText: 'الدور الوظيفي المعتمد (RBAC)'),
                      items: [
                        const DropdownMenuItem(value: 'operations_manager', child: Text('المدير التشغيلي')),
                        const DropdownMenuItem(value: 'customer_support', child: Text('موظف الدعم الفني')),
                        const DropdownMenuItem(value: 'finance_manager', child: Text('المحاسب')),
                        if (widget.user.isProtectedOwner)
                          const DropdownMenuItem(value: 'super_admin', child: Text('السوبر أدمن (يتطلب تفويض المالك)')),
                      ],
                      onChanged: (v) => setSheet(() => roleCode = v ?? 'operations_manager'),
                    ),
                    if (existing != null)
                      SwitchListTile(
                        value: isActive,
                        title: Text('الحساب مفعّل', style: TextStyle(color: p.ink)),
                        onChanged: (v) => setSheet(() => isActive = v),
                      ),
                    const SizedBox(height: 12),
                    FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      style: FilledButton.styleFrom(backgroundColor: AdminPalette.purple),
                      child: Text(existing == null ? 'إنشاء الحساب' : 'حفظ التعديلات'),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );

    final fullName = nameCtrl.text.trim();
    final email = emailCtrl.text.trim();
    final password = passCtrl.text;
    nameCtrl.dispose();
    emailCtrl.dispose();
    passCtrl.dispose();

    if (ok != true) return;
    try {
      if (existing == null) {
        await widget.api.createStaffUser(
          fullName: fullName,
          email: email,
          password: password,
          roleCode: roleCode,
        );
        if (mounted) showAdminSnack(context, 'تم إنشاء حساب الموظف بنجاح');
      } else {
        await widget.api.updateStaffUser(existing['id'].toString(), {
          'full_name': fullName,
          'email': email,
          'role_code': roleCode,
          'is_active': isActive,
          if (password.trim().isNotEmpty) 'password': password,
        });
        if (mounted) showAdminSnack(context, 'تم تحديث بيانات وصلاحيات الموظف');
      }
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final tabs = <Tab>[
      if (widget.user.canManageStaff) const Tab(text: 'الموظفون'),
      if (widget.user.canViewActivity) const Tab(text: 'سجل النشاط'),
      const Tab(text: 'الإعدادات والحساب'),
    ];
    final views = <Widget>[
      if (widget.user.canManageStaff) _buildStaffTab(p),
      if (widget.user.canViewActivity) _buildActivityTab(p),
      _buildAccountSettingsTab(p),
    ];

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
            labelStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12),
            tabs: tabs,
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(controller: _tabCtrl, children: views),
        ),
      ],
    );
  }

  Widget _buildStaffTab(AdminPalette p) {
    return Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openCreateOrEditStaff(),
        backgroundColor: AdminPalette.orange,
        foregroundColor: Colors.white,
        icon: const Icon(Icons.person_add_rounded),
        label: const Text('موظف جديد', style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView.separated(
          padding: const EdgeInsets.fromLTRB(14, 14, 14, 84),
          itemCount: _staff.length,
          separatorBuilder: (_, __) => const SizedBox(height: 10),
          itemBuilder: (_, idx) {
            final u = _staff[idx];
            final isOwner = (u['email'] ?? '').toString().toLowerCase() == 'anas2002abdo@gmail.com';
            final active = u['is_active'] == true || u['is_active'] == 1;
            return AdminSurfaceCard(
              borderColor: isOwner ? AdminPalette.purpleGlow.withValues(alpha: 0.7) : null,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          (u['full_name'] ?? '').toString(),
                          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5, color: p.ink),
                        ),
                      ),
                      if (isOwner)
                        const StatusPill(text: 'حساب المالك المحمي', color: AdminPalette.purpleGlow)
                      else
                        StatusPill(text: active ? 'نشط' : 'موقوف', color: active ? AdminPalette.emerald : AdminPalette.danger),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${u['email'] ?? ''}  •  ${roleLabelAr((u['role_code'] ?? '').toString())}',
                    style: TextStyle(fontSize: 12.5, color: p.muted),
                  ),
                  if (!isOwner) ...[
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        OutlinedButton.icon(
                          onPressed: () => _openCreateOrEditStaff(existing: u),
                          icon: const Icon(Icons.edit_outlined, size: 16),
                          label: const Text('تعديل الصلاحيات'),
                        ),
                        const SizedBox(width: 8),
                        if (u['id'].toString() != widget.user.id)
                          TextButton(
                            onPressed: () async {
                              try {
                                await widget.api.deleteStaffUser(u['id'].toString());
                                if (mounted) showAdminSnack(context, 'تم حذف الحساب');
                                _load();
                              } catch (e) {
                                if (mounted) showAdminSnack(context, e.toString(), isError: true);
                              }
                            },
                            child: const Text('حذف', style: TextStyle(color: AdminPalette.danger)),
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
    );
  }

  Widget _buildActivityTab(AdminPalette p) {
    return Column(
      children: [
        SizedBox(
          height: 44,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            children: [
              for (final f in [
                ('all', 'كل الأدوار'),
                ('super_admin', 'السوبر أدمن'),
                ('operations_manager', 'المدير التشغيلي'),
                ('customer_support', 'الدعم الفني'),
                ('finance_manager', 'المحاسب'),
                ('system', 'النظام الآلي'),
              ])
                Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: ChoiceChip(
                    label: Text(f.$2),
                    selected: _roleFilter == f.$1,
                    selectedColor: AdminPalette.purple,
                    labelStyle: TextStyle(
                      color: _roleFilter == f.$1 ? Colors.white : p.ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                    onSelected: (_) {
                      setState(() => _roleFilter = f.$1);
                      _load();
                    },
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _load,
            child: ListView.separated(
              padding: const EdgeInsets.all(14),
              itemCount: _logs.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (_, idx) {
                final log = _logs[idx];
                return AdminSurfaceCard(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${log['actor_name'] ?? ''} (${roleLabelAr((log['actor_role'] ?? '').toString())})',
                              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: p.ink),
                            ),
                          ),
                          Text(formatShortTimestamp(log['created_at']), style: TextStyle(fontSize: 11, color: p.muted)),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${log['action'] ?? ''} • ${log['details'] ?? ''}',
                        style: TextStyle(fontSize: 12.5, color: p.muted),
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

  Widget _buildAccountSettingsTab(AdminPalette p) {
    final isDark = AdminThemeController.instance.isDark;
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        AdminSurfaceCard(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              const CircleAvatar(
                radius: 24,
                backgroundColor: AdminPalette.purple,
                child: Icon(Icons.person_rounded, color: Colors.white, size: 28),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(widget.user.fullName, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: p.ink)),
                    const SizedBox(height: 2),
                    Text(widget.user.email, style: TextStyle(color: p.muted, fontSize: 12.5)),
                    const SizedBox(height: 8),
                    StatusPill(text: widget.user.roleNameAr, color: AdminPalette.orange),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        AdminSurfaceCard(
          padding: EdgeInsets.zero,
          child: Column(
            children: [
              SwitchListTile(
                value: isDark,
                title: Text('الوضع الليلي (Dark Mode)', style: TextStyle(color: p.ink, fontWeight: FontWeight.w700)),
                subtitle: Text(
                  isDark ? 'مفعّل — يمكنك التبديل للوضع النهاري' : 'الوضع النهاري مفعّل',
                  style: TextStyle(color: p.muted, fontSize: 12),
                ),
                onChanged: (v) async {
                  await AdminThemeController.instance.setDarkMode(v);
                  if (mounted) setState(() {});
                },
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: _soundEnabled,
                title: Text('صوت إشعارات الإدارة', style: TextStyle(color: p.ink, fontWeight: FontWeight.w700)),
                onChanged: (v) async {
                  await AdminPushNotificationService.instance.setSoundEnabled(v);
                  setState(() => _soundEnabled = v);
                },
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: _vibEnabled,
                title: Text('اهتزاز التنبيهات العاجلة', style: TextStyle(color: p.ink, fontWeight: FontWeight.w700)),
                onChanged: (v) async {
                  await AdminPushNotificationService.instance.setVibrationEnabled(v);
                  setState(() => _vibEnabled = v);
                },
              ),
              const Divider(height: 1),
              ListTile(
                leading: const Icon(Icons.notifications_active_rounded, color: AdminPalette.emerald),
                title: Text('إعادة مزامنة إشعارات الخلفية (FCM)', style: TextStyle(color: p.ink, fontWeight: FontWeight.w700, fontSize: 13.5)),
                subtitle: Text(
                  AdminPushNotificationService.instance.isFirebaseReady
                      ? 'متصل بخدمة الإشعارات الفورية'
                      : 'اضغط لمحاولة المزامنة مع الخادم',
                  style: TextStyle(color: p.muted, fontSize: 11.5),
                ),
                onTap: () async {
                  await AdminPushNotificationService.instance.syncTokenToBackend(widget.api);
                  if (mounted) showAdminSnack(context, 'تم تحديث ربط إشعارات الهاتف بالحساب');
                },
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        SizedBox(
          height: 48,
          child: OutlinedButton.icon(
            onPressed: () async {
              await AdminPushNotificationService.instance.unsubscribeAllTopicsOnLogout();
              await widget.api.logout(
                fcmToken: AdminPushNotificationService.instance.currentToken,
                deviceId: AdminPushNotificationService.instance.deviceId,
              );
              widget.onLoggedOut();
            },
            style: OutlinedButton.styleFrom(
              foregroundColor: AdminPalette.danger,
              side: const BorderSide(color: AdminPalette.danger, width: 1.4),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            icon: const Icon(Icons.logout_rounded),
            label: const Text('تسجيل الخروج الآمن', style: TextStyle(fontWeight: FontWeight.w800)),
          ),
        ),
      ],
    );
  }
}
