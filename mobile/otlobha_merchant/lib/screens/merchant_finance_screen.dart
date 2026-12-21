import 'dart:async';

import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/config.dart';
import '../core/push_notification_service.dart';

// لوحة بيانات التاجر: اللي ليه واللي عليه — تقسيمة كروت شبه صفحة
// إدارة المتاجر في الإدارة، لكن بألوان المنصة الأحمر والأصفر بس.
// بتتحدث لحظيًا بالحدث بس: لما الإدارة تعمل تسوية، إشعارها يوصل
// للتاجر في اللحظة شبه الأوردر، والصفحة تتحدث وقتها — من غير فحص
// دوري يستهلك المنصة على الفاضي.
class MerchantFinanceScreen extends StatefulWidget {
  final MerchantApiClient api;
  const MerchantFinanceScreen({super.key, required this.api});

  @override
  State<MerchantFinanceScreen> createState() => _MerchantFinanceScreenState();
}

class _MerchantFinanceScreenState extends State<MerchantFinanceScreen> {
  int _days = 30;
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _data;
  StreamSubscription<void>? _financeSub;

  @override
  void initState() {
    super.initState();
    _load();
    // Event-driven only: a settlement push from admin refreshes the
    // summary at that moment. No periodic polling.
    _financeSub = MerchantPushNotificationService.instance.financeEvents.listen((_) {
      if (mounted) _load(silent: true);
    });
  }

  @override
  void dispose() {
    _financeSub?.cancel();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final data = await widget.api.fetchMerchantFinance(days: _days);
      if (!mounted) return;
      setState(() {
        _data = data;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted || silent) return;
      setState(() {
        _error = 'تعذر تحميل الحسابات، حاول مرة أخرى.';
        _loading = false;
      });
    }
  }

  String _money(dynamic v) {
    final n = (v is num) ? v.toDouble() : double.tryParse('${v ?? 0}') ?? 0;
    return '${n.toStringAsFixed(2)} ج.م';
  }

  String _date(dynamic v) {
    final s = '${v ?? ''}';
    return s.length >= 16 ? s.substring(0, 16) : s;
  }

  String _payment(dynamic v) {
    switch ('$v') {
      case 'cash':
        return 'نقدًا';
      case 'vodafone_cash':
        return 'فودافون كاش';
      case 'instapay':
        return 'إنستاباي';
      case 'wallet':
        return 'المحفظة';
      default:
        return '$v';
    }
  }

