import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../core/api_client.dart';
import '../core/config.dart';
import '../core/push_notification_service.dart';
import '../core/ws_backoff.dart';
import '../widgets/merchant_terms_dialog.dart';
import '../core/urgent_overlay.dart';
import '../widgets/urgent_order_alert.dart';
import 'merchant_finance_screen.dart';
import 'merchant_invoice_screen.dart';
import 'merchant_order_chat_screen.dart';
import 'merchant_product_tools.dart';
import '../core/safe_camera_picker.dart';

class MerchantHomeScreen extends StatefulWidget {
  final MerchantApiClient api;
  final Map<String, dynamic> merchant;
  final VoidCallback onLogout;
  final void Function(Map<String, dynamic> updatedMerchant) onMerchantUpdated;

  const MerchantHomeScreen({
    super.key,
    required this.api,
    required this.merchant,
    required this.onLogout,
    required this.onMerchantUpdated,
  });

  @override
  State<MerchantHomeScreen> createState() => _MerchantHomeScreenState();
}

class _MerchantHomeScreenState extends State<MerchantHomeScreen> with WidgetsBindingObserver {
  int _tabIndex = 0;
  String _orderFilter = 'all';
  bool _loadingOrders = false;
  bool _pendingOrdersRefresh = false;
  DateTime? _loadingOrdersStartedAt;
  int _ordersReqSeq = 0;
  bool _loadingProducts = false;
  bool _loadingRequests = false;
  String? _busyOrderId;
  String _adminWhatsappNumber = '';
  String _productSearch = '';
  String _productViewMode = 'all'; // all | unavailable
  int _productsPage = 1;
  int _productsTotalPages = 1;
  int _productsTotal = 0;
  int _totalAllProducts = 0;
  int _totalOfferProducts = 0;
  int _totalNoImageProducts = 0;
  int _totalUnavailableProducts = 0;
  Timer? _productSearchDebounce;

  List<Map<String, dynamic>> _orders = [];
  List<Map<String, dynamic>> _products = [];
  List<Map<String, dynamic>> _categories = [];
  List<Map<String, dynamic>> _approvalRequests = [];
  List<Map<String, dynamic>> _notifications = [];
  List<Map<String, dynamic>> _menuItems = [];
  List<Map<String, dynamic>> _staffMembers = [];
  bool _loadingMenu = false;
  bool _loadingStaff = false;
  bool _loadingDedicatedCaptains = false;
  bool _dedicatedCaptainsOnly = false;
  List<String> _dedicatedCaptainIds = [];
  List<Map<String, dynamic>> _dedicatedCaptainsCatalog = [];
  final Set<String> _knownOrderIds = {};
  final Map<String, TextEditingController> _quoteControllers = {};

  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();
  Timer? _pollTimer;
  Timer? _bannerTimer;
  bool _disposed = false;

  String? _bannerTitle;
  String? _bannerBody;
  String? _highlightOrderId;
  bool _soundEnabled = true;
  bool _vibrationEnabled = true;

  String get _merchantId => widget.merchant['id']?.toString() ?? '';
  String get _businessName => widget.merchant['business_name_ar']?.toString() ?? 'متجري';
  String get _activityCategory {
    final explicit = (widget.merchant['activity_category'] ?? '').toString().trim().toLowerCase();
    if (explicit == 'store' || explicit == 'restaurant_cafe' || explicit == 'pharmacy' || explicit == 'other') {
      return explicit;
    }
    final mt = (widget.merchant['merchant_type'] ?? '').toString().trim().toLowerCase();
    if (mt == 'pharmacy') return 'pharmacy';
    if (mt == 'restaurant' || mt == 'cafe' || mt == 'fish_grill' || mt == 'fast_food' || mt == 'restaurant_cafe') {
      return 'restaurant_cafe';
    }
    if (mt == 'other') return 'other';
    return 'store';
  }
  bool get _isPharmacy => _activityCategory == 'pharmacy';
  bool get _isRestaurantOrCafe => _activityCategory == 'restaurant_cafe';
  bool get _canManageDedicatedCaptains {
    return widget.merchant['can_manage_dedicated_captains'] != false;
  }
  String get _activitySubtitle {
    if (_isRestaurantOrCafe) return 'بوابة المطعم والكافيه · قائمة الطعام والطلبات';
    if (_isPharmacy) return 'بوابة الصيدلية المعتمدة · الروشتات والتراخيص';
    if (_activityCategory == 'other') return 'بوابة النشاط التجاري · اطلبها للتجار';
    return 'بوابة المتجر والسوبر ماركت · المنتجات والأسعار';
  }
  int get _unreadCount => _notifications.where((n) => n['is_read'] != true && n['is_read'] != 1).length;

  static const Map<String, String> _statusAr = {
    'awaiting_quote': 'بانتظار التسعير',
    'awaiting_quote_approval': 'بانتظار موافقة الزبون على التسعيرة',
    'pending_merchant': 'طلب جديد',
    'preparing': 'قيد التجهيز',
    'ready_for_pickup': 'الطلب جاهز للاستلام',
    'on_the_way': 'مع الطيار في الطريق',
    'delivered': 'تم التسليم',
    'cancelled': 'ملغى / مرفوض',
  };

