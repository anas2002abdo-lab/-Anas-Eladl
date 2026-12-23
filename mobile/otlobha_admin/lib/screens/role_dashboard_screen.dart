import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class RoleDashboardScreen extends StatelessWidget {
  final AdminSessionUser user;
  final Map<String, dynamic>? dashboardData;
  final bool loading;
  final Future<void> Function() onRefresh;
  final void Function(String dest) onNavigateTo;
  final void Function(String orderId)? onOpenOrder;

  const RoleDashboardScreen({
    super.key,
    required this.user,
    required this.dashboardData,
    required this.loading,
    required this.onRefresh,
    required this.onNavigateTo,
    this.onOpenOrder,
  });

  int _intVal(Map<String, dynamic>? map, String key) {
    if (map == null) return 0;
    return int.tryParse('${map[key] ?? 0}') ?? 0;
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    if (loading && dashboardData == null) {
      return const Center(child: CircularProgressIndicator());
    }

    final ops = (dashboardData?['operations'] as Map?)?.cast<String, dynamic>();
    final sup = (dashboardData?['support'] as Map?)?.cast<String, dynamic>();
    final fin = (dashboardData?['finance'] as Map?)?.cast<String, dynamic>();
    final alerts = (dashboardData?['alerts'] as Map?)?.cast<String, dynamic>();
    final tasks = (dashboardData?['tasks'] as Map?)?.cast<String, dynamic>();
    final series = (dashboardData?['orders_series_7d'] as List? ?? [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();
    final recentOrders = (dashboardData?['recent_orders'] as List? ?? [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();

    final kpis = _buildRoleKpis(ops, sup, fin, alerts, tasks);
    final quickTiles = _buildQuickTiles();
    final growthPct = _intVal(ops, 'growth_pct');
    final myOpenTasks = _intVal(tasks, 'my_open_count');
    final totalOpenTasks = _intVal(tasks, 'total_open');
    final openAlerts = _intVal(alerts, 'open');

    return RefreshIndicator(
      color: AdminPalette.orange,
      onRefresh: onRefresh,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 8, 14, 24),
        children: [
          // 1. Dusk Skyline Hero Welcome Card (matching reference mockup)
          StaggeredEntrance(index: 0, child: _HeroWelcomeBanner(
            user: user,
            openAlerts: openAlerts,
            openTasks: user.isSuperAdmin ? totalOpenTasks : myOpenTasks,
            onTapTasks: () => onNavigateTo('tasks'),
          )),
          const SizedBox(height: 14),

          // 2. 4 Vibrant Gradient Wave KPI Cards
          StaggeredEntrance(index: 1, child: GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: kpis.length,
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 2,
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              childAspectRatio: 1.48,
            ),
            itemBuilder: (_, idx) => kpis[idx],
          )),
          const SizedBox(height: 14),

          // 3. Orders Performance Glowing Area Chart Card
          if (user.canViewOrders || user.isSuperAdmin) ...[
            StaggeredEntrance(index: 2, child: OrdersPerformanceChartCard(
              series: series,
              growthPct: growthPct,
            )),
            const SizedBox(height: 14),
          ],

          // حالة الكباتن والمتاجر دلوقتي
          if (user.canViewFleet || user.isSuperAdmin) ...[
            StaggeredEntrance(index: 3, child: AdminSurfaceCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.two_wheeler_rounded, color: AdminPalette.brandRed, size: 20),
                      const SizedBox(width: 6),
                      Text(
                        'حالة الكباتن دلوقتي',
                        style: TextStyle(color: p.ink, fontSize: 15, fontWeight: FontWeight.w800),
                      ),
                      const Spacer(),
                      InkWell(
                        onTap: () => onNavigateTo('captains'),
                        borderRadius: BorderRadius.circular(20),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                          decoration: BoxDecoration(
                            color: p.surfaceAlt,
                            borderRadius: BorderRadius.circular(20),
                            border: Border.all(color: p.border),
                          ),
                          child: Text(
                            'كل الكباتن',
                            style: TextStyle(color: p.ink, fontSize: 11.5, fontWeight: FontWeight.w700),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      _captainStat(p, 'متاح', _intVal(ops, 'captains_available'), AdminPalette.emerald),
                      _captainStat(p, 'مشغول', _intVal(ops, 'captains_busy'), AdminPalette.orange),
                      _captainStat(p, 'بانتظار التوثيق', _intVal(ops, 'captains_pending'), AdminPalette.warning),
                      _captainStat(p, 'الإجمالي', _intVal(ops, 'captains_total'), AdminPalette.brandRed),
                    ],
                  ),
                ],
              ),
            )),
            const SizedBox(height: 14),
          ],

          // 4. Quick Management Sections (4 Vibrant Gradient Tiles)
          StaggeredEntrance(index: 3, child: AdminSurfaceCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Icon(Icons.bolt_rounded, color: AdminPalette.orange, size: 20),
                    const SizedBox(width: 6),
                    Text(
                      'أقسام الإدارة السريعة',
                      style: TextStyle(color: p.ink, fontSize: 15, fontWeight: FontWeight.w800),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: quickTiles.length,
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 2,
                    mainAxisSpacing: 10,
                    crossAxisSpacing: 10,
                    childAspectRatio: 1.85,
                  ),
                  itemBuilder: (_, idx) => quickTiles[idx],
                ),
              ],
            ),
          )),
          const SizedBox(height: 14),

          // 5. Latest Orders Live Feed (matching reference mockup)
          if (user.canViewOrders || user.isSuperAdmin)
            StaggeredEntrance(index: 4, child: AdminSurfaceCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.history_rounded, color: AdminPalette.purpleGlow, size: 20),
                      const SizedBox(width: 6),
                      Text(
                        'آخر الطلبات',
                        style: TextStyle(color: p.ink, fontSize: 15, fontWeight: FontWeight.w800),
                      ),
                      const Spacer(),
                      InkWell(
                        onTap: () => onNavigateTo('orders'),
                        borderRadius: BorderRadius.circular(20),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                          decoration: BoxDecoration(
                            color: p.surfaceAlt,
                            borderRadius: BorderRadius.circular(20),
                            border: Border.all(color: p.border),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                'عرض الكل',
                                style: TextStyle(
                                  color: p.ink,
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              const SizedBox(width: 4),
                              Icon(Icons.arrow_back_rounded, size: 14, color: p.muted),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  if (recentOrders.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      child: Text(
                        'لا توجد طلبات مسجلة حتى الآن',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: p.muted, fontSize: 13),
                      ),
                    )
                  else
                    ...recentOrders.take(5).map((ord) {
                      final status = (ord['status'] ?? '').toString();
                      final color = orderStatusColor(status);
                      final isDelivered = status == 'delivered';
                      final ordNum = (ord['order_number'] ?? ord['id'] ?? '').toString();
                      final merchant = (ord['merchant_name'] ?? 'متجر').toString();
                      final customer = (ord['customer_name'] ?? 'عميل').toString();
                      final id = (ord['id'] ?? '').toString();

                      return InkWell(
                        onTap: () {
                          if (onOpenOrder != null && id.isNotEmpty) {
                            onOpenOrder!(id);
                          } else {
                            onNavigateTo('orders');
                          }
                        },
                        borderRadius: BorderRadius.circular(14),
                        child: Container(
                          padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
                          decoration: BoxDecoration(
                            border: Border(bottom: BorderSide(color: p.border.withValues(alpha: 0.6))),
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 38,
                                height: 38,
                                decoration: BoxDecoration(
                                  color: color.withValues(alpha: 0.18),
                                  shape: BoxShape.circle,
                                  border: Border.all(color: color.withValues(alpha: 0.5)),
                                ),
                                child: Icon(
                                  isDelivered ? Icons.check_rounded : Icons.schedule_rounded,
                                  color: color,
                                  size: 20,
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'طلب رقم #$ordNum',
                                      style: TextStyle(
                                        color: p.ink,
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w800,
                                      ),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      '$merchant · $customer',
                                      style: TextStyle(color: p.muted, fontSize: 11.5),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  StatusPill(
                                    text: orderStatusLabelAr(status),
                                    color: color,
                                    solid: true,
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    formatRelativeAr(ord['created_at']),
                                    style: TextStyle(color: p.muted, fontSize: 10.5),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      );
                    }),
                ],
              ),
            )),
        ],
      ),
    );
  }

  List<Widget> _buildRoleKpis(
    Map<String, dynamic>? ops,
    Map<String, dynamic>? sup,
    Map<String, dynamic>? fin,
    Map<String, dynamic>? alerts,
    Map<String, dynamic>? tasks,
  ) {
    if (user.isFinance && !user.isSuperAdmin) {
      return [
        GradientKpiCard(
          title: 'إجمالي المبيعات',
          value: formatMoney(fin?['gmv_total']),
          icon: Icons.account_balance_wallet_rounded,
          gradient: const [Color(0xFFD97706), Color(0xFFB45309)],
          onTap: () => onNavigateTo('finance'),
        ),
        GradientKpiCard(
          title: 'تسويات معلّقة',
          value: '${_intVal(fin, 'pending_settlements')}',
          icon: Icons.payments_rounded,
          gradient: const [Color(0xFFF97316), Color(0xFFEA580C)],
          onTap: () => onNavigateTo('finance'),
        ),
        GradientKpiCard(
          title: 'مهامي المفتوحة',
          value: '${_intVal(tasks, 'my_open_count')}',
          icon: Icons.assignment_turned_in_rounded,
          gradient: const [Color(0xFF10B981), Color(0xFF059669)],
          onTap: () => onNavigateTo('tasks'),
        ),
        GradientKpiCard(
          title: 'التنبيهات النشطة',
          value: '${_intVal(alerts, 'open')}',
          icon: Icons.notifications_active_rounded,
          gradient: const [Color(0xFFD92323), Color(0xFF991B1B)],
          onTap: () => onNavigateTo('alerts'),
        ),
      ];
    }

    if (user.isSupport && !user.isSuperAdmin) {
      return [
        GradientKpiCard(
          title: 'الشكاوى المفتوحة',
          value: '${_intVal(sup, 'open_complaints')}',
          icon: Icons.report_problem_rounded,
          gradient: const [Color(0xFFF97316), Color(0xFFEA580C)],
          onTap: () => onNavigateTo('support'),
        ),
        GradientKpiCard(
          title: 'تذاكر الدعم',
          value: '${_intVal(sup, 'open_tickets')}',
          icon: Icons.support_agent_rounded,
          gradient: const [Color(0xFFD97706), Color(0xFFB45309)],
          onTap: () => onNavigateTo('support'),
        ),
        GradientKpiCard(
          title: 'مهامي المفتوحة',
          value: '${_intVal(tasks, 'my_open_count')}',
          icon: Icons.task_alt_rounded,
          gradient: const [Color(0xFF10B981), Color(0xFF059669)],
          onTap: () => onNavigateTo('tasks'),
        ),
        GradientKpiCard(
          title: 'تنبيهات عاجلة',
          value: '${_intVal(alerts, 'urgent')}',
          icon: Icons.priority_high_rounded,
          gradient: const [Color(0xFFD92323), Color(0xFF991B1B)],
          onTap: () => onNavigateTo('alerts'),
        ),
      ];
    }

    // «رئيسية القيادة»: طلبات وأرباح وكباتن متاحين بأرقام حية من الباك إند
    final growth = _intVal(ops, 'growth_pct');
    return [
      GradientKpiCard(
        title: 'إجمالي الطلبات',
        value: '${_intVal(ops, 'orders_total')}',
        badgeText: 'النهاردة: ${_intVal(ops, 'orders_today')}',
        icon: Icons.shopping_cart_rounded,
        gradient: const [Color(0xFFD97706), Color(0xFFB45309)],
        onTap: () => onNavigateTo('orders'),
      ),
      GradientKpiCard(
        title: 'أرباح المنصة',
        value: formatMoney(fin?['platform_revenue'] ?? fin?['revenue_today']),
        badgeText: 'مبيعات النهاردة: ${formatMoney(fin?['revenue_today'])}',
        icon: Icons.payments_rounded,
        gradient: const [Color(0xFF10B981), Color(0xFF059669)],
        onTap: () => onNavigateTo('finance'),
      ),
      GradientKpiCard(
        title: 'الكباتن المتاحين',
        value: '${_intVal(ops, 'captains_available')}',
        badgeText: 'مشغولين: ${_intVal(ops, 'captains_busy')} من ${_intVal(ops, 'captains_total')}',
        icon: Icons.two_wheeler_rounded,
        gradient: const [Color(0xFFD92323), Color(0xFF991B1B)],
        onTap: () => onNavigateTo('captains'),
      ),
      GradientKpiCard(
        title: 'قيد التنفيذ',
        value: '${_intVal(ops, 'orders_in_progress')}',
        badgeText: 'غير مسند: ${_intVal(ops, 'orders_unassigned')}',
        icon: Icons.schedule_rounded,
        gradient: const [Color(0xFFF97316), Color(0xFFEA580C)],
        onTap: () => onNavigateTo('orders_unassigned'),
      ),
      GradientKpiCard(
        title: 'متاجر مفتوحة',
        value: '${_intVal(ops, 'merchants_open')}',
        badgeText: 'بانتظار الاعتماد: ${_intVal(ops, 'merchants_pending')}',
        icon: Icons.storefront_rounded,
        gradient: const [Color(0xFFB45309), Color(0xFF92400E)],
        onTap: () => onNavigateTo('merchants'),
      ),
      GradientKpiCard(
        title: 'نمو الأداء',
        value: '${growth >= 0 ? '+' : ''}$growth%',
        badgeText: 'مهام مفتوحة: ${_intVal(tasks, user.isSuperAdmin ? 'total_open' : 'my_open_count')}',
        icon: Icons.bar_chart_rounded,
        gradient: const [Color(0xFF991B1B), Color(0xFF7F1D1D)],
        onTap: () => onNavigateTo('tasks'),
      ),
    ];
  }

  Widget _captainStat(AdminPalette p, String label, int value, Color color) {
    return Expanded(
      child: Container(
        margin: const EdgeInsets.symmetric(horizontal: 3),
        padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 4),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.10),
          borderRadius: BorderRadius.circular(13),
          border: Border.all(color: color.withValues(alpha: 0.35)),
        ),
        child: Column(
          children: [
            Text(
              '$value',
              style: TextStyle(color: p.ink, fontSize: 17, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 2),
            Text(
              label,
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: p.muted, fontSize: 10.5, fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
    );
  }

  List<Widget> _buildQuickTiles() {
    final tiles = <Widget>[];
    if (user.canViewMerchants) {
      tiles.add(
        QuickActionGradientTile(
          label: 'المتاجر والتجهيز',
          icon: Icons.storefront_rounded,
          gradient: const [Color(0xFF10B981), Color(0xFF059669)],
          onTap: () => onNavigateTo('merchants'),
        ),
      );
    }
    if (user.canViewFleet) {
      tiles.add(
        QuickActionGradientTile(
          label: 'الكباتن والأسطول',
          icon: Icons.delivery_dining_rounded,
          gradient: const [Color(0xFFD97706), Color(0xFF92400E)],
          onTap: () => onNavigateTo('fleet'),
        ),
      );
    }
    if (user.canViewOrders) {
      tiles.add(
        QuickActionGradientTile(
          label: 'الطلبات ومتابعتها',
          icon: Icons.assignment_rounded,
          gradient: const [Color(0xFFD92323), Color(0xFF991B1B)],
          onTap: () => onNavigateTo('orders'),
        ),
      );
    }
    if (user.canViewFinance) {
      tiles.add(
        QuickActionGradientTile(
          label: 'التقارير والأداء',
          icon: Icons.analytics_rounded,
          gradient: const [Color(0xFFF97316), Color(0xFFEA580C)],
          onTap: () => onNavigateTo('finance'),
        ),
      );
    }
    if (user.canViewSupport && tiles.length < 4) {
      tiles.add(
        QuickActionGradientTile(
          label: 'الدعم والمحادثات',
          icon: Icons.support_agent_rounded,
          gradient: const [Color(0xFF0EA5E9), Color(0xFF0369A1)],
          onTap: () => onNavigateTo('support'),
        ),
      );
    }
    tiles.add(
      QuickActionGradientTile(
        label: 'الوردية والتسوية',
        icon: Icons.schedule_rounded,
        gradient: const [Color(0xFFB45309), Color(0xFF92400E)],
        onTap: () => onNavigateTo('daily_shift'),
      ),
    );
    tiles.add(
      QuickActionGradientTile(
        label: 'مكافآت افتحها',
        icon: Icons.card_giftcard_rounded,
        gradient: const [Color(0xFFD92323), Color(0xFF991B1B)],
        onTap: () => onNavigateTo('rewards'),
      ),
    );
    tiles.add(
      QuickActionGradientTile(
        label: 'إشعارات واتساب',
        icon: Icons.chat_rounded,
        gradient: const [Color(0xFF059669), Color(0xFF047857)],
        onTap: () => onNavigateTo('whatsapp'),
      ),
    );
    if (tiles.length < 4) {
      tiles.add(
        QuickActionGradientTile(
          label: 'المهام والتكليفات',
          icon: Icons.task_alt_rounded,
          gradient: const [Color(0xFFF97316), Color(0xFFEA580C)],
          onTap: () => onNavigateTo('tasks'),
        ),
      );
    }
    return tiles.take(6).toList();
  }
}

class _HeroWelcomeBanner extends StatelessWidget {
  final AdminSessionUser user;
  final int openAlerts;
  final int openTasks;
  final VoidCallback onTapTasks;

  const _HeroWelcomeBanner({
    required this.user,
    required this.openAlerts,
    required this.openTasks,
    required this.onTapTasks,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [Color(0xFF991B1B), Color(0xFF7F1D1D), Color(0xFF450A0A)],
          begin: Alignment.topRight,
          end: Alignment.bottomLeft,
        ),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: Colors.white.withValues(alpha: 0.14)),
        boxShadow: [
          BoxShadow(
            color: AdminPalette.purple.withValues(alpha: 0.28),
            blurRadius: 16,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(20),
        child: Stack(
          children: [
            // Subtle sunset glow + city skyline silhouette on the left (RTL)
            Positioned.fill(
              child: CustomPaint(painter: _SkylineBannerPainter()),
            ),
            Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  Container(
                    width: 56,
                    height: 56,
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.92),
                      shape: BoxShape.circle,
                      border: Border.all(color: AdminPalette.orange, width: 2),
                    ),
                    child: ClipOval(
                      child: Image.asset(
                        'assets/images/otlobha_logo.jpg',
                        width: 56,
                        height: 56,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => const Icon(
                          Icons.person_rounded,
                          color: AdminPalette.navyDeep,
                          size: 32,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'مرحباً بك، ${user.fullName}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16.5,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          user.roleNameAr,
                          style: const TextStyle(
                            color: Color(0xFFFDBA74),
                            fontSize: 13,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          'المنزلة، الدقهلية · الإدارة بين يديك بكل سهولة',
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.85),
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        if (openTasks > 0 || openAlerts > 0) ...[
                          const SizedBox(height: 8),
                          InkWell(
                            onTap: onTapTasks,
                            borderRadius: BorderRadius.circular(12),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: Colors.black.withValues(alpha: 0.28),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(color: Colors.white.withValues(alpha: 0.18)),
                              ),
                              child: Text(
                                'مهام مفتوحة: $openTasks · تنبيهات نشطة: $openAlerts',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SkylineBannerPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final glow = Paint()
      ..shader = RadialGradient(
        center: const Alignment(-0.75, 0.85),
        radius: 0.9,
        colors: [
          const Color(0xFFF97316).withValues(alpha: 0.42),
          const Color(0xFFD92323).withValues(alpha: 0.12),
          Colors.transparent,
        ],
      ).createShader(Rect.fromLTWH(0, 0, size.width, size.height));
    canvas.drawRect(Rect.fromLTWH(0, 0, size.width, size.height), glow);

    final bldg = Paint()..color = const Color(0xFF1A120B).withValues(alpha: 0.42);
    final heights = [0.35, 0.55, 0.42, 0.72, 0.48, 0.62, 0.30, 0.52, 0.38];
    const barW = 14.0;
    for (var i = 0; i < heights.length; i++) {
      final h = size.height * heights[i];
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(8 + i * (barW + 4), size.height - h, barW, h),
          const Radius.circular(3),
        ),
        bldg,
      );
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
