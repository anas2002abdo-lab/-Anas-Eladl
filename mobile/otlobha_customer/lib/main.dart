import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:geolocator/geolocator.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'core/api_client.dart';
import 'core/cart_addons_helper.dart';
import 'core/push_notification_service.dart';
import 'core/ws_backoff.dart';
import 'screens/home_screen.dart';
import 'screens/services_hub_screen.dart';
import 'screens/offers_screen.dart';
import 'screens/cart_screen.dart';
import 'screens/profile_screen.dart';
import 'screens/notifications_screen.dart';
import 'screens/order_chat_screen.dart';
import 'screens/customer_order_details_screen.dart';
import 'screens/trip_chat_screen.dart';
import 'screens/customer_otp_login_screen.dart';
import 'screens/complete_profile_screen.dart';
import 'screens/support_screen.dart';
import 'screens/storefront_categories_screen.dart';
import 'screens/storefront_product_pager_sheet.dart';
import 'screens/storefront_smart_search_screen.dart';
import 'screens/storefront_assistant_sheet.dart';
import 'screens/store_page_screen.dart';
import 'screens/followed_stores_screen.dart';
import 'screens/recipes_screen.dart';
import 'screens/rewards_screen.dart';
import 'screens/splash_screen.dart';

class _OtlobhaHttpOverrides extends HttpOverrides {
  @override
  HttpClient createHttpClient(SecurityContext? context) {
    final client = super.createHttpClient(context);
    client.connectionTimeout = const Duration(seconds: 10);
    client.idleTimeout = const Duration(seconds: 8);
    client.maxConnectionsPerHost = 6;
    return client;
  }
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  HttpOverrides.global = _OtlobhaHttpOverrides();
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp().timeout(const Duration(seconds: 3));
    }
    FirebaseMessaging.onBackgroundMessage(otlobhaCustomerBackgroundHandler);
  } catch (e) {
    debugPrint('[CustomerMain] Firebase pre-init skipped: $e');
  }
  runApp(const OtlobhaCustomerApp());
}

typedef MyApp = OtlobhaCustomerApp;

class OtlobhaCustomerApp extends StatelessWidget {
  const OtlobhaCustomerApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'اطلبها – Otlobha',
      debugShowCheckedModeBanner: false,
      locale: const Locale('ar', 'EG'),
      supportedLocales: const [Locale('ar', 'EG'), Locale('en', 'US')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFFA92224),
          primary: const Color(0xFFA92224),
          secondary: const Color(0xFFF5A623),
        ),
        scaffoldBackgroundColor: const Color(0xFFF8FAFC),
        appBarTheme: const AppBarTheme(
          backgroundColor: Color(0xFFA92224),
          foregroundColor: Colors.white,
          elevation: 0,
        ),
      ),
      home: const CustomerShell(),
    );
  }
}

class CustomerShell extends StatefulWidget {
  const CustomerShell({super.key});

  @visibleForTesting
  static void resetColdSplashForTest() {
    _CustomerShellState._coldStartSplashShown = false;
  }

  @override
  State<CustomerShell> createState() => _CustomerShellState();
}

class _CustomerShellState extends State<CustomerShell> with WidgetsBindingObserver {
  static bool _coldStartSplashShown = false;
  final OtlobhaCustomerApi api = OtlobhaCustomerApi();
  bool _sessionRestored = false;
  late bool _splashFinished = _coldStartSplashShown;
  bool _isAuthenticated = false;
  bool _isGuest = false;
  bool _showAuthScreen = true;
  bool _needsProfileCompletion = false;
  bool _isEmailVerified = true;
  bool _verifyNotifShownForSession = false;
  Map<String, dynamic> _currentUserSnapshot = {};
  int _index = 0; // 0: الرئيسية | 1: الأقسام | 2: الخدمات | 3: السلة | 4: حسابي | 5: العروض والكوبونات
  String _serviceSubView = 'hub';
  // Two-half strip section on home: «الأقسام» is the opening section; any
  // other section's actual page opens inline under the banner/strip.
  String _homeStripSectionId = 'sections';
  bool _loading = true;
  Map<String, dynamic> _bootstrap = {};
  List<Map<String, dynamic>> _storefrontCategories = [];
  String _storefrontFilter = 'for_you';
  String _storefrontMainCategoryId = '';
  String _storefrontMainCategoryName = '';
  String _storefrontCategoryId = '';
  String _storefrontCategoryName = '';
  String _storefrontBrand = '';
  String _storefrontMerchantId = '';
  String _storefrontMerchantName = '';
  final Map<String, int> _quickCart = {};
  final Map<String, Map<String, dynamic>> _cartProductsCache = {};
  String _quickMerchantId = '';
  Map<String, dynamic>? _prescriptionCart;
  String _selectedZoneId = 'zn_city_center';
  String _orderChannel = 'catalog';
  String _couponCode = '';
  double _appliedDiscount = 0;
  Map<String, dynamic>? _rewardsConfig;
  String _selectedRewardId = '';
  String _customerName = '';
  String _customerEmail = '';
  String _customerPhone = '';
  String _addressLandmark = '';
  double? _customerLat;
  double? _customerLng;
  bool _gpsSyncInFlight = false;
  Timer? _pollTimer;
  WebSocketChannel? _ridesWs;
  StreamSubscription? _ridesSub;
  final WsBackoffController _wsBackoff = WsBackoffController();
  Map<String, dynamic>? _pendingPushTap;
  String? _pendingDeepLinkUrl;
  int _loadSeq = 0;
  static const MethodChannel _deepLinkChannel = MethodChannel('com.otlobha.customer/deep_links');

  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();
  final GlobalKey<StorefrontCategoriesScreenState> _categoriesKey = GlobalKey<StorefrontCategoriesScreenState>();
  final List<int> _tabHistory = <int>[];
  DateTime? _lastBackPressAt;

  static const String _prefGuestMode = 'otlobha_cust_is_guest';
  static const String _prefTabIndex = 'otlobha_cust_tab_index';
  static const String _prefServiceSubView = 'otlobha_cust_service_sub_view';
  static const String _prefSavedCart = 'otlobha_cust_saved_cart';
  Timer? _cartSyncTimer;

  Future<void> _refreshStorefrontCategories() async {
    try {
      final res = await api.getStorefrontHome(page: 1, limit: 1);
      final rawCats = (res['categories'] as List?) ?? [];
      final parsedCats = rawCats.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      if (mounted) {
        setState(() => _storefrontCategories = parsedCats);
      }
    } catch (_) {}
  }

  static const String _defaultPausedServiceMsgAr = 'الخدمة متوقفة مؤقتاً، نأسف على إزعاجكم، سيتم الإصلاح في أقرب وقت';

  String _serviceKeyForSubView(String sub) {
    switch (sub) {
      case 'rides':
      case 'rides_parcels':
        return 'rides';
      case 'parcels':
      case 'cargo_move':
        return 'parcels';
      case 'free':
        return 'free_order';
      default:
        return sub;
    }
  }

