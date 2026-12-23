import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_page_kit.dart';
import '../widgets/admin_ui.dart';

/// مكافآت «افتحها» والرادار والسلة المتروكة وكوبون الخدش من التطبيق:
/// حالة النظام، الصناديق والجوائز والحملات، منح مفاتيح، وإعدادات كل نظام
/// تتعدل وتتحفظ من هنا من غير متصفح.

const _settingLabels = <String, String>{
  'is_enabled': 'النظام مفعّل',
  'enabled': 'النظام مفعّل',
  'allow_sharing': 'السماح بإهداء الجائزة',
  'budget_cap': 'سقف الميزانية (ج.م)',
  'spent_budget': 'اللي اتصرف من الميزانية',
  'monthly_limit': 'تحديات الشهر',
  'eligible_limit': 'تحديات مؤهلة لمفتاح',
  'daily_limit': 'الحد اليومي',
  'radius_meters': 'نطاق الرادار (متر)',
  'cycle_start_day': 'يوم بداية الدورة',
  'challenge_ttl_hours': 'مهلة التحدي (ساعة)',
  'keys_per_order': 'مفاتيح كل أوردر',
  'extra_key_threshold': 'مفتاح إضافي عند مبلغ',
  'prize_validity_days': 'صلاحية الجائزة (يوم)',
  'reminder_hours': 'تذكير بعد (ساعة)',
  'second_reminder_days': 'تذكير تاني بعد (يوم)',
  'discount_amount': 'قيمة الخصم (ج.م)',
  'discount_after_days': 'الخصم بعد (يوم)',
  'min_cart_amount': 'أقل سلة للخصم (ج.م)',
  'key_cost': 'تكلفة الكوبون بالمفاتيح',
  'daily_cost_cap': 'سقف تكلفة اليوم (ج.م)',
  'min_discount': 'أقل خصم (ج.م)',
  'max_discount': 'أكبر خصم (ج.م)',
};

String _labelFor(String key) => _settingLabels[key] ?? key.replaceAll('_', ' ');

/// محرر إعدادات عام: يعرض مفاتيح الإعدادات الحقيقية من السيرفر ويحفظها.
Future<Map<String, dynamic>?> _editSettingsSheet(
  BuildContext context,
  String title,
  Map<String, dynamic> settings,
) {
  final editable = settings.entries
      .where((e) => e.value is bool || e.value is num || e.value is String)
      .where((e) => !e.key.contains('id') && !e.key.contains('at') && e.key != 'spent_budget')
      .take(14)
      .toList();
  if (editable.isEmpty) return Future.value(null);
  return showAdminEditSheet(
    context,
    title: title,
    fields: [
      for (final e in editable)
        if (e.value is bool ||
            ((e.value == 0 || e.value == 1) &&
                (e.key.contains('enabled') || e.key.contains('allow'))))
          AdminEditField(
            key: e.key,
            label: _labelFor(e.key),
            isSwitch: true,
            switchInitial: boolVal(e.value),
          )
        else
          AdminEditField(
            key: e.key,
            label: _labelFor(e.key),
            initial: '${e.value ?? ''}',
            isNumber: e.value is num,
          ),
    ],
  );
}

class RewardsAdminScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  const RewardsAdminScreen({super.key, required this.api, required this.user});

  @override
  State<RewardsAdminScreen> createState() => _RewardsAdminScreenState();
}

