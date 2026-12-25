import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class AdminApiException implements Exception {
  final String message;
  final int? statusCode;

  const AdminApiException(this.message, {this.statusCode});

  @override
  String toString() => message;
}

class AdminSessionUser {
  final String id;
  final String email;
  final String fullName;
  final String roleCode;
  final String roleNameAr;
  final List<String> permissions;
  final List<String> delegatedServices;

  const AdminSessionUser({
    required this.id,
    required this.email,
    required this.fullName,
    required this.roleCode,
    required this.roleNameAr,
    required this.permissions,
    this.delegatedServices = const [],
  });

  factory AdminSessionUser.fromJson(Map<String, dynamic> json) {
    final rawPerms = json['permissions'];
    final perms = rawPerms is List
        ? rawPerms.map((e) => e.toString()).toList()
        : <String>[];
    final rawServices = json['delegated_services'];
    final services = rawServices is List
        ? rawServices.map((e) => e.toString()).toList()
        : <String>[];
    final roleCode = (json['role_code'] ?? json['role'] ?? '').toString();
    return AdminSessionUser(
      id: (json['id'] ?? '').toString(),
      email: (json['email'] ?? '').toString(),
      fullName: (json['full_name'] ?? 'مدير اطلبها').toString(),
      roleCode: roleCode,
      roleNameAr: (json['role_name_ar'] ?? _fallbackRoleLabel(roleCode)).toString(),
      permissions: perms,
      delegatedServices: services,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'email': email,
        'full_name': fullName,
        'role_code': roleCode,
        'role_name_ar': roleNameAr,
        'permissions': permissions,
        'delegated_services': delegatedServices,
      };

  static String _fallbackRoleLabel(String roleCode) {
    switch (roleCode) {
      case 'super_admin':
        return 'السوبر أدمن (مالك المنظومة)';
      case 'operations_manager':
        return 'المدير التشغيلي';
      case 'customer_support':
        return 'موظف الدعم الفني';
      case 'finance_manager':
        return 'المحاسب';
      default:
        return roleCode;
    }
  }

  bool get isProtectedOwner => email.trim().toLowerCase() == 'anas2002abdo@gmail.com';
  bool get isSuperAdmin => roleCode == 'super_admin' || permissions.contains('*');
  bool get isOperations => roleCode == 'operations_manager';
  bool get isSupport => roleCode == 'customer_support';
  bool get isFinance => roleCode == 'finance_manager';

  bool hasPermission(String perm) => isSuperAdmin || permissions.contains(perm);

  bool hasAnyPermission(List<String> perms) {
    if (isSuperAdmin) return true;
    for (final p in perms) {
      if (permissions.contains(p)) return true;
    }
    return false;
  }

  bool get _hasOrdersPerm => hasAnyPermission(['orders.view', 'orders.reassign', 'dispatch.manage']);
  bool get _hasFleetPerm => hasAnyPermission(['captains.monitor', 'captains.review', 'orders.reassign']);
  bool get _hasMerchantsPerm => hasAnyPermission(['merchants.verify', 'orders.reassign', 'orders.view']);
  bool get _hasSupportPerm => hasAnyPermission(['complaints.resolve', 'support.manage', 'chat.view']);
  bool get _hasFinancePerm => hasAnyPermission(['ledger.view', 'settlements.approve', 'reports.export']);

  bool canAccessService(String serviceKey) {
    if (isSuperAdmin) return true;
    if (delegatedServices.isNotEmpty) {
      return delegatedServices.contains(serviceKey);
    }
    switch (serviceKey) {
      case 'merchants_orders':
        return _hasOrdersPerm || _hasMerchantsPerm;
      case 'captains':
        return _hasFleetPerm;
      case 'support_center':
        return _hasSupportPerm;
      case 'finance_ledger':
        return _hasFinancePerm;
      case 'notifications_campaigns':
        return isOperations || isSupport || hasPermission('notifications.send');
      case 'roles_complaints':
        return canManageStaff || _hasSupportPerm;
      case 'merchant_requests':
      case 'rides':
      case 'parcels':
      case 'services_craftsmen':
      case 'market_management':
      case 'services_zones':
      case 'merchant_products':
      case 'central_catalog':
      case 'smart_recipes':
        return isOperations;
      case 'customers':
      case 'store_reviews':
      case 'auto_chat_messages':
      case 'whatsapp':
      case 'craftsman_support':
        return isOperations || isSupport;
      case 'rewards':
      case 'storefront':
        return isOperations || isFinance;
      case 'daily_shift':
        return isFinance || hasAnyPermission(['ledger.view', 'settlements.approve']);
      case 'pricing_finance':
      case 'invoice_design':
        return isFinance || isOperations;
      case 'cloud_database':
        return isSuperAdmin;
      default:
        return false;
    }
  }

  bool get canViewOrders => _hasOrdersPerm || canAccessService('merchants_orders');
  bool get canAssignOrders => hasAnyPermission(['orders.reassign', 'dispatch.manage']);
  bool get canViewFleet => _hasFleetPerm || canAccessService('captains');
  bool get canViewMerchants => _hasMerchantsPerm || canAccessService('merchants_orders');
  bool get canViewSupport => _hasSupportPerm || canAccessService('support_center');
  bool get canInterveneSupport => hasAnyPermission(['complaints.resolve', 'chat.intervene']);
  bool get canViewFinance => _hasFinancePerm || canAccessService('finance_ledger');
  bool get canMutateFinance => hasAnyPermission(['settlements.approve', 'wallet.adjust_with_reason', 'refunds.process', 'coupons.manage']);
  bool get canManageStaff => hasPermission('staff.manage');
  bool get canViewActivity => isSuperAdmin || isOperations || hasPermission('audit.view');
  bool get canSendNotifications => isSuperAdmin || hasPermission('notifications.send') || canAccessService('notifications_campaigns');
}

class OtlobhaAdminApi {
  static const String baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://otlobha.ai.studio',
  );

  static const String _prefAccessKey = 'otlobha_admin_access_token';
  static const String _prefRefreshKey = 'otlobha_admin_refresh_token';
  static const String _prefUserKey = 'otlobha_admin_user_json';
  static const String _prefApiBaseKey = 'otlobha_bg_api_base_url';
  static const Duration _timeout = Duration(seconds: 15);
  static final Random _rng = Random.secure();

  String? _accessToken;
  String? _refreshToken;
  AdminSessionUser? _currentUser;
  Future<bool>? _refreshFuture;

  AdminSessionUser? get currentUser => _currentUser;
  bool get isAuthenticated => (_accessToken ?? '').isNotEmpty && _currentUser != null;

  Map<String, String> get wsHeaders =>
      (_accessToken != null && _accessToken!.isNotEmpty)
          ? {'Authorization': 'Bearer $_accessToken'}
          : const {};

  String get adminWebSocketUrl {
    final uri = Uri.parse(baseUrl);
    final wsScheme = uri.scheme == 'https' ? 'wss' : 'ws';
    return Uri(
      scheme: wsScheme,
      host: uri.host,
      port: uri.hasPort ? uri.port : null,
      path: '/ws/order-chat',
      queryParameters: const {
        'channel': 'admin',
      },
    ).toString();
  }

