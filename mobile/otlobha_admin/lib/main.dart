import 'dart:async';
import 'dart:convert';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'core/admin_api_client.dart';
import 'core/admin_push_service.dart';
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
import 'screens/unified_search_screen.dart';
import 'widgets/admin_ui.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    FirebaseMessaging.onBackgroundMessage(otlobhaAdminBackgroundHandler);
  } catch (e) {
    debugPrint('[OtlobhaAdmin] Background push registration skipped: $e');
  }
  runApp(const OtlobhaAdminApp());
}

class OtlobhaAdminApp extends StatelessWidget {
  const OtlobhaAdminApp({super.key});

  @override
  Widget build(BuildContext context) {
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
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: AdminColors.primary,
          primary: AdminColors.primary,
          secondary: AdminColors.accent,
          surface: Colors.white,
        ),
        scaffoldBackgroundColor: AdminColors.canvas,
        appBarTheme: const AppBarTheme(
          backgroundColor: Colors.white,
          foregroundColor: AdminColors.ink,
          elevation: 0.5,
          centerTitle: false,
        ),
        cardTheme: CardThemeData(
          color: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: AdminColors.border),
          ),
        ),
      ),
      home: const AdminRootGate(),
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
    if (_booting) {
      return const Directionality(
        textDirection: TextDirection.rtl,
        child: Scaffold(
          backgroundColor: Colors.white,
          body: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                CircularProgressIndicator(color: AdminColors.primary),
                SizedBox(height: 14),
                Text('جارٍ تهيئة مركز الإدارة...', style: TextStyle(fontWeight: FontWeight.w700)),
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

class _AdminShellState extends State<AdminShell> {
  String _activeKey = 'dashboard';
  String _ordersInitialFilter = 'all';
  int _fleetInitialTab = 0;
  bool _loadingDashboard = true;
  Map<String, dynamic>? _dashboardData;

  WebSocketChannel? _wsChannel;
  StreamSubscription<dynamic>? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    _initPushAndSync();
    _loadDashboard();
    _connectWebSocket();
  }

  @override
  void dispose() {
    _disposed = true;
    _wsBackoff.cancel();
    _wsSub?.cancel();
    _wsChannel?.sink.close();
    super.dispose();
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

  void _handlePushTap(Map<String, dynamic> data) {
    if (!mounted) return;
    final orderId = data['order_id']?.toString();
    final alertId = data['alert_id']?.toString();
    if (orderId != null && orderId.isNotEmpty && widget.user.canViewOrders) {
      Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => OrderDetailScreen(
            api: widget.api,
            user: widget.user,
            orderId: orderId,
          ),
        ),
      );
      return;
    }
    if (alertId != null && alertId.isNotEmpty) {
      setState(() => _activeKey = 'alerts');
    }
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
      _wsBackoff.markConnected();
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
        onError: (_) => _scheduleReconnect(),
        onDone: () {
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
    } else if (type.startsWith('order:') ||
        type.startsWith('complaint:') ||
        type.startsWith('settlement:') ||
        type.startsWith('captain:')) {
      _loadDashboard();
    }
  }

  List<_NavItem> _buildNavItems() {
    final alertsMap = (_dashboardData?['alerts'] as Map?)?.cast<String, dynamic>();
    final openAlerts = int.tryParse('${alertsMap?['open'] ?? 0}') ?? 0;

    final items = <_NavItem>[
      _NavItem(
        keyId: 'dashboard',
        label: 'الرئيسية',
        icon: Icons.dashboard_outlined,
        builder: (_) => RoleDashboardScreen(
          user: widget.user,
          dashboardData: _dashboardData,
          loading: _loadingDashboard,
          onRefresh: _loadDashboard,
          onNavigateTo: _handleQuickNavigate,
        ),
      ),
    ];

    if (widget.user.canViewOrders) {
      items.add(
        _NavItem(
          keyId: 'orders',
          label: 'الطلبات',
          icon: Icons.receipt_long_outlined,
          builder: (_) => OrdersMonitorScreen(
            api: widget.api,
            user: widget.user,
            initialFilter: _ordersInitialFilter,
          ),
        ),
      );
    }

    if (widget.user.canViewFleet || widget.user.canViewMerchants) {
      items.add(
        _NavItem(
          keyId: 'fleet_merchants',
          label: 'الأسطول والمتاجر',
          icon: Icons.store_mall_directory_outlined,
          builder: (_) => FleetAndMerchantsScreen(
            api: widget.api,
            user: widget.user,
            initialTab: _fleetInitialTab,
          ),
        ),
      );
    }

    if (widget.user.canViewSupport) {
      items.add(
        _NavItem(
          keyId: 'support',
          label: 'الدعم والمحادثات',
          icon: Icons.support_agent_outlined,
          builder: (_) => SupportCenterScreen(api: widget.api, user: widget.user),
        ),
      );
    }

    if (widget.user.canViewFinance) {
      items.add(
        _NavItem(
          keyId: 'finance',
          label: 'المالية والتقارير',
          icon: Icons.account_balance_wallet_outlined,
          builder: (_) => FinanceHubScreen(api: widget.api, user: widget.user),
        ),
      );
    }

    items.add(
      _NavItem(
        keyId: 'alerts',
        label: 'التنبيهات',
        icon: Icons.notifications_active_outlined,
        badgeCount: openAlerts,
        builder: (_) => AlertsCenterScreen(api: widget.api, user: widget.user),
      ),
    );

    items.add(
      _NavItem(
        keyId: 'governance',
        label: widget.user.canManageStaff ? 'الحوكمة' : 'الإعدادات',
        icon: widget.user.canManageStaff ? Icons.admin_panel_settings_outlined : Icons.settings_outlined,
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
    setState(() {
      switch (dest) {
        case 'orders_unassigned':
          _ordersInitialFilter = 'unassigned';
          _activeKey = 'orders';
          break;
        case 'orders':
          _ordersInitialFilter = 'all';
          _activeKey = 'orders';
          break;
        case 'fleet':
          _fleetInitialTab = 0;
          _activeKey = 'fleet_merchants';
          break;
        case 'merchants':
          _fleetInitialTab = 1;
          _activeKey = 'fleet_merchants';
          break;
        case 'support':
          _activeKey = 'support';
          break;
        case 'finance':
        case 'reports':
          _activeKey = 'finance';
          break;
        case 'alerts':
          _activeKey = 'alerts';
          break;
        default:
          _activeKey = 'dashboard';
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final navItems = _buildNavItems();
    var currentIndex = navItems.indexWhere((n) => n.keyId == _activeKey);
    if (currentIndex < 0) currentIndex = 0;
    final activeItem = navItems[currentIndex];

    // Material NavigationBar supports max 5 destinations comfortably; overflow goes into drawer automatically
    final bottomItems = navItems.length <= 5 ? navItems : navItems.sublist(0, 4);
    final hasOverflowDrawer = navItems.length > 5;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(activeItem.label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16.5)),
              Text(widget.user.roleNameAr, style: const TextStyle(fontSize: 11.5, color: AdminColors.muted)),
            ],
          ),
          actions: [
            IconButton(
              tooltip: 'بحث مركزي',
              icon: const Icon(Icons.search),
              onPressed: () {
                Navigator.of(context).push(
                  MaterialPageRoute(
                    builder: (_) => UnifiedSearchScreen(api: widget.api, user: widget.user),
                  ),
                );
              },
            ),
            IconButton(
              tooltip: 'تحديث',
              icon: const Icon(Icons.refresh),
              onPressed: _loadDashboard,
            ),
          ],
        ),
        drawer: hasOverflowDrawer
            ? Drawer(
                child: SafeArea(
                  child: Column(
                    children: [
                      UserAccountsDrawerHeader(
                        decoration: const BoxDecoration(color: AdminColors.primary),
                        accountName: Text(widget.user.fullName, style: const TextStyle(fontWeight: FontWeight.w800)),
                        accountEmail: Text('${widget.user.roleNameAr}\n${widget.user.email}'),
                      ),
                      Expanded(
                        child: ListView(
                          children: navItems.map((item) {
                            final selected = item.keyId == activeItem.keyId;
                            return ListTile(
                              selected: selected,
                              selectedColor: AdminColors.primary,
                              leading: Icon(item.icon),
                              title: Text(item.label, style: const TextStyle(fontWeight: FontWeight.w700)),
                              trailing: item.badgeCount > 0
                                  ? StatusPill(text: '${item.badgeCount}', color: AdminColors.danger)
                                  : null,
                              onTap: () {
                                Navigator.pop(context);
                                setState(() => _activeKey = item.keyId);
                              },
                            );
                          }).toList(),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            : null,
        body: activeItem.builder(context),
        bottomNavigationBar: NavigationBar(
          selectedIndex: bottomItems.indexWhere((b) => b.keyId == activeItem.keyId).clamp(0, bottomItems.length - 1),
          onDestinationSelected: (idx) {
            setState(() => _activeKey = bottomItems[idx].keyId);
          },
          destinations: bottomItems.map((item) {
            return NavigationDestination(
              icon: item.badgeCount > 0
                  ? Badge(label: Text('${item.badgeCount}'), child: Icon(item.icon))
                  : Icon(item.icon),
              label: item.label,
            );
          }).toList(),
        ),
      ),
    );
  }
}
