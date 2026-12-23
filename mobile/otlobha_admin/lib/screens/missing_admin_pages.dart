import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_page_kit.dart';
import '../widgets/admin_ui.dart';

/// الصفحات اللي كانت في إدارة الويب بس وبقت في التطبيق:
/// الوردية اليومية، واتساب، واجهة العميل (بنرات وأقسام)، دعم الصنايعية.
/// كلها تعديل وحفظ من التطبيق نفسه، بألوان المنصة وليلي/نهاري.

Widget _pageShell({
  required Future<void> Function() onRefresh,
  required List<Widget> children,
}) {
  return RefreshIndicator(
    color: AdminPalette.brandRed,
    onRefresh: onRefresh,
    child: ListView(
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 28),
      children: [
        for (var i = 0; i < children.length; i++)
          StaggeredEntrance(index: i, child: children[i]),
      ],
    ),
  );
}

Widget _loadingOrError(bool loading, String? error, VoidCallback retry) {
  if (loading) {
    return const Padding(
      padding: EdgeInsets.symmetric(vertical: 60),
      child: Center(child: CircularProgressIndicator(color: AdminPalette.brandRed)),
    );
  }
  return Column(
    children: [
      AdminEmptyNote(text: error ?? 'حصلت مشكلة في التحميل'),
      const SizedBox(height: 12),
      AdminPrimaryButton(label: 'حاول تاني', icon: Icons.refresh_rounded, onPressed: retry),
    ],
  );
}

// ============================================================
// الوردية اليومية
// ============================================================
class DailyShiftScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  const DailyShiftScreen({super.key, required this.api, required this.user});

  @override
  State<DailyShiftScreen> createState() => _DailyShiftScreenState();
}