  bool _checkServiceEnabledOrAlert(String rawKey) {
    final key = _serviceKeyForSubView(rawKey);
    final services = (_bootstrap['services'] as List?) ?? [];
    Map<String, dynamic>? cfg;
    for (final s in services) {
      if (s is Map && s['service_key']?.toString() == key) {
        cfg = Map<String, dynamic>.from(s);
        break;
      }
    }
    if (cfg == null) return true;
    final enabled = cfg['is_enabled'] == true || cfg['is_enabled'] == 1;
    if (enabled) return true;
    final title = ((cfg['name_ar'] ?? '').toString().trim().isNotEmpty) ? cfg['name_ar'].toString().trim() : key;
    final msg = ((cfg['maintenance_msg_ar'] ?? '').toString().trim().isNotEmpty)
        ? cfg['maintenance_msg_ar'].toString().trim()
        : _defaultPausedServiceMsgAr;
    if (mounted) {
      showDialog<void>(
        context: context,
        builder: (ctx) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
            title: Row(
              children: [
                const Icon(Icons.warning_amber_rounded, color: Color(0xFFD97706)),
                const SizedBox(width: 8),
                Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15))),
              ],
            ),
            content: Text(msg, style: const TextStyle(fontSize: 13.5, height: 1.5, color: Color(0xFF334155))),
            actions: [
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: const Color(0xFFA92224)),
                onPressed: () => Navigator.pop(ctx),
                child: const Text('حسناً'),
              ),
            ],
          ),
        ),
      );
    }
    return false;
  }

  void _switchTab(int nextIndex, {String? serviceSubView, bool recordHistory = true}) {
    if (serviceSubView != null && serviceSubView != 'hub') {
      if (!_checkServiceEnabledOrAlert(serviceSubView)) return;
    }
    final prevIndex = _index;
    setState(() {
      if (recordHistory && prevIndex != nextIndex) {
        if (_tabHistory.isEmpty || _tabHistory.last != prevIndex) {
          _tabHistory.add(prevIndex);
          if (_tabHistory.length > 20) _tabHistory.removeAt(0);
        }
      }
      if (serviceSubView != null) {
        _serviceSubView = serviceSubView;
      }
      if (nextIndex != 0) {
        _homeStripSectionId = 'sections';
      }
      _index = nextIndex;
    });
    _persistNavState(tabIndex: nextIndex, subView: serviceSubView);
    if (nextIndex == 1) {
      _refreshStorefrontCategories();
    }
  }

  void _handleSystemBack() {
    // 1. Close open Drawer first
    if (_scaffoldKey.currentState?.isDrawerOpen == true) {
      Navigator.of(context).pop();
      return;
    }

    // 1B. If a strip section page is open inline on Home, back returns to
    // «الأقسام» first.
    if (_index == 0 && _homeStripSectionId != 'sections') {
      setState(() {
        _homeStripSectionId = 'sections';
        _serviceSubView = 'hub';
      });
      return;
    }

    // 2. If currently on Home tab with any active filter/category/brand/merchant, clear it first
    if (_index == 0 &&
        (_storefrontMainCategoryId.isNotEmpty ||
            _storefrontCategoryId.isNotEmpty ||
            _storefrontBrand.isNotEmpty ||
            _storefrontMerchantId.isNotEmpty ||
            _storefrontFilter != 'for_you')) {
      setState(() {
        _storefrontFilter = 'for_you';
        _storefrontMainCategoryId = '';
        _storefrontMainCategoryName = '';
        _storefrontCategoryId = '';
        _storefrontCategoryName = '';
        _storefrontBrand = '';
        _storefrontMerchantId = '';
        _storefrontMerchantName = '';
      });
      return;
    }

    // 2B. If inside Categories tab viewing inline subcategories/products, step back to Root Squares first
    if (_index == 1 && _categoriesKey.currentState?.handleSystemBack() == true) {
      return;
    }

    // 3. If inside Services tab sub-view (stores / pharmacy / rides_parcels / market), return to hub
    if (_index == 2 && _serviceSubView != 'hub') {
      setState(() => _serviceSubView = 'hub');
      _persistNavState(subView: 'hub');
      return;
    }

    // 4. Step back through previous visited tabs
    while (_tabHistory.isNotEmpty) {
      final prev = _tabHistory.removeLast();
      if (prev != _index) {
        setState(() => _index = prev);
        _persistNavState(tabIndex: prev);
        return;
      }
    }

    // 5. Return to Home tab if currently on another tab
    if (_index != 0) {
      setState(() => _index = 0);
      _persistNavState(tabIndex: 0);
      return;
    }

    // 6. On Home root: double-back within 2 seconds exits the app cleanly
    final now = DateTime.now();
    if (_lastBackPressAt != null && now.difference(_lastBackPressAt!) <= const Duration(seconds: 2)) {
      SystemNavigator.pop();
      return;
    }
    _lastBackPressAt = now;
    if (mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          const SnackBar(
            content: Text('اضغط زر الرجوع مرة أخرى للخروج من التطبيق'),
            duration: Duration(seconds: 2),
          ),
        );
    }
  }

  void _startForegroundTimers() {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (_isAuthenticated && !_isGuest) _silentSync();
    });
  }

  void _stopForegroundTimers() {
    _pollTimer?.cancel();
    _pollTimer = null;
  }

  void _closeRidesWs() {
    _wsBackoff.cancelPending();
    _ridesSub?.cancel();
    _ridesSub = null;
    try {
      _ridesWs?.sink.close();
    } catch (_) {}
    _ridesWs = null;
  }

  bool get _isFlutterTest => Platform.environment.containsKey('FLUTTER_TEST');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _restoreSavedNavigationAndSession();
    if (!_isFlutterTest) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        unawaited(
          CustomerPushNotificationService.instance
              .initialize(
            onNotificationTap: _handlePushNotificationTap,
            onForegroundNotification: () {
              if (_isAuthenticated && !_isGuest) _silentSync();
            },
          )
              .then((_) {
            if (mounted) {
              unawaited(CustomerPushNotificationService.instance.requestPermission());
            }
          }),
        );
      });
      _startForegroundTimers();
      _initDeepLinkListener();
    }
  }

  Future<void> _initDeepLinkListener() async {
    _deepLinkChannel.setMethodCallHandler((call) async {
      if (call.method == 'onDeepLink') {
        final raw = call.arguments?.toString().trim() ?? '';
        if (raw.isNotEmpty) _handleIncomingUrl(raw);
      }
    });
    try {
      final initial = await _deepLinkChannel.invokeMethod<String>('consumeInitialDeepLink');
      if (initial != null && initial.trim().isNotEmpty) {
        _handleIncomingUrl(initial.trim());
      }
    } catch (_) {}
  }

  void _handleIncomingUrl(String rawUrl) {
    final uri = Uri.tryParse(rawUrl.trim());
    if (uri == null) return;
    String? merchantId;
    if (uri.scheme == 'otlobha' && uri.host == 'store') {
      if (uri.pathSegments.isNotEmpty) {
        merchantId = uri.pathSegments.first.trim();
      }
    } else if (uri.pathSegments.length >= 2 && uri.pathSegments.first == 'store') {
      merchantId = uri.pathSegments[1].trim();
    } else if (uri.queryParameters.containsKey('store')) {
      merchantId = uri.queryParameters['store']?.trim();
    }
    if (merchantId == null || merchantId.isEmpty) return;

    if (!mounted || _showAuthScreen || _needsProfileCompletion) {
      _pendingDeepLinkUrl = rawUrl;
      return;
    }
    final targetId = merchantId;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _openStorePage(targetId);
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final push = CustomerPushNotificationService.instance;
    if (state == AppLifecycleState.inactive) {
      push.scheduleNativeBackgroundSync(fastCheck: true);
      return;
    }
    if (state == AppLifecycleState.paused || state == AppLifecycleState.detached || state == AppLifecycleState.hidden) {
      _stopForegroundTimers();
      _closeRidesWs();
      push.scheduleNativeBackgroundSync(fastCheck: true);
      return;
    }
    if (state == AppLifecycleState.resumed) {
      api.resetConnectionPool();
      _startForegroundTimers();
      push.refreshShownIdsFromStorage();
      if (_isAuthenticated && !_isGuest) {
        unawaited(
          api.reloadTokensFromStorage().then((_) {
            if (!mounted || !_isAuthenticated || _isGuest) return;
            if (!_needsProfileCompletion) {
              _syncRidesWsConnection();
              if (_loading || _bootstrap.isEmpty) {
                _loadData();
              } else {
                _silentSync();
              }
            }
            if (push.currentToken == null || !push.isTokenSynced) {
              push.registerForAuthenticatedUser(api);
            }
          }),
        );
      } else if (_isGuest) {
        if (_loading || _bootstrap.isEmpty) {
          _loadData();
        }
      }
    }
  }

  Future<void> _openExternalVerifyEmailPage({String? email}) async {
    final targetEmail = (email != null && email.trim().isNotEmpty) ? email.trim() : _customerEmail.trim();
    final uri = api.verifyEmailExternalUri(email: targetEmail, autoSend: true);
    final safeExternal = await api.isSafeExternalPortalUri(uri);
    if (safeExternal) {
      try {
        final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
        if (ok) return;
      } catch (_) {}
    }

    // Never open an unverified URL that could expose the Admin Dashboard; verify securely inside the app.
    if (!mounted) return;
    await _showInAppEmailVerifyDialog(targetEmail);
  }

  Future<void> _openPrivacyPolicy() async {
    final uri = api.privacyPolicyExternalUri();
    final safeExternal = await api.isSafeExternalPortalUri(uri);
    if (safeExternal) {
      try {
        final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
        if (ok) return;
      } catch (_) {}
    }
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text(
            'سياسة الخصوصية وحماية البيانات',
            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
          ),
          content: const SingleChildScrollView(
            child: Text(
              'نلتزم في تطبيق اطلبها (Otlobha) بحماية خصوصية بياناتك:\n\n'
              '• البيانات التي نجمعها: الاسم، رقم الهاتف، البريد الإلكتروني، عنوان التوصيل والموقع الجغرافي (GPS) عند استخدامك ميزة تحديد الموقع، وتفاصيل الطلبات والشات، ومعرّف إشعارات FCM.\n'
              '• الاستخدام والمشاركة: تُستخدم البيانات فقط لتنفيذ طلباتك ومشاركتها مع المتجر وكابتن التوصيل المختص، ولا يتم بيع أو مشاركة بياناتك مع أي أطراف تسويقية.\n'
              '• الأمان: جميع الاتصالات مشفرة عبر بروتوكول HTTPS.\n'
              '• حذف الحساب: يمكنك حذف حسابك وجميع بياناتك نهائيًا في أي وقت من قائمة الحساب عبر زر «حذف الحساب نهائيًا».\n'
              '• التواصل: anas2002abdo@gmail.com',
              style: TextStyle(fontSize: 13, height: 1.65),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('إغلاق'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _showInAppEmailVerifyDialog(String email) async {
    final emailCtrl = TextEditingController(text: email);
    final codeCtrl = TextEditingController();
    bool codeSent = false;
    bool useLegacyOtp = false;
    bool busy = false;
    String? feedback;
    bool feedbackOk = false;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
            title: const Text('توثيق البريد الإلكتروني'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (feedback != null) ...[
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: feedbackOk ? const Color(0xFFF0FDFA) : const Color(0xFFFEF2F2),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: feedbackOk ? const Color(0xFF99F6E4) : const Color(0xFFFECACA)),
                      ),
                      child: Text(
                        feedback!,
                        style: TextStyle(
                          color: feedbackOk ? const Color(0xFF0F766E) : const Color(0xFFB91C1C),
                          fontSize: 12.5,
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                  ],
                  Directionality(
                    textDirection: TextDirection.ltr,
                    child: TextField(
                      controller: emailCtrl,
                      keyboardType: TextInputType.emailAddress,
                      decoration: const InputDecoration(labelText: 'البريد الإلكتروني', border: OutlineInputBorder()),
                    ),
                  ),
                  const SizedBox(height: 10),
                  OutlinedButton(
                    onPressed: busy
                        ? null
                        : () async {
                            final cleanEmail = OtlobhaCustomerApi.normalizeEmail(emailCtrl.text);
                            if (cleanEmail == null) {
                              setDialogState(() {
                                feedback = 'يرجى إدخال بريد إلكتروني صحيح';
                                feedbackOk = false;
                              });
                              return;
                            }
                            setDialogState(() => busy = true);
                            try {
                              final res = await api.requestEmailVerifyCode(cleanEmail);
                              if (res['already_verified'] == true) {
                                if (ctx.mounted) Navigator.of(ctx).pop();
                                _silentSync();
                                return;
                              }
                              setDialogState(() {
                                busy = false;
                                codeSent = true;
                                useLegacyOtp = res['verify_flow'] == 'legacy_otp';
                                feedback =
                                    (res['message'] ?? 'تم إرسال رمز التوثيق المكون من 6 أرقام إلى بريدك').toString();
                                feedbackOk = true;
                              });
                            } catch (e) {
                              setDialogState(() {
                                busy = false;
                                feedback = e.toString().replaceFirst('Exception: ', '');
                                feedbackOk = false;
                              });
                            }
                          },
                    child: Text(codeSent ? 'إعادة إرسال الرمز' : 'إرسال رمز التوثيق على البريد'),
                  ),
                  const SizedBox(height: 10),
                  Directionality(
                    textDirection: TextDirection.ltr,
                    child: TextField(
                      controller: codeCtrl,
                      keyboardType: TextInputType.number,
                      maxLength: 6,
                      textAlign: TextAlign.center,
                      decoration: const InputDecoration(
                          labelText: 'رمز التوثيق (6 أرقام)', counterText: '', border: OutlineInputBorder()),
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: busy ? null : () => Navigator.of(ctx).pop(),
                child: const Text('إغلاق'),
              ),
              ElevatedButton(
                style:
                    ElevatedButton.styleFrom(backgroundColor: const Color(0xFFA92224), foregroundColor: Colors.white),
                onPressed: busy
                    ? null
                    : () async {
                        final cleanEmail = OtlobhaCustomerApi.normalizeEmail(emailCtrl.text);
                        final code = codeCtrl.text.trim();
                        if (cleanEmail == null || code.length != 6) {
                          setDialogState(() {
                            feedback = 'أدخل البريد الإلكتروني ورمز التوثيق المكون من 6 أرقام';
                            feedbackOk = false;
                          });
                          return;
                        }
                        setDialogState(() => busy = true);
                        try {
                          await api.confirmEmailVerifyCode(
                            email: cleanEmail,
                            code: code,
                            useLegacyOtpFlow: useLegacyOtp,
                          );
                          if (ctx.mounted) Navigator.of(ctx).pop();
                          if (mounted) {
                            setState(() => _isEmailVerified = true);
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(content: Text('تم توثيق بريدك الإلكتروني بنجاح ✓')),
                            );
                          }
                          _silentSync();
                        } catch (e) {
                          setDialogState(() {
                            busy = false;
                            feedback = e.toString().replaceFirst('Exception: ', '');
                            feedbackOk = false;
                          });
                        }
                      },
                child: Text(busy ? 'جاري التحقق...' : 'تأكيد التوثيق'),
              ),
            ],
          ),
        ),
      ),
    );
    emailCtrl.dispose();
    codeCtrl.dispose();
  }

  void _maybeTriggerEmailVerificationNotification() {
    if (_isAuthenticated &&
        !_isGuest &&
        !_isEmailVerified &&
        _customerEmail.trim().isNotEmpty &&
        !_verifyNotifShownForSession) {
      _verifyNotifShownForSession = true;
      CustomerPushNotificationService.instance.showEmailVerificationLocalNotification(email: _customerEmail);
    }
  }

  Future<void> _persistNavState({int? tabIndex, String? subView, bool? guest}) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (tabIndex != null) await prefs.setInt(_prefTabIndex, tabIndex);
      if (subView != null) await prefs.setString(_prefServiceSubView, subView);
      if (guest != null) await prefs.setBool(_prefGuestMode, guest);
    } catch (_) {}
  }

  // «السلة المتروكة»: keep the cart on the phone and sync it to the server
  // so it survives closing the app and reminders can be sent.
  List<Map<String, dynamic>> _cartSnapshotItems() {
    final allProducts = (_bootstrap['products'] as List?) ?? const [];
    final bootstrapById = <String, Map<String, dynamic>>{};
    for (final p in allProducts) {
      if (p is Map && p['id'] != null) {
        bootstrapById[p['id'].toString()] = Map<String, dynamic>.from(p);
      }
    }
    final items = <Map<String, dynamic>>[];
    for (final entry in _quickCart.entries) {
      if (entry.value <= 0) continue;
      final basePid = baseProductIdFromCartKey(entry.key);
      final p = _cartProductsCache[entry.key] ?? _cartProductsCache[basePid] ?? bootstrapById[basePid];
      if (p == null) continue;
      final rawUnit = p['effective_price'] ?? p['sale_price'] ?? p['base_price'] ?? p['price'] ?? 0;
      final baseUnit = rawUnit is num ? rawUnit.toDouble() : (double.tryParse('$rawUnit') ?? 0.0);
      final unit = baseUnit + computeAddonsTotal(extractSelectedAddons(p));
      final isWeighted = p['is_weighted'] == true || p['is_weighted'] == 1;
      final rawStep = p['weight_step'];
      final parsedStep = rawStep is num ? rawStep.toDouble() : (double.tryParse('${rawStep ?? ''}') ?? 0.25);
      final weightStep = isWeighted ? (parsedStep > 0 && parsedStep <= 10 ? parsedStep : 0.25) : 1.0;
      items.add({
        'cart_key': entry.key,
        'product_id': basePid,
        'merchant_id': (p['merchant_id'] ?? '').toString(),
        'name_ar': (p['name_ar'] ?? '').toString(),
        'quantity': entry.value,
        'unit_price': double.parse((unit * weightStep).toStringAsFixed(2)),
        'product': p,
      });
    }
    return items;
  }

  void _persistCart() {
    _cartSyncTimer?.cancel();
    _cartSyncTimer = Timer(const Duration(milliseconds: 600), () async {
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString(
          _prefSavedCart,
          jsonEncode({
            'cart': _quickCart,
            'cache': _cartProductsCache,
            'merchant_id': _quickMerchantId,
            'prescription': _prescriptionCart,
          }),
        );
      } catch (_) {}
      if (_isAuthenticated && !_isGuest && api.hasTokens) {
        try {
          await api.syncSavedCart(_cartSnapshotItems());
        } catch (_) {}
      }
    });
  }

  Future<void> _restoreSavedCart() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_prefSavedCart);
      if (raw != null && raw.isNotEmpty) {
        final decoded = jsonDecode(raw);
        if (decoded is Map) {
          final cartRaw = decoded['cart'];
          final cacheRaw = decoded['cache'];
          if (cartRaw is Map && cacheRaw is Map && mounted) {
            setState(() {
              _quickCart.clear();
              cartRaw.forEach((k, v) {
                final qty = v is num ? v.toInt() : int.tryParse('$v') ?? 0;
                if (qty > 0) _quickCart['$k'] = qty;
              });
              _cartProductsCache.clear();
              cacheRaw.forEach((k, v) {
                if (v is Map) {
                  _cartProductsCache['$k'] = Map<String, dynamic>.from(v);
                }
              });
              final mid = (decoded['merchant_id'] ?? '').toString();
              if (mid.isNotEmpty) _quickMerchantId = mid;
              final rx = decoded['prescription'];
              if (rx is Map && (rx['merchant_id'] ?? '').toString().isNotEmpty) {
                _prescriptionCart = Map<String, dynamic>.from(rx);
              }
            });
          }
        }
      }
      if (_quickCart.isEmpty && _isAuthenticated && !_isGuest && api.hasTokens) {
        final res = await api.getSavedCart();
        final items = (res['items'] as List?) ?? const [];
        if (items.isNotEmpty && mounted) {
          setState(() {
            for (final rawItem in items) {
              if (rawItem is! Map) continue;
              final item = Map<String, dynamic>.from(rawItem);
              final key = (item['cart_key'] ?? item['product_id'] ?? '').toString();
              final qty = item['quantity'] is num
                  ? (item['quantity'] as num).toInt()
                  : int.tryParse('${item['quantity'] ?? 0}') ?? 0;
              if (key.isEmpty || qty <= 0) continue;
              _quickCart[key] = qty;
              final product = item['product'];
              if (product is Map) {
                _cartProductsCache[key] = Map<String, dynamic>.from(product);
                final mid = (product['merchant_id'] ?? item['merchant_id'] ?? '').toString();
                if (mid.isNotEmpty) _quickMerchantId = mid;
              }
            }
          });
          _persistCart();
        }
      } else if (_quickCart.isNotEmpty) {
        // Re-syncing the same cart keeps the abandonment clock untouched.
        _persistCart();
      }
    } catch (_) {}
  }

  bool _checkNeedsProfileCompletion(Map<String, dynamic> user) {
    if (user['needs_profile_completion'] == true) return true;
    if (user['profile_completed'] == false) return true;
    final phone = (user['phone'] ?? '').toString().trim();
    if (phone.isEmpty && user['profile_completed'] != true) return true;
    return false;
  }

  Future<void> _restoreSavedNavigationAndSession() async {
    try {
      final prefs = _isFlutterTest
          ? await SharedPreferences.getInstance()
          : await SharedPreferences.getInstance().timeout(const Duration(seconds: 3));
      final savedTab = prefs.getInt(_prefTabIndex) ?? 0;
      final savedSub = prefs.getString(_prefServiceSubView) ?? 'hub';
      final savedGuest = prefs.getBool(_prefGuestMode) ?? false;
      final savedUser = _isFlutterTest ? null : await api.restorePersistedSession();

      if (!mounted) return;
      if (savedUser != null && api.hasTokens) {
        final needsProfile = _checkNeedsProfileCompletion(savedUser);
        setState(() {
          _isAuthenticated = true;
          _isGuest = false;
          _showAuthScreen = false;
          _needsProfileCompletion = needsProfile;
          _isEmailVerified = savedUser['is_email_verified'] == true || savedUser['is_email_verified'] == 1;
          _currentUserSnapshot = savedUser;
          _customerEmail = savedUser['email']?.toString() ?? '';
          _customerName = savedUser['full_name']?.toString() ?? '';
          _customerPhone = savedUser['phone']?.toString() ?? '';
          _addressLandmark = savedUser['address_landmark']?.toString() ?? '';
          _applyCustomerCoordsFromMap(savedUser);
          final zoneId = savedUser['default_zone_id']?.toString() ?? '';
          if (zoneId.isNotEmpty) _selectedZoneId = zoneId;
          _index = savedTab.clamp(0, 5);
          _serviceSubView = savedSub;
          if (needsProfile) _loading = false;
        });
        if (!needsProfile) {
          _restoreSavedCart();
          _loadData();
          _syncCustomerGps(requestPermission: false);
          CustomerPushNotificationService.instance.registerForAuthenticatedUser(api);
          _maybeTriggerEmailVerificationNotification();
        }
      } else if (savedGuest) {
        setState(() {
          _isGuest = true;
          _isAuthenticated = false;
          _showAuthScreen = false;
          _customerName = 'زائر اطلبها';
          _index = savedTab.clamp(0, 5);
          _serviceSubView = savedSub;
          if (_isFlutterTest) _loading = false;
        });
        if (!_isFlutterTest) {
          _restoreSavedCart();
          _loadData();
        }
      } else {
        setState(() => _loading = false);
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    } finally {
      if (mounted) {
        setState(() => _sessionRestored = true);
      }
    }
  }

  void _markLocalNotificationRead(String notifId) {
    final cleanId = notifId.trim();
    if (cleanId.isEmpty) return;
    final current = _bootstrap['notifications'];
    if (current is! List) return;
    final updated = current.map((raw) {
      if (raw is Map && (raw['id']?.toString().trim() ?? '') == cleanId) {
        return <String, dynamic>{...Map<String, dynamic>.from(raw), 'is_read': true};
      }
      return raw;
    }).toList();
    if (mounted) {
      setState(() {
        _bootstrap = <String, dynamic>{..._bootstrap, 'notifications': updated};
      });
    }
  }

  void _markAllLocalNotificationsRead() {
    final current = _bootstrap['notifications'];
    if (current is! List) return;
    final updated = current.map((raw) {
      if (raw is Map) {
        return <String, dynamic>{...Map<String, dynamic>.from(raw), 'is_read': true};
      }
      return raw;
    }).toList();
    if (mounted) {
      setState(() {
        _bootstrap = <String, dynamic>{..._bootstrap, 'notifications': updated};
      });
    }
  }

  Future<void> _openProductDeepLink(String productId) async {
    final cleanId = productId.trim();
    if (cleanId.isEmpty) {
      _switchTab(0);
      return;
    }
    try {
      final list =
          ((_bootstrap['products'] as List?) ?? []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      final idx = list.indexWhere((p) => (p['id'] ?? '').toString() == cleanId);
      if (idx >= 0 && mounted) {
        await showStorefrontProductPager(
          context: context,
          api: api,
          products: list,
          initialIndex: idx,
          getCartCount: () => _quickCart.values.fold<int>(0, (s, v) => s + v),
          onAddToCart: _onQuickAdd,
          onOpenCart: () => _switchTab(3),
          onSelectBrand: _selectStorefrontBrand,
          onSelectStore: _selectStorefrontMerchant,
        );
        return;
      }
    } catch (_) {}
    _switchTab(0);
  }

  void _handlePushNotificationTap(Map<String, dynamic> data) {
    if (!mounted) return;
    if (!_isAuthenticated || _isGuest) {
      _pendingPushTap = data;
      return;
    }

    final rawDeepLink = (data['deep_link'] ?? '').toString().trim();
    final deepLink = rawDeepLink.toLowerCase();
    var orderId = (data['order_id'] ?? '').toString().trim();
    var tripId = (data['trip_id'] ?? '').toString().trim();
    // Stored notifications carry the target id inside deep_link itself
    // (order:<id>, order_chat:<id>, trip:<id>, trip_chat:<id>) so tapping
    // from the inbox opens the same page as tapping the push.
    String suffixId(String prefix) => deepLink.startsWith(prefix) ? rawDeepLink.substring(prefix.length).trim() : '';
    if (orderId.isEmpty) orderId = suffixId('order_chat:');
    if (orderId.isEmpty) orderId = suffixId('order:');
    if (tripId.isEmpty) tripId = suffixId('trip_chat:');
    if (tripId.isEmpty) tripId = suffixId('trip:');
    final notifId = (data['notification_id'] ?? data['id'] ?? '').toString().trim();

    if (notifId.isNotEmpty) {
      _markLocalNotificationRead(notifId);
      api.markNotificationRead(notifId).catchError((_) {});
    }

    if (deepLink.startsWith('radar')) {
      _openRewards(force: true);
      return;
    }
    // «افتحها»: each notification opens its own tab —
    // boxes / scratch coupon / my rewards / keys.
    const rewardsTabs = {
      'rewards_boxes': 0,
      'rewards_scratch': 1,
      'scratch_coupon': 1,
      'rewards_my': 2,
      'my_rewards': 2,
      'rewards_keys': 3,
      'keys': 3,
    };
    if (rewardsTabs.containsKey(deepLink)) {
      _openRewards(force: true, initialTab: rewardsTabs[deepLink]!);
      return;
    }
    if (deepLink == 'rewards') {
      _openRewards(force: true);
      return;
    }
    if (deepLink == 'verify_email') {
      _openExternalVerifyEmailPage(email: data['email']?.toString());
      return;
    }
    // Order notification -> order information; chat notification -> chat.
    if (deepLink == 'order_chat' || deepLink.startsWith('order_chat:')) {
      if (orderId.isNotEmpty) {
        _openOrderChat(orderId);
      } else {
        _switchTab(4);
        _loadData();
      }
      return;
    }
    if (deepLink == 'order' || deepLink.startsWith('order:')) {
      if (orderId.isNotEmpty) {
        _openOrderDetails({'id': orderId});
      } else {
        _switchTab(4);
        _loadData();
      }
      return;
    }
    if ((deepLink == 'trip_chat' ||
            deepLink.startsWith('trip_chat:') ||
            deepLink == 'trip' ||
            deepLink.startsWith('trip:')) &&
        tripId.isNotEmpty) {
      _openTripChat(tripId);
      return;
    }
    if (deepLink == 'home') {
      _clearStorefrontFilters();
      _switchTab(0);
      return;
    }
    if (deepLink == 'categories') {
      _switchTab(1);
      return;
    }
    if (deepLink.startsWith('category:')) {
      final catId = rawDeepLink.substring(9).trim();
      _switchTab(1);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        final opened = _categoriesKey.currentState?.openCategoryById(catId) ?? false;
        if (!opened && catId.isNotEmpty) {
          _selectStorefrontCategory(catId, '');
        }
      });
      return;
    }
    if (deepLink.startsWith('merchant:')) {
      final merId = rawDeepLink.substring(9).trim();
      if (merId.isNotEmpty) {
        final merchants = (_bootstrap['merchants'] as List?) ?? const [];
        String merName = '';
        for (final m in merchants) {
          if (m is Map && (m['id'] ?? '').toString() == merId) {
            merName = (m['business_name_ar'] ?? m['name_ar'] ?? '').toString();
            break;
          }
        }
        _openStorePage(merId, merName);
        return;
      }
      _switchTab(2, serviceSubView: 'stores');
      return;
    }
    if (deepLink.startsWith('product:')) {
      final prodId = rawDeepLink.substring(8).trim();
      _openProductDeepLink(prodId);
      return;
    }
    if (deepLink.startsWith('url:')) {
      final urlStr = rawDeepLink.substring(4).trim();
      final uri = Uri.tryParse(urlStr);
      if (uri != null && (uri.scheme == 'https' || uri.scheme == 'http')) {
        launchUrl(uri, mode: LaunchMode.externalApplication);
        return;
      }
    }
    if (deepLink == 'cart') {
      _switchTab(3);
      return;
    }
    if (deepLink == 'free_order') {
      _orderChannel = 'free_text';
      _switchTab(3);
      return;
    }
    if (deepLink == 'orders' || deepLink == 'profile' || deepLink == 'wallet') {
      _switchTab(4);
      _loadData();
      return;
    }
    if (deepLink == 'offers' || deepLink == 'promo') {
      _switchTab(5);
      return;
    }
    if (deepLink == 'support') {
      Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => SupportScreen(
            api: api,
            customerName: _customerName,
            customerPhone: _customerPhone,
            customerEmail: _customerEmail,
          ),
        ),
      );
      return;
    }
    if (deepLink == 'pharmacy' ||
        deepLink == 'stores' ||
        deepLink == 'rides' ||
        deepLink == 'travel' ||
        deepLink == 'parcels' ||
        deepLink == 'cargo_move' ||
        deepLink == 'home_services' ||
        deepLink == 'market') {
      _switchTab(2, serviceSubView: deepLink);
      return;
    }
    _openNotifications();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _wsBackoff.dispose();
    _stopForegroundTimers();
    _closeRidesWs();
    super.dispose();
  }

  bool _hasActiveLiveOperations() {
    const closedStatuses = {
      'delivered',
      'completed',
      'cancelled',
      'canceled',
      'rejected',
      'refunded',
    };
    bool listHasActive(dynamic rawList) {
      if (rawList is! List) return false;
      for (final item in rawList) {
        if (item is Map) {
          final status = (item['status'] ?? '').toString().trim().toLowerCase();
          if (status.isNotEmpty && !closedStatuses.contains(status)) {
            return true;
          }
        }
      }
      return false;
    }

    return listHasActive(_bootstrap['orders']) ||
        listHasActive(_bootstrap['trips']) ||
        listHasActive(_bootstrap['parcels']) ||
        listHasActive(_bootstrap['deliveries']);
  }

  /// Opens the customer WebSocket ONLY when the customer has an active order,
  /// ride, or parcel; closes it automatically once all operations finish.
  /// Idle browsing users receive alerts via FCM push notifications instead.
  void _syncRidesWsConnection({bool forceConnect = false}) {
    if (!api.hasTokens || _isGuest || _needsProfileCompletion) {
      _closeRidesWs();
      return;
    }
    final shouldBeOpen = forceConnect || _hasActiveLiveOperations();
    if (shouldBeOpen) {
      if (_ridesWs == null) {
        _connectRidesWs();
      }
    } else if (_ridesWs != null) {
      _closeRidesWs();
    }
  }

  void _connectRidesWs() {
    if (!api.hasTokens || !_wsBackoff.beginConnect()) return;
    _ridesSub?.cancel();
    _ridesSub = null;
    try {
      _ridesWs?.sink.close();
    } catch (_) {}
    _ridesWs = null;
    try {
      _ridesWs = IOWebSocketChannel.connect(api.customerChannelWsUri(), headers: api.wsHeaders);
      _wsBackoff.onConnected();
      _ridesSub = _ridesWs!.stream.listen(
        (raw) {
          try {
            final payload = jsonDecode(raw.toString()) as Map<String, dynamic>;
            final type = payload['type']?.toString();
            if (type == 'notification:new') {
              final notif = payload['notification'];
              if (notif is Map) {
                CustomerPushNotificationService.instance.showSystemNotificationFromRecord(
                  Map<String, dynamic>.from(notif),
                  fallbackEmail: _customerEmail,
                );
              }
              _silentSync();
              return;
            }
            if (type == 'services:updated') {
              final rawService = payload['service'];
              if (rawService is Map) {
                final svcKey = (rawService['service_key'] ?? '').toString().trim();
                final currentServices = _bootstrap['services'];
                if (svcKey.isNotEmpty && currentServices is List) {
                  var replaced = false;
                  final nextServices = currentServices.map((item) {
                    if (item is Map && (item['service_key'] ?? '').toString().trim() == svcKey) {
                      replaced = true;
                      return Map<String, dynamic>.from(rawService);
                    }
                    return item;
                  }).toList();
                  if (!replaced) {
                    nextServices.add(Map<String, dynamic>.from(rawService));
                  }
                  if (mounted) {
                    setState(() {
                      _bootstrap = <String, dynamic>{..._bootstrap, 'services': nextServices};
                      if (_serviceSubView == svcKey &&
                          !(rawService['is_enabled'] == true ||
                              rawService['is_enabled'] == 1 ||
                              rawService['is_enabled'] == '1' ||
                              rawService['is_enabled'] == 'true')) {
                        _serviceSubView = 'hub';
                      }
                    });
                  }
                }
              }
              _silentSync();
              return;
            }
            if (type == 'merchant:status_changed' || type == 'merchant:updated') {
              final merId = (payload['merchant_id'] ?? '').toString();
              final rawOpen = payload.containsKey('is_open_now') ? payload['is_open_now'] : payload['is_open'];
              final isOpen = rawOpen == true || rawOpen == 1 || rawOpen == '1' || rawOpen == 'true';
              if (merId.isNotEmpty) {
                if (payload.containsKey('is_open_now') || payload.containsKey('is_open')) {
                  _applyMerchantOpenStates([
                    {'id': merId, 'is_open_now': isOpen, 'is_open': isOpen}
                  ]);
                }
                if (type == 'merchant:updated') {
                  final currentMerchants = _bootstrap['merchants'];
                  if (currentMerchants is List) {
                    final nextMerchants = currentMerchants.map((raw) {
                      if (raw is Map && (raw['id'] ?? '').toString() == merId) {
                        final m = Map<String, dynamic>.from(raw);
                        if (payload['business_name_ar'] != null) m['business_name_ar'] = payload['business_name_ar'];
                        if (payload['image_url'] != null) m['image_url'] = payload['image_url'];
                        if (payload['cover_image_url'] != null) m['cover_image_url'] = payload['cover_image_url'];
                        if (payload['working_hours'] != null) m['working_hours'] = payload['working_hours'];
                        if (payload['description_ar'] != null) m['description_ar'] = payload['description_ar'];
                        return m;
                      }
                      return raw;
                    }).toList();
                    if (mounted) {
                      setState(() {
                        _bootstrap = <String, dynamic>{..._bootstrap, 'merchants': nextMerchants};
                      });
                    }
                  }
                }
              }
              return;
            }
            if (type == 'trip:accepted' ||
                type == 'trip:completed' ||
                type == 'trip:cancelled' ||
                type == 'trip:fare_updated' ||
                type == 'trip:status' ||
                type == 'ride:eta_updated' ||
                type == 'rating:submitted') {
              _silentSync();
            }
          } catch (_) {}
        },
        onDone: () {
          _ridesWs = null;
          if (_hasActiveLiveOperations() && api.hasTokens && !_isGuest) {
            _wsBackoff.scheduleReconnect(_connectRidesWs);
          }
        },
        onError: (_) {
          _ridesWs = null;
          if (_hasActiveLiveOperations() && api.hasTokens && !_isGuest) {
            _wsBackoff.scheduleReconnect(_connectRidesWs);
          }
        },
      );
    } catch (_) {
      _ridesWs = null;
      if (_hasActiveLiveOperations() && api.hasTokens && !_isGuest) {
        _wsBackoff.scheduleReconnect(_connectRidesWs);
      }
    }
  }

  void _applyMerchantOpenStates(List<dynamic> openStates) {
    if (openStates.isEmpty || !mounted) return;
    final currentMerchants = _bootstrap['merchants'];
    if (currentMerchants is! List || currentMerchants.isEmpty) return;
    final stateMap = <String, bool>{};
    for (final raw in openStates) {
      if (raw is Map) {
        final id = (raw['id'] ?? '').toString().trim();
        if (id.isNotEmpty) {
          final v = raw.containsKey('is_open_now') ? raw['is_open_now'] : raw['is_open'];
          stateMap[id] = v == true || v == 1 || v == '1' || v == 'true';
        }
      }
    }
    if (stateMap.isEmpty) return;
    bool changed = false;
    final updatedMerchants = currentMerchants.map((raw) {
      if (raw is Map) {
        final m = Map<String, dynamic>.from(raw);
        final id = (m['id'] ?? '').toString().trim();
        if (stateMap.containsKey(id)) {
          final nextOpen = stateMap[id]!;
          final prevRaw = m.containsKey('is_open_now') ? m['is_open_now'] : m['is_open'];
          final prevOpen = prevRaw == true || prevRaw == 1 || prevRaw == '1' || prevRaw == 'true';
          if (prevOpen != nextOpen || m['is_open_now'] != nextOpen || m['is_open'] != nextOpen) {
            m['is_open_now'] = nextOpen;
            m['is_open'] = nextOpen;
            changed = true;
          }
        }
        return m;
      }
      return raw;
    }).toList();
    if (changed && mounted) {
      setState(() {
        _bootstrap = <String, dynamic>{..._bootstrap, 'merchants': updatedMerchants};
      });
    }
  }

  Future<void> _showCaptainRatingDialog(Map<String, dynamic> target) async {
    int stars = 5;
    final commentCtrl = TextEditingController();
    bool submitting = false;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: Text('تقييم الطيار ${target['captain_name'] ?? ''} ⭐'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  'عملية ${target['ref_number'] ?? ''} · اختر تقييمك من 1 إلى 5 نجوم',
                  style: const TextStyle(fontSize: 12.5),
                ),
                const SizedBox(height: 10),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: List.generate(5, (i) {
                    final s = i + 1;
                    return IconButton(
                      onPressed: () => setModalState(() => stars = s),
                      icon: Icon(
                        s <= stars ? Icons.star : Icons.star_border,
                        color: const Color(0xFFF59E0B),
                        size: 30,
                      ),
                    );
                  }),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: commentCtrl,
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    labelText: 'اكتب تعليقك عن الطيار (اختياري)',
                    isDense: true,
                  ),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: submitting ? null : () => Navigator.pop(ctx, false),
                child: const Text('إلغاء'),
              ),
              ElevatedButton(
                style:
                    ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0D9488), foregroundColor: Colors.white),
                onPressed: submitting
                    ? null
                    : () async {
                        setModalState(() => submitting = true);
                        try {
                          await api.submitRating(
                            ratingId: target['rating_id']?.toString(),
                            captainId: target['captain_id']?.toString(),
                            customerName: _customerName,
                            customerPhone: _customerPhone.isNotEmpty ? _customerPhone : null,
                            refType: target['ref_type']?.toString(),
                            refId: target['ref_id']?.toString(),
                            refNumber: target['ref_number']?.toString(),
                            finalAmount: (target['final_amount'] as num?)?.toDouble(),
                            rating: stars,
                            comment: commentCtrl.text.trim(),
                          );
                          if (ctx.mounted) Navigator.pop(ctx, true);
                        } catch (e) {
                          setModalState(() => submitting = false);
                          if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                        }
                      },
                child: Text(submitting ? 'جاري الإرسال...' : 'إرسال التقييم'),
              ),
            ],
          ),
        ),
      ),
    );
    commentCtrl.dispose();
    if (saved == true) {
      await _loadData();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تم إرسال تقييم الطيار بنجاح وظهوره في الإدارة ✓')),
        );
      }
    }
  }

  void _applyCustomerFromBootstrap(Map<String, dynamic> data) {
    final cust = data['customer'];
    if (cust is Map) {
      final wasUnverified = !_isEmailVerified;
      final nowVerified = cust['is_email_verified'] == true || cust['is_email_verified'] == 1;
      final name = cust['full_name']?.toString() ?? '';
      final email = cust['email']?.toString() ?? '';
      final phone = cust['phone']?.toString() ?? '';
      final addr = cust['address_landmark']?.toString() ?? '';
      final zoneId = cust['default_zone_id']?.toString() ?? '';
      if (name.isNotEmpty) _customerName = name;
      if (email.isNotEmpty) _customerEmail = email;
      _customerPhone = phone;
      _addressLandmark = addr;
      _applyCustomerCoordsFromMap(cust);
      _isEmailVerified = nowVerified;
      if (zoneId.isNotEmpty) _selectedZoneId = zoneId;
      api.persistUserSnapshot(Map<String, dynamic>.from(cust));
      if (wasUnverified && nowVerified && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تم توثيق بريدك الإلكتروني بنجاح ✓')),
        );
      }

      final notifs = data['notifications'];
      if (notifs is List && notifs.isNotEmpty) {
        CustomerPushNotificationService.instance
            .syncUnreadNotificationsToStatusBar(
          notifs,
          customerEmail: _customerEmail,
          isEmailVerified: nowVerified,
        )
            .then((showedVerifyFromInbox) {
          if (showedVerifyFromInbox) {
            _verifyNotifShownForSession = true;
          } else if (!nowVerified) {
            _maybeTriggerEmailVerificationNotification();
          }
        });
      } else if (!nowVerified) {
        _maybeTriggerEmailVerificationNotification();
      }
    }
  }

  void _applyCustomerCoordsFromMap(Map? raw) {
    if (raw == null) return;
    final lat = (raw['last_lat'] as num?)?.toDouble() ?? double.tryParse('${raw['last_lat'] ?? ''}');
    final lng = (raw['last_lng'] as num?)?.toDouble() ?? double.tryParse('${raw['last_lng'] ?? ''}');
    if (lat != null && lng != null && lat.isFinite && lng.isFinite && (lat != 0 || lng != 0)) {
      _customerLat = lat;
      _customerLng = lng;
    }
  }

  void _onCustomerLocationUpdated(double lat, double lng) {
    if (!lat.isFinite || !lng.isFinite || (lat == 0 && lng == 0)) return;
    if (mounted) {
      setState(() {
        _customerLat = lat;
        _customerLng = lng;
        _currentUserSnapshot = {
          ..._currentUserSnapshot,
          'last_lat': lat,
          'last_lng': lng,
        };
      });
    } else {
      _customerLat = lat;
      _customerLng = lng;
    }
    if (!_isGuest && _isAuthenticated) {
      api.persistUserSnapshot(_currentUserSnapshot);
      api
          .updateCustomerLocation(
            lat: lat,
            lng: lng,
            addressLandmark: _addressLandmark,
            defaultZoneId: _selectedZoneId,
          )
          .catchError((_) => <String, dynamic>{});
    }
  }

  Future<void> _syncCustomerGps({bool requestPermission = false, bool showFeedback = false}) async {
    if (_isFlutterTest || _gpsSyncInFlight) return;
    _gpsSyncInFlight = true;
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) {
        if (showFeedback && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('يرجى تفعيل خدمة الموقع (GPS) على الهاتف أولاً')),
          );
        }
        return;
      }
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied && requestPermission) {
        perm = await Geolocator.requestPermission();
      }
      if (perm != LocationPermission.whileInUse && perm != LocationPermission.always) {
        if (showFeedback && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('لم يتم منح صلاحية الموقع لتحديد الإحداثيات')),
          );
        }
        return;
      }
      Position? pos;
      try {
        pos = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 7)),
        );
      } catch (_) {
        pos = await Geolocator.getLastKnownPosition();
      }
      if (pos != null) {
        _onCustomerLocationUpdated(pos.latitude, pos.longitude);
        if (showFeedback && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                'تم تحديث إحداثيات موقعك (${pos.latitude.toStringAsFixed(5)}, ${pos.longitude.toStringAsFixed(5)}) ✓',
              ),
            ),
          );
        }
      }
    } catch (_) {
      if (showFeedback && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر التقاط موقع GPS حاليًا')),
        );
      }
    } finally {
      _gpsSyncInFlight = false;
    }
  }

  Future<void> _silentSync() async {
    if (_isGuest) return;
    try {
      final data = await api.bootstrap(lite: true).timeout(const Duration(seconds: 20));
      if (mounted) {
        setState(() {
          if (_bootstrap.isEmpty) {
            _bootstrap = Map<String, dynamic>.from(data);
          } else {
            _bootstrap = {
              ..._bootstrap,
              if (data.containsKey('customer')) 'customer': data['customer'],
              if (data.containsKey('orders')) 'orders': data['orders'],
              if (data.containsKey('trips')) 'trips': data['trips'],
              if (data.containsKey('parcels')) 'parcels': data['parcels'],
              if (data.containsKey('ratings')) 'ratings': data['ratings'],
              if (data.containsKey('pending_ratings')) 'pending_ratings': data['pending_ratings'],
              if (data.containsKey('wallet')) 'wallet': data['wallet'],
              if (data.containsKey('notifications')) 'notifications': data['notifications'],
            };
          }
          if (data['merchant_open_states'] is List) {
            final openStates = data['merchant_open_states'] as List;
            final currentMerchants = _bootstrap['merchants'];
            if (currentMerchants is List && currentMerchants.isNotEmpty) {
              final stateMap = <String, bool>{};
              for (final raw in openStates) {
                if (raw is Map) {
                  final id = (raw['id'] ?? '').toString().trim();
                  if (id.isNotEmpty) {
                    final v = raw.containsKey('is_open_now') ? raw['is_open_now'] : raw['is_open'];
                    stateMap[id] = v == true || v == 1 || v == '1' || v == 'true';
                  }
                }
              }
              if (stateMap.isNotEmpty) {
                _bootstrap = {
                  ..._bootstrap,
                  'merchants': currentMerchants.map((raw) {
                    if (raw is Map) {
                      final m = Map<String, dynamic>.from(raw);
                      final id = (m['id'] ?? '').toString().trim();
                      if (stateMap.containsKey(id)) {
                        m['is_open_now'] = stateMap[id]!;
                        m['is_open'] = stateMap[id]!;
                      }
                      return m;
                    }
                    return raw;
                  }).toList(),
                };
              }
            }
          }
          _applyCustomerFromBootstrap(data);
          if (_loading) _loading = false;
        });
        _syncRidesWsConnection();
      }
    } catch (_) {}
  }

  Future<void> _loadData() async {
    final seq = ++_loadSeq;
    if (_bootstrap.isEmpty && mounted && !_loading) {
      setState(() => _loading = true);
    }
    try {
      final data = await (_isGuest ? api.guestBootstrap() : api.bootstrap()).timeout(const Duration(seconds: 22));
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _bootstrap = data;
        if (!_isGuest) {
          _applyCustomerFromBootstrap(data);
        }
        final merchants = ((data['merchants'] as List?) ?? []).where((m) => m['merchant_type'] != 'pharmacy').toList();
        if (_quickMerchantId.isEmpty && merchants.isNotEmpty) {
          _quickMerchantId = merchants.first['id'] as String;
        }
        _loading = false;
      });
      if (!_isGuest) {
        _syncRidesWsConnection();
      }
      _refreshStorefrontCategories();
      _refreshRewardsConfig();
    } catch (e) {
      if (!mounted || seq != _loadSeq) return;
      setState(() => _loading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    }
  }

  void _enterGuestMode() {
    final wasAlreadyGuest = _isGuest && _bootstrap.isNotEmpty;
    setState(() {
      _isGuest = true;
      _isAuthenticated = false;
      _showAuthScreen = false;
      _needsProfileCompletion = false;
      if (!wasAlreadyGuest) {
        _customerName = 'زائر اطلبها';
        _customerEmail = '';
        _customerPhone = '';
      }
    });
    _persistNavState(guest: true);
    if (!wasAlreadyGuest) {
      _loadData();
    }
  }

  void _openAuthFromGuest() {
    setState(() {
      _showAuthScreen = true;
    });
  }

  bool _isMerchantOpenInCustomerApp(String merchId, [Map<String, dynamic>? product]) {
    if (product != null && product.containsKey('merchant_is_open')) {
      final v = product['merchant_is_open'];
      if (v == false || v == 0 || v == '0' || v == 'false') {
        return false;
      }
    }
    if (merchId.isNotEmpty) {
      final merchants = _bootstrap['merchants'];
      if (merchants is List) {
        for (final raw in merchants) {
          if (raw is Map && (raw['id'] ?? '').toString().trim() == merchId) {
            final v = raw.containsKey('is_open_now') ? raw['is_open_now'] : raw['is_open'];
            return v == true || v == 1 || v == '1' || v == 'true';
          }
        }
      }
    }
    return true;
  }

  void _onQuickAdd(Map<String, dynamic> product, int delta) {
    final prodId = (product['id'] ?? '').toString().trim();
    if (prodId.isEmpty) return;
    final merchId = (product['merchant_id'] ?? '').toString().trim();
    if (delta > 0 && !_isMerchantOpenInCustomerApp(merchId, product)) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(
            const SnackBar(
              backgroundColor: Color(0xFFBE123C),
              content: Text('⛔ هذا المتجر مغلق حاليًا ولا يستقبل طلبات جديدة'),
            ),
          );
      }
      return;
    }

    final explicitCartKey = (product['_cart_key'] ?? '').toString().trim();
    String targetKey = prodId;
    Map<String, dynamic>? cachePayload;

    if (explicitCartKey.isNotEmpty) {
      targetKey = explicitCartKey;
      final cleaned = Map<String, dynamic>.from(product)..remove('_cart_key');
      cachePayload = cleaned;
    } else if (product.containsKey('selected_addons')) {
      final selectedAddons = extractSelectedAddons(product);
      targetKey = makeCartLineKey(prodId, selectedAddons);
      cachePayload = Map<String, dynamic>.from(product)..['selected_addons'] = selectedAddons;
    } else if (delta > 0 && extractProductAddons(product).isNotEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(
            const SnackBar(
              duration: Duration(milliseconds: 1700),
              content: Text('اختر الإضافات المناسبة للمنتج أولًا ثم أضفه للسلة'),
            ),
          );
        showStorefrontProductPager(
          context: context,
          api: api,
          products: [Map<String, dynamic>.from(product)],
          initialIndex: 0,
          getCartCount: () => _quickCart.values.fold<int>(0, (s, v) => s + v),
          onAddToCart: _onQuickAdd,
          onOpenCart: () => _switchTab(3),
          onSelectBrand: _selectStorefrontBrand,
          onSelectStore: _selectStorefrontMerchant,
        );
      }
      return;
    } else if (delta < 0) {
      if ((_quickCart[prodId] ?? 0) > 0) {
        targetKey = prodId;
      } else {
        for (final k in _quickCart.keys.toList().reversed) {
          if ((_quickCart[k] ?? 0) > 0 && baseProductIdFromCartKey(k) == prodId) {
            targetKey = k;
            break;
          }
        }
      }
      cachePayload = Map<String, dynamic>.from(_cartProductsCache[targetKey] ?? product);
    } else {
      cachePayload = Map<String, dynamic>.from(product);
    }

    final current = _quickCart[targetKey] ?? 0;
    final next = (current + delta).clamp(0, 99);
    setState(() {
      if (delta > 0) {
        if (merchId.isNotEmpty) _quickMerchantId = merchId;
        _orderChannel = 'catalog';
      }
      if (next == 0) {
        _quickCart.remove(targetKey);
        _cartProductsCache.remove(targetKey);
      } else {
        _quickCart[targetKey] = next;
        if (cachePayload != null) {
          _cartProductsCache[targetKey] = cachePayload;
        }
      }
    });
    _persistCart();
  }

  Future<void> _refreshRewardsConfig() async {
    try {
      final cfg = await api.getRewardsPublicConfig();
      if (!mounted) return;
      setState(() {
        _rewardsConfig = cfg['enabled'] == true ? cfg : const {'enabled': false};
        if (cfg['enabled'] != true) {
          _selectedRewardId = '';
        }
      });
    } catch (_) {
      if (mounted) {
        setState(() => _rewardsConfig = const {'enabled': false});
      }
    }
  }

  // Selecting a strip section opens that section's actual page directly
  // under the banner/strip on home. It does not switch tabs and there is no
  // intermediate summary panel or open button.
  bool _selectHomeStripSection(String sectionId) {
    if (sectionId == 'sections') {
      setState(() {
        _homeStripSectionId = 'sections';
        _serviceSubView = 'hub';
      });
      return true;
    }
    if (sectionId == 'rewards') {
      if (_rewardsConfig == null || _rewardsConfig!['enabled'] != true) return false;
    } else if (sectionId == 'free_order') {
      if (!_checkServiceEnabledOrAlert('free_order')) return false;
      _orderChannel = 'free_text';
    } else if (!_checkServiceEnabledOrAlert(sectionId)) {
      return false;
    }
    setState(() {
      _homeStripSectionId = sectionId;
      if (sectionId != 'rewards' && sectionId != 'recipes' && sectionId != 'free_order') {
        _serviceSubView = sectionId;
      }
    });
    return true;
  }

  Widget _buildServicesHubScreen() {
    return ServicesHubScreen(
      api: api,
      bootstrap: _bootstrap,
      cart: _quickCart,
      cartProductsCache: _cartProductsCache,
      onAddProduct: _onQuickAdd,
      onOpenCart: () => _switchTab(3),
      onRefresh: _loadData,
      activeSubView: _serviceSubView,
      onSelectSubView: (sub) {
        setState(() => _serviceSubView = sub);
        _persistNavState(subView: sub);
      },
      onOpenFreeOrderCart: () {
        if (!_checkServiceEnabledOrAlert('free_order')) return;
        _orderChannel = 'free_text';
        _switchTab(3);
      },
      customerName: _customerName,
      customerPhone: _customerPhone,
      selectedZoneId: _selectedZoneId,
      addressLandmark: _addressLandmark,
      customerLat: _customerLat,
      customerLng: _customerLng,
      onLocationUpdated: _onCustomerLocationUpdated,
      onOpenTripChat: _openTripChat,
      onOpenStore: _openStorePage,
      onAddPrescriptionToCart: (rx) {
        setState(() {
          _prescriptionCart = rx;
          _orderChannel = 'catalog';
        });
        _persistCart();
        _switchTab(3);
      },
    );
  }

  Widget _buildCartScreen() {
    return CartScreen(
      api: api,
      bootstrap: _bootstrap,
      cart: _quickCart,
      cartProductsCache: _cartProductsCache,
      selectedMerchantId: _quickMerchantId,
      selectedZoneId: _selectedZoneId,
      customerName: _customerName,
      customerPhone: _customerPhone,
      addressLandmark: _addressLandmark,
      customerLat: _customerLat,
      customerLng: _customerLng,
      onLocationUpdated: _onCustomerLocationUpdated,
      orderChannel: _orderChannel,
      couponCode: _couponCode,
      appliedDiscount: _appliedDiscount,
      onAddProduct: _onQuickAdd,
      onSelectMerchant: (mId) => setState(() => _quickMerchantId = mId),
      onSelectZone: (zId) => setState(() => _selectedZoneId = zId),
      onSelectChannel: (ch) => setState(() => _orderChannel = ch),
      onApplyCouponState: (code, disc) => setState(() {
        _couponCode = code;
        _appliedDiscount = disc;
      }),
      prescriptionCart: _prescriptionCart,
      onClearPrescription: () {
        setState(() => _prescriptionCart = null);
        _persistCart();
      },
      onClearCart: () {
        setState(() {
          _quickCart.clear();
          _cartProductsCache.clear();
          _prescriptionCart = null;
        });
        _persistCart();
      },
      onOrderPlaced: () async {
        await _loadData();
        if (mounted) _switchTab(4);
      },
      onBrowseHome: () => _switchTab(0),
      isGuest: _isGuest,
      onRequireAuth: _openAuthFromGuest,
      rewardsEnabled: _rewardsConfig?['enabled'] == true,
      selectedRewardId: _selectedRewardId,
      onSelectRewardId: (id) => setState(() => _selectedRewardId = id),
      onOpenRewards: _openRewards,
    );
  }

  Widget? _buildHomeInlineSection() {
    switch (_homeStripSectionId) {
      case 'sections':
        return null;
      case 'rewards':
        return _buildRewardsScreen();
      case 'recipes':
        return _buildRecipesScreen();
      case 'free_order':
        return _buildCartScreen();
      default:
        return _buildServicesHubScreen();
    }
  }

  Widget _buildRewardsScreen({int initialTab = 0}) {
    return RewardsScreen(
      initialTab: initialTab,
      api: api,
      isGuest: _isGuest,
      onRequireAuth: _openAuthFromGuest,
      onDataChanged: _refreshRewardsConfig,
      onUseRewardNow: (reward) {
        final giftCode = '${reward['coupon_code'] ?? ''}';
        if ('${reward['source_type'] ?? ''}' == 'scratch_coupon' && giftCode.isNotEmpty) {
          setState(() => _couponCode = giftCode);
        } else {
          final rid = '${reward['id'] ?? ''}';
          if (rid.isNotEmpty) {
            setState(() => _selectedRewardId = rid);
          }
        }
        if (_quickCart.isNotEmpty) {
          _switchTab(3);
        } else {
          _switchTab(0);
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('تم تجهيز مكافأتك — أضف منتجات للسلة وستجدها جاهزة في قسم «مكافآتي»'),
            ),
          );
        }
      },
    );
  }

  void _openRewards({bool force = false, int initialTab = 0}) {
    if (!force && (_rewardsConfig == null || _rewardsConfig!['enabled'] != true)) return;
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => _buildRewardsScreen(initialTab: initialTab),
      ),
    );
  }

  Widget _buildRecipesScreen() {
    return RecipesHubScreen(
      api: api,
      onAddItemsToCart: (selectedItems) {
        if (selectedItems.isEmpty) return;
        final storeIds = <String>{};
        for (final item in selectedItems) {
          final rawProd = item['product'];
          if (rawProd is! Map) continue;
          final prod = Map<String, dynamic>.from(rawProd);
          final rawQty =
              (item['qty'] is num) ? (item['qty'] as num).toDouble() : (double.tryParse('${item['qty'] ?? 1}') ?? 1.0);
          final pid = (prod['product_id'] ?? prod['id'] ?? '').toString().trim();
          if (pid.isEmpty || rawQty <= 0) continue;
          final mid = (prod['merchant_id'] ?? '').toString().trim();
          if (mid.isNotEmpty) storeIds.add(mid);
          final isWeighted = prod['is_weighted'] == true || prod['is_weighted'] == 1;
          final parsedStep = prod['weight_step'] is num
              ? (prod['weight_step'] as num).toDouble()
              : (double.tryParse('${prod['weight_step'] ?? ''}') ?? 0.25);
          double effectiveStep = isWeighted ? (parsedStep > 0 && parsedStep <= 0.25 ? parsedStep : 0.25) : 1.0;
          if (isWeighted) {
            final ratio = rawQty / effectiveStep;
            if ((ratio - ratio.round()).abs() > 0.02) {
              effectiveStep = 0.25;
            }
          }
          final cartDelta = isWeighted ? (rawQty / effectiveStep).round().clamp(1, 99) : rawQty.round().clamp(1, 99);
          _onQuickAdd(
            {
              'id': pid,
              'merchant_id': mid,
              'merchant_name': (prod['merchant_name'] ?? '').toString(),
              'category_id': (prod['category_id'] ?? 'cat_grocery').toString(),
              'name_ar': (prod['name_ar'] ?? '').toString(),
              'name_en': (prod['name_en'] ?? prod['name_ar'] ?? '').toString(),
              'image_url': (prod['image_url'] ?? '').toString(),
              'base_price': prod['base_price'] ?? prod['effective_price'] ?? 0,
              'sale_price': prod['sale_price'],
              'is_offer': prod['is_offer'] == true,
              'is_weighted': isWeighted,
              'weight_step': effectiveStep,
              'weight_unit': (prod['weight_unit'] ?? 'كجم').toString(),
              'is_available': true,
            },
            cartDelta,
          );
        }
        if (mounted) {
          final storesMsg = storeIds.length > 1
              ? 'تمت إضافة ${selectedItems.length} منتجات من ${storeIds.length} متاجر إلى السلة'
              : 'تمت إضافة ${selectedItems.length} منتجات من الوصفة إلى السلة';
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(storesMsg),
              backgroundColor: const Color(0xFF059669),
            ),
          );
          _switchTab(3);
        }
      },
    );
  }

  void _openRecipes() {
    if (!_checkServiceEnabledOrAlert('recipes')) return;
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => _buildRecipesScreen(),
      ),
    );
  }

  String _currentZoneName() {
    final zones = ((_bootstrap['zones'] as List?) ?? []).whereType<Map>();
    for (final z in zones) {
      if ((z['id'] ?? '').toString() == _selectedZoneId) {
        return (z['name_ar'] ?? 'المنزلة').toString();
      }
    }
    if (zones.isNotEmpty) return (zones.first['name_ar'] ?? 'المنزلة').toString();
    return 'المنزلة';
  }

  void _selectStorefrontMainCategory(String mainCategoryId, String mainCategoryName) {
    setState(() {
      _storefrontMainCategoryId = mainCategoryId;
      _storefrontMainCategoryName = mainCategoryName;
      _storefrontCategoryId = '';
      _storefrontCategoryName = '';
      _storefrontBrand = '';
      _storefrontMerchantId = '';
      _storefrontMerchantName = '';
      _index = 0;
    });
    _persistNavState(tabIndex: 0);
  }

  void _selectStorefrontCategory(String categoryId, String categoryName) {
    setState(() {
      _storefrontCategoryId = categoryId;
      _storefrontCategoryName = categoryName;
      _storefrontBrand = '';
      _storefrontMerchantId = '';
      _storefrontMerchantName = '';
      _index = 0;
    });
    _persistNavState(tabIndex: 0);
  }

  void _selectStorefrontBrand(String brand) {
    setState(() {
      _storefrontBrand = brand;
      _storefrontMainCategoryId = '';
      _storefrontMainCategoryName = '';
      _storefrontCategoryId = '';
      _storefrontCategoryName = '';
      _storefrontMerchantId = '';
      _storefrontMerchantName = '';
      _index = 0;
    });
    _persistNavState(tabIndex: 0);
  }

  void _openStorePage(String merchantId, [String merchantName = '']) {
    final cleanId = merchantId.trim();
    if (cleanId.isEmpty || !mounted) return;
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StorePageScreen(
          api: api,
          merchantId: cleanId,
          initialStoreName: merchantName.isNotEmpty ? merchantName : null,
          cart: _quickCart,
          getCartCount: () => _quickCart.values.fold<int>(0, (sum, q) => sum + q),
          onAddProduct: _onQuickAdd,
          onOpenCart: () {
            Navigator.of(context).popUntil((r) => r.isFirst);
            _switchTab(3);
          },
          onSelectBrand: (brand) {
            Navigator.of(context).popUntil((r) => r.isFirst);
            _selectStorefrontBrand(brand);
          },
          onOpenStore: (mId, mName) => _openStorePage(mId, mName),
          isGuest: _isGuest,
          onRequireAuth: _isGuest ? _openAuthFromGuest : null,
        ),
      ),
    );
  }

  void _openFollowedStores() {
    if (!mounted) return;
    if (_isGuest) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('يرجى تسجيل الدخول لمتابعة المتاجر وعرض المفضلة')),
      );
      _openAuthFromGuest();
      return;
    }
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => FollowedStoresScreen(
          api: api,
          cart: _quickCart,
          onAddProduct: _onQuickAdd,
          onOpenStore: (mId, mName) => _openStorePage(mId, mName),
        ),
      ),
    );
  }

  void _selectStorefrontMerchant(String merchantId, String merchantName) {
    final cleanId = merchantId.trim();
    if (cleanId.isNotEmpty) {
      _openStorePage(cleanId, merchantName);
      return;
    }
    setState(() {
      _storefrontMerchantId = '';
      _storefrontMerchantName = '';
    });
  }

  void _clearStorefrontFilters() {
    setState(() {
      _storefrontMainCategoryId = '';
      _storefrontMainCategoryName = '';
      _storefrontCategoryId = '';
      _storefrontCategoryName = '';
      _storefrontBrand = '';
      _storefrontMerchantId = '';
      _storefrontMerchantName = '';
    });
  }

  void _openSmartSearch({String initialQuery = ''}) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StorefrontSmartSearchScreen(
          api: api,
          cart: _quickCart,
          getCartCount: () => _quickCart.values.fold<int>(0, (sum, q) => sum + q),
          onAddProduct: _onQuickAdd,
          onOpenCart: () {
            setState(() => _index = 3);
            _persistNavState(tabIndex: 3);
          },
          onSelectBrand: _selectStorefrontBrand,
          onSelectStore: _selectStorefrontMerchant,
          initialQuery: initialQuery,
        ),
      ),
    );
  }

  bool _isServiceEnabled(String key) {
    final rawServices = (_bootstrap['services'] as List?) ?? const [];
    for (final s in rawServices) {
      if (s is Map && (s['service_key'] ?? '').toString().trim() == key) {
        final v = s['is_enabled'];
        return v == true || v == 1 || v == '1' || v == 'true';
      }
    }
    return true;
  }

  Set<String>? _enabledServiceKeys() {
    final rawServices = (_bootstrap['services'] as List?) ?? const [];
    if (rawServices.isEmpty) return null;
    final keys = <String>{};
    for (final s in rawServices) {
      if (s is Map) {
        final key = (s['service_key'] ?? '').toString().trim();
        final v = s['is_enabled'];
        if (key.isNotEmpty && (v == true || v == 1 || v == '1' || v == 'true')) {
          keys.add(key);
        }
      }
    }
    return keys;
  }

  void _openSmartAssistant() {
    showStorefrontAssistantSheet(
      context: context,
      api: api,
      enabledServiceKeys: _enabledServiceKeys(),
      getCartCount: () => _quickCart.values.fold<int>(0, (sum, q) => sum + q),
      onAddProduct: _onQuickAdd,
      onOpenCart: () {
        setState(() => _index = 3);
        _persistNavState(tabIndex: 3);
      },
      onOpenFreeOrder: () {
        setState(() {
          _orderChannel = 'free_text';
          _index = 3;
        });
        _persistNavState(tabIndex: 3);
      },
      onOpenService: (sub) {
        if (sub == 'recipes') {
          _openRecipes();
          return;
        }
        if (sub == 'offers') {
          setState(() => _index = 5);
          _persistNavState(tabIndex: 5);
          return;
        }
        if (sub == 'wallet' || sub == 'orders' || sub == 'support') {
          setState(() => _index = 4);
          _persistNavState(tabIndex: 4);
          return;
        }
        setState(() {
          _serviceSubView = sub;
          _index = 2;
        });
        _persistNavState(tabIndex: 2, subView: sub);
      },
      onSelectBrand: _selectStorefrontBrand,
      onSelectStore: _selectStorefrontMerchant,
    );
  }

  Future<void> _applyCouponFromOffers(String code) async {
    final products = (_bootstrap['products'] as List?) ?? [];
    final bootstrapById = {
      for (final p in products)
        if (p is Map && p['id'] != null) p['id'].toString(): Map<String, dynamic>.from(p),
    };
    double subtotal = 0;
    for (final entry in _quickCart.entries) {
      if (entry.value <= 0) continue;
      final basePid = baseProductIdFromCartKey(entry.key);
      final p = _cartProductsCache[entry.key] ?? _cartProductsCache[basePid] ?? bootstrapById[basePid];
      if (p != null) {
        final baseUnit = ((p['effective_price'] ?? p['sale_price'] ?? p['base_price'] ?? 0) as num).toDouble();
        final addonsTotal = computeAddonsTotal(extractSelectedAddons(p));
        subtotal += (baseUnit + addonsTotal) * entry.value;
      }
    }
    try {
      final res = await api.validateCoupon(code, subtotal > 0 ? subtotal : 150, 'stores');
      setState(() {
        _couponCode = '${res['code']}';
        _appliedDiscount = (res['discount_amount'] as num).toDouble();
        _index = 3; // Navigate directly to Cart
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('تم تطبيق كوبون ${res['code']} بخصم ${res['discount_amount']} ج.م')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    }
  }

  Future<void> _openNotifications() async {
    if (_isGuest) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('سجّل الدخول لعرض إشعاراتك الخاصة')),
      );
      _openAuthFromGuest();
      return;
    }
    _markAllLocalNotificationsRead();
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => NotificationsScreen(
          api: api,
          customerEmail: _customerEmail,
          onOpenVerifyEmail: () => _openExternalVerifyEmailPage(),
          onNotificationsRead: _markAllLocalNotificationsRead,
          onNotificationTap: (notif) => _handlePushNotificationTap(notif),
        ),
      ),
    );
    _loadData();
  }

  Future<void> _openOrderChat(String orderId) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => OrderChatScreen(
          api: api,
          orderId: orderId,
          customerName: _customerName,
        ),
      ),
    );
    _loadData();
  }

  Future<void> _openOrderDetails(Map<String, dynamic> order) async {
    final orderId = (order['id'] ?? '').toString();
    if (orderId.isEmpty) return;
    final ratings = (_bootstrap['ratings'] as List?) ?? [];
    Map<String, dynamic>? existingRating;
    for (final raw in ratings) {
      if (raw is Map &&
          raw['ref_type']?.toString() == 'order' &&
          raw['ref_id']?.toString() == orderId &&
          raw['status']?.toString() == 'submitted') {
        existingRating = Map<String, dynamic>.from(raw);
        break;
      }
    }
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => CustomerOrderDetailsScreen(
          api: api,
          orderId: orderId,
          initialOrder: order,
          existingRating: existingRating,
          onOpenOrderChat: _openOrderChat,
          onRateCaptain: _showCaptainRatingDialog,
        ),
      ),
    );
    _loadData();
  }

  Future<void> _openTripChat(String tripId) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => TripChatScreen(
          api: api,
          tripId: tripId,
          customerName: _customerName,
        ),
      ),
    );
    _loadData();
  }

  Future<void> _logout() async {
    _ridesSub?.cancel();
    _ridesWs?.sink.close();
    final push = CustomerPushNotificationService.instance;
    final token = push.currentToken;
    final devId = push.deviceId;
    await push.unregisterOnLogout(api);
    await api.logout(fcmToken: token, deviceId: devId);
    await _persistNavState(guest: false, tabIndex: 0, subView: 'hub');
    if (!mounted) return;
    setState(() {
      _isAuthenticated = false;
      _isGuest = false;
      _showAuthScreen = true;
      _needsProfileCompletion = false;
      _isEmailVerified = true;
      _verifyNotifShownForSession = false;
      _currentUserSnapshot = {};
      _customerName = '';
      _customerEmail = '';
      _customerPhone = '';
      _addressLandmark = '';
      _customerLat = null;
      _customerLng = null;
      _bootstrap = {};
      _quickCart.clear();
      _cartProductsCache.clear();
      _prescriptionCart = null;
      _index = 0;
    });
  }

  Future<void> _showDeleteAccountSheet() async {
    if (_isGuest || !_isAuthenticated) return;
    Map<String, dynamic> info = {};
    try {
      info = await api.getAccountDeletionInfo();
    } catch (_) {}
    if (!mounted) return;

    final requiresPassword = info['requires_password'] != false;
    final authProvider = (info['auth_provider'] ?? '').toString();
    final supportsGoogleReauth = info['supports_google_reauth'] == true || authProvider == 'google';
    final blockers = (info['blockers'] as List?) ?? [];
    final canDelete = blockers.isEmpty;
    final pwCtrl = TextEditingController();
    final confirmPhraseCtrl = TextEditingController();
    final reasonCtrl = TextEditingController();
    bool confirmed = false;
    bool submitting = false;
    bool verifyingGoogle = false;
    String? verifiedGoogleIdToken;
    String? errorMsg;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: EdgeInsets.fromLTRB(18, 18, 18, MediaQuery.of(ctx).viewInsets.bottom + 20),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.warning_amber_rounded, color: Color(0xFFB91C1C), size: 26),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'حذف الحساب نهائيًا',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: Color(0xFF991B1B)),
                        ),
                      ),
                      IconButton(
                        onPressed: submitting ? null : () => Navigator.pop(ctx),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFEF2F2),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xFFFECACA)),
                    ),
                    child: const Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'هذا الإجراء نهائي ولا يمكن التراجع عنه:',
                          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: Color(0xFF991B1B)),
                        ),
                        SizedBox(height: 4),
                        Text(
                          '• سيتم حذف حسابك وبياناتك الشخصية (الاسم، البريد، الهاتف، العنوان) وجميع جلسات الدخول ورموز الإشعارات والمحادثات غير القانونية والملفات المحلية والسحابية والمتابعات والتقييمات وتذاكر الدعم نهائيًا.\n'
                          '• يتم الاحتفاظ فقط بسجلات الطلبات والفواتير المالية بصورة مجهولة الهوية للامتثال القانوني والضريبي بعد إزالة بياناتك الشخصية منها.',
                          style: TextStyle(fontSize: 12, color: Color(0xFF7F1D1D), height: 1.5),
                        ),
                      ],
                    ),
                  ),
                  if (!canDelete) ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFFBEB),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFFDE68A)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: blockers
                            .map((b) => Text(
                                  '• ${b is Map ? (b['message_ar'] ?? '') : b}',
                                  style: const TextStyle(
                                      fontSize: 12.5, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                                ))
                            .toList(),
                      ),
                    ),
                  ] else ...[
                    const SizedBox(height: 12),
                    if (supportsGoogleReauth) ...[
                      SizedBox(
                        width: double.infinity,
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor:
                                verifiedGoogleIdToken != null ? const Color(0xFF065F46) : const Color(0xFF0F172A),
                            side: BorderSide(
                              color: verifiedGoogleIdToken != null ? const Color(0xFF10B981) : const Color(0xFFCBD5E1),
                            ),
                            minimumSize: const Size.fromHeight(44),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          onPressed: (submitting || verifyingGoogle)
                              ? null
                              : () async {
                                  setModalState(() {
                                    verifyingGoogle = true;
                                    errorMsg = null;
                                  });
                                  try {
                                    String? token;
                                    try {
                                      final fbUser = FirebaseAuth.instance.currentUser;
                                      if (fbUser != null) {
                                        token = await fbUser.getIdToken(true);
                                      }
                                    } catch (_) {}
                                    if (token == null || token.trim().isEmpty) {
                                      final gUser = await GoogleSignIn(scopes: const ['email']).signIn();
                                      if (gUser != null) {
                                        final gAuth = await gUser.authentication;
                                        token = (gAuth.idToken != null && gAuth.idToken!.trim().isNotEmpty)
                                            ? gAuth.idToken
                                            : gAuth.accessToken;
                                      }
                                    }
                                    if (token != null && token.trim().isNotEmpty) {
                                      setModalState(() {
                                        verifiedGoogleIdToken = token!.trim();
                                        verifyingGoogle = false;
                                      });
                                    } else {
                                      setModalState(() {
                                        verifyingGoogle = false;
                                        errorMsg =
                                            'لم يتم إكمال التحقق عبر Google؛ يمكنك استخدام كلمة المرور أو عبارة التأكيد بالأسفل.';
                                      });
                                    }
                                  } catch (_) {
                                    setModalState(() {
                                      verifyingGoogle = false;
                                      errorMsg =
                                          'تعذر التحقق عبر Google؛ يمكنك استخدام كلمة المرور أو عبارة التأكيد بالأسفل.';
                                    });
                                  }
                                },
                          icon: verifyingGoogle
                              ? const SizedBox(
                                  width: 15,
                                  height: 15,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : Icon(
                                  verifiedGoogleIdToken != null ? Icons.verified_user : Icons.g_mobiledata_rounded,
                                  size: 22,
                                ),
                          label: Text(
                            verifiedGoogleIdToken != null
                                ? 'تم تأكيد الهوية بحساب Google'
                                : 'تأكيد الهوية بحساب Google',
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),
                    ],
                    if (verifiedGoogleIdToken == null) ...[
                      if (requiresPassword)
                        TextField(
                          controller: pwCtrl,
                          obscureText: true,
                          decoration: const InputDecoration(
                            border: OutlineInputBorder(),
                            labelText: 'كلمة المرور الحالية لتأكيد الهوية',
                          ),
                        )
                      else
                        TextField(
                          controller: confirmPhraseCtrl,
                          decoration: const InputDecoration(
                            border: OutlineInputBorder(),
                            labelText: 'اكتب «حذف حسابي» للتأكيد النهائي',
                            hintText: 'حذف حسابي',
                          ),
                        ),
                    ],
                    const SizedBox(height: 10),
                    TextField(
                      controller: reasonCtrl,
                      decoration: const InputDecoration(
                        border: OutlineInputBorder(),
                        labelText: 'سبب الحذف (اختياري)',
                      ),
                    ),
                    const SizedBox(height: 8),
                    CheckboxListTile(
                      value: confirmed,
                      contentPadding: EdgeInsets.zero,
                      activeColor: const Color(0xFFB91C1C),
                      onChanged: submitting ? null : (v) => setModalState(() => confirmed = v == true),
                      title: const Text(
                        'أقرّ برغبتي في حذف حسابي وبياناتي الشخصية نهائيًا دون إمكانية استرجاعها.',
                        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                    ),
                    if (errorMsg != null) ...[
                      const SizedBox(height: 6),
                      Text(errorMsg!,
                          style:
                              const TextStyle(color: Color(0xFFB91C1C), fontSize: 12.5, fontWeight: FontWeight.w700)),
                    ],
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFFB91C1C),
                          foregroundColor: Colors.white,
                          minimumSize: const Size.fromHeight(48),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        onPressed: (!confirmed || submitting)
                            ? null
                            : () async {
                                final hasGoogleToken =
                                    verifiedGoogleIdToken != null && verifiedGoogleIdToken!.isNotEmpty;
                                if (!hasGoogleToken && requiresPassword && pwCtrl.text.trim().isEmpty) {
                                  setModalState(() => errorMsg = 'يرجى إدخال كلمة المرور الحالية');
                                  return;
                                }
                                if (!hasGoogleToken && !requiresPassword && confirmPhraseCtrl.text.trim().isEmpty) {
                                  setModalState(() => errorMsg = 'يرجى كتابة «حذف حسابي» أو تأكيد الهوية بحساب Google');
                                  return;
                                }
                                setModalState(() {
                                  submitting = true;
                                  errorMsg = null;
                                });
                                try {
                                  final res = await api.deleteMyAccount(
                                    password: (!hasGoogleToken && requiresPassword) ? pwCtrl.text : null,
                                    confirmationText: (hasGoogleToken || requiresPassword)
                                        ? 'حذف حسابي'
                                        : confirmPhraseCtrl.text.trim(),
                                    googleIdToken: hasGoogleToken ? verifiedGoogleIdToken : null,
                                    reason: reasonCtrl.text.trim(),
                                  );
                                  final refCode = res['reference_code']?.toString() ?? '';
                                  final serverMsg = res['message']?.toString().trim() ?? '';
                                  _ridesSub?.cancel();
                                  _ridesWs?.sink.close();
                                  try {
                                    await CustomerPushNotificationService.instance.unregisterOnLogout(api);
                                  } catch (_) {}
                                  try {
                                    await GoogleSignIn().signOut();
                                  } catch (_) {}
                                  try {
                                    await FirebaseAuth.instance.signOut();
                                  } catch (_) {}
                                  try {
                                    final prefs = await SharedPreferences.getInstance();
                                    await prefs.clear();
                                  } catch (_) {}
                                  if (ctx.mounted) Navigator.pop(ctx);
                                  if (!mounted) return;
                                  setState(() {
                                    _isAuthenticated = false;
                                    _isGuest = false;
                                    _showAuthScreen = true;
                                    _needsProfileCompletion = false;
                                    _isEmailVerified = true;
                                    _verifyNotifShownForSession = false;
                                    _currentUserSnapshot = {};
                                    _customerName = '';
                                    _customerEmail = '';
                                    _customerPhone = '';
                                    _addressLandmark = '';
                                    _customerLat = null;
                                    _customerLng = null;
                                    _bootstrap = {};
                                    _quickCart.clear();
                                    _cartProductsCache.clear();
                                    _prescriptionCart = null;
                                    _index = 0;
                                  });
                                  final fallbackMsg = 'تم حذف حسابك وبياناتك نهائيًا';
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(
                                        '${serverMsg.isNotEmpty ? serverMsg : fallbackMsg}${refCode.isNotEmpty ? ' (مرجع: $refCode)' : ''}',
                                      ),
                                    ),
                                  );
                                } catch (e) {
                                  setModalState(() {
                                    submitting = false;
                                    errorMsg = e.toString().replaceFirst('Exception: ', '');
                                  });
                                }
                              },
                        icon: submitting
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Icon(Icons.delete_forever),
                        label: Text(
                          submitting ? 'جاري حذف الحساب...' : 'تأكيد الحذف النهائي للحساب',
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    ).whenComplete(() {
      pwCtrl.dispose();
      confirmPhraseCtrl.dispose();
      reasonCtrl.dispose();
    });
  }

  void _showLiveTrackingSheet() {
    final activeOrders = ((_bootstrap['orders'] as List?) ?? [])
        .where((o) => o['captain_id'] != null && o['status'] != 'delivered' && o['status'] != 'cancelled')
        .toList();
    final activeTrips = ((_bootstrap['trips'] as List?) ?? [])
        .where((t) => t['status'] != 'completed' && t['status'] != 'cancelled')
        .toList();

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Row(
                      children: [
                        Icon(Icons.navigation, color: Color(0xFFA92224)),
                        SizedBox(width: 8),
                        Text('تتبع GPS والشات المباشر مع الطيار',
                            style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                      ],
                    ),
                    IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close)),
                  ],
                ),
                const SizedBox(height: 10),
                if (activeOrders.isEmpty && activeTrips.isEmpty)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFF7ED),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: const Color(0xFFFED7AA)),
                    ),
                    child: Column(
                      children: [
                        const Text('لا توجد طلبات أو مشاوير نشطة مع طيارين حاليًا.', style: TextStyle(fontSize: 13)),
                        const SizedBox(height: 10),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFFEA580C), foregroundColor: Colors.white),
                          onPressed: () {
                            Navigator.pop(ctx);
                            setState(() {
                              _serviceSubView = 'rides';
                              _index = 2;
                            });
                          },
                          child: const Text('اطلب مشوار الآن'),
                        ),
                      ],
                    ),
                  ),
                ...activeOrders.map((o) => Card(
                      margin: const EdgeInsets.only(bottom: 8),
                      child: ListTile(
                        onTap: () {
                          Navigator.pop(ctx);
                          _openOrderDetails(Map<String, dynamic>.from(o as Map));
                        },
                        leading: const CircleAvatar(
                          backgroundColor: Color(0xFFFFF7ED),
                          child: Icon(Icons.delivery_dining, color: Color(0xFFEA580C)),
                        ),
                        title: Text('${o['order_number']} · ${o['merchant_name'] ?? ''}',
                            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                        subtitle: Text('الطيار: ${o['captain_name'] ?? 'الطيار'} · ${o['status']}'),
                        trailing: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFFEA580C), foregroundColor: Colors.white),
                          onPressed: () {
                            Navigator.pop(ctx);
                            _openOrderChat(o['id'].toString());
                          },
                          icon: const Icon(Icons.chat, size: 15),
                          label: Text('الشات (${o['chat_count'] ?? 0})', style: const TextStyle(fontSize: 11)),
                        ),
                      ),
                    )),
                ...activeTrips.map((t) => Card(
                      margin: const EdgeInsets.only(bottom: 8),
                      child: ListTile(
                        leading: const CircleAvatar(
                          backgroundColor: Color(0xFFF0FDFA),
                          child: Icon(Icons.directions_car, color: Color(0xFF0D9488)),
                        ),
                        title: Text('${t['trip_number']} · ${t['dropoff_address'] ?? ''}',
                            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                        subtitle: Text(
                          t['captain_name'] != null
                              ? 'الطيار: ${t['captain_name']}'
                              : 'بانتظار قبول طيار · ${t['final_fare'] ?? t['customer_proposed_fare'] ?? t['estimated_fare']} ج.م',
                        ),
                        trailing: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFF0D9488), foregroundColor: Colors.white),
                          onPressed: () {
                            Navigator.pop(ctx);
                            _openTripChat(t['id'].toString());
                          },
                          icon: const Icon(Icons.navigation, size: 15),
                          label: const Text('GPS والشات', style: TextStyle(fontSize: 11)),
                        ),
                      ),
                    )),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _showCustomerSettingsSheet() {
    final zones = (_bootstrap['zones'] as List?) ?? [];
    final addressCtrl = TextEditingController(text: _addressLandmark);
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: EdgeInsets.only(
              left: 16,
              right: 16,
              top: 16,
              bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
            ),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.settings, color: Color(0xFFA92224)),
                          SizedBox(width: 8),
                          Text('إعدادات التطبيق والحساب', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                        ],
                      ),
                      IconButton(
                        onPressed: () => Navigator.pop(ctx),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  if (zones.isNotEmpty)
                    DropdownButtonFormField<String>(
                      value: zones.any((z) => z['id'] == _selectedZoneId)
                          ? _selectedZoneId
                          : zones.first['id']?.toString(),
                      isExpanded: true,
                      isDense: true,
                      itemHeight: null,
                      menuMaxHeight: 360,
                      decoration: InputDecoration(
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                        labelText: 'منطقة التوصيل',
                        labelStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                        contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        isDense: true,
                      ),
                      selectedItemBuilder: (context) => zones.map((z) {
                        final fee = (z['remote_area_fee'] as num?)?.toDouble() ?? 0.0;
                        final feeLabel = fee > 0 ? '+${fee.toStringAsFixed(0)} ج.م' : 'توصيل أساسي';
                        return Align(
                          alignment: Alignment.centerRight,
                          child: Text(
                            '${z['name_ar']} ($feeLabel)',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                          ),
                        );
                      }).toList(),
                      items: zones.map((z) {
                        final fee = (z['remote_area_fee'] as num?)?.toDouble() ?? 0.0;
                        final feeLabel = fee > 0 ? '+${fee.toStringAsFixed(0)} ج.م' : 'توصيل أساسي';
                        return DropdownMenuItem<String>(
                          value: z['id']?.toString(),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 6),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '${z['name_ar']}',
                                    softWrap: true,
                                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, height: 1.3),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Text(
                                  feeLabel,
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w800,
                                    color: fee > 0 ? const Color(0xFFC2410C) : const Color(0xFF047857),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }).toList(),
                      onChanged: (val) {
                        if (val != null) {
                          setState(() => _selectedZoneId = val);
                          setModalState(() {});
                        }
                      },
                    ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: addressCtrl,
                    decoration: const InputDecoration(
                      border: OutlineInputBorder(),
                      labelText: 'العنوان التفصيلي للتوصيل',
                      isDense: true,
                    ),
                    onChanged: (val) => setState(() => _addressLandmark = val),
                  ),
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF8FAFC),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: const Color(0xFFE2E8F0)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'إعدادات إشعارات النظام (Android Push)',
                          style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFF334155)),
                        ),
                        SwitchListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          title: const Text('صوت الإشعارات', style: TextStyle(fontSize: 13)),
                          value: CustomerPushNotificationService.instance.soundEnabled,
                          activeColor: const Color(0xFFA92224),
                          onChanged: (val) async {
                            await CustomerPushNotificationService.instance.setSoundEnabled(val);
                            setModalState(() {});
                          },
                        ),
                        SwitchListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          title: const Text('الاهتزاز عند وصول إشعار', style: TextStyle(fontSize: 13)),
                          value: CustomerPushNotificationService.instance.vibrationEnabled,
                          activeColor: const Color(0xFFA92224),
                          onChanged: (val) async {
                            await CustomerPushNotificationService.instance.setVibrationEnabled(val);
                            setModalState(() {});
                          },
                        ),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: TextButton.icon(
                            onPressed: () async {
                              final ok = await CustomerPushNotificationService.instance.requestPermission();
                              if (_isAuthenticated && !_isGuest) {
                                await CustomerPushNotificationService.instance.registerForAuthenticatedUser(api);
                              }
                              setModalState(() {});
                              if (mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text(
                                      ok
                                          ? 'صلاحية الإشعارات مفعّلة بنجاح'
                                          : 'يرجى تفعيل صلاحية الإشعارات من إعدادات الهاتف',
                                    ),
                                  ),
                                );
                              }
                            },
                            icon: const Icon(Icons.notifications_active_outlined, size: 16),
                            label: const Text('فحص وتفعيل صلاحية الإشعارات', style: TextStyle(fontSize: 12)),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () {
                            Navigator.pop(ctx);
                            _loadData();
                          },
                          icon: const Icon(Icons.refresh, size: 17),
                          label: const Text('تحديث البيانات'),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFFA92224),
                            foregroundColor: Colors.white,
                          ),
                          onPressed: () {
                            Navigator.pop(ctx);
                            setState(() => _index = 4);
                          },
                          icon: const Icon(Icons.person_outline, size: 17),
                          label: const Text('الملف الشخصي'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  SizedBox(
                    width: double.infinity,
                    child: TextButton.icon(
                      style: TextButton.styleFrom(
                        foregroundColor: _isGuest ? const Color(0xFFA92224) : Colors.red.shade700,
                      ),
                      onPressed: () {
                        Navigator.pop(ctx);
                        if (_isGuest) {
                          _openAuthFromGuest();
                        } else {
                          _logout();
                        }
                      },
                      icon: Icon(_isGuest ? Icons.login : Icons.logout, size: 18),
                      label: Text(_isGuest ? 'تسجيل الدخول أو إنشاء حساب' : 'تسجيل الخروج'),
                    ),
                  ),
                  if (!_isGuest && _isAuthenticated)
                    SizedBox(
                      width: double.infinity,
                      child: TextButton.icon(
                        style: TextButton.styleFrom(
                          foregroundColor: const Color(0xFF991B1B),
                        ),
                        onPressed: () {
                          Navigator.pop(ctx);
                          _showDeleteAccountSheet();
                        },
                        icon: const Icon(Icons.delete_forever_outlined, size: 18),
                        label: const Text('حذف الحساب نهائيًا', style: TextStyle(fontWeight: FontWeight.w700)),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    ).whenComplete(() => addressCtrl.dispose());
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        if (_sessionRestored) _buildActiveDestination(context) else const ColoredBox(color: Colors.white),
        if (!_splashFinished)
          Positioned.fill(
            child: OtlobhaSplashScreen(
              onFinished: () {
                _coldStartSplashShown = true;
                if (mounted) {
                  setState(() => _splashFinished = true);
                }
              },
            ),
          ),
      ],
    );
  }

  Widget _buildActiveDestination(BuildContext context) {
    if (_showAuthScreen || (!_isAuthenticated && !_isGuest)) {
      return PopScope(
        canPop: !_isGuest,
        onPopInvokedWithResult: (didPop, _) {
          if (didPop) return;
          if (_isGuest && _showAuthScreen) {
            setState(() => _showAuthScreen = false);
          }
        },
        child: Directionality(
          textDirection: TextDirection.rtl,
          child: CustomerOtpLoginScreen(
            api: api,
            openedFromGuest: _isGuest,
            onContinueAsGuest: _enterGuestMode,
            onVerified: (user) {
              final wasGuest = _isGuest;
              final needsProfile = _checkNeedsProfileCompletion(user);
              setState(() {
                _isAuthenticated = true;
                _isGuest = false;
                _showAuthScreen = false;
                _needsProfileCompletion = needsProfile;
                _isEmailVerified = user['is_email_verified'] == true || user['is_email_verified'] == 1;
                _verifyNotifShownForSession = false;
                _currentUserSnapshot = Map<String, dynamic>.from(user);
                _customerEmail = user['email']?.toString() ?? '';
                _customerName = user['full_name']?.toString() ?? '';
                _customerPhone = user['phone']?.toString() ?? '';
                _addressLandmark = user['address_landmark']?.toString() ?? '';
                _applyCustomerCoordsFromMap(user);
                final zoneId = user['default_zone_id']?.toString() ?? '';
                if (zoneId.isNotEmpty) _selectedZoneId = zoneId;
                if (!wasGuest) _index = 0;
              });
              api.persistUserSnapshot(user);
              _persistNavState(guest: false, tabIndex: _index);
              if (!needsProfile) {
                _restoreSavedCart();
                _loadData();
                _syncCustomerGps(requestPermission: false);
                CustomerPushNotificationService.instance.registerForAuthenticatedUser(api);
                _maybeTriggerEmailVerificationNotification();
                if (_pendingPushTap != null) {
                  final pending = _pendingPushTap!;
                  _pendingPushTap = null;
                  WidgetsBinding.instance.addPostFrameCallback((_) => _handlePushNotificationTap(pending));
                }
                if (_pendingDeepLinkUrl != null) {
                  final link = _pendingDeepLinkUrl!;
                  _pendingDeepLinkUrl = null;
                  WidgetsBinding.instance.addPostFrameCallback((_) => _handleIncomingUrl(link));
                }
              }
            },
          ),
        ),
      );
    }

    if (_isAuthenticated && !_isGuest && _needsProfileCompletion) {
      return CompleteProfileScreen(
        api: api,
        initialUser: _currentUserSnapshot,
        onLogout: _logout,
        onCompleted: (updatedUser) {
          setState(() {
            _needsProfileCompletion = false;
            _isEmailVerified = updatedUser['is_email_verified'] == true || updatedUser['is_email_verified'] == 1;
            _currentUserSnapshot = Map<String, dynamic>.from(updatedUser);
            _customerName = updatedUser['full_name']?.toString() ?? _customerName;
            _customerPhone = updatedUser['phone']?.toString() ?? _customerPhone;
            _addressLandmark = updatedUser['address_landmark']?.toString() ?? _addressLandmark;
            _applyCustomerCoordsFromMap(updatedUser);
            final zoneId = updatedUser['default_zone_id']?.toString() ?? '';
            if (zoneId.isNotEmpty) _selectedZoneId = zoneId;
          });
          api.persistUserSnapshot(updatedUser);
          _loadData();
          _syncCustomerGps(requestPermission: false);
          CustomerPushNotificationService.instance.registerForAuthenticatedUser(api);
          _maybeTriggerEmailVerificationNotification();
          if (_pendingPushTap != null) {
            final pending = _pendingPushTap!;
            _pendingPushTap = null;
            WidgetsBinding.instance.addPostFrameCallback((_) => _handlePushNotificationTap(pending));
          }
        },
      );
    }

    final unread = ((_bootstrap['notifications'] as List?) ?? []).where((n) => n['is_read'] != true).length;
    final liveCount = ((_bootstrap['orders'] as List?) ?? [])
            .where((o) => o['captain_id'] != null && o['status'] != 'delivered' && o['status'] != 'cancelled')
            .length +
        ((_bootstrap['trips'] as List?) ?? [])
            .where((t) => t['status'] != 'completed' && t['status'] != 'cancelled')
            .length;
    final cartTotalQty = _quickCart.values.fold<int>(0, (sum, q) => sum + q) + (_prescriptionCart != null ? 1 : 0);
    final cartTotalAmount = _computeCartTotalAmount();

    final screens = [
      HomeScreen(
        api: api,
        bootstrap: _bootstrap,
        selectedZoneId: _selectedZoneId,
        onChangeZone: (zId) => setState(() => _selectedZoneId = zId),
        cart: _quickCart,
        cartProductsCache: _cartProductsCache,
        storefrontFilter: _storefrontFilter,
        selectedMainCategoryId: _storefrontMainCategoryId,
        selectedMainCategoryName: _storefrontMainCategoryName,
        selectedCategoryId: _storefrontCategoryId,
        selectedCategoryName: _storefrontCategoryName,
        selectedBrand: _storefrontBrand,
        selectedMerchantId: _storefrontMerchantId,
        selectedMerchantName: _storefrontMerchantName,
        onChangeFilter: (f) => setState(() => _storefrontFilter = f),
        onSelectMainCategory: _selectStorefrontMainCategory,
        onSelectCategory: _selectStorefrontCategory,
        onSelectBrand: _selectStorefrontBrand,
        onSelectMerchant: _selectStorefrontMerchant,
        onClearAllFilters: _clearStorefrontFilters,
        onCategoriesLoaded: (cats) {
          if (mounted) {
            setState(() => _storefrontCategories = cats);
          }
        },
        onOpenSearch: () => _openSmartSearch(),
        onAddProduct: _onQuickAdd,
        onOpenCart: () => _switchTab(3),
        onOpenFreeOrderCart: () {
          if (!_checkServiceEnabledOrAlert('free_order')) return;
          _orderChannel = 'free_text';
          _switchTab(3);
        },
        onOpenService: (sub) => _switchTab(2, serviceSubView: sub),
        onOpenOffers: () => _switchTab(5),
        onRateCaptain: _showCaptainRatingDialog,
        unreadCount: unread,
        liveTrackingCount: liveCount,
        onOpenLiveTracking: _showLiveTrackingSheet,
        onOpenNotifications: _openNotifications,
        onOpenDrawer: () => _scaffoldKey.currentState?.openDrawer(),
        onOpenRecipes: _openRecipes,
        onOpenRewards: _openRewards,
        rewardsConfig: _rewardsConfig,
        selectedStripSectionId: _homeStripSectionId,
        onSelectStripSection: _selectHomeStripSection,
        inlineSection: _buildHomeInlineSection(),
      ),
      StorefrontCategoriesScreen(
        key: _categoriesKey,
        api: api,
        categories: _storefrontCategories,
        merchants: ((_bootstrap['merchants'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList(),
        zoneName: _currentZoneName(),
        cart: _quickCart,
        onOpenSearch: () => _openSmartSearch(),
        onAddProduct: _onQuickAdd,
        onOpenCart: () => _switchTab(3),
        onSelectBrand: _selectStorefrontBrand,
        onSelectMerchant: _selectStorefrontMerchant,
        onRefreshCategories: _refreshStorefrontCategories,
        onOpenAllStores: () => _switchTab(2, serviceSubView: 'stores'),
        onSelectGroup: (groupKey) {
          setState(() {
            _clearStorefrontFilters();
            _storefrontFilter = groupKey == 'fresh' ? 'fresh' : 'groceries';
            _index = 0;
          });
          _persistNavState(tabIndex: 0);
        },
      ),
      _buildServicesHubScreen(),
      _buildCartScreen(),
      ProfileScreen(
        bootstrap: _bootstrap,
        customerEmail: _customerEmail,
        customerName: _customerName,
        customerPhone: _customerPhone,
        addressLandmark: _addressLandmark,
        customerLat: _customerLat,
        customerLng: _customerLng,
        onCaptureGps: () => _syncCustomerGps(requestPermission: true, showFeedback: true),
        isGuest: _isGuest,
        onRequireAuth: _openAuthFromGuest,
        onSaveProfile: (n, p, a) async {
          final res = await api.updateProfile(
            fullName: n,
            phone: p,
            addressLandmark: a,
            defaultZoneId: _selectedZoneId,
            lastLat: _customerLat,
            lastLng: _customerLng,
          );
          final updated = res['customer'];
          if (mounted) {
            setState(() {
              if (updated is Map) {
                _customerName = updated['full_name']?.toString() ?? n;
                _customerPhone = updated['phone']?.toString() ?? p;
                _addressLandmark = updated['address_landmark']?.toString() ?? a;
                _applyCustomerCoordsFromMap(updated);
                final z = updated['default_zone_id']?.toString() ?? '';
                if (z.isNotEmpty) _selectedZoneId = z;
              } else {
                if (n.isNotEmpty) _customerName = n;
                _customerPhone = p;
                _addressLandmark = a;
              }
            });
          }
          await _silentSync();
        },
        onOpenNotifications: _openNotifications,
        onOpenOffers: () => _switchTab(5),
        onOpenFollowedStores: _openFollowedStores,
        onOpenOrderChat: _openOrderChat,
        onOpenOrderDetails: _openOrderDetails,
        onOpenTripChat: _openTripChat,
        onRateCaptain: _showCaptainRatingDialog,
        onLogout: _logout,
        onDeleteAccount: _isGuest ? null : _showDeleteAccountSheet,
        onOpenPrivacyPolicy: _openPrivacyPolicy,
      ),
      OffersScreen(
        api: api,
        bootstrap: _bootstrap,
        cart: _quickCart,
        onAddProduct: _onQuickAdd,
        onApplyCoupon: _applyCouponFromOffers,
      ),
    ];

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        _handleSystemBack();
      },
      child: Directionality(
        textDirection: TextDirection.rtl,
        child: Scaffold(
          key: _scaffoldKey,
          extendBody: _index == 0,
          drawer: _buildCustomerDrawer(context),
          appBar: _index == 0
              ? null
              : AppBar(
                  automaticallyImplyLeading: false,
                  flexibleSpace: Container(
                    decoration: const BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.centerRight,
                        end: Alignment.centerLeft,
                        colors: [Color(0xFF9E1C1E), Color(0xFFB52325), Color(0xFFC8431D)],
                      ),
                      border: Border(
                        bottom: BorderSide(color: Color(0xFFF5A623), width: 2),
                      ),
                    ),
                  ),
                  title: Row(
                    children: [
                      ClipRRect(
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          color: Colors.white,
                          padding: const EdgeInsets.all(2),
                          child:
                              Image.asset('assets/images/otlobha_logo.jpg', width: 34, height: 34, fit: BoxFit.contain),
                        ),
                      ),
                      const SizedBox(width: 10),
                      const Expanded(
                        child: Text(
                          'اطلبها – المنزلة',
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                        ),
                      ),
                    ],
                  ),
                  actions: [
                    IconButton(
                      onPressed: _showLiveTrackingSheet,
                      tooltip: 'تتبع GPS والشات مع الطيار',
                      icon: Badge(
                        backgroundColor: const Color(0xFF10B981),
                        textColor: Colors.white,
                        isLabelVisible: liveCount > 0,
                        label: Text('$liveCount'),
                        child: const Icon(Icons.navigation_outlined),
                      ),
                    ),
                    IconButton(
                      onPressed: _openNotifications,
                      tooltip: 'الإشعارات',
                      icon: Badge(
                        backgroundColor: const Color(0xFFF5A623),
                        textColor: Colors.black,
                        isLabelVisible: unread > 0,
                        label: Text('$unread'),
                        child: const Icon(Icons.notifications_outlined),
                      ),
                    ),
                    Builder(
                      builder: (ctx) => IconButton(
                        onPressed: () => Scaffold.of(ctx).openDrawer(),
                        tooltip: 'القائمة الجانبية',
                        icon: const Icon(Icons.menu),
                      ),
                    ),
                  ],
                ),
          body: (_loading && _bootstrap.isEmpty)
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const CircularProgressIndicator(),
                      const SizedBox(height: 16),
                      TextButton.icon(
                        onPressed: () {
                          api.resetConnectionPool();
                          _loadData();
                        },
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                        label: const Text('إعادة المحاولة'),
                      ),
                    ],
                  ),
                )
              : Column(
                  children: [
                    if (_isAuthenticated && !_isGuest && !_isEmailVerified && _customerEmail.trim().isNotEmpty)
                      Material(
                        color: const Color(0xFFFFF7ED),
                        child: SafeArea(
                          top: _index == 0,
                          bottom: false,
                          child: InkWell(
                            onTap: () => _openExternalVerifyEmailPage(),
                            child: Container(
                              width: double.infinity,
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                              decoration: const BoxDecoration(
                                border: Border(bottom: BorderSide(color: Color(0xFFFED7AA))),
                              ),
                              child: Row(
                                children: [
                                  const Icon(Icons.mark_email_unread_outlined, color: Color(0xFFC2410C), size: 20),
                                  const SizedBox(width: 10),
                                  const Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Text(
                                          'وثّق بريدك الإلكتروني الآن',
                                          style: TextStyle(
                                            fontWeight: FontWeight.w800,
                                            fontSize: 12.5,
                                            color: Color(0xFF9A3412),
                                          ),
                                        ),
                                        Text(
                                          'اضغط هنا لفتح صفحة التوثيق وإدخال الرمز',
                                          style: TextStyle(fontSize: 11, color: Color(0xFF7C2D12)),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFA92224),
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                    child: const Text(
                                      'توثيق الآن',
                                      style:
                                          TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.bold),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    Expanded(child: IndexedStack(index: _index, children: screens)),
                  ],
                ),
          bottomNavigationBar: _buildCustomerBottomBar(cartTotalQty, cartTotalAmount),
        ),
      ),
    );
  }

  double _computeCartTotalAmount() {
    if (_quickCart.isEmpty) return 0;
    final allProducts = (_bootstrap['products'] as List?) ?? const [];
    final bootstrapById = <String, Map<String, dynamic>>{};
    for (final p in allProducts) {
      if (p is Map && p['id'] != null) {
        bootstrapById[p['id'].toString()] = Map<String, dynamic>.from(p);
      }
    }
    double subtotal = 0;
    for (final entry in _quickCart.entries) {
      final qty = entry.value;
      if (qty <= 0) continue;
      final basePid = baseProductIdFromCartKey(entry.key);
      final p = _cartProductsCache[entry.key] ?? _cartProductsCache[basePid] ?? bootstrapById[basePid];
      if (p == null) continue;
      final rawUnit = p['effective_price'] ?? p['sale_price'] ?? p['base_price'] ?? p['price'] ?? 0;
      final baseUnit = rawUnit is num ? rawUnit.toDouble() : (double.tryParse('$rawUnit') ?? 0.0);
      final addonsTotal = computeAddonsTotal(extractSelectedAddons(p));
      final unit = baseUnit + addonsTotal;
      final isWeighted = p['is_weighted'] == true || p['is_weighted'] == 1;
      final rawStep = p['weight_step'];
      final parsedStep = rawStep is num ? rawStep.toDouble() : (double.tryParse('${rawStep ?? ''}') ?? 0.25);
      final weightStep = isWeighted ? (parsedStep > 0 && parsedStep <= 10 ? parsedStep : 0.25) : 1.0;
      final effectiveQty = isWeighted ? double.parse((qty * weightStep).toStringAsFixed(3)) : qty.toDouble();
      subtotal += unit * effectiveQty;
    }
    return double.parse(subtotal.toStringAsFixed(2));
  }

  String _formatCartBadgeAmount(double amount) {
    if (amount <= 0) return '0';
    final rounded = double.parse(amount.toStringAsFixed(1));
    if (rounded == rounded.roundToDouble()) {
      return '${rounded.toInt()} ج';
    }
    return '${rounded.toStringAsFixed(1)} ج';
  }

  Widget _buildCustomerDrawer(BuildContext context) {
    return Drawer(
      child: SafeArea(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            Container(
              padding: const EdgeInsets.all(16),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.centerRight,
                  end: Alignment.centerLeft,
                  colors: [Color(0xFF9E1C1E), Color(0xFFB52325), Color(0xFFC8431D)],
                ),
              ),
              child: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Container(
                      color: Colors.white,
                      padding: const EdgeInsets.all(2),
                      child: Image.asset('assets/images/otlobha_logo.jpg', width: 42, height: 42, fit: BoxFit.contain),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _isGuest ? 'زائر اطلبها' : _customerName,
                          style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 15),
                        ),
                        Text(
                          _isGuest
                              ? 'تصفح كزائر · سجّل لإتمام الطلبات'
                              : (_customerPhone.isNotEmpty ? _customerPhone : _customerEmail),
                          style: const TextStyle(color: Color(0xFFFDE68A), fontSize: 11),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 14, 16, 4),
              child: Text('التسوق الذكي والخدمات',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFF64748B))),
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.search_rounded, color: Color(0xFFA92224)),
              title: const Text('البحث الذكي ومقارنة الأسعار', style: TextStyle(fontWeight: FontWeight.w600)),
              onTap: () {
                Navigator.pop(context);
                _openSmartSearch();
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.auto_awesome_rounded, color: Color(0xFFD97706)),
              title: const Text('مساعد اطلبها الذكي', style: TextStyle(fontWeight: FontWeight.w600)),
              onTap: () {
                Navigator.pop(context);
                _openSmartAssistant();
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.category_rounded, color: Color(0xFFA92224)),
              title: const Text('الأقسام الرئيسية والفرعية', style: TextStyle(fontWeight: FontWeight.w600)),
              onTap: () {
                Navigator.pop(context);
                _switchTab(1);
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.local_offer_rounded, color: Color(0xFF7C3AED)),
              title: const Text('العروض والكوبونات', style: TextStyle(fontWeight: FontWeight.w600)),
              onTap: () {
                Navigator.pop(context);
                _switchTab(5);
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.restaurant_menu_rounded, color: Color(0xFFA92224)),
              title: const Text('الوصفات الذكية', style: TextStyle(fontWeight: FontWeight.w700)),
              onTap: () {
                Navigator.pop(context);
                _openRecipes();
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.grid_view_rounded, color: Color(0xFFA92224)),
              title: const Text('مركز كل الخدمات', style: TextStyle(fontWeight: FontWeight.w600)),
              onTap: () {
                Navigator.pop(context);
                _switchTab(2, serviceSubView: 'hub');
              },
            ),
            if (_isServiceEnabled('stores'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.storefront, color: Color(0xFFEA580C)),
                title: const Text('المتاجر والمطاعم المعتمدة', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _switchTab(2, serviceSubView: 'stores');
                },
              ),
            if (_isServiceEnabled('stores'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.favorite_rounded, color: Color(0xFFA92224)),
                title: const Text('المتاجر المفضلة والمتابعة', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _openFollowedStores();
                },
              ),
            if (_isServiceEnabled('pharmacy'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.medication, color: Color(0xFF0D9488)),
                title: const Text('الصيدلية والروشتة', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _switchTab(2, serviceSubView: 'pharmacy');
                },
              ),
            if (_isServiceEnabled('rides'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.directions_car, color: Color(0xFFD97706)),
                title: const Text('اطلبها مشوار', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _switchTab(2, serviceSubView: 'rides');
                },
              ),
            if (_isServiceEnabled('travel'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.commute_rounded, color: Color(0xFF4F46E5)),
                title: const Text('حجز للسفر (بين المحافظات)', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _switchTab(2, serviceSubView: 'travel');
                },
              ),
            if (_isServiceEnabled('parcels'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.inventory_2, color: Color(0xFFEA580C)),
                title: const Text('اطلبها طرود (طرود + انقل أشيائك)', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _switchTab(2, serviceSubView: 'parcels');
                },
              ),
            if (_isServiceEnabled('home_services'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.handyman, color: Color(0xFF0F766E)),
                title: const Text('اطلبها خدمات (صنايعية وفنيون)', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _switchTab(2, serviceSubView: 'home_services');
                },
              ),
            if (_isServiceEnabled('market'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.shopping_bag, color: Color(0xFF4F46E5)),
                title: const Text('سوق اطلبها', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _switchTab(2, serviceSubView: 'market');
                },
              ),
            if (_isServiceEnabled('free_order'))
              ListTile(
                dense: true,
                leading: const Icon(Icons.edit_note, color: Color(0xFFE11D48)),
                title: const Text('طلب نصي حر', style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.pop(context);
                  _orderChannel = 'free_text';
                  _switchTab(3);
                },
              ),
            const Divider(),
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 6, 16, 4),
              child: Text('الدعم والمساعدة',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFF64748B))),
            ),
            ListTile(
              leading: const Icon(Icons.support_agent, color: Color(0xFFA92224)),
              title: const Text('تواصل مع الدعم والإدارة',
                  style: TextStyle(fontWeight: FontWeight.bold, color: Color(0xFFA92224))),
              subtitle: const Text('أرسل استفسارك وتابع رد الإدارة', style: TextStyle(fontSize: 11)),
              onTap: () {
                Navigator.pop(context);
                if (_isGuest) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('يرجى تسجيل الدخول أولًا للتواصل مع الدعم الفني')),
                  );
                  _openAuthFromGuest();
                  return;
                }
                Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => SupportScreen(
                      api: api,
                      customerName: _customerName,
                      customerPhone: _customerPhone,
                      customerEmail: _customerEmail,
                    ),
                  ),
                );
              },
            ),
            const Divider(),
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 6, 16, 4),
              child: Text('الإعدادات والحساب',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFF64748B))),
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.settings_outlined),
              title: const Text('إعدادات المنطقة والعنوان'),
              onTap: () {
                Navigator.pop(context);
                _showCustomerSettingsSheet();
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.person_outline),
              title: const Text('حسابي وطلباتي'),
              onTap: () {
                Navigator.pop(context);
                setState(() => _index = 4);
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.refresh),
              title: const Text('تحديث البيانات'),
              onTap: () {
                Navigator.pop(context);
                _loadData();
              },
            ),
            ListTile(
              dense: true,
              leading: Icon(_isGuest ? Icons.login : Icons.logout,
                  color: _isGuest ? const Color(0xFFA92224) : Colors.red.shade700),
              title: Text(
                _isGuest ? 'تسجيل الدخول أو إنشاء حساب' : 'تسجيل الخروج',
                style: TextStyle(
                    color: _isGuest ? const Color(0xFFA92224) : Colors.red.shade700, fontWeight: FontWeight.bold),
              ),
              onTap: () {
                Navigator.pop(context);
                if (_isGuest) {
                  _openAuthFromGuest();
                } else {
                  _logout();
                }
              },
            ),
            ListTile(
              dense: true,
              leading: const Icon(Icons.privacy_tip_outlined, color: Color(0xFF334155)),
              title: const Text('سياسة الخصوصية وحماية البيانات'),
              onTap: () {
                Navigator.pop(context);
                _openPrivacyPolicy();
              },
            ),
            if (!_isGuest && _isAuthenticated)
              ListTile(
                dense: true,
                leading: const Icon(Icons.delete_forever_outlined, color: Color(0xFF991B1B)),
                title: const Text(
                  'حذف الحساب نهائيًا',
                  style: TextStyle(color: Color(0xFF991B1B), fontWeight: FontWeight.bold),
                ),
                onTap: () {
                  Navigator.pop(context);
                  _showDeleteAccountSheet();
                },
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildCustomerBottomBar(int cartTotalQty, double cartTotalAmount) {
    final screenWidth = MediaQuery.of(context).size.width;
    final dockWidth = (screenWidth * 0.89).clamp(280.0, 520.0).toDouble();

    Widget sideTab({
      required int idx,
      required IconData icon,
      required IconData activeIcon,
      required String label,
      int badge = 0,
      String? activeLabelOverride,
    }) {
      final active = _index == idx;
      return Expanded(
        child: InkWell(
          onTap: () => _switchTab(idx),
          borderRadius: BorderRadius.circular(24),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Badge(
                  backgroundColor: const Color(0xFFA92224),
                  textColor: Colors.white,
                  isLabelVisible: badge > 0,
                  label: Text(
                    '$badge',
                    style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w800),
                  ),
                  child: Icon(
                    active ? activeIcon : icon,
                    size: 24,
                    color: active ? const Color(0xFFA92224) : const Color(0xFF475569),
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  activeLabelOverride ?? label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: (active || activeLabelOverride != null) ? FontWeight.w900 : FontWeight.w600,
                    color: (active || activeLabelOverride != null) ? const Color(0xFFA92224) : const Color(0xFF475569),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (!_loading && cartTotalQty > 0 && _index != 3)
              Align(
                alignment: Alignment.centerLeft,
                child: Padding(
                  padding: const EdgeInsets.only(left: 14, bottom: 10),
                  child: Material(
                    color: Colors.transparent,
                    child: InkWell(
                      onTap: () => _switchTab(3),
                      borderRadius: BorderRadius.circular(20),
                      child: Ink(
                        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                        decoration: BoxDecoration(
                          color: const Color(0xFFA92224),
                          borderRadius: BorderRadius.circular(20),
                          border: Border.all(color: Colors.white, width: 1.5),
                          boxShadow: const [
                            BoxShadow(
                              color: Color(0x400F172A),
                              blurRadius: 12,
                              offset: Offset(0, 4),
                            ),
                          ],
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(Icons.shopping_bag_rounded, color: Colors.white, size: 15),
                            const SizedBox(width: 5),
                            Text(
                              cartTotalAmount > 0 ? _formatCartBadgeAmount(cartTotalAmount) : '$cartTotalQty',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 12.5,
                                fontWeight: FontWeight.w900,
                                height: 1.0,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            Center(
              heightFactor: 1.0,
              child: SizedBox(
                width: dockWidth,
                height: 82,
                child: Stack(
                  clipBehavior: Clip.none,
                  alignment: Alignment.bottomCenter,
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(34),
                      child: BackdropFilter(
                        filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
                        child: Container(
                          height: 76,
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                          decoration: BoxDecoration(
                            color: Colors.white.withOpacity(0.92),
                            borderRadius: BorderRadius.circular(34),
                            border: Border.all(
                              color: Colors.white.withOpacity(0.9),
                              width: 1.4,
                            ),
                            boxShadow: const [
                              BoxShadow(
                                color: Color(0x240F172A),
                                blurRadius: 28,
                                offset: Offset(0, 10),
                              ),
                            ],
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.center,
                            children: [
                              sideTab(
                                  idx: 0, icon: Icons.home_outlined, activeIcon: Icons.home_rounded, label: 'الرئيسية'),
                              sideTab(
                                  idx: 1,
                                  icon: Icons.category_outlined,
                                  activeIcon: Icons.category_rounded,
                                  label: 'الأقسام'),
                              const Expanded(child: SizedBox()),
                              sideTab(
                                idx: 3,
                                icon: Icons.shopping_cart_outlined,
                                activeIcon: Icons.shopping_cart_rounded,
                                label: 'السلة',
                                badge: cartTotalQty,
                              ),
                              sideTab(
                                  idx: 4,
                                  icon: Icons.person_outline_rounded,
                                  activeIcon: Icons.person_rounded,
                                  label: 'حسابي'),
                            ],
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      bottom: 12,
                      child: GestureDetector(
                        onTap: _openSmartAssistant,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: 56,
                              height: 56,
                              decoration: BoxDecoration(
                                gradient: const LinearGradient(
                                  begin: Alignment.topRight,
                                  end: Alignment.bottomLeft,
                                  colors: [Color(0xFFA92224), Color(0xFF86191B), Color(0xFFF5A623)],
                                ),
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: Colors.white,
                                  width: 3.5,
                                ),
                                boxShadow: const [
                                  BoxShadow(
                                    color: Color(0x47A92224),
                                    blurRadius: 16,
                                    offset: Offset(0, 6),
                                  ),
                                ],
                              ),
                              child: const Icon(Icons.auto_awesome_rounded, color: Colors.white, size: 26),
                            ),
                            const SizedBox(height: 2),
                            const Text(
                              'المساعد',
                              style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w900,
                                color: Color(0xFFA92224),
                              ),
                            ),
                          ],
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
    );
  }
}