  void _startPollingTimer() {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (!_disposed) {
        _refreshOrders();
        _refreshNotifications();
      }
    });
  }

  void _stopPollingTimer() {
    _pollTimer?.cancel();
    _pollTimer = null;
  }

  void _closeWs() {
    _wsBackoff.cancelPending();
    _wsSub?.cancel();
    _wsSub = null;
    try {
      _wsChannel?.sink.close();
    } catch (_) {}
    _wsChannel = null;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _initPushCallbacks();
    _refreshOrders(initial: true);
    _refreshNotifications(isInitial: true);
    _refreshProducts(page: 1);
    _loadCategories();
    _refreshApprovalRequests();
    if (_isRestaurantOrCafe) {
      _refreshMenuItems();
    }
    _refreshStaffMembers();
    if (_canManageDedicatedCaptains) {
      _dedicatedCaptainsOnly = widget.merchant['dedicated_captains_only'] == true ||
          widget.merchant['dedicated_captains_only'] == 1;
      final initialIds = widget.merchant['dedicated_captain_ids'];
      if (initialIds is List) {
        _dedicatedCaptainIds = initialIds.map((e) => e.toString()).where((e) => e.isNotEmpty).toList();
      }
      _refreshDedicatedCaptains();
    }
    _syncMerchantProfileFromServer();
    _loadAdminWhatsappNumber();
    _connectWs();
    _startPollingTimer();
  }

  Future<void> _loadAdminWhatsappNumber() async {
    try {
      final cfg = await widget.api.fetchPaymentSettings();
      final resolved = (cfg['effective_admin_whatsapp_number'] ??
              cfg['admin_whatsapp_number'] ??
              cfg['vodafone_cash_number'] ??
              '')
          .toString()
          .trim();
      if (mounted && resolved.isNotEmpty) {
        setState(() => _adminWhatsappNumber = resolved);
      }
    } catch (_) {
      // ignore transient network errors
    }
  }

  String _formatEgyptWhatsappPhone(String raw) {
    final digits = raw.replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.isEmpty) return '';
    if (digits.startsWith('0020') && digits.length >= 14) return digits.substring(2);
    if (digits.startsWith('20') && digits.length >= 12) return digits;
    if (digits.startsWith('0') && digits.length == 11) return '2$digits';
    if (digits.startsWith('1') && digits.length == 10) return '20$digits';
    return digits;
  }

  Future<void> _openAdminTransferVerifyWhatsapp({
    required String orderNumber,
    required String customerName,
    required String methodLabel,
    required double totalAmount,
    required double mySubtotal,
  }) async {
    var rawPhone = _adminWhatsappNumber.trim();
    if (rawPhone.isEmpty) {
      await _loadAdminWhatsappNumber();
      rawPhone = _adminWhatsappNumber.trim();
    }
    final formatted = _formatEgyptWhatsappPhone(rawPhone);
    if (formatted.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('لم يتم تسجيل رقم واتساب الإدارة بعد في إعدادات الدفع بلوحة الإدارة.'),
          ),
        );
      }
      return;
    }
    final cleanOrderNum = orderNumber.replaceFirst(RegExp(r'^#'), '');
    final merchantName = (widget.merchant['business_name_ar'] ?? 'المتجر').toString().trim();
    final safeCustomer = customerName.trim().isNotEmpty ? customerName.trim() : 'العميل';
    final subtotalNote = (mySubtotal > 0 && mySubtotal != totalAmount)
        ? ' (أصناف متجرنا: ${mySubtotal.toStringAsFixed(0)} ج.م)'
        : '';
    final message =
        'السلام عليكم ورحمة الله وبركاته 👋\n'
        'مع حضرتك متجر: $merchantName\n\n'
        'استفسار وتأكيد تحويل للطلب رقم #$cleanOrderNum\n'
        'العميل: $safeCustomer\n'
        'طريقة الدفع: $methodLabel\n'
        'إجمالي الطلب: ${totalAmount.toStringAsFixed(0)} ج.م$subtotalNote\n\n'
        'برجاء تأكيد هل التحويل ده صحيح ووصل لحساب المنصة فعلاً ولا لأ قبل ما نبدأ تجهيز الطلب؟\n'
        'شكرًا لحضراتكم 🙏';
    final uri = Uri.parse('https://wa.me/$formatted?text=${Uri.encodeComponent(message)}');
    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تعذر فتح تطبيق واتساب على هذا الجهاز.')),
      );
    }
  }

  bool _isMerchantOpenFlag(Map<String, dynamic> m) {
    final raw = m.containsKey('is_open_now') ? m['is_open_now'] : m['is_open'];
    return raw == true || raw == 1 || raw == '1' || raw == 'true';
  }

  Future<void> _syncMerchantProfileFromServer() async {
    if (_merchantId.isEmpty) return;
    try {
      final profile = await widget.api.fetchWorkspaceProfile();
      final freshMer = profile['merchant'];
      if (freshMer is Map && mounted) {
        final merged = Map<String, dynamic>.from(widget.merchant)..addAll(Map<String, dynamic>.from(freshMer));
        final openFlag = _isMerchantOpenFlag(merged);
        merged['is_open_now'] = openFlag;
        merged['is_open'] = openFlag;
        widget.onMerchantUpdated(merged);
        final rawIds = merged['dedicated_captain_ids'];
        if (mounted) {
          setState(() {
            _dedicatedCaptainsOnly =
                merged['dedicated_captains_only'] == true || merged['dedicated_captains_only'] == 1;
            if (rawIds is List) {
              _dedicatedCaptainIds = rawIds.map((e) => e.toString()).where((e) => e.isNotEmpty).toList();
            }
          });
        }
        if (_canManageDedicatedCaptains) {
          unawaited(_refreshDedicatedCaptains());
        }
      }
    } catch (_) {
      // ignore transient network errors
    }
  }

  Future<void> _refreshDedicatedCaptains() async {
    if (_merchantId.isEmpty || !_canManageDedicatedCaptains) return;
    if (mounted) setState(() => _loadingDedicatedCaptains = true);
    try {
      final data = await widget.api.fetchDedicatedCaptains();
      if (!mounted) return;
      final idsRaw = data['dedicated_captain_ids'];
      final capsRaw = data['captains'];
      final catalog = capsRaw is List
          ? capsRaw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
          : <Map<String, dynamic>>[];
      final validCapIds = catalog
          .map((c) => (c['id'] ?? '').toString())
          .where((id) => id.isNotEmpty)
          .toSet();
      final cleanIds = idsRaw is List
          ? idsRaw
              .map((e) => e.toString())
              .where((e) => e.isNotEmpty && validCapIds.contains(e))
              .toList()
          : <String>[];
      setState(() {
        _dedicatedCaptainsOnly = data['dedicated_captains_only'] == true || data['dedicated_captains_only'] == 1;
        _dedicatedCaptainsCatalog = catalog;
        _dedicatedCaptainIds = cleanIds;
      });
    } catch (_) {
      // ignore transient errors or non-eligible accounts
    } finally {
      if (mounted) setState(() => _loadingDedicatedCaptains = false);
    }
  }

  Future<void> _refreshMenuItems() async {
    if (_merchantId.isEmpty) return;
    if (mounted) setState(() => _loadingMenu = true);
    try {
      final list = await widget.api.fetchMenuItems();
      if (mounted) setState(() => _menuItems = list);
    } catch (_) {
      // ignore transient errors
    } finally {
      if (mounted) setState(() => _loadingMenu = false);
    }
  }

  Future<void> _refreshStaffMembers() async {
    if (_merchantId.isEmpty) return;
    if (mounted) setState(() => _loadingStaff = true);
    try {
      final list = await widget.api.fetchStaffMembers();
      if (mounted) setState(() => _staffMembers = list);
    } catch (_) {
      // ignore transient errors
    } finally {
      if (mounted) setState(() => _loadingStaff = false);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached ||
        state == AppLifecycleState.hidden) {
      _stopPollingTimer();
      _closeWs();
      return;
    }
    if (state == AppLifecycleState.resumed) {
      unawaited(MerchantPushNotificationService.instance.checkUrgentOverlayOpen());
      widget.api.resetConnectionPool();
      if (mounted) {
        setState(() {
          _loadingOrders = false;
          _loadingProducts = false;
          _loadingRequests = false;
          _loadingOrdersStartedAt = null;
        });
      }
      _startPollingTimer();
      unawaited(
        widget.api.reloadTokensFromStorage().then((_) {
          if (_disposed || !mounted) return;
          _connectWs();
          _refreshOrders(force: true);
          _refreshNotifications();
          _syncMerchantProfileFromServer();
          if (_products.isEmpty) {
            _refreshProducts(page: 1);
          }
        }),
      );
    }
  }

  @override
  void dispose() {
    _disposed = true;
    WidgetsBinding.instance.removeObserver(this);
    _stopPollingTimer();
    _bannerTimer?.cancel();
    _productSearchDebounce?.cancel();
    _wsBackoff.dispose();
    _closeWs();
    for (final c in _quoteControllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _initPushCallbacks() async {
    final push = MerchantPushNotificationService.instance;
    await push.init(
      onTap: (payload) {
        if (!mounted) return;
        final urgent = UrgentOrderAlertData.tryParse(payload);
        if (urgent != null && payload['overlay_opened']?.toString() == '1') {
          // Already swiped on the floating window: open the order directly.
          setState(() {
            _highlightOrderId = urgent.orderId.isNotEmpty ? urgent.orderId : null;
            _tabIndex = 0;
            _orderFilter = 'all';
          });
        } else if (urgent != null) {
          // Floating window only; no in-app urgent screen.
          tryShowUrgentOverlay(
            urgent: urgent,
            appPackage: 'com.otlobha.otlobha_merchant',
            roleLabel: 'طلب جديد لمتجرك',
          );
        } else if ((payload['deep_link'] ?? '').toString().toLowerCase() == 'finance') {
          // Settlement notification: open «حساباتي» (already refreshed
          // by the finance event, no periodic polling).
          setState(() => _tabIndex = 3);
        } else {
          setState(() {
            _tabIndex = 0;
            _orderFilter = 'active';
          });
        }
        _refreshOrders();
        _refreshNotifications();
      },
      onForeground: (title, body, data) {
        if (!mounted) return;
        final urgent = UrgentOrderAlertData.tryParse(data, title: title, body: body);
        if (urgent != null) {
          tryShowUrgentOverlay(
            urgent: urgent,
            appPackage: 'com.otlobha.otlobha_merchant',
            roleLabel: 'طلب جديد لمتجرك',
          );
        } else {
          _showInAppBanner(title, body);
        }
        _refreshOrders();
        _refreshNotifications();
      },
    );
    if (mounted) {
      setState(() {
        _soundEnabled = push.soundEnabled;
        _vibrationEnabled = push.vibrationEnabled;
      });
    }
    if (_merchantId.isNotEmpty) {
      await push.syncTokenWithBackend(widget.api, _merchantId);
    }
  }

  void _showInAppBanner(String title, String body) {
    if (!mounted) return;
    if (_vibrationEnabled) {
      HapticFeedback.heavyImpact();
    }
    if (_soundEnabled) {
      SystemSound.play(SystemSoundType.alert);
    }
    _bannerTimer?.cancel();
    setState(() {
      _bannerTitle = title;
      _bannerBody = body;
    });
    _bannerTimer = Timer(const Duration(seconds: 8), () {
      if (mounted) {
        setState(() {
          _bannerTitle = null;
          _bannerBody = null;
        });
      }
    });
  }

  Future<void> _refreshNotifications({bool isInitial = false}) async {
    if (_merchantId.isEmpty) return;
    try {
      final list = await widget.api.fetchNotifications();
      if (!mounted) return;
      setState(() {
        _notifications = list;
      });
      await MerchantPushNotificationService.instance.syncUnreadNotificationsToStatusBar(
        list,
        isInitialLoad: isInitial,
      );
    } catch (_) {
      // ignore transient network errors
    }
  }

  Future<void> _showNewOrderNotification(String orderNumber, {double? subtotal, int? itemsCount, String? orderId}) async {
    final title = 'طلب جديد لمتجرك #$orderNumber';
    final body = (itemsCount != null && itemsCount > 0 && subtotal != null)
        ? 'وصلك طلب جديد ($itemsCount صنف) بقيمة ${subtotal.toStringAsFixed(subtotal.truncateToDouble() == subtotal ? 0 : 2)} ج.م — افتح لتجهيزه الآن.'
        : 'وصلك طلب جديد #$orderNumber — افتح التطبيق لتجهيز أصناف متجرك الآن.';
    final urgent = UrgentOrderAlertData.tryParse(
      {
        'deep_link': 'order',
        'order_id': orderId ?? '',
        'order_number': orderNumber,
        'urgent_order': '1',
      },
      title: title,
      body: body,
    );
    if (urgent != null && mounted) {
      tryShowUrgentOverlay(
        urgent: urgent,
        appPackage: 'com.otlobha.otlobha_merchant',
        roleLabel: 'طلب جديد لمتجرك',
      );
    } else {
      _showInAppBanner(title, body);
    }
    await MerchantPushNotificationService.instance.showSystemNotification(
      title: title,
      body: body,
      channelId: MerchantPushChannels.urgent,
      payload: {
        'deep_link': 'order',
        'order_id': orderId ?? '',
        'order_number': orderNumber,
        'urgent_order': '1',
      },
      dedupeKey: 'local_order_$orderNumber',
      urgent: true,
    );
  }

  Future<void> _connectWs() async {
    if (_disposed || _merchantId.isEmpty) return;
    if (!_wsBackoff.beginConnect()) return;
    _wsSub?.cancel();
    _wsSub = null;
    try {
      _wsChannel?.sink.close();
    } catch (_) {}
    _wsChannel = null;
    try {
      final hasAuth = await widget.api.ensureFreshAccessToken();
      if (_disposed || !hasAuth) {
        _scheduleWsReconnect();
        return;
      }
      final wsUrl = MerchantAppConfig.wsUrlForMerchant(_merchantId, widget.api.accessToken);
      _wsChannel = IOWebSocketChannel.connect(
        Uri.parse(wsUrl),
        headers: widget.api.wsHeaders,
      );
      _wsSub = _wsChannel!.stream.listen(
        (raw) {
          if (_disposed) return;
          _wsBackoff.onConnected();
          try {
            if (raw is String && raw.trim().startsWith('{')) {
              final data = jsonDecode(raw);
              if (data is Map) {
                final type = (data['type'] ?? '').toString();
                if (type == 'notification:new' && data['notification'] is Map) {
                  final n = Map<String, dynamic>.from(data['notification'] as Map);
                  final title = (n['title_ar'] ?? 'إشعار جديد لمتجرك').toString().trim();
                  final body = (n['body_ar'] ?? '').toString().trim();
                  final nId = (n['id'] ?? '').toString().trim();
                  if (title.isNotEmpty) {
                    final urgent = UrgentOrderAlertData.tryParse(n, title: title, body: body);
                    if (urgent != null) {
                      tryShowUrgentOverlay(
                        urgent: urgent,
                        appPackage: 'com.otlobha.otlobha_merchant',
                        roleLabel: 'طلب جديد لمتجرك',
                      );
                    } else {
                      _showInAppBanner(title, body);
                      MerchantPushNotificationService.instance.showSystemNotification(
                        title: title,
                        body: body,
                        channelId: (n['channel_id'] ?? MerchantPushChannels.dispatch).toString(),
                        payload: n,
                        dedupeKey: nId.isNotEmpty ? nId : '${title}_$body',
                      );
                    }
                  }
                  _refreshNotifications();
                  _refreshOrders(force: true);
                  return;
                }
                if (type == 'order:created' || type == 'order:status' || type == 'order:assigned') {
                  if (type == 'order:created') {
                    HapticFeedback.heavyImpact();
                    SystemSound.play(SystemSoundType.alert);
                  }
                  _refreshOrders(force: true);
                  _refreshNotifications();
                  return;
                }
              }
            }
          } catch (_) {}
          _refreshOrders(force: true);
        },
        onError: (_) => _scheduleWsReconnect(),
        onDone: () => _scheduleWsReconnect(),
      );
    } catch (_) {
      _scheduleWsReconnect();
    }
  }

  void _scheduleWsReconnect() {
    if (_disposed) return;
    _wsBackoff.scheduleReconnect(_connectWs);
  }

  void _snack(String message, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message, style: const TextStyle(fontWeight: FontWeight.w600)),
        backgroundColor: isError ? const Color(0xFFBE123C) : MerchantAppConfig.brandTeal,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  /// Extracts ONLY this merchant's items, subtotal, and section status.
  Map<String, dynamic> _extractMerchantOrderView(Map<String, dynamic> order) {
    final sectionsRaw = order['store_sections'];
    Map<String, dynamic>? mySection;
    var sectionCount = 0;
    if (sectionsRaw is List) {
      sectionCount = sectionsRaw.length;
      for (final s in sectionsRaw) {
        if (s is Map && s['merchant_id']?.toString() == _merchantId) {
          mySection = Map<String, dynamic>.from(s);
          break;
        }
      }
    }

    final rawItemsList = mySection != null
        ? (mySection['items'] is List ? mySection['items'] as List : const [])
        : (order['items'] is List ? order['items'] as List : const []);

    final myItems = <Map<String, dynamic>>[];
    for (final raw in rawItemsList) {
      if (raw is! Map) continue;
      final item = Map<String, dynamic>.from(raw);
      final itemMerchantId = item['merchant_id']?.toString();
      if (mySection == null && itemMerchantId != null && itemMerchantId.isNotEmpty && itemMerchantId != _merchantId) {
        continue;
      }
      myItems.add(item);
    }

    double acceptedSum = 0;
    for (final it in myItems) {
      if (it['status']?.toString() != 'rejected') {
        acceptedSum += (num.tryParse(it['total_price']?.toString() ?? '0') ?? 0).toDouble();
      }
    }

    final mySubtotal = myItems.isNotEmpty
        ? double.parse(acceptedSum.toStringAsFixed(2))
        : (num.tryParse((mySection?['subtotal'] ?? order['subtotal'] ?? 0).toString()) ?? 0).toDouble();

    final parentStatus = order['status']?.toString() ?? 'pending_merchant';
    final orderClosed = parentStatus == 'delivered' || parentStatus == 'cancelled';
    final myStatus = mySection != null
        ? (orderClosed ? parentStatus : (mySection['prep_status']?.toString() ?? parentStatus))
        : ((order['my_section_status'] != null && !orderClosed)
            ? order['my_section_status'].toString()
            : parentStatus);

    final isMultiStore = (order['is_multi_store'] == true) || sectionCount > 1;

    return {
      'myItems': myItems,
      'mySubtotal': mySubtotal,
      'myStatus': myStatus,
      'myFreeText': mySection != null ? mySection['free_order_text'] : order['free_order_text'],
      'myRejectionReason': mySection?['rejection_reason'] ?? order['rejection_reason'],
      'mySubNote': mySection?['substitution_note'] ?? order['substitution_note'],
      'isMultiStore': isMultiStore,
      'prescriptionImageUrl':
          (mySection?['prescription_image_url'] ?? order['prescription_image_url'] ?? '').toString(),
    };
  }

  Future<void> _refreshOrders({bool initial = false, bool force = false}) async {
    if (_merchantId.isEmpty) return;
    final staleLock = _loadingOrders &&
        _loadingOrdersStartedAt != null &&
        DateTime.now().difference(_loadingOrdersStartedAt!).inSeconds >= 12;
    if (_loadingOrders && !force && !staleLock) {
      _pendingOrdersRefresh = true;
      return;
    }

    _pendingOrdersRefresh = false;
    final seq = ++_ordersReqSeq;
    _loadingOrdersStartedAt = DateTime.now();
    setState(() => _loadingOrders = true);
    try {
      final list = await widget.api
          .fetchStoreOrders(_merchantId)
          .timeout(const Duration(seconds: 20));
      if (!mounted || seq != _ordersReqSeq) return;
      if (!initial && _knownOrderIds.isNotEmpty) {
        for (final ord in list) {
          final oid = ord['id']?.toString() ?? '';
          if (oid.isNotEmpty && !_knownOrderIds.contains(oid)) {
            final view = _extractMerchantOrderView(ord);
            if (['pending_merchant', 'awaiting_quote', 'awaiting_quote_approval', 'preparing'].contains(view['myStatus'])) {
              final myItems = view['myItems'] as List<Map<String, dynamic>>;
              final mySubtotal = (view['mySubtotal'] as num?)?.toDouble();
              _showNewOrderNotification(
                ord['order_number']?.toString() ?? oid,
                subtotal: mySubtotal,
                itemsCount: myItems.length,
                orderId: oid,
              );
            }
          }
        }
      }
      _knownOrderIds
        ..clear()
        ..addAll(list.map((e) => e['id']?.toString() ?? '').where((e) => e.isNotEmpty));
      setState(() {
        _orders = list;
      });
    } catch (e) {
      if (initial && seq == _ordersReqSeq) _snack(e.toString(), isError: true);
    } finally {
      if (mounted && seq == _ordersReqSeq) {
        _loadingOrdersStartedAt = null;
        setState(() => _loadingOrders = false);
        if (_pendingOrdersRefresh && !_disposed) {
          _pendingOrdersRefresh = false;
          unawaited(_refreshOrders(force: true));
        }
      }
    }
  }

  Future<void> _loadCategories() async {
    try {
      final cats = await widget.api.fetchCategories();
      if (mounted) setState(() => _categories = cats);
    } catch (_) {
      // ignore transient error
    }
  }

  Future<void> _refreshProducts({int? page}) async {
    if (_merchantId.isEmpty) return;
    final targetPage = page ?? _productsPage;
    setState(() => _loadingProducts = true);
    try {
      final res = await widget.api.fetchStoreProductsPage(
        merchantId: _merchantId,
        page: targetPage,
        limit: 25,
        query: _productSearch.trim(),
        availability: _productViewMode == 'unavailable' ? 'unavailable' : 'all',
      );
      if (mounted) {
        setState(() {
          _products = res.items;
          _productsPage = res.page;
          _productsTotalPages = res.totalPages;
          _productsTotal = res.total;
          _totalAllProducts = res.totalAll;
          _totalOfferProducts = res.totalOffers;
          _totalNoImageProducts = res.totalNoImage;
          _totalUnavailableProducts = res.totalUnavailable;
        });
      }
    } catch (_) {
      // ignore transient error
    } finally {
      if (mounted) setState(() => _loadingProducts = false);
    }
  }

  Future<void> _refreshApprovalRequests() async {
    if (_loadingRequests || _merchantId.isEmpty) return;
    setState(() => _loadingRequests = true);
    try {
      final list = await widget.api.fetchApprovalRequests(_merchantId);
      if (mounted) setState(() => _approvalRequests = list);
    } catch (_) {
      // ignore transient error
    } finally {
      if (mounted) setState(() => _loadingRequests = false);
    }
  }

  Future<void> _handleMarkReady(Map<String, dynamic> order, Map<String, dynamic> view) async {
    final orderId = order['id']?.toString() ?? '';
    final myStatus = view['myStatus']?.toString() ?? '';
    if (orderId.isEmpty || ['ready_for_pickup', 'on_the_way', 'delivered', 'cancelled'].contains(myStatus)) {
      return;
    }
    final myItems = view['myItems'] as List<Map<String, dynamic>>;
    final isFreeWithoutItems = myItems.isEmpty;
    double? quoteVal;
    if (isFreeWithoutItems) {
      final ctrl = _quoteControllers[orderId];
      if (ctrl != null && ctrl.text.trim().isNotEmpty) {
        quoteVal = double.tryParse(ctrl.text.trim());
      } else {
        quoteVal = (view['mySubtotal'] as num?)?.toDouble();
      }
    }

    final isQuoteStage = myStatus == 'awaiting_quote' || myStatus == 'awaiting_quote_approval';
    if (isQuoteStage && (quoteVal == null || quoteVal <= 0)) {
      _snack('اكتب قيمة التسعيرة الأول قبل ما تبعتها للزبون', isError: true);
      return;
    }
    setState(() => _busyOrderId = orderId);
    try {
      final res = await widget.api.markOrderReady(
        orderId: orderId,
        merchantId: _merchantId,
        isFreeOrRxWithoutItems: isFreeWithoutItems,
        quoteSubtotal: quoteVal,
        isPharmacy: _isPharmacy,
        action: isQuoteStage ? 'quote' : 'ready',
      );
      await _refreshOrders();
      if (isQuoteStage) {
        _snack('اتبعتت التسعيرة للزبون ✓ مستنيين يوافق أو يرفض، وتقدر تكلمه في الشات');
      } else {
        final cap = res['assigned_captain']?.toString();
        _snack(
          cap != null && cap.isNotEmpty
              ? 'تم تأكيد جاهزية طلب متجرك وإسناده للطيار: $cap ✓'
              : 'تم تأكيد جاهزية طلب متجرك ✓',
        );
      }
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busyOrderId = null);
    }
  }

  Future<void> _showRejectItemDialog(Map<String, dynamic> order, Map<String, dynamic> item) async {
    final reasonCtrl = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('رفض الصنف: ${item['name_ar']}'),
        content: TextField(
          controller: reasonCtrl,
          decoration: const InputDecoration(
            labelText: 'سبب رفض الصنف (إلزامي)',
            hintText: 'مثال: نفاد الكمية من المتجر',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: const Color(0xFFBE123C)),
            onPressed: () {
              if (reasonCtrl.text.trim().isEmpty) return;
              Navigator.pop(ctx, true);
            },
            child: const Text('تأكيد رفض الصنف'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;
    final orderId = order['id']?.toString() ?? '';
    setState(() => _busyOrderId = orderId);
    try {
      await widget.api.rejectItems(
        orderId: orderId,
        merchantId: _merchantId,
        rejectedItems: [
          {'item_id': item['id'].toString(), 'reason': reasonCtrl.text.trim()},
        ],
      );
      await _refreshOrders();
      _snack('تم رفض الصنف وتحديث قيمة أصناف متجرك');
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busyOrderId = null);
    }
  }

  Future<void> _showRejectInvoiceDialog(Map<String, dynamic> order) async {
    final reasonCtrl = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('رفض طلب متجرك #${order['order_number']}'),
        content: TextField(
          controller: reasonCtrl,
          maxLines: 3,
          decoration: const InputDecoration(
            labelText: 'سبب الرفض (إلزامي)',
            hintText: 'مثال: جميع الأصناف غير متوفرة حاليًا',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: const Color(0xFFBE123C)),
            onPressed: () {
              if (reasonCtrl.text.trim().isEmpty) return;
              Navigator.pop(ctx, true);
            },
            child: const Text('تأكيد الرفض'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;
    final orderId = order['id']?.toString() ?? '';
    setState(() => _busyOrderId = orderId);
    try {
      await widget.api.rejectInvoice(
        orderId: orderId,
        merchantId: _merchantId,
        reason: reasonCtrl.text.trim(),
      );
      await _refreshOrders();
      _snack('تم رفض طلب متجرك وإشعار العميل');
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busyOrderId = null);
    }
  }

  Future<void> _openExternalUrl(String url) async {
    final uri = Uri.tryParse(url);
    if (uri != null && await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    }
  }

  void _showPrescriptionImage(String rawUrl) {
    // Prescription photos arrive as data:image/...;base64,... from the
    // customer app — Image.network cannot load those, decode to memory.
    final rxBytes = _tryDecodePaymentDataUrl(rawUrl);
    final url = MerchantApiClient.resolveMediaUrl(rawUrl);
    if (rxBytes == null && url.isEmpty) {
      _snack('صورة الروشتة مش موجودة على الطلب ده', isError: true);
      return;
    }
    showDialog<void>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: Dialog(
          insetPadding: const EdgeInsets.all(14),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 14, 8, 6),
                child: Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'صورة الروشتة المرفقة',
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.close),
                      onPressed: () => Navigator.pop(ctx),
                    ),
                  ],
                ),
              ),
              Flexible(
                child: InteractiveViewer(
                  minScale: 0.8,
                  maxScale: 5,
                  child: rxBytes != null
                      ? Image.memory(
                          rxBytes,
                          fit: BoxFit.contain,
                          errorBuilder: (_, __, ___) => const Padding(
                            padding: EdgeInsets.all(32),
                            child: Text(
                              'الصورة ما اتحملتش، جرّب تاني أو افتح الطلب من جديد.',
                              textAlign: TextAlign.center,
                              style: TextStyle(fontWeight: FontWeight.w700),
                            ),
                          ),
                        )
                      : Image.network(
                          url,
                          fit: BoxFit.contain,
                          loadingBuilder: (_, child, progress) => progress == null
                              ? child
                              : const Padding(
                                  padding: EdgeInsets.all(40),
                                  child: CircularProgressIndicator(),
                                ),
                          errorBuilder: (_, __, ___) => const Padding(
                            padding: EdgeInsets.all(32),
                            child: Text(
                              'الصورة ما اتحملتش، جرّب تاني أو افتح الطلب من جديد.',
                              textAlign: TextAlign.center,
                              style: TextStyle(fontWeight: FontWeight.w700),
                            ),
                          ),
                        ),
                ),
              ),
              const Padding(
                padding: EdgeInsets.fromLTRB(16, 8, 16, 16),
                child: Text(
                  'كبّر الصورة بصوابعك عشان تقرأ الروشتة كويس.',
                  style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildOrdersTab() {
    final activeCount = _orders.where((o) {
      final st = _extractMerchantOrderView(o)['myStatus'];
      return ['awaiting_quote', 'awaiting_quote_approval', 'pending_merchant', 'preparing'].contains(st);
    }).length;
    final readyCount = _orders.where((o) {
      final st = _extractMerchantOrderView(o)['myStatus'];
      return ['ready_for_pickup', 'on_the_way'].contains(st);
    }).length;

    final filtered = _orders.where((o) {
      final st = _extractMerchantOrderView(o)['myStatus']?.toString() ?? '';
      if (_orderFilter == 'active') return ['awaiting_quote', 'awaiting_quote_approval', 'pending_merchant', 'preparing'].contains(st);
      if (_orderFilter == 'ready') return ['ready_for_pickup', 'on_the_way'].contains(st);
      if (_orderFilter == 'delivered') return st == 'delivered';
      if (_orderFilter == 'cancelled') return st == 'cancelled';
      return true;
    }).toList();
    if (_highlightOrderId != null && _highlightOrderId!.isNotEmpty) {
      filtered.sort((a, b) {
        final aHit = a['id']?.toString() == _highlightOrderId ? 0 : 1;
        final bHit = b['id']?.toString() == _highlightOrderId ? 0 : 1;
        return aHit.compareTo(bHit);
      });
    }

    return RefreshIndicator(
      onRefresh: () => _refreshOrders(),
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                _filterChip('all', 'الكل (${_orders.length})'),
                const SizedBox(width: 8),
                _filterChip('active', 'قيد التجهيز ($activeCount)'),
                const SizedBox(width: 8),
                _filterChip('ready', 'جاهز ($readyCount)'),
                const SizedBox(width: 8),
                _filterChip('delivered', 'مكتمل'),
                const SizedBox(width: 8),
                _filterChip('cancelled', 'مرفوض'),
              ],
            ),
          ),
          const SizedBox(height: 12),
          if (filtered.isEmpty)
            Container(
              padding: const EdgeInsets.symmetric(vertical: 48, horizontal: 24),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: const Column(
                children: [
                  Icon(Icons.receipt_long_outlined, size: 48, color: Color(0xFFCBD5E1)),
                  SizedBox(height: 10),
                  Text(
                    'لا توجد طلبات في هذا التبويب حاليًا',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                  ),
                  SizedBox(height: 4),
                  Text(
                    'ستصلك الطلبات الخاصة بمتجرك فقط هنا بشكل فوري',
                    style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
                  ),
                ],
              ),
            )
          else
            ...filtered.map(_buildOrderCard),
        ],
      ),
    );
  }

  Widget _filterChip(String id, String label) {
    final selected = _orderFilter == id;
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      selectedColor: MerchantAppConfig.brandSlate,
      labelStyle: TextStyle(
        color: selected ? Colors.white : MerchantAppConfig.brandSlate,
        fontWeight: FontWeight.w700,
        fontSize: 12,
      ),
      onSelected: (_) => setState(() => _orderFilter = id),
    );
  }

  Widget _buildOrderCard(Map<String, dynamic> order) {
    final view = _extractMerchantOrderView(order);
    final orderId = order['id']?.toString() ?? '';
    final orderNum = order['order_number']?.toString() ?? '';
    final myStatus = view['myStatus']?.toString() ?? 'pending_merchant';
    final myItems = view['myItems'] as List<Map<String, dynamic>>;
    final mySubtotal = (view['mySubtotal'] as num).toDouble();
    final isMultiStore = view['isMultiStore'] == true;
    final isClosed = myStatus == 'delivered' || myStatus == 'cancelled';
    final isReadyOrFurther = ['ready_for_pickup', 'on_the_way', 'delivered'].contains(myStatus);
    final canAct = !isClosed && !isReadyOrFurther;
    final isBusy = _busyOrderId == orderId;

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      color: Colors.white,
      elevation: 1,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: BorderSide(
          width: orderId == _highlightOrderId ? 2.4 : 1,
          color: orderId == _highlightOrderId
              ? MerchantAppConfig.brandRed
              : myStatus == 'cancelled'
              ? const Color(0xFFFECDD3)
              : isReadyOrFurther
                  ? const Color(0xFF99F6E4)
                  : const Color(0xFFE2E8F0),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      '#$orderNum',
                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: myStatus == 'cancelled'
                            ? const Color(0xFFFFE4E6)
                            : isReadyOrFurther
                                ? const Color(0xFFCCFBF1)
                                : const Color(0xFFFEF3C7),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        _statusAr[myStatus] ?? myStatus,
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: myStatus == 'cancelled'
                              ? const Color(0xFF9F1239)
                              : isReadyOrFurther
                                  ? const Color(0xFF115E59)
                                  : const Color(0xFF92400E),
                        ),
                      ),
                    ),
                    if (isMultiStore)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: const Color(0xFFEEF2FF),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: const Text(
                          'طلب مشترك (أصناف متجرك فقط)',
                          style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: Color(0xFF3730A3)),
                        ),
                      ),
                    _buildPaymentMethodBadge(order['payment_method']?.toString() ?? 'cash'),
                  ],
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    const Text('قيمة أصناف متجرك', style: TextStyle(fontSize: 10, color: Color(0xFF64748B))),
                    Text(
                      '${mySubtotal.toStringAsFixed(mySubtotal.truncateToDouble() == mySubtotal ? 0 : 2)} ج.م',
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                        color: MerchantAppConfig.brandSlate,
                      ),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: Text(
                    '${order['customer_name'] ?? ''} · ${order['zone_name'] ?? ''} — ${order['address_landmark'] ?? ''}',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF475569)),
                  ),
                ),
                if ((order['customer_phone']?.toString() ?? '').isNotEmpty)
                  IconButton(
                    icon: const Icon(Icons.call, size: 18, color: MerchantAppConfig.brandTeal),
                    tooltip: 'اتصال بالعميل',
                    onPressed: () => _openExternalUrl('tel:${order['customer_phone']}'),
                  ),
              ],
            ),
            const Divider(height: 16),
            _buildPaymentVerificationCard(order, mySubtotal),
            const SizedBox(height: 10),
            if ((view['prescriptionImageUrl']?.toString().trim().isNotEmpty ?? false) ||
                myStatus == 'awaiting_quote' ||
                myStatus == 'awaiting_quote_approval' ||
                myStatus == 'preparing') ...[
              Row(
                children: [
                  if ((view['prescriptionImageUrl']?.toString().trim().isNotEmpty ?? false))
                    Expanded(
                      child: FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: MerchantAppConfig.brandRed,
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        onPressed: () => _showPrescriptionImage(view['prescriptionImageUrl'].toString()),
                        icon: const Icon(Icons.image_outlined, size: 18),
                        label: const Text('عرض صورة الروشتة', style: TextStyle(fontWeight: FontWeight.w800)),
                      ),
                    ),
                  if ((view['prescriptionImageUrl']?.toString().trim().isNotEmpty ?? false))
                    const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: MerchantAppConfig.brandSlate,
                        side: const BorderSide(color: Color(0xFFCBD5E1)),
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      onPressed: () {
                        Navigator.of(context).push(
                          MaterialPageRoute(
                            builder: (_) => MerchantOrderChatScreen(
                              api: widget.api,
                              orderId: orderId,
                              orderNumber: orderNum,
                            ),
                          ),
                        );
                      },
                      icon: const Icon(Icons.chat_bubble_outline, size: 18),
                      label: const Text('شات الزبون', style: TextStyle(fontWeight: FontWeight.w800)),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
            ],
            if (myItems.isEmpty)
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFFF8FAFC),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  view['myFreeText']?.toString() ?? 'طلب خاص / روشتة',
                  style: const TextStyle(fontSize: 13),
                ),
              )
            else
              ...myItems.map((item) {
                final isRej = item['status']?.toString() == 'rejected';
                final itemAddons = parseMerchantAddonsList(item['addons']);
                return Container(
                  margin: const EdgeInsets.only(bottom: 6),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: isRej ? const Color(0xFFFFF1F2) : const Color(0xFFF8FAFC),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: isRej ? const Color(0xFFFECDD3) : const Color(0xFFE2E8F0)),
                  ),
                  child: Row(
                    children: [
                      _merchantItemThumb(item['image_url']),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${item['name_ar']}  × ${item['quantity']}',
                              style: TextStyle(
                                fontWeight: FontWeight.w700,
                                fontSize: 13,
                                decoration: isRej ? TextDecoration.lineThrough : null,
                                color: isRej ? const Color(0xFF9F1239) : MerchantAppConfig.brandSlate,
                              ),
                            ),
                            if (itemAddons.isNotEmpty) ...[
                              const SizedBox(height: 4),
                              Wrap(
                                spacing: 4,
                                runSpacing: 4,
                                children: itemAddons.map((a) {
                                  final label = (a['label'] ?? a['name_ar'] ?? '').toString();
                                  final p = (a['price'] is num) ? (a['price'] as num).toDouble() : 0.0;
                                  final pTxt = p > 0
                                      ? '+${p == p.roundToDouble() ? p.toInt() : p} ج.م'
                                      : 'مجانًا';
                                  return Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                    decoration: BoxDecoration(
                                      color: p > 0 ? const Color(0xFFFFFBEB) : const Color(0xFFECFDF5),
                                      borderRadius: BorderRadius.circular(6),
                                      border: Border.all(color: p > 0 ? const Color(0xFFFDE68A) : const Color(0xFFA7F3D0)),
                                    ),
                                    child: Text(
                                      '$label ($pTxt)',
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w800,
                                        color: p > 0 ? const Color(0xFF92400E) : const Color(0xFF047857),
                                      ),
                                    ),
                                  );
                                }).toList(),
                              ),
                            ],
                            if (isRej && (item['rejection_reason']?.toString() ?? '').isNotEmpty)
                              Text(
                                'مرفوض: ${item['rejection_reason']}',
                                style: const TextStyle(fontSize: 11, color: Color(0xFFBE123C)),
                              ),
                          ],
                        ),
                      ),
                      Text(
                        '${item['total_price']} ج.م',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                          decoration: isRej ? TextDecoration.lineThrough : null,
                        ),
                      ),
                      if (canAct && !isRej)
                        IconButton(
                          icon: const Icon(Icons.cancel_outlined, size: 20, color: Color(0xFFBE123C)),
                          tooltip: 'رفض هذا الصنف',
                          onPressed: isBusy ? null : () => _showRejectItemDialog(order, item),
                        ),
                    ],
                  ),
                );
              }),
            if (canAct && (myStatus == 'awaiting_quote' || myStatus == 'awaiting_quote_approval') && myItems.isEmpty) ...[
              const SizedBox(height: 10),
              TextField(
                controller: _quoteControllers.putIfAbsent(
                  orderId,
                  () => TextEditingController(text: mySubtotal > 0 ? mySubtotal.toString() : ''),
                ),
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: InputDecoration(
                  labelText: 'تسعير أصناف متجرك (ج.م)',
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                  isDense: true,
                ),
              ),
            ],
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xFFF8FAFC),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Row(
                    children: [
                      Icon(Icons.receipt_long, size: 15, color: Colors.black87),
                      SizedBox(width: 6),
                      Text(
                        'فاتورة الطلب الرسمية (85mm حرارية)',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w800,
                          color: Colors.black87,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: Colors.black,
                            side: const BorderSide(color: Color(0xFFCBD5E1)),
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          ),
                          onPressed: () {
                            Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => MerchantInvoiceScreen(
                                  api: widget.api,
                                  orderId: orderId,
                                  orderNumber: orderNum,
                                  initialPreviewMode: false,
                                ),
                              ),
                            );
                          },
                          icon: const Icon(Icons.receipt_outlined, size: 15),
                          label: const Text(
                            'عرض الفاتورة',
                            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: Colors.black,
                            side: const BorderSide(color: Color(0xFFCBD5E1)),
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          ),
                          onPressed: () {
                            Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => MerchantInvoiceScreen(
                                  api: widget.api,
                                  orderId: orderId,
                                  orderNumber: orderNum,
                                  initialPreviewMode: true,
                                ),
                              ),
                            );
                          },
                          icon: const Icon(Icons.visibility_outlined, size: 15),
                          label: const Text(
                            'معاينة',
                            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: FilledButton.icon(
                          style: FilledButton.styleFrom(
                            backgroundColor: Colors.black,
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          ),
                          onPressed: () {
                            Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => MerchantInvoiceScreen(
                                  api: widget.api,
                                  orderId: orderId,
                                  orderNumber: orderNum,
                                  initialPreviewMode: true,
                                  autoTriggerPrint: true,
                                ),
                              ),
                            );
                          },
                          icon: const Icon(Icons.print_outlined, size: 15),
                          label: const Text(
                            'طباعة',
                            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            if (!isClosed) ...[
              const SizedBox(height: 12),
              if (canAct)
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFFBE123C),
                          side: const BorderSide(color: Color(0xFFFDA4AF)),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        onPressed: isBusy ? null : () => _showRejectInvoiceDialog(order),
                        icon: const Icon(Icons.block, size: 18),
                        label: const Text('رفض الطلب', style: TextStyle(fontWeight: FontWeight.w700)),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      flex: 2,
                      child: FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: MerchantAppConfig.brandTeal,
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        onPressed: isBusy ? null : () => _handleMarkReady(order, view),
                        icon: isBusy
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Icon(Icons.check_circle_outline, size: 18),
                        label: Text(
                          isBusy
                              ? 'جاري التأكيد...'
                              : (myStatus == 'awaiting_quote' || myStatus == 'awaiting_quote_approval')
                                  ? 'ابعت التسعيرة للزبون'
                                  : 'الطلب جاهز',
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ],
                )
              else
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF0FDFA),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xFF99F6E4)),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.verified, color: MerchantAppConfig.brandTeal, size: 20),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          order['captain_name'] != null
                              ? 'تم تأكيد تجهيز طلب متجرك ✓ · الطيار: ${order['captain_name']}'
                              : 'تم تأكيد تجهيز طلب متجرك ✓ · بانتظار استلام الطيار',
                          style: const TextStyle(
                            color: Color(0xFF115E59),
                            fontWeight: FontWeight.w700,
                            fontSize: 12,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }

  String _paymentMethodLabel(String rawMethod) {
    switch (rawMethod.trim().toLowerCase()) {
      case 'vodafone_cash':
        return 'فودافون كاش';
      case 'instapay':
        return 'إنستا باي (InstaPay)';
      case 'network':
        return 'دفع بالشبكة / POS';
      case 'wallet':
        return 'محفظة إلكترونية';
      default:
        return 'كاش عند الاستلام';
    }
  }

  Widget _buildPaymentMethodBadge(String rawMethod) {
    final pm = rawMethod.trim().toLowerCase();
    Color bg;
    Color fg;
    String text;
    if (pm == 'vodafone_cash') {
      bg = const Color(0xFFFEE2E2);
      fg = const Color(0xFF991B1B);
      text = 'فودافون كاش';
    } else if (pm == 'instapay') {
      bg = const Color(0xFFF3E8FF);
      fg = const Color(0xFF6B21A8);
      text = 'إنستا باي';
    } else if (pm == 'network') {
      bg = const Color(0xFFDBEAFE);
      fg = const Color(0xFF1E40AF);
      text = 'شبكة / POS';
    } else if (pm == 'wallet') {
      bg = const Color(0xFFE0E7FF);
      fg = const Color(0xFF3730A3);
      text = 'محفظة';
    } else {
      bg = const Color(0xFFD1FAE5);
      fg = const Color(0xFF065F46);
      text = 'كاش عند الاستلام';
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: fg),
      ),
    );
  }

  Uint8List? _tryDecodePaymentDataUrl(String raw) {
    final trimmed = raw.trim();
    if (!trimmed.startsWith('data:image/')) return null;
    final comma = trimmed.indexOf(',');
    if (comma < 0 || comma + 1 >= trimmed.length) return null;
    try {
      return base64Decode(trimmed.substring(comma + 1).replaceAll(RegExp(r'\s+'), ''));
    } catch (_) {
      return null;
    }
  }

  Widget _buildPaymentProofImage(String rawUrl, {double? width, double? height, BoxFit fit = BoxFit.cover}) {
    final bytes = _tryDecodePaymentDataUrl(rawUrl);
    if (bytes != null) {
      return Image.memory(
        bytes,
        width: width,
        height: height,
        fit: fit,
        errorBuilder: (_, __, ___) => const Center(
          child: Icon(Icons.broken_image_outlined, color: Color(0xFF94A3B8)),
        ),
      );
    }
    final resolvedUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
        ? rawUrl
        : '${MerchantAppConfig.normalizedBaseUrl}${rawUrl.startsWith('/') ? rawUrl : '/$rawUrl'}';
    return Image.network(
      resolvedUrl,
      width: width,
      height: height,
      fit: fit,
      errorBuilder: (_, __, ___) => const Center(
        child: Icon(Icons.broken_image_outlined, color: Color(0xFF94A3B8)),
      ),
    );
  }

  void _showPaymentProofDialog({
    required String proofUrl,
    required String orderNumber,
    required String customerName,
    required String methodLabel,
    required double totalAmount,
    required double mySubtotal,
  }) {
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        insetPadding: const EdgeInsets.all(16),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        clipBehavior: Clip.antiAlias,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(
              color: MerchantAppConfig.brandSlate,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'إيصال التحويل — طلب #$orderNumber',
                          style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13.5),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '$methodLabel · أصناف متجرك ${mySubtotal.toStringAsFixed(0)} ج.م (الإجمالي ${totalAmount.toStringAsFixed(0)} ج.م)',
                          style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 11),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, color: Colors.white),
                    onPressed: () => Navigator.of(ctx).pop(),
                  ),
                ],
              ),
            ),
            Container(
              color: const Color(0xFFF1F5F9),
              constraints: const BoxConstraints(maxHeight: 420),
              padding: const EdgeInsets.all(12),
              child: InteractiveViewer(
                minScale: 0.8,
                maxScale: 4.0,
                child: _buildPaymentProofImage(proofUrl, fit: BoxFit.contain),
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'تأكد من الإدارة عبر واتساب أن التحويل صحيح ووصل قبل البدء في تجهيز الطلب',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF0F766E)),
                  ),
                  const SizedBox(height: 8),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(backgroundColor: const Color(0xFF16A34A)),
                    onPressed: () {
                      Navigator.of(ctx).pop();
                      _openAdminTransferVerifyWhatsapp(
                        orderNumber: orderNumber,
                        customerName: customerName,
                        methodLabel: methodLabel,
                        totalAmount: totalAmount,
                        mySubtotal: mySubtotal,
                      );
                    },
                    icon: const Icon(Icons.chat_rounded, size: 17),
                    label: const Text('تأكيد التحويل مع الإدارة (واتساب)', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                  const SizedBox(height: 6),
                  OutlinedButton(
                    onPressed: () => Navigator.of(ctx).pop(),
                    child: const Text('إغلاق'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildPaymentVerificationCard(Map<String, dynamic> order, double mySubtotal) {
    final pm = (order['payment_method'] ?? 'cash').toString().trim().toLowerCase();
    final isTransfer = pm == 'vodafone_cash' || pm == 'instapay';
    final proofUrl = (order['payment_proof_image_url'] ?? '').toString().trim();
    final methodLabel = _paymentMethodLabel(pm);
    final totalAmount = (order['total_amount'] as num?)?.toDouble() ?? mySubtotal;
    final orderNumber = (order['order_number'] ?? order['id'] ?? '').toString();
    final customerName = (order['customer_name'] ?? 'العميل').toString();

    if (isTransfer) {
      final whatsappVerifyBtn = SizedBox(
        height: 32,
        child: FilledButton.icon(
          style: FilledButton.styleFrom(
            backgroundColor: const Color(0xFF16A34A),
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
          ),
          onPressed: () => _openAdminTransferVerifyWhatsapp(
            orderNumber: orderNumber,
            customerName: customerName,
            methodLabel: methodLabel,
            totalAmount: totalAmount,
            mySubtotal: mySubtotal,
          ),
          icon: const Icon(Icons.chat_rounded, size: 15),
          label: const Text(
            'تأكيد التحويل (واتساب الإدارة)',
            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800),
          ),
        ),
      );

      if (proofUrl.isNotEmpty) {
        return Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: const Color(0xFFF0FDFA),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xFF99F6E4)),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => _showPaymentProofDialog(
                  proofUrl: proofUrl,
                  orderNumber: orderNumber,
                  customerName: customerName,
                  methodLabel: methodLabel,
                  totalAmount: totalAmount,
                  mySubtotal: mySubtotal,
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(10),
                  child: Container(
                    width: 62,
                    height: 62,
                    color: Colors.white,
                    child: _buildPaymentProofImage(proofUrl, width: 62, height: 62, fit: BoxFit.cover),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'الدفع: $methodLabel · مرفق صورة التحويل ✓',
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFF115E59),
                      ),
                    ),
                    const SizedBox(height: 3),
                    const Text(
                      'تأكد من الإدارة عبر واتساب أن التحويل صحيح ووصل قبل البدء في تجهيز الطلب.',
                      style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF0F766E)),
                    ),
                    const SizedBox(height: 7),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        SizedBox(
                          height: 32,
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: const Color(0xFF0F766E),
                              side: const BorderSide(color: Color(0xFF0F766E)),
                              padding: const EdgeInsets.symmetric(horizontal: 10),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                            ),
                            onPressed: () => _showPaymentProofDialog(
                              proofUrl: proofUrl,
                              orderNumber: orderNumber,
                              customerName: customerName,
                              methodLabel: methodLabel,
                              totalAmount: totalAmount,
                              mySubtotal: mySubtotal,
                            ),
                            icon: const Icon(Icons.visibility_rounded, size: 15),
                            label: const Text('عرض الإيصال', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                          ),
                        ),
                        whatsappVerifyBtn,
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        );
      }
      return Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: const Color(0xFFFFF1F2),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFFFDA4AF)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Icon(Icons.warning_amber_rounded, color: Color(0xFFBE123C), size: 20),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'تنبيه هام: الدفع ($methodLabel) — بدون صورة تحويل!',
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w900, color: Color(0xFF9F1239)),
                  ),
                  const SizedBox(height: 2),
                  const Text(
                    'لا تبدأ بتجهيز الطلب قبل التأكد من الإدارة عبر واتساب أن التحويل صحيح ووصل.',
                    style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Color(0xFFBE123C)),
                  ),
                  const SizedBox(height: 7),
                  whatsappVerifyBtn,
                ],
              ),
            ),
          ],
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Row(
        children: [
          const Icon(Icons.payments_outlined, size: 16, color: Color(0xFF475569)),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              pm == 'cash'
                  ? 'طريقة الدفع: كاش عند الاستلام (التحصيل مع الطيار)'
                  : 'طريقة الدفع: $methodLabel',
              style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF334155)),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildProductsTopBarButton({
    required IconData icon,
    required String label,
    required Color color,
    int? badgeCount,
    bool active = false,
    required VoidCallback onTap,
  }) {
    return Expanded(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
          decoration: BoxDecoration(
            color: active ? color : Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: active ? color : color.withOpacity(0.32),
              width: active ? 1.8 : 1.1,
            ),
            boxShadow: const [
              BoxShadow(color: Color(0x0A0F172A), blurRadius: 6, offset: Offset(0, 2)),
            ],
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(icon, size: 18, color: active ? Colors.white : color),
                  if (badgeCount != null && badgeCount > 0) ...[
                    const SizedBox(width: 4),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                      decoration: BoxDecoration(
                        color: active ? Colors.white.withOpacity(0.24) : color.withOpacity(0.14),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        '$badgeCount',
                        style: TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w900,
                          color: active ? Colors.white : color,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 5),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  color: active ? Colors.white : MerchantAppConfig.brandSlate,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildProductsTab() {
    final isPausedView = _productViewMode == 'unavailable';
    return RefreshIndicator(
      onRefresh: () => _refreshProducts(page: _productsPage),
      child: Column(
        children: [
          // Top action bar: Add to Offers | Products Without Images (Swipe) | Paused/Hidden Products
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 6),
            child: Row(
              children: [
                _buildProductsTopBarButton(
                  icon: Icons.local_offer_rounded,
                  label: 'إضافة للعروض',
                  color: MerchantAppConfig.brandRed,
                  badgeCount: _totalOfferProducts,
                  onTap: () async {
                    final changed = await showMerchantAddToOffersSheet(
                      context: context,
                      api: widget.api,
                      merchantId: _merchantId,
                    );
                    if (changed) {
                      await _refreshProducts(page: _productsPage);
                    }
                  },
                ),
                const SizedBox(width: 8),
                _buildProductsTopBarButton(
                  icon: Icons.style_rounded,
                  label: 'قسم المنتجات',
                  color: const Color(0xFFD97706),
                  badgeCount: (_totalAllProducts - _totalUnavailableProducts).clamp(0, 999999).toInt(),
                  onTap: () async {
                    if (_categories.isEmpty) {
                      await _loadCategories();
                    }
                    if (!mounted) return;
                    final changed = await showMerchantProductsSwipeDeck(
                      context: context,
                      api: widget.api,
                      merchantId: _merchantId,
                      categories: _categories,
                    );
                    await _loadCategories();
                    if (changed) {
                      await _refreshProducts(page: _productsPage);
                    }
                  },
                ),
                const SizedBox(width: 8),
                _buildProductsTopBarButton(
                  icon: Icons.visibility_off_rounded,
                  label: 'المتوقفة عن الظهور',
                  color: const Color(0xFF475569),
                  badgeCount: _totalUnavailableProducts,
                  active: isPausedView,
                  onTap: () {
                    setState(() {
                      _productViewMode = isPausedView ? 'all' : 'unavailable';
                      _productsPage = 1;
                    });
                    _refreshProducts(page: 1);
                  },
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
            child: SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                style: FilledButton.styleFrom(
                  backgroundColor: MerchantAppConfig.brandRed,
                  padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 14),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                ),
                onPressed: () async {
                  if (_categories.isEmpty) {
                    await _loadCategories();
                  }
                  if (!mounted) return;
                  final added = await showMerchantAddProductSheet(
                    context: context,
                    api: widget.api,
                    merchantId: _merchantId,
                    categories: _categories,
                  );
                  if (added) {
                    await _refreshProducts(page: 1);
                  }
                },
                icon: const Icon(Icons.add_a_photo_rounded, size: 18),
                label: const Text(
                  'إضافة منتج جديد (مع صورة من الهاتف أو الكاميرا)',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
                ),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 4, 12, 6),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    onChanged: (v) {
                      _productSearch = v;
                      _productSearchDebounce?.cancel();
                      _productSearchDebounce = Timer(const Duration(milliseconds: 350), () {
                        if (!_disposed) _refreshProducts(page: 1);
                      });
                    },
                    decoration: InputDecoration(
                      hintText: isPausedView
                          ? 'ابحث في المتوقفة عن الظهور ($_productsTotal)...'
                          : 'ابحث في كل منتجات متجرك ($_totalAllProducts)...',
                      prefixIcon: const Icon(Icons.search, size: 20),
                      filled: true,
                      fillColor: Colors.white,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                      isDense: true,
                    ),
                  ),
                ),
                if (isPausedView) ...[
                  const SizedBox(width: 8),
                  TextButton.icon(
                    onPressed: () {
                      setState(() {
                        _productViewMode = 'all';
                        _productsPage = 1;
                      });
                      _refreshProducts(page: 1);
                    },
                    icon: const Icon(Icons.list_alt_rounded, size: 18),
                    label: const Text('كل المنتجات', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12)),
                  ),
                ],
              ],
            ),
          ),
          // Status & total count strip
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  isPausedView
                      ? 'المنتجات المتوقفة عن الظهور: $_productsTotal منتج'
                      : 'إجمالي منتجات المتجر: $_productsTotal منتج',
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF475569)),
                ),
                Text(
                  'صفحة $_productsPage من $_productsTotalPages',
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: MerchantAppConfig.brandRed),
                ),
              ],
            ),
          ),
          Expanded(
            child: _loadingProducts
                ? const Center(child: CircularProgressIndicator())
                : _products.isEmpty
                    ? Center(
                        child: Text(
                          isPausedView
                              ? 'لا توجد منتجات متوقفة عن الظهور حاليًا'
                              : 'لا توجد منتجات مطابقة للبحث',
                          style: const TextStyle(color: Color(0xFF64748B), fontWeight: FontWeight.w700),
                        ),
                      )
                    : ListView.builder(
                        padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
                        itemCount: _products.length,
                        itemBuilder: (_, idx) {
                          final p = _products[idx];
                          final avail = p['is_available'] == true || p['is_available'] == 1;
                          final isOffer = p['is_offer'] == true || p['is_offer'] == 1;
                          final isWeighted = p['is_weighted'] == true || p['is_weighted'] == 1;
                          final weightStep = double.tryParse('${p['weight_step'] ?? 0.25}') ?? 0.25;
                          final weightUnit = (p['weight_unit'] ?? 'كجم').toString();
                          final basePrice = double.tryParse('${p['base_price'] ?? p['price'] ?? 0}') ?? 0;
                          final salePrice = p['sale_price'] != null ? double.tryParse('${p['sale_price']}') : null;
                          final imgUrl = (p['image_url'] ?? '').toString().trim();
                          final catName = (p['category_name'] ?? p['category_name_ar'] ?? 'عام').toString();

                          return Card(
                            color: Colors.white,
                            elevation: 0,
                            margin: const EdgeInsets.only(bottom: 8),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14),
                              side: BorderSide(
                                color: !avail
                                    ? const Color(0xFFFCA5A5)
                                    : isOffer
                                        ? MerchantAppConfig.brandRed.withOpacity(0.35)
                                        : const Color(0xFFE2E8F0),
                              ),
                            ),
                            child: Padding(
                              padding: const EdgeInsets.all(10),
                              child: Row(
                                children: [
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(10),
                                    child: Container(
                                      width: 56,
                                      height: 56,
                                      color: Colors.white,
                                      child: imgUrl.isNotEmpty
                                          ? buildMerchantProductImage(
                                              imgUrl,
                                              width: 56,
                                              height: 56,
                                              fit: BoxFit.contain,
                                            )
                                          : Container(
                                              width: 56,
                                              height: 56,
                                              color: const Color(0xFFFEF3C7),
                                              child: const Icon(Icons.hide_image_outlined, color: Color(0xFFD97706)),
                                            ),
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          p['name_ar']?.toString() ?? '',
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                                        ),
                                        const SizedBox(height: 3),
                                        Wrap(
                                          spacing: 6,
                                          runSpacing: 4,
                                          children: [
                                            Text(
                                              catName,
                                              style: const TextStyle(fontSize: 11.5, color: Color(0xFF64748B)),
                                            ),
                                            if (salePrice != null && salePrice < basePrice)
                                              Text(
                                                '${salePrice.toStringAsFixed(2)} ج.م (بدل ${basePrice.toStringAsFixed(2)})',
                                                style: const TextStyle(
                                                  fontSize: 11.5,
                                                  fontWeight: FontWeight.w800,
                                                  color: MerchantAppConfig.brandRed,
                                                ),
                                              )
                                            else
                                              Text(
                                                '${basePrice.toStringAsFixed(2)} ج.م',
                                                style: const TextStyle(
                                                  fontSize: 11.5,
                                                  fontWeight: FontWeight.w800,
                                                  color: MerchantAppConfig.brandSlate,
                                                ),
                                              ),
                                          ],
                                        ),
                                        const SizedBox(height: 4),
                                        Wrap(
                                          spacing: 5,
                                          runSpacing: 4,
                                          children: [
                                            if (isOffer)
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                                decoration: BoxDecoration(
                                                  color: const Color(0xFFFFE4E6),
                                                  borderRadius: BorderRadius.circular(6),
                                                ),
                                                child: const Text(
                                                  'في العروض',
                                                  style: TextStyle(
                                                    fontSize: 10,
                                                    fontWeight: FontWeight.w800,
                                                    color: MerchantAppConfig.brandRed,
                                                  ),
                                                ),
                                              ),
                                            if (isWeighted)
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                                decoration: BoxDecoration(
                                                  color: const Color(0xFFFEF3C7),
                                                  borderRadius: BorderRadius.circular(6),
                                                ),
                                                child: Text(
                                                  'بالوزن (+$weightStep $weightUnit)',
                                                  style: const TextStyle(
                                                    fontSize: 10,
                                                    fontWeight: FontWeight.w800,
                                                    color: Color(0xFF92400E),
                                                  ),
                                                ),
                                              ),
                                            if (!avail)
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                                decoration: BoxDecoration(
                                                  color: const Color(0xFFFEE2E2),
                                                  borderRadius: BorderRadius.circular(6),
                                                ),
                                                child: const Text(
                                                  'متوقف عن الظهور',
                                                  style: TextStyle(
                                                    fontSize: 10,
                                                    fontWeight: FontWeight.w800,
                                                    color: Color(0xFFB91C1C),
                                                  ),
                                                ),
                                              ),
                                          ],
                                        ),
                                      ],
                                    ),
                                  ),
                                  Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      IconButton(
                                        tooltip: 'تعديل المنتج',
                                        icon: const Icon(Icons.edit_rounded, color: MerchantAppConfig.brandRed, size: 20),
                                        onPressed: () async {
                                          if (_categories.isEmpty) await _loadCategories();
                                          if (!mounted) return;
                                          final updated = await showMerchantEditProductSheet(
                                            context: context,
                                            api: widget.api,
                                            product: p,
                                            categories: _categories,
                                          );
                                          await _loadCategories();
                                          if (updated) {
                                            await _refreshProducts(page: _productsPage);
                                            _snack('تم حفظ تعديلات المنتج بنجاح');
                                          }
                                        },
                                      ),
                                      Switch(
                                        value: avail,
                                        activeThumbColor: MerchantAppConfig.brandTeal,
                                        materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                        onChanged: (val) async {
                                          try {
                                            await widget.api.updateProduct(
                                              productId: p['id'].toString(),
                                              isAvailable: val,
                                            );
                                            await _refreshProducts(page: _productsPage);
                                            _snack(val ? 'تم إعادة إظهار المنتج للعملاء' : 'تم إيقاف ظهور المنتج مؤقتًا');
                                          } catch (e) {
                                            _snack(e.toString(), isError: true);
                                          }
                                        },
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
          ),
          // Sequential Pagination Controls for ALL merchant products
          if (_productsTotalPages > 1)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              decoration: const BoxDecoration(
                color: Colors.white,
                border: Border(top: BorderSide(color: Color(0xFFE2E8F0))),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  OutlinedButton.icon(
                    onPressed: _productsPage > 1 && !_loadingProducts
                        ? () => _refreshProducts(page: _productsPage - 1)
                        : null,
                    icon: const Icon(Icons.chevron_right_rounded, size: 18),
                    label: const Text('الصفحة السابقة', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                  ),
                  Text(
                    '$_productsPage / $_productsTotalPages',
                    style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 13),
                  ),
                  OutlinedButton.icon(
                    onPressed: _productsPage < _productsTotalPages && !_loadingProducts
                        ? () => _refreshProducts(page: _productsPage + 1)
                        : null,
                    icon: const Icon(Icons.chevron_left_rounded, size: 18),
                    label: const Text('الصفحة التالية', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildExcelAndApprovalsTab() {
    return RefreshIndicator(
      onRefresh: _refreshApprovalRequests,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                colors: [MerchantAppConfig.brandRed, Color(0xFF7F1D1D)],
              ),
              borderRadius: BorderRadius.circular(18),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'إضافة منتجات جديدة واعتماد الكتالوج',
                  style: TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 6),
                const Text(
                  'أضف منتجًا جديدًا مباشرة من هنا (مع دعم البيع بالوزن بأقل من واحد صحيح) أو ارفع ملف Excel لمنتجاتك للاعتماد والنشر.',
                  style: TextStyle(color: Color(0xFFFEE2E2), fontSize: 12),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: Colors.white,
                          foregroundColor: MerchantAppConfig.brandRed,
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        onPressed: () async {
                          if (_categories.isEmpty) await _loadCategories();
                          if (!mounted) return;
                          final added = await showMerchantAddProductSheet(
                            context: context,
                            api: widget.api,
                            merchantId: _merchantId,
                            categories: _categories,
                          );
                          await _loadCategories();
                          if (added) {
                            await _refreshApprovalRequests();
                            await _refreshProducts(page: 1);
                            _snack('تم إرسال المنتج الجديد للاعتماد بنجاح ✓');
                          }
                        },
                        icon: const Icon(Icons.add_circle_outline_rounded, size: 20),
                        label: const Text('إضافة منتج', style: TextStyle(fontWeight: FontWeight.w900)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white,
                          side: const BorderSide(color: Colors.white70),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        onPressed: () => _openExternalUrl(MerchantAppConfig.merchantPortalWebUrl),
                        icon: const Icon(Icons.upload_file, size: 19),
                        label: const Text('رفع ملف Excel', style: TextStyle(fontWeight: FontWeight.w800)),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'طلبات الاعتماد المرسلة للإدارة (${_approvalRequests.length})',
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
          ),
          const SizedBox(height: 8),
          if (_approvalRequests.isEmpty)
            const Card(
              color: Colors.white,
              child: Padding(
                padding: EdgeInsets.all(24),
                child: Text(
                  'لا توجد طلبات اعتماد مرسلة حتى الآن — يمكنك الضغط على «إضافة منتج» أعلاه.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Color(0xFF64748B)),
                ),
              ),
            )
          else
            ..._approvalRequests.map((req) {
              final status = req['status']?.toString() ?? 'pending';
              final isApproved = status == 'approved' || status == 'approved_new' || status == 'linked_existing';
              final label = isApproved
                  ? 'معتمد ✓'
                  : status == 'rejected'
                      ? 'مرفوض'
                      : 'قيد مراجعة الإدارة';
              final isWeighted = req['is_weighted'] == true || req['is_weighted'] == 1;
              final weightStep = req['weight_step'] ?? 0.25;
              final weightUnit = req['weight_unit'] ?? 'كجم';
              return Card(
                color: Colors.white,
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  title: Text(
                    req['product_name_ar']?.toString() ?? '',
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                  ),
                  subtitle: Text(
                    '${req['category_path'] ?? req['category_name'] ?? 'بدون قسم'} · ${req['proposed_price'] ?? 0} ج.م${isWeighted ? ' · بالوزن (+$weightStep $weightUnit)' : ''}',
                    style: const TextStyle(fontSize: 11),
                  ),
                  trailing: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: isApproved
                          ? const Color(0xFFDCFCE7)
                          : status == 'rejected'
                              ? const Color(0xFFFFE4E6)
                              : const Color(0xFFFEF3C7),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(label, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  String _imageExtensionMime(String path) {
    final lower = path.toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
  }

  Future<void> _showEditStoreProfileSheet() async {
    final nameCtrl = TextEditingController(text: (widget.merchant['business_name_ar'] ?? '').toString());
    final nameEnCtrl = TextEditingController(text: (widget.merchant['business_name_en'] ?? '').toString());
    final branchCtrl = TextEditingController(text: (widget.merchant['branch_name'] ?? '').toString());
    final hoursCtrl = TextEditingController(text: (widget.merchant['working_hours'] ?? '').toString());
    final descCtrl = TextEditingController(text: (widget.merchant['description_ar'] ?? '').toString());
    String imageUrl = (widget.merchant['image_url'] ?? '').toString().trim();
    String coverUrl = (widget.merchant['cover_image_url'] ?? '').toString().trim();
    bool imageChanged = false;
    bool coverChanged = false;
    final picker = ImagePicker();
    bool saving = false;

    Future<String?> pickImageAsDataUrl(ImageSource source, {required bool isCover}) async {
      final picked = await SafeCameraPicker.pickImage(
        source: source,
        maxWidth: isCover ? 1280 : 800,
        maxHeight: isCover ? 900 : 800,
        imageQuality: 82,
      );
      if (picked == null) return null;
      final Uint8List bytes = picked.bytes;
      final mime = _imageExtensionMime(picked.filePath);
      return 'data:$mime;base64,${base64Encode(bytes)}';
    }

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          final bottomInset = MediaQuery.of(ctx).viewInsets.bottom;
          final resolvedCover = MerchantApiClient.resolveMediaUrl(coverUrl);
          final resolvedAvatar = MerchantApiClient.resolveMediaUrl(imageUrl);
          return Padding(
            padding: EdgeInsets.fromLTRB(18, 16, 18, bottomInset + 20),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.storefront, color: MerchantAppConfig.brandRed),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'تعديل اسم وصور وخلفية المتجر',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900),
                        ),
                      ),
                      IconButton(
                        onPressed: saving ? null : () => Navigator.pop(ctx),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  // Cover Background preview & picker
                  ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: Stack(
                      children: [
                        Container(
                          height: 120,
                          width: double.infinity,
                          color: const Color(0xFF1E293B),
                          child: resolvedCover.isNotEmpty
                              ? buildMerchantProductImage(resolvedCover, fit: BoxFit.cover, width: double.infinity, height: 120)
                              : const Center(
                                  child: Text(
                                    'خلفية المتجر (اختياري)',
                                    style: TextStyle(color: Colors.white70, fontSize: 12, fontWeight: FontWeight.w700),
                                  ),
                                ),
                        ),
                        Positioned(
                          bottom: 8,
                          left: 8,
                          child: Row(
                            children: [
                              FilledButton.icon(
                                style: FilledButton.styleFrom(
                                  backgroundColor: Colors.white,
                                  foregroundColor: const Color(0xFF0F172A),
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                ),
                                onPressed: saving
                                    ? null
                                    : () async {
                                        try {
                                          final dataUrl = await pickImageAsDataUrl(ImageSource.gallery, isCover: true);
                                          if (dataUrl != null) {
                                            setSheetState(() {
                                              coverUrl = dataUrl;
                                              coverChanged = true;
                                            });
                                          }
                                        } catch (e) {
                                          _snack('تعذر اختيار خلفية المتجر: $e', isError: true);
                                        }
                                      },
                                icon: const Icon(Icons.photo_library_outlined, size: 16),
                                label: const Text('تغيير الخلفية', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                              ),
                              if (coverUrl.isNotEmpty) ...[
                                const SizedBox(width: 6),
                                IconButton.filled(
                                  style: IconButton.styleFrom(backgroundColor: Colors.black54, foregroundColor: Colors.white),
                                  onPressed: saving
                                      ? null
                                      : () => setSheetState(() {
                                            coverUrl = '';
                                            coverChanged = true;
                                          }),
                                  icon: const Icon(Icons.delete_outline, size: 18),
                                  tooltip: 'إزالة الخلفية',
                                ),
                              ],
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  // Store Logo / Avatar picker
                  Row(
                    children: [
                      ClipOval(
                        child: Container(
                          width: 64,
                          height: 64,
                          color: const Color(0xFFFEE2E2),
                          child: resolvedAvatar.isNotEmpty
                              ? buildMerchantProductImage(resolvedAvatar, width: 64, height: 64, fit: BoxFit.cover)
                              : const Icon(Icons.storefront, color: MerchantAppConfig.brandRed, size: 30),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            OutlinedButton.icon(
                              onPressed: saving
                                  ? null
                                  : () async {
                                      try {
                                        final dataUrl = await pickImageAsDataUrl(ImageSource.gallery, isCover: false);
                                        if (dataUrl != null) {
                                          setSheetState(() {
                                            imageUrl = dataUrl;
                                            imageChanged = true;
                                          });
                                        }
                                      } catch (e) {
                                        _snack('تعذر اختيار صورة المتجر: $e', isError: true);
                                      }
                                    },
                              icon: const Icon(Icons.photo_outlined, size: 17),
                              label: const Text('صورة المتجر (المعرض)', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                            ),
                            OutlinedButton.icon(
                              onPressed: saving
                                  ? null
                                  : () async {
                                      try {
                                        final dataUrl = await pickImageAsDataUrl(ImageSource.camera, isCover: false);
                                        if (dataUrl != null) {
                                          setSheetState(() {
                                            imageUrl = dataUrl;
                                            imageChanged = true;
                                          });
                                        }
                                      } catch (e) {
                                        _snack('تعذر فتح الكاميرا: $e', isError: true);
                                      }
                                    },
                              icon: const Icon(Icons.camera_alt_outlined, size: 17),
                              label: const Text('كاميرا', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(
                      labelText: 'اسم المتجر (بالعربية) *',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: nameEnCtrl,
                    decoration: const InputDecoration(
                      labelText: 'اسم المتجر بالإنجليزية (اختياري)',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: branchCtrl,
                    decoration: const InputDecoration(
                      labelText: 'الفرع',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: hoursCtrl,
                    decoration: const InputDecoration(
                      labelText: 'مواعيد العمل (مثال: 9 ص - 12 م)',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: descCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(
                      labelText: 'وصف المتجر للعملاء',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: MerchantAppConfig.brandRed,
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    onPressed: saving
                        ? null
                        : () async {
                            final cleanName = nameCtrl.text.trim();
                            if (cleanName.isEmpty) {
                              _snack('يرجى إدخال اسم المتجر أولًا', isError: true);
                              return;
                            }
                            setSheetState(() => saving = true);
                            try {
                              final serverMer = await widget.api.updateStoreProfile(
                                merchantId: _merchantId,
                                businessNameAr: cleanName,
                                businessNameEn: nameEnCtrl.text.trim(),
                                branchName: branchCtrl.text.trim(),
                                workingHours: hoursCtrl.text.trim(),
                                descriptionAr: descCtrl.text.trim(),
                                imageUrl: imageChanged ? imageUrl : null,
                                coverImageUrl: coverChanged ? coverUrl : null,
                              );
                              final updated = Map<String, dynamic>.from(widget.merchant);
                              updated.addAll(serverMer);
                              updated['business_name_ar'] = cleanName;
                              widget.onMerchantUpdated(updated);
                              if (ctx.mounted) Navigator.pop(ctx);
                              _snack('تم حفظ اسم وصور وخلفية المتجر بنجاح');
                            } catch (e) {
                              _snack(e.toString(), isError: true);
                            } finally {
                              if (ctx.mounted) setSheetState(() => saving = false);
                            }
                          },
                    icon: saving
                        ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                        : const Icon(Icons.save_outlined),
                    label: Text(saving ? 'جاري الحفظ...' : 'حفظ التغييرات', style: const TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
    nameCtrl.dispose();
    nameEnCtrl.dispose();
    branchCtrl.dispose();
    hoursCtrl.dispose();
    descCtrl.dispose();
  }

  Widget _buildStoreProfileTab() {
    final isOpen = _isMerchantOpenFlag(widget.merchant);
    final verified = widget.merchant['verification_status']?.toString() == 'approved';
    final resolvedLogo = MerchantApiClient.resolveMediaUrl(widget.merchant['image_url']);
    final resolvedCover = MerchantApiClient.resolveMediaUrl(widget.merchant['cover_image_url']);
    final descriptionAr = (widget.merchant['description_ar'] ?? '').toString().trim();
    final workingHours = (widget.merchant['working_hours'] ?? '').toString().trim();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          color: Colors.white,
          clipBehavior: Clip.antiAlias,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Stack(
                children: [
                  Container(
                    height: 120,
                    width: double.infinity,
                    decoration: const BoxDecoration(
                      gradient: LinearGradient(
                        colors: [Color(0xFF7F1517), Color(0xFFA92224), Color(0xFF0F766E)],
                      ),
                    ),
                    child: resolvedCover.isNotEmpty
                        ? buildMerchantProductImage(resolvedCover, width: double.infinity, height: 120, fit: BoxFit.cover)
                        : null,
                  ),
                  Positioned(
                    top: 10,
                    left: 10,
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.white.withValues(alpha: 0.94),
                        foregroundColor: const Color(0xFF0F172A),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      ),
                      onPressed: _showEditStoreProfileSheet,
                      icon: const Icon(Icons.edit_outlined, size: 16),
                      label: const Text('تعديل الاسم والصور', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                    ),
                  ),
                ],
              ),
              Padding(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        ClipOval(
                          child: Container(
                            width: 54,
                            height: 54,
                            color: const Color(0xFFFEE2E2),
                            child: resolvedLogo.isNotEmpty
                                ? buildMerchantProductImage(resolvedLogo, width: 54, height: 54, fit: BoxFit.cover)
                                : const Icon(Icons.storefront, color: MerchantAppConfig.brandRed, size: 28),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(_businessName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                              Text(
                                widget.merchant['branch_name']?.toString() ?? '',
                                style: const TextStyle(color: Color(0xFF64748B), fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                        Chip(
                          label: Text(verified ? 'معتمد ✓' : 'قيد المراجعة'),
                          backgroundColor: verified ? const Color(0xFFCCFBF1) : const Color(0xFFFEF3C7),
                        ),
                      ],
                    ),
                    if (descriptionAr.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text(descriptionAr, style: const TextStyle(fontSize: 12, color: Color(0xFF475569))),
                    ],
                    if (workingHours.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text('ساعات العمل: $workingHours', style: const TextStyle(fontSize: 12, color: Color(0xFF0F766E), fontWeight: FontWeight.w700)),
                    ],
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        onPressed: _showEditStoreProfileSheet,
                        icon: const Icon(Icons.tune, size: 18),
                        label: const Text('تعديل اسم المتجر والصورة والخلفية', style: TextStyle(fontWeight: FontWeight.w800)),
                      ),
                    ),
                    const Divider(height: 24),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('حالة استقبال الطلبات (المتجر مفتوح)', style: TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text(isOpen ? 'متجرك ظاهر للعملاء ويستقبل الطلبات الآن' : 'المتجر مغلق مؤقتًا ولا يستقبل طلبات'),
                      value: isOpen,
                      activeThumbColor: MerchantAppConfig.brandTeal,
                      onChanged: (val) async {
                        try {
                          final serverMer = await widget.api.updateStoreOpenStatus(merchantId: _merchantId, isOpen: val);
                          final updated = Map<String, dynamic>.from(widget.merchant);
                          if (serverMer != null) {
                            updated.addAll(serverMer);
                          }
                          final syncedOpen = serverMer != null ? _isMerchantOpenFlag(serverMer) : val;
                          updated['is_open_now'] = syncedOpen;
                          updated['is_open'] = syncedOpen;
                          widget.onMerchantUpdated(updated);
                          _snack(syncedOpen ? 'تم فتح المتجر لاستقبال الطلبات' : 'تم إغلاق المتجر ولن يستقبل طلبات جديدة');
                        } catch (e) {
                          _snack(e.toString(), isError: true);
                        }
                      },
                    ),
                    const SizedBox(height: 8),
                    Text('البريد: ${widget.merchant['email'] ?? '-'}', style: const TextStyle(fontSize: 13)),
                    const SizedBox(height: 4),
                    Text('الهاتف: ${widget.merchant['phone'] ?? '-'}', style: const TextStyle(fontSize: 13)),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Card(
          color: Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.notifications_active_outlined, color: MerchantAppConfig.brandRed, size: 20),
                    SizedBox(width: 8),
                    Text('إعدادات إشعارات الطلبات الجديدة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                  ],
                ),
                const SizedBox(height: 4),
                const Text(
                  'تصل إشعارات الطلبات الواردة خارج التطبيق (شريط الإشعارات وشاشة القفل) وداخله فور وصول أي طلب لمتجرك.',
                  style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
                ),
                const Divider(height: 18),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('صوت تنبيه الطلبات الجديدة', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  value: _soundEnabled,
                  activeThumbColor: MerchantAppConfig.brandTeal,
                  onChanged: (val) async {
                    await MerchantPushNotificationService.instance.setPreferences(sound: val);
                    if (mounted) setState(() => _soundEnabled = val);
                  },
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('اهتزاز عند وصول طلب جديد', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  value: _vibrationEnabled,
                  activeThumbColor: MerchantAppConfig.brandTeal,
                  onChanged: (val) async {
                    await MerchantPushNotificationService.instance.setPreferences(vibration: val);
                    if (mounted) setState(() => _vibrationEnabled = val);
                  },
                ),
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton.icon(
                    onPressed: () async {
                      final ok = await MerchantPushNotificationService.instance.requestPermissions();
                      await MerchantPushNotificationService.instance.scheduleNativeBackgroundSync(fastCheck: true);
                      if (_merchantId.isNotEmpty) {
                        await MerchantPushNotificationService.instance.syncTokenWithBackend(widget.api, _merchantId);
                      }
                      await MerchantPushNotificationService.instance.showSystemNotification(
                        title: 'تم تفعيل إشعارات اطلبها للتجار ✓',
                        body: 'ستصلك إشعارات الطلبات الجديدة خارج التطبيق وداخله فورًا.',
                        channelId: MerchantPushChannels.dispatch,
                      );
                      _snack(ok ? 'الإشعارات مفعلة وتعمل بنجاح ✓' : 'يرجى السماح بالإشعارات من إعدادات الهاتف');
                    },
                    icon: const Icon(Icons.notification_add_outlined, size: 18),
                    label: const Text('اختبار وتأكيد إذن الإشعارات'),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        if (_canManageDedicatedCaptains) ...[
          _buildDedicatedCaptainsCard(),
          const SizedBox(height: 12),
        ],
        _buildStaffRolesCard(),
        const SizedBox(height: 12),
        Card(
          elevation: 0,
          color: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: const BorderSide(color: Color(0xFFE2E8F0)),
          ),
          child: ListTile(
            contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            leading: Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: const Color(0xFFFFF1F2),
                borderRadius: BorderRadius.circular(12),
              ),
              child: const Icon(Icons.gavel_rounded, color: MerchantAppConfig.brandRed, size: 20),
            ),
            title: const Text(
              'قواعد وقوانين المنصة (اتفاقية التاجر)',
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
            ),
            subtitle: const Text(
              'استعراض مواد الاتفاقية العشر والتزامات التاجر والمنصة',
              style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
            ),
            trailing: const Icon(Icons.arrow_back_ios_new_rounded, size: 15, color: Color(0xFF94A3B8)),
            onTap: () => showMerchantTermsDialog(context, showAcceptAction: false),
          ),
        ),
        const SizedBox(height: 16),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(
            foregroundColor: const Color(0xFFBE123C),
            side: const BorderSide(color: Color(0xFFFDA4AF)),
            padding: const EdgeInsets.symmetric(vertical: 14),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          ),
          onPressed: widget.onLogout,
          icon: const Icon(Icons.logout),
          label: const Text('تسجيل الخروج من تطبيق التاجر', style: TextStyle(fontWeight: FontWeight.w800)),
        ),
        const SizedBox(height: 8),
        TextButton.icon(
          style: TextButton.styleFrom(
            foregroundColor: const Color(0xFF991B1B),
            padding: const EdgeInsets.symmetric(vertical: 12),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          ),
          onPressed: _showDeleteAccountSheet,
          icon: const Icon(Icons.delete_forever_outlined, size: 20),
          label: const Text('حذف حساب التاجر نهائيًا', style: TextStyle(fontWeight: FontWeight.w800)),
        ),
      ],
    );
  }

  Future<void> _showDeleteAccountSheet() async {
    Map<String, dynamic> info = {};
    try {
      info = await widget.api.getAccountDeletionInfo();
    } catch (_) {}
    if (!mounted) return;

    final requiresPassword = info['requires_password'] != false;
    final authProvider = (info['auth_provider'] ?? '').toString();
    final blockers = (info['blockers'] as List?) ?? [];
    final canDelete = blockers.isEmpty;
    final pwCtrl = TextEditingController();
    final confirmPhraseCtrl = TextEditingController();
    final reasonCtrl = TextEditingController();
    bool confirmed = false;
    bool submitting = false;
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
                          'حذف حساب التاجر نهائيًا',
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
                          '• سيتم حذف حساب المتجر، بيانات المالك، المنتجات، الأقسام، حسابات الموظفين، مستندات الانضمام، الملفات المخزنة محليًا وسحابيًا، وجلسات الدخول ورموز الإشعارات نهائيًا.\n'
                          '• يتم الاحتفاظ فقط بسجلات الطلبات والفواتير والتسويات المالية بصورة مجهولة الهوية للامتثال القانوني والضريبي.',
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
                                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                                ))
                            .toList(),
                      ),
                    ),
                  ] else ...[
                    const SizedBox(height: 12),
                    if (requiresPassword)
                      TextField(
                        controller: pwCtrl,
                        obscureText: true,
                        decoration: const InputDecoration(
                          border: OutlineInputBorder(),
                          labelText: 'أدخل كلمة المرور الحالية لتأكيد الهوية',
                        ),
                      )
                    else ...[
                      if (authProvider == 'google')
                        const Padding(
                          padding: EdgeInsets.only(bottom: 8),
                          child: Text(
                            'هذا الحساب مسجّل عبر Google بدون كلمة مرور محلية؛ اكتب عبارة التأكيد بالأسفل لإتمام الحذف.',
                            style: TextStyle(fontSize: 12, color: Color(0xFF475569), fontWeight: FontWeight.w600),
                          ),
                        ),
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
                        'أقرّ برغبتي في حذف حساب التاجر نهائيًا وأفهم أن هذا الإجراء لا يمكن التراجع عنه.',
                        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                    ),
                    if (errorMsg != null) ...[
                      const SizedBox(height: 6),
                      Text(errorMsg!, style: const TextStyle(color: Color(0xFFB91C1C), fontSize: 12.5, fontWeight: FontWeight.w700)),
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
                                if (requiresPassword && pwCtrl.text.trim().isEmpty) {
                                  setModalState(() => errorMsg = 'يرجى إدخال كلمة المرور الحالية');
                                  return;
                                }
                                if (!requiresPassword && confirmPhraseCtrl.text.trim().isEmpty) {
                                  setModalState(() => errorMsg = 'يرجى كتابة عبارة «حذف حسابي» للتأكيد');
                                  return;
                                }
                                setModalState(() {
                                  submitting = true;
                                  errorMsg = null;
                                });
                                try {
                                  final res = await widget.api.deleteMyAccount(
                                    password: requiresPassword ? pwCtrl.text : null,
                                    confirmationText: requiresPassword ? 'حذف حسابي' : confirmPhraseCtrl.text.trim(),
                                    reason: reasonCtrl.text.trim(),
                                  );
                                  final refCode = res['reference_code']?.toString() ?? '';
                                  final serverMsg = res['message']?.toString().trim() ?? '';
                                  if (ctx.mounted) Navigator.pop(ctx);
                                  final fallbackMsg = 'تم حذف حساب التاجر نهائيًا';
                                  _snack('${serverMsg.isNotEmpty ? serverMsg : fallbackMsg}${refCode.isNotEmpty ? ' (مرجع: $refCode)' : ''}');
                                  widget.onLogout();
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

  static const Map<String, String> _staffRoleLabels = {
    'owner': 'المالك (صلاحيات كاملة)',
    'manager': 'مدير الفرع',
    'orders_staff': 'موظف الطلبات',
    'catalog_staff': 'مسؤول المنتجات والمنيو',
  };

  Widget _buildDedicatedCaptainsCard() {
    final selectedCaptains = _dedicatedCaptainsCatalog
        .where((c) => _dedicatedCaptainIds.contains((c['id'] ?? '').toString()))
        .toList();

    return Card(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: const BorderSide(color: Color(0xFF99F6E4)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.two_wheeler_rounded, color: MerchantAppConfig.brandTeal, size: 22),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    'طيارون مخصصون للمتجر (حصر التوصيل)',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                  ),
                ),
                TextButton.icon(
                  onPressed: _openDedicatedCaptainsSheet,
                  icon: const Icon(Icons.tune_rounded, size: 17),
                  label: const Text('إدارة الطيارين'),
                ),
              ],
            ),
            const Text(
              'عند التفعيل وتحديد طيارين مخصصين، تذهب جميع طلبات متجرك وإشعاراتها لهؤلاء الطيارين فقط ولا تصل لغيرهم.',
              style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                Chip(
                  visualDensity: VisualDensity.compact,
                  backgroundColor: _dedicatedCaptainsOnly ? const Color(0xFFCCFBF1) : const Color(0xFFF1F5F9),
                  label: Text(
                    _dedicatedCaptainsOnly ? 'الحصر المخصص مفعّل ✓' : 'الحصر المخصص متوقف',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                      color: _dedicatedCaptainsOnly ? const Color(0xFF0F766E) : const Color(0xFF475569),
                    ),
                  ),
                ),
                Chip(
                  visualDensity: VisualDensity.compact,
                  backgroundColor: const Color(0xFFF8FAFC),
                  label: Text(
                    'المخصصون: ${_dedicatedCaptainIds.length} طيار',
                    style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
            if (_loadingDedicatedCaptains)
              const Padding(
                padding: EdgeInsets.all(10),
                child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
              )
            else if (selectedCaptains.isEmpty)
              const Padding(
                padding: EdgeInsets.only(top: 6),
                child: Text(
                  'لم يتم اختيار طيارين مخصصين بعد — اضغط «إدارة الطيارين» لتخصيص طياري متجرك.',
                  style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
                ),
              )
            else ...[
              const Divider(height: 14),
              ...selectedCaptains.map((cap) {
                final available = (cap['availability_status'] ?? '').toString() == 'available';
                return ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: CircleAvatar(
                    radius: 16,
                    backgroundColor: available ? const Color(0xFFCCFBF1) : const Color(0xFFF1F5F9),
                    child: Icon(
                      Icons.delivery_dining_rounded,
                      size: 18,
                      color: available ? MerchantAppConfig.brandTeal : const Color(0xFF64748B),
                    ),
                  ),
                  title: Text(
                    (cap['full_name'] ?? '').toString(),
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                  ),
                  subtitle: Text(
                    '${cap['phone'] ?? ''} · ${cap['plate_number'] ?? ''}',
                    style: const TextStyle(fontSize: 11),
                  ),
                  trailing: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: available ? const Color(0xFFDCFCE7) : const Color(0xFFF1F5F9),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      available ? 'متصل' : 'غير متصل',
                      style: TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                        color: available ? const Color(0xFF166534) : const Color(0xFF475569),
                      ),
                    ),
                  ),
                );
              }),
            ],
          ],
        ),
      ),
    );
  }

  Future<void> _openDedicatedCaptainsSheet() async {
    if (_dedicatedCaptainsCatalog.isEmpty) {
      await _refreshDedicatedCaptains();
    }
    if (!mounted) return;

    final validCatalogIds = _dedicatedCaptainsCatalog
        .map((c) => (c['id'] ?? '').toString())
        .where((id) => id.isNotEmpty)
        .toSet();
    final selectedIds = Set<String>.from(
      _dedicatedCaptainIds.where((id) => validCatalogIds.contains(id)),
    );
    bool strictOnly = _dedicatedCaptainsOnly;
    bool saving = false;
    String searchQuery = '';

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          final filtered = _dedicatedCaptainsCatalog.where((cap) {
            final q = searchQuery.trim().toLowerCase();
            if (q.isEmpty) return true;
            return (cap['full_name'] ?? '').toString().toLowerCase().contains(q) ||
                (cap['phone'] ?? '').toString().toLowerCase().contains(q) ||
                (cap['plate_number'] ?? '').toString().toLowerCase().contains(q);
          }).toList();

          return Directionality(
            textDirection: TextDirection.rtl,
            child: Padding(
              padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
              child: ConstrainedBox(
                constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.85),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.two_wheeler_rounded, color: MerchantAppConfig.brandTeal),
                        const SizedBox(width: 8),
                        const Expanded(
                          child: Text(
                            'تحديد الطيارين المخصصين للمتجر',
                            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900),
                          ),
                        ),
                        IconButton(
                          onPressed: saving ? null : () => Navigator.pop(ctx),
                          icon: const Icon(Icons.close),
                        ),
                      ],
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      activeThumbColor: MerchantAppConfig.brandTeal,
                      title: const Text(
                        'حصر جميع طلبات المتجر على هذه القائمة فقط',
                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                      ),
                      subtitle: const Text(
                        'لن تصل أي طلبات أو إشعارات من متجرك إلى غير الطيارين المختارين هنا.',
                        style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
                      ),
                      value: strictOnly,
                      onChanged: saving ? null : (val) => setSheetState(() => strictOnly = val),
                    ),
                    TextField(
                      decoration: InputDecoration(
                        prefixIcon: const Icon(Icons.search, size: 19),
                        hintText: 'ابحث بالاسم أو الهاتف أو رقم اللوحة...',
                        isDense: true,
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      onChanged: (v) => setSheetState(() => searchQuery = v),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      'الطيارون المختارون: ${selectedIds.length} من ${_dedicatedCaptainsCatalog.length}',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF0F766E)),
                    ),
                    const SizedBox(height: 6),
                    Flexible(
                      child: _dedicatedCaptainsCatalog.isEmpty
                          ? const Padding(
                              padding: EdgeInsets.symmetric(vertical: 24),
                              child: Center(
                                child: Text(
                                  'لا يوجد طيارون معتمدون متاحون حاليًا.',
                                  style: TextStyle(color: Color(0xFF64748B)),
                                ),
                              ),
                            )
                          : ListView.builder(
                              shrinkWrap: true,
                              itemCount: filtered.length,
                              itemBuilder: (_, idx) {
                                final cap = filtered[idx];
                                final cid = (cap['id'] ?? '').toString();
                                final isChecked = selectedIds.contains(cid);
                                final isCompat = cap['is_store_compatible'] != false;
                                final available = (cap['availability_status'] ?? '').toString() == 'available';
                                return CheckboxListTile(
                                  contentPadding: EdgeInsets.zero,
                                  activeColor: MerchantAppConfig.brandTeal,
                                  value: isChecked,
                                  onChanged: (saving || (!isCompat && !isChecked))
                                      ? null
                                      : (checked) {
                                          setSheetState(() {
                                            if (checked == true) {
                                              selectedIds.add(cid);
                                              if (!strictOnly && selectedIds.isNotEmpty) {
                                                strictOnly = true;
                                              }
                                            } else {
                                              selectedIds.remove(cid);
                                            }
                                          });
                                        },
                                  title: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          (cap['full_name'] ?? '').toString(),
                                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                                        ),
                                      ),
                                      Container(
                                        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                        decoration: BoxDecoration(
                                          color: available ? const Color(0xFFDCFCE7) : const Color(0xFFF1F5F9),
                                          borderRadius: BorderRadius.circular(8),
                                        ),
                                        child: Text(
                                          available ? 'متصل' : 'غير متصل',
                                          style: TextStyle(
                                            fontSize: 10,
                                            fontWeight: FontWeight.w800,
                                            color: available ? const Color(0xFF166534) : const Color(0xFF475569),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                  subtitle: Text(
                                    isCompat
                                        ? '${cap['phone'] ?? ''} · ${cap['plate_number'] ?? ''}'
                                        : (cap['compatibility_reason'] ?? 'غير متوافق مع توصيل المتاجر').toString(),
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: isCompat ? const Color(0xFF64748B) : const Color(0xFFBE123C),
                                    ),
                                  ),
                                );
                              },
                            ),
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: MerchantAppConfig.brandTeal,
                          minimumSize: const Size.fromHeight(46),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        onPressed: saving
                            ? null
                            : () async {
                                setSheetState(() => saving = true);
                                try {
                                  final validIdsToSave = selectedIds
                                      .where((id) => validCatalogIds.contains(id))
                                      .toList();
                                  final res = await widget.api.updateDedicatedCaptains(
                                    captainIds: validIdsToSave,
                                    dedicatedCaptainsOnly: validIdsToSave.isNotEmpty ? strictOnly : false,
                                  );
                                  if (res['merchant'] is Map) {
                                    final updated = Map<String, dynamic>.from(widget.merchant)
                                      ..addAll(Map<String, dynamic>.from(res['merchant'] as Map));
                                    widget.onMerchantUpdated(updated);
                                  }
                                  if (mounted) {
                                    setState(() {
                                      _dedicatedCaptainIds = validIdsToSave;
                                      _dedicatedCaptainsOnly = res['dedicated_captains_only'] == true ||
                                          res['dedicated_captains_only'] == 1;
                                    });
                                    await _refreshDedicatedCaptains();
                                  }
                                  if (ctx.mounted) Navigator.pop(ctx);
                                  _snack(
                                    strictOnly
                                        ? 'تم حفظ ${selectedIds.length} طيار مخصص وحصر طلبات متجرك عليهم فقط ✓'
                                        : 'تم تحديث قائمة الطيارين المخصصين بنجاح ✓',
                                  );
                                } catch (e) {
                                  setSheetState(() => saving = false);
                                  _snack(e.toString().replaceFirst('Exception: ', ''), isError: true);
                                }
                              },
                        icon: saving
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Icon(Icons.save_outlined),
                        label: Text(
                          saving ? 'جاري الحفظ...' : 'حفظ الطيارين المخصصين',
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildStaffRolesCard() {
    return Card(
      color: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.groups_2_outlined, color: MerchantAppConfig.brandRed, size: 20),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    'فريق العمل والصلاحيات',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                  ),
                ),
                TextButton.icon(
                  onPressed: _openAddStaffDialog,
                  icon: const Icon(Icons.person_add_alt_1, size: 17),
                  label: const Text('إضافة عضو'),
                ),
              ],
            ),
            const Text(
              'إدارة صلاحيات المالك، المدير، موظف الطلبات، ومسؤول المنتجات.',
              style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
            ),
            const Divider(height: 16),
            if (_loadingStaff)
              const Padding(
                padding: EdgeInsets.all(12),
                child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
              )
            else if (_staffMembers.isEmpty)
              const Text(
                'لم تتم إضافة أعضاء إضافيين بعد — يمكنك إضافة مدير أو موظف طلبات بسهولة.',
                style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
              )
            else
              ..._staffMembers.map((member) {
                final role = (member['role'] ?? 'orders_staff').toString();
                final isOwner = role == 'owner';
                final staffId = (member['id'] ?? '').toString();
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  leading: CircleAvatar(
                    radius: 17,
                    backgroundColor: const Color(0xFFF1F5F9),
                    child: Icon(
                      isOwner ? Icons.verified_user_outlined : Icons.person_outline,
                      size: 18,
                      color: MerchantAppConfig.brandSlate,
                    ),
                  ),
                  title: Text(
                    member['full_name']?.toString() ?? 'عضو فريق',
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                  ),
                  subtitle: Text(
                    '${_staffRoleLabels[role] ?? role}${member['phone'] != null && member['phone'].toString().isNotEmpty ? ' · ${member['phone']}' : ''}',
                    style: const TextStyle(fontSize: 11),
                  ),
                  trailing: isOwner
                      ? const Chip(label: Text('المالك', style: TextStyle(fontSize: 10)))
                      : IconButton(
                          icon: const Icon(Icons.delete_outline, color: Color(0xFFBE123C), size: 19),
                          onPressed: () async {
                            try {
                              await widget.api.deleteStaffMember(staffId);
                              await _refreshStaffMembers();
                              _snack('تم حذف العضو من فريق العمل');
                            } catch (e) {
                              _snack(e.toString(), isError: true);
                            }
                          },
                        ),
                );
              }),
          ],
        ),
      ),
    );
  }

  Future<void> _openAddStaffDialog() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    String selectedRole = 'orders_staff';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlgState) => AlertDialog(
          title: const Text('إضافة عضو لفريق العمل', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: nameCtrl,
                decoration: const InputDecoration(labelText: 'الاسم الكامل *', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: phoneCtrl,
                keyboardType: TextInputType.phone,
                textDirection: TextDirection.ltr,
                decoration: const InputDecoration(labelText: 'رقم الهاتف', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                value: selectedRole,
                decoration: const InputDecoration(labelText: 'الدور والصلاحية', border: OutlineInputBorder()),
                items: const [
                  DropdownMenuItem(value: 'manager', child: Text('مدير الفرع')),
                  DropdownMenuItem(value: 'orders_staff', child: Text('موظف الطلبات')),
                  DropdownMenuItem(value: 'catalog_staff', child: Text('مسؤول المنتجات والمنيو')),
                ],
                onChanged: (v) {
                  if (v != null) setDlgState(() => selectedRole = v);
                },
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: MerchantAppConfig.brandRed),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('إضافة'),
            ),
          ],
        ),
      ),
    );
    if (ok == true && nameCtrl.text.trim().isNotEmpty) {
      try {
        await widget.api.addStaffMember(
          fullName: nameCtrl.text.trim(),
          phone: phoneCtrl.text.trim(),
          role: selectedRole,
        );
        await _refreshStaffMembers();
        _snack('تمت إضافة عضو الفريق بنجاح ✓');
      } catch (e) {
        _snack(e.toString(), isError: true);
      }
    }
    nameCtrl.dispose();
    phoneCtrl.dispose();
  }

  Widget _buildRestaurantMenuTab() {
    return RefreshIndicator(
      onRefresh: _refreshMenuItems,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Card(
            color: Colors.white,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(
                children: [
                  const CircleAvatar(
                    backgroundColor: Color(0xFFFFF1F2),
                    child: Icon(Icons.restaurant_menu_rounded, color: MerchantAppConfig.brandRed),
                  ),
                  const SizedBox(width: 12),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('قائمة الطعام والوجبات (المنيو)', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                        Text(
                          'إدارة الوجبات والأحجام والإضافات ووقت التحضير والإيقاف المؤقت بضغطة واحدة.',
                          style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
                        ),
                      ],
                    ),
                  ),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(backgroundColor: MerchantAppConfig.brandRed),
                    onPressed: _openAddMenuItemDialog,
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('وجبة جديدة'),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          if (_loadingMenu)
            const Padding(
              padding: EdgeInsets.all(28),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_menuItems.isEmpty)
            const Card(
              color: Colors.white,
              child: Padding(
                padding: EdgeInsets.all(24),
                child: Text(
                  'لا توجد وجبات مضافة في المنيو بعد — اضغط "وجبة جديدة" لإضافة أول صنف مع الأحجام والإضافات ووقت التحضير.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12.5, color: Color(0xFF64748B)),
                ),
              ),
            )
          else
            ..._menuItems.map((item) {
              final id = item['id']?.toString() ?? '';
              final isAvailable = item['is_available'] == true || item['is_available'] == 1;
              final prepMin = item['prep_time_minutes'] ?? 15;
              final sizes = (item['sizes'] as List? ?? const []);
              final addons = parseMerchantAddonsList(item['addons'], item['addons_text']);
              return Card(
                color: Colors.white,
                margin: const EdgeInsets.only(bottom: 10),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              item['name_ar']?.toString() ?? 'صنف',
                              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                            ),
                          ),
                          Text(
                            '${item['base_price'] ?? 0} ج.م',
                            style: const TextStyle(fontWeight: FontWeight.w800, color: MerchantAppConfig.brandRed),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          Chip(
                            visualDensity: VisualDensity.compact,
                            label: Text('تحضير: $prepMin د', style: const TextStyle(fontSize: 11)),
                          ),
                          if (sizes.isNotEmpty)
                            Chip(
                              visualDensity: VisualDensity.compact,
                              label: Text('الأحجام: ${sizes.length}', style: const TextStyle(fontSize: 11)),
                            ),
                          if (addons.isNotEmpty)
                            Chip(
                              visualDensity: VisualDensity.compact,
                              backgroundColor: const Color(0xFFFFFBEB),
                              label: Text(
                                'الإضافات (${addons.length}): ${addons.map((a) {
                                  final l = (a['label'] ?? a['name_ar'] ?? '').toString();
                                  final p = (a['price'] is num) ? (a['price'] as num).toDouble() : 0.0;
                                  return p > 0 ? '$l +${p.toInt()}ج' : '$l (مجانًا)';
                                }).take(3).join(' · ')}',
                                style: const TextStyle(fontSize: 11, color: Color(0xFF92400E)),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            isAvailable ? 'متاح للطلب الآن ✓' : 'متوقف مؤقتًا',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: isAvailable ? MerchantAppConfig.brandTeal : const Color(0xFFB45309),
                            ),
                          ),
                          Wrap(
                            spacing: 6,
                            children: [
                              OutlinedButton.icon(
                                onPressed: () => _openEditMenuItemDialog(Map<String, dynamic>.from(item)),
                                icon: const Icon(Icons.edit_outlined, size: 16),
                                label: const Text('تعديل'),
                              ),
                              OutlinedButton.icon(
                                onPressed: () async {
                                  try {
                                    await widget.api.updateMenuItem(
                                      itemId: id,
                                      isAvailable: !isAvailable,
                                      isPaused: isAvailable,
                                    );
                                    await _refreshMenuItems();
                                    _snack(isAvailable ? 'تم إيقاف الصنف مؤقتًا' : 'تم إعادة تفعيل الصنف ✓');
                                  } catch (e) {
                                    _snack(e.toString(), isError: true);
                                  }
                                },
                                icon: Icon(isAvailable ? Icons.pause_circle_outline : Icons.play_circle_outline, size: 17),
                                label: Text(isAvailable ? 'إيقاف' : 'تفعيل'),
                              ),
                            ],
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
    );
  }

  Future<void> _openAddMenuItemDialog() async {
    final nameCtrl = TextEditingController();
    final priceCtrl = TextEditingController();
    final prepCtrl = TextEditingController(text: '20');
    final sizesCtrl = TextEditingController(text: 'وسط:0, كبير:25');
    List<Map<String, dynamic>> addons = parseMerchantAddonsList([
      {'label': 'إضافة كاتشب', 'price': 5},
      {'label': 'إضافة شطة', 'price': 0},
      {'label': 'بدون مخلل', 'price': 0},
    ]);
    String imageUrl = '';
    bool processingImage = false;
    String? imageError;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: const Text('إضافة وجبة / مشروب للمنيو', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
            content: SizedBox(
              width: 420,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    MerchantProductImageAiPicker(
                      api: widget.api,
                      imageUrl: imageUrl,
                      onImageChanged: (url) => setDialogState(() => imageUrl = url),
                      onProcessingChanged: (busy) => setDialogState(() => processingImage = busy),
                      onError: (err) => setDialogState(() => imageError = err),
                    ),
                    if (imageError != null && imageError!.trim().isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(imageError!, style: const TextStyle(fontSize: 11.5, color: Color(0xFFDC2626), fontWeight: FontWeight.w700)),
                    ],
                    const SizedBox(height: 10),
                    TextField(
                      controller: nameCtrl,
                      decoration: const InputDecoration(labelText: 'اسم الوجبة / المشروب *', border: OutlineInputBorder()),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: priceCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'السعر الأساسي (ج.م) *', border: OutlineInputBorder()),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: prepCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(labelText: 'وقت التحضير (دقيقة)', border: OutlineInputBorder()),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: sizesCtrl,
                      decoration: const InputDecoration(
                        labelText: 'الأحجام (الاسم:فارق السعر، مفصولة بفاصلة)',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 10),
                    MerchantProductAddonsEditor(
                      addons: addons,
                      onChanged: (next) => setDialogState(() => addons = next),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(onPressed: processingImage ? null : () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: MerchantAppConfig.brandRed),
                onPressed: processingImage ? null : () => Navigator.pop(ctx, true),
                child: const Text('حفظ في المنيو'),
              ),
            ],
          ),
        ),
      ),
    );

    if (ok == true && nameCtrl.text.trim().isNotEmpty) {
      final price = double.tryParse(priceCtrl.text.trim()) ?? 0;
      final prep = int.tryParse(prepCtrl.text.trim()) ?? 15;
      List<Map<String, dynamic>> parseSizes(String raw) {
        return raw
            .split(',')
            .map((e) => e.trim())
            .where((e) => e.isNotEmpty)
            .map((entry) {
              final parts = entry.split(':');
              final label = parts[0].trim();
              final val = parts.length > 1 ? (double.tryParse(parts[1].trim()) ?? 0) : 0;
              return {'name_ar': label, 'price_delta': val};
            })
            .where((m) => (m['name_ar'] as String).isNotEmpty)
            .toList();
      }
      final cleanAddons = parseMerchantAddonsList(addons);
      try {
        await widget.api.createMenuItem(
          nameAr: nameCtrl.text.trim(),
          imageUrl: imageUrl.trim().isNotEmpty ? imageUrl.trim() : null,
          basePrice: price,
          prepTimeMinutes: prep,
          sizes: parseSizes(sizesCtrl.text),
          addons: cleanAddons,
          addonsText: formatMerchantAddonsText(cleanAddons),
        );
        await _refreshMenuItems();
        _snack('تمت إضافة الوجبة لقائمة الطعام بنجاح ✓');
      } catch (e) {
        _snack(e.toString(), isError: true);
      }
    }
    nameCtrl.dispose();
    priceCtrl.dispose();
    prepCtrl.dispose();
    sizesCtrl.dispose();
  }

  Future<void> _openEditMenuItemDialog(Map<String, dynamic> item) async {
    final itemId = (item['id'] ?? '').toString();
    if (itemId.isEmpty) return;
    final nameCtrl = TextEditingController(text: (item['name_ar'] ?? '').toString());
    final priceCtrl = TextEditingController(text: '${item['base_price'] ?? 0}');
    final prepCtrl = TextEditingController(text: '${item['prep_time_minutes'] ?? 15}');
    final rawSizes = (item['sizes'] as List? ?? const [])
        .whereType<Map>()
        .map((s) => '${s['name_ar'] ?? s['label'] ?? ''}:${s['price_delta'] ?? 0}')
        .where((s) => !s.startsWith(':'))
        .join(', ');
    final sizesCtrl = TextEditingController(text: rawSizes);
    List<Map<String, dynamic>> addons = parseMerchantAddonsList(item['addons'], item['addons_text']);
    String imageUrl = (item['image_url'] ?? '').toString().trim();
    bool processingImage = false;
    String? imageError;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: const Text('تعديل وجبة / مشروب في المنيو', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
            content: SizedBox(
              width: 420,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    MerchantProductImageAiPicker(
                      api: widget.api,
                      imageUrl: imageUrl,
                      onImageChanged: (url) => setDialogState(() => imageUrl = url),
                      onProcessingChanged: (busy) => setDialogState(() => processingImage = busy),
                      onError: (err) => setDialogState(() => imageError = err),
                    ),
                    if (imageError != null && imageError!.trim().isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(imageError!, style: const TextStyle(fontSize: 11.5, color: Color(0xFFDC2626), fontWeight: FontWeight.w700)),
                    ],
                    const SizedBox(height: 10),
                    TextField(
                      controller: nameCtrl,
                      decoration: const InputDecoration(labelText: 'اسم الوجبة / المشروب *', border: OutlineInputBorder()),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: priceCtrl,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'السعر الأساسي (ج.م) *', border: OutlineInputBorder()),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: prepCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(labelText: 'وقت التحضير (دقيقة)', border: OutlineInputBorder()),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: sizesCtrl,
                      decoration: const InputDecoration(
                        labelText: 'الأحجام (الاسم:فارق السعر، مفصولة بفاصلة)',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 10),
                    MerchantProductAddonsEditor(
                      addons: addons,
                      onChanged: (next) => setDialogState(() => addons = next),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(onPressed: processingImage ? null : () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: MerchantAppConfig.brandRed),
                onPressed: processingImage ? null : () => Navigator.pop(ctx, true),
                child: const Text('حفظ التعديلات'),
              ),
            ],
          ),
        ),
      ),
    );

    if (ok == true && nameCtrl.text.trim().isNotEmpty) {
      final price = double.tryParse(priceCtrl.text.trim()) ?? 0;
      final prep = int.tryParse(prepCtrl.text.trim()) ?? 15;
      List<Map<String, dynamic>> parseSizes(String raw) {
        return raw
            .split(',')
            .map((e) => e.trim())
            .where((e) => e.isNotEmpty)
            .map((entry) {
              final parts = entry.split(':');
              final label = parts[0].trim();
              final val = parts.length > 1 ? (double.tryParse(parts[1].trim()) ?? 0) : 0;
              return {'name_ar': label, 'price_delta': val};
            })
            .where((m) => (m['name_ar'] as String).isNotEmpty)
            .toList();
      }
      final cleanAddons = parseMerchantAddonsList(addons);
      try {
        await widget.api.updateMenuItem(
          itemId: itemId,
          nameAr: nameCtrl.text.trim(),
          imageUrl: imageUrl.trim(),
          basePrice: price,
          prepTimeMinutes: prep,
          sizes: parseSizes(sizesCtrl.text),
          addons: cleanAddons,
          addonsText: formatMerchantAddonsText(cleanAddons),
        );
        await _refreshMenuItems();
        _snack('تم تحديث بيانات الوجبة والإضافات بنجاح ✓');
      } catch (e) {
        _snack(e.toString(), isError: true);
      }
    }
    nameCtrl.dispose();
    priceCtrl.dispose();
    prepCtrl.dispose();
    sizesCtrl.dispose();
  }

  Widget _buildPharmacyComplianceTab() {
    final licenseNo = widget.merchant['pharmacy_license_no']?.toString() ?? 'غير مسجل';
    final pharmacistName = widget.merchant['pharmacist_name']?.toString() ?? 'غير مسجل';
    final syndicateNo = widget.merchant['syndicate_no']?.toString() ?? 'غير مسجل';
    final rxOrders = _orders.where((o) {
      final hasRx = (o['prescription_image_url'] ?? '').toString().trim().isNotEmpty;
      final status = (o['status'] ?? '').toString();
      return hasRx || status == 'awaiting_quote';
    }).length;

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          color: Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.local_pharmacy_rounded, color: MerchantAppConfig.brandTeal, size: 22),
                    SizedBox(width: 8),
                    Text('المتطلبات النظامية والروشتات', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                  ],
                ),
                const Divider(height: 20),
                Text('رقم ترخيص الصيدلية: $licenseNo', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                const SizedBox(height: 6),
                Text('الصيدلي المسؤول: $pharmacistName', style: const TextStyle(fontSize: 13)),
                const SizedBox(height: 6),
                Text('رقم قيد النقابة: $syndicateNo', style: const TextStyle(fontSize: 13)),
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF0FDFA),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xFF99F6E4)),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.medical_services_outlined, color: MerchantAppConfig.brandTeal),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'طلبات الروشتات والتسعير النشطة حاليًا: $rxOrders طلب',
                          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: Color(0xFF115E59)),
                        ),
                      ),
                      TextButton(
                        onPressed: () => setState(() => _tabIndex = 0),
                        child: const Text('فتح الطلبات'),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _openNotificationsSheet() async {
    await _refreshNotifications();
    if (!mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setSheetState) {
            return SafeArea(
              child: ConstrainedBox(
                constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.78),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
                      child: Row(
                        children: [
                          const Icon(Icons.notifications_active, color: MerchantAppConfig.brandRed),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'إشعارات متجرك ($_unreadCount غير مقروء)',
                              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                            ),
                          ),
                          if (_unreadCount > 0)
                            TextButton(
                              onPressed: () async {
                                try {
                                  await widget.api.markAllNotificationsRead();
                                  await _refreshNotifications();
                                  setSheetState(() {});
                                } catch (_) {}
                              },
                              child: const Text('تعليم الكل كمقروء'),
                            ),
                        ],
                      ),
                    ),
                    const Divider(height: 1),
                    if (_notifications.isEmpty)
                      const Padding(
                        padding: EdgeInsets.all(32),
                        child: Text(
                          'لا توجد إشعارات حتى الآن — ستظهر هنا كل تنبيهات الطلبات الجديدة فور وصولها.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: Color(0xFF64748B), fontSize: 13),
                        ),
                      )
                    else
                      Flexible(
                        child: ListView.separated(
                          shrinkWrap: true,
                          padding: const EdgeInsets.all(12),
                          itemCount: _notifications.length,
                          separatorBuilder: (_, __) => const SizedBox(height: 8),
                          itemBuilder: (_, idx) {
                            final n = _notifications[idx];
                            final isRead = n['is_read'] == true || n['is_read'] == 1;
                            final id = n['id']?.toString() ?? '';
                            return InkWell(
                              borderRadius: BorderRadius.circular(14),
                              onTap: () async {
                                if (!isRead && id.isNotEmpty) {
                                  try {
                                    await widget.api.markNotificationRead(id);
                                    await _refreshNotifications();
                                    setSheetState(() {});
                                  } catch (_) {}
                                }
                                if (mounted) {
                                  Navigator.pop(ctx);
                                  setState(() {
                                    _tabIndex = 0;
                                    _orderFilter = 'active';
                                  });
                                }
                              },
                              child: Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: isRead ? const Color(0xFFF8FAFC) : const Color(0xFFFFF1F2),
                                  borderRadius: BorderRadius.circular(14),
                                  border: Border.all(
                                    color: isRead ? const Color(0xFFE2E8F0) : const Color(0xFFFECDD3),
                                  ),
                                ),
                                child: Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Icon(
                                      isRead ? Icons.notifications_none : Icons.notifications_active,
                                      size: 20,
                                      color: isRead ? const Color(0xFF64748B) : MerchantAppConfig.brandRed,
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            n['title_ar']?.toString() ?? 'إشعار جديد',
                                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                                          ),
                                          const SizedBox(height: 3),
                                          Text(
                                            n['body_ar']?.toString() ?? '',
                                            style: const TextStyle(fontSize: 12, color: Color(0xFF334155)),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
                      ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  Widget _merchantItemThumb(dynamic rawUrl) {
    final resolved = MerchantApiClient.resolveMediaUrl(rawUrl);
    Widget fallback() => Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(
            color: const Color(0xFFF1F5F9),
            borderRadius: BorderRadius.circular(10),
          ),
          child: const Icon(Icons.shopping_bag_outlined, size: 20, color: Color(0xFF94A3B8)),
        );
    final thumbBytes = _tryDecodePaymentDataUrl((rawUrl ?? '').toString());
    if (thumbBytes != null) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: Image.memory(thumbBytes, width: 44, height: 44, fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => fallback()),
      );
    }
    if (resolved.isEmpty) return fallback();
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: Image.network(
        resolved,
        width: 44,
        height: 44,
        fit: BoxFit.cover,
        cacheWidth: 120,
        errorBuilder: (_, __, ___) => fallback(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final thirdTab = _isRestaurantOrCafe
        ? _buildRestaurantMenuTab()
        : _isPharmacy
            ? _buildPharmacyComplianceTab()
            : _buildExcelAndApprovalsTab();

    final pages = [
      _buildOrdersTab(),
      _buildProductsTab(),
      thirdTab,
      MerchantFinanceScreen(api: widget.api),
      _buildStoreProfileTab(),
    ];

    return Stack(
      children: [
        Scaffold(
      backgroundColor: MerchantAppConfig.surfaceBg,
      appBar: AppBar(
        backgroundColor: MerchantAppConfig.brandSlate,
        foregroundColor: Colors.white,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(_businessName, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            Text(_activitySubtitle, style: const TextStyle(fontSize: 11, color: Color(0xFFCBD5E1))),
          ],
        ),
        actions: [
          Stack(
            alignment: Alignment.center,
            children: [
              IconButton(
                icon: const Icon(Icons.notifications_outlined),
                tooltip: 'الإشعارات',
                onPressed: _openNotificationsSheet,
              ),
              if (_unreadCount > 0)
                Positioned(
                  top: 8,
                  right: 8,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                    decoration: BoxDecoration(
                      color: MerchantAppConfig.brandRed,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _unreadCount > 99 ? '99+' : '$_unreadCount',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
            ],
          ),
          IconButton(
            icon: const Icon(Icons.refresh),
            tooltip: 'تحديث',
            onPressed: () {
              _refreshOrders();
              _refreshNotifications();
              _refreshProducts();
              _refreshApprovalRequests();
              if (_isRestaurantOrCafe) _refreshMenuItems();
              _refreshStaffMembers();
            },
          ),
        ],
      ),
      body: Column(
        children: [
          if (_bannerTitle != null)
            Material(
              color: MerchantAppConfig.brandRed,
              elevation: 4,
              child: InkWell(
                onTap: () {
                  setState(() {
                    _bannerTitle = null;
                    _bannerBody = null;
                    _tabIndex = 0;
                    _orderFilter = 'active';
                  });
                },
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Row(
                    children: [
                      const Icon(Icons.notifications_active, color: Colors.white, size: 22),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              _bannerTitle!,
                              style: const TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                                fontSize: 13,
                              ),
                            ),
                            if (_bannerBody != null && _bannerBody!.isNotEmpty)
                              Text(
                                _bannerBody!,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(color: Color(0xFFFEE2E2), fontSize: 11.5),
                              ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close, color: Colors.white, size: 18),
                        onPressed: () => setState(() {
                          _bannerTitle = null;
                          _bannerBody = null;
                        }),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          Expanded(child: IndexedStack(index: _tabIndex, children: pages)),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tabIndex,
        onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.receipt_long_outlined),
            selectedIcon: const Icon(Icons.receipt_long, color: MerchantAppConfig.brandRed),
            label: _isPharmacy ? 'الروشتات' : 'الطلبات',
          ),
          NavigationDestination(
            icon: const Icon(Icons.inventory_2_outlined),
            selectedIcon: const Icon(Icons.inventory_2, color: MerchantAppConfig.brandRed),
            label: _isRestaurantOrCafe ? 'الأصناف' : 'منتجاتي',
          ),
          NavigationDestination(
            icon: Icon(
              _isRestaurantOrCafe
                  ? Icons.restaurant_menu_outlined
                  : _isPharmacy
                      ? Icons.local_pharmacy_outlined
                      : Icons.table_view_outlined,
            ),
            selectedIcon: Icon(
              _isRestaurantOrCafe
                  ? Icons.restaurant_menu
                  : _isPharmacy
                      ? Icons.local_pharmacy
                      : Icons.table_view,
              color: MerchantAppConfig.brandRed,
            ),
            label: _isRestaurantOrCafe
                ? 'المنيو'
                : _isPharmacy
                    ? 'التراخيص'
                    : 'Excel والاعتماد',
          ),
          const NavigationDestination(
            icon: Icon(Icons.account_balance_wallet_outlined),
            selectedIcon: Icon(Icons.account_balance_wallet, color: MerchantAppConfig.brandRed),
            label: 'حساباتي',
          ),
          NavigationDestination(
            icon: const Icon(Icons.store_outlined),
            selectedIcon: const Icon(Icons.store, color: MerchantAppConfig.brandRed),
            label: _isRestaurantOrCafe ? 'مطعمي' : _isPharmacy ? 'صيدليتي' : 'متجري',
          ),
        ],
      ),
        ),
      ],
    );
  }
}
