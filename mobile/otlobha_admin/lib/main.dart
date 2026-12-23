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
import 'screens/captains_fleet_screen.dart';
import 'screens/catalog_and_stores_services_screen.dart';
import 'screens/finance_hub_screen.dart';
import 'screens/merchants_prep_screen.dart';
import 'screens/missing_admin_pages.dart';
import 'screens/notifications_campaigns_screen.dart';
import 'screens/operations_services_screen.dart';
import 'screens/order_detail_screen.dart';
import 'screens/orders_monitor_screen.dart';
import 'screens/rapid_pricing_screen.dart';
import 'screens/rewards_admin_screen.dart';
import 'screens/role_dashboard_screen.dart';
import 'screens/staff_and_governance_screen.dart';
import 'screens/support_center_screen.dart';
import 'screens/system_and_pricing_services_screen.dart';
import 'screens/tasks_screen.dart';
import 'screens/unified_search_screen.dart';
import 'widgets/admin_page_kit.dart';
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
  final String groupId; // top | core_stores | ops_customers | finance_system
  final String label;
  final IconData icon;
  final WidgetBuilder builder;
  final int badgeCount;

  const _NavItem({
    required this.keyId,
    required this.groupId,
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
  final Set<String> _visitedKeys = <String>{'dashboard'};
  String _ordersInitialFilter = 'all';
  String? _focusedTaskId;
  int _notificationsInitialTab = 0;
  bool _loadingDashboard = true;
  bool _wsConnected = false;
  Map<String, dynamic>? _dashboardData;

  WebSocketChannel? _wsChannel;
  StreamSubscription<dynamic>? _wsSub;
  Timer? _alertPollTimer;
  bool _alertPollBusy = false;
  final WsBackoffController _wsBackoff = WsBackoffController();
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _initPushAndSync();
    _loadDashboard();
    _connectWebSocket();
    _startAlertWatcher();
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _alertPollTimer?.cancel();
    _wsBackoff.dispose();
    _wsSub?.cancel();
    _wsChannel?.sink.close();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final push = AdminPushNotificationService.instance;
    if (state == AppLifecycleState.inactive ||
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached ||
        state == AppLifecycleState.hidden) {
      unawaited(push.scheduleNativeBackgroundSync(fastCheck: true));
      return;
    }
    if (state == AppLifecycleState.resumed && mounted) {
      unawaited(push.refreshShownIdsFromStorage());
      unawaited(push.scheduleNativeBackgroundSync(fastCheck: false));
      unawaited(push.syncTokenToBackend(widget.api));
      _loadDashboard();
      unawaited(_pollActiveAlertsAndNotify());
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
    await _pollActiveAlertsAndNotify();
  }

  void _startAlertWatcher() {
    _alertPollTimer?.cancel();
    _alertPollTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (!_disposed && mounted && widget.api.isAuthenticated) {
        unawaited(_pollActiveAlertsAndNotify());
      }
    });
  }

  Future<void> _pollActiveAlertsAndNotify() async {
    if (_disposed || _alertPollBusy || !widget.api.isAuthenticated) return;
    _alertPollBusy = true;
    try {
      final res = await widget.api.fetchAlerts(status: 'active', severity: 'all');
      final list = (res['alerts'] as List?) ?? const [];
      var triggeredAny = false;
      for (final raw in list.take(8)) {
        if (raw is! Map) continue;
        final alert = Map<String, dynamic>.from(raw);
        final st = (alert['status'] ?? '').toString();
        if (st == 'resolved') continue;
        final alertId = (alert['id'] ?? '').toString().trim();
        if (alertId.isEmpty) continue;
        final escLevel = '${alert['escalation_level'] ?? 0}';
        final sev = (alert['severity'] ?? 'important').toString();
        final orderId = (alert['order_id'] ?? '').toString().trim();
        final title = (alert['title_ar'] ?? 'تنبيه تأخر طلب').toString();
        final body = (alert['body_ar'] ?? '').toString();
        final shown = await AdminPushNotificationService.instance.showSystemAlertNotification(
          dedupeKey: 'alert:$alertId:$escLevel',
          title: title,
          body: body,
          urgent: sev == 'urgent' || orderId.isNotEmpty,
          data: {
            'alert_id': alertId,
            'escalation_level': escLevel,
            'severity': sev,
            if (orderId.isNotEmpty) 'order_id': orderId,
            'deep_link': orderId.isNotEmpty ? 'order:$orderId' : 'alerts',
          },
        );
        if (shown) triggeredAny = true;
      }
      if (triggeredAny && mounted) {
        unawaited(_loadDashboard());
      }
      try {
        final inboxList = await widget.api.fetchAdminNotifications();
        if (inboxList.isNotEmpty) {
          await AdminPushNotificationService.instance.syncUnreadNotificationsToStatusBar(inboxList);
        }
      } catch (_) {}
    } catch (_) {
      // Ignore transient poll errors; next tick will retry
    } finally {
      _alertPollBusy = false;
    }
  }

  void _navigateToKey(String targetKey, {bool recordHistory = true}) {
    if (_activeKey == targetKey) return;
    setState(() {
      if (recordHistory) {
        _navHistory.remove(targetKey);
        _navHistory.add(_activeKey);
        if (_navHistory.length > 20) {
          _navHistory.removeAt(0);
        }
      }
      _activeKey = targetKey;
      _visitedKeys.add(targetKey);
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
    if (alertId.isNotEmpty) {
      _notificationsInitialTab = 1;
      _navigateToKey('alerts');
      return;
    }
    // كل إشعار يفتح صفحته بالظبط (وردية، افتحها، واتساب، دعم صنايعية…)
    final target = adminDeepLinkTarget(deepLink);
    if (target == 'alerts') {
      _notificationsInitialTab = 1;
    }
    _navigateToKey(target);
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
        final am = Map<String, dynamic>.from(alert);
        final sev = (am['severity'] ?? 'important').toString();
        final title = (am['title_ar'] ?? 'تنبيه إداري جديد').toString();
        final body = (am['body_ar'] ?? '').toString();
        final alertId = (am['id'] ?? '').toString().trim();
        final escLevel = '${am['escalation_level'] ?? 0}';
        final orderId = (am['order_id'] ?? '').toString().trim();
        unawaited(
          AdminPushNotificationService.instance.showSystemAlertNotification(
            dedupeKey: alertId.isNotEmpty ? 'alert:$alertId:$escLevel' : '',
            title: title,
            body: body,
            urgent: sev == 'urgent' || orderId.isNotEmpty,
            data: {
              if (alertId.isNotEmpty) 'alert_id': alertId,
              'escalation_level': escLevel,
              'severity': sev,
              if (orderId.isNotEmpty) 'order_id': orderId,
              'deep_link': orderId.isNotEmpty ? 'order:$orderId' : 'alerts',
            },
          ),
        );
        showAdminSnack(context, title, isError: sev == 'urgent');
      }
      _loadDashboard();
    } else if (type == 'admin:task') {
      final task = msg['task'];
      if (task is Map) {
        final tm = Map<String, dynamic>.from(task);
        final assigneeId = (tm['assigned_to_id'] ?? '').toString();
        final title = (tm['title_ar'] ?? 'تحديث مهمة').toString();
        final desc = (tm['description_ar'] ?? '').toString();
        final taskId = (tm['id'] ?? '').toString().trim();
        if (assigneeId == widget.user.id || widget.user.isSuperAdmin) {
          unawaited(
            AdminPushNotificationService.instance.showSystemAlertNotification(
              dedupeKey: taskId.isNotEmpty ? 'task:$taskId:${tm['status'] ?? ''}' : '',
              title: 'مهمة إدارية: $title',
              body: desc,
              urgent: (tm['priority'] ?? '').toString() == 'urgent',
              data: {
                if (taskId.isNotEmpty) 'task_id': taskId,
                'deep_link': taskId.isNotEmpty ? 'task:$taskId' : 'tasks',
              },
            ),
          );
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
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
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
    if (_scaffoldKey.currentState?.isDrawerOpen == true) {
      Navigator.of(context).pop();
      return;
    }
    if (_navHistory.isNotEmpty) {
      final prev = _navHistory.removeLast();
      setState(() => _activeKey = prev);
      return;
    }
    if (_activeKey != 'dashboard') {
      setState(() => _activeKey = 'dashboard');
      return;
    }
    final shouldExit = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تأكيد الخروج', style: TextStyle(fontWeight: FontWeight.w800)),
          content: const Text('هل تريد إغلاق تطبيق اطلبها الإدارة؟'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('البقاء في التطبيق')),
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
    final u = widget.user;

    final items = <_NavItem>[
      // Top Core
      _NavItem(
        keyId: 'dashboard',
        groupId: 'top',
        label: 'الرئيسية',
        icon: Icons.home_rounded,
        builder: (_) => RoleDashboardScreen(
          user: u,
          dashboardData: _dashboardData,
          loading: _loadingDashboard,
          onRefresh: _loadDashboard,
          onNavigateTo: _handleQuickNavigate,
          onOpenOrder: _openOrderDetail,
        ),
      ),
      _NavItem(
        keyId: 'tasks',
        groupId: 'top',
        label: 'المهام والتكليفات',
        icon: Icons.assignment_turned_in_rounded,
        badgeCount: openTasks,
        builder: (_) => TasksScreen(
          api: widget.api,
          user: u,
          initialTaskId: _focusedTaskId,
          onTasksChanged: _loadDashboard,
        ),
      ),

      // ============================================================
      // Group 1: رئيسية وربط المتاجر
      // ============================================================
      if (u.canAccessService('central_catalog'))
        _NavItem(
          keyId: 'central_catalog',
          groupId: 'core_stores',
          label: 'الكتالوج المركزي والمقارنة',
          icon: Icons.compare_arrows_rounded,
          builder: (_) => CatalogAndStoresServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'central_catalog',
          ),
        ),
      if (u.canAccessService('merchant_products'))
        _NavItem(
          keyId: 'merchant_products',
          groupId: 'core_stores',
          label: 'منتجات المتاجر والأقسام',
          icon: Icons.inventory_rounded,
          builder: (_) => CatalogAndStoresServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'merchant_products',
          ),
        ),
      if (u.canAccessService('merchant_products') || u.canAccessService('pricing_finance'))
        _NavItem(
          keyId: 'rapid_pricing',
          groupId: 'core_stores',
          label: 'التسعير السريع للمنتجات',
          icon: Icons.bolt_rounded,
          builder: (_) => RapidPricingScreen(
            api: widget.api,
            user: u,
          ),
        ),
      if (u.canAccessService('smart_recipes'))
        _NavItem(
          keyId: 'smart_recipes',
          groupId: 'core_stores',
          label: 'الوصفات الذكية',
          icon: Icons.auto_awesome_rounded,
          builder: (_) => CatalogAndStoresServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'smart_recipes',
          ),
        ),
      if (u.canAccessService('invoice_design'))
        _NavItem(
          keyId: 'invoice_design',
          groupId: 'core_stores',
          label: 'تصميم فاتورة العميل',
          icon: Icons.receipt_long_rounded,
          builder: (_) => CatalogAndStoresServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'invoice_design',
          ),
        ),

      if (u.canAccessService('storefront'))
        _NavItem(
          keyId: 'storefront',
          groupId: 'core_stores',
          label: 'واجهة العميل والبنرات',
          icon: Icons.view_carousel_rounded,
          builder: (_) => StorefrontAdminScreen(api: widget.api, user: u),
        ),
      if (u.canAccessService('rewards'))
        _NavItem(
          keyId: 'rewards',
          groupId: 'core_stores',
          label: 'مكافآت افتحها والرادار',
          icon: Icons.card_giftcard_rounded,
          builder: (_) => RewardsAdminScreen(api: widget.api, user: u),
        ),

      // ============================================================
      // Group 2: التشغيل والعملاء
      // ============================================================
      if (u.canAccessService('merchant_requests'))
        _NavItem(
          keyId: 'merchant_requests',
          groupId: 'ops_customers',
          label: 'طلبات انضمام التجار',
          icon: Icons.how_to_reg_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'merchant_requests',
          ),
        ),
      if (u.canViewOrders)
        _NavItem(
          keyId: 'orders',
          groupId: 'ops_customers',
          label: 'إدارة الطلبات',
          icon: Icons.receipt_rounded,
          builder: (_) => OrdersMonitorScreen(
            api: widget.api,
            user: u,
            initialFilter: _ordersInitialFilter,
          ),
        ),
      if (u.canViewMerchants)
        _NavItem(
          keyId: 'merchants',
          groupId: 'ops_customers',
          label: 'التجار والصيدليات والتجهيز',
          icon: Icons.storefront_rounded,
          builder: (_) => MerchantsPrepScreen(api: widget.api, user: u),
        ),
      if (u.canAccessService('store_reviews'))
        _NavItem(
          keyId: 'store_reviews',
          groupId: 'ops_customers',
          label: 'تقييمات المتاجر والرقابة',
          icon: Icons.star_rate_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'store_reviews',
          ),
        ),
      if (u.canAccessService('rides'))
        _NavItem(
          keyId: 'rides',
          groupId: 'ops_customers',
          label: 'إدارة المشاوير',
          icon: Icons.local_taxi_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'rides',
          ),
        ),
      if (u.canAccessService('parcels'))
        _NavItem(
          keyId: 'parcels',
          groupId: 'ops_customers',
          label: 'اطلبها طرود وانقل أشيائك',
          icon: Icons.local_shipping_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'parcels',
          ),
        ),
      if (u.canAccessService('services_craftsmen'))
        _NavItem(
          keyId: 'services_craftsmen',
          groupId: 'ops_customers',
          label: 'اطلبها خدمات والصنايعية',
          icon: Icons.handyman_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'services_craftsmen',
          ),
        ),
      if (u.canAccessService('customers'))
        _NavItem(
          keyId: 'customers',
          groupId: 'ops_customers',
          label: 'العملاء والمستخدمون',
          icon: Icons.people_alt_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'customers',
          ),
        ),
      if (u.canViewFleet)
        _NavItem(
          keyId: 'captains',
          groupId: 'ops_customers',
          label: 'الكباتن وتوثيق المركبات',
          icon: Icons.two_wheeler_rounded,
          builder: (_) => CaptainsFleetScreen(api: widget.api, user: u),
        ),
      if (u.canAccessService('market_management'))
        _NavItem(
          keyId: 'market_management',
          groupId: 'ops_customers',
          label: 'إدارة السوق',
          icon: Icons.local_mall_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'market_management',
          ),
        ),
      if (u.canViewSupport)
        _NavItem(
          keyId: 'support',
          groupId: 'ops_customers',
          label: 'التواصل مع العملاء والدعم',
          icon: Icons.headset_mic_rounded,
          builder: (_) => SupportCenterScreen(api: widget.api, user: u),
        ),
      if (u.canAccessService('auto_chat_messages'))
        _NavItem(
          keyId: 'auto_chat_messages',
          groupId: 'ops_customers',
          label: 'رسائل الشات التلقائية',
          icon: Icons.smart_toy_rounded,
          builder: (_) => OperationsServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'auto_chat_messages',
          ),
        ),
      _NavItem(
        keyId: 'alerts',
        groupId: 'ops_customers',
        label: 'الإشعارات والحملات',
        icon: Icons.campaign_rounded,
        badgeCount: openAlerts,
        builder: (_) => NotificationsCampaignsScreen(
          api: widget.api,
          user: u,
          initialTab: _notificationsInitialTab,
        ),
      ),

      if (u.canAccessService('craftsman_support'))
        _NavItem(
          keyId: 'craftsman_support',
          groupId: 'ops_customers',
          label: 'دعم الصنايعية',
          icon: Icons.handyman_rounded,
          builder: (_) => CraftsmanSupportScreen(api: widget.api, user: u),
        ),
      if (u.canAccessService('whatsapp'))
        _NavItem(
          keyId: 'whatsapp',
          groupId: 'ops_customers',
          label: 'إشعارات واتساب',
          icon: Icons.chat_rounded,
          builder: (_) => WhatsappAdminScreen(api: widget.api, user: u),
        ),

      // ============================================================
      // Group 3: المالية والنظام
      // ============================================================
      if (u.canAccessService('pricing_finance'))
        _NavItem(
          keyId: 'pricing_finance',
          groupId: 'finance_system',
          label: 'التسعير والتوزيع والمالية',
          icon: Icons.price_change_rounded,
          builder: (_) => SystemAndPricingServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'pricing_finance',
          ),
        ),
      if (u.canAccessService('services_zones'))
        _NavItem(
          keyId: 'services_zones',
          groupId: 'finance_system',
          label: 'الخدمات ومناطق المنزلة',
          icon: Icons.map_rounded,
          builder: (_) => SystemAndPricingServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'services_zones',
          ),
        ),
      if (u.canViewFinance)
        _NavItem(
          keyId: 'finance',
          groupId: 'finance_system',
          label: 'الدفتر المالي والمحافظ',
          icon: Icons.account_balance_wallet_rounded,
          builder: (_) => FinanceHubScreen(api: widget.api, user: u),
        ),
      if (u.canAccessService('cloud_database'))
        _NavItem(
          keyId: 'cloud_database',
          groupId: 'finance_system',
          label: 'قاعدة البيانات السحابية',
          icon: Icons.cloud_sync_rounded,
          builder: (_) => SystemAndPricingServicesScreen(
            api: widget.api,
            user: u,
            serviceKey: 'cloud_database',
          ),
        ),
      if (u.canAccessService('daily_shift'))
        _NavItem(
          keyId: 'daily_shift',
          groupId: 'finance_system',
          label: 'الوردية اليومية والتسوية',
          icon: Icons.schedule_rounded,
          builder: (_) => DailyShiftScreen(api: widget.api, user: u),
        ),
      _NavItem(
        keyId: 'governance',
        groupId: 'finance_system',
        label: u.canManageStaff ? 'الصلاحيات والشكاوى' : 'الإعدادات والحساب',
        icon: Icons.admin_panel_settings_rounded,
        builder: (_) => StaffAndGovernanceScreen(
          api: widget.api,
          user: u,
          onLoggedOut: widget.onLoggedOut,
        ),
      ),
    ];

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
      case 'captains':
        _navigateToKey('captains');
        break;
      case 'merchants':
        _navigateToKey('merchants');
        break;
      case 'support':
        _navigateToKey('support');
        break;
      case 'finance':
      case 'reports':
        _navigateToKey('finance');
        break;
      case 'alerts':
      case 'notifications':
        _notificationsInitialTab = 0;
        _navigateToKey('alerts');
        break;
      case 'staff':
      case 'activity':
      case 'governance':
        _navigateToKey('governance');
        break;
      case 'daily_shift':
      case 'rewards':
      case 'whatsapp':
      case 'storefront':
      case 'craftsman_support':
        _navigateToKey(dest);
        break;
      default:
        _navigateToKey('dashboard');
    }
  }

  List<_NavItem> _selectBottomItems(List<_NavItem> all) {
    final preferredOrder = <String>[
      'dashboard',
      if (widget.user.canViewOrders) 'orders',
      if (widget.user.canViewFleet) 'captains',
      if (widget.user.canViewMerchants) 'merchants',
      'alerts',
      if (widget.user.canViewFinance) 'finance',
      if (widget.user.canViewSupport) 'support',
      'tasks',
    ];
    final result = <_NavItem>[];
    for (final k in preferredOrder) {
      final idx = all.indexWhere((n) => n.keyId == k);
      if (idx >= 0 && result.length < 5) {
        result.add(all[idx]);
      }
    }
    return result;
  }

  String _shortBottomLabel(String keyId, String fallback) {
    switch (keyId) {
      case 'dashboard':
        return 'الرئيسية';
      case 'orders':
        return 'الطلبات';
      case 'captains':
        return 'الكباتن';
      case 'merchants':
        return 'المتاجر';
      case 'alerts':
        return 'الإشعارات';
      case 'finance':
        return 'المالية';
      case 'support':
        return 'الدعم';
      case 'tasks':
        return 'المهام';
      default:
        return fallback;
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final isDark = AdminThemeController.instance.isDark;
    final navItems = _buildNavItems();
    var currentIndex = navItems.indexWhere((n) => n.keyId == _activeKey);
    if (currentIndex < 0) currentIndex = 0;
    final activeItem = navItems[currentIndex];
    _visitedKeys.add(activeItem.keyId);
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
                      color: p.isDark ? const Color(0xFF332214) : p.surfaceAlt,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: p.border),
                    ),
                    child: Icon(Icons.menu_rounded, color: p.ink, size: 22),
                  ),
                ),
                const SizedBox(width: 8),

                // Center: Brand Logo or Active Screen Title
                Expanded(
                  child: Center(
                    child: activeItem.keyId == 'dashboard'
                        ? const OtlobhaBrandMark(size: 30, subtitle: 'لوحة التحكم الإدارية')
                        : Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                activeItem.label,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: p.ink,
                                  fontSize: 15,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                              Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    width: 6,
                                    height: 6,
                                    decoration: BoxDecoration(
                                      color: _wsConnected ? AdminPalette.emerald : AdminPalette.warning,
                                      shape: BoxShape.circle,
                                    ),
                                  ),
                                  const SizedBox(width: 4),
                                  Text(
                                    widget.user.roleNameAr,
                                    style: TextStyle(color: p.muted, fontSize: 10.5, fontWeight: FontWeight.w700),
                                  ),
                                ],
                              ),
                            ],
                          ),
                  ),
                ),

                // Left side (RTL end): Moon/Sun Quick Switch (Mockups 2, 3, 4) + Search + Bell
                InkWell(
                  onTap: () => AdminThemeController.instance.toggle(),
                  borderRadius: BorderRadius.circular(20),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                    decoration: BoxDecoration(
                      color: p.surfaceAlt,
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(color: p.border),
                    ),
                    child: Icon(
                      isDark ? Icons.nightlight_round : Icons.wb_sunny_rounded,
                      size: 17,
                      color: isDark ? AdminPalette.purpleGlow : AdminPalette.orange,
                    ),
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
                  onTap: () {
                    _notificationsInitialTab = 1;
                    _navigateToKey('alerts');
                  },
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
          // Lazily build only visited screens while preserving state when navigating back!
          body: PageEntrance(
            key: ValueKey('page-${activeItem.keyId}'),
            child: IndexedStack(
            index: currentIndex,
            children: navItems.map((item) {
              if (_visitedKeys.contains(item.keyId)) {
                return item.builder(context);
              }
              return const SizedBox.shrink();
            }).toList(),
            ),
          ),
          bottomNavigationBar: _buildBottomBar(p, bottomItems, activeItem.keyId),
        ),
      ),
    );
  }

  Widget _buildSideDrawer(AdminPalette p, List<_NavItem> navItems, String activeKey) {
    final isDark = AdminThemeController.instance.isDark;
    final topItems = navItems.where((n) => n.groupId == 'top').toList();
    final groupDefs = const [
      ('core_stores', 'الكتالوج والمتجر', Icons.store_mall_directory_rounded, AdminPalette.purpleGlow),
      ('ops_customers', 'التشغيل والعملاء', Icons.rocket_launch_rounded, AdminPalette.orange),
      ('finance_system', 'المالية والنظام', Icons.account_balance_rounded, AdminPalette.emerald),
    ];

    return Drawer(
      width: 305,
      backgroundColor: p.navBg,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.horizontal(left: Radius.circular(24)),
      ),
      child: SafeArea(
        child: Column(
          children: [
            // Brand Header
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 10),
              child: Column(
                children: [
                  const OtlobhaBrandMark(size: 40, subtitle: 'إدارة أسهل .. لعمل أكبر'),
                  const SizedBox(height: 10),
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
                                style: TextStyle(color: p.ink, fontSize: 13, fontWeight: FontWeight.w800),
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

            // Categorized 3-Group Super Admin / Delegated Services Drawer
            Expanded(
              child: ListView(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                children: [
                  ...topItems.map((item) => _buildDrawerTile(p, item, item.keyId == activeKey)),
                  for (final g in groupDefs)
                    ...() {
                      final groupItems = navItems.where((n) => n.groupId == g.$1).toList();
                      if (groupItems.isEmpty) return <Widget>[];
                      return <Widget>[
                        Padding(
                          padding: const EdgeInsets.fromLTRB(8, 12, 8, 6),
                          child: Row(
                            children: [
                              Icon(g.$3, size: 14, color: g.$4),
                              const SizedBox(width: 6),
                              Text(
                                g.$2,
                                style: TextStyle(
                                  color: g.$4,
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(child: Divider(color: p.border, height: 1)),
                            ],
                          ),
                        ),
                        ...groupItems.map((item) => _buildDrawerTile(p, item, item.keyId == activeKey)),
                      ];
                    }(),
                ],
              ),
            ),

            // Dark/Light Mode Switch
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 6, 14, 8),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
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
                      size: 19,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        isDark ? 'الوضع الليلي' : 'الوضع النهاري',
                        style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w700),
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

            // Logout Button
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 12),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AdminPalette.danger,
                    side: const BorderSide(color: AdminPalette.danger, width: 1.4),
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  ),
                  onPressed: () {
                    Navigator.of(context).pop();
                    _confirmAndLogout();
                  },
                  icon: const Icon(Icons.logout_rounded, size: 18),
                  label: const Text('تسجيل الخروج', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildDrawerTile(AdminPalette p, _NavItem item, bool selected) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: InkWell(
        onTap: () {
          Navigator.of(context).pop();
          if (item.keyId == 'alerts') _notificationsInitialTab = 0;
          _navigateToKey(item.keyId);
        },
        borderRadius: BorderRadius.circular(13),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            gradient: selected
                ? const LinearGradient(
                    colors: [Color(0xFFB91C1C), Color(0xFF7F1D1D)],
                    begin: Alignment.centerRight,
                    end: Alignment.centerLeft,
                  )
                : null,
            borderRadius: BorderRadius.circular(13),
            border: selected ? const Border(right: BorderSide(color: AdminPalette.orange, width: 4)) : null,
          ),
          child: Row(
            children: [
              Icon(item.icon, size: 19, color: selected ? Colors.white : p.muted),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  item.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: selected ? Colors.white : p.ink,
                    fontSize: 12.5,
                    fontWeight: selected ? FontWeight.w800 : FontWeight.w700,
                  ),
                ),
              ),
              if (item.badgeCount > 0)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                    color: AdminPalette.danger,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    '${item.badgeCount}',
                    style: const TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w800),
                  ),
                ),
            ],
          ),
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
                  onTap: () {
                    if (item.keyId == 'alerts') _notificationsInitialTab = 0;
                    _navigateToKey(item.keyId);
                  },
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Stack(
                        clipBehavior: Clip.none,
                        children: [
                          Icon(
                            item.icon,
                            size: 22,
                            color: selected ? AdminPalette.purpleGlow : p.muted,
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
                        _shortBottomLabel(item.keyId, item.label),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: selected ? AdminPalette.purpleGlow : p.muted,
                          fontSize: 10.5,
                          fontWeight: selected ? FontWeight.w900 : FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 3),
                      AnimatedContainer(
                        duration: const Duration(milliseconds: 200),
                        width: selected ? 30 : 0,
                        height: 3,
                        decoration: BoxDecoration(
                          gradient: const LinearGradient(colors: [AdminPalette.purpleBright, AdminPalette.orange]),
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
