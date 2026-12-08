import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_push_service.dart';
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

class _StaffAndGovernanceScreenState extends State<StaffAndGovernanceScreen> with SingleTickerProviderStateMixin {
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
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  existing == null ? 'إضافة موظف إداري جديد' : 'تعديل صلاحيات الموظف',
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'الاسم الكامل', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  textDirection: TextDirection.ltr,
                  decoration: const InputDecoration(labelText: 'البريد الإلكتروني', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: passCtrl,
                  obscureText: true,
                  textDirection: TextDirection.ltr,
                  decoration: InputDecoration(
                    labelText: existing == null ? 'كلمة المرور (6 أحرف فأكثر)' : 'كلمة مرور جديدة (اتركها فارغة للإبقاء)',
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  value: roleCode,
                  decoration: const InputDecoration(labelText: 'الدور الوظيفي المعتمد (RBAC)', border: OutlineInputBorder()),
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
                    title: const Text('الحساب مفعّل'),
                    onChanged: (v) => setSheet(() => isActive = v),
                  ),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  style: FilledButton.styleFrom(backgroundColor: AdminColors.primary),
                  child: Text(existing == null ? 'إنشاء الحساب' : 'حفظ التعديلات'),
                ),
              ],
            ),
          ),
        ),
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
    final tabs = <Tab>[
      if (widget.user.canManageStaff) const Tab(text: 'الموظفون والصلاحيات'),
      if (widget.user.canViewActivity) const Tab(text: 'سجل النشاط'),
      const Tab(text: 'الحساب والإشعارات'),
    ];
    final views = <Widget>[
      if (widget.user.canManageStaff) _buildStaffTab(),
      if (widget.user.canViewActivity) _buildActivityTab(),
      _buildAccountSettingsTab(),
    ];

    return Column(
      children: [
        Container(
          color: Colors.white,
          child: TabBar(
            controller: _tabCtrl,
            labelColor: AdminColors.primary,
            unselectedLabelColor: AdminColors.muted,
            indicatorColor: AdminColors.primary,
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

  Widget _buildStaffTab() {
    return Scaffold(
      backgroundColor: AdminColors.canvas,
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openCreateOrEditStaff(),
        backgroundColor: AdminColors.primary,
        foregroundColor: Colors.white,
        icon: const Icon(Icons.person_add),
        label: const Text('موظف جديد'),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView.separated(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 84),
          itemCount: _staff.length,
          separatorBuilder: (_, __) => const SizedBox(height: 10),
          itemBuilder: (_, idx) {
            final u = _staff[idx];
            final isOwner = (u['email'] ?? '').toString().toLowerCase() == 'anas2002abdo@gmail.com';
            final active = u['is_active'] == true || u['is_active'] == 1;
            return Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: isOwner ? AdminColors.primary.withValues(alpha: 0.4) : AdminColors.border),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(child: Text((u['full_name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5))),
                      if (isOwner)
                        const StatusPill(text: 'حساب المالك المحمي', color: AdminColors.primary)
                      else
                        StatusPill(text: active ? 'نشط' : 'موقوف', color: active ? AdminColors.success : AdminColors.danger),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text('${u['email'] ?? ''}  •  ${roleLabelAr((u['role_code'] ?? '').toString())}', style: const TextStyle(fontSize: 12.5, color: AdminColors.muted)),
                  if (!isOwner) ...[
                    const SizedBox(height: 8),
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
                            child: const Text('حذف', style: TextStyle(color: AdminColors.danger)),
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

  Widget _buildActivityTab() {
    return Column(
      children: [
        SizedBox(
          height: 44,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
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
              padding: const EdgeInsets.all(16),
              itemCount: _logs.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (_, idx) {
                final log = _logs[idx];
                return Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: AdminColors.border),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text('${log['actor_name'] ?? ''} (${roleLabelAr((log['actor_role'] ?? '').toString())})', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
                          const Spacer(),
                          Text(formatShortTimestamp(log['created_at']), style: const TextStyle(fontSize: 11, color: AdminColors.muted)),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text('${log['action'] ?? ''} • ${log['details'] ?? ''}', style: const TextStyle(fontSize: 12.5)),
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

  Widget _buildAccountSettingsTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: AdminColors.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(widget.user.fullName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              const SizedBox(height: 4),
              Text(widget.user.email, style: const TextStyle(color: AdminColors.muted)),
              const SizedBox(height: 8),
              StatusPill(text: widget.user.roleNameAr, color: AdminColors.primary),
            ],
          ),
        ),
        const SizedBox(height: 14),
        Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: AdminColors.border),
          ),
          child: Column(
            children: [
              SwitchListTile(
                value: _soundEnabled,
                title: const Text('صوت إشعارات الإدارة'),
                onChanged: (v) async {
                  await AdminPushNotificationService.instance.setSoundEnabled(v);
                  setState(() => _soundEnabled = v);
                },
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: _vibEnabled,
                title: const Text('اهتزاز التنبيهات العاجلة'),
                onChanged: (v) async {
                  await AdminPushNotificationService.instance.setVibrationEnabled(v);
                  setState(() => _vibEnabled = v);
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
              await widget.api.logout(
                fcmToken: AdminPushNotificationService.instance.currentToken,
                deviceId: AdminPushNotificationService.instance.deviceId,
              );
              widget.onLoggedOut();
            },
            style: OutlinedButton.styleFrom(
              foregroundColor: AdminColors.danger,
              side: const BorderSide(color: AdminColors.danger),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
            ),
            icon: const Icon(Icons.logout),
            label: const Text('تسجيل الخروج الآمن', style: TextStyle(fontWeight: FontWeight.w700)),
          ),
        ),
      ],
    );
  }
}