class _RewardsAdminScreenState extends State<RewardsAdminScreen> {
  Map<String, dynamic>? _overview;
  Map<String, dynamic>? _radar;
  Map<String, dynamic>? _cart;
  Map<String, dynamic>? _scratch;
  bool _loading = true;
  String? _error;
  String _tab = 'iftahha';
  String _query = '';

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
      final overview = await widget.api.fetchRewardsOverview();
      Map<String, dynamic>? radar;
      Map<String, dynamic>? cart;
      Map<String, dynamic>? scratch;
      try {
        radar = await widget.api.fetchRadar();
      } catch (_) {}
      try {
        cart = await widget.api.fetchAbandonedCart();
      } catch (_) {}
      try {
        scratch = await widget.api.fetchScratchCouponsAdmin();
      } catch (_) {}
      if (!mounted) return;
      setState(() {
        _overview = overview;
        _radar = radar;
        _cart = cart;
        _scratch = scratch;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  Future<void> _save(
    Future<void> Function() action,
    String success,
  ) async {
    try {
      await action();
      if (!mounted) return;
      showAdminSnack(context, success);
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _grantKeys() async {
    final search = await showAdminEditSheet(
      context,
      title: 'منح مفاتيح لعميل',
      saveLabel: 'ابحث عن العميل',
      fields: const [
        AdminEditField(key: 'q', label: 'اسم العميل أو رقمه'),
        AdminEditField(key: 'keys', label: 'عدد المفاتيح', initial: '10', isNumber: true),
        AdminEditField(key: 'note', label: 'ملحوظة (اختياري)'),
      ],
    );
    if (search == null || !mounted) return;
    try {
      final customers = await widget.api.searchRewardCustomers(strVal(search['q']));
      if (!mounted) return;
      if (customers.isEmpty) {
        showAdminSnack(context, 'مفيش عميل مطابق للبحث ده', isError: true);
        return;
      }
      final chosen = await showModalBottomSheet<Map<String, dynamic>>(
        context: context,
        backgroundColor: Colors.transparent,
        builder: (ctx) {
          final p = AdminPalette.of(ctx);
          return Container(
            decoration: BoxDecoration(
              color: p.surface,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
            ),
            padding: const EdgeInsets.all(18),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'اختار العميل',
                  style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900),
                ),
                const SizedBox(height: 12),
                Flexible(
                  child: ListView(
                    shrinkWrap: true,
                    children: [
                      for (final c in customers.take(12))
                        AdminRowCard(
                          title: strVal(c['full_name'], strVal(c['name'], 'عميل')),
                          subtitle:
                              '${strVal(c['phone'])} · مفاتيحه ${intVal(c['available_keys'] ?? c['keys_balance'])}',
                          icon: Icons.person_rounded,
                          onTap: () => Navigator.pop(ctx, c),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          );
        },
      );
      if (chosen == null || !mounted) return;
      final keys = intVal(search['keys']);
      final ok = await confirmAdminAction(
        context,
        title: 'منح $keys مفتاح',
        message:
            'هيتضاف $keys مفتاح «افتحها» لعميل ${strVal(chosen['full_name'], strVal(chosen['name']))}. متأكد؟',
        confirmLabel: 'امنح المفاتيح',
      );
      if (!ok || !mounted) return;
      await _save(() async {
        await widget.api.grantRewardKeys(
          customerId: strVal(chosen['id'] ?? chosen['customer_id']),
          keys: keys,
          note: strVal(search['note']),
        );
      }, 'اتمنحت المفاتيح للعميل');
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Widget _settingsCard({
    required String title,
    required String subtitle,
    required IconData icon,
    required Map<String, dynamic> settings,
    required Future<void> Function(Map<String, dynamic>) onSave,
  }) {
    final enabled = boolVal(settings['is_enabled'] ?? settings['enabled']);
    return AdminRowCard(
      title: title,
      subtitle: subtitle,
      icon: icon,
      badge: enabled ? 'مفعّل' : 'متوقف',
      badgeColor: enabled ? AdminPalette.emerald : AdminPalette.warning,
      onTap: () async {
        final result = await _editSettingsSheet(context, 'إعدادات $title', settings);
        if (result == null || !mounted) return;
        await _save(() => onSave(result), 'اتحفظت إعدادات $title');
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final analytics = asMap(_overview?['analytics']);
    final settings = asMap(_overview?['settings']);
    final boxes = asMapList(_overview?['boxes'])
        .where((b) => _query.isEmpty || strVal(b['name_ar'], strVal(b['name'])).contains(_query))
        .toList();
    final prizes = asMapList(_overview?['prizes'])
        .where((p) => _query.isEmpty || strVal(p['name_ar'], strVal(p['name'])).contains(_query))
        .toList();
    final campaigns = asMapList(_overview?['campaigns']);

    final children = <Widget>[
      const AdminPageHeader(
        title: 'مكافآت «افتحها»',
        subtitle: 'المفاتيح والصناديق والجوائز والرادار والسلة المتروكة',
        icon: Icons.card_giftcard_rounded,
      ),
      const SizedBox(height: 14),
    ];

    if (_loading) {
      children.add(const Padding(
        padding: EdgeInsets.symmetric(vertical: 60),
        child: Center(child: CircularProgressIndicator(color: AdminPalette.brandRed)),
      ));
    } else if (_error != null) {
      children.addAll([
        AdminEmptyNote(text: _error!),
        const SizedBox(height: 12),
        AdminPrimaryButton(label: 'حاول تاني', icon: Icons.refresh_rounded, onPressed: _load),
      ]);
    } else {
      children.addAll([
        AdminStatsGrid(cards: [
          AdminStatCard(
            label: 'مفاتيح اتمنحت',
            value: '${intVal(analytics['total_keys_awarded'])}',
            icon: Icons.key_rounded,
          ),
          AdminStatCard(
            label: 'مفاتيح مع العملاء',
            value: '${intVal(analytics['available_keys_outstanding'])}',
            icon: Icons.vpn_key_rounded,
            color: AdminPalette.brandAmber,
          ),
          AdminStatCard(
            label: 'صناديق اتفتحت',
            value: '${intVal(analytics['boxes_opened'])}',
            icon: Icons.inventory_2_rounded,
            color: AdminPalette.emerald,
          ),
          AdminStatCard(
            label: 'تكلفة الجوائز',
            value: formatMoney(analytics['actual_rewards_cost']),
            icon: Icons.payments_rounded,
            color: AdminPalette.orange,
          ),
        ]),
        const AdminSectionTitle(title: 'أنظمة المكافآت', icon: Icons.tune_rounded),
        AdminFilterChips(
          options: const [
            ('iftahha', 'افتحها'),
            ('radar', 'الرادار'),
            ('cart', 'السلة المتروكة'),
            ('scratch', 'كوبون الخدش'),
          ],
          selected: _tab,
          onSelected: (k) => setState(() => _tab = k),
        ),
        const SizedBox(height: 12),
      ]);

      if (_tab == 'iftahha') {
        children.addAll([
          _settingsCard(
            title: 'نظام «افتحها»',
            subtitle: 'المفاتيح والصناديق والجوائز — اضغط للتعديل والحفظ',
            icon: Icons.card_giftcard_rounded,
            settings: settings,
            onSave: (payload) async {
              await widget.api.updateRewardsSettings(payload);
            },
          ),
          AdminPrimaryButton(
            label: 'امنح مفاتيح لعميل',
            icon: Icons.key_rounded,
            onPressed: _grantKeys,
          ),
          const AdminSectionTitle(title: 'الصناديق والجوائز', icon: Icons.inventory_2_rounded),
          AdminSearchField(
            hint: 'ابحث عن صندوق أو جائزة',
            onChanged: (v) => setState(() => _query = v.trim()),
          ),
          const SizedBox(height: 12),
          if (boxes.isEmpty && prizes.isEmpty)
            const AdminEmptyNote(text: 'مفيش صناديق أو جوائز مطابقة')
          else ...[
            ...boxes.map((b) {
              final active = boolVal(b['is_active'] ?? true);
              return AdminRowCard(
                title: strVal(b['name_ar'], strVal(b['name'], 'صندوق')),
                subtitle:
                    'بيتفتح بـ${intVal(b['keys_required'] ?? b['key_cost'])} مفتاح · ${strVal(b['description_ar'])}',
                icon: Icons.inventory_2_rounded,
                badge: active ? 'شغال' : 'متوقف',
                badgeColor: active ? AdminPalette.emerald : AdminPalette.warning,
                onTap: () async {
                  final result = await showAdminEditSheet(
                    context,
                    title: 'تعديل الصندوق',
                    fields: [
                      AdminEditField(
                        key: 'name_ar',
                        label: 'اسم الصندوق',
                        initial: strVal(b['name_ar'], strVal(b['name'])),
                      ),
                      AdminEditField(
                        key: 'keys_required',
                        label: 'مفاتيح الفتح',
                        initial: '${intVal(b['keys_required'] ?? b['key_cost'])}',
                        isNumber: true,
                      ),
                      AdminEditField(
                        key: 'is_active',
                        label: 'الصندوق شغال',
                        isSwitch: true,
                        switchInitial: active,
                      ),
                    ],
                  );
                  if (result == null || !mounted) return;
                  await _save(() async {
                    await widget.api.updateRewardBox(strVal(b['id']), result);
                  }, 'اتحفظ تعديل الصندوق');
                },
              );
            }),
            ...prizes.map((p) {
              final active = boolVal(p['is_active'] ?? true);
              return AdminRowCard(
                title: strVal(p['name_ar'], strVal(p['name'], 'جائزة')),
                subtitle:
                    '${strVal(p['reward_type_label_ar'], strVal(p['reward_type']))} · ${formatMoney(p['value'] ?? p['discount_amount'])}',
                icon: Icons.emoji_events_rounded,
                badge: active ? 'شغالة' : 'متوقفة',
                badgeColor: active ? AdminPalette.emerald : AdminPalette.warning,
                onTap: () async {
                  final result = await showAdminEditSheet(
                    context,
                    title: 'تعديل الجائزة',
                    fields: [
                      AdminEditField(
                        key: 'name_ar',
                        label: 'اسم الجائزة',
                        initial: strVal(p['name_ar'], strVal(p['name'])),
                      ),
                      AdminEditField(
                        key: 'is_active',
                        label: 'الجائزة شغالة',
                        isSwitch: true,
                        switchInitial: active,
                      ),
                    ],
                  );
                  if (result == null || !mounted) return;
                  await _save(() async {
                    await widget.api.updateRewardPrize(strVal(p['id']), result);
                  }, 'اتحفظ تعديل الجائزة');
                },
              );
            }),
          ],
          if (campaigns.isNotEmpty) ...[
            const AdminSectionTitle(title: 'الحملات', icon: Icons.campaign_rounded),
            ...campaigns.map((c) {
              final active = boolVal(c['is_active'] ?? true);
              return AdminRowCard(
                title: strVal(c['name_ar'], strVal(c['name'], 'حملة')),
                subtitle: strVal(c['description_ar']),
                icon: Icons.campaign_rounded,
                badge: active ? 'شغالة' : 'متوقفة',
                badgeColor: active ? AdminPalette.emerald : AdminPalette.warning,
                onTap: () async {
                  final result = await showAdminEditSheet(
                    context,
                    title: 'تعديل الحملة',
                    fields: [
                      AdminEditField(
                        key: 'name_ar',
                        label: 'اسم الحملة',
                        initial: strVal(c['name_ar'], strVal(c['name'])),
                      ),
                      AdminEditField(
                        key: 'is_active',
                        label: 'الحملة شغالة',
                        isSwitch: true,
                        switchInitial: active,
                      ),
                    ],
                  );
                  if (result == null || !mounted) return;
                  await _save(() async {
                    await widget.api.updateRewardCampaign(strVal(c['id']), result);
                  }, 'اتحفظ تعديل الحملة');
                },
              );
            }),
          ],
        ]);
      } else if (_tab == 'radar') {
        final radarSettings = asMap(_radar?['settings']);
        final radarStats = asMap(_radar?['stats']);
        children.addAll([
          _settingsCard(
            title: 'رادار اطلبها – تحدي المفتاح',
            subtitle: 'التحديات والمفاتيح والنطاق — اضغط للتعديل والحفظ',
            icon: Icons.radar_rounded,
            settings: radarSettings,
            onSave: (payload) async {
              await widget.api.updateRadarSettings(payload);
            },
          ),
          AdminStatsGrid(cards: [
            AdminStatCard(
              label: 'تحديات الشهر',
              value: '${intVal(radarSettings['monthly_limit'])}',
              icon: Icons.flag_rounded,
            ),
            AdminStatCard(
              label: 'مؤهلة لمفتاح',
              value: '${intVal(radarSettings['eligible_limit'])}',
              icon: Icons.key_rounded,
              color: AdminPalette.brandAmber,
            ),
            AdminStatCard(
              label: 'نطاق الرادار',
              value: '${intVal(radarSettings['radius_meters'])} م',
              icon: Icons.radar_rounded,
              color: AdminPalette.emerald,
            ),
            AdminStatCard(
              label: 'مشاركات مسجلة',
              value: '${intVal(radarStats['participations'] ?? radarStats['total'])}',
              icon: Icons.people_rounded,
              color: AdminPalette.orange,
            ),
          ]),
        ]);
      } else if (_tab == 'cart') {
        final cartSettings = asMap(_cart?['settings']);
        children.add(
          _settingsCard(
            title: 'السلة المتروكة',
            subtitle: 'التذكير والخصم بعد الترك — اضغط للتعديل والحفظ',
            icon: Icons.shopping_cart_checkout_rounded,
            settings: cartSettings,
            onSave: (payload) async {
              await widget.api.updateAbandonedCartSettings(payload);
            },
          ),
        );
      } else {
        final scratchSettings = asMap(_scratch?['settings']);
        children.add(
          _settingsCard(
            title: 'كوبون الخدش بالمفاتيح',
            subtitle: 'تكلفة الكوبون والخصم والحدود — اضغط للتعديل والحفظ',
            icon: Icons.confirmation_number_rounded,
            settings: scratchSettings,
            onSave: (payload) async {
              await widget.api.updateScratchCouponSettings(payload);
            },
          ),
        );
      }
    }

    return RefreshIndicator(
      color: AdminPalette.brandRed,
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 28),
        children: [
          for (var i = 0; i < children.length; i++)
            StaggeredEntrance(index: i, child: children[i]),
        ],
      ),
    );
  }
}