  Widget _sectionTitle(String title) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 18, 4, 8),
        child: Text(
          title,
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: MerchantAppConfig.brandSlate),
        ),
      );

  // كارت رقم كبير شبه كروت إدارة المتاجر، بألوان المنصة بس.
  Widget _statCard({
    required String label,
    required String value,
    required IconData icon,
    required Color bg,
    required Color fg,
    String? sub,
  }) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: MerchantAppConfig.brandRed.withValues(alpha: 0.12)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: fg.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(icon, size: 18, color: fg),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(label, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: fg)),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(value, style: TextStyle(fontSize: 19, fontWeight: FontWeight.w900, color: fg)),
          if (sub != null) ...[
            const SizedBox(height: 2),
            Text(sub, style: TextStyle(fontSize: 11.5, color: fg.withValues(alpha: 0.75))),
          ],
        ],
      ),
    );
  }

  Widget _ruledTable({required List<String> headers, required List<List<String>> rows, String emptyText = 'لا توجد بيانات'}) {
    if (rows.isEmpty) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          border: Border.all(color: const Color(0xFFE2E8F0)),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Text(emptyText, style: const TextStyle(color: Color(0xFF64748B))),
      );
    }
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: const Color(0xFFE2E8F0)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: DataTable(
            headingRowColor: WidgetStateProperty.all(const Color(0xFFFDF3D7)),
            columnSpacing: 22,
            horizontalMargin: 14,
            columns: [
              for (final h in headers)
                DataColumn(
                  label: Text(h, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
                ),
            ],
            rows: [
              for (var i = 0; i < rows.length; i++)
                DataRow(
                  color: WidgetStateProperty.all(i.isOdd ? const Color(0xFFFFFBEB) : Colors.white),
                  cells: [
                    for (final cell in rows[i])
                      DataCell(Text(cell, style: const TextStyle(fontSize: 12.5))),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final summary = (_data?['summary'] as Map?) ?? const {};
    final merchant = (_data?['merchant'] as Map?) ?? const {};
    final orders = ((_data?['orders'] as List?) ?? const []).whereType<Map>().toList();
    final settlements = ((_data?['settlements'] as List?) ?? const []).whereType<Map>().toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          // هيدر شبه إدارة المتاجر: غامق بأيقونة وألوان المنصة.
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: MerchantAppConfig.brandSlate,
              borderRadius: BorderRadius.circular(20),
            ),
            child: Row(
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    color: MerchantAppConfig.brandYellow,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: const Icon(Icons.account_balance_wallet_rounded, color: MerchantAppConfig.brandSlate, size: 26),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'حساباتي',
                        style: TextStyle(fontSize: 20, fontWeight: FontWeight.w900, color: Colors.white),
                      ),
                      Text(
                        'اللي ليك واللي عليك · عمولة المنصة ${merchant['commission_rate'] ?? '—'}٪ من قيمة المنتجات',
                        style: const TextStyle(fontSize: 12, color: Color(0xFFFDE68A)),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            children: [
              for (final entry in const [(1, 'اليوم'), (7, 'أسبوع'), (30, 'شهر'), (0, 'الكل')])
                ChoiceChip(
                  label: Text(entry.$2),
                  selected: _days == entry.$1,
                  selectedColor: MerchantAppConfig.brandRed,
                  labelStyle: TextStyle(
                    color: _days == entry.$1 ? Colors.white : MerchantAppConfig.brandSlate,
                    fontWeight: FontWeight.w700,
                  ),
                  onSelected: (_) {
                    setState(() => _days = entry.$1);
                    _load();
                  },
                ),
            ],
          ),
          if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 48),
              child: Center(child: CircularProgressIndicator(color: MerchantAppConfig.brandRed)),
            )
          else if (_error != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 32),
              child: Column(
                children: [
                  Text(_error!, style: const TextStyle(color: MerchantAppConfig.brandRed)),
                  const SizedBox(height: 10),
                  FilledButton(onPressed: _load, child: const Text('إعادة المحاولة')),
                ],
              ),
            )
          else ...[
            const SizedBox(height: 14),
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              childAspectRatio: 1.45,
              children: [
                _statCard(
                  label: 'المبيعات',
                  value: _money(summary['sales']),
                  icon: Icons.shopping_bag_rounded,
                  bg: const Color(0xFFFDF3D7),
                  fg: MerchantAppConfig.brandSlate,
                  sub: '${summary['orders_count'] ?? 0} طلب',
                ),
                _statCard(
                  label: 'صافي المستحقات',
                  value: _money(summary['net_due']),
                  icon: Icons.payments_rounded,
                  bg: MerchantAppConfig.brandRed,
                  fg: Colors.white,
                  sub: 'عمولة المنصة ${_money(summary['commission'])}',
                ),
                _statCard(
                  label: 'تم تسديده',
                  value: _money(summary['settled_amount']),
                  icon: Icons.check_circle_rounded,
                  bg: MerchantAppConfig.brandYellow,
                  fg: MerchantAppConfig.brandSlate,
                  sub: '${summary['settled_orders'] ?? 0} طلب',
                ),
                _statCard(
                  label: 'المتبقي ليك',
                  value: _money(summary['remaining_amount']),
                  icon: Icons.hourglass_bottom_rounded,
                  bg: Colors.white,
                  fg: MerchantAppConfig.brandRed,
                  sub: '${summary['remaining_orders'] ?? 0} طلب · نقدًا ${_money(summary['remaining_cash'])} · شبكة ${_money(summary['remaining_network'])}',
                ),
              ],
            ),
            _sectionTitle('الطلبات'),
            _ruledTable(
              headers: const ['رقم الطلب', 'التاريخ', 'المبيعات', 'العمولة', 'الصافي', 'الدفع', 'الحالة'],
              emptyText: 'لا توجد طلبات مسلمة في هذه الفترة',
              rows: [
                for (final o in orders)
                  [
                    '${o['order_number'] ?? ''}',
                    _date(o['date']),
                    _money(o['sales']),
                    '${_money(o['commission'])} (${o['commission_rate'] ?? 0}٪)',
                    _money(o['net_due']),
                    _payment(o['payment_method']),
                    o['settled'] == true ? 'تم تسديده' : 'متبقي',
                  ],
              ],
            ),
            _sectionTitle('التسويات'),
            _ruledTable(
              headers: const ['التاريخ', 'الطلبات', 'المبيعات', 'العمولة', 'نقدًا', 'شبكة', 'الإجمالي'],
              emptyText: 'لا توجد تسويات بعد',
              rows: [
                for (final s in settlements)
                  [
                    _date(s['date']),
                    '${s['orders_count'] ?? 0}',
                    _money(s['sales']),
                    _money(s['commission']),
                    _money(s['cash_amount']),
                    _money(s['network_amount']),
                    _money(s['net_paid']),
                  ],
              ],
            ),
            const SizedBox(height: 20),
          ],
        ],
      ),
    );
  }
}
