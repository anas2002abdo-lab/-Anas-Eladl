import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../core/admin_theme.dart';

class AdminColors {
  static const Color primary = AdminPalette.purple;
  static const Color primaryDark = Color(0xFF5B21B6);
  static const Color accent = AdminPalette.orange;
  static const Color ink = Color(0xFF0F172A);
  static const Color muted = Color(0xFF94A3B8);
  static const Color canvas = AdminPalette.navyDeep;
  static const Color border = Color(0xFF2A356E);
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
              child: Icon(Icons.location_on_rounded, color: Colors.white, size: size * 0.66),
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