class _DailyShiftScreenState extends State<DailyShiftScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  String? _error;
  String _tab = 'captains';
  String _query = '';
  String _settlingId = '';
  DateTime _from = DateTime.now().subtract(const Duration(hours: 24));
  DateTime _to = DateTime.now();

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
      final data = await widget.api.fetchDailyShift(from: _from, to: _to);
      if (!mounted) return;
      setState(() {
        _data = data;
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

  Future<void> _pickPeriod() async {
    final range = await showDateRangePicker(
      context: context,
      firstDate: DateTime(2024),
      lastDate: DateTime.now().add(const Duration(days: 1)),
      initialDateRange: DateTimeRange(start: _from, end: _to),
      helpText: 'فترة الوردية',
      saveText: 'اعرض',
    );
    if (range == null) return;
    setState(() {
      _from = range.start;
      _to = DateTime(range.end.year, range.end.month, range.end.day, 23, 59, 59);
    });
    await _load();
  }

  Future<void> _settle(String partyType, Map<String, dynamic> row) async {
    final name = strVal(row['name'], '—');
    final ok = await confirmAdminAction(
      context,
      title: 'تسوية $name',
      message:
          'هتتسوى ورديته في الفترة دي وتتصفر، وتتسجل في سجل العمليات ويوصله إشعار بالتسوية. متأكد؟',
      confirmLabel: 'سوّي الوردية',
    );
    if (!ok || !mounted) return;
    setState(() => _settlingId = strVal(row['id']));
    try {
      await widget.api.settleDailyShift(
        partyType: partyType,
        partyId: strVal(row['id']),
        from: _from,
        to: _to,
      );
      if (!mounted) return;
      showAdminSnack(context, 'تمت تسوية $name واتصفرت ورديته');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _settlingId = '');
    }
  }

  Future<void> _call(String phone) async {
    final uri = Uri.parse('tel:$phone');
    if (!await launchUrl(uri) && mounted) {
      showAdminSnack(context, 'تعذر فتح الاتصال', isError: true);
    }
  }

  Future<void> _whatsapp(String phone, String message) async {
    var digits = phone.replaceAll(RegExp(r'\D'), '');
    if (digits.startsWith('00')) digits = digits.substring(2);
    if (digits.startsWith('0')) digits = '20${digits.substring(1)}';
    final uri = Uri.parse('https://wa.me/$digits?text=${Uri.encodeComponent(message)}');
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication) && mounted) {
      showAdminSnack(context, 'تعذر فتح واتساب', isError: true);
    }
  }

  String _partyMessage(String partyType, Map<String, dynamic> row) {
    final name = strVal(row['name']);
    if (partyType == 'captain') {
      return 'أهلًا $name، معاك إدارة اطلبها. من فضلك توجّه إلى مقر إدارة اطلبها لتسوية الوردية اليومية. الكاش اللي معاك من الوردية ${formatMoney(row['cash_amount'])} من ${intVal(row['orders_count'])} أوردر. شكرًا ليك.';
    }
    if (partyType == 'service_provider') {
      final net = row['net_amount'] ?? (numVal(row['gross_amount']) - numVal(row['commission_amount']));
      return 'أهلًا $name، معاك إدارة اطلبها. حساب ورديتك: اشتغلت ${intVal(row['orders_count'])} شغلانة بإجمالي ${formatMoney(row['gross_amount'])}، عمولة المنصة ${formatMoney(row['commission_amount'])}، وصافيك ${formatMoney(net)}. من فضلك توجّه إلى مقر إدارة اطلبها لتسوية الوردية. شكرًا ليك.';
    }
    final due = numVal(row['cash_amount']) + numVal(row['network_amount']);
    return 'أهلًا $name، معاك إدارة اطلبها. ليك عند إدارة اطلبها ${formatMoney(due)} عن وردية النهاردة (${intVal(row['orders_count'])} طلب، بعد خصم عمولة المنصة ${formatMoney(row['commission_amount'])}). هيتم إرسالهم ليك عبر الشبكة (فودافون كاش / إنستاباي) أو كاش مع أحد مندوبينا. شكرًا لشراكتك مع اطلبها.';
  }

  String _partyTypeLabel(String partyType) => switch (partyType) {
        'captain' => 'كابتن',
        'merchant' => 'تاجر',
        'service_provider' => 'صنايعي',
        _ => partyType,
      };

  /// كل معلومة في خانة لوحدها بتسمية تقول ليا كام وعليه كام،
  /// بدل سطر الأرقام الداخل في بعضه (طلب أنس).
  List<AdminInfoTile> _shiftTiles(String partyType, Map<String, dynamic> row) {
    final count = intVal(row['orders_count']);
    if (partyType == 'captain') {
      return [
        AdminInfoTile(
          label: 'الأوردرات',
          value: '$count أوردر',
          icon: Icons.receipt_rounded,
        ),
        AdminInfoTile(
          label: 'إجمالي الأوردرات',
          value: formatMoney(row['gross_amount']),
          icon: Icons.payments_rounded,
          color: AdminPalette.orange,
        ),
        AdminInfoTile(
          label: 'عمولة المنصة (ليا)',
          value: formatMoney(row['commission_amount']),
          icon: Icons.percent_rounded,
          color: AdminPalette.emerald,
        ),
        AdminInfoTile(
          label: 'كاش معاه يسلّمه',
          value: formatMoney(row['cash_amount']),
          icon: Icons.account_balance_wallet_rounded,
          color: AdminPalette.danger,
        ),
        AdminInfoTile(
          label: 'مدفوع شبكة',
          value: formatMoney(row['network_amount']),
          icon: Icons.credit_card_rounded,
          color: AdminPalette.emeraldDeep,
        ),
      ];
    }
    if (partyType == 'service_provider') {
      final net = row['net_amount'] ??
          (numVal(row['gross_amount']) - numVal(row['commission_amount']));
      return [
        AdminInfoTile(
          label: 'الشغلانات',
          value: '$count شغلانة',
          icon: Icons.handyman_rounded,
        ),
        AdminInfoTile(
          label: 'إجمالي شغله',
          value: formatMoney(row['gross_amount']),
          icon: Icons.payments_rounded,
          color: AdminPalette.orange,
        ),
        AdminInfoTile(
          label: 'عمولة المنصة (عليه)',
          value: formatMoney(row['commission_amount']),
          icon: Icons.percent_rounded,
          color: AdminPalette.danger,
        ),
        AdminInfoTile(
          label: 'صافي ليه',
          value: formatMoney(net),
          icon: Icons.savings_rounded,
          color: AdminPalette.emerald,
        ),
        if (numVal(row['cargo_gross_amount']) > 0)
          AdminInfoTile(
            label: 'منها أجرة نقل',
            value: formatMoney(row['cargo_gross_amount']),
            icon: Icons.local_shipping_rounded,
            color: AdminPalette.emeraldDeep,
          ),
      ];
    }
    final due = numVal(row['cash_amount']) + numVal(row['network_amount']);
    return [
      AdminInfoTile(
        label: 'الطلبات',
        value: '$count طلب',
        icon: Icons.receipt_rounded,
      ),
      AdminInfoTile(
        label: 'إجمالي المبيعات',
        value: formatMoney(row['gross_amount']),
        icon: Icons.payments_rounded,
        color: AdminPalette.orange,
      ),
      AdminInfoTile(
        label: 'عمولة المنصة (ليا)',
        value: formatMoney(row['commission_amount']),
        icon: Icons.percent_rounded,
        color: AdminPalette.emerald,
      ),
      AdminInfoTile(
        label: 'ليه كاش',
        value: formatMoney(row['cash_amount']),
        icon: Icons.account_balance_wallet_rounded,
        color: AdminPalette.danger,
      ),
      AdminInfoTile(
        label: 'ليه شبكة',
        value: formatMoney(row['network_amount']),
        icon: Icons.credit_card_rounded,
        color: AdminPalette.emeraldDeep,
      ),
      AdminInfoTile(
        label: 'صافي ليه',
        value: formatMoney(due),
        icon: Icons.savings_rounded,
        color: AdminPalette.brandRed,
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final totals = asMap(_data?['totals']);
    final partyType = switch (_tab) {
      'merchants' => 'merchant',
      'providers' => 'service_provider',
      _ => 'captain',
    };
    final rows = asMapList(_data?[switch (_tab) {
      'merchants' => 'merchants',
      'providers' => 'service_providers',
      'operations' => 'operations',
      _ => 'captains',
    }])
        .where((r) =>
            _query.isEmpty ||
            strVal(r['name']).contains(_query) ||
            strVal(r['party_name']).contains(_query) ||
            strVal(r['phone']).contains(_query))
        .toList();

    return _pageShell(
      onRefresh: _load,
      children: [
        AdminPageHeader(
          title: 'الوردية اليومية',
          subtitle: 'حساب الكباتن والتجار والصنايعية وتسويتهم من التطبيق',
          icon: Icons.schedule_rounded,
          actions: [
            IconButton(
              tooltip: 'فترة الوردية',
              icon: const Icon(Icons.date_range_rounded, color: Colors.white),
              onPressed: _pickPeriod,
            ),
          ],
        ),
        const SizedBox(height: 14),
        if (_loading || _data == null)
          _loadingOrError(_loading, _error, _load)
        else ...[
          AdminStatsGrid(cards: [
            AdminStatCard(
              label: 'طلبات الوردية',
              value: '${intVal(totals['orders_count'])}',
              icon: Icons.receipt_rounded,
            ),
            AdminStatCard(
              label: 'إجمالي الوردية',
              value: formatMoney(totals['gross_amount']),
              icon: Icons.payments_rounded,
              color: AdminPalette.brandAmber,
            ),
            AdminStatCard(
              label: 'عمولة المنصة',
              value: formatMoney(totals['commission_amount']),
              icon: Icons.percent_rounded,
              color: AdminPalette.emerald,
            ),
            AdminStatCard(
              label: 'كاش الوردية',
              value: formatMoney(totals['cash_amount']),
              icon: Icons.account_balance_wallet_rounded,
              color: AdminPalette.orange,
            ),
          ]),
          const AdminSectionTitle(title: 'جداول الوردية', icon: Icons.table_chart_rounded),
          AdminFilterChips(
            options: const [
              ('captains', 'الكباتن'),
              ('merchants', 'التجار'),
              ('providers', 'الصنايعية'),
              ('operations', 'سجل العمليات'),
            ],
            selected: _tab,
            onSelected: (k) => setState(() => _tab = k),
          ),
          const SizedBox(height: 12),
          AdminSearchField(
            hint: 'ابحث بالاسم أو رقم الموبايل',
            onChanged: (v) => setState(() => _query = v.trim()),
          ),
          const SizedBox(height: 12),
          if (rows.isEmpty)
            const AdminEmptyNote(text: 'مفيش حد في الجدول ده في الفترة دي')
          else if (_tab == 'operations')
            ...rows.map((op) => AdminRowCard(
                  title: strVal(op['party_name'], 'عملية تسوية'),
                  subtitle: _partyTypeLabel(strVal(op['party_type'])),
                  icon: Icons.fact_check_rounded,
                  badge: 'اتسوت',
                  tiles: [
                    AdminInfoTile(
                      label: 'الأوردرات',
                      value: '${intVal(op['orders_count'])} أوردر',
                      icon: Icons.receipt_rounded,
                    ),
                    AdminInfoTile(
                      label: 'الإجمالي',
                      value: formatMoney(op['gross_amount']),
                      icon: Icons.payments_rounded,
                      color: AdminPalette.orange,
                    ),
                    AdminInfoTile(
                      label: 'عمولة المنصة',
                      value: formatMoney(op['commission_amount']),
                      icon: Icons.percent_rounded,
                      color: AdminPalette.emerald,
                    ),
                    AdminInfoTile(
                      label: 'الكاش',
                      value: formatMoney(op['cash_amount']),
                      icon: Icons.account_balance_wallet_rounded,
                      color: AdminPalette.danger,
                    ),
                    AdminInfoTile(
                      label: 'الشبكة',
                      value: formatMoney(op['network_amount']),
                      icon: Icons.credit_card_rounded,
                      color: AdminPalette.emeraldDeep,
                    ),
                    AdminInfoTile(
                      label: 'اتسوت إمتى',
                      value: formatShortTimestamp(op['created_at']),
                      icon: Icons.schedule_rounded,
                      color: AdminPalette.brandRed,
                    ),
                  ],
                ))
          else
            ...rows.map((row) {
              final phone = strVal(row['phone']);
              final settling = _settlingId == strVal(row['id']);
              return AdminRowCard(
                title: strVal(row['name'], '—'),
                subtitle: phone,
                icon: partyType == 'captain'
                    ? Icons.two_wheeler_rounded
                    : partyType == 'service_provider'
                        ? Icons.handyman_rounded
                        : Icons.storefront_rounded,
                tiles: _shiftTiles(partyType, row),
                footer: Row(
                  children: [
                    if (phone.isNotEmpty) ...[
                      IconButton.outlined(
                        tooltip: 'اتصال',
                        icon: const Icon(Icons.call_rounded, color: AdminPalette.emerald, size: 20),
                        onPressed: () => _call(phone),
                      ),
                      const SizedBox(width: 8),
                      IconButton.outlined(
                        tooltip: 'واتساب بالحساب',
                        icon: const Icon(Icons.chat_rounded, color: AdminPalette.emerald, size: 20),
                        onPressed: () => _whatsapp(phone, _partyMessage(partyType, row)),
                      ),
                      const SizedBox(width: 8),
                    ],
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: settling ? null : () => _settle(partyType, row),
                        style: FilledButton.styleFrom(
                          backgroundColor: AdminPalette.brandRed,
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 11),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        icon: const Icon(Icons.fact_check_rounded, size: 18),
                        label: Text(
                          settling ? 'بيسوي…' : 'تسوية الوردية',
                          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 13),
                        ),
                      ),
                    ),
                  ],
                ),
              );
            }),
        ],
      ],
    );
  }
}