  static String generateIdempotencyKey() {
    final bytes = List<int>.generate(16, (_) => _rng.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    String hex(int n) => n.toRadixString(16).padLeft(2, '0');
    final h = bytes.map(hex).join();
    return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
  }

  Future<void> restoreSession() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefApiBaseKey, baseUrl);
    _accessToken = prefs.getString(_prefAccessKey);
    _refreshToken = prefs.getString(_prefRefreshKey);
    final rawUser = prefs.getString(_prefUserKey);
    if (rawUser != null && rawUser.isNotEmpty) {
      try {
        final decoded = jsonDecode(rawUser);
        if (decoded is Map<String, dynamic>) {
          _currentUser = AdminSessionUser.fromJson(decoded);
        }
      } catch (_) {}
    }
    if ((_accessToken ?? '').isNotEmpty || (_refreshToken ?? '').isNotEmpty) {
      try {
        await fetchMe();
      } catch (e) {
        if (e is AdminApiException && (e.statusCode == 401 || e.statusCode == 403)) {
          await clearLocalSession();
        }
      }
    }
  }

  Future<void> _saveTokens(String access, String refresh, AdminSessionUser user) async {
    _accessToken = access;
    _refreshToken = refresh;
    _currentUser = user;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefApiBaseKey, baseUrl);
    await prefs.setString(_prefAccessKey, access);
    await prefs.setString(_prefRefreshKey, refresh);
    await prefs.setString(_prefUserKey, jsonEncode(user.toJson()));
  }

  Future<void> clearLocalSession() async {
    _accessToken = null;
    _refreshToken = null;
    _currentUser = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_prefAccessKey);
    await prefs.remove(_prefRefreshKey);
    await prefs.remove(_prefUserKey);
  }

  Future<bool> _tryRefreshToken() async {
    final rt = _refreshToken?.trim() ?? '';
    if (rt.isEmpty) return false;
    if (_refreshFuture != null) return _refreshFuture!;

    final completer = Completer<bool>();
    _refreshFuture = completer.future;
    try {
      final res = await http
          .post(
            Uri.parse('$baseUrl/api/auth/refresh'),
            headers: const {'Content-Type': 'application/json', 'Accept': 'application/json'},
            body: jsonEncode({'refresh_token': rt}),
          )
          .timeout(_timeout);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final tokens = data['tokens'] as Map<String, dynamic>?;
        final nextAccess = tokens?['access_token']?.toString() ?? '';
        final nextRefresh = tokens?['refresh_token']?.toString() ?? rt;
        if (nextAccess.isNotEmpty) {
          _accessToken = nextAccess;
          _refreshToken = nextRefresh;
          final prefs = await SharedPreferences.getInstance();
          await prefs.setString(_prefAccessKey, nextAccess);
          await prefs.setString(_prefRefreshKey, nextRefresh);
          completer.complete(true);
          return true;
        }
      }
      completer.complete(false);
      return false;
    } catch (_) {
      completer.complete(false);
      return false;
    } finally {
      _refreshFuture = null;
    }
  }

  dynamic _parseResponse(http.Response res) {
    final ct = res.headers['content-type'] ?? '';
    final body = utf8.decode(res.bodyBytes);
    dynamic parsed;
    if (ct.contains('application/json') || body.trimLeft().startsWith('{') || body.trimLeft().startsWith('[')) {
      try {
        parsed = jsonDecode(body);
      } catch (_) {}
    }
    if (res.statusCode >= 200 && res.statusCode < 300) {
      return parsed ?? body;
    }
    String message = 'تعذر إتمام الطلب (${res.statusCode})';
    if (parsed is Map && parsed['error'] != null) {
      message = parsed['error'].toString();
    } else if (res.statusCode == 401) {
      message = 'انتهت الجلسة، يرجى تسجيل الدخول مرة أخرى';
    } else if (res.statusCode == 403) {
      message = 'ليس لديك صلاحية لتنفيذ هذا الإجراء';
    }
    throw AdminApiException(message, statusCode: res.statusCode);
  }

  Future<dynamic> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    String? idempotencyKey,
    bool retryOn401 = true,
  }) async {
    Future<http.Response> sendOnce() {
      final headers = <String, String>{
        'Accept': 'application/json',
        if (body != null) 'Content-Type': 'application/json',
        if (_accessToken != null && _accessToken!.isNotEmpty) 'Authorization': 'Bearer $_accessToken',
        if (idempotencyKey != null && idempotencyKey.isNotEmpty) 'Idempotency-Key': idempotencyKey,
      };
      final uri = Uri.parse('$baseUrl$path');
      switch (method) {
        case 'GET':
          return http.get(uri, headers: headers).timeout(_timeout);
        case 'POST':
          return http.post(uri, headers: headers, body: body != null ? jsonEncode(body) : null).timeout(_timeout);
        case 'PATCH':
          return http.patch(uri, headers: headers, body: body != null ? jsonEncode(body) : null).timeout(_timeout);
        case 'PUT':
          return http.put(uri, headers: headers, body: body != null ? jsonEncode(body) : null).timeout(_timeout);
        case 'DELETE':
          return http.delete(uri, headers: headers).timeout(_timeout);
        default:
          throw AdminApiException('Unsupported HTTP method $method');
      }
    }

    try {
      var res = await sendOnce();
      if (res.statusCode == 401 && retryOn401) {
        final refreshed = await _tryRefreshToken();
        if (refreshed) {
          res = await sendOnce();
        }
      }
      return _parseResponse(res);
    } on TimeoutException {
      throw const AdminApiException('انتهت مهلة الاتصال بالخادم، تحقق من الإنترنت');
    } on SocketException {
      throw const AdminApiException('تعذر الاتصال بخادم اطلبها، تحقق من الاتصال');
    } on http.ClientException catch (e) {
      debugPrint('[AdminApi] ClientException: $e');
      throw const AdminApiException('تعذر الاتصال بالخادم حاليًا');
    }
  }

  // ---- Auth ----
  Future<AdminSessionUser> loginAdmin(String identifier, String password) async {
    final data = await _request(
      'POST',
      '/api/auth/admin/login',
      body: {'email': identifier.trim(), 'password': password},
      retryOn401: false,
    ) as Map<String, dynamic>;

    final userMap = Map<String, dynamic>.from(data['user'] as Map);
    final tokens = Map<String, dynamic>.from(data['tokens'] as Map);
    final user = AdminSessionUser.fromJson(userMap);
    await _saveTokens(
      tokens['access_token']?.toString() ?? '',
      tokens['refresh_token']?.toString() ?? '',
      user,
    );
    return user;
  }

  Future<AdminSessionUser> fetchMe() async {
    final data = await _request('GET', '/api/auth/me') as Map<String, dynamic>;
    final userMap = Map<String, dynamic>.from(data['user'] as Map);
    final user = AdminSessionUser.fromJson(userMap);
    _currentUser = user;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefUserKey, jsonEncode(user.toJson()));
    return user;
  }

  Future<void> logout({String? fcmToken, String? deviceId}) async {
    try {
      await _request('POST', '/api/auth/logout', body: {
        if (fcmToken != null && fcmToken.isNotEmpty) 'fcm_token': fcmToken,
        if (deviceId != null && deviceId.isNotEmpty) 'device_id': deviceId,
      });
    } catch (_) {}
    await clearLocalSession();
  }

  // ---- Push Registration ----
  Future<bool> registerPushDevice({
    required String fcmToken,
    required String deviceId,
    String? appVersion,
    String? deviceLabel,
  }) async {
    if (!isAuthenticated) return false;
    final res = await _request('POST', '/api/mobile/push/register', body: {
      'fcm_token': fcmToken,
      'device_id': deviceId,
      'platform': Platform.isIOS ? 'ios' : 'android',
      if (appVersion != null) 'app_version': appVersion,
      if (deviceLabel != null) 'device_label': deviceLabel,
    });
    return res is Map && res['ok'] == true;
  }

  Future<void> unregisterPushDevice({String? fcmToken, String? deviceId}) async {
    if (!isAuthenticated) return;
    await _request('POST', '/api/mobile/push/unregister', body: {
      if (fcmToken != null) 'fcm_token': fcmToken,
      if (deviceId != null) 'device_id': deviceId,
    });
  }

  // ---- Dashboard & Search ----
  Future<Map<String, dynamic>> fetchDashboard() async {
    final res = Map<String, dynamic>.from(await _request('GET', '/api/admin/dashboard') as Map);
    if (res['dashboard'] is Map) {
      return Map<String, dynamic>.from(res['dashboard'] as Map);
    }
    return res;
  }

  Future<Map<String, dynamic>> unifiedSearch(String query) async {
    final encoded = Uri.encodeQueryComponent(query.trim());
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/search?q=$encoded') as Map);
  }

  // ---- Orders & Dispatch ----
  Future<List<Map<String, dynamic>>> fetchOrders({String status = 'all', String q = '', int limit = 100}) async {
    final params = <String>[
      'paginated=1',
      'limit=$limit',
      if (status.isNotEmpty && status != 'all') 'status=${Uri.encodeQueryComponent(status)}',
      if (q.trim().isNotEmpty) 'q=${Uri.encodeQueryComponent(q.trim())}',
    ];
    final res = await _request('GET', '/api/orders?${params.join('&')}') as Map<String, dynamic>;
    final items = res['items'] as List? ?? [];
    return items.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> fetchOrderDetails(String orderId) async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/orders/$orderId/details') as Map);
  }

  Future<Map<String, dynamic>> assignCaptainToOrder(
    String orderId, {
    String? captainId,
    bool assignBest = false,
    String? expectedCaptainId,
    String? expectedStatus,
    String? reason,
  }) async {
    return Map<String, dynamic>.from(
      await _request(
        'POST',
        '/api/admin/orders/$orderId/assign',
        idempotencyKey: generateIdempotencyKey(),
        body: {
          if (captainId != null) 'captain_id': captainId,
          if (assignBest) 'assign_best_captain': true,
          if (expectedCaptainId != null) 'expected_captain_id': expectedCaptainId,
          if (expectedStatus != null) 'expected_status': expectedStatus,
          if (reason != null && reason.isNotEmpty) 'reason': reason,
        },
      ) as Map,
    );
  }

  Future<Map<String, dynamic>> updateAdminOrder(String orderId, Map<String, dynamic> payload) async {
    return Map<String, dynamic>.from(
      await _request('PATCH', '/api/admin/orders/$orderId', body: payload) as Map,
    );
  }

  // ---- Smart Alerts & Escalations ----
  Future<Map<String, dynamic>> fetchAlerts({String status = 'active', String severity = 'all'}) async {
    return Map<String, dynamic>.from(
      await _request('GET', '/api/admin/alerts?status=${Uri.encodeQueryComponent(status)}&severity=${Uri.encodeQueryComponent(severity)}') as Map,
    );
  }

  Future<Map<String, dynamic>> triggerAlertSweep() async {
    return Map<String, dynamic>.from(await _request('POST', '/api/admin/alerts/sweep') as Map);
  }

  Future<Map<String, dynamic>> ackAlert(String alertId, {String? note}) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/admin/alerts/$alertId/ack', body: {if (note != null) 'note': note}) as Map,
    );
  }

  Future<Map<String, dynamic>> resolveAlert(String alertId, {String? actionTaken}) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/admin/alerts/$alertId/resolve', body: {if (actionTaken != null) 'action_taken': actionTaken}) as Map,
    );
  }

  Future<Map<String, dynamic>> escalateAlert(String alertId, {String targetRole = 'super_admin', String? note}) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/admin/alerts/$alertId/escalate', body: {
        'target_role': targetRole,
        if (note != null) 'note': note,
      }) as Map,
    );
  }

  Future<Map<String, dynamic>> fetchAlertSettings() async {
    final res = await _request('GET', '/api/admin/alert-settings') as Map<String, dynamic>;
    return Map<String, dynamic>.from(res['settings'] as Map);
  }

  Future<Map<String, dynamic>> updateAlertSettings(Map<String, dynamic> settings) async {
    final res = await _request('PUT', '/api/admin/alert-settings', body: settings) as Map<String, dynamic>;
    return Map<String, dynamic>.from(res['settings'] as Map);
  }

  // ---- Fleet (Captains) & Stores (Merchants) ----
  Future<Map<String, dynamic>> fetchCaptainsOverview() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/captains/overview') as Map);
  }

  Future<void> reviewCaptain(String captainId, {required String verificationStatus, String? rejectionReason}) async {
    await _request('PATCH', '/api/captains/$captainId/status', body: {
      'verification_status': verificationStatus,
      if (rejectionReason != null) 'rejection_reason': rejectionReason,
    });
  }

  Future<Map<String, dynamic>> fetchMerchantsOverview() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/merchants/overview') as Map);
  }

  Future<void> updateMerchantAdmin(String merchantId, Map<String, dynamic> payload) async {
    await _request('PATCH', '/api/merchants/$merchantId', body: payload);
  }

  // تغيير رقم التاجر/الكابتن من الإدارة، والسيرفر بيبعت إشعار لصاحب الرقم.
  Future<void> changeMerchantPhone(String merchantId, String phone) async {
    await _request('PATCH', '/api/admin/merchants/$merchantId/phone', body: {'phone': phone});
  }

  Future<void> changeCaptainPhone(String captainId, String phone) async {
    await _request('PATCH', '/api/admin/captains/$captainId/phone', body: {'phone': phone});
  }

  // ---- Support, Complaints & Chats ----
  Future<Map<String, dynamic>> fetchSupportOverview() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/support/overview') as Map);
  }

  Future<void> updateComplaint(String complaintId, {required String status, String? resolutionNotes}) async {
    await _request('PATCH', '/api/complaints/$complaintId', body: {
      'status': status,
      if (resolutionNotes != null) 'resolution_notes': resolutionNotes,
    });
  }

  Future<void> escalateComplaint(String complaintId, {String targetRole = 'operations_manager', String? reason}) async {
    await _request('POST', '/api/admin/support/complaints/$complaintId/escalate', body: {
      'target_role': targetRole,
      if (reason != null) 'reason': reason,
    });
  }

  Future<Map<String, dynamic>> fetchTicketMessages(String ticketId) async {
    return Map<String, dynamic>.from(await _request('GET', '/api/support/tickets/$ticketId/messages') as Map);
  }

  Future<Map<String, dynamic>> postTicketMessage(String ticketId, String text) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/support/tickets/$ticketId/messages', body: {'message_text': text}) as Map,
    );
  }

  Future<void> updateTicketStatus(String ticketId, String status) async {
    await _request('PATCH', '/api/support/tickets/$ticketId', body: {'status': status});
  }

  Future<Map<String, dynamic>> fetchOrderChat(String orderId) async {
    return Map<String, dynamic>.from(await _request('GET', '/api/orders/$orderId/chat') as Map);
  }

  Future<Map<String, dynamic>> postOrderChat(String orderId, String messageText) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/orders/$orderId/chat', body: {'message_text': messageText}) as Map,
    );
  }

  // ---- Finance, Ledger, Settlements, Coupons & Reports ----
  Future<Map<String, dynamic>> fetchFinanceLedger() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/finance/ledger') as Map);
  }

  Future<void> updateSettlement(String settlementId, String status) async {
    await _request('PATCH', '/api/finance/settlements/$settlementId', body: {'status': status});
  }

  Future<void> adjustWallet({
    required String walletId,
    required String direction,
    required double amount,
    required String reason,
  }) async {
    await _request('POST', '/api/finance/wallet-adjust', body: {
      'wallet_id': walletId,
      'direction': direction,
      'amount': amount,
      'reason': reason,
      'idempotency_key': generateIdempotencyKey(),
    });
  }

  Future<List<Map<String, dynamic>>> fetchCoupons() async {
    final res = await _request('GET', '/api/coupons') as List<dynamic>;
    return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<void> toggleCoupon(String couponId, bool isActive) async {
    await _request('PATCH', '/api/coupons/$couponId', body: {'is_active': isActive});
  }

  Future<Map<String, dynamic>> fetchReportsSummary() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/reports/summary') as Map);
  }

  Future<Uint8List> downloadExcelReportBytes(String type) async {
    final uri = Uri.parse('$baseUrl/api/admin/reports/export.xlsx?type=${Uri.encodeQueryComponent(type)}');
    var res = await http.get(
      uri,
      headers: {
        if (_accessToken != null && _accessToken!.isNotEmpty) 'Authorization': 'Bearer $_accessToken',
      },
    ).timeout(const Duration(seconds: 30));

    if (res.statusCode == 401 && await _tryRefreshToken()) {
      res = await http.get(
        uri,
        headers: {
          if (_accessToken != null && _accessToken!.isNotEmpty) 'Authorization': 'Bearer $_accessToken',
        },
      ).timeout(const Duration(seconds: 30));
    }

    if (res.statusCode >= 200 && res.statusCode < 300) {
      return res.bodyBytes;
    }
    throw AdminApiException('تعذر تصدير تقرير Excel (${res.statusCode})', statusCode: res.statusCode);
  }

  Future<Uri?> createExcelReportDownloadUri(String type) async {
    try {
      final res = await _request(
        'POST',
        '/api/admin/reports/export-link',
        body: {'type': type},
      );
      if (res is Map) {
        final path = (res['download_path'] ?? '').toString().trim();
        if (path.isNotEmpty) {
          final normalizedBase = baseUrl.endsWith('/') ? baseUrl.substring(0, baseUrl.length - 1) : baseUrl;
          return Uri.parse(path.startsWith('http') ? path : '$normalizedBase$path');
        }
      }
    } catch (_) {
      // Optional fallback link; direct bytes save still works independently
    }
    return null;
  }

  // ---- Super Admin Staff RBAC & Activity ----
  Future<List<Map<String, dynamic>>> fetchRbacRoles() async {
    final res = await _request('GET', '/api/admin/rbac/roles') as Map<String, dynamic>;
    final list = res['roles'] as List? ?? [];
    return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> fetchStaffUsers() async {
    final res = await _request('GET', '/api/admin/users') as List<dynamic>;
    return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> fetchDelegatableServices() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/rbac/services') as Map);
  }

  Future<Map<String, dynamic>> createStaffUser({
    required String fullName,
    required String email,
    required String password,
    required String roleCode,
    List<String>? customPermissions,
    List<String>? delegatedServices,
  }) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/admin/users', body: {
        'full_name': fullName,
        'email': email,
        'password': password,
        'role_code': roleCode,
        if (customPermissions != null && customPermissions.isNotEmpty) 'permissions': customPermissions,
        if (delegatedServices != null) 'delegated_services': delegatedServices,
      }) as Map,
    );
  }

  Future<Map<String, dynamic>> updateStaffUser(String userId, Map<String, dynamic> payload) async {
    return Map<String, dynamic>.from(
      await _request('PATCH', '/api/admin/users/$userId', body: payload) as Map,
    );
  }

  Future<void> deleteStaffUser(String userId) async {
    await _request('DELETE', '/api/admin/users/$userId');
  }

  Future<List<Map<String, dynamic>>> fetchActivityLogs({String actor = '', String role = 'all'}) async {
    final params = <String>[
      if (actor.trim().isNotEmpty) 'actor=${Uri.encodeQueryComponent(actor.trim())}',
      if (role.isNotEmpty && role != 'all') 'role=${Uri.encodeQueryComponent(role)}',
    ];
    final q = params.isNotEmpty ? '?${params.join('&')}' : '';
    final res = await _request('GET', '/api/admin/activity$q') as Map<String, dynamic>;
    final logs = res['logs'] as List? ?? [];
    return logs.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> fetchSystemSettings() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/system/settings') as Map);
  }

  // ---- Operational Tasks & Super Admin Assignment ----
  Future<List<Map<String, dynamic>>> fetchTaskAssignees(String taskType) async {
    final res = await _request(
      'GET',
      '/api/admin/tasks/assignees?task_type=${Uri.encodeQueryComponent(taskType)}',
    ) as Map<String, dynamic>;
    final list = res['assignees'] as List? ?? [];
    return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> fetchTasks({
    String status = 'all',
    String taskType = 'all',
    bool onlyMine = false,
  }) async {
    final params = <String>[
      if (status.isNotEmpty && status != 'all') 'status=${Uri.encodeQueryComponent(status)}',
      if (taskType.isNotEmpty && taskType != 'all') 'task_type=${Uri.encodeQueryComponent(taskType)}',
      if (onlyMine) 'mine=1',
    ];
    final suffix = params.isNotEmpty ? '?${params.join('&')}' : '';
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/tasks$suffix') as Map);
  }

  Future<Map<String, dynamic>> fetchTaskDetail(String taskId) async {
    return Map<String, dynamic>.from(
      await _request('GET', '/api/admin/tasks/${Uri.encodeComponent(taskId)}') as Map,
    );
  }

  Future<Map<String, dynamic>> createTask({
    required String titleAr,
    required String descriptionAr,
    required String taskType,
    required String priority,
    required String assignedToId,
    int? dueInMinutes,
    String? relatedOrderId,
    String? relatedAlertId,
  }) async {
    return Map<String, dynamic>.from(
      await _request(
        'POST',
        '/api/admin/tasks',
        idempotencyKey: generateIdempotencyKey(),
        body: {
          'title_ar': titleAr.trim(),
          'description_ar': descriptionAr.trim(),
          'task_type': taskType,
          'priority': priority,
          'assigned_to_id': assignedToId,
          if (dueInMinutes != null && dueInMinutes > 0) 'due_in_minutes': dueInMinutes,
          if (relatedOrderId != null && relatedOrderId.trim().isNotEmpty)
            'related_order_id': relatedOrderId.trim(),
          if (relatedAlertId != null && relatedAlertId.trim().isNotEmpty)
            'related_alert_id': relatedAlertId.trim(),
        },
      ) as Map,
    );
  }

  Future<Map<String, dynamic>> updateTask(String taskId, Map<String, dynamic> payload) async {
    return Map<String, dynamic>.from(
      await _request('PATCH', '/api/admin/tasks/${Uri.encodeComponent(taskId)}', body: payload) as Map,
    );
  }

  // ---- Admin Notifications Inbox ----
  Future<List<Map<String, dynamic>>> fetchAdminNotifications() async {
    final res = await _request('GET', '/api/mobile/notifications?app=admin');
    if (res is List) {
      return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return const [];
  }

  Future<void> markAdminNotificationRead(String id) async {
    await _request('PATCH', '/api/mobile/notifications/${Uri.encodeComponent(id)}/read');
  }

  Future<void> markAllAdminNotificationsRead() async {
    await _request('PATCH', '/api/mobile/notifications/read-all', body: {
      'app': 'admin',
      if (_currentUser != null) 'recipient_id': _currentUser!.id,
    });
  }

  // ---- Notifications & Campaigns Broadcaster (Customers / Captains / Merchants / Admins) ----
  Future<Map<String, dynamic>> fetchFcmStatus({bool probe = false}) async {
    return Map<String, dynamic>.from(
      await _request('GET', '/api/notifications/fcm-status${probe ? '?probe=1' : ''}') as Map,
    );
  }

  Future<List<Map<String, dynamic>>> fetchNotificationsHistory() async {
    final res = await _request('GET', '/api/notifications');
    if (res is List) {
      return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return const [];
  }

  Future<Map<String, dynamic>> sendNotificationCampaign({
    required String titleAr,
    required String bodyAr,
    required String targetAudience,
    String targetZone = 'الكل',
    String? targetRecipientId,
    String? targetRecipientName,
    String? category,
    String? deepLink,
  }) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/notifications', body: {
        'title_ar': titleAr.trim(),
        'body_ar': bodyAr.trim(),
        'target_audience': targetAudience,
        'target_zone': targetZone,
        if (targetRecipientId != null && targetRecipientId.trim().isNotEmpty)
          'target_recipient_id': targetRecipientId.trim(),
        if (targetRecipientName != null && targetRecipientName.trim().isNotEmpty)
          'target_recipient_name': targetRecipientName.trim(),
        if (category != null && category.trim().isNotEmpty) 'category': category.trim(),
        if (deepLink != null && deepLink.trim().isNotEmpty) 'deep_link': deepLink.trim(),
      }) as Map,
    );
  }

  Future<Map<String, dynamic>> deleteNotification(String id) async {
    return Map<String, dynamic>.from(
      await _request('DELETE', '/api/notifications/${Uri.encodeComponent(id)}') as Map,
    );
  }

  Future<Map<String, dynamic>> clearNotifications({String? targetApp, int keep = 0}) async {
    final q = <String>[];
    if (targetApp != null && targetApp.trim().isNotEmpty) {
      q.add('target_app=${Uri.encodeQueryComponent(targetApp.trim())}');
    }
    q.add('keep=$keep');
    return Map<String, dynamic>.from(
      await _request('DELETE', '/api/notifications?${q.join('&')}') as Map,
    );
  }

  // ---- Services & Manzala Zones ----
  Future<List<Map<String, dynamic>>> fetchServices() async {
    final res = await _request('GET', '/api/services');
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<void> toggleService(String serviceKey, bool isEnabled) async {
    await _request('PATCH', '/api/services/${Uri.encodeComponent(serviceKey)}', body: {
      'is_enabled': isEnabled,
    });
  }

  Future<void> updateService(String serviceKey, Map<String, dynamic> payload) async {
    await _request('PATCH', '/api/services/${Uri.encodeComponent(serviceKey)}', body: payload);
  }

  Future<List<Map<String, dynamic>>> fetchZones() async {
    final res = await _request('GET', '/api/zones');
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<void> createZone({
    required String nameAr,
    required String zoneType,
    required double baseDeliveryFee,
    required double perKmFee,
    required double radiusKm,
  }) async {
    await _request('POST', '/api/zones', body: {
      'name_ar': nameAr.trim(),
      'zone_type': zoneType,
      'base_delivery_fee': baseDeliveryFee,
      'per_km_fee': perKmFee,
      'radius_km': radiusKm,
    });
  }

  Future<void> updateZone(String zoneId, Map<String, dynamic> payload) async {
    await _request('PATCH', '/api/zones/${Uri.encodeComponent(zoneId)}', body: payload);
  }

  // ---- Group 1: Core & Store Linking Services ----
  Future<Map<String, dynamic>> fetchMasterProducts({String q = '', int limit = 60}) async {
    final qp = <String>['limit=$limit'];
    if (q.trim().isNotEmpty) qp.add('q=${Uri.encodeQueryComponent(q.trim())}');
    final res = await _request('GET', '/api/admin/master-products?${qp.join('&')}');
    if (res is Map) return Map<String, dynamic>.from(res);
    return {'items': res is List ? res : []};
  }

  Future<Map<String, dynamic>> fetchMatchingRequests({String status = 'pending'}) async {
    final res = await _request('GET', '/api/admin/matching-requests?status=${Uri.encodeQueryComponent(status)}');
    if (res is Map) return Map<String, dynamic>.from(res);
    return {'items': res is List ? res : []};
  }

  Future<void> reviewMatchingRequest(String id, {required String action, String? note}) async {
    await _request('POST', '/api/admin/matching-requests/${Uri.encodeComponent(id)}/review', body: {
      'action': action,
      if (note != null && note.isNotEmpty) 'review_note': note,
    });
  }

  Future<List<Map<String, dynamic>>> fetchProducts({String q = '', int limit = 80}) async {
    final qp = <String>['limit=$limit'];
    if (q.trim().isNotEmpty) qp.add('q=${Uri.encodeQueryComponent(q.trim())}');
    final res = await _request('GET', '/api/products?${qp.join('&')}');
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    if (res is Map && res['items'] is List) {
      return (res['items'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return const [];
  }

  Future<List<Map<String, dynamic>>> fetchCategories() async {
    final res = await _request('GET', '/api/categories');
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<void> updateProduct(String productId, Map<String, dynamic> payload) async {
    await _request('PATCH', '/api/products/${Uri.encodeComponent(productId)}', body: payload);
  }

  Future<List<Map<String, dynamic>>> fetchRecipes() async {
    final res = await _request('GET', '/api/admin/recipes');
    if (res is Map && res['recipes'] is List) {
      return (res['recipes'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<void> toggleRecipe(String recipeId, bool isActive) async {
    await _request('PATCH', '/api/admin/recipes/${Uri.encodeComponent(recipeId)}/toggle', body: {
      'is_active': isActive,
    });
  }

  Future<void> deleteRecipe(String recipeId) async {
    await _request('DELETE', '/api/admin/recipes/${Uri.encodeComponent(recipeId)}');
  }

  Future<Map<String, dynamic>> fetchInvoiceDesign() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/invoice-design') as Map);
  }

  Future<Map<String, dynamic>> updateInvoiceDesign(Map<String, dynamic> payload) async {
    return Map<String, dynamic>.from(await _request('PUT', '/api/invoice-design', body: payload) as Map);
  }

  // ---- Group 2: Operations & Customers Services ----
  Future<Map<String, dynamic>> fetchMerchantApplications({String status = 'all', String q = ''}) async {
    final qp = <String>['status=${Uri.encodeQueryComponent(status)}'];
    if (q.trim().isNotEmpty) qp.add('q=${Uri.encodeQueryComponent(q.trim())}');
    return Map<String, dynamic>.from(
      await _request('GET', '/api/admin/merchant-onboarding/applications?${qp.join('&')}') as Map,
    );
  }

  Future<void> decideMerchantApplication(
    String id, {
    required String action,
    String? reviewNote,
    String? rejectionReason,
  }) async {
    await _request('POST', '/api/admin/merchant-onboarding/applications/${Uri.encodeComponent(id)}/decision', body: {
      'action': action,
      if (reviewNote != null && reviewNote.isNotEmpty) 'review_note': reviewNote,
      if (rejectionReason != null && rejectionReason.isNotEmpty) 'rejection_reason': rejectionReason,
    });
  }

  Future<Map<String, dynamic>> fetchStoreReviewsOverview() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/store-reviews/overview') as Map);
  }

  Future<List<Map<String, dynamic>>> fetchStoreReviews({String status = 'all', String q = ''}) async {
    final qp = <String>['status=${Uri.encodeQueryComponent(status)}'];
    if (q.trim().isNotEmpty) qp.add('q=${Uri.encodeQueryComponent(q.trim())}');
    final res = await _request('GET', '/api/admin/store-reviews?${qp.join('&')}') as Map<String, dynamic>;
    final list = res['reviews'] as List? ?? [];
    return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<void> moderateStoreReview(String type, String id, {required String status, String? reason}) async {
    await _request(
      'PATCH',
      '/api/admin/store-reviews/${Uri.encodeComponent(type)}/${Uri.encodeComponent(id)}/moderate',
      body: {
        'status': status,
        if (reason != null && reason.isNotEmpty) 'reason': reason,
      },
    );
  }

  Future<List<Map<String, dynamic>>> fetchReviewReports({String status = 'open'}) async {
    final res = await _request('GET', '/api/admin/review-reports?status=${Uri.encodeQueryComponent(status)}')
        as Map<String, dynamic>;
    final list = res['reports'] as List? ?? [];
    return list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<void> resolveReviewReport(String reportId, {required String status, bool hideReview = false}) async {
    await _request('PATCH', '/api/admin/review-reports/${Uri.encodeComponent(reportId)}', body: {
      'status': status,
      'hide_review': hideReview,
    });
  }

  Future<Map<String, dynamic>> fetchRidesDashboard() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/rides/dashboard') as Map);
  }

  Future<List<Map<String, dynamic>>> fetchRidesTrips({String status = 'all'}) async {
    final q = status != 'all' ? '?status=${Uri.encodeQueryComponent(status)}' : '';
    final res = await _request('GET', '/api/admin/rides/trips$q');
    if (res is Map && res['trips'] is List) {
      return (res['trips'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<List<Map<String, dynamic>>> fetchRidesDisputes() async {
    final res = await _request('GET', '/api/admin/rides/disputes');
    if (res is Map && res['disputes'] is List) {
      return (res['disputes'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<void> resolveRideDispute(String id, {required String status, String? note}) async {
    await _request('PATCH', '/api/admin/rides/disputes/${Uri.encodeComponent(id)}', body: {
      'status': status,
      if (note != null && note.isNotEmpty) 'resolution_notes': note,
    });
  }

  Future<void> cancelTrip(String tripId, {String? reason}) async {
    await _request('POST', '/api/rides/${Uri.encodeComponent(tripId)}/cancel', body: {
      if (reason != null && reason.isNotEmpty) 'reason': reason,
    });
  }

  Future<Map<String, dynamic>> fetchRideEligibleCaptains(String tripId) async {
    final res = await _request('GET', '/api/admin/rides/trips/${Uri.encodeComponent(tripId)}/eligible-captains');
    return res is Map ? Map<String, dynamic>.from(res) : <String, dynamic>{};
  }

  Future<Map<String, dynamic>> assignRideCaptain(String tripId, {String? captainId}) async {
    final res = await _request('POST', '/api/admin/rides/trips/${Uri.encodeComponent(tripId)}/assign', body: {
      if (captainId != null && captainId.isNotEmpty) 'captain_id': captainId,
      'assign_best_captain': captainId == null || captainId.isEmpty,
    });
    return res is Map ? Map<String, dynamic>.from(res) : <String, dynamic>{};
  }

  Future<List<Map<String, dynamic>>> fetchParcels() async {
    final res = await _request('GET', '/api/mobile/parcels');
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    if (res is Map && res['parcels'] is List) {
      return (res['parcels'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is Map && res['items'] is List) {
      return (res['items'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return const [];
  }

  Future<List<Map<String, dynamic>>> fetchHomeServiceCategories() async {
    final res = await _request('GET', '/api/admin/home-services/categories');
    if (res is Map && res['categories'] is List) {
      return (res['categories'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<List<Map<String, dynamic>>> fetchHomeServiceProviders({String status = 'all'}) async {
    final q = status != 'all' ? '?status=${Uri.encodeQueryComponent(status)}' : '';
    final res = await _request('GET', '/api/admin/home-services/providers$q');
    if (res is Map && res['providers'] is List) {
      return (res['providers'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<void> reviewHomeServiceProvider(String id, {required String status, String? reason}) async {
    await _request('PATCH', '/api/admin/home-services/providers/${Uri.encodeComponent(id)}/review', body: {
      'status': status,
      if (reason != null && reason.isNotEmpty) 'rejection_reason': reason,
    });
  }

  Future<List<Map<String, dynamic>>> fetchHomeServiceRequests() async {
    final res = await _request('GET', '/api/home-services/requests');
    if (res is Map && res['requests'] is List) {
      return (res['requests'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<List<Map<String, dynamic>>> fetchCustomers({String q = ''}) async {
    final suffix = q.trim().isNotEmpty ? '?q=${Uri.encodeQueryComponent(q.trim())}' : '';
    final res = await _request('GET', '/api/admin/customers$suffix');
    if (res is Map && res['customers'] is List) {
      return (res['customers'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<Map<String, dynamic>> fetchCustomerDetail(String customerId) async {
    return Map<String, dynamic>.from(
      await _request('GET', '/api/admin/customers/${Uri.encodeComponent(customerId)}') as Map,
    );
  }

  Future<List<Map<String, dynamic>>> fetchMarketListings() async {
    final res = await _request('GET', '/api/market');
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    if (res is Map && res['items'] is List) {
      return (res['items'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    }
    return const [];
  }

  Future<void> moderateMarketListing(String id, {required String status, String? reason}) async {
    await _request('PATCH', '/api/market/${Uri.encodeComponent(id)}/moderate', body: {
      'moderation_status': status,
      if (reason != null && reason.isNotEmpty) 'reason': reason,
    });
  }

  // ---- سوق اطلبها (إدارة السوق — أحمد) عقد API 2026-12-25 ----

  /// نظرة عامة: {pending, approved, reports, support, settings}
  Future<Map<String, dynamic>> fetchMarketAdminOverview() async {
    final res = await _request('GET', '/api/market/admin/overview');
    return res is Map ? Map<String, dynamic>.from(res) : <String, dynamic>{};
  }

  Future<void> deleteMarketListing(String id) async {
    await _request('DELETE', '/api/market/${Uri.encodeComponent(id)}');
  }

  /// إعدادات السوق: مدة العرض ومدة المسح بعد التوقف (بالأيام).
  Future<Map<String, dynamic>> updateMarketSettings({
    required int displayDays,
    required int purgeAfterDays,
  }) async {
    final res = await _request('PUT', '/api/market/settings', body: {
      'display_days': displayDays,
      'purge_after_days': purgeAfterDays,
    });
    return res is Map ? Map<String, dynamic>.from(res) : <String, dynamic>{};
  }

  Future<void> updateMarketReport(String reportId, String status) async {
    await _request('PATCH', '/api/market/reports/${Uri.encodeComponent(reportId)}', body: {
      'status': status,
    });
  }

  /// كل محادثات دعم السوق.
  Future<List<Map<String, dynamic>>> fetchMarketSupportThreads() async {
    final res = await _request('GET', '/api/market/admin/support');
    final list = res is List
        ? res
        : res is Map
            ? (res['threads'] ?? res['support'] ?? res['items'] ?? const [])
            : const [];
    return (list as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  /// رسائل محادثة دعم عميل واحد (من محادثته مع دعم السوق).
  Future<List<Map<String, dynamic>>> fetchMarketSupportMessages(String customerId) async {
    final res = await _request(
        'GET', '/api/market/admin/support/${Uri.encodeComponent(customerId)}/messages');
    final list = res is List
        ? res
        : res is Map
            ? (res['messages'] ?? const [])
            : const [];
    return (list as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  /// الرد على دعم السوق — أحمد بيرد من حساب جمعة الإداري.
  Future<void> sendMarketSupportMessage(String customerId, String body) async {
    await _request('POST', '/api/market/admin/support/${Uri.encodeComponent(customerId)}/messages',
        body: {'body': body, 'sender_name': 'أحمد'});
  }

  Future<Map<String, dynamic>> fetchAutoChatConfig() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/auto-chat-config') as Map);
  }

  Future<Map<String, dynamic>> updateAutoChatConfig(Map<String, dynamic> payload) async {
    return Map<String, dynamic>.from(
      await _request('PUT', '/api/admin/auto-chat-config', body: payload) as Map,
    );
  }

  Future<void> reviewCaptainDoc(String docId, {required String status, String? note}) async {
    await _request('PATCH', '/api/captain-docs/${Uri.encodeComponent(docId)}', body: {
      'status': status,
      if (note != null && note.isNotEmpty) 'note': note,
    });
  }

  // ---- Group 3: Pricing, Dispatch, Financial Model & Cloud Database ----
  Future<List<Map<String, dynamic>>> fetchPricingRules() async {
    final res = await _request('GET', '/api/pricing');
    if (res is List) return res.map((e) => Map<String, dynamic>.from(e as Map)).toList();
    return const [];
  }

  Future<void> updatePricingRule(String id, Map<String, dynamic> payload) async {
    await _request('PUT', '/api/pricing/${Uri.encodeComponent(id)}', body: payload);
  }

  Future<Map<String, dynamic>> fetchDispatchConfig() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/dispatch-config') as Map);
  }

  Future<Map<String, dynamic>> updateDispatchConfig(Map<String, dynamic> payload) async {
    return Map<String, dynamic>.from(await _request('PUT', '/api/dispatch-config', body: payload) as Map);
  }

  Future<Map<String, dynamic>> fetchFinancialModel() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/financial-model') as Map);
  }

  Future<Map<String, dynamic>> updateFinancialModel(Map<String, dynamic> payload) async {
    return Map<String, dynamic>.from(await _request('PUT', '/api/financial-model', body: payload) as Map);
  }

  Future<Map<String, dynamic>> fetchCloudSyncStatus() async {
    return Map<String, dynamic>.from(await _request('GET', '/api/admin/cloud-sync/status') as Map);
  }

  Future<Map<String, dynamic>> markCloudSynced() async {
    return Map<String, dynamic>.from(await _request('POST', '/api/admin/cloud-sync/mark-synced') as Map);
  }

  Future<void> createCoupon(Map<String, dynamic> payload) async {
    await _request('POST', '/api/coupons', body: payload);
  }

  // ---- Captain Prepaid Wallets & Top-Up Chat (Vodafone Cash / InstaPay) ----
  Future<Map<String, dynamic>> fetchCaptainWallets() async {
    final res = await _request('GET', '/api/admin/captain-wallets');
    if (res is Map) return Map<String, dynamic>.from(res);
    return {'captains': [], 'payment_settings': {}};
  }

  Future<Map<String, dynamic>> fetchCaptainWalletDetail(String captainId) async {
    final res = await _request('GET', '/api/admin/captain-wallets/${Uri.encodeComponent(captainId)}');
    if (res is Map) return Map<String, dynamic>.from(res);
    return {};
  }

  Future<Map<String, dynamic>> sendCaptainWalletChat(String captainId, String messageText) async {
    final res = await _request(
      'POST',
      '/api/admin/captain-wallets/${Uri.encodeComponent(captainId)}/chat',
      body: {'message_text': messageText.trim()},
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> creditCaptainWallet(
    String captainId, {
    required double amount,
    String direction = 'credit',
    String paymentMethod = 'vodafone_cash',
    String? reason,
    String? chatMessageId,
  }) async {
    final res = await _request(
      'POST',
      '/api/admin/captain-wallets/${Uri.encodeComponent(captainId)}/credit',
      body: {
        'amount': amount,
        'direction': direction,
        'payment_method': paymentMethod,
        if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
        if (chatMessageId != null && chatMessageId.trim().isNotEmpty) 'chat_message_id': chatMessageId.trim(),
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> rejectCaptainWalletTopup(
    String captainId,
    String msgId, {
    String? reason,
  }) async {
    final res = await _request(
      'POST',
      '/api/admin/captain-wallets/${Uri.encodeComponent(captainId)}/chat/${Uri.encodeComponent(msgId)}/reject',
      body: {
        if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  // ---- Rapid Product Pricing Center (مركز التسعير السريع) ----
  Future<Map<String, dynamic>> fetchRapidPricingProducts({
    String? merchantId,
    String? categoryId,
    String? q,
    String? filter,
    int page = 1,
    int limit = 50,
  }) async {
    final qp = <String, String>{
      'page': '$page',
      'limit': '$limit',
    };
    if (merchantId != null && merchantId.isNotEmpty && merchantId != 'all') {
      qp['merchant_id'] = merchantId;
    }
    if (categoryId != null && categoryId.isNotEmpty && categoryId != 'all') {
      qp['category_id'] = categoryId;
    }
    if (q != null && q.trim().isNotEmpty) {
      qp['q'] = q.trim();
    }
    if (filter != null && filter.isNotEmpty && filter != 'all') {
      qp['filter'] = filter;
    }
    final query = Uri(queryParameters: qp).query;
    final res = await _request('GET', '/api/admin/rapid-pricing/products?$query');
    if (res is Map) return Map<String, dynamic>.from(res);
    return {'items': const [], 'total': 0, 'page': page, 'total_pages': 1, 'summary': {}};
  }

  Future<Map<String, dynamic>> rapidUpdateProductPrice(
    String productId, {
    double? basePrice,
    double? salePrice,
    bool clearSalePrice = false,
    bool? isAvailable,
    bool? isOffer,
    String? reason,
  }) async {
    final body = <String, dynamic>{};
    if (basePrice != null) body['base_price'] = basePrice;
    if (clearSalePrice) {
      body['sale_price'] = null;
    } else if (salePrice != null) {
      body['sale_price'] = salePrice;
    }
    if (isAvailable != null) body['is_available'] = isAvailable;
    if (isOffer != null) body['is_offer'] = isOffer;
    if (reason != null && reason.trim().isNotEmpty) body['reason'] = reason.trim();

    final res = await _request(
      'PATCH',
      '/api/admin/rapid-pricing/${Uri.encodeComponent(productId)}',
      body: body,
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> previewRapidBulkPricing({
    String? merchantId,
    String? categoryId,
    String? q,
    String? filter,
    List<String>? productIds,
    required String mode,
    required double value,
    String rounding = '0.5',
  }) async {
    final res = await _request(
      'POST',
      '/api/admin/rapid-pricing/bulk-preview',
      body: {
        if (merchantId != null && merchantId.isNotEmpty && merchantId != 'all') 'merchant_id': merchantId,
        if (categoryId != null && categoryId.isNotEmpty && categoryId != 'all') 'category_id': categoryId,
        if (q != null && q.trim().isNotEmpty) 'q': q.trim(),
        if (filter != null && filter.isNotEmpty && filter != 'all') 'filter': filter,
        if (productIds != null && productIds.isNotEmpty) 'product_ids': productIds,
        'mode': mode,
        'value': value,
        'rounding': rounding,
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> applyRapidBulkPricing({
    String? merchantId,
    String? categoryId,
    String? q,
    String? filter,
    List<String>? productIds,
    required String mode,
    required double value,
    String rounding = '0.5',
    String? reason,
  }) async {
    final res = await _request(
      'POST',
      '/api/admin/rapid-pricing/bulk-apply',
      body: {
        if (merchantId != null && merchantId.isNotEmpty && merchantId != 'all') 'merchant_id': merchantId,
        if (categoryId != null && categoryId.isNotEmpty && categoryId != 'all') 'category_id': categoryId,
        if (q != null && q.trim().isNotEmpty) 'q': q.trim(),
        if (filter != null && filter.isNotEmpty && filter != 'all') 'filter': filter,
        if (productIds != null && productIds.isNotEmpty) 'product_ids': productIds,
        'mode': mode,
        'value': value,
        'rounding': rounding,
        if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Uint8List> downloadRapidPricingExcelBytes({
    String? merchantId,
    String? categoryId,
    String? q,
    String? filter,
  }) async {
    final qp = <String, String>{};
    if (merchantId != null && merchantId.isNotEmpty && merchantId != 'all') {
      qp['merchant_id'] = merchantId;
    }
    if (categoryId != null && categoryId.isNotEmpty && categoryId != 'all') {
      qp['category_id'] = categoryId;
    }
    if (q != null && q.trim().isNotEmpty) {
      qp['q'] = q.trim();
    }
    if (filter != null && filter.isNotEmpty && filter != 'all') {
      qp['filter'] = filter;
    }
    final query = qp.isEmpty ? '' : '?${Uri(queryParameters: qp).query}';
    final uri = Uri.parse('$baseUrl/api/admin/rapid-pricing/export.xlsx$query');

    Future<http.Response> sendOnce() {
      final headers = <String, String>{
        if (_accessToken != null && _accessToken!.isNotEmpty) 'Authorization': 'Bearer $_accessToken',
      };
      return http.get(uri, headers: headers).timeout(const Duration(seconds: 25));
    }

    var res = await sendOnce();
    if (res.statusCode == 401) {
      final refreshed = await _tryRefreshToken();
      if (refreshed) {
        res = await sendOnce();
      }
    }
    if (res.statusCode >= 200 && res.statusCode < 300) {
      return res.bodyBytes;
    }
    throw AdminApiException('تعذر تصدير ملف Excel (${res.statusCode})', statusCode: res.statusCode);
  }

  Future<Map<String, dynamic>> previewRapidExcelPricing({
    String? rawText,
    List<Map<String, dynamic>>? rows,
    String? merchantId,
  }) async {
    final res = await _request(
      'POST',
      '/api/admin/rapid-pricing/excel-preview',
      body: {
        if (rawText != null && rawText.trim().isNotEmpty) 'raw_text': rawText,
        if (rows != null && rows.isNotEmpty) 'rows': rows,
        if (merchantId != null && merchantId.isNotEmpty && merchantId != 'all') 'merchant_id': merchantId,
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> applyRapidExcelPricing({
    required List<Map<String, dynamic>> changes,
    String? reason,
  }) async {
    final res = await _request(
      'POST',
      '/api/admin/rapid-pricing/excel-apply',
      body: {
        'changes': changes,
        if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> undoRapidPricing(List<Map<String, dynamic>> items) async {
    final res = await _request(
      'POST',
      '/api/admin/rapid-pricing/undo',
      body: {'items': items},
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  // ---- Unified Commission System (نظام العمولات الرسمي) ----
  Future<Map<String, dynamic>> fetchCommissions() async {
    final res = await _request('GET', '/api/admin/commissions');
    if (res is Map) return Map<String, dynamic>.from(res);
    return {'settings': <String, dynamic>{}, 'merchants': const []};
  }

  Future<Map<String, dynamic>> updateCommissions(Map<String, dynamic> payload) async {
    final res = await _request(
      'PUT',
      '/api/admin/commissions',
      body: payload,
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> updateMerchantCommission(String merchantId, double commissionRate) async {
    final res = await _request(
      'PATCH',
      '/api/admin/commissions/merchants/${Uri.encodeComponent(merchantId)}',
      body: {'commission_rate': commissionRate},
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> bulkUpdateMerchantsCommission(String merchantType, double commissionRate) async {
    final res = await _request(
      'PATCH',
      '/api/admin/commissions/merchants-bulk',
      body: {
        'merchant_type': merchantType,
        'commission_rate': commissionRate,
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  Future<Map<String, dynamic>> resetCaptainCashDue(String captainId, {String? note}) async {
    final res = await _request(
      'POST',
      '/api/admin/captains/${Uri.encodeComponent(captainId)}/reset-cash-due',
      body: {
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      },
    );
    return res is Map ? Map<String, dynamic>.from(res) : {};
  }

  // ---- الصفحات اللي كانت في الويب بس: وردية / افتحها / واتساب / واجهة / دعم صنايعية ----

  Map<String, dynamic> _asMap(dynamic res) =>
      res is Map ? Map<String, dynamic>.from(res) : <String, dynamic>{};

  Future<Map<String, dynamic>> fetchDailyShift({DateTime? from, DateTime? to}) async {
    final qs = <String>[];
    if (from != null) qs.add('from=${Uri.encodeQueryComponent(from.toUtc().toIso8601String())}');
    if (to != null) qs.add('to=${Uri.encodeQueryComponent(to.toUtc().toIso8601String())}');
    final suffix = qs.isEmpty ? '' : '?${qs.join('&')}';
    return _asMap(await _request('GET', '/api/admin/daily-shift$suffix'));
  }

  Future<Map<String, dynamic>> settleDailyShift({
    required String partyType,
    required String partyId,
    DateTime? from,
    DateTime? to,
  }) async {
    return _asMap(await _request(
      'POST',
      '/api/admin/daily-shift/settle',
      body: {
        'party_type': partyType,
        'party_id': partyId,
        'confirm': true,
        if (from != null) 'from': from.toUtc().toIso8601String(),
        if (to != null) 'to': to.toUtc().toIso8601String(),
      },
    ));
  }

  Future<Map<String, dynamic>> fetchRewardsOverview() async =>
      _asMap(await _request('GET', '/api/admin/rewards/overview'));

  Future<Map<String, dynamic>> updateRewardsSettings(Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/rewards/settings', body: payload));

  Future<Map<String, dynamic>> updateRewardBox(String id, Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/rewards/boxes/${Uri.encodeComponent(id)}', body: payload));

  Future<Map<String, dynamic>> updateRewardPrize(String id, Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/rewards/prizes/${Uri.encodeComponent(id)}', body: payload));

  Future<Map<String, dynamic>> updateRewardCampaign(String id, Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/rewards/campaigns/${Uri.encodeComponent(id)}', body: payload));

  Future<Map<String, dynamic>> grantRewardKeys({
    required String customerId,
    required int keys,
    String? note,
  }) async =>
      _asMap(await _request('POST', '/api/admin/rewards/grant', body: {
        'customer_id': customerId,
        'keys': keys,
        'mode': 'add',
        if (note != null && note.trim().isNotEmpty) 'note_ar': note.trim(),
      }));

  Future<List<Map<String, dynamic>>> searchRewardCustomers(String q) async {
    final res = _asMap(await _request(
      'GET',
      '/api/admin/rewards/customers${q.trim().isEmpty ? '' : '?q=${Uri.encodeQueryComponent(q.trim())}'}',
    ));
    final list = res['customers'];
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }

  Future<Map<String, dynamic>> fetchRadar() async =>
      _asMap(await _request('GET', '/api/admin/radar'));

  Future<Map<String, dynamic>> updateRadarSettings(Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/radar/settings', body: payload));

  Future<Map<String, dynamic>> fetchAbandonedCart() async =>
      _asMap(await _request('GET', '/api/admin/abandoned-cart'));

  Future<Map<String, dynamic>> updateAbandonedCartSettings(Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/abandoned-cart/settings', body: payload));

  Future<Map<String, dynamic>> fetchScratchCouponsAdmin() async =>
      _asMap(await _request('GET', '/api/admin/scratch-coupons'));

  Future<Map<String, dynamic>> updateScratchCouponSettings(Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/scratch-coupons/settings', body: payload));

  Future<Map<String, dynamic>> fetchWhatsappStatus() async =>
      _asMap(await _request('GET', '/api/admin/whatsapp/status?limit=50'));

  Future<Map<String, dynamic>> updateWhatsappSettings(Map<String, dynamic> payload) async =>
      _asMap(await _request('PUT', '/api/admin/whatsapp/settings', body: payload));

  Future<Map<String, dynamic>> connectWhatsapp() async =>
      _asMap(await _request('POST', '/api/admin/whatsapp/connect', body: const {}));

  Future<Map<String, dynamic>> disconnectWhatsapp() async =>
      _asMap(await _request('POST', '/api/admin/whatsapp/disconnect', body: const {}));

  Future<Map<String, dynamic>> testWhatsapp(String phone, String message) async =>
      _asMap(await _request('POST', '/api/admin/whatsapp/test', body: {
        'phone': phone.trim(),
        'message': message.trim(),
      }));

  Future<Map<String, dynamic>> retryWhatsappLog(String id) async =>
      _asMap(await _request('POST', '/api/admin/whatsapp/retry/${Uri.encodeComponent(id)}', body: const {}));

  Future<Map<String, dynamic>> clearWhatsappLogs() async =>
      _asMap(await _request('DELETE', '/api/admin/whatsapp/logs'));

  Future<List<Map<String, dynamic>>> fetchStorefrontBanners() async {
    final res = await _request('GET', '/api/admin/storefront-banners');
    if (res is List) {
      return res.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    final list = _asMap(res)['banners'];
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }

  Future<Map<String, dynamic>> createStorefrontBanner(Map<String, dynamic> payload) async =>
      _asMap(await _request('POST', '/api/admin/storefront-banners', body: payload));

  Future<Map<String, dynamic>> updateStorefrontBanner(String id, Map<String, dynamic> payload) async =>
      _asMap(await _request('PATCH', '/api/admin/storefront-banners/${Uri.encodeComponent(id)}', body: payload));

  Future<Map<String, dynamic>> deleteStorefrontBanner(String id) async =>
      _asMap(await _request('DELETE', '/api/admin/storefront-banners/${Uri.encodeComponent(id)}'));

  Future<List<Map<String, dynamic>>> fetchMainCategories() async {
    final res = await _request('GET', '/api/main-categories');
    if (res is List) {
      return res.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    final map = _asMap(res);
    final list = map['categories'] ?? map['main_categories'] ?? map['items'];
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }

  Future<List<Map<String, dynamic>>> fetchProviderSupportThreads() async {
    final res = _asMap(await _request('GET', '/api/admin/home-services/provider-support/threads'));
    final list = res['threads'];
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }

  Future<List<Map<String, dynamic>>> fetchProviderSupportMessages(String providerId) async {
    final res = _asMap(await _request(
      'GET',
      '/api/admin/home-services/provider-support/${Uri.encodeComponent(providerId)}/messages',
    ));
    final list = res['messages'];
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }

  Future<Map<String, dynamic>> sendProviderSupportMessage(String providerId, String body) async =>
      _asMap(await _request(
        'POST',
        '/api/admin/home-services/provider-support/${Uri.encodeComponent(providerId)}/messages',
        body: {'body': body.trim()},
      ));
}
