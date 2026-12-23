import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../core/admin_theme.dart';

class AdminColors {
  static const Color primary = AdminPalette.purple;
  static const Color primaryDark = Color(0xFF7F1D1D);
  static const Color accent = AdminPalette.orange;
  static const Color ink = Color(0xFF0F172A);
  static const Color muted = Color(0xFF94A3B8);
  static const Color canvas = AdminPalette.navyDeep;
  static const Color border = Color(0xFF4A3421);
  static const Color success = AdminPalette.emerald;
  static const Color warning = AdminPalette.warning;
  static const Color danger = AdminPalette.danger;
  static const Color info = AdminPalette.blue;
}

void showAdminSnack(BuildContext context, String message, {bool isError = false}) {
  if (!context.mounted) return;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        content: Text(
          message,
          style: const TextStyle(fontWeight: FontWeight.w700, color: Colors.white),
        ),
        backgroundColor: isError ? AdminPalette.danger : AdminPalette.purple,
        behavior: SnackBarBehavior.floating,
        margin: const EdgeInsets.all(14),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    );
}

String orderStatusLabelAr(String status) {
  switch (status) {
    case 'pending_merchant':
      return 'بانتظار المتجر';
    case 'awaiting_quote':
      return 'بانتظار التسعير';
    case 'preparing':
      return 'قيد التجهيز';
    case 'ready_for_pickup':
      return 'جاهز للاستلام';
    case 'pickup_store':
      return 'عند المتجر';
    case 'on_the_way':
      return 'قيد التوصيل';
    case 'delivered':
      return 'تم التوصيل';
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
      return AdminPalette.emerald;
    case 'cancelled':
    case 'refunded':
      return AdminPalette.danger;
    case 'ready_for_pickup':
    case 'on_the_way':
    case 'pickup_store':
      return AdminPalette.blue;
    case 'pending_merchant':
    case 'awaiting_quote':
    case 'preparing':
      return AdminPalette.orange;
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
      return AdminPalette.danger;
    case 'important':
      return AdminPalette.orange;
    default:
      return AdminPalette.blue;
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

String taskStatusLabelAr(String status) {
  switch (status) {
    case 'new':
      return 'جديدة';
    case 'in_progress':
      return 'قيد التنفيذ';
    case 'completed':
      return 'مكتملة';
    case 'delayed':
      return 'متأخرة';
    default:
      return status;
  }
}

Color taskStatusColor(String status) {
  switch (status) {
    case 'new':
      return AdminPalette.blue;
    case 'in_progress':
      return AdminPalette.orange;
    case 'completed':
      return AdminPalette.emerald;
    case 'delayed':
      return AdminPalette.danger;
    default:
      return AdminColors.muted;
  }
}

String taskTypeLabelAr(String type) {
  switch (type) {
    case 'orders':
      return 'الطلبات';
    case 'fleet':
      return 'الكباتن والأسطول';
    case 'merchants':
      return 'المتاجر والتجهيز';
    case 'support':
      return 'الدعم الفني';
    case 'complaints':
      return 'الشكاوى';
    case 'finance':
      return 'المالية';
    case 'settlements':
      return 'التسويات';
    default:
      return 'عام';
  }
}

String roleLabelAr(String roleCode) {
  switch (roleCode) {
    case 'super_admin':
      return 'السوبر أدمن';
    case 'operations_manager':
      return 'مدير تشغيلي';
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

String formatRelativeAr(dynamic raw) {
  if (raw == null) return 'الآن';
  final s = raw.toString().trim();
  if (s.isEmpty) return 'الآن';
  final dt = DateTime.tryParse(s.replaceFirst(' ', 'T'));
  if (dt == null) return s;
  final diff = DateTime.now().difference(dt.toLocal());
  if (diff.inSeconds < 60) return 'الآن';
  if (diff.inMinutes < 60) return 'منذ ${diff.inMinutes} دقيقة';
  if (diff.inHours < 24) return 'منذ ${diff.inHours} ساعة';
  return 'منذ ${diff.inDays} يوم';
}

class OtlobhaBrandMark extends StatelessWidget {
  final double size;
  final bool showSubtitle;
  final String subtitle;

  const OtlobhaBrandMark({
    super.key,
    this.size = 34,
    this.showSubtitle = true,
    this.subtitle = 'لوحة التحكم الإدارية',
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'اطلبها',
              style: TextStyle(
                color: p.ink,
                fontSize: size * 0.62,
                fontWeight: FontWeight.w900,
                height: 1.0,
              ),
            ),
            if (showSubtitle)
              Text(
                subtitle,
                style: TextStyle(
                  color: p.muted,
                  fontSize: 10.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
          ],
        ),
        const SizedBox(width: 8),
        Stack(
          alignment: Alignment.center,
          children: [
            Container(
              width: size,
              height: size,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [Color(0xFFFF9F1C), AdminPalette.orangeDeep],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: BorderRadius.circular(size * 0.32),
                boxShadow: [
                  BoxShadow(
                    color: AdminPalette.orange.withValues(alpha: 0.38),
                    blurRadius: 10,
                    offset: const Offset(0, 3),
                  ),
                ],
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(size * 0.32),
                child: Image.asset(
                  'assets/images/otlobha_logo.jpg',
                  width: size,
                  height: size,
                  fit: BoxFit.cover,
                  errorBuilder: (_, __, ___) =>
                      Icon(Icons.location_on_rounded, color: Colors.white, size: size * 0.66),
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class AdminSurfaceCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final Color? borderColor;

  const AdminSurfaceCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(14),
    this.onTap,
    this.borderColor,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final box = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: borderColor ?? p.border, width: 1),
        boxShadow: p.isDark
            ? [
                BoxShadow(
                  color: Colors.black.withValues(alpha: 0.24),
                  blurRadius: 14,
                  offset: const Offset(0, 6),
                ),
              ]
            : [
                BoxShadow(
                  color: const Color(0xFF1E293B).withValues(alpha: 0.06),
                  blurRadius: 12,
                  offset: const Offset(0, 4),
                ),
              ],
      ),
      child: child,
    );
    if (onTap == null) return box;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(18),
        child: box,
      ),
    );
  }
}

class StatusPill extends StatelessWidget {
  final String text;
  final Color color;
  final bool solid;

  const StatusPill({
    super.key,
    required this.text,
    required this.color,
    this.solid = false,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: solid ? color : color.withValues(alpha: isDark ? 0.22 : 0.13),
        borderRadius: BorderRadius.circular(20),
        border: solid ? null : Border.all(color: color.withValues(alpha: isDark ? 0.55 : 0.35)),
      ),
      child: Text(
        text,
        style: TextStyle(
          color: solid ? Colors.white : (isDark ? Color.lerp(color, Colors.white, 0.35) : color),
          fontSize: 11.5,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

class GradientKpiCard extends StatelessWidget {
  final String title;
  final String value;
  final IconData icon;
  final List<Color> gradient;
  final String? badgeText;
  final VoidCallback? onTap;

  const GradientKpiCard({
    super.key,
    required this.title,
    required this.value,
    required this.icon,
    required this.gradient,
    this.badgeText,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(18),
        child: Container(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              colors: gradient,
              begin: Alignment.topRight,
              end: Alignment.bottomLeft,
            ),
            borderRadius: BorderRadius.circular(18),
            boxShadow: [
              BoxShadow(
                color: gradient.first.withValues(alpha: 0.32),
                blurRadius: 12,
                offset: const Offset(0, 5),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(18),
            child: Stack(
              children: [
                Positioned.fill(
                  child: CustomPaint(
                    painter: _CardWavePainter(Colors.white.withValues(alpha: 0.18)),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Icon(icon, color: Colors.white, size: 22),
                      const SizedBox(height: 6),
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          value,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 20,
                            fontWeight: FontWeight.w900,
                            height: 1.1,
                          ),
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        title,
                        textAlign: TextAlign.center,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.92),
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      if (badgeText != null && badgeText!.isNotEmpty) ...[
                        const SizedBox(height: 3),
                        Text(
                          badgeText!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.85),
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _CardWavePainter extends CustomPainter {
  final Color color;
  const _CardWavePainter(this.color);

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.fill;
    final path = Path()
      ..moveTo(0, size.height * 0.78)
      ..quadraticBezierTo(
        size.width * 0.25,
        size.height * 0.64,
        size.width * 0.52,
        size.height * 0.78,
      )
      ..quadraticBezierTo(
        size.width * 0.78,
        size.height * 0.92,
        size.width,
        size.height * 0.72,
      )
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(covariant _CardWavePainter oldDelegate) => oldDelegate.color != color;
}

class QuickActionGradientTile extends StatelessWidget {
  final String label;
  final IconData icon;
  final List<Color> gradient;
  final VoidCallback onTap;

  const QuickActionGradientTile({
    super.key,
    required this.label,
    required this.icon,
    required this.gradient,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
          decoration: BoxDecoration(
            gradient: LinearGradient(
              colors: gradient,
              begin: Alignment.topRight,
              end: Alignment.bottomLeft,
            ),
            borderRadius: BorderRadius.circular(16),
            boxShadow: [
              BoxShadow(
                color: gradient.first.withValues(alpha: 0.28),
                blurRadius: 10,
                offset: const Offset(0, 4),
              ),
            ],
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, color: Colors.white, size: 24),
              const SizedBox(height: 6),
              Text(
                label,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 11.5,
                  fontWeight: FontWeight.w800,
                  height: 1.2,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class OrdersPerformanceChartCard extends StatelessWidget {
  final List<Map<String, dynamic>> series;
  final int growthPct;

  const OrdersPerformanceChartCard({
    super.key,
    required this.series,
    required this.growthPct,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final points = series.isNotEmpty
        ? series
        : const [
            {'label_ar': 'السبت', 'count': 0},
            {'label_ar': 'الأحد', 'count': 0},
            {'label_ar': 'الإثنين', 'count': 0},
            {'label_ar': 'الثلاثاء', 'count': 0},
            {'label_ar': 'الأربعاء', 'count': 0},
            {'label_ar': 'الخميس', 'count': 0},
            {'label_ar': 'الجمعة', 'count': 0},
          ];

    final counts = points.map((e) => double.tryParse('${e['count'] ?? 0}') ?? 0.0).toList();
    final maxVal = counts.fold<double>(4.0, (prev, v) => math.max(prev, v));
    final isPositive = growthPct >= 0;

    return AdminSurfaceCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.bar_chart_rounded, color: AdminPalette.purpleGlow, size: 20),
              const SizedBox(width: 6),
              Text(
                'أداء الطلبات',
                style: TextStyle(color: p.ink, fontSize: 15, fontWeight: FontWeight.w800),
              ),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: p.surfaceAlt,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: p.border),
                ),
                child: Text(
                  'آخر 7 أيام',
                  style: TextStyle(color: p.muted, fontSize: 11.5, fontWeight: FontWeight.w700),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: (isPositive ? AdminPalette.emerald : AdminPalette.danger).withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: (isPositive ? AdminPalette.emerald : AdminPalette.danger).withValues(alpha: 0.45),
                  ),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      isPositive ? Icons.arrow_upward_rounded : Icons.arrow_downward_rounded,
                      size: 13,
                      color: isPositive ? AdminPalette.emerald : AdminPalette.danger,
                    ),
                    const SizedBox(width: 3),
                    Text(
                      '${growthPct.abs()}%',
                      style: TextStyle(
                        color: isPositive ? AdminPalette.emerald : AdminPalette.danger,
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                'إجمالي الأسبوع: ${counts.fold<int>(0, (s, v) => s + v.round())} طلب',
                style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w600),
              ),
            ],
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 125,
            child: CustomPaint(
              painter: _OrdersAreaChartPainter(
                values: counts,
                maxVal: maxVal,
                gridColor: p.border.withValues(alpha: 0.55),
                lineColor: AdminPalette.purpleGlow,
                fillTop: AdminPalette.purpleBright.withValues(alpha: p.isDark ? 0.45 : 0.28),
                fillBottom: AdminPalette.purpleBright.withValues(alpha: 0.02),
              ),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: points.map((pt) {
              return Expanded(
                child: Text(
                  (pt['label_ar'] ?? '').toString(),
                  textAlign: TextAlign.center,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(color: p.muted, fontSize: 10.5, fontWeight: FontWeight.w600),
                ),
              );
            }).toList(),
          ),
        ],
      ),
    );
  }
}

class _OrdersAreaChartPainter extends CustomPainter {
  final List<double> values;
  final double maxVal;
  final Color gridColor;
  final Color lineColor;
  final Color fillTop;
  final Color fillBottom;

  const _OrdersAreaChartPainter({
    required this.values,
    required this.maxVal,
    required this.gridColor,
    required this.lineColor,
    required this.fillTop,
    required this.fillBottom,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 0.8;

    for (var i = 0; i <= 3; i++) {
      final y = size.height * (i / 3);
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    if (values.isEmpty) return;
    final count = values.length;
    final stepX = count > 1 ? size.width / (count - 1) : size.width;
    final pts = <Offset>[];
    for (var i = 0; i < count; i++) {
      final norm = (values[i] / (maxVal <= 0 ? 1 : maxVal)).clamp(0.0, 1.0);
      final x = i * stepX;
      final y = size.height - 10 - norm * (size.height - 22);
      pts.add(Offset(x, y));
    }

    final linePath = Path()..moveTo(pts.first.dx, pts.first.dy);
    for (var i = 1; i < pts.length; i++) {
      final prev = pts[i - 1];
      final cur = pts[i];
      final midX = (prev.dx + cur.dx) / 2;
      linePath.cubicTo(midX, prev.dy, midX, cur.dy, cur.dx, cur.dy);
    }

    final fillPath = Path.from(linePath)
      ..lineTo(pts.last.dx, size.height)
      ..lineTo(pts.first.dx, size.height)
      ..close();

    final fillPaint = Paint()
      ..shader = LinearGradient(
        colors: [fillTop, fillBottom],
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
      ).createShader(Rect.fromLTWH(0, 0, size.width, size.height));
    canvas.drawPath(fillPath, fillPaint);

    final strokePaint = Paint()
      ..color = lineColor
      ..strokeWidth = 2.6
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawPath(linePath, strokePaint);

    final dotOuter = Paint()..color = lineColor;
    final dotInner = Paint()..color = Colors.white;
    for (final pt in pts) {
      canvas.drawCircle(pt, 4.4, dotOuter);
      canvas.drawCircle(pt, 2.2, dotInner);
    }
  }

  @override
  bool shouldRepaint(covariant _OrdersAreaChartPainter oldDelegate) =>
      oldDelegate.values != values || oldDelegate.maxVal != maxVal || oldDelegate.gridColor != gridColor;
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
    final p = AdminPalette.of(context);
    return AdminSurfaceCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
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
                  color: color.withValues(alpha: p.isDark ? 0.22 : 0.12),
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Icon(icon, color: color, size: 20),
              ),
              if (onTap != null)
                Icon(Icons.chevron_left, size: 18, color: p.muted),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            value,
            style: TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w800,
              color: p.ink,
            ),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: 2),
          Text(
            title,
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.muted),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          if (subtitle != null && subtitle!.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              subtitle!,
              style: TextStyle(fontSize: 11, color: color, fontWeight: FontWeight.w700),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ],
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
    final p = AdminPalette.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                color: AdminPalette.purple.withValues(alpha: p.isDark ? 0.22 : 0.10),
                shape: BoxShape.circle,
              ),
              child: Icon(icon, size: 38, color: AdminPalette.purpleGlow),
            ),
            const SizedBox(height: 14),
            Text(
              title,
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: p.ink),
            ),
            const SizedBox(height: 6),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 13, color: p.muted),
            ),
          ],
        ),
      ),
    );
  }
}

// =============================================================================
// High-Fidelity Mockup UI Components (Matching Reference Screens 1..4)
// =============================================================================

/// Glowing gradient KPI tile with optional top corner count badge and subtle bar silhouette.
class MockupKpiTile extends StatelessWidget {
  final String title;
  final String value;
  final IconData icon;
  final List<Color> gradient;
  final String? trendText;
  final bool trendPositive;
  final int? cornerBadge;
  final VoidCallback? onTap;

  const MockupKpiTile({
    super.key,
    required this.title,
    required this.value,
    required this.icon,
    required this.gradient,
    this.trendText,
    this.trendPositive = true,
    this.cornerBadge,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Stack(
      clipBehavior: Clip.none,
      children: [
        Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(18),
            child: Container(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  colors: gradient,
                  begin: Alignment.topRight,
                  end: Alignment.bottomLeft,
                ),
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: Colors.white.withValues(alpha: 0.22), width: 1),
                boxShadow: [
                  BoxShadow(
                    color: gradient.first.withValues(alpha: 0.34),
                    blurRadius: 12,
                    offset: const Offset(0, 5),
                  ),
                ],
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(18),
                child: Stack(
                  children: [
                    Positioned(
                      left: 6,
                      bottom: 4,
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          _miniBar(10),
                          const SizedBox(width: 3),
                          _miniBar(16),
                          const SizedBox(width: 3),
                          _miniBar(22),
                          const SizedBox(width: 3),
                          _miniBar(28),
                        ],
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Text(
                                  title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    color: Colors.white.withValues(alpha: 0.92),
                                    fontSize: 11,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                FittedBox(
                                  fit: BoxFit.scaleDown,
                                  alignment: Alignment.centerRight,
                                  child: Text(
                                    value,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 22,
                                      fontWeight: FontWeight.w900,
                                      height: 1.05,
                                    ),
                                  ),
                                ),
                                if (trendText != null && trendText!.isNotEmpty) ...[
                                  const SizedBox(height: 3),
                                  Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(
                                        trendPositive
                                            ? Icons.arrow_upward_rounded
                                            : Icons.arrow_downward_rounded,
                                        size: 11,
                                        color: trendPositive
                                            ? const Color(0xFF86EFAC)
                                            : const Color(0xFFFCA5A5),
                                      ),
                                      const SizedBox(width: 2),
                                      Text(
                                        trendText!,
                                        style: TextStyle(
                                          color: trendPositive
                                              ? const Color(0xFF86EFAC)
                                              : const Color(0xFFFCA5A5),
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          ),
                          const SizedBox(width: 6),
                          Container(
                            width: 36,
                            height: 36,
                            decoration: BoxDecoration(
                              color: Colors.white.withValues(alpha: 0.18),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Icon(icon, color: Colors.white, size: 20),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
        if (cornerBadge != null && cornerBadge! > 0)
          Positioned(
            top: -5,
            right: -4,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(
                color: AdminPalette.danger,
                borderRadius: BorderRadius.circular(99),
                border: Border.all(color: Colors.white, width: 1.2),
              ),
              child: Text(
                cornerBadge! > 99 ? '99+' : '$cornerBadge',
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 10,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _miniBar(double h) => Container(
        width: 4.5,
        height: h,
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.14),
          borderRadius: BorderRadius.circular(3),
        ),
      );
}

/// Sleek dark-navy / light card with a glowing colored vertical status strip on the RTL start edge.
class StatusAccentCard extends StatelessWidget {
  final Widget child;
  final Color accentColor;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;

  const StatusAccentCard({
    super.key,
    required this.child,
    required this.accentColor,
    this.padding = const EdgeInsets.all(12),
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final card = Container(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: accentColor.withValues(alpha: p.isDark ? 0.42 : 0.28), width: 1),
        boxShadow: [
          BoxShadow(
            color: (p.isDark ? Colors.black : const Color(0xFF1E293B)).withValues(alpha: p.isDark ? 0.28 : 0.06),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(15),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                width: 4.5,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [accentColor, accentColor.withValues(alpha: 0.55)],
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                  ),
                ),
              ),
              Expanded(
                child: Padding(
                  padding: padding,
                  child: child,
                ),
              ),
            ],
          ),
        ),
      ),
    );
    if (onTap == null) return card;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: card,
      ),
    );
  }
}

/// Dusk skyline section header banner matching Mockups 2 & 3.
class SkylineSectionBanner extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final Color iconColor;
  final Widget? trailing;

  const SkylineSectionBanner({
    super.key,
    required this.title,
    required this.subtitle,
    required this.icon,
    this.iconColor = AdminPalette.orange,
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 76,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(18),
        gradient: const LinearGradient(
          colors: [Color(0xFF1A1446), Color(0xFF450A0A), Color(0xFF1E2B6B)],
          begin: Alignment.topRight,
          end: Alignment.bottomLeft,
        ),
        border: Border.all(color: AdminPalette.purpleGlow.withValues(alpha: 0.35)),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(17),
        child: Stack(
          children: [
            Positioned.fill(
              child: CustomPaint(painter: _SkylineSilhouettePainter()),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(
                children: [
                  Container(
                    width: 42,
                    height: 42,
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        colors: [iconColor, Color.lerp(iconColor, AdminPalette.purple, 0.45)!],
                      ),
                      borderRadius: BorderRadius.circular(13),
                      boxShadow: [
                        BoxShadow(
                          color: iconColor.withValues(alpha: 0.4),
                          blurRadius: 10,
                          offset: const Offset(0, 3),
                        ),
                      ],
                    ),
                    child: Icon(icon, color: Colors.white, size: 22),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.8),
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (trailing != null) trailing!,
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SkylineSilhouettePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()..color = const Color(0xFF0A0E24).withValues(alpha: 0.55);
    final bars = [
      [0.02, 0.42, 0.045],
      [0.08, 0.28, 0.04],
      [0.14, 0.52, 0.05],
      [0.21, 0.34, 0.04],
      [0.28, 0.62, 0.045],
      [0.72, 0.55, 0.045],
      [0.78, 0.36, 0.04],
      [0.84, 0.68, 0.05],
      [0.91, 0.45, 0.05],
    ];
    for (final b in bars) {
      final x = size.width * b[0];
      final h = size.height * b[1];
      final w = size.width * b[2];
      canvas.drawRRect(
        RRect.fromRectAndCorners(
          Rect.fromLTWH(x, size.height - h, w, h),
          topLeft: const Radius.circular(3),
          topRight: const Radius.circular(3),
        ),
        p,
      );
    }
    final glow = Paint()
      ..shader = RadialGradient(
        colors: [AdminPalette.orange.withValues(alpha: 0.28), Colors.transparent],
      ).createShader(Rect.fromCircle(center: Offset(size.width * 0.16, size.height), radius: size.height * 1.1));
    canvas.drawCircle(Offset(size.width * 0.16, size.height), size.height * 1.1, glow);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class DonutSegmentData {
  final String label;
  final int count;
  final Color color;

  const DonutSegmentData({
    required this.label,
    required this.count,
    required this.color,
  });
}

/// Multi-segment glowing Donut Chart card matching Mockups 2 & 3.
class DonutStatusChart extends StatelessWidget {
  final String title;
  final String centerNumber;
  final String centerLabel;
  final List<DonutSegmentData> segments;

  const DonutStatusChart({
    super.key,
    required this.title,
    required this.centerNumber,
    required this.centerLabel,
    required this.segments,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return AdminSurfaceCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.donut_large_rounded, color: AdminPalette.purpleGlow, size: 18),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  title,
                  style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: segments.map((s) {
                    return Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(
                        children: [
                          Container(
                            width: 9,
                            height: 9,
                            decoration: BoxDecoration(color: s.color, shape: BoxShape.circle),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              s.label,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700),
                            ),
                          ),
                          Text(
                            '${s.count}',
                            style: TextStyle(color: p.ink, fontSize: 13, fontWeight: FontWeight.w900),
                          ),
                        ],
                      ),
                    );
                  }).toList(),
                ),
              ),
              const SizedBox(width: 14),
              SizedBox(
                width: 92,
                height: 92,
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    CustomPaint(
                      size: const Size(92, 92),
                      painter: _DonutRingPainter(
                        segments: segments,
                        trackColor: p.border.withValues(alpha: 0.45),
                      ),
                    ),
                    Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          centerNumber,
                          style: TextStyle(
                            color: p.ink,
                            fontSize: 18,
                            fontWeight: FontWeight.w900,
                            height: 1.0,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          centerLabel,
                          style: TextStyle(
                            color: p.muted,
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _DonutRingPainter extends CustomPainter {
  final List<DonutSegmentData> segments;
  final Color trackColor;

  const _DonutRingPainter({required this.segments, required this.trackColor});

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = (math.min(size.width, size.height) / 2) - 8;
    const stroke = 11.0;

    final trackPaint = Paint()
      ..color = trackColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    canvas.drawCircle(center, radius, trackPaint);

    final total = segments.fold<int>(0, (sum, s) => sum + math.max(0, s.count));
    if (total <= 0) return;

    var startAngle = -math.pi / 2;
    const gap = 0.05;
    for (final seg in segments) {
      if (seg.count <= 0) continue;
      final sweep = (seg.count / total) * (2 * math.pi);
      final drawSweep = math.max(0.05, sweep - gap);
      final paint = Paint()
        ..color = seg.color
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke
        ..strokeCap = StrokeCap.round;
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: radius),
        startAngle,
        drawSweep,
        false,
        paint,
      );
      startAngle += sweep;
    }
  }

  @override
  bool shouldRepaint(covariant _DonutRingPainter oldDelegate) =>
      oldDelegate.segments != segments || oldDelegate.trackColor != trackColor;
}

class GeoMapPinData {
  final String label;
  final String subtitle;
  final Color color;
  final double? lat;
  final double? lng;
  final IconData icon;

  const GeoMapPinData({
    required this.label,
    required this.subtitle,
    required this.color,
    this.lat,
    this.lng,
    this.icon = Icons.location_on_rounded,
  });
}

/// Interactive stylized geo-map preview card with live pins, route line, callout, and action CTA (Mockups 1, 2, 3).
class LiveGeoMapPreviewCard extends StatelessWidget {
  final List<GeoMapPinData> pins;
  final String? badgeText;
  final String? calloutTitle;
  final String? calloutSubtitle;
  final Color calloutColor;
  final bool showRouteLine;
  final String buttonLabel;
  final VoidCallback? onOpenMap;
  final double height;

  const LiveGeoMapPreviewCard({
    super.key,
    required this.pins,
    this.badgeText,
    this.calloutTitle,
    this.calloutSubtitle,
    this.calloutColor = AdminPalette.emerald,
    this.showRouteLine = false,
    this.buttonLabel = 'عرض الخريطة',
    this.onOpenMap,
    this.height = 148,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Container(
      height: height,
      decoration: BoxDecoration(
        color: p.isDark ? const Color(0xFF141E3E) : const Color(0xFFFFEBC2),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: p.border),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(17),
        child: Stack(
          children: [
            Positioned.fill(
              child: CustomPaint(
                painter: _StylizedMapGridPainter(
                  isDark: p.isDark,
                  showRoute: showRouteLine,
                ),
              ),
            ),
            // Positioned pins distributed cleanly using real lat/lng or safe layout
            ..._buildPinWidgets(),
            if (badgeText != null && badgeText!.isNotEmpty)
              Positioned(
                top: 10,
                left: 10,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: const Color(0xFF20150C).withValues(alpha: 0.88),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: AdminPalette.purpleGlow.withValues(alpha: 0.55)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.route_rounded, color: AdminPalette.purpleGlow, size: 13),
                      const SizedBox(width: 5),
                      Text(
                        badgeText!,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            if (calloutTitle != null && calloutTitle!.isNotEmpty)
              Positioned(
                top: 10,
                right: 10,
                child: Container(
                  constraints: const BoxConstraints(maxWidth: 185),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                  decoration: BoxDecoration(
                    color: const Color(0xFF20150C).withValues(alpha: 0.90),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: calloutColor.withValues(alpha: 0.5)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        calloutTitle!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11.5,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      if (calloutSubtitle != null && calloutSubtitle!.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: 6,
                              height: 6,
                              decoration: BoxDecoration(color: calloutColor, shape: BoxShape.circle),
                            ),
                            const SizedBox(width: 5),
                            Flexible(
                              child: Text(
                                calloutSubtitle!,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: calloutColor,
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            if (onOpenMap != null)
              Positioned(
                bottom: 10,
                left: 10,
                child: Material(
                  color: Colors.transparent,
                  child: InkWell(
                    onTap: onOpenMap,
                    borderRadius: BorderRadius.circular(20),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          colors: [AdminPalette.purple, AdminPalette.purpleBright],
                        ),
                        borderRadius: BorderRadius.circular(20),
                        boxShadow: [
                          BoxShadow(
                            color: AdminPalette.purple.withValues(alpha: 0.45),
                            blurRadius: 8,
                          ),
                        ],
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.map_rounded, color: Colors.white, size: 14),
                          const SizedBox(width: 5),
                          Text(
                            buttonLabel,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 11.5,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  List<Widget> _buildPinWidgets() {
    final visible = pins.take(5).toList();
    final anchors = <Offset>[
      const Offset(0.20, 0.48),
      const Offset(0.76, 0.46),
      const Offset(0.48, 0.66),
      const Offset(0.36, 0.30),
      const Offset(0.64, 0.72),
    ];
    return List.generate(visible.length, (idx) {
      final pin = visible[idx];
      final anchor = anchors[idx % anchors.length];
      return Align(
        alignment: Alignment(anchor.dx * 2 - 1, anchor.dy * 2 - 1),
        child: Container(
          padding: const EdgeInsets.all(6),
          decoration: BoxDecoration(
            color: pin.color,
            shape: BoxShape.circle,
            border: Border.all(color: Colors.white, width: 2),
            boxShadow: [
              BoxShadow(
                color: pin.color.withValues(alpha: 0.6),
                blurRadius: 10,
                spreadRadius: 1,
              ),
            ],
          ),
          child: Icon(pin.icon, color: Colors.white, size: 14),
        ),
      );
    });
  }
}

class _StylizedMapGridPainter extends CustomPainter {
  final bool isDark;
  final bool showRoute;

  const _StylizedMapGridPainter({required this.isDark, required this.showRoute});

  @override
  void paint(Canvas canvas, Size size) {
    final roadMinor = Paint()
      ..color = (isDark ? const Color(0xFF3D2917) : const Color(0xFFCBD5E1)).withValues(alpha: 0.55)
      ..strokeWidth = 1.1;
    final roadMajor = Paint()
      ..color = (isDark ? const Color(0xFF6B4A2A) : const Color(0xFF94A3B8)).withValues(alpha: 0.65)
      ..strokeWidth = 2.6;
    final highway = Paint()
      ..color = AdminPalette.orange.withValues(alpha: isDark ? 0.42 : 0.32)
      ..strokeWidth = 3.0;

    for (var i = 1; i <= 5; i++) {
      final x = size.width * (i / 6);
      canvas.drawLine(Offset(x, 0), Offset(x + 18, size.height), roadMinor);
    }
    for (var j = 1; j <= 4; j++) {
      final y = size.height * (j / 5);
      canvas.drawLine(Offset(0, y), Offset(size.width, y - 10), roadMinor);
    }

    canvas.drawLine(Offset(0, size.height * 0.32), Offset(size.width, size.height * 0.68), highway);
    canvas.drawLine(Offset(size.width * 0.28, 0), Offset(size.width * 0.62, size.height), roadMajor);

    if (showRoute) {
      final routePath = Path()
        ..moveTo(size.width * 0.20, size.height * 0.48)
        ..lineTo(size.width * 0.34, size.height * 0.36)
        ..lineTo(size.width * 0.46, size.height * 0.64)
        ..lineTo(size.width * 0.62, size.height * 0.52)
        ..lineTo(size.width * 0.76, size.height * 0.46);
      final glowPaint = Paint()
        ..color = AdminPalette.purpleGlow.withValues(alpha: 0.45)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 8
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round;
      final linePaint = Paint()
        ..color = AdminPalette.purpleBright
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3.2
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round;
      canvas.drawPath(routePath, glowPaint);
      canvas.drawPath(routePath, linePaint);
    }
  }

  @override
  bool shouldRepaint(covariant _StylizedMapGridPainter oldDelegate) =>
      oldDelegate.isDark != isDark || oldDelegate.showRoute != showRoute;
}

/// Glowing 4-step horizontal order stepper matching Mockup 1, with per-stage transition durations.
class HorizontalOrderStepper extends StatelessWidget {
  final int activeIndex; // 0: جديد, 1: التجهيز, 2: مع الكابتن, 3: مكتمل
  final bool isCancelled;
  final List<String?>? stepDurations;
  final List<bool>? stepDelayed;
  final List<bool>? stepOngoing;

  const HorizontalOrderStepper({
    super.key,
    required this.activeIndex,
    this.isCancelled = false,
    this.stepDurations,
    this.stepDelayed,
    this.stepOngoing,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final steps = const [
      (Icons.shopping_cart_rounded, 'جديد'),
      (Icons.storefront_rounded, 'التجهيز'),
      (Icons.two_wheeler_rounded, 'مع الكابتن'),
      (Icons.check_rounded, 'مكتمل'),
    ];

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: List.generate(steps.length * 2 - 1, (idx) {
        if (idx.isOdd) {
          final stepLeft = idx ~/ 2;
          final passed = !isCancelled && activeIndex > stepLeft;
          return Expanded(
            child: Container(
              height: 3,
              margin: const EdgeInsets.only(top: 16),
              decoration: BoxDecoration(
                gradient: passed
                    ? const LinearGradient(colors: [AdminPalette.purpleGlow, AdminPalette.orange])
                    : null,
                color: passed ? null : p.border,
                borderRadius: BorderRadius.circular(4),
              ),
            ),
          );
        }
        final stepIdx = idx ~/ 2;
        final item = steps[stepIdx];
        final isCurrent = !isCancelled && activeIndex == stepIdx;
        final isDone = !isCancelled && activeIndex > stepIdx;
        final durText = (stepDurations != null && stepIdx < stepDurations!.length)
            ? (stepDurations![stepIdx] ?? '').trim()
            : '';
        final isDelayed = (stepDelayed != null && stepIdx < stepDelayed!.length) && stepDelayed![stepIdx];
        final isOngoing = (stepOngoing != null && stepIdx < stepOngoing!.length) && stepOngoing![stepIdx];

        final circleColor = isCancelled
            ? AdminPalette.danger.withValues(alpha: 0.25)
            : isDelayed && isCurrent
                ? AdminPalette.danger
                : isCurrent
                    ? AdminPalette.purpleBright
                    : isDone
                        ? AdminPalette.emerald
                        : p.surfaceAlt;

        final badgeColor = isDelayed
            ? AdminPalette.danger
            : isOngoing
                ? AdminPalette.orange
                : isDone || (stepIdx == 3 && activeIndex == 3 && !isCancelled)
                    ? AdminPalette.emerald
                    : p.muted;

        return SizedBox(
          width: 68,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: circleColor,
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: isDelayed && isCurrent
                        ? AdminPalette.danger
                        : isCurrent
                            ? AdminPalette.purpleGlow
                            : isDone
                                ? AdminPalette.emerald
                                : p.border,
                    width: isCurrent ? 2 : 1,
                  ),
                  boxShadow: isCurrent
                      ? [
                          BoxShadow(
                            color: (isDelayed ? AdminPalette.danger : AdminPalette.purpleBright)
                                .withValues(alpha: 0.55),
                            blurRadius: 10,
                          ),
                        ]
                      : null,
                ),
                child: Icon(
                  item.$1,
                  size: 16,
                  color: (isCurrent || isDone) ? Colors.white : p.muted,
                ),
              ),
              const SizedBox(height: 5),
              Text(
                item.$2,
                textAlign: TextAlign.center,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: isCurrent ? FontWeight.w900 : FontWeight.w700,
                  color: isCurrent ? p.ink : p.muted,
                ),
              ),
              if (durText.isNotEmpty) ...[
                const SizedBox(height: 4),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                  decoration: BoxDecoration(
                    color: durText == '—'
                        ? p.surfaceAlt
                        : badgeColor.withValues(alpha: p.isDark ? 0.2 : 0.13),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(
                      color: durText == '—'
                          ? p.border
                          : badgeColor.withValues(alpha: p.isDark ? 0.5 : 0.35),
                      width: 0.8,
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      if (durText != '—') ...[
                        Icon(
                          isDelayed ? Icons.warning_amber_rounded : Icons.schedule_rounded,
                          size: 9.5,
                          color: badgeColor,
                        ),
                        const SizedBox(width: 2),
                      ],
                      Flexible(
                        child: Text(
                          durText,
                          textAlign: TextAlign.center,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 9,
                            fontWeight: FontWeight.w800,
                            color: durText == '—'
                                ? p.muted
                                : (p.isDark ? Color.lerp(badgeColor, Colors.white, 0.35) : badgeColor),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        );
      }),
    );
  }
}

/// Compact glowing gradient action button matching Mockup 1 bottom buttons & Mockup 2/3/4 row CTAs.
class GlowingActionPillButton extends StatelessWidget {
  final String label;
  final String? subtitle;
  final IconData icon;
  final List<Color> gradient;
  final VoidCallback? onTap;
  final bool compact;

  const GlowingActionPillButton({
    super.key,
    required this.label,
    this.subtitle,
    required this.icon,
    required this.gradient,
    this.onTap,
    this.compact = false,
  });

  @override
  Widget build(BuildContext context) {
    final disabled = onTap == null;
    return Opacity(
      opacity: disabled ? 0.5 : 1,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(compact ? 12 : 14),
          child: Container(
            padding: EdgeInsets.symmetric(
              horizontal: compact ? 10 : 12,
              vertical: compact ? 7 : 10,
            ),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: gradient,
                begin: Alignment.topRight,
                end: Alignment.bottomLeft,
              ),
              borderRadius: BorderRadius.circular(compact ? 12 : 14),
              border: Border.all(color: Colors.white.withValues(alpha: 0.22)),
              boxShadow: [
                BoxShadow(
                  color: gradient.first.withValues(alpha: 0.32),
                  blurRadius: 8,
                  offset: const Offset(0, 3),
                ),
              ],
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              mainAxisSize: compact ? MainAxisSize.min : MainAxisSize.max,
              children: [
                Icon(icon, color: Colors.white, size: compact ? 15 : 18),
                const SizedBox(width: 6),
                Flexible(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: Colors.white,
                          fontSize: compact ? 11.5 : 12.5,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      if (subtitle != null && subtitle!.isNotEmpty)
                        Text(
                          subtitle!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.85),
                            fontSize: 9.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}


/// حركة فتح الصفحة المعتمدة: العناصر تظهر واحدة واحدة من تحت لفوق بهدوء.
class StaggeredEntrance extends StatelessWidget {
  final int index;
  final Widget child;
  const StaggeredEntrance({super.key, required this.index, required this.child});

  @override
  Widget build(BuildContext context) {
    final delay = Duration(milliseconds: 70 * index.clamp(0, 8));
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 520) + delay,
      curve: Curves.easeOutCubic,
      builder: (context, t, child) {
        final local = ((t * (520 + delay.inMilliseconds) - delay.inMilliseconds) / 520)
            .clamp(0.0, 1.0);
        return Opacity(
          opacity: local,
          child: Transform.translate(offset: Offset(0, 26 * (1 - local)), child: child),
        );
      },
      child: child,
    );
  }
}

/// دخول ناعم للصفحة كلها عند التنقل بين أقسام الإدارة.
class PageEntrance extends StatelessWidget {
  final Widget child;
  const PageEntrance({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 380),
      curve: Curves.easeOutCubic,
      builder: (context, t, child) => Opacity(
        opacity: t,
        child: Transform.translate(offset: Offset(0, 18 * (1 - t)), child: child),
      ),
      child: child,
    );
  }
}