// ============================================================
// واتساب
// ============================================================
class WhatsappAdminScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  const WhatsappAdminScreen({super.key, required this.api, required this.user});

  @override
  State<WhatsappAdminScreen> createState() => _WhatsappAdminScreenState();
}

class _WhatsappAdminScreenState extends State<WhatsappAdminScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  bool _busy = false;
  String? _error;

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
      final data = await widget.api.fetchWhatsappStatus();
      if (!mounted) return;
      setState(() {
        _data = data;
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

  Future<void> _run(Future<void> Function() action, String success) async {
    setState(() => _busy = true);
    try {
      await action();
      if (!mounted) return;
      showAdminSnack(context, success);
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _editSettings(Map<String, dynamic> settings) async {
    final result = await showAdminEditSheet(
      context,
      title: 'إعدادات واتساب',
      fields: [
        AdminEditField(
          key: 'is_enabled',
          label: 'واتساب مفعّل',
          isSwitch: true,
          switchInitial: boolVal(settings['is_enabled']),
        ),
        AdminEditField(
          key: 'sender_phone',
          label: 'رقم الإرسال',
          initial: strVal(settings['sender_phone']),
        ),
        AdminEditField(
          key: 'notify_merchants',
          label: 'إشعار التجار',
          isSwitch: true,
          switchInitial: boolVal(settings['notify_merchants']),
        ),
        AdminEditField(
          key: 'notify_captains',
          label: 'إشعار الكباتن',
          isSwitch: true,
          switchInitial: boolVal(settings['notify_captains']),
        ),
        AdminEditField(
          key: 'notify_service_providers',
          label: 'إشعار الصنايعية',
          isSwitch: true,
          switchInitial: boolVal(settings['notify_service_providers']),
        ),
        AdminEditField(
          key: 'broadcast_unassigned_captains',
          label: 'بث الطلب غير المسند للكباتن',
          isSwitch: true,
          switchInitial: boolVal(settings['broadcast_unassigned_captains']),
        ),
      ],
    );
    if (result == null || !mounted) return;
    await _run(() async {
      await widget.api.updateWhatsappSettings(result);
    }, 'اتحفظت إعدادات واتساب');
  }

  Future<void> _testMessage() async {
    final result = await showAdminEditSheet(
      context,
      title: 'رسالة اختبار واتساب',
      saveLabel: 'ابعت الاختبار',
      fields: const [
        AdminEditField(key: 'phone', label: 'رقم الموبايل'),
        AdminEditField(key: 'message', label: 'نص الرسالة', initial: 'رسالة اختبار من إدارة اطلبها'),
      ],
    );
    if (result == null || !mounted) return;
    await _run(() async {
      await widget.api.testWhatsapp(strVal(result['phone']), strVal(result['message']));
    }, 'اتبعتت رسالة الاختبار');
  }

  @override
  Widget build(BuildContext context) {
    final settings = asMap(_data?['settings']);
    final connection = asMap(_data?['connection']);
    final stats = asMap(_data?['stats']);
    final logs = asMapList(_data?['logs']);
    final status = strVal(connection['status'], 'غير معروف');
    final connected = status == 'connected' || status == 'open';

    return _pageShell(
      onRefresh: _load,
      children: [
        const AdminPageHeader(
          title: 'إشعارات واتساب',
          subtitle: 'حالة الاتصال والإعدادات وسجل الرسائل من التطبيق',
          icon: Icons.chat_rounded,
        ),
        const SizedBox(height: 14),
        if (_loading || _data == null)
          _loadingOrError(_loading, _error, _load)
        else ...[
          AdminStatsGrid(cards: [
            AdminStatCard(
              label: 'حالة الاتصال',
              value: connected ? 'متصل' : status,
              icon: connected ? Icons.link_rounded : Icons.link_off_rounded,
              color: connected ? AdminPalette.emerald : AdminPalette.danger,
            ),
            AdminStatCard(
              label: 'رسائل اتبعتت',
              value: '${intVal(stats['sent_count'])}',
              icon: Icons.send_rounded,
              color: AdminPalette.emerald,
            ),
            AdminStatCard(
              label: 'رسائل فشلت',
              value: '${intVal(stats['failed_count'])}',
              icon: Icons.error_outline_rounded,
              color: AdminPalette.danger,
            ),
            AdminStatCard(
              label: 'إجمالي الرسائل',
              value: '${intVal(stats['total'])}',
              icon: Icons.forum_rounded,
              color: AdminPalette.brandAmber,
            ),
          ]),
          const AdminSectionTitle(title: 'التحكم', icon: Icons.tune_rounded),
          AdminRowCard(
            title: boolVal(settings['is_enabled']) ? 'واتساب مفعّل' : 'واتساب متوقف',
            subtitle:
                'رقم الإرسال: ${strVal(settings['sender_phone'], 'مش متسجل')}${strVal(connection['connected_phone']).isEmpty ? '' : ' · المتصل: ${strVal(connection['connected_phone'])}'}${strVal(connection['error']).isEmpty ? '' : '\n${strVal(connection['error'])}'}',
            icon: Icons.settings_rounded,
            badge: boolVal(settings['is_enabled']) ? 'مفعّل' : 'متوقف',
            badgeColor: boolVal(settings['is_enabled']) ? AdminPalette.emerald : AdminPalette.danger,
            onTap: () => _editSettings(settings),
          ),
          Row(
            children: [
              Expanded(
                child: AdminPrimaryButton(
                  label: connected ? 'افصل الاتصال' : 'وصّل واتساب',
                  icon: connected ? Icons.link_off_rounded : Icons.qr_code_2_rounded,
                  busy: _busy,
                  onPressed: () => _run(
                    () async {
                      if (connected) {
                        await widget.api.disconnectWhatsapp();
                      } else {
                        await widget.api.connectWhatsapp();
                      }
                    },
                    connected ? 'اتفصل واتساب' : 'بدأ الاتصال، امسح الكود من الويب لو ظهر',
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _busy ? null : _testMessage,
                  icon: const Icon(Icons.send_rounded, size: 19),
                  label: const Text('رسالة اختبار', style: TextStyle(fontWeight: FontWeight.w900)),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AdminPalette.brandRed,
                    side: const BorderSide(color: AdminPalette.brandRed),
                    padding: const EdgeInsets.symmetric(vertical: 15),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  ),
                ),
              ),
            ],
          ),
          AdminSectionTitle(
            title: 'سجل الرسائل',
            icon: Icons.history_rounded,
            trailing: TextButton(
              onPressed: _busy || logs.isEmpty
                  ? null
                  : () async {
                      final ok = await confirmAdminAction(
                        context,
                        title: 'مسح سجل واتساب',
                        message: 'هيتمسح سجل رسائل واتساب كله. متأكد؟',
                        confirmLabel: 'امسح السجل',
                        danger: true,
                      );
                      if (!ok || !mounted) return;
                      await _run(() async {
                        await widget.api.clearWhatsappLogs();
                      }, 'اتمسح سجل واتساب');
                    },
              child: const Text('مسح السجل', style: TextStyle(fontWeight: FontWeight.w800)),
            ),
          ),
          if (logs.isEmpty)
            const AdminEmptyNote(text: 'مفيش رسائل واتساب مسجلة لسه')
          else
            ...logs.take(40).map((log) {
              final st = strVal(log['status']);
              final failed = st == 'failed';
              return AdminRowCard(
                title: strVal(log['recipient_phone'], strVal(log['phone'], 'رقم غير معروف')),
                subtitle:
                    '${strVal(log['message'], strVal(log['body']))}\n${formatShortTimestamp(log['created_at'])}${strVal(log['error']).isEmpty ? '' : ' · ${strVal(log['error'])}'}',
                icon: failed ? Icons.error_outline_rounded : Icons.check_circle_outline_rounded,
                badge: st == 'sent' ? 'اتبعتت' : failed ? 'فشلت' : st,
                badgeColor: failed ? AdminPalette.danger : AdminPalette.emerald,
                trailing: failed
                    ? IconButton(
                        tooltip: 'إعادة محاولة',
                        visualDensity: VisualDensity.compact,
                        icon: const Icon(Icons.replay_rounded, color: AdminPalette.brandRed),
                        onPressed: _busy
                            ? null
                            : () => _run(() async {
                                  await widget.api.retryWhatsappLog(strVal(log['id']));
                                }, 'اتعادت محاولة الإرسال'),
                      )
                    : null,
              );
            }),
        ],
      ],
    );
  }
}

// ============================================================
// واجهة العميل: البنرات والأقسام الرئيسية
// ============================================================
class StorefrontAdminScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  const StorefrontAdminScreen({super.key, required this.api, required this.user});

  @override
  State<StorefrontAdminScreen> createState() => _StorefrontAdminScreenState();
}

class _StorefrontAdminScreenState extends State<StorefrontAdminScreen> {
  List<Map<String, dynamic>> _banners = [];
  List<Map<String, dynamic>> _categories = [];
  bool _loading = true;
  String? _error;
  String _tab = 'banners';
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
      final banners = await widget.api.fetchStorefrontBanners();
      List<Map<String, dynamic>> categories = [];
      try {
        categories = await widget.api.fetchMainCategories();
      } catch (_) {}
      if (!mounted) return;
      setState(() {
        _banners = banners;
        _categories = categories;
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

  Future<void> _editBanner(Map<String, dynamic>? banner) async {
    final isNew = banner == null;
    final result = await showAdminEditSheet(
      context,
      title: isNew ? 'بانر جديد' : 'تعديل البانر',
      saveLabel: isNew ? 'ضيف البانر' : 'حفظ التعديل',
      fields: [
        AdminEditField(key: 'title_ar', label: 'عنوان البانر', initial: strVal(banner?['title_ar'])),
        AdminEditField(key: 'subtitle_ar', label: 'الوصف', initial: strVal(banner?['subtitle_ar'])),
        AdminEditField(key: 'badge_ar', label: 'الشارة', initial: strVal(banner?['badge_ar'])),
        AdminEditField(key: 'cta_label', label: 'نص الزرار', initial: strVal(banner?['cta_label'])),
        AdminEditField(
          key: 'target_filter',
          label: 'بيفتح إيه (offers / service:...)',
          initial: strVal(banner?['target_filter'], 'offers'),
        ),
        AdminEditField(key: 'image_url', label: 'رابط الصورة', initial: strVal(banner?['image_url'])),
        AdminEditField(
          key: 'sort_order',
          label: 'الترتيب',
          initial: '${intVal(banner?['sort_order'])}',
          isNumber: true,
        ),
        AdminEditField(
          key: 'is_active',
          label: 'ظاهر للعميل',
          isSwitch: true,
          switchInitial: banner == null || boolVal(banner['is_active']),
        ),
      ],
    );
    if (result == null || !mounted) return;
    try {
      if (isNew) {
        await widget.api.createStorefrontBanner(result);
        if (mounted) showAdminSnack(context, 'اتضاف البانر');
      } else {
        await widget.api.updateStorefrontBanner(strVal(banner['id']), result);
        if (mounted) showAdminSnack(context, 'اتحفظ تعديل البانر');
      }
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _deleteBanner(Map<String, dynamic> banner) async {
    final ok = await confirmAdminAction(
      context,
      title: 'مسح البانر',
      message: 'هيتمسح بانر «${strVal(banner['title_ar'])}» نهائيًا. متأكد؟',
      confirmLabel: 'امسح البانر',
      danger: true,
    );
    if (!ok || !mounted) return;
    try {
      await widget.api.deleteStorefrontBanner(strVal(banner['id']));
      if (mounted) showAdminSnack(context, 'اتمسح البانر');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final banners = _banners
        .where((b) => _query.isEmpty || strVal(b['title_ar']).contains(_query))
        .toList();
    final categories = _categories
        .where((c) =>
            _query.isEmpty ||
            strVal(c['name_ar'], strVal(c['name'])).contains(_query))
        .toList();

    return _pageShell(
      onRefresh: _load,
      children: [
        const AdminPageHeader(
          title: 'واجهة العميل',
          subtitle: 'البنرات والأقسام الرئيسية زي ما العميل بيشوفها',
          icon: Icons.storefront_rounded,
        ),
        const SizedBox(height: 14),
        if (_loading)
          _loadingOrError(true, null, _load)
        else if (_error != null)
          _loadingOrError(false, _error, _load)
        else ...[
          AdminStatsGrid(cards: [
            AdminStatCard(
              label: 'بنرات ظاهرة',
              value: '${_banners.where((b) => boolVal(b['is_active'])).length}',
              icon: Icons.view_carousel_rounded,
            ),
            AdminStatCard(
              label: 'كل البنرات',
              value: '${_banners.length}',
              icon: Icons.image_rounded,
              color: AdminPalette.brandAmber,
            ),
            AdminStatCard(
              label: 'الأقسام الرئيسية',
              value: '${_categories.length}',
              icon: Icons.grid_view_rounded,
              color: AdminPalette.emerald,
            ),
            AdminStatCard(
              label: 'بنرات مخفية',
              value: '${_banners.where((b) => !boolVal(b['is_active'])).length}',
              icon: Icons.visibility_off_rounded,
              color: AdminPalette.orange,
            ),
          ]),
          const AdminSectionTitle(title: 'التحكم في الواجهة', icon: Icons.tune_rounded),
          AdminFilterChips(
            options: const [('banners', 'البنرات'), ('categories', 'الأقسام الرئيسية')],
            selected: _tab,
            onSelected: (k) => setState(() => _tab = k),
          ),
          const SizedBox(height: 12),
          AdminSearchField(
            hint: _tab == 'banners' ? 'ابحث عن بانر' : 'ابحث عن قسم',
            onChanged: (v) => setState(() => _query = v.trim()),
          ),
          const SizedBox(height: 12),
          if (_tab == 'banners') ...[
            AdminPrimaryButton(
              label: 'ضيف بانر جديد',
              icon: Icons.add_photo_alternate_rounded,
              onPressed: () => _editBanner(null),
            ),
            const SizedBox(height: 12),
            if (banners.isEmpty)
              const AdminEmptyNote(text: 'مفيش بنرات مطابقة')
            else
              ...banners.map((b) => AdminRowCard(
                    title: strVal(b['title_ar'], 'بانر'),
                    subtitle:
                        '${strVal(b['subtitle_ar'])}\nبيفتح: ${strVal(b['target_filter'], 'offers')} · ترتيب ${intVal(b['sort_order'])}',
                    icon: Icons.image_rounded,
                    badge: boolVal(b['is_active']) ? 'ظاهر' : 'مخفي',
                    badgeColor:
                        boolVal(b['is_active']) ? AdminPalette.emerald : AdminPalette.warning,
                    onTap: () => _editBanner(b),
                    trailing: IconButton(
                      tooltip: 'مسح البانر',
                      visualDensity: VisualDensity.compact,
                      icon: const Icon(Icons.delete_outline_rounded, color: AdminPalette.danger),
                      onPressed: () => _deleteBanner(b),
                    ),
                  )),
          ] else if (categories.isEmpty)
            const AdminEmptyNote(text: 'مفيش أقسام رئيسية ظاهرة')
          else
            ...categories.map((c) => AdminRowCard(
                  title: strVal(c['name_ar'], strVal(c['name'], 'قسم')),
                  subtitle:
                      '${strVal(c['description_ar'], strVal(c['subtitle_ar']))}${c['merchants_count'] == null ? '' : '\n${intVal(c['merchants_count'])} متجر'}',
                  icon: Icons.grid_view_rounded,
                  badge: boolVal(c['is_active'] ?? true) ? 'ظاهر' : 'مخفي',
                  badgeColor: AdminPalette.emerald,
                )),
        ],
      ],
    );
  }
}

// ============================================================
// دعم الصنايعية
// ============================================================
class CraftsmanSupportScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  const CraftsmanSupportScreen({super.key, required this.api, required this.user});

  @override
  State<CraftsmanSupportScreen> createState() => _CraftsmanSupportScreenState();
}

class _CraftsmanSupportScreenState extends State<CraftsmanSupportScreen> {
  List<Map<String, dynamic>> _threads = [];
  bool _loading = true;
  String? _error;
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
      final threads = await widget.api.fetchProviderSupportThreads();
      if (!mounted) return;
      setState(() {
        _threads = threads;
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

  @override
  Widget build(BuildContext context) {
    final threads = _threads
        .where((t) =>
            _query.isEmpty ||
            strVal(t['display_name_ar'], strVal(t['full_name'])).contains(_query) ||
            strVal(t['phone']).contains(_query))
        .toList();
    final unread = _threads.fold<int>(0, (sum, t) => sum + intVal(t['unread_count']));

    return _pageShell(
      onRefresh: _load,
      children: [
        const AdminPageHeader(
          title: 'دعم الصنايعية',
          subtitle: 'محادثات مقدمي الخدمة مع الإدارة والرد عليهم من التطبيق',
          icon: Icons.handyman_rounded,
        ),
        const SizedBox(height: 14),
        if (_loading)
          _loadingOrError(true, null, _load)
        else if (_error != null)
          _loadingOrError(false, _error, _load)
        else ...[
          AdminStatsGrid(cards: [
            AdminStatCard(
              label: 'محادثات',
              value: '${_threads.length}',
              icon: Icons.forum_rounded,
            ),
            AdminStatCard(
              label: 'رسائل مش مقروءة',
              value: '$unread',
              icon: Icons.mark_chat_unread_rounded,
              color: unread > 0 ? AdminPalette.danger : AdminPalette.emerald,
            ),
          ]),
          const AdminSectionTitle(title: 'المحادثات', icon: Icons.chat_rounded),
          AdminSearchField(
            hint: 'ابحث باسم الصنايعي أو رقمه',
            onChanged: (v) => setState(() => _query = v.trim()),
          ),
          const SizedBox(height: 12),
          if (threads.isEmpty)
            const AdminEmptyNote(text: 'مفيش محادثات دعم من الصنايعية لسه')
          else
            ...threads.map((t) {
              final unreadCount = intVal(t['unread_count']);
              return AdminRowCard(
                title: strVal(t['display_name_ar'], strVal(t['full_name'], 'صنايعي')),
                subtitle:
                    '${strVal(t['last_body'])}\n${strVal(t['phone'])} · ${formatRelativeAr(t['last_at'])}',
                icon: Icons.handyman_rounded,
                badge: unreadCount > 0 ? '$unreadCount جديد' : null,
                badgeColor: AdminPalette.danger,
                onTap: () async {
                  await Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => _CraftsmanThreadScreen(
                        api: widget.api,
                        providerId: strVal(t['provider_id']),
                        providerName:
                            strVal(t['display_name_ar'], strVal(t['full_name'], 'صنايعي')),
                      ),
                    ),
                  );
                  if (mounted) await _load();
                },
              );
            }),
        ],
      ],
    );
  }
}

class _CraftsmanThreadScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final String providerId;
  final String providerName;
  const _CraftsmanThreadScreen({
    required this.api,
    required this.providerId,
    required this.providerName,
  });

  @override
  State<_CraftsmanThreadScreen> createState() => _CraftsmanThreadScreenState();
}

class _CraftsmanThreadScreenState extends State<_CraftsmanThreadScreen> {
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  final _controller = TextEditingController();
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _controller.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final messages = await widget.api.fetchProviderSupportMessages(widget.providerId);
      if (!mounted) return;
      setState(() {
        _messages = messages;
        _loading = false;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) {
          _scroll.jumpTo(_scroll.position.maxScrollExtent);
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _send() async {
    final text = _controller.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendProviderSupportMessage(widget.providerId, text);
      _controller.clear();
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: p.bg,
        appBar: AppBar(
          backgroundColor: AdminPalette.brandRed,
          foregroundColor: Colors.white,
          title: Text(
            widget.providerName,
            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
          ),
          actions: [
            IconButton(icon: const Icon(Icons.refresh_rounded), onPressed: _load),
          ],
        ),
        body: Column(
          children: [
            Expanded(
              child: _loading
                  ? const Center(
                      child: CircularProgressIndicator(color: AdminPalette.brandRed))
                  : _messages.isEmpty
                      ? const Center(child: Text('مفيش رسائل في المحادثة دي لسه'))
                      : ListView.builder(
                          controller: _scroll,
                          padding: const EdgeInsets.all(14),
                          itemCount: _messages.length,
                          itemBuilder: (_, i) {
                            final m = _messages[i];
                            final fromProvider =
                                strVal(m['sender_role']) == 'service_provider';
                            return Align(
                              alignment:
                                  fromProvider ? Alignment.centerRight : Alignment.centerLeft,
                              child: Container(
                                margin: const EdgeInsets.only(bottom: 9),
                                padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                                constraints: BoxConstraints(
                                  maxWidth: MediaQuery.of(context).size.width * 0.78,
                                ),
                                decoration: BoxDecoration(
                                  color: fromProvider ? p.surface : AdminPalette.brandRed,
                                  borderRadius: BorderRadius.circular(16),
                                  border: Border.all(
                                    color: fromProvider ? p.border : AdminPalette.brandRed,
                                  ),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      strVal(m['sender_name'],
                                          fromProvider ? widget.providerName : 'الإدارة'),
                                      style: TextStyle(
                                        color: fromProvider
                                            ? AdminPalette.brandRed
                                            : AdminPalette.brandYellow,
                                        fontSize: 11,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                    const SizedBox(height: 3),
                                    Text(
                                      strVal(m['body']),
                                      style: TextStyle(
                                        color: fromProvider ? p.ink : Colors.white,
                                        fontSize: 13.5,
                                        height: 1.4,
                                      ),
                                    ),
                                    const SizedBox(height: 3),
                                    Text(
                                      formatShortTimestamp(m['created_at']),
                                      style: TextStyle(
                                        color: fromProvider
                                            ? p.muted
                                            : Colors.white.withValues(alpha: 0.75),
                                        fontSize: 10.5,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
            ),
            SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _controller,
                        minLines: 1,
                        maxLines: 4,
                        style: TextStyle(color: p.ink),
                        decoration: InputDecoration(
                          hintText: 'اكتب رد الإدارة…',
                          hintStyle: TextStyle(color: p.muted),
                          filled: true,
                          fillColor: p.surface,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(16),
                            borderSide: BorderSide(color: p.border),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(16),
                            borderSide: BorderSide(color: p.border),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(16),
                            borderSide:
                                const BorderSide(color: AdminPalette.brandRed, width: 1.6),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 9),
                    FilledButton(
                      onPressed: _sending ? null : _send,
                      style: FilledButton.styleFrom(
                        backgroundColor: AdminPalette.brandRed,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 15),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                      ),
                      child: _sending
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                  strokeWidth: 2.4, color: Colors.white),
                            )
                          : const Icon(Icons.send_rounded, size: 20),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
