import 'dart:async';
import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'core/admin_api_client.dart';
import 'core/admin_push_service.dart';
import 'core/admin_theme.dart';
import 'core/ws_backoff.dart';
import 'screens/admin_login_screen.dart';
import 'screens/alerts_center_screen.dart';
import 'screens/finance_hub_screen.dart';
import 'screens/fleet_and_merchants_screen.dart';
import 'screens/order_detail_screen.dart';
import 'screens/orders_monitor_screen.dart';
import 'screens/role_dashboard_screen.dart';
import 'screens/staff_and_governance_screen.dart';
import 'screens/support_center_screen.dart';
import 'screens/tasks_screen.dart';
import 'screens/unified_search_screen.dart';
import 'widgets/admin_ui.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp().timeout(const Duration(seconds: 4));
    }
    FirebaseMessaging.onBackgroundMessage(otlobhaAdminBackgroundHandler);
  } catch (e) {
    debugPrint('[OtlobhaAdmin] Firebase/Background push init note: $e');
  }
  await AdminThemeController.instance.load();
  runApp(const OtlobhaAdminApp());
}

class OtlobhaAdminApp extends StatelessWidget {
  const OtlobhaAdminApp({super.key});

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: AdminThemeController.instance,
      builder: (context, _) {
        return MaterialApp(
          title: 'اطلبها الإدارة',
          debugShowCheckedModeBanner: false,
          locale: const Locale('ar', 'EG'),
          supportedLocales: const [Locale('ar', 'EG'), Locale('ar'), Locale('en')],
          localizationsDelegates: const [
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          themeMode: AdminThemeController.instance.themeMode,
          theme: buildAdminLightTheme(),
          darkTheme: buildAdminDarkTheme(),
          home: const AdminRootGate(),
        );
      },
    );
  }
}

class AdminRootGate extends StatefulWidget {
  const AdminRootGate({super.key});

  @override
  State<AdminRootGate> createState() => _AdminRootGateState();
}

class _AdminRootGateState extends State<AdminRootGate> {
  final OtlobhaAdminApi _api = OtlobhaAdminApi();
  bool _booting = true;

  @override
  void initState() {
    super.initState();
    _bootstrap();
  }

  Future<void> _bootstrap() async {
    await _api.restoreSession();
    if (!mounted) return;
    setState(() => _booting = false);
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    if (_booting) {
      return Directionality(
        textDirection: TextDirection.rtl,
        child: Scaffold(
          backgroundColor: p.bg,
          body: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const OtlobhaBrandMark(size: 46, subtitle: 'لوحة التحكم الإدارية'),
                const SizedBox(height: 22),
                const CircularProgressIndicator(color: AdminPalette.orange),
                const SizedBox(height: 14),
                Text(
                  'جارٍ تهيئة مركز الإدارة...',
                  style: TextStyle(color: p.ink, fontWeight: FontWeight.w700),
                ),
              ],
            ),
          ),
        ),
      );
    }

    if (!_api.isAuthenticated || _api.currentUser == null) {
      return AdminLoginScreen(
        api: _api,
        onLoginSuccess: () => setState(() {}),
      );
    }

    return AdminShell(
      api: _api,
      user: _api.currentUser!,
      onLoggedOut: () => setState(() {}),
    );
  }
}

class _NavItem {
  final String keyId;
  final String label;
  final IconData icon;
  final WidgetBuilder builder;
  final int badgeCount;

  const _NavItem({
    required this.keyId,
    required this.label,
    required this.icon,
    required this.builder,
    this.badgeCount = 0,
  });
}

class AdminShell extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final VoidCallback onLoggedOut;

  const AdminShell({
    super.key,
    required this.api,
    required this.user,
    required this.onLoggedOut,
  });

  @override
  State<AdminShell> createState() => _AdminShellState();
}

class _AdminShellState extends State<AdminShell> with WidgetsBindingObserver {
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();

