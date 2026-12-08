import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../widgets/admin_ui.dart';

class RoleDashboardScreen extends StatelessWidget {
  final AdminSessionUser user;
  final Map<String, dynamic>? dashboardData;
  final bool loading;
  final VoidCallback onRefresh;
  final void Function(String destinationKey) onNavigateTo;

  const RoleDashboardScreen({
    super.key,
    required this.user,
    required this.dashboardData,
    required this.loading,
    required this.onRefresh,
    required this.onNavigateTo,
  });

  @override
  Widget build(BuildContext context) {
    final ops = (dashboardData?['operations'] as Map?)?.cast<String, dynamic>();
    final sup = (dashboardData?['support'] as Map?)?.cast<String, dynamic>();
    final fin = (dashboardData?['finance'] as Map?)?.cast<String, dynamic>();
    final alerts = (dashboardData?['alerts'] as Map?)?.cast<String, dynamic>();

    final urgentCount = int.tryParse('${alerts?['urgent'] ?? 0}') ?? 0;
    final openAlertsCount = int.tryParse('${alerts?['open'] ?? 0}') ?? 0;

    final cards = <Widget>[];

    if (ops != null) {
      cards.addAll([
        KpiMetricCard(
          title: 'الطلبات النشطة',
          value: '${ops['orders_active'] ?? 0}',
          subtitle: 'إجمالي اليوم: ${ops['orders_today'] ?? 0}',
          icon: Icons.receipt_long,
          color: AdminColors.primary,
          onTap: () => onNavigateTo('orders'),
        ),
        KpiMetricCard(
          title: 'غير مسندة لكابتن',
          value: '${ops['orders_unassigned'] ?? 0}',
          subtitle: 'بحاجة لإسناد فوري',
          icon: Icons.assignment_late_outlined,
          color: AdminColors.danger,
          onTap: () => onNavigateTo('orders_unassigned'),
        ),
        KpiMetricCard(
          title: 'متأخرة في الإسناد/التجهيز',
          value: '${ops['orders_delayed'] ?? 0}',
          subtitle: 'تجاوزت مهلة المتابعة',
          icon: Icons.timer_outlined,
          color: AdminColors.warning,
          onTap: () => onNavigateTo('alerts'),
        ),
        KpiMetricCard(
          title: 'الكباتن المتاحون',
          value: '${ops['captains_available'] ?? 0}',
          subtitle: 'مشغول: ${ops['captains_busy'] ?? 0} • مراجعة: ${ops['captains_pending'] ?? 0}',
          icon: Icons.delivery_dining,
          color: AdminColors.success,
          onTap: () => onNavigateTo('fleet'),
        ),
        KpiMetricCard(
          title: 'المتاجر المفتوحة',
          value: '${ops['merchants_open'] ?? 0}',
          subtitle: 'بانتظار الاعتماد: ${ops['merchants_pending'] ?? 0}',
          icon: Icons.storefront,
          color: AdminColors.info,
          onTap: () => onNavigateTo('merchants'),
        ),
      ]);
    }

    if (sup != null) {
      cards.addAll([
        KpiMetricCard(
          title: 'شكاوى مفتوحة',
          value: '${sup['complaints_open'] ?? 0}',
          subtitle: 'متابعة والتصعيد الفوري',
          icon: Icons.report_problem_outlined,
          color: AdminColors.warning,
          onTap: () => onNavigateTo('support'),
        ),
        KpiMetricCard(
          title: 'تذاكر الدعم النشطة',
          value: '${sup['tickets_open'] ?? 0}',
          subtitle: 'محادثات الطلبات النشطة: ${sup['active_order_chats'] ?? 0}',
          icon: Icons.support_agent,
          color: AdminColors.info,
          onTap: () => onNavigateTo('support'),
        ),
      ]);
    }

    if (fin != null) {
      cards.addAll([
        KpiMetricCard(
          title: 'إجمالي المبيعات (GMV)',
          value: formatMoney(fin['gmv_total']),
          subtitle: 'إيراد اليوم: ${formatMoney(fin['revenue_today'])}',
          icon: Icons.payments_outlined,
          color: AdminColors.success,
          onTap: () => onNavigateTo('finance'),
        ),
        KpiMetricCard(
          title: 'التسويات المعلقة',
          value: '${fin['settlements_pending_count'] ?? 0}',
          subtitle: 'القيمة: ${formatMoney(fin['settlements_pending_amount'])}',
          icon: Icons.account_balance_wallet_outlined,
          color: AdminColors.warning,
          onTap: () => onNavigateTo('finance'),
        ),
        KpiMetricCard(
          title: 'المبالغ المستردة',
          value: formatMoney(fin['refunded_total']),
          subtitle: 'الطلبات المستردة',
          icon: Icons.currency_exchange,
          color: AdminColors.danger,
          onTap: () => onNavigateTo('finance'),
        ),
      ]);
    }

    cards.add(
      KpiMetricCard(
        title: 'تنبيهات المراقبة',
        value: '$openAlertsCount',
        subtitle: urgentCount > 0 ? '$urgentCount تنبيه عاجل' : 'الوضع مستقر',
        icon: Icons.notifications_active_outlined,
        color: urgentCount > 0 ? AdminColors.danger : AdminColors.primary,
        onTap: () => onNavigateTo('alerts'),
      ),
    );

    return RefreshIndicator(
      onRefresh: () async => onRefresh(),
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                colors: [AdminColors.primary, AdminColors.primaryDark],
                begin: Alignment.topRight,
                end: Alignment.bottomLeft,
              ),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    CircleAvatar(
                      radius: 22,
                      backgroundColor: Colors.white.withValues(alpha: 0.18),
                      child: const Icon(Icons.admin_panel_settings, color: Colors.white),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'مرحبًا، ${user.fullName}',
                            style: const TextStyle(color: Colors.white, fontSize: 16.5, fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            user.roleNameAr,
                            style: TextStyle(color: Colors.white.withValues(alpha: 0.88), fontSize: 12.5, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: onRefresh,
                      icon: const Icon(Icons.refresh, color: Colors.white),
                      tooltip: 'تحديث البيانات',
                    ),
                  ],
                ),
                if (urgentCount > 0) ...[
                  const SizedBox(height: 14),
                  InkWell(
                    onTap: () => onNavigateTo('alerts'),
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.16),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: Colors.white.withValues(alpha: 0.3)),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.warning_amber_rounded, color: AdminColors.accent, size: 22),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'يوجد $urgentCount تنبيه عاجل بانتظار التدخل الفوري',
                              style: const TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w700),
                            ),
                          ),
                          const Icon(Icons.arrow_forward_ios, size: 14, color: Colors.white),
                        ],
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 16),
          if (loading && dashboardData == null)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            )
          else
            GridView.count(
              crossAxisCount: 2,
              crossAxisSpacing: 12,
              mainAxisSpacing: 12,
              childAspectRatio: 1.08,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              children: cards,
            ),
          if (user.isSuperAdmin || user.canViewFinance || user.canManageStaff) ...[
            const SizedBox(height: 18),
            const Text(
              'إجراءات سريعة',
              style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800, color: AdminColors.ink),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                if (user.canAssignOrders)
                  ActionChip(
                    avatar: const Icon(Icons.bolt, size: 18, color: AdminColors.primary),
                    label: const Text('الطلبات غير المسندة'),
                    onPressed: () => onNavigateTo('orders_unassigned'),
                  ),
                if (user.canViewSupport)
                  ActionChip(
                    avatar: const Icon(Icons.support_agent, size: 18, color: AdminColors.info),
                    label: const Text('مركز الدعم والشكاوى'),
                    onPressed: () => onNavigateTo('support'),
                  ),
                if (user.canViewFinance)
                  ActionChip(
                    avatar: const Icon(Icons.table_view_outlined, size: 18, color: AdminColors.success),
                    label: const Text('التقارير المالية وتصدير Excel'),
                    onPressed: () => onNavigateTo('finance'),
                  ),
                if (user.canManageStaff)
                  ActionChip(
                    avatar: const Icon(Icons.manage_accounts, size: 18, color: AdminColors.ink),
                    label: const Text('إدارة الموظفين والأدوار'),
                    onPressed: () => onNavigateTo('staff'),
                  ),
                if (user.canViewActivity)
                  ActionChip(
                    avatar: const Icon(Icons.history, size: 18, color: AdminColors.muted),
                    label: const Text('سجل نشاط الموظفين'),
                    onPressed: () => onNavigateTo('activity'),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
