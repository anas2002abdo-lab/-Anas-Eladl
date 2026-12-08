import 'package:flutter/material.dart';

class AdminColors {
  static const Color primary = Color(0xFFA92224);
  static const Color primaryDark = Color(0xFF7F1618);
  static const Color accent = Color(0xFFF5A623);
  static const Color ink = Color(0xFF0F172A);
  static const Color muted = Color(0xFF64748B);
  static const Color canvas = Color(0xFFF8FAFC);
  static const Color border = Color(0xFFE2E8F0);
  static const Color success = Color(0xFF15803D);
  static const Color warning = Color(0xFFB45309);
  static const Color danger = Color(0xFFB91C1C);
  static const Color info = Color(0xFF1D4ED8);
}

void showAdminSnack(BuildContext context, String message, {bool isError = false}) {
  if (!context.mounted) return;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        content: Text(message, style: const TextStyle(fontWeight: FontWeight.w600)),
        backgroundColor: isError ? AdminColors.danger : AdminColors.ink,
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
    );
}

String orderStatusLabelAr(String status) {
  switch (status) {
    case 'pending_merchant':
      return 'بانتظار موافقة المتجر';
    case 'awaiting_quote':
      return 'بانتظار التسعير';
    case 'preparing':
      return 'قيد التجهيز';
    case 'ready_for_pickup':
      return 'جاهز للاستلام';
    case 'pickup_store':
      return 'عند المتجر';
    case 'on_the_way':
      return 'في الطريق للعميل';
    case 'delivered':
      return 'تم التسليم';
    case 'cancelled':
      return 'ملغي';
    case 'refunded':
      return 'مسترد';
    default:
      return status;
  }
}

Color orderStatusColor(String status) {
  switch (status) {
    case 'delivered':
      return AdminColors.success;
    case 'cancelled':
    case 'refunded':
      return AdminColors.danger;
    case 'ready_for_pickup':
    case 'on_the_way':
    case 'pickup_store':
      return AdminColors.info;
    case 'pending_merchant':
    case 'awaiting_quote':
    case 'preparing':
      return AdminColors.warning;
    default:
      return AdminColors.muted;
  }
}

String severityLabelAr(String severity) {
  switch (severity) {
    case 'urgent':
      return 'عاجل';
    case 'important':
      return 'مهم';
    default:
      return 'عادي';
  }
}

Color severityColor(String severity) {
  switch (severity) {
    case 'urgent':
      return AdminColors.danger;
    case 'important':
      return AdminColors.warning;
    default:
      return AdminColors.info;
  }
}

String alertStatusLabelAr(String status) {
  switch (status) {
    case 'open':
      return 'مفتوح';
    case 'acknowledged':
      return 'تم الاستلام';
    case 'escalated':
      return 'مُصعّد';
    case 'resolved':
      return 'تم الحل';
    default:
      return status;
  }
}

String roleLabelAr(String roleCode) {
  switch (roleCode) {
    case 'super_admin':
      return 'السوبر أدمن';
    case 'operations_manager':
      return 'المدير التشغيلي';
    case 'customer_support':
      return 'الدعم الفني';
    case 'finance_manager':
      return 'المحاسب';
    default:
      return roleCode;
  }
}

String formatMoney(dynamic value) {
  final n = double.tryParse(value?.toString() ?? '0') ?? 0;
  return '${n.toStringAsFixed(n.truncateToDouble() == n ? 0 : 2)} ج.م';
}

String formatShortTimestamp(dynamic raw) {
  if (raw == null) return '—';
  final s = raw.toString().trim();
  if (s.isEmpty) return '—';
  final dt = DateTime.tryParse(s.replaceFirst(' ', 'T'));
  if (dt == null) return s;
  final local = dt.toLocal();
  final hh = local.hour.toString().padLeft(2, '0');
  final mm = local.minute.toString().padLeft(2, '0');
  return '${local.day}/${local.month} $hh:$mm';
}

class StatusPill extends StatelessWidget {
  final String text;
  final Color color;

  const StatusPill({super.key, required this.text, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(
        text,
        style: TextStyle(color: color, fontSize: 11.5, fontWeight: FontWeight.w700),
      ),
    );
  }
}

class KpiMetricCard extends StatelessWidget {
  final String title;
  final String value;
  final String? subtitle;
  final IconData icon;
  final Color color;
  final VoidCallback? onTap;

  const KpiMetricCard({
    super.key,
    required this.title,
    required this.value,
    this.subtitle,
    required this.icon,
    required this.color,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: AdminColors.border),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.03),
              blurRadius: 8,
              offset: const Offset(0, 2),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: color.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(icon, color: color, size: 20),
                ),
                if (onTap != null)
                  const Icon(Icons.chevron_left, size: 18, color: AdminColors.muted),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              value,
              style: const TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: AdminColors.ink,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            const SizedBox(height: 2),
            Text(
              title,
              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: AdminColors.muted),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            if (subtitle != null && subtitle!.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                subtitle!,
                style: TextStyle(fontSize: 11, color: color, fontWeight: FontWeight.w600),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class AdminEmptyState extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;

  const AdminEmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                color: AdminColors.primary.withValues(alpha: 0.08),
                shape: BoxShape.circle,
              ),
              child: Icon(icon, size: 38, color: AdminColors.primary),
            ),
            const SizedBox(height: 14),
            Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: AdminColors.ink)),
            const SizedBox(height: 6),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 13, color: AdminColors.muted),
            ),
          ],
        ),
      ),
    );
  }
}
