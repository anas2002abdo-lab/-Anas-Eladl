import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/captain_theme.dart';
import 'captain_wallet_chat_screen.dart';

class CaptainStatsScreen extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final Map<String, dynamic> captain;
  final List<dynamic> orders;
  final Future<void> Function() onRefresh;
  final int initialSection; // 0: الإحصائيات والمستحقات | 1: المحفظة وشات الشحن

  const CaptainStatsScreen({
    super.key,
    required this.api,
    required this.captain,
    required this.orders,
    required this.onRefresh,
    this.initialSection = 0,
  });

  @override
  State<CaptainStatsScreen> createState() => _CaptainStatsScreenState();
}

class _CaptainStatsScreenState extends State<CaptainStatsScreen> {
  late int _section = widget.initialSection;

  @override
  void didUpdateWidget(covariant CaptainStatsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialSection != widget.initialSection) {
      _section = widget.initialSection;
    }
  }

  double _numVal(dynamic v) {
    if (v is num) return v.toDouble();
    return double.tryParse('${v ?? 0}') ?? 0.0;
  }

  int _intVal(dynamic v) {
    if (v is int) return v;
    if (v is num) return v.toInt();
    return int.tryParse('${v ?? 0}') ?? 0;
  }

  @override
  Widget build(BuildContext context) {
    final cap = widget.captain;
    final capId = cap['id'].toString();
    final capName = (cap['full_name'] ?? 'الكابتن').toString();

    return Column(
      children: [
        // Clean segmented switcher: Stats vs Prepaid Wallet & Top-up Chat
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Container(
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: CaptainBrand.hairline),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x0A0F172A),
                  blurRadius: 10,
                  offset: Offset(0, 3),
                ),
              ],
            ),
            child: Row(
              children: [
                Expanded(
                  child: _SegmentButton(
                    label: 'إحصائيات اليوم والكاش',
                    icon: Icons.bar_chart_rounded,
                    active: _section == 0,
                    onTap: () => setState(() => _section = 0),
                  ),
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: _SegmentButton(
                    label: 'المحفظة وشات الشحن',
                    icon: Icons.account_balance_wallet_rounded,
                    active: _section == 1,
                    onTap: () => setState(() => _section = 1),
                  ),
                ),
              ],
            ),
          ),
        ),
        Expanded(
          child: _section == 1
              ? CaptainWalletChatScreen(
                  api: widget.api,
                  captainId: capId,
                  captainName: capName,
                  embedded: true,
                )
              : _buildDailyStatsBody(cap),
        ),
      ],
    );
  }

  Widget _buildDailyStatsBody(Map<String, dynamic> cap) {
    final todayOrders = _intVal(cap['today_orders_count']);
    final todayEarnings = _numVal(cap['today_earnings']);
    final cashDue = _numVal(cap['cash_due_to_platform'] ?? cap['cash_on_hand']);
    final walletBal = _numVal(cap['wallet_balance']);
    final openOrders = _intVal(cap['open_orders_count']);
    final totalCompleted = _intVal(cap['completed_count']);
    final ratingAvg = _numVal(cap['rating_avg'] ?? 5.0);
    final ratingCount = _intVal(cap['rating_count']);
    final acceptanceRate = _numVal(cap['acceptance_rate'] ?? 100);
    final todayDate = (cap['today_date_cairo'] ?? '').toString();

    return RefreshIndicator(
      color: CaptainBrand.crimson,
      onRefresh: widget.onRefresh,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 28),
        children: [
          // Daily midnight cycle banner
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
            decoration: BoxDecoration(
              color: CaptainBrand.goldSoft,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: CaptainBrand.gold.withValues(alpha: 0.45)),
            ),
            child: Row(
              children: [
                const Icon(Icons.schedule_rounded, color: CaptainBrand.goldDark, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    todayDate.isNotEmpty
                        ? 'إحصائيات يوم $todayDate — تبدأ الأرباح والأوردرات اليومية من جديد تلقائياً الساعة 12:00 منتصف الليل.'
                        : 'تبدأ الأرباح والأوردرات اليومية من جديد تلقائياً بعد الساعة 12:00 منتصف الليل.',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFF92400E),
                      height: 1.35,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          // 2x2 Primary Financial & Daily Cards
          Row(
            children: [
              Expanded(
                child: _MetricTile(
                  icon: Icons.monetization_on_rounded,
                  iconColor: CaptainBrand.gold,
                  iconBg: CaptainBrand.goldSoft,
                  label: 'أرباح اليوم',
                  value: '${todayEarnings.toStringAsFixed(2)} ج.م',
                  sub: 'صافي اليوم فقط',
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _MetricTile(
                  icon: Icons.event_available_rounded,
                  iconColor: CaptainBrand.crimson,
                  iconBg: CaptainBrand.crimsonSoft,
                  label: 'أوردرات اليوم',
                  value: '$todayOrders',
                  sub: 'مكتمل اليوم',
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: _MetricTile(
                  icon: Icons.payments_rounded,
                  iconColor: CaptainBrand.onlineGreen,
                  iconBg: CaptainBrand.onlineGreenSoft,
                  label: 'كاش مستحق للمنصة',
                  value: '${cashDue.toStringAsFixed(2)} ج.م',
                  sub: 'كاش محصّل من العملاء',
                  highlightValueColor: cashDue > 0 ? CaptainBrand.onlineGreenDark : CaptainBrand.ink,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _MetricTile(
                  icon: Icons.account_balance_wallet_rounded,
                  iconColor: walletBal <= 0 ? CaptainBrand.crimson : CaptainBrand.crimson,
                  iconBg: CaptainBrand.crimsonSoft,
                  label: 'رصيد المحفظة',
                  value: '${walletBal.toStringAsFixed(2)} ج.م',
                  sub: walletBal <= 0 ? 'تحتاج شحن للعمل' : 'جاهز للعمل',
                  highlightValueColor: walletBal <= 0 ? CaptainBrand.crimson : CaptainBrand.ink,
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),

          // Cash Due to Platform Clarification Card
          Container(
            padding: const EdgeInsets.all(16),
            decoration: CaptainBrand.elevatedCard(radius: 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        color: CaptainBrand.onlineGreenSoft,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: const Icon(Icons.savings_rounded, color: CaptainBrand.onlineGreen, size: 22),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'عهدة الكاش المستحق للمنصة',
                            style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14, color: CaptainBrand.ink),
                          ),
                          Text(
                            '${cashDue.toStringAsFixed(2)} ج.م',
                            style: const TextStyle(
                              fontWeight: FontWeight.w900,
                              fontSize: 18,
                              color: CaptainBrand.onlineGreenDark,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                const Text(
                  'يمثل هذا الرقم إجمالي الكاش الذي استلمته من العملاء على الطلبات والرحلات النقدية. تقوم الإدارة بتصفير هذه الخانة فور تسليم وتوريد العهدة.',
                  style: TextStyle(fontSize: 12, color: CaptainBrand.muted, height: 1.45),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: CaptainBrand.crimson,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(44),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                    onPressed: () => setState(() => _section = 1),
                    icon: const Icon(Icons.chat_bubble_outline_rounded, size: 18),
                    label: const Text('فتح شات شحن المحفظة والتسويات', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // Performance Overview Card
          Container(
            padding: const EdgeInsets.all(16),
            decoration: CaptainBrand.elevatedCard(radius: 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'ملخص الأداء الكلي',
                  style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14.5, color: CaptainBrand.ink),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    _MiniPerfCell(
                      label: 'التقييم العام',
                      value: '★ ${ratingAvg.toStringAsFixed(2)}',
                      sub: ratingCount > 0 ? '($ratingCount تقييم)' : 'ممتاز',
                      valueColor: CaptainBrand.goldDark,
                    ),
                    const _VDivider(),
                    _MiniPerfCell(
                      label: 'نسبة القبول',
                      value: '${acceptanceRate.toStringAsFixed(0)}%',
                      sub: 'معدل الالتزام',
                      valueColor: CaptainBrand.onlineGreenDark,
                    ),
                    const _VDivider(),
                    _MiniPerfCell(
                      label: 'إجمالي المكتمل',
                      value: '$totalCompleted',
                      sub: '$openOrders مفتوح الآن',
                      valueColor: CaptainBrand.crimson,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _SegmentButton extends StatelessWidget {
  final String label;
  final IconData icon;
  final bool active;
  final VoidCallback onTap;

  const _SegmentButton({
    required this.label,
    required this.icon,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
        decoration: BoxDecoration(
          color: active ? CaptainBrand.crimson : Colors.transparent,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 17, color: active ? Colors.white : CaptainBrand.muted),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  color: active ? Colors.white : CaptainBrand.muted,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MetricTile extends StatelessWidget {
  final IconData icon;
  final Color iconColor;
  final Color iconBg;
  final String label;
  final String value;
  final String sub;
  final Color? highlightValueColor;

  const _MetricTile({
    required this.icon,
    required this.iconColor,
    required this.iconBg,
    required this.label,
    required this.value,
    required this.sub,
    this.highlightValueColor,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: CaptainBrand.elevatedCard(radius: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: iconBg,
              borderRadius: BorderRadius.circular(11),
            ),
            child: Icon(icon, color: iconColor, size: 20),
          ),
          const SizedBox(height: 10),
          Text(label, style: const TextStyle(fontSize: 12, color: CaptainBrand.muted, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(
            value,
            style: TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w900,
              color: highlightValueColor ?? CaptainBrand.ink,
            ),
          ),
          const SizedBox(height: 2),
          Text(sub, style: const TextStyle(fontSize: 10.5, color: CaptainBrand.muted)),
        ],
      ),
    );
  }
}

class _MiniPerfCell extends StatelessWidget {
  final String label;
  final String value;
  final String sub;
  final Color valueColor;

  const _MiniPerfCell({
    required this.label,
    required this.value,
    required this.sub,
    required this.valueColor,
  });

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(
        children: [
          Text(label, style: const TextStyle(fontSize: 11, color: CaptainBrand.muted, fontWeight: FontWeight.w600)),
          const SizedBox(height: 4),
          Text(value, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: valueColor)),
          const SizedBox(height: 2),
          Text(sub, style: const TextStyle(fontSize: 10.5, color: CaptainBrand.muted)),
        ],
      ),
    );
  }
}

class _VDivider extends StatelessWidget {
  const _VDivider();

  @override
  Widget build(BuildContext context) {
    return Container(width: 1, height: 38, color: CaptainBrand.hairline);
  }
}
