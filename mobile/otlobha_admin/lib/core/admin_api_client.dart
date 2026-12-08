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

  const AdminSessionUser({
    required this.id,
    required this.email,
    required this.fullName,
    required this.roleCode,
    required this.roleNameAr,
    required this.permissions,
  });

  factory AdminSessionUser.fromJson(Map<String, dynamic> json) {
    final rawPerms = json['permissions'];
    final perms = rawPerms is List
        ? rawPerms.map((e) => e.toString()).toList()
        : <String>[];
    final roleCode = (json['role_code'] ?? json['role'] ?? '').toString();
    return AdminSessionUser(
      id: (json['id'] ?? '').toString(),
      email: (json['email'] ?? '').toString(),
      fullName: (json['full_name'] ?? 'مدير اطلبها').toString(),
      roleCode: roleCode,
      roleNameAr: (json['role_name_ar'] ?? _fallbackRoleLabel(roleCode)).toString(),
      permissions: perms,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'email': email,
        'full_name': fullName,
        'role_code': roleCode,
        'role_name_ar': roleNameAr,
        'permissions': permissions,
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

  bool get canViewOrders => hasAnyPermission(['orders.view', 'orders.reassign', 'dispatch.manage']);
  bool get canAssignOrders => hasAnyPermission(['orders.reassign', 'dispatch.manage']);
  bool get canViewFleet => hasAnyPermission(['captains.monitor', 'captains.review', 'orders.reassign']);
  bool get canViewMerchants => hasAnyPermission(['merchants.verify', 'orders.reassign', 'orders.view']);
  bool get canViewSupport => hasAnyPermission(['complaints.resolve', 'support.manage', 'chat.view']);
  bool get canInterveneSupport => hasAnyPermission(['complaints.resolve', 'chat.intervene']);
  bool get canViewFinance => hasAnyPermission(['ledger.view', 'settlements.approve', 'reports.export']);
  bool get canMutateFinance => hasAnyPermission(['settlements.approve', 'wallet.adjust_with_reason', 'refunds.process', 'coupons.manage']);
  bool get canManageStaff => hasPermission('staff.manage');
  bool get canViewActivity => isSuperAdmin || isOperations || hasPermission('audit.view');
}

class OtlobhaAdminApi {
  static const String baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://ais-dev-xcfo2sxsvz6eimo6tdzhrg-565346403151.europe-west2.run.app',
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

  Future<Map<String, dynamic>> createStaffUser({
    required String fullName,
    required String email,
    required String password,
    required String roleCode,
    List<String>? customPermissions,
  }) async {
    return Map<String, dynamic>.from(
      await _request('POST', '/api/admin/users', body: {
        'full_name': fullName,
        'email': email,
        'password': password,
        'role_code': roleCode,
        if (customPermissions != null && customPermissions.isNotEmpty) 'permissions': customPermissions,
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
}