  String _activeKey = 'dashboard';
  final List<String> _navHistory = <String>[];
  String _ordersInitialFilter = 'all';
  int _fleetInitialTab = 0;
  String? _focusedTaskId;
  bool _loadingDashboard = true;
  bool _wsConnected = false;
  Map<String, dynamic>? _dashboardData;

  WebSocketChannel? _wsChannel;
  StreamSubscription<dynamic>? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _initPushAndSync();
    _loadDashboard();
    _connectWebSocket();
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _wsBackoff.dispose();
    _wsSub?.cancel();
    _wsChannel?.sink.close();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) {
      unawaited(AdminPushNotificationService.instance.syncTokenToBackend(widget.api));
      _loadDashboard();
      if (!_wsConnected) {
        _connectWebSocket();
      }
    }
  }

  Future<void> _initPushAndSync() async {
    await AdminPushNotificationService.instance.initialize(
      onTap: _handlePushTap,
      onForegroundMessage: () {
        if (mounted) _loadDashboard();
      },
    );
    if (!mounted) return;
    await AdminPushNotificationService.instance.syncTokenToBackend(widget.api);
  }

  void _navigateToKey(String targetKey, {bool recordHistory = true}) {
    if (_activeKey == targetKey) return;
    setState(() {
      if (recordHistory) {
        _navHistory.remove(targetKey);
        _navHistory.add(_activeKey);
        if (_navHistory.length > 15) {
          _navHistory.removeAt(0);
        }
      }
      _activeKey = targetKey;
    });
  }

  void _handlePushTap(Map<String, dynamic> data) {
    if (!mounted) return;
    final deepLink = (data['deep_link'] ?? '').toString().trim();
    final taskId = (data['task_id'] ?? '').toString().trim();
    final orderId = (data['order_id'] ?? '').toString().trim();
    final alertId = (data['alert_id'] ?? '').toString().trim();

    if (taskId.isNotEmpty) {
      setState(() => _focusedTaskId = taskId);
      _navigateToKey('tasks');
      return;
    }
    if (deepLink.startsWith('task:')) {
      final id = deepLink.substring(5).trim();
      if (id.isNotEmpty) {
        setState(() => _focusedTaskId = id);
      }
      _navigateToKey('tasks');
      return;
    }
    if (orderId.isNotEmpty && widget.user.canViewOrders) {
      _openOrderDetail(orderId);
      return;
    }
    if (deepLink.startsWith('order:') && widget.user.canViewOrders) {
      final id = deepLink.substring(6).trim();
      if (id.isNotEmpty) {
        _openOrderDetail(id);
        return;
      }
    }
    if (alertId.isNotEmpty || deepLink == 'alerts' || deepLink == 'notifications') {
      _navigateToKey('alerts');
      return;
    }
    if (deepLink == 'tasks') {
      _navigateToKey('tasks');
    } else if (deepLink == 'orders' && widget.user.canViewOrders) {
      _navigateToKey('orders');
    } else if (deepLink == 'support' && widget.user.canViewSupport) {
      _navigateToKey('support');
    } else if (deepLink == 'finance' && widget.user.canViewFinance) {
      _navigateToKey('finance');
    } else if (deepLink == 'fleet' && widget.user.canViewFleet) {
      _fleetInitialTab = 0;
      _navigateToKey('fleet_merchants');
    } else {
      _navigateToKey('alerts');
    }
  }

  void _openOrderDetail(String orderId) {
    if (!mounted || orderId.isEmpty) return;
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => OrderDetailScreen(
          api: widget.api,
          user: widget.user,
          orderId: orderId,
        ),
      ),
    );
  }

  Future<void> _loadDashboard() async {
    if (!mounted) return;
    setState(() => _loadingDashboard = true);
    try {
      final data = await widget.api.fetchDashboard();
      if (!mounted) return;
      setState(() => _dashboardData = data);
    } catch (e) {
      if (mounted) {
        if (e is AdminApiException && e.statusCode == 401) {
          await widget.api.clearLocalSession();
          widget.onLoggedOut();
          return;
        }
        showAdminSnack(context, e.toString(), isError: true);
      }
    } finally {
      if (mounted) setState(() => _loadingDashboard = false);
    }
  }

  void _connectWebSocket() {
    if (_disposed || !widget.api.isAuthenticated) return;
    _wsSub?.cancel();
    _wsChannel?.sink.close();
    try {
      final wsUri = Uri.parse(widget.api.adminWebSocketUrl);
      _wsChannel = IOWebSocketChannel.connect(wsUri, headers: widget.api.wsHeaders);
      _wsBackoff.onConnected();
      if (mounted) setState(() => _wsConnected = true);
      _wsSub = _wsChannel!.stream.listen(
        (raw) {
          if (_disposed || !mounted) return;
          try {
            final msg = jsonDecode(raw.toString());
            if (msg is Map<String, dynamic>) {
              _onWsEvent(msg);
            }
          } catch (_) {}
        },
        onError: (_) {
          if (mounted) setState(() => _wsConnected = false);
          _scheduleReconnect();
        },
        onDone: () {
          if (mounted) setState(() => _wsConnected = false);
          final closeCode = _wsChannel?.closeCode;
          if (closeCode == 4401) {
            widget.api.clearLocalSession().then((_) {
              if (mounted) widget.onLoggedOut();
            });
            return;
          }
          _scheduleReconnect();
        },
      );
    } catch (_) {
      if (mounted) setState(() => _wsConnected = false);
      _scheduleReconnect();
    }
  }

  void _scheduleReconnect() {
    if (_disposed || !widget.api.isAuthenticated) return;
    _wsBackoff.scheduleReconnect(_connectWebSocket);
  }

  void _onWsEvent(Map<String, dynamic> msg) {
    final type = (msg['type'] ?? '').toString();
    if (type == 'admin:alert') {
      final alert = msg['alert'];
      if (alert is Map) {
        final sev = (alert['severity'] ?? '').toString();
        final title = (alert['title_ar'] ?? 'تنبيه إداري جديد').toString();
        showAdminSnack(context, title, isError: sev == 'urgent');
      }
      _loadDashboard();
    } else if (type == 'admin:task') {
      final task = msg['task'];
      if (task is Map) {
        final assigneeId = (task['assigned_to_id'] ?? '').toString();
        final title = (task['title_ar'] ?? 'تحديث مهمة').toString();
        if (assigneeId == widget.user.id || widget.user.isSuperAdmin) {
          showAdminSnack(context, 'مهمة إدارية: $title');
        }
      }
      _loadDashboard();
    } else if (type.startsWith('order:') ||
        type.startsWith('complaint:') ||
        type.startsWith('settlement:') ||
        type.startsWith('captain:')) {
      _loadDashboard();
    }
  }

  Future<void> _confirmAndLogout() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تسجيل الخروج', style: TextStyle(fontWeight: FontWeight.w800)),
          content: const Text('هل تريد تسجيل الخروج من حساب الإدارة على هذا الجهاز؟'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('إلغاء'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('تسجيل الخروج'),
            ),
          ],
        ),
      ),
    );
    if (confirmed != true || !mounted) return;
    await AdminPushNotificationService.instance.unsubscribeAllTopicsOnLogout();
    await widget.api.logout(
      fcmToken: AdminPushNotificationService.instance.currentToken,
      deviceId: AdminPushNotificationService.instance.deviceId,
    );
    if (mounted) widget.onLoggedOut();
  }

  Future<void> _handleHardwareBack() async {
    // 1. Close open Drawer first
    if (_scaffoldKey.currentState?.isDrawerOpen == true) {
      Navigator.of(context).pop();
      return;
    }

    // 2. Pop back through real tab navigation history
    if (_navHistory.isNotEmpty) {
      final prev = _navHistory.removeLast();
      setState(() => _activeKey = prev);
      return;
    }

    // 3. If not on Dashboard, return to Dashboard before considering exit
    if (_activeKey != 'dashboard') {
      setState(() => _activeKey = 'dashboard');
      return;
    }

    // 4. On Dashboard: confirm before exiting app to prevent accidental exit
    final shouldExit = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تأكيد الخروج', style: TextStyle(fontWeight: FontWeight.w800)),
          content: const Text('هل تريد إغلاق تطبيق اطلبها الإدارة؟'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('البقاء في التطبيق'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AdminPalette.orange),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('خروج'),
            ),
          ],
        ),
      ),
    );

    if (shouldExit == true) {
      await SystemNavigator.pop();
    }
  }

  List<_NavItem> _buildNavItems() {
    final alertsMap = (_dashboardData?['alerts'] as Map?)?.cast<String, dynamic>();
    final tasksMap = (_dashboardData?['tasks'] as Map?)?.cast<String, dynamic>();
    final openAlerts = int.tryParse('${alertsMap?['open'] ?? 0}') ?? 0;
    final openTasks = int.tryParse(
          '${widget.user.isSuperAdmin ? (tasksMap?['total_open'] ?? 0) : (tasksMap?['my_open_count'] ?? 0)}',
        ) ??
        0;

    final items = <_NavItem>[
      _NavItem(
        keyId: 'dashboard',
        label: 'الرئيسية',
        icon: Icons.home_rounded,
        builder: (_) => RoleDashboardScreen(
          user: widget.user,
          dashboardData: _dashboardData,
          loading: _loadingDashboard,
          onRefresh: _loadDashboard,
          onNavigateTo: _handleQuickNavigate,
          onOpenOrder: _openOrderDetail,
        ),
      ),
    ];

    if (widget.user.canViewOrders) {
      items.add(
        _NavItem(
          keyId: 'orders',
          label: 'الطلبات',
          icon: Icons.shopping_cart_rounded,
          builder: (_) => OrdersMonitorScreen(
            api: widget.api,
            user: widget.user,
            initialFilter: _ordersInitialFilter,
          ),
        ),
      );
    }

    items.add(
      _NavItem(
        keyId: 'tasks',
        label: 'المهام والتكليفات',
        icon: Icons.assignment_turned_in_rounded,
        badgeCount: openTasks,
        builder: (_) => TasksScreen(
          api: widget.api,
          user: widget.user,
          initialTaskId: _focusedTaskId,
          onTasksChanged: _loadDashboard,
        ),
      ),
    );

    if (widget.user.canViewFleet || widget.user.canViewMerchants) {
      items.add(
        _NavItem(
          keyId: 'fleet_merchants',
          label: 'الكباتن والمتاجر',
          icon: Icons.delivery_dining_rounded,
          builder: (_) => FleetAndMerchantsScreen(
            api: widget.api,
            user: widget.user,
            initialTab: _fleetInitialTab,
          ),
        ),
      );
    }

    if (widget.user.canViewFinance) {
      items.add(
        _NavItem(
          keyId: 'finance',
          label: 'التقارير والمالية',
          icon: Icons.bar_chart_rounded,
          builder: (_) => FinanceHubScreen(api: widget.api, user: widget.user),
        ),
      );
    }

    items.add(
      _NavItem(
        keyId: 'alerts',
        label: 'الإشعارات',
        icon: Icons.notifications_rounded,
        badgeCount: openAlerts,
        builder: (_) => AlertsCenterScreen(api: widget.api, user: widget.user),
      ),
    );

    if (widget.user.canViewSupport) {
      items.add(
        _NavItem(
          keyId: 'support',
          label: 'المساعدة والدعم',
          icon: Icons.headset_mic_rounded,
          builder: (_) => SupportCenterScreen(api: widget.api, user: widget.user),
        ),
      );
    }

    items.add(
      _NavItem(
        keyId: 'governance',
        label: widget.user.canManageStaff ? 'الإعدادات والحوكمة' : 'الإعدادات',
        icon: Icons.settings_rounded,
        builder: (_) => StaffAndGovernanceScreen(
          api: widget.api,
          user: widget.user,
          onLoggedOut: widget.onLoggedOut,
        ),
      ),
    );

    return items;
  }

  void _handleQuickNavigate(String dest) {
    switch (dest) {
      case 'orders_unassigned':
        _ordersInitialFilter = 'unassigned';
        _navigateToKey('orders');
        break;
      case 'orders':
        _ordersInitialFilter = 'all';
        _navigateToKey('orders');
        break;
      case 'tasks':
        _navigateToKey('tasks');
        break;
      case 'fleet':
        _fleetInitialTab = 0;
        _navigateToKey('fleet_merchants');
        break;
      case 'merchants':
        _fleetInitialTab = 1;
        _navigateToKey('fleet_merchants');
        break;
      case 'support':
        _navigateToKey('support');
        break;
      case 'finance':
      case 'reports':
        _navigateToKey('finance');
        break;
      case 'alerts':
        _navigateToKey('alerts');
        break;
      case 'staff':
      case 'activity':
      case 'governance':
        _navigateToKey('governance');
        break;
      default:
        _navigateToKey('dashboard');
    }
  }

  List<_NavItem> _selectBottomItems(List<_NavItem> all) {
    // Keep bottom bar crisp (4 items matching mockup: الرئيسية، المهام/التقارير، الإشعارات، الطلبات/المساعدة)
    final preferredOrder = <String>[
      'dashboard',
      if (widget.user.canViewOrders) 'orders',
      'tasks',
      'alerts',
      if (widget.user.canViewFinance) 'finance',
      if (widget.user.canViewSupport) 'support',
    ];
    final result = <_NavItem>[];
    for (final k in preferredOrder) {
      final idx = all.indexWhere((n) => n.keyId == k);
      if (idx >= 0 && result.length < 4) {
        result.add(all[idx]);
      }
    }
    return result;
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final navItems = _buildNavItems();
    var currentIndex = navItems.indexWhere((n) => n.keyId == _activeKey);
    if (currentIndex < 0) currentIndex = 0;
    final activeItem = navItems[currentIndex];
    final bottomItems = _selectBottomItems(navItems);
    final alertsMap = (_dashboardData?['alerts'] as Map?)?.cast<String, dynamic>();
    final openAlerts = int.tryParse('${alertsMap?['open'] ?? 0}') ?? 0;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (didPop) return;
          _handleHardwareBack();
        },
        child: Scaffold(
          key: _scaffoldKey,
          backgroundColor: p.bg,
          appBar: AppBar(
            backgroundColor: p.bg,
            elevation: 0,
            automaticallyImplyLeading: false,
            toolbarHeight: 62,
            titleSpacing: 12,
            title: Row(
              children: [
                // Right side (RTL start): Hamburger Drawer Button
                InkWell(
                  onTap: () => _scaffoldKey.currentState?.openDrawer(),
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: p.isDark ? const Color(0xFF23255B) : p.surfaceAlt,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: p.border),
                    ),
                    child: Icon(Icons.menu_rounded, color: p.ink, size: 22),
                  ),
                ),
                const SizedBox(width: 8),
                // Center: Brand Logo & Active screen title
                Expanded(
                  child: Center(
                    child: activeItem.keyId == 'dashboard'
                        ? const OtlobhaBrandMark(size: 30, subtitle: 'لوحة التحكم الإدارية')
                        : Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                activeItem.label,
                                style: TextStyle(
                                  color: p.ink,
                                  fontSize: 15.5,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              Text(
                                widget.user.roleNameAr,
                                style: TextStyle(color: p.muted, fontSize: 11),
                              ),
                            ],
                          ),
                  ),
                ),
                // Left side (RTL end): Live chip + Search + Bell with badge
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: p.surface,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: p.border),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          color: _wsConnected ? AdminPalette.emerald : AdminPalette.warning,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 5),
                      Text(
                        _wsConnected ? 'متصل الآن' : 'تحديث...',
                        style: TextStyle(
                          color: p.ink,
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 4),
                IconButton(
                  tooltip: 'بحث مركزي',
                  visualDensity: VisualDensity.compact,
                  icon: Icon(Icons.search_rounded, color: p.ink, size: 22),
                  onPressed: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => UnifiedSearchScreen(api: widget.api, user: widget.user),
                      ),
                    );
                  },
                ),
                InkWell(
                  onTap: () => _navigateToKey('alerts'),
                  borderRadius: BorderRadius.circular(20),
                  child: Padding(
                    padding: const EdgeInsets.all(4),
                    child: Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Icon(Icons.notifications_none_rounded, color: p.ink, size: 24),
                        if (openAlerts > 0)
                          Positioned(
                            top: -4,
                            left: -4,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                              decoration: const BoxDecoration(
                                color: AdminPalette.danger,
                                shape: BoxShape.rectangle,
                                borderRadius: BorderRadius.all(Radius.circular(10)),
                              ),
                              child: Text(
                                openAlerts > 99 ? '99+' : '$openAlerts',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 10,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
          drawer: _buildSideDrawer(p, navItems, activeItem.keyId),
          // IndexedStack preserves scroll position and state of visited screens when switching back
          body: IndexedStack(
            index: currentIndex,
            children: navItems.map((item) => item.builder(context)).toList(),
          ),
          bottomNavigationBar: _buildBottomBar(p, bottomItems, activeItem.keyId),
        ),
      ),
    );
  }

  Widget _buildSideDrawer(AdminPalette p, List<_NavItem> navItems, String activeKey) {
    final isDark = AdminThemeController.instance.isDark;
    return Drawer(
      width: 295,
      backgroundColor: p.navBg,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.horizontal(left: Radius.circular(24)),
      ),
      child: SafeArea(
        child: Column(
          children: [
            // Brand Header matching reference mockup
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 18, 18, 14),
              child: Column(
                children: [
                  const OtlobhaBrandMark(size: 42, subtitle: 'إدارة أسهل .. لعمل أكبر'),
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(
                      color: p.surfaceAlt,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: p.border),
                    ),
                    child: Row(
                      children: [
                        const CircleAvatar(
                          radius: 17,
                          backgroundColor: AdminPalette.purple,
                          child: Icon(Icons.person_rounded, color: Colors.white, size: 19),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                widget.user.fullName,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: p.ink,
                                  fontSize: 13,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              Text(
                                widget.user.roleNameAr,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: AdminPalette.orange,
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),

            // Role-scoped Navigation Items with glowing purple active pill & orange side accent
            Expanded(
              child: ListView(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                children: navItems.map((item) {
                  final selected = item.keyId == activeKey;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: InkWell(
                      onTap: () {
                        Navigator.of(context).pop();
                        _navigateToKey(item.keyId);
                      },
                      borderRadius: BorderRadius.circular(14),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                        decoration: BoxDecoration(
                          gradient: selected
                              ? const LinearGradient(
                                  colors: [Color(0xFF9333EA), Color(0xFF5B21B6)],
                                  begin: Alignment.centerRight,
                                  end: Alignment.centerLeft,
                                )
                              : null,
                          borderRadius: BorderRadius.circular(14),
                          border: selected
                              ? const Border(
                                  right: BorderSide(color: AdminPalette.orange, width: 4),
                                )
                              : null,
                        ),
                        child: Row(
                          children: [
                            Icon(
                              item.icon,
                              size: 21,
                              color: selected ? Colors.white : p.muted,
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                item.label,
                                style: TextStyle(
                                  color: selected ? Colors.white : p.ink,
                                  fontSize: 13.5,
                                  fontWeight: selected ? FontWeight.w800 : FontWeight.w700,
                                ),
                              ),
                            ),
                            if (item.badgeCount > 0)
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                decoration: BoxDecoration(
                                  color: AdminPalette.danger,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Text(
                                  '${item.badgeCount}',
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  );
                }).toList(),
              ),
            ),

            // Dark/Light Mode Switch matching reference mockup
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 6, 14, 8),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                decoration: BoxDecoration(
                  color: p.surfaceAlt,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: p.border),
                ),
                child: Row(
                  children: [
                    Icon(
                      isDark ? Icons.dark_mode_rounded : Icons.light_mode_rounded,
                      color: isDark ? AdminPalette.purpleGlow : AdminPalette.orange,
                      size: 20,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        isDark ? 'الوضع الليلي' : 'الوضع النهاري',
                        style: TextStyle(color: p.ink, fontSize: 13, fontWeight: FontWeight.w700),
                      ),
                    ),
                    Switch(
                      value: isDark,
                      activeColor: Colors.white,
                      activeTrackColor: AdminPalette.purpleBright,
                      onChanged: (v) => AdminThemeController.instance.setDarkMode(v),
                    ),
                  ],
                ),
              ),
            ),

            // Promo Banner Card matching reference mockup
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 10),
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [Color(0xFF4C1D95), Color(0xFF1E1B4B)],
                    begin: Alignment.topRight,
                    end: Alignment.bottomLeft,
                  ),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: AdminPalette.purpleGlow.withValues(alpha: 0.4)),
                ),
                child: const Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'اطلبها ..',
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 13.5,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                          SizedBox(height: 2),
                          Text(
                            'منصة إدارة شاملة لخدمات التوصيل',
                            style: TextStyle(
                              color: Color(0xFFCBD5E1),
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                    SizedBox(width: 8),
                    Icon(Icons.rocket_launch_rounded, color: AdminPalette.orange, size: 28),
                  ],
                ),
              ),
            ),

            // Red-outlined Logout Button matching reference mockup
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AdminPalette.danger,
                    side: const BorderSide(color: AdminPalette.danger, width: 1.4),
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  ),
                  onPressed: () {
                    Navigator.of(context).pop();
                    _confirmAndLogout();
                  },
                  icon: const Icon(Icons.logout_rounded, size: 19),
                  label: const Text(
                    'تسجيل الخروج',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildBottomBar(AdminPalette p, List<_NavItem> items, String activeKey) {
    return Container(
      decoration: BoxDecoration(
        color: p.navBg,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
        border: Border(top: BorderSide(color: p.border)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: p.isDark ? 0.35 : 0.08),
            blurRadius: 16,
            offset: const Offset(0, -4),
          ),
        ],
      ),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 64,
          child: Row(
            children: items.map((item) {
              final selected = item.keyId == activeKey;
              return Expanded(
                child: InkWell(
                  onTap: () => _navigateToKey(item.keyId),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Stack(
                        clipBehavior: Clip.none,
                        children: [
                          Icon(
                            item.icon,
                            size: 24,
                            color: selected ? AdminPalette.orange : p.muted,
                          ),
                          if (item.badgeCount > 0)
                            Positioned(
                              top: -5,
                              left: -8,
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                decoration: BoxDecoration(
                                  color: AdminPalette.danger,
                                  borderRadius: BorderRadius.circular(10),
                                ),
                                child: Text(
                                  item.badgeCount > 99 ? '99+' : '${item.badgeCount}',
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 9.5,
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text(
                        item.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: selected ? AdminPalette.orange : p.muted,
                          fontSize: 11,
                          fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 3),
                      AnimatedContainer(
                        duration: const Duration(milliseconds: 200),
                        width: selected ? 34 : 0,
                        height: 3,
                        decoration: BoxDecoration(
                          color: AdminPalette.orange,
                          borderRadius: BorderRadius.circular(3),
                        ),
                      ),
                    ],
                  ),
                ),
              );
            }).toList(),
          ),
        ),
      ),
    );
  }
}
