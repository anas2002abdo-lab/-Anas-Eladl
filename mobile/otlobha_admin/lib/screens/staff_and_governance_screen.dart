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
  List<Map<String, dynamic>> _serviceGroups = [];
  List<Map<String, dynamic>> _delegatableServices = [];
  Map<String, List<String>> _defaultsByRole = {};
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
      final staffFuture = widget.user.canManageStaff
          ? widget.api.fetchStaffUsers()
          : Future.value(<Map<String, dynamic>>[]);
      final logsFuture = widget.user.canViewActivity
          ? widget.api.fetchActivityLogs(role: _roleFilter)
          : Future.value(<Map<String, dynamic>>[]);
      final servicesFuture = widget.user.canManageStaff
          ? widget.api.fetchDelegatableServices().catchError((_) => <String, dynamic>{})
          : Future.value(<String, dynamic>{});

      final res = await Future.wait<Object>([staffFuture, logsFuture, servicesFuture]);
      if (!mounted) return;

      final svcRes = res[2] as Map<String, dynamic>;
      final groups = ((svcRes['groups'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      final services = ((svcRes['services'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      final rawDefaults = svcRes['defaults_by_role'];
      final defaultsMap = <String, List<String>>{};
      if (rawDefaults is Map) {
        rawDefaults.forEach((k, v) {
          if (v is List) {
            defaultsMap[k.toString()] = v.map((e) => e.toString()).toList();
          }
        });
      }

      setState(() {
        _staff = res[0] as List<Map<String, dynamic>>;
        _logs = res[1] as List<Map<String, dynamic>>;
        _serviceGroups = groups;
        _delegatableServices = services;
        _defaultsByRole = defaultsMap;
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _serviceLabelAr(String key) {
    for (final s in _delegatableServices) {
      if ((s['key'] ?? '').toString() == key) {
        return (s['label_ar'] ?? key).toString();
      }
    }
    return key;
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

    final initialServices = <String>{};
    final existingDelegated = existing?['delegated_services'];
    if (existingDelegated is List && existingDelegated.isNotEmpty) {
      initialServices.addAll(existingDelegated.map((e) => e.toString()));
    } else {
      initialServices.addAll(_defaultsByRole[roleCode] ?? const []);
    }

    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) {
          final p = AdminPalette.of(ctx);
          return Directionality(
            textDirection: TextDirection.rtl,
            child: SizedBox(
              height: MediaQuery.of(ctx).size.height * 0.88,
              child: Padding(
                padding: EdgeInsets.fromLTRB(16, 14, 16, MediaQuery.of(ctx).viewInsets.bottom + 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.admin_panel_settings_rounded, color: AdminPalette.purpleGlow),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            existing == null ? 'إضافة موظف وتوكيل الأعمال' : 'تعديل الرتبة والأعمال الموكلة',
                            style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: p.ink),
                          ),
                        ),
                        IconButton(icon: const Icon(Icons.close_rounded), onPressed: () => Navigator.pop(ctx, false)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Expanded(
                      child: SingleChildScrollView(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            TextField(
                              controller: nameCtrl,
                              style: TextStyle(color: p.ink),
                              decoration: const InputDecoration(labelText: 'الاسم الكامل'),
                            ),
                            const SizedBox(height: 10),
                            TextField(
                              controller: emailCtrl,
                              style: TextStyle(color: p.ink),
                              keyboardType: TextInputType.emailAddress,
                              textDirection: TextDirection.ltr,
                              decoration: const InputDecoration(labelText: 'البريد الإلكتروني'),
                            ),
                            const SizedBox(height: 10),
                            TextField(
                              controller: passCtrl,
                              style: TextStyle(color: p.ink),
                              obscureText: true,
                              textDirection: TextDirection.ltr,
                              decoration: InputDecoration(
                                labelText:
                                    existing == null ? 'كلمة المرور (6 أحرف فأكثر)' : 'كلمة مرور جديدة (اختياري)',
                              ),
                            ),
                            const SizedBox(height: 10),
                            DropdownButtonFormField<String>(
                              value: roleCode,
                              dropdownColor: p.surface,
                              decoration: const InputDecoration(labelText: 'الرتبة / الدور الوظيفي (RBAC)'),
                              items: [
                                const DropdownMenuItem(value: 'operations_manager', child: Text('المدير التشغيلي')),
                                const DropdownMenuItem(value: 'customer_support', child: Text('موظف الدعم الفني')),
                                const DropdownMenuItem(value: 'finance_manager', child: Text('المحاسب')),
                                if (widget.user.isProtectedOwner)
                                  const DropdownMenuItem(
                                      value: 'super_admin', child: Text('السوبر أدمن (كامل الخدمات)')),
                              ],
                              onChanged: (v) {
                                final next = v ?? 'operations_manager';
                                setSheet(() {
                                  roleCode = next;
                                  initialServices
                                    ..clear()
                                    ..addAll(_defaultsByRole[next] ?? const []);
                                });
                              },
                            ),
                            if (existing != null)
                              SwitchListTile(
                                contentPadding: EdgeInsets.zero,
                                value: isActive,
                                title: Text('الحساب مفعّل', style: TextStyle(color: p.ink, fontWeight: FontWeight.w700)),
                                onChanged: (v) => setSheet(() => isActive = v),
                              ),
                            const SizedBox(height: 12),

                            // Granular 21-Service Delegation Checklist (3 Exact Groups)
                            if (roleCode == 'super_admin')
                              Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: AdminPalette.purple.withValues(alpha: 0.16),
                                  borderRadius: BorderRadius.circular(14),
                                  border: Border.all(color: AdminPalette.purpleGlow.withValues(alpha: 0.5)),
                                ),
                                child: const Text(
                                  'رتبة السوبر أدمن تمنح صلاحية الوصول لكافة الخدمات الـ 21 تلقائياً.',
                                  style: TextStyle(
                                      color: AdminPalette.purpleGlow, fontSize: 12, fontWeight: FontWeight.w800),
                                ),
                              )
                            else if (_serviceGroups.isNotEmpty) ...[
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      'الأعمال والخدمات الموكلة (${initialServices.length}/${_delegatableServices.length})',
                                      style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w900),
                                    ),
                                  ),
                                  TextButton(
                                    onPressed: () {
                                      setSheet(() {
                                        initialServices
                                          ..clear()
                                          ..addAll(_defaultsByRole[roleCode] ?? const []);
                                      });
                                    },
                                    child: const Text('افتراضي الرتبة', style: TextStyle(fontSize: 11.5)),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 6),
                              ..._serviceGroups.map((grp) {
                                final grpKey = (grp['key'] ?? '').toString();
                                final grpLabel = (grp['label_ar'] ?? grpKey).toString();
                                final grpServices = _delegatableServices
                                    .where((s) => (s['group_key'] ?? '').toString() == grpKey)
                                    .toList();
                                final allSelected = grpServices.isNotEmpty &&
                                    grpServices.every((s) => initialServices.contains((s['key'] ?? '').toString()));
                                return Padding(
                                  padding: const EdgeInsets.only(bottom: 10),
                                  child: AdminSurfaceCard(
                                    padding: const EdgeInsets.all(10),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Expanded(
                                              child: Text(
                                                grpLabel,
                                                style: const TextStyle(
                                                  color: AdminPalette.orange,
                                                  fontSize: 13,
                                                  fontWeight: FontWeight.w900,
                                                ),
                                              ),
                                            ),
                                            TextButton(
                                              onPressed: () {
                                                setSheet(() {
                                                  for (final s in grpServices) {
                                                    final sk = (s['key'] ?? '').toString();
                                                    if (allSelected) {
                                                      initialServices.remove(sk);
                                                    } else {
                                                      initialServices.add(sk);
                                                    }
                                                  }
                                                });
                                              },
                                              child: Text(
                                                allSelected ? 'إلغاء الكل' : 'تحديد الكل',
                                                style: const TextStyle(fontSize: 11.5),
                                              ),
                                            ),
                                          ],
                                        ),
                                        const Divider(height: 8),
                                        Wrap(
                                          spacing: 6,
                                          runSpacing: 6,
                                          children: grpServices.map((s) {
                                            final sk = (s['key'] ?? '').toString();
                                            final sLabel = (s['label_ar'] ?? sk).toString();
                                            final checked = initialServices.contains(sk);
                                            return FilterChip(
                                              label: Text(sLabel),
                                              selected: checked,
                                              selectedColor: AdminPalette.purple,
                                              checkmarkColor: Colors.white,
                                              labelStyle: TextStyle(
                                                color: checked ? Colors.white : p.ink,
                                                fontSize: 11.5,
                                                fontWeight: FontWeight.w700,
                                              ),
                                              onSelected: (sel) {
                                                setSheet(() {
                                                  if (sel) {
                                                    initialServices.add(sk);
                                                  } else {
                                                    initialServices.remove(sk);
                                                  }
                                                });
                                              },
                                            );
                                          }).toList(),
                                        ),
                                      ],
                                    ),
                                  ),
                                );
                              }),
                            ],
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    GlowingActionPillButton(
                      label: existing == null ? 'إنشاء الحساب وتوكيل الأعمال' : 'حفظ التعديلات والصلاحيات',
                      icon: Icons.check_circle_rounded,
                      gradient: const [Color(0xFF9333EA), Color(0xFF6D28D9)],
                      onTap: () => Navigator.pop(ctx, true),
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
    final delegatedList = roleCode == 'super_admin' ? null : initialServices.toList();

    try {
      if (existing == null) {
        await widget.api.createStaffUser(
          fullName: fullName,
          email: email,
          password: password,
          roleCode: roleCode,
          delegatedServices: delegatedList,
        );
        if (mounted) showAdminSnack(context, 'تم إنشاء حساب الموظف وتوكيل أعماله بنجاح');
      } else {
        await widget.api.updateStaffUser(existing['id'].toString(), {
          'full_name': fullName,
          'email': email,
          'role_code': roleCode,
          'is_active': isActive,
          if (delegatedList != null) 'delegated_services': delegatedList,
          if (password.trim().isNotEmpty) 'password': password,
        });
        if (mounted) showAdminSnack(context, 'تم تحديث رتبة وأعمال الموظف بنجاح');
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
      if (widget.user.canManageStaff) const Tab(text: 'الموظفون والتوكيل'),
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
        label: const Text('موظف جديد وتوكيل', style: TextStyle(fontWeight: FontWeight.w800)),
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
            final delegated = ((u['delegated_services'] as List?) ?? []).map((e) => e.toString()).toList();
            return StatusAccentCard(
              accentColor: isOwner
                  ? AdminPalette.purpleGlow
                  : (active ? AdminPalette.emerald : AdminPalette.danger),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          (u['full_name'] ?? '').toString(),
                          style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14.5, color: p.ink),
                        ),
                      ),
                      if (isOwner)
                        const StatusPill(text: 'حساب المالك المحمي', color: AdminPalette.purpleGlow, solid: true)
                      else
                        StatusPill(
                          text: active ? 'نشط' : 'موقوف',
                          color: active ? AdminPalette.emerald : AdminPalette.danger,
                          solid: true,
                        ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${u['email'] ?? ''}  •  ${roleLabelAr((u['role_code'] ?? '').toString())}',
                    style: TextStyle(fontSize: 12.5, color: p.muted),
                  ),
                  if (delegated.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 5,
                      runSpacing: 5,
                      children: [
                        ...delegated.take(4).map(
                              (sk) => Container(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                decoration: BoxDecoration(
                                  color: AdminPalette.purple.withValues(alpha: 0.14),
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(color: AdminPalette.purpleGlow.withValues(alpha: 0.35)),
                                ),
                                child: Text(
                                  _serviceLabelAr(sk),
                                  style: const TextStyle(
                                    color: AdminPalette.purpleGlow,
                                    fontSize: 10.5,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                            ),
                        if (delegated.length > 4)
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: AdminPalette.orange.withValues(alpha: 0.16),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              '+${delegated.length - 4} أخرى',
                              style: const TextStyle(
                                color: AdminPalette.orange,
                                fontSize: 10.5,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ],
                  if (!isOwner) ...[
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        OutlinedButton.icon(
                          onPressed: () => _openCreateOrEditStaff(existing: u),
                          icon: const Icon(Icons.edit_outlined, size: 16),
                          label: const Text('تعديل الرتبة والأعمال'),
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
                title: Text('إعادة مزامنة إشعارات الخلفية (FCM)',
                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w700, fontSize: 13.5)),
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
