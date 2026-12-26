import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class ApiException implements Exception {
  final String message;
  final int? statusCode;
  final String? contentType;

  const ApiException(this.message, {this.statusCode, this.contentType});

  @override
  String toString() => message;
}

class OtlobhaCustomerApi {
  /// Connected by default to the live Otlobha backend; override via --dart-define=API_BASE_URL=...
  static const String baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://ais-dev-xcfo2sxsvz6eimo6tdzhrg-565346403151.europe-west2.run.app',
  );

  /// Dedicated isolated Customer Accounts Portal URL (e.g. https://otlobha-accounts-xxxx.europe-west2.run.app)
  /// completely separated from the Admin Dashboard. Override via --dart-define=CUSTOMER_PORTAL_URL=...
  static const String customerPortalBaseUrl = String.fromEnvironment(
    'CUSTOMER_PORTAL_URL',
    defaultValue: '',
  );

  static const Duration _defaultTimeout = Duration(seconds: 15);
  static const Duration _uploadTimeout = Duration(seconds: 45);

  String? _accessToken;
  String? _refreshToken;
  bool _canAdminEditProducts = false;
  String _authenticatedEmail = '';
  Future<bool>? _refreshFuture;
  DateTime? _refreshStartedAt;
  // Lite-bootstrap revalidation: the 25s poll sends If-None-Match and the
  // server answers 304 (no body) while orders/notifications are unchanged.
  String? _liteBootstrapEtag;
  Map<String, dynamic>? _liteBootstrapCache;

  static final Random _idemRng = Random.secure();

  /// Generates a stable RFC-4122 v4 UUID Idempotency-Key for a single user action.
  static String generateIdempotencyKey({String prefix = 'cust'}) {
    final bytes = List<int>.generate(16, (_) => _idemRng.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    String hex(int b) => b.toRadixString(16).padLeft(2, '0');
    final uuid = '${hex(bytes[0])}${hex(bytes[1])}${hex(bytes[2])}${hex(bytes[3])}-'
        '${hex(bytes[4])}${hex(bytes[5])}-${hex(bytes[6])}${hex(bytes[7])}-'
        '${hex(bytes[8])}${hex(bytes[9])}-${hex(bytes[10])}${hex(bytes[11])}'
        '${hex(bytes[12])}${hex(bytes[13])}${hex(bytes[14])}${hex(bytes[15])}';
    return '${prefix}_$uuid';
  }

  static String _resolveIdempotencyKey(
    Map<String, dynamic>? payload, {
    String? explicitKey,
    String prefix = 'cust',
  }) {
    final cleanExplicit = (explicitKey ?? '').trim();
    if (cleanExplicit.isNotEmpty) return cleanExplicit;
    final fromPayload = (payload?['idempotency_key'] ?? '').toString().trim();
    if (fromPayload.isNotEmpty) return fromPayload;
    return generateIdempotencyKey(prefix: prefix);
  }

  void resetConnectionPool() {
    if (_refreshFuture != null &&
        (_refreshStartedAt == null || DateTime.now().difference(_refreshStartedAt!).inSeconds >= 8)) {
      _refreshFuture = null;
      _refreshStartedAt = null;
    }
  }

  bool get hasTokens => (_accessToken ?? '').isNotEmpty || (_refreshToken ?? '').isNotEmpty;
  bool get canAdminEditProducts =>
      _canAdminEditProducts && hasTokens && _authenticatedEmail == 'anas2002abdo@gmail.com';

  Map<String, String> get wsHeaders =>
      (_accessToken != null && _accessToken!.isNotEmpty)
          ? {'Authorization': 'Bearer $_accessToken'}
          : const {};

  /// Normalizes API_BASE_URL by removing trailing slashes and accidental trailing '/api', '/admin', or '/dashboard'
  /// so endpoints never resolve to '/api/api/...' or '/admin/api/...'.
  static String normalizeBaseUrl(String raw) {
    var clean = raw.trim();
    while (clean.endsWith('/')) {
      clean = clean.substring(0, clean.length - 1);
    }
    for (final suffix in const ['/api', '/admin', '/dashboard']) {
      if (clean.toLowerCase().endsWith(suffix)) {
        clean = clean.substring(0, clean.length - suffix.length);
        while (clean.endsWith('/')) {
          clean = clean.substring(0, clean.length - 1);
        }
      }
    }
    return clean;
  }

  static final RegExp _invisibleUnicodeRe = RegExp(r'[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]');
  static final RegExp _emailFormatRe = RegExp(
    r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$",
  );
  static const Map<String, String> _arabicIndicDigits = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
    '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  };

  /// Mirrors `src/shared/email.ts` identically so mobile & backend never disagree on valid emails.
  static String sanitizeEmailInput(String raw) {
    final buf = StringBuffer();
    for (final rune in raw.runes) {
      final ch = String.fromCharCode(rune);
      buf.write(_arabicIndicDigits[ch] ?? ch);
    }
    return buf
        .toString()
        .replaceAll(RegExp(r'[\uFF20＠]'), '@')
        .replaceAll(RegExp(r'[\uFF0E\u3002\uFF61．。｡]'), '.')
        .replaceAll(_invisibleUnicodeRe, '')
        .replaceAll(RegExp(r'[\s\u00A0]+'), '')
        .toLowerCase();
  }

  static String? normalizeEmail(String raw) {
    final clean = sanitizeEmailInput(raw);
    if (clean.isEmpty || clean.length > 254) return null;
    final atIdx = clean.indexOf('@');
    if (atIdx <= 0 || atIdx != clean.lastIndexOf('@')) return null;

    final local = clean.substring(0, atIdx);
    final domain = clean.substring(atIdx + 1);
    if (local.length > 64 || domain.length < 3 || domain.length > 253) return null;
    if (local.startsWith('.') || local.endsWith('.') || local.contains('..')) return null;
    if (domain.contains('..')) return null;

    final lastDot = domain.lastIndexOf('.');
    if (lastDot < 0) return null;
    final tld = domain.substring(lastDot + 1);
    if (tld.length < 2 || !RegExp(r'^[a-z0-9-]+$').hasMatch(tld)) return null;

    if (!_emailFormatRe.hasMatch(clean)) return null;
    return clean;
  }

  static String get _resolvedBaseUrl => normalizeBaseUrl(baseUrl);

  static Uri _apiUri(String path, {Map<String, String>? queryParameters}) {
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    final uri = Uri.parse('$_resolvedBaseUrl$normalizedPath');
    if (queryParameters == null || queryParameters.isEmpty) {
      return uri;
    }
    return uri.replace(queryParameters: queryParameters);
  }

  Uri resolveApiUri(String pathOrUrl) {
    final trimmed = pathOrUrl.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return Uri.parse(trimmed);
    }
    final normalizedPath = trimmed.startsWith('/') ? trimmed : '/$trimmed';
    return Uri.parse('$_resolvedBaseUrl$normalizedPath');
  }

  static String get _wsBaseUrl {
    final clean = _resolvedBaseUrl;
    if (clean.startsWith('https://')) {
      return clean.replaceFirst('https://', 'wss://');
    }
    if (clean.startsWith('http://')) {
      return clean.replaceFirst('http://', 'ws://');
    }
    return clean;
  }

  static const String _prefAccessToken = 'otlobha_cust_access_token';
  static const String _prefRefreshToken = 'otlobha_cust_refresh_token';
  static const String _prefUserJson = 'otlobha_cust_user_json';

  void setTokens({String? accessToken, String? refreshToken}) {
    _canAdminEditProducts = false;
    _authenticatedEmail = '';
    if (accessToken != null && accessToken.isNotEmpty) {
      _accessToken = accessToken;
    }
    if (refreshToken != null && refreshToken.isNotEmpty) {
      _refreshToken = refreshToken;
    }
    _persistTokensAsync();
  }

  void clearTokens() {
    _accessToken = null;
    _refreshToken = null;
    _liteBootstrapEtag = null;
    _liteBootstrapCache = null;
    _canAdminEditProducts = false;
    _authenticatedEmail = '';
    _clearPersistedTokensAsync();
  }

  Future<void> _persistTokensAsync() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (_accessToken != null && _accessToken!.isNotEmpty) {
        await prefs.setString(_prefAccessToken, _accessToken!);
      }
      if (_refreshToken != null && _refreshToken!.isNotEmpty) {
        await prefs.setString(_prefRefreshToken, _refreshToken!);
      }
    } catch (_) {}
  }

  Future<void> _clearPersistedTokensAsync() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_prefAccessToken);
      await prefs.remove(_prefRefreshToken);
      await prefs.remove(_prefUserJson);
    } catch (_) {}
  }

  Future<void> persistUserSnapshot(Map<String, dynamic> user) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_prefUserJson, jsonEncode(user));
    } catch (_) {}
  }

  Future<void> reloadTokensFromStorage() async {
    try {
      final prefs = await SharedPreferences.getInstance().timeout(const Duration(seconds: 3));
      try {
        await prefs.reload().timeout(const Duration(seconds: 3));
      } catch (_) {}
      final savedAccess = prefs.getString(_prefAccessToken)?.trim();
      final savedRefresh = prefs.getString(_prefRefreshToken)?.trim();
      if (savedAccess != null && savedAccess.isNotEmpty) {
        _accessToken = savedAccess;
      }
      if (savedRefresh != null && savedRefresh.isNotEmpty) {
        _refreshToken = savedRefresh;
      }
    } catch (_) {}
  }

  Future<Map<String, dynamic>?> restorePersistedSession() async {
    try {
      final prefs = await SharedPreferences.getInstance().timeout(const Duration(seconds: 3));
      try {
        await prefs.reload().timeout(const Duration(seconds: 3));
      } catch (_) {}
      final savedAccess = prefs.getString(_prefAccessToken)?.trim();
      final savedRefresh = prefs.getString(_prefRefreshToken)?.trim();
      final savedUserRaw = prefs.getString(_prefUserJson);
      if (savedAccess != null && savedAccess.isNotEmpty) {
        _accessToken = savedAccess;
      }
      if (savedRefresh != null && savedRefresh.isNotEmpty) {
        _refreshToken = savedRefresh;
      }
      if (!hasTokens) {
        return null;
      }
      if (savedUserRaw != null && savedUserRaw.isNotEmpty) {
        final decoded = jsonDecode(savedUserRaw);
        if (decoded is Map) {
          return Map<String, dynamic>.from(decoded);
        }
      }
      return <String, dynamic>{};
    } catch (_) {
      return null;
    }
  }

  Map<String, String> _headers({bool json = false, bool includeAuth = true}) {
    return {
      'Accept': 'application/json',
      if (json) 'Content-Type': 'application/json; charset=utf-8',
      if (includeAuth && _accessToken != null && _accessToken!.isNotEmpty)
        'Authorization': 'Bearer $_accessToken',
    };
  }

  Future<http.Response> _execute(
    Future<http.Response> Function() requestFn, {
    Duration timeout = _defaultTimeout,
    bool retryOnNetworkError = true,
  }) async {
    for (int attempt = 0; attempt < 2; attempt++) {
      try {
        return await requestFn().timeout(timeout);
      } on TimeoutException {
        if (retryOnNetworkError && attempt == 0) {
          await Future.delayed(const Duration(milliseconds: 350));
          continue;
        }
        throw const ApiException('انتهت مهلة الاتصال بالخادم، يرجى المحاولة مرة أخرى');
      } on ApiException {
        rethrow;
      } on SocketException catch (e) {
        debugPrint('[OtlobhaCustomerApi] SocketException (attempt ${attempt + 1}): ${e.message}');
        if (retryOnNetworkError && attempt == 0) {
          await Future.delayed(const Duration(milliseconds: 400));
          continue;
        }
        throw const ApiException('تعذر الاتصال بالخادم، يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى');
      } on http.ClientException catch (e) {
        debugPrint('[OtlobhaCustomerApi] ClientException (attempt ${attempt + 1}): ${e.message}');
        if (retryOnNetworkError && attempt == 0) {
          await Future.delayed(const Duration(milliseconds: 400));
          continue;
        }
        throw const ApiException('تعذر الاتصال بالخادم، يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى');
      } catch (e) {
        debugPrint('[OtlobhaCustomerApi] Network error: ${e.runtimeType}');
        if (retryOnNetworkError && attempt == 0) {
          await Future.delayed(const Duration(milliseconds: 400));
          continue;
        }
        throw const ApiException('تعذر الاتصال بالخادم حاليًا، يرجى التحقق من الإنترنت والمحاولة مرة أخرى');
      }
    }
    throw const ApiException('تعذر الاتصال بالخادم حاليًا، يرجى التحقق من الإنترنت والمحاولة مرة أخرى');
  }

  bool _isExplicitAuthInvalidation(http.Response res) {
    if (res.statusCode != 401 && res.statusCode != 403) return false;
    final ct = (res.headers['content-type'] ?? '').toLowerCase();
    if (!ct.contains('application/json')) return false;
    try {
      final decoded = jsonDecode(utf8.decode(res.bodyBytes));
      if (decoded is! Map) return false;
      final code = (decoded['code'] ?? '').toString().trim().toUpperCase();
      if (code == 'SESSION_NOT_FOUND' ||
          code == 'SESSION_REVOKED' ||
          code == 'SESSION_EXPIRED' ||
          code == 'ACCOUNT_INACTIVE') {
        return true;
      }
      return decoded['error'] != null && res.statusCode == 401;
    } catch (_) {
      return false;
    }
  }

  Future<bool> _refreshAccessToken() async {
    await reloadTokensFromStorage();
    final activeRefresh = (_refreshToken ?? '').trim();
    if (activeRefresh.isEmpty) return false;
    if (_refreshFuture != null) {
      final elapsed = _refreshStartedAt == null
          ? const Duration(seconds: 99)
          : DateTime.now().difference(_refreshStartedAt!);
      if (elapsed.inSeconds < 12) {
        return _refreshFuture!;
      }
      _refreshFuture = null;
      _refreshStartedAt = null;
    }

    _refreshStartedAt = DateTime.now();
    _refreshFuture = () async {
      try {
        final res = await _execute(
          () => http.post(
            _apiUri('/api/auth/refresh'),
            headers: _headers(json: true, includeAuth: false),
            body: jsonEncode({'refresh_token': activeRefresh}),
          ),
          timeout: const Duration(seconds: 12),
        );
        if (res.statusCode >= 200 && res.statusCode < 300) {
          final decoded = parseJsonResponse(res, endpointHint: '/api/auth/refresh');
          if (decoded is Map<String, dynamic>) {
            final tokens = decoded['tokens'] is Map ? decoded['tokens'] as Map : decoded;
            final nextAccess = tokens['access_token']?.toString().trim();
            final nextRefresh = tokens['refresh_token']?.toString().trim();
            if (nextAccess != null && nextAccess.isNotEmpty) {
              _accessToken = nextAccess;
              if (nextRefresh != null && nextRefresh.isNotEmpty) {
                _refreshToken = nextRefresh;
              }
              await _persistTokensAsync();
              return true;
            }
          }
          return false;
        }
        // Only clear persisted session on an explicit JSON 401/403 revocation from our auth server.
        // Never log out the user on 5xx, 429, cold-start 503, or transient network errors.
        if (_isExplicitAuthInvalidation(res)) {
          clearTokens();
        }
        return false;
      } catch (_) {
        return false;
      } finally {
        _refreshFuture = null;
        _refreshStartedAt = null;
      }
    }();

    return _refreshFuture!;
  }

  Future<http.Response> _sendWithAuth(
    Future<http.Response> Function(Map<String, String> headers) sender, {
    bool json = false,
    bool allowRefresh = true,
    Duration timeout = _defaultTimeout,
  }) async {
    if ((_accessToken == null || _accessToken!.isEmpty) &&
        allowRefresh &&
        (_refreshToken?.trim().isNotEmpty ?? false)) {
      await _refreshAccessToken();
    }
    final sentAccess = _accessToken;
    var res = await _execute(() => sender(_headers(json: json)), timeout: timeout);
    if (res.statusCode == 401 && allowRefresh) {
      await reloadTokensFromStorage();
      if (_accessToken != null && _accessToken!.isNotEmpty && _accessToken != sentAccess) {
        res = await _execute(() => sender(_headers(json: json)), timeout: timeout);
        if (res.statusCode != 401) return res;
      }
      if ((_refreshToken ?? '').trim().isNotEmpty) {
        final ok = await _refreshAccessToken();
        if (ok) {
          res = await _execute(() => sender(_headers(json: json)), timeout: timeout);
        }
      }
    }
    return res;
  }

  Future<Map<String, dynamic>> bootstrap({bool lite = false}) async {
    final uri = _apiUri(
      '/api/mobile/customer/bootstrap',
      queryParameters: lite ? const {'lite': '1'} : null,
    );
    final res = await _sendWithAuth((h) => http.get(uri, headers: {
          ...h,
          if (lite && _liteBootstrapEtag != null && _liteBootstrapCache != null)
            'If-None-Match': _liteBootstrapEtag!,
        }));
    if (lite && res.statusCode == 304 && _liteBootstrapCache != null) {
      // Unchanged: keep the previous payload exactly as it was.
      return Map<String, dynamic>.from(_liteBootstrapCache!);
    }
    final data = _decode(res, endpointHint: '/api/mobile/customer/bootstrap');
    if (lite) {
      final etag = res.headers['etag'];
      if (etag != null && etag.isNotEmpty) {
        _liteBootstrapEtag = etag;
        _liteBootstrapCache = Map<String, dynamic>.from(data);
      } else {
        // Older server without ETag support: keep polling as before.
        _liteBootstrapEtag = null;
        _liteBootstrapCache = null;
      }
    }
    final cust = data['customer'];
    final email = cust is Map ? (cust['email'] ?? '').toString().trim().toLowerCase() : '';
    _authenticatedEmail = email;
    _canAdminEditProducts =
        data['can_admin_edit_products'] == true && email == 'anas2002abdo@gmail.com';
    return data;
  }

  Future<Map<String, dynamic>> guestBootstrap() async {
    _canAdminEditProducts = false;
    _authenticatedEmail = '';
    final res = await _execute(
      () => http.get(
        _apiUri('/api/mobile/customer/guest-bootstrap'),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/mobile/customer/guest-bootstrap');
  }

  Future<Map<String, dynamic>> getProductsPaginated({
    String? merchantId,
    String? categoryId,
    bool offersOnly = false,
    String? query,
    int page = 1,
    int limit = 40,
  }) async {
    final params = <String, String>{
      'paginated': '1',
      'approved_only': '1',
      'page': page.toString(),
      'limit': limit.toString(),
      if (merchantId != null && merchantId.isNotEmpty && merchantId != 'all') 'merchant_id': merchantId,
      if (categoryId != null && categoryId.isNotEmpty && categoryId != 'all' && categoryId != 'offers')
        'category_id': categoryId,
      if (offersOnly || categoryId == 'offers') 'offers_only': '1',
      if (query != null && query.trim().isNotEmpty) 'q': query.trim(),
    };
    final uri = _apiUri('/api/products', queryParameters: params);
    final res = hasTokens
        ? await _sendWithAuth((h) => http.get(uri, headers: h))
        : await _execute(() => http.get(uri, headers: _headers(includeAuth: false)));
    return _decode(res, endpointHint: '/api/products');
  }

  Future<Map<String, dynamic>> updateProfile({
    String? fullName,
    int? age,
    String? country,
    String? city,
    String? phone,
    String? secondaryPhone,
    String? addressLandmark,
    String? defaultZoneId,
    double? lastLat,
    double? lastLng,
    bool? profileCompleted,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/mobile/customer/me'),
        headers: h,
        body: jsonEncode({
          if (fullName != null) 'full_name': fullName,
          if (age != null) 'age': age,
          if (country != null) 'country': country,
          if (city != null) 'city': city,
          if (phone != null) 'phone': phone,
          if (secondaryPhone != null) 'secondary_phone': secondaryPhone,
          if (addressLandmark != null) 'address_landmark': addressLandmark,
          if (defaultZoneId != null && defaultZoneId.isNotEmpty) 'default_zone_id': defaultZoneId,
          if (lastLat != null) 'last_lat': lastLat,
          if (lastLng != null) 'last_lng': lastLng,
          if (profileCompleted != null) 'profile_completed': profileCompleted,
        }),
      ),
      json: true,
    );
    final data = _decode(res, endpointHint: '/api/mobile/customer/me');
    if (data['customer'] is Map) {
      await persistUserSnapshot(Map<String, dynamic>.from(data['customer'] as Map));
    }
    return data;
  }

  Future<Map<String, dynamic>> updateCustomerLocation({
    required double lat,
    required double lng,
    String? addressLandmark,
    String? defaultZoneId,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/mobile/customer/location'),
        headers: h,
        body: jsonEncode({
          'lat': lat,
          'lng': lng,
          if (addressLandmark != null && addressLandmark.trim().isNotEmpty)
            'address_landmark': addressLandmark.trim(),
          if (defaultZoneId != null && defaultZoneId.trim().isNotEmpty)
            'default_zone_id': defaultZoneId.trim(),
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/mobile/customer/location');
  }

  Future<Map<String, dynamic>> signInWithGoogle(
    String? idToken, {
    String? accessToken,
  }) async {
    final cleanId = (idToken ?? '').trim();
    final cleanAccess = (accessToken ?? '').trim();
    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/auth/google'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({
          if (cleanId.isNotEmpty) 'id_token': cleanId,
          if (cleanAccess.isNotEmpty) 'access_token': cleanAccess,
        }),
      ),
    );
    final data = _decode(res, endpointHint: '/api/mobile/customer/auth/google');
    final tokens = data['tokens'];
    if (tokens is Map) {
      setTokens(
        accessToken: tokens['access_token']?.toString(),
        refreshToken: tokens['refresh_token']?.toString(),
      );
    }
    if (data['user'] is Map) {
      await persistUserSnapshot(Map<String, dynamic>.from(data['user'] as Map));
    }
    return data;
  }

  static Uri _portalUri(
    String dedicatedPath,
    String staticHtmlPath,
    String fallbackPath, {
    Map<String, String>? queryParameters,
  }) {
    final dedicatedBase = normalizeBaseUrl(customerPortalBaseUrl);
    final useDedicated = dedicatedBase.isNotEmpty;
    final base = useDedicated ? dedicatedBase : _resolvedBaseUrl;
    final isStaticHost = useDedicated && dedicatedBase.toLowerCase().contains('github.io');
    final path = useDedicated ? (isStaticHost ? staticHtmlPath : dedicatedPath) : fallbackPath;
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    final uri = Uri.parse('$base$normalizedPath');
    if (queryParameters == null || queryParameters.isEmpty) {
      return uri;
    }
    return uri.replace(queryParameters: queryParameters);
  }

  /// Verifies that an external portal URI is genuinely a dedicated Customer Portal page
  /// (never the Admin Dashboard!) before launching an external browser.
  Future<bool> isSafeExternalPortalUri(Uri uri) async {
    try {
      final res = await http
          .get(uri, headers: const {'Accept': 'text/html'})
          .timeout(const Duration(seconds: 4));
      if (res.statusCode != 200) return false;
      final body = utf8.decode(res.bodyBytes, allowMalformed: true);
      return body.contains('otlobha-customer-portal-marker');
    } catch (_) {
      return false;
    }
  }

  /// External browser page for entering the 6-digit email verification code and returning to app.
  /// Uses the dedicated isolated Customer Accounts Portal (CUSTOMER_PORTAL_URL — e.g. GitHub Pages) when configured.
  Uri verifyEmailExternalUri({String? email, bool autoSend = true}) {
    final cleanEmail = (email != null && email.trim().isNotEmpty)
        ? (normalizeEmail(email) ?? sanitizeEmailInput(email))
        : '';
    return _portalUri(
      '/verify-email',
      '/verify-email.html',
      '/portal/customer/verify-email',
      queryParameters: {
        if (cleanEmail.isNotEmpty) 'email': cleanEmail,
        if (autoSend) 'auto': '1',
      },
    );
  }

  /// External browser page for forgot password (email -> 6-digit code -> new password -> return to app).
  /// Uses the dedicated isolated Customer Accounts Portal (CUSTOMER_PORTAL_URL — e.g. GitHub Pages) when configured.
  Uri forgotPasswordExternalUri({String? email}) {
    final cleanEmail = (email != null && email.trim().isNotEmpty)
        ? (normalizeEmail(email) ?? sanitizeEmailInput(email))
        : '';
    return _portalUri(
      '/forgot-password',
      '/forgot-password.html',
      '/portal/customer/forgot-password',
      queryParameters: {
        if (cleanEmail.isNotEmpty) 'email': cleanEmail,
      },
    );
  }

  /// External Privacy Policy page (GitHub Pages / isolated portal / backend fallback).
  Uri privacyPolicyExternalUri() {
    return _portalUri(
      '/privacy-policy',
      '/privacy-policy.html',
      '/privacy-policy',
    );
  }

  /// Requests a 6-digit email verification code (used by in-app fallback if external portal is unavailable).
  Future<Map<String, dynamic>> requestEmailVerifyCode(String email) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    var res = await _execute(
      () => http.post(
        _apiUri('/api/auth/customer/email-verify/request-code'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({'email': cleanEmail}),
      ),
    );
    if (res.statusCode == 404) {
      res = await _execute(
        () => http.post(
          _apiUri('/api/auth/otp/request'),
          headers: _headers(json: true, includeAuth: false),
          body: jsonEncode({'email': cleanEmail, 'role': 'customer'}),
        ),
      );
      final fallback = _decode(res, endpointHint: '/api/auth/otp/request');
      return <String, dynamic>{...fallback, 'verify_flow': 'legacy_otp'};
    }
    return _decode(res, endpointHint: '/api/auth/customer/email-verify/request-code');
  }

  /// Confirms a 6-digit email verification code (used by in-app fallback if external portal is unavailable).
  Future<Map<String, dynamic>> confirmEmailVerifyCode({
    required String email,
    required String code,
    bool useLegacyOtpFlow = false,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    if (useLegacyOtpFlow) {
      return verifyOtp(cleanEmail, code.trim(), role: 'customer');
    }
    final res = await _execute(
      () => http.post(
        _apiUri('/api/auth/customer/email-verify/confirm-code'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({'email': cleanEmail, 'code': code.trim()}),
      ),
    );
    if (res.statusCode == 404) {
      return verifyOtp(cleanEmail, code.trim(), role: 'customer');
    }
    return _decode(res, endpointHint: '/api/auth/customer/email-verify/confirm-code');
  }

  /// Direct account creation without prior email verification — enters the app immediately
  /// and triggers a post-login notification to verify the email via external code page.
  Future<Map<String, dynamic>> registerCustomerDirect({
    required String fullName,
    required String email,
    String? phone,
    required String password,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final payload = jsonEncode({
      'full_name': fullName.trim(),
      'email': cleanEmail,
      if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
      'password': password,
    });
    var res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/register-direct'),
        headers: _headers(json: true, includeAuth: false),
        body: payload,
      ),
    );
    if (res.statusCode == 404) {
      res = await _execute(
        () => http.post(
          _apiUri('/api/auth/customer/register-direct'),
          headers: _headers(json: true, includeAuth: false),
          body: payload,
        ),
      );
    }
    if (res.statusCode == 404) {
      throw const ApiException(
        'جاري التحويل تلقائيًا للتسجيل برمز التحقق...',
        statusCode: 404,
      );
    }
    final data = _decode(res, endpointHint: '/api/mobile/customer/register-direct');
    final tokens = data['tokens'];
    if (tokens is Map) {
      setTokens(
        accessToken: tokens['access_token']?.toString(),
        refreshToken: tokens['refresh_token']?.toString(),
      );
    }
    if (data['user'] is Map) {
      await persistUserSnapshot(Map<String, dynamic>.from(data['user'] as Map));
    }
    return data;
  }

  Future<Map<String, dynamic>> sendRegisterVerificationLink({
    required String fullName,
    required String email,
    String? phone,
    required String password,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/register/send-verification-link'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({
          'full_name': fullName.trim(),
          'email': cleanEmail,
          if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
          'password': password,
        }),
      ),
    );
    return _decode(res, endpointHint: '/api/mobile/customer/register/send-verification-link');
  }

  Future<Map<String, dynamic>> checkRegisterEmailVerified({
    required String email,
    required String password,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/register/check-verified'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({
          'email': cleanEmail,
          'password': password,
        }),
      ),
    );
    final data = _decode(res, endpointHint: '/api/mobile/customer/register/check-verified');
    final tokens = data['tokens'];
    if (tokens is Map) {
      setTokens(
        accessToken: tokens['access_token']?.toString(),
        refreshToken: tokens['refresh_token']?.toString(),
      );
    }
    if (data['user'] is Map) {
      await persistUserSnapshot(Map<String, dynamic>.from(data['user'] as Map));
    }
    return data;
  }

  Future<Map<String, dynamic>> sendPasswordResetLink(String email) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/forgot-password/send-link'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({'email': cleanEmail}),
      ),
    );
    return _decode(res, endpointHint: '/api/mobile/customer/forgot-password/send-link');
  }

  Future<Map<String, dynamic>> requestCustomerRegisterOtp({
    required String fullName,
    required String email,
    String? phone,
    required String password,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/register/request-otp'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({
          'full_name': fullName.trim(),
          'email': cleanEmail,
          if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
          'password': password,
        }),
      ),
    );
    if (res.statusCode == 404) {
      debugPrint(
        '[OtlobhaCustomerApi] /api/mobile/customer/register/request-otp returned 404; falling back to /api/auth/otp/request',
      );
      final fallback = await requestOtp(cleanEmail, role: 'customer');
      return <String, dynamic>{
        ...fallback,
        'auth_flow': 'legacy_otp',
      };
    }
    final data = _decode(res, endpointHint: '/api/mobile/customer/register/request-otp');
    return <String, dynamic>{
      ...data,
      'auth_flow': 'register_otp',
    };
  }

  Future<Map<String, dynamic>> registerCustomer({
    required String fullName,
    required String email,
    String? phone,
    required String password,
    required String code,
    String? addressLandmark,
    String? defaultZoneId,
    bool useLegacyOtpFlow = false,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    if (useLegacyOtpFlow) {
      return verifyOtp(
        cleanEmail,
        code.trim(),
        role: 'customer',
        fullName: fullName.trim(),
        phone: phone?.trim(),
        password: password,
      );
    }

    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/register'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({
          'full_name': fullName.trim(),
          'email': cleanEmail,
          if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
          'password': password,
          'code': code.trim(),
          if (addressLandmark != null && addressLandmark.trim().isNotEmpty)
            'address_landmark': addressLandmark.trim(),
          if (defaultZoneId != null && defaultZoneId.trim().isNotEmpty)
            'default_zone_id': defaultZoneId.trim(),
        }),
      ),
    );
    if (res.statusCode == 404) {
      debugPrint(
        '[OtlobhaCustomerApi] /api/mobile/customer/register returned 404; falling back to /api/auth/otp/verify',
      );
      return verifyOtp(
        cleanEmail,
        code.trim(),
        role: 'customer',
        fullName: fullName.trim(),
        phone: phone?.trim(),
        password: password,
      );
    }
    final data = _decode(res, endpointHint: '/api/mobile/customer/register');
    final tokens = data['tokens'];
    if (tokens is Map) {
      setTokens(
        accessToken: tokens['access_token']?.toString(),
        refreshToken: tokens['refresh_token']?.toString(),
      );
    }
    return data;
  }

  Future<Map<String, dynamic>> loginCustomer({
    required String identifier,
    required String password,
  }) async {
    final rawIdent = identifier.trim();
    final cleanIdent = (rawIdent.contains('@') || rawIdent.contains('＠'))
        ? (normalizeEmail(rawIdent) ?? sanitizeEmailInput(rawIdent))
        : rawIdent;
    final payload = jsonEncode({
      'identifier': cleanIdent,
      'password': password,
    });
    var res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/login'),
        headers: _headers(json: true, includeAuth: false),
        body: payload,
      ),
    );
    if (res.statusCode == 404) {
      res = await _execute(
        () => http.post(
          _apiUri('/api/auth/customer/login'),
          headers: _headers(json: true, includeAuth: false),
          body: payload,
        ),
      );
    }
    final data = _decode(res, endpointHint: '/api/mobile/customer/login');
    final tokens = data['tokens'];
    if (tokens is Map) {
      setTokens(
        accessToken: tokens['access_token']?.toString(),
        refreshToken: tokens['refresh_token']?.toString(),
      );
    }
    return data;
  }

  Future<Map<String, dynamic>> requestPasswordReset(String email) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/forgot-password/request'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({'email': cleanEmail}),
      ),
    );
    return _decode(res, endpointHint: '/api/mobile/customer/forgot-password/request');
  }

  Future<Map<String, dynamic>> resetPassword({
    required String email,
    required String code,
    required String newPassword,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/mobile/customer/forgot-password/reset'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({
          'email': cleanEmail,
          'code': code.trim(),
          'new_password': newPassword,
        }),
      ),
    );
    final data = _decode(res, endpointHint: '/api/mobile/customer/forgot-password/reset');
    final tokens = data['tokens'];
    if (tokens is Map) {
      setTokens(
        accessToken: tokens['access_token']?.toString(),
        refreshToken: tokens['refresh_token']?.toString(),
      );
    }
    return data;
  }

  Future<Map<String, dynamic>> requestOtp(String email, {String role = 'customer'}) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/auth/otp/request'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({'email': cleanEmail, 'role': role}),
      ),
    );
    return _decode(res, endpointHint: '/api/auth/otp/request');
  }

  Future<Map<String, dynamic>> verifyOtp(
    String email,
    String code, {
    String role = 'customer',
    String? fullName,
    String? phone,
    String? password,
  }) async {
    final cleanEmail = normalizeEmail(email) ?? sanitizeEmailInput(email);
    final res = await _execute(
      () => http.post(
        _apiUri('/api/auth/otp/verify'),
        headers: _headers(json: true, includeAuth: false),
        body: jsonEncode({
          'email': cleanEmail,
          'code': code.trim(),
          'role': role,
          if (fullName != null && fullName.trim().isNotEmpty) 'full_name': fullName.trim(),
          if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
          if (password != null && password.length >= 6) 'password': password,
        }),
      ),
    );
    final data = _decode(res, endpointHint: '/api/auth/otp/verify');
    final tokens = data['tokens'];
    if (tokens is Map) {
      setTokens(
        accessToken: tokens['access_token']?.toString(),
        refreshToken: tokens['refresh_token']?.toString(),
      );
    }
    return data;
  }

  Future<void> logout({String? fcmToken, String? deviceId}) async {
    try {
      await _execute(
        () => http.post(
          _apiUri('/api/auth/logout'),
          headers: _headers(json: true),
          body: jsonEncode({
            if (_refreshToken != null && _refreshToken!.isNotEmpty) 'refresh_token': _refreshToken,
            if (fcmToken != null && fcmToken.isNotEmpty) 'fcm_token': fcmToken,
            if (deviceId != null && deviceId.isNotEmpty) 'device_id': deviceId,
          }),
        ),
        timeout: const Duration(seconds: 10),
      );
    } catch (_) {
      // ignore logout transport errors; always clear local tokens
    } finally {
      clearTokens();
    }
  }

  Future<Map<String, dynamic>> getAccountDeletionInfo() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/account/deletion-info'), headers: h),
    );
    return _decode(res, endpointHint: '/api/account/deletion-info');
  }

  Future<Map<String, dynamic>> deleteMyAccount({
    String? password,
    String? confirmationText,
    String? googleIdToken,
    String? reason,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/account/delete'),
        headers: h,
        body: jsonEncode({
          'confirm': true,
          if (password != null && password.isNotEmpty) 'password': password,
          if (confirmationText != null && confirmationText.trim().isNotEmpty)
            'confirmation_text': confirmationText.trim(),
          if (googleIdToken != null && googleIdToken.trim().isNotEmpty)
            'google_id_token': googleIdToken.trim(),
          if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
        }),
      ),
      json: true,
    );
    final data = _decode(res, endpointHint: '/api/account/delete');
    clearTokens();
    return data;
  }

  Future<Map<String, dynamic>> registerPushToken({
    required String fcmToken,
    String? deviceId,
    String platform = 'android',
    String? appVersion,
    String? deviceLabel,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/mobile/push/register'),
        headers: h,
        body: jsonEncode({
          'fcm_token': fcmToken,
          if (deviceId != null && deviceId.isNotEmpty) 'device_id': deviceId,
          'platform': platform,
          if (appVersion != null && appVersion.isNotEmpty) 'app_version': appVersion,
          if (deviceLabel != null && deviceLabel.isNotEmpty) 'device_label': deviceLabel,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/mobile/push/register');
  }

  static Future<void> registerGuestPushToken({
    required String fcmToken,
    required String deviceId,
    String platform = 'android',
    String? appVersion,
    String? deviceLabel,
  }) async {
    try {
      await http
          .post(
            _apiUri('/api/mobile/push/register-guest'),
            headers: const {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: jsonEncode({
              'fcm_token': fcmToken,
              'device_id': deviceId,
              'platform': platform,
              'app': 'customer',
              if (appVersion != null && appVersion.isNotEmpty) 'app_version': appVersion,
              if (deviceLabel != null && deviceLabel.isNotEmpty) 'device_label': deviceLabel,
            }),
          )
          .timeout(const Duration(seconds: 12));
    } catch (_) {
      // Best-effort guest device registration
    }
  }

  Future<void> unregisterPushToken({String? fcmToken, String? deviceId}) async {
    if (!hasTokens) return;
    try {
      await _sendWithAuth(
        (h) => http.post(
          _apiUri('/api/mobile/push/unregister'),
          headers: h,
          body: jsonEncode({
            if (fcmToken != null && fcmToken.isNotEmpty) 'fcm_token': fcmToken,
            if (deviceId != null && deviceId.isNotEmpty) 'device_id': deviceId,
          }),
        ),
        json: true,
        timeout: const Duration(seconds: 10),
      );
    } catch (_) {
      // Best-effort unregister on logout
    }
  }

  Future<Map<String, dynamic>> simulatePrice(Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.post(_apiUri('/api/pricing/simulate'), headers: h, body: jsonEncode(payload)),
      json: true,
    );
    return _decode(res, endpointHint: '/api/pricing/simulate');
  }

  Future<Map<String, dynamic>> validateCoupon(String code, double subtotal, String serviceType) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/mobile/coupons/validate'),
        headers: h,
        body: jsonEncode({'code': code, 'subtotal': subtotal, 'service_type': serviceType}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/mobile/coupons/validate');
  }

  Future<Map<String, dynamic>> createOrder(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) async {
    final key = _resolveIdempotencyKey(payload, explicitKey: idempotencyKey, prefix: 'ord');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/orders'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode(payload),
      ),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/orders');
  }

  Future<Map<String, dynamic>> createBundleOrder(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) async {
    final key = _resolveIdempotencyKey(payload, explicitKey: idempotencyKey, prefix: 'bnd');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/orders/bundle'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode(payload),
      ),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/orders/bundle');
  }

  Future<Map<String, dynamic>> getPaymentSettings() async {
    final res = await _execute(
      () => http.get(
        _apiUri('/api/payment-settings'),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/payment-settings');
  }

  Future<Map<String, dynamic>> requestRide(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) async {
    final key = _resolveIdempotencyKey(payload, explicitKey: idempotencyKey, prefix: 'ride');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/mobile/rides'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode(payload),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/mobile/rides');
  }

  Future<Map<String, dynamic>> requestParcel(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) async {
    final key = _resolveIdempotencyKey(payload, explicitKey: idempotencyKey, prefix: 'pkg');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/mobile/parcels'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode(payload),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/mobile/parcels');
  }

  Future<List<dynamic>> getMyParcels() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/mobile/parcels'), headers: h),
    );
    return _decodeList(res, endpointHint: '/api/mobile/parcels', fallbackError: 'تعذر تحميل قائمة الطرود');
  }

  Future<Map<String, dynamic>> estimateCargoMove(Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.post(_apiUri('/api/cargo-moves/estimate'), headers: h, body: jsonEncode(payload)),
      json: true,
    );
    return _decode(res, endpointHint: '/api/cargo-moves/estimate');
  }

  Future<Map<String, dynamic>> recommendCargoVehicle(Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.post(_apiUri('/api/cargo-moves/recommend-vehicle'), headers: h, body: jsonEncode(payload)),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/cargo-moves/recommend-vehicle');
  }

  Future<Map<String, dynamic>> createCargoMove(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) async {
    final key = _resolveIdempotencyKey(payload, explicitKey: idempotencyKey, prefix: 'crg');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/cargo-moves'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode(payload),
      ),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/cargo-moves');
  }

  Future<List<Map<String, dynamic>>> getMyCargoMoves() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/cargo-moves'), headers: h),
    );
    final decoded = _decode(res, endpointHint: '/api/cargo-moves');
    final list = (decoded['items'] as List?) ?? [];
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  Future<Map<String, dynamic>> getCargoMoveDetail(String id) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/cargo-moves/${Uri.encodeComponent(id)}'), headers: h),
    );
    return _decode(res, endpointHint: '/api/cargo-moves/$id');
  }

  Future<Map<String, dynamic>> confirmCargoMoveDelivery(String id) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/cargo-moves/${Uri.encodeComponent(id)}/confirm-delivery'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/cargo-moves/$id/confirm-delivery');
  }

  Future<Map<String, dynamic>> cancelCargoMove(String id, {String? reason}) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/cargo-moves/${Uri.encodeComponent(id)}/cancel'),
        headers: h,
        body: jsonEncode({if (reason != null && reason.isNotEmpty) 'reason': reason}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/cargo-moves/$id/cancel');
  }

  Future<List<Map<String, dynamic>>> getHomeServiceCategories() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/home-services/categories'), headers: h),
    );
    final decoded = _decode(res, endpointHint: '/api/home-services/categories');
    final list = (decoded['categories'] as List?) ?? [];
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  /// كتالوج قسم الخدمات (135): أقسام وجواها خدمات، والخدمة بلا فني متاح لا تظهر أصلًا من السيرفر.
  /// يرجع قائمة أقسام: [{id, name_ar, icon_key, services: [{id, name_ar, icon_key,
  /// providers_count, nearest_distance_km, warranty_allowed}]}]
  Future<List<Map<String, dynamic>>> getHomeServicesCatalog({
    double? lat,
    double? lng,
    String? query,
  }) async {
    final qp = <String, String>{};
    if (lat != null) qp['lat'] = lat.toString();
    if (lng != null) qp['lng'] = lng.toString();
    if (query != null && query.trim().isNotEmpty) qp['q'] = query.trim();
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/home-services/catalog', queryParameters: qp.isEmpty ? null : qp),
        headers: h,
      ),
    );
    final decoded = _decode(res, endpointHint: '/api/home-services/catalog');
    final list = (decoded['sections'] as List?) ?? [];
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  Future<List<Map<String, dynamic>>> getHomeServiceProviders({
    String? categoryId,
    String? query,
    String? serviceId,
    double? lat,
    double? lng,
  }) async {
    final qp = <String, String>{};
    if (categoryId != null && categoryId.isNotEmpty && categoryId != 'all') {
      qp['category_id'] = categoryId;
    }
    if (serviceId != null && serviceId.isNotEmpty) {
      qp['service_id'] = serviceId;
    }
    if (lat != null) qp['lat'] = lat.toString();
    if (lng != null) qp['lng'] = lng.toString();
    if (query != null && query.trim().isNotEmpty) {
      qp['q'] = query.trim();
    }
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/home-services/providers', queryParameters: qp.isEmpty ? null : qp),
        headers: h,
      ),
    );
    final decoded = _decode(res, endpointHint: '/api/home-services/providers');
    final list = (decoded['providers'] as List?) ?? [];
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  Future<Map<String, dynamic>> createHomeServiceRequest(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) async {
    final key = _resolveIdempotencyKey(payload, explicitKey: idempotencyKey, prefix: 'hsr');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/home-services/requests'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode(payload),
      ),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/home-services/requests');
  }

  Future<List<Map<String, dynamic>>> getMyHomeServiceRequests() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/home-services/requests'), headers: h),
    );
    final decoded = _decode(res, endpointHint: '/api/home-services/requests');
    final list = (decoded['requests'] as List?) ?? [];
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  Future<Map<String, dynamic>> decideHomeServicePrice(String id, {required bool approve}) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/home-services/requests/${Uri.encodeComponent(id)}/price-decision'),
        headers: h,
        body: jsonEncode({'decision': approve ? 'approve' : 'reject'}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/home-services/requests/$id/price-decision');
  }

  Future<Map<String, dynamic>> confirmHomeServiceComplete(String id, {int? rating, String? review}) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/home-services/requests/${Uri.encodeComponent(id)}/confirm-complete'),
        headers: h,
        body: jsonEncode({
          if (rating != null) 'rating': rating,
          if (review != null && review.trim().isNotEmpty) 'review': review.trim(),
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/home-services/requests/$id/confirm-complete');
  }

  Future<Map<String, dynamic>> cancelHomeServiceRequest(String id) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/home-services/requests/${Uri.encodeComponent(id)}/cancel'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/home-services/requests/$id/cancel');
  }

  /// رسائل شات طلب خدمة: [{type, body, media_url, lat, lng, metadata, sender_role, ...}]
  Future<List<Map<String, dynamic>>> getHomeServiceRequestMessages(String requestId) async {
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/home-services/requests/${Uri.encodeComponent(requestId)}/messages'),
        headers: h,
      ),
    );
    final decoded = _decode(res, endpointHint: '/api/home-services/requests/$requestId/messages');
    final list = (decoded['messages'] as List?) ?? (decoded['items'] as List?) ?? [];
    return list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  /// إرسال رسالة شات طلب خدمة. payload: {type: text|image|voice|emergency, body, media_data_url}
  Future<Map<String, dynamic>> sendHomeServiceRequestMessage(
    String requestId,
    Map<String, dynamic> payload,
  ) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/home-services/requests/${Uri.encodeComponent(requestId)}/messages'),
        headers: h,
        body: jsonEncode(payload),
      ),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/home-services/requests/$requestId/messages');
  }

  Future<Map<String, dynamic>> createMarketListing(Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.post(_apiUri('/api/market'), headers: h, body: jsonEncode(payload)),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/market');
  }

  // ---- سوق اطلبها (C2C) — عقد API 2026-12-25: محادثة داخل التطبيق فقط،
  // مفيش رقم بائع ولا اتصال ولا واتساب في أي رد للعميل. ----

  List<Map<String, dynamic>> _marketList(dynamic data) {
    final list = data is List
        ? data
        : data is Map
            ? (data['items'] ?? data['listings'] ?? data['chats'] ?? data['messages'] ?? const [])
            : const [];
    return (list as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  /// إعلانات السوق المنشورة (approved وغير منتهية) مع بحث وقسم.
  Future<List<Map<String, dynamic>>> getMarketListings({String q = '', String category = ''}) async {
    final params = <String, String>{
      if (q.trim().isNotEmpty) 'q': q.trim(),
      if (category.trim().isNotEmpty) 'category': category.trim(),
    };
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/market', queryParameters: params.isEmpty ? null : params), headers: h),
    );
    return _marketList(parseJsonResponse(res, endpointHint: '/api/market'));
  }

  /// تفاصيل إعلان واحد بكل صوره (القائمة بترجع مصغرة واحدة بس).
  Future<Map<String, dynamic>> getMarketListing(String id) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/market/${Uri.encodeComponent(id)}'), headers: h),
    );
    return _decode(res, endpointHint: '/api/market/$id');
  }

  /// إعلاناتي بكل حالاتها (بانتظار الموافقة/منشور/مرفوض وسببه/اتباع/انتهى).
  Future<List<Map<String, dynamic>>> getMyMarketListings() async {
    final res = await _sendWithAuth((h) => http.get(_apiUri('/api/market/mine'), headers: h));
    return _marketList(parseJsonResponse(res, endpointHint: '/api/market/mine'));
  }

  /// تعديل إعلاني — يرجّعه بانتظار موافقة إدارة السوق من جديد.
  Future<Map<String, dynamic>> updateMarketListing(String id, Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.put(
        _apiUri('/api/market/${Uri.encodeComponent(id)}'),
        headers: h,
        body: jsonEncode(payload),
      ),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/market/$id');
  }

  Future<void> deleteMarketListing(String id) async {
    final res = await _sendWithAuth(
      (h) => http.delete(_apiUri('/api/market/${Uri.encodeComponent(id)}'), headers: h),
    );
    _ensureSuccess(res, endpointHint: '/api/market/$id');
  }

  /// تم البيع — يتشال من السوق فورًا.
  Future<Map<String, dynamic>> markMarketListingSold(String id) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/market/${Uri.encodeComponent(id)}/sold'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/market/$id/sold');
  }

  /// لايك toggle → {liked, likes_count}
  Future<Map<String, dynamic>> toggleMarketLike(String id) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/market/${Uri.encodeComponent(id)}/like'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/market/$id/like');
  }

  Future<void> reportMarketListing(String id, String reason) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/market/${Uri.encodeComponent(id)}/report'),
        headers: h,
        body: jsonEncode({'reason': reason}),
      ),
      json: true,
    );
    _ensureSuccess(res, endpointHint: '/api/market/$id/report');
  }

  /// فتح/إيجاد محادثة مع بائع الإعلان → {chat_id}
  Future<Map<String, dynamic>> openMarketChat(String listingId) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/market/${Uri.encodeComponent(listingId)}/chat'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/market/$listingId/chat');
  }

  /// محادثاتي في السوق (بائع أو مشتري).
  Future<List<Map<String, dynamic>>> getMarketChats() async {
    final res = await _sendWithAuth((h) => http.get(_apiUri('/api/market/chats'), headers: h));
    return _marketList(parseJsonResponse(res, endpointHint: '/api/market/chats'));
  }

  Future<List<Map<String, dynamic>>> getMarketChatMessages(String chatId) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/market/chats/${Uri.encodeComponent(chatId)}/messages'), headers: h),
    );
    return _marketList(parseJsonResponse(res, endpointHint: '/api/market/chats/$chatId/messages'));
  }

  Future<Map<String, dynamic>> sendMarketChatMessage(String chatId, String body) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/market/chats/${Uri.encodeComponent(chatId)}/messages'),
        headers: h,
        body: jsonEncode({'body': body}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/market/chats/$chatId/messages');
  }

  /// محادثتي مع دعم السوق (أحمد) → {messages:[...]}
  Future<List<Map<String, dynamic>>> getMarketSupportMessages() async {
    final res = await _sendWithAuth((h) => http.get(_apiUri('/api/market/support'), headers: h));
    return _marketList(parseJsonResponse(res, endpointHint: '/api/market/support'));
  }

  Future<Map<String, dynamic>> sendMarketSupportMessage(String body) async {
    final res = await _sendWithAuth(
      (h) => http.post(_apiUri('/api/market/support'), headers: h, body: jsonEncode({'body': body})),
      json: true,
    );
    return _decode(res, endpointHint: '/api/market/support');
  }

  Future<List<dynamic>> getNotifications() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/mobile/notifications', queryParameters: {'app': 'customer'}), headers: h),
    );
    return _decodeList(res, endpointHint: '/api/mobile/notifications', fallbackError: 'تعذر تحميل الإشعارات');
  }

  Future<void> markNotificationRead(String id) async {
    final res = await _sendWithAuth(
      (h) => http.patch(_apiUri('/api/mobile/notifications/${Uri.encodeComponent(id)}/read'), headers: h),
    );
    _ensureSuccess(res, endpointHint: '/api/mobile/notifications/$id/read');
  }

  Future<void> markAllNotificationsRead({List<String>? ids}) async {
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/mobile/notifications/read-all'),
        headers: h,
        body: jsonEncode({
          'app': 'customer',
          if (ids != null && ids.isNotEmpty) 'ids': ids,
        }),
      ),
      json: true,
    );
    _ensureSuccess(res, endpointHint: '/api/mobile/notifications/read-all');
  }

  Uri orderChatWsUri(String orderId) {
    return Uri.parse('$_wsBaseUrl/ws/order-chat?orderId=${Uri.encodeComponent(orderId)}');
  }

  Uri tripChatWsUri(String tripId) {
    return Uri.parse('$_wsBaseUrl/ws/order-chat?tripId=${Uri.encodeComponent(tripId)}');
  }

  Uri customerChannelWsUri() {
    return Uri.parse('$_wsBaseUrl/ws/order-chat?channel=customer');
  }

  Future<List<dynamic>> getNearbyCaptains(double lat, double lng, {String? vehicleType}) async {
    final params = <String, String>{
      'lat': lat.toString(),
      'lng': lng.toString(),
      if (vehicleType != null && vehicleType.isNotEmpty) 'vehicle_type': vehicleType,
    };
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/mobile/captains/nearby', queryParameters: params), headers: h),
    );
    return _decodeList(res, endpointHint: '/api/mobile/captains/nearby', fallbackError: 'تعذر تحميل أقرب الطيارين');
  }

  Future<Map<String, dynamic>> getOrderTracking(String orderId) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/orders/${Uri.encodeComponent(orderId)}/tracking'), headers: h),
    );
    return _decode(res, endpointHint: '/api/orders/$orderId/tracking');
  }

  Future<Map<String, dynamic>> getRideTracking(String tripId) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/mobile/rides/${Uri.encodeComponent(tripId)}/tracking'), headers: h),
    );
    return _decode(res, endpointHint: '/api/mobile/rides/$tripId/tracking');
  }

  Future<Map<String, dynamic>> decideOrderQuote(String orderId, String decision) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/orders/${Uri.encodeComponent(orderId)}/quote-decision'),
        headers: h,
        body: jsonEncode({'decision': decision}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/orders/$orderId/quote-decision');
  }

  Future<Map<String, dynamic>> getOrderChat(String orderId) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/orders/${Uri.encodeComponent(orderId)}/chat'), headers: h),
    );
    return _decode(res, endpointHint: '/api/orders/$orderId/chat');
  }

  Future<Map<String, dynamic>> sendOrderChatMessage(String orderId, Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.post(_apiUri('/api/orders/${Uri.encodeComponent(orderId)}/chat'), headers: h, body: jsonEncode(payload)),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/orders/$orderId/chat');
  }

  Future<Map<String, dynamic>> voteOrderChatPoll(String orderId, String msgId, String option) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/orders/${Uri.encodeComponent(orderId)}/chat/${Uri.encodeComponent(msgId)}/vote'),
        headers: h,
        body: jsonEncode({'option': option}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/orders/$orderId/chat/$msgId/vote');
  }

  Future<Map<String, dynamic>> getRideChat(String tripId) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/rides/${Uri.encodeComponent(tripId)}/chat'), headers: h),
    );
    return _decode(res, endpointHint: '/api/rides/$tripId/chat');
  }

  Future<Map<String, dynamic>> sendRideChatMessage(String tripId, Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.post(_apiUri('/api/rides/${Uri.encodeComponent(tripId)}/chat'), headers: h, body: jsonEncode(payload)),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rides/$tripId/chat');
  }

  Future<Map<String, dynamic>> finishTrip(
    String tripId, {
    String actorRole = 'customer',
    String actorName = 'العميل',
    String? captainId,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/trips/${Uri.encodeComponent(tripId)}/finish'),
        headers: h,
        body: jsonEncode({
          'actor_role': actorRole,
          'actor_name': actorName,
          if (captainId != null) 'captain_id': captainId,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/trips/$tripId/finish');
  }

  Future<Map<String, dynamic>> cancelTrip(
    String tripId, {
    String actorRole = 'customer',
    String actorName = 'العميل',
    String? captainId,
    String? reason,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/trips/${Uri.encodeComponent(tripId)}/cancel'),
        headers: h,
        body: jsonEncode({
          'actor_role': actorRole,
          'actor_name': actorName,
          if (captainId != null) 'captain_id': captainId,
          if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/trips/$tripId/cancel');
  }

  Future<List<dynamic>> getPendingRatings({String? customerName}) async {
    final params = <String, String>{
      if (customerName != null && customerName.trim().isNotEmpty) 'customer_name': customerName.trim(),
    };
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/mobile/ratings/pending', queryParameters: params), headers: h),
    );
    return _decodeList(res, endpointHint: '/api/mobile/ratings/pending', fallbackError: 'تعذر تحميل التقييمات المعلقة');
  }

  Future<Map<String, dynamic>> submitRating({
    String? ratingId,
    String? captainId,
    String? customerName,
    String? customerPhone,
    String? refType,
    String? refId,
    String? refNumber,
    double? finalAmount,
    required int rating,
    String? comment,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/ratings'),
        headers: h,
        body: jsonEncode({
          if (ratingId != null) 'rating_id': ratingId,
          if (captainId != null) 'captain_id': captainId,
          if (customerName != null) 'customer_name': customerName,
          if (customerPhone != null) 'customer_phone': customerPhone,
          if (refType != null) 'ref_type': refType,
          if (refId != null) 'ref_id': refId,
          if (refNumber != null) 'ref_number': refNumber,
          if (finalAmount != null) 'final_amount': finalAmount,
          'rating': rating,
          if (comment != null) 'comment': comment,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/ratings');
  }

  Future<List<dynamic>> getSupportTickets({String? customerEmail, String? customerId}) async {
    final params = <String, String>{};
    if (customerEmail != null && customerEmail.trim().isNotEmpty) {
      params['customer_email'] = customerEmail.trim();
    }
    if (customerId != null && customerId.trim().isNotEmpty) {
      params['customer_id'] = customerId.trim();
    }
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/support/tickets', queryParameters: params), headers: h),
    );
    return _decodeList(res, endpointHint: '/api/support/tickets', fallbackError: 'تعذر تحميل تذاكر الدعم');
  }

  Future<Map<String, dynamic>> createSupportTicket({
    String? customerId,
    required String customerName,
    String? customerPhone,
    String? customerEmail,
    required String subject,
    String category = 'general',
    required String messageText,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/support/tickets'),
        headers: h,
        body: jsonEncode({
          if (customerId != null) 'customer_id': customerId,
          'customer_name': customerName,
          if (customerPhone != null) 'customer_phone': customerPhone,
          if (customerEmail != null) 'customer_email': customerEmail,
          'subject': subject,
          'category': category,
          'message_text': messageText,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/support/tickets');
  }

  Future<Map<String, dynamic>> getSupportMessages(String ticketId) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/support/tickets/${Uri.encodeComponent(ticketId)}/messages'), headers: h),
    );
    return _decode(res, endpointHint: '/api/support/tickets/$ticketId/messages');
  }

  Future<Map<String, dynamic>> sendSupportMessage(
    String ticketId, {
    required String senderName,
    required String messageText,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/support/tickets/${Uri.encodeComponent(ticketId)}/messages'),
        headers: h,
        body: jsonEncode({
          'sender_role': 'customer',
          'sender_name': senderName,
          'message_text': messageText,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/support/tickets/$ticketId/messages');
  }

  static String _safeBodySnippet(String body) {
    final singleLine = body.replaceAll(RegExp(r'\s+'), ' ').trim();
    final clipped = singleLine.length > 140 ? '${singleLine.substring(0, 140)}...' : singleLine;
    return clipped.replaceAll(RegExp(r'(token|password|secret|cookie|authorization)[^,\s}&]*', caseSensitive: false), '[REDACTED]');
  }

  static bool _looksLikeHtml(String trimmedBody, String contentType) {
    final lowerCt = contentType.toLowerCase();
    if (lowerCt.contains('text/html') || lowerCt.contains('application/xhtml')) {
      return true;
    }
    final lowerStart = trimmedBody.length > 32 ? trimmedBody.substring(0, 32).toLowerCase() : trimmedBody.toLowerCase();
    return lowerStart.startsWith('<!doctype') ||
        lowerStart.startsWith('<html') ||
        lowerStart.startsWith('<head') ||
        lowerStart.startsWith('<body') ||
        lowerStart.startsWith('<?xml');
  }

  static String _friendlyStatusError(int statusCode, {String? fallbackError}) {
    if (statusCode == 400) return fallbackError ?? 'البيانات المدخلة غير مكتملة أو غير صالحة';
    if (statusCode == 401) return 'انتهت الجلسة أو بيانات الدخول غير صحيحة، يرجى تسجيل الدخول مرة أخرى';
    if (statusCode == 403) return 'غير مصرح لك بتنفيذ هذا الإجراء';
    if (statusCode == 404) return 'الخدمة المطلوبة غير متوفرة حاليًا على الخادم';
    if (statusCode == 413) return 'حجم الصور أو البيانات المرفوعة كبير جدًا، يرجى تقليل حجم الصور والمحاولة مرة أخرى';
    if (statusCode == 429) return 'تم إرسال طلبات كثيرة، يرجى الانتظار قليلًا ثم المحاولة مرة أخرى';
    if (statusCode >= 500) return 'حدث خطأ مؤقت في الخادم، يرجى المحاولة مرة أخرى بعد قليل';
    return fallbackError ?? 'حدث خطأ في الاتصال بالخادم';
  }

  static String _friendlyNonJsonError(int statusCode, String trimmedBody, String contentType, {String? fallbackError}) {
    final lowerBody = trimmedBody.toLowerCase();
    if (statusCode == 301 ||
        statusCode == 302 ||
        statusCode == 303 ||
        statusCode == 307 ||
        statusCode == 308 ||
        lowerBody.contains('__cookie_check') ||
        lowerBody.contains('302 found') ||
        lowerBody.contains('accounts.google.com')) {
      return 'تعذر الاتصال بخادم التطبيق لأن رابط الخادم الحالي محمي ببوابة تحقق متصفح وليس رابط API عام. يرجى تحديث عنوان الخادم وإعادة المحاولة.';
    }
    if (statusCode == 413) {
      return 'حجم الصور أو البيانات المرفوعة كبير جدًا، يرجى تقليل حجم الصور والمحاولة مرة أخرى';
    }
    if (statusCode == 404) {
      return 'تعذر العثور على الخدمة المطلوبة على الخادم، يرجى التأكد من تحديث التطبيق وعنوان الخادم';
    }
    if (statusCode == 502 || statusCode == 503 || statusCode == 504) {
      return 'الخادم غير متاح مؤقتًا، يرجى المحاولة مرة أخرى بعد قليل';
    }
    if (statusCode >= 400) {
      return _friendlyStatusError(statusCode, fallbackError: fallbackError);
    }
    return fallbackError ?? 'تعذر قراءة استجابة الخادم (الاستجابة ليست بصيغة بيانات صالحة). يرجى التأكد من عنوان الخادم والمحاولة مرة أخرى.';
  }

  /// Safely validates status code, Content-Type, and response body before decoding JSON.
  /// Never calls jsonDecode on HTML responses and never exposes internal server details.
  static dynamic parseJsonResponse(
    http.Response res, {
    String? endpointHint,
    String? fallbackError,
  }) {
    final statusCode = res.statusCode;
    final contentType = res.headers['content-type'] ?? '';
    final rawBody = utf8.decode(res.bodyBytes, allowMalformed: true);
    final trimmed = rawBody.trimLeft();
    final endpoint = endpointHint ?? res.request?.url.path ?? 'unknown';

    if (trimmed.isEmpty) {
      if (statusCode >= 200 && statusCode < 300) {
        return <String, dynamic>{};
      }
      debugPrint('[OtlobhaCustomerApi] Empty error response: $endpoint status=$statusCode contentType=$contentType');
      throw ApiException(_friendlyStatusError(statusCode, fallbackError: fallbackError), statusCode: statusCode, contentType: contentType);
    }

    final isHtml = _looksLikeHtml(trimmed, contentType);
    final isJsonHeader = contentType.toLowerCase().contains('application/json') || contentType.toLowerCase().contains('+json');
    final looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');

    if (isHtml || (!isJsonHeader && !looksLikeJson)) {
      debugPrint(
        '[OtlobhaCustomerApi] Non-JSON response: $endpoint status=$statusCode contentType="$contentType" preview="${_safeBodySnippet(trimmed)}"',
      );
      throw ApiException(
        _friendlyNonJsonError(statusCode, trimmed, contentType, fallbackError: fallbackError),
        statusCode: statusCode,
        contentType: contentType,
      );
    }

    dynamic decoded;
    try {
      decoded = jsonDecode(trimmed);
    } on FormatException {
      debugPrint(
        '[OtlobhaCustomerApi] Malformed JSON: $endpoint status=$statusCode contentType="$contentType" preview="${_safeBodySnippet(trimmed)}"',
      );
      throw ApiException(
        _friendlyNonJsonError(statusCode, trimmed, contentType, fallbackError: fallbackError),
        statusCode: statusCode,
        contentType: contentType,
      );
    }

    if (statusCode < 200 || statusCode >= 300) {
      String? serverMsg;
      if (decoded is Map) {
        final rawErr = decoded['error'] ?? decoded['message'];
        if (rawErr != null && rawErr.toString().trim().isNotEmpty) {
          serverMsg = rawErr.toString().trim();
        }
      }
      debugPrint('[OtlobhaCustomerApi] API error: $endpoint status=$statusCode contentType="$contentType"');
      throw ApiException(
        serverMsg ?? _friendlyStatusError(statusCode, fallbackError: fallbackError),
        statusCode: statusCode,
        contentType: contentType,
      );
    }

    return decoded;
  }

  Map<String, dynamic> _decode(http.Response res, {String? endpointHint, String? fallbackError}) {
    final data = parseJsonResponse(res, endpointHint: endpointHint, fallbackError: fallbackError);
    if (data is Map<String, dynamic>) {
      return data;
    }
    if (data is Map) {
      return Map<String, dynamic>.from(data);
    }
    debugPrint('[OtlobhaCustomerApi] Expected JSON object on ${endpointHint ?? res.request?.url.path} status=${res.statusCode}');
    throw ApiException(fallbackError ?? 'استجابة غير متوقعة من الخادم، يرجى المحاولة مرة أخرى', statusCode: res.statusCode);
  }

  List<dynamic> _decodeList(http.Response res, {String? endpointHint, String? fallbackError}) {
    final data = parseJsonResponse(res, endpointHint: endpointHint, fallbackError: fallbackError);
    if (data is List<dynamic>) {
      return data;
    }
    debugPrint('[OtlobhaCustomerApi] Expected JSON list on ${endpointHint ?? res.request?.url.path} status=${res.statusCode}');
    throw ApiException(fallbackError ?? 'استجابة غير متوقعة من الخادم، يرجى المحاولة مرة أخرى', statusCode: res.statusCode);
  }

  void _ensureSuccess(http.Response res, {String? endpointHint, String? fallbackError}) {
    parseJsonResponse(res, endpointHint: endpointHint, fallbackError: fallbackError);
  }

  static String resolveMediaUrl(dynamic raw) {
    final str = (raw ?? '').toString().trim();
    if (str.isEmpty) return '';
    if (str.startsWith('http://') || str.startsWith('https://')) return str;
    if (str.startsWith('/')) return '$_resolvedBaseUrl$str';
    return str;
  }

  Future<Map<String, dynamic>> getStorefrontHome({
    String? filter,
    String? mainCategoryId,
    String? categoryId,
    String? brand,
    String? merchantId,
    int page = 1,
    int limit = 24,
    String? shuffleSeed,
  }) async {
    final qp = <String, String>{
      'page': '$page',
      'limit': '$limit',
      if (filter != null && filter.isNotEmpty) 'filter': filter,
      if (mainCategoryId != null && mainCategoryId.isNotEmpty) 'main_category_id': mainCategoryId,
      if (categoryId != null && categoryId.isNotEmpty) 'category_id': categoryId,
      if (brand != null && brand.isNotEmpty) 'brand': brand,
      if (merchantId != null && merchantId.isNotEmpty) 'merchant_id': merchantId,
      if (shuffleSeed != null && shuffleSeed.isNotEmpty) 'shuffle_seed': shuffleSeed,
    };
    final res = await _execute(
      () => http.get(
        _apiUri('/api/storefront/home', queryParameters: qp),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/storefront/home');
  }

  Future<Map<String, dynamic>> searchStorefront({
    String? q,
    String? categoryId,
    String? brand,
    String? merchantId,
    String? minPrice,
    String? maxPrice,
    String? sort,
    int limit = 30,
  }) async {
    final qp = <String, String>{
      'limit': '$limit',
      if (q != null && q.trim().isNotEmpty) 'q': q.trim(),
      if (categoryId != null && categoryId.isNotEmpty) 'category_id': categoryId,
      if (brand != null && brand.isNotEmpty) 'brand': brand,
      if (merchantId != null && merchantId.isNotEmpty) 'merchant_id': merchantId,
      if (minPrice != null && minPrice.trim().isNotEmpty) 'min_price': minPrice.trim(),
      if (maxPrice != null && maxPrice.trim().isNotEmpty) 'max_price': maxPrice.trim(),
      if (sort != null && sort.isNotEmpty) 'sort': sort,
    };
    final res = await _execute(
      () => http.get(
        _apiUri('/api/storefront/search', queryParameters: qp),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/storefront/search');
  }

  Future<Map<String, dynamic>> getStorefrontProductDetails(String productId) async {
    final encId = Uri.encodeComponent(productId);
    final res = await _execute(
      () => http.get(
        _apiUri('/api/storefront/products/$encId/details'),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/storefront/products/$productId');
  }

  Future<Map<String, dynamic>> getCustomerAdminProductEditMeta(String productId) async {
    final encId = Uri.encodeComponent(productId);
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/storefront/admin/products/$encId/edit-meta'),
        headers: h,
      ),
    );
    return _decode(res, endpointHint: '/api/storefront/admin/products/$productId/edit-meta');
  }

  Future<Map<String, dynamic>> updateProductAsCustomerAdmin(
    String productId,
    Map<String, dynamic> payload,
  ) async {
    final encId = Uri.encodeComponent(productId);
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/storefront/admin/products/$encId'),
        headers: h,
        body: jsonEncode(payload),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/storefront/admin/products/$productId');
  }

  Future<Map<String, dynamic>> askStorefrontAssistant(
    String message, {
    List<Map<String, String>> history = const [],
  }) async {
    final encodedBody = jsonEncode({
      'message': message,
      'prompt': message,
      if (history.isNotEmpty) 'history': history,
    });
    late http.Response res;
    for (int attempt = 0; attempt < 2; attempt++) {
      res = await _sendWithAuth(
        (h) => http.post(
          _apiUri('/api/storefront/assistant'),
          headers: h,
          body: encodedBody,
        ),
        json: true,
        timeout: const Duration(seconds: 25),
      );
      if (res.statusCode != 502 && res.statusCode != 503 && res.statusCode != 504) {
        break;
      }
      if (attempt == 0) {
        await Future.delayed(const Duration(milliseconds: 500));
      }
    }
    return _decode(res, endpointHint: '/api/storefront/assistant');
  }

  // ==================== RIDES V2 (UBER/CAREEM OSM + OSRM + NOMINATIM) ====================

  Future<Map<String, dynamic>> getRidesMapConfig() async {
    final res = await _execute(
      () => http.get(_apiUri('/api/rides/map-config'), headers: _headers(includeAuth: false)),
    );
    return _decode(res, endpointHint: '/api/rides/map-config');
  }

  Future<Map<String, dynamic>> searchRidePlaces(String query, {double? nearLat, double? nearLng}) async {
    final qp = <String, String>{
      'q': query.trim(),
      if (nearLat != null) 'lat': nearLat.toString(),
      if (nearLng != null) 'lng': nearLng.toString(),
    };
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/rides/geo/search', queryParameters: qp), headers: h),
    );
    return _decode(res, endpointHint: '/api/rides/geo/search');
  }

  Future<Map<String, dynamic>> rideLandmarks() async {
    final res = await _sendWithAuth((h) => http.get(_apiUri('/api/rides/geo/landmarks'), headers: h));
    return _decode(res, endpointHint: '/api/rides/geo/landmarks');
  }

  Future<Map<String, dynamic>> reverseGeocodeRide(double lat, double lng) async {
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/rides/geo/reverse', queryParameters: {'lat': lat.toString(), 'lng': lng.toString()}),
        headers: h,
      ),
    );
    return _decode(res, endpointHint: '/api/rides/geo/reverse');
  }

  Future<Map<String, dynamic>> estimateRide({
    required double pickupLat,
    required double pickupLng,
    double? dropoffLat,
    double? dropoffLng,
    String? dropoffAddress,
    List<Map<String, dynamic>>? stops,
    String? zoneId,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rides/estimate'),
        headers: h,
        body: jsonEncode({
          'pickup_lat': pickupLat,
          'pickup_lng': pickupLng,
          if (dropoffLat != null) 'dropoff_lat': dropoffLat,
          if (dropoffLng != null) 'dropoff_lng': dropoffLng,
          if (dropoffAddress != null && dropoffAddress.trim().isNotEmpty) 'dropoff_address': dropoffAddress.trim(),
          if (stops != null && stops.isNotEmpty) 'stops': stops,
          if (zoneId != null && zoneId.isNotEmpty) 'zone_id': zoneId,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rides/estimate');
  }

  Future<Map<String, dynamic>> requestRideV2(
    Map<String, dynamic> payload, {
    String? idempotencyKey,
  }) async {
    final key = _resolveIdempotencyKey(payload, explicitKey: idempotencyKey, prefix: 'ride2');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rides/request'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode(payload),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rides/request');
  }

  Future<Map<String, dynamic>> getMyRides() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/rides/my'), headers: h),
    );
    return _decode(res, endpointHint: '/api/rides/my');
  }

  Future<Map<String, dynamic>> getRideDetail(String tripId) async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/rides/${Uri.encodeComponent(tripId)}'), headers: h),
    );
    return _decode(res, endpointHint: '/api/rides/$tripId');
  }

  Future<Map<String, dynamic>> cancelRideV2(String tripId, {String reason = 'cancelled_by_customer'}) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rides/${Uri.encodeComponent(tripId)}/cancel'),
        headers: h,
        body: jsonEncode({'reason': reason}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rides/$tripId/cancel');
  }

  Future<Map<String, dynamic>> rateRideV2(String tripId, {required int stars, String comment = ''}) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rides/${Uri.encodeComponent(tripId)}/rate'),
        headers: h,
        body: jsonEncode({'rating': stars, 'stars': stars, 'comment': comment}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rides/$tripId/rate');
  }

  Future<Map<String, dynamic>> reportRideDispute(
    String tripId, {
    required String category,
    required String description,
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rides/${Uri.encodeComponent(tripId)}/dispute'),
        headers: h,
        body: jsonEncode({'category': category, 'description': description}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rides/$tripId/dispute');
  }

  // ==================== INDEPENDENT STORE PAGES, REVIEWS & FOLLOWS ====================

  Future<Map<String, dynamic>> getStorePage(String merchantId) async {
    final enc = Uri.encodeComponent(merchantId);
    final res = hasTokens
        ? await _sendWithAuth((h) => http.get(_apiUri('/api/stores/$enc'), headers: h))
        : await _execute(() => http.get(_apiUri('/api/stores/$enc'), headers: _headers(includeAuth: false)));
    return _decode(res, endpointHint: '/api/stores/$merchantId');
  }

  Future<Map<String, dynamic>> getStoreProducts(
    String merchantId, {
    String? categoryId,
    bool offersOnly = false,
    String? query,
    String sort = 'default',
    int page = 1,
    int limit = 20,
  }) async {
    final enc = Uri.encodeComponent(merchantId);
    final qp = <String, String>{
      'page': '$page',
      'limit': '$limit',
      'sort': sort,
      if (categoryId != null && categoryId.isNotEmpty) 'category_id': categoryId,
      if (offersOnly) 'offers_only': '1',
      if (query != null && query.trim().isNotEmpty) 'q': query.trim(),
    };
    final res = await _execute(
      () => http.get(
        _apiUri('/api/stores/$enc/products', queryParameters: qp),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/stores/$merchantId/products');
  }

  Future<Map<String, dynamic>> getStoreReviews(
    String merchantId, {
    String sort = 'newest',
    int page = 1,
    int limit = 15,
  }) async {
    final enc = Uri.encodeComponent(merchantId);
    final qp = <String, String>{'sort': sort, 'page': '$page', 'limit': '$limit'};
    final res = hasTokens
        ? await _sendWithAuth((h) => http.get(_apiUri('/api/stores/$enc/reviews', queryParameters: qp), headers: h))
        : await _execute(
            () => http.get(_apiUri('/api/stores/$enc/reviews', queryParameters: qp), headers: _headers(includeAuth: false)),
          );
    return _decode(res, endpointHint: '/api/stores/$merchantId/reviews');
  }

  Future<Map<String, dynamic>> submitStoreReview(
    String merchantId, {
    required String orderId,
    required int rating,
    required String comment,
  }) async {
    final enc = Uri.encodeComponent(merchantId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/stores/$enc/reviews'),
        headers: h,
        body: jsonEncode({'order_id': orderId, 'rating': rating, 'comment': comment}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/stores/$merchantId/reviews');
  }

  Future<Map<String, dynamic>> updateStoreReview(
    String merchantId,
    String reviewId, {
    required int rating,
    required String comment,
  }) async {
    final encM = Uri.encodeComponent(merchantId);
    final encR = Uri.encodeComponent(reviewId);
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/stores/$encM/reviews/$encR'),
        headers: h,
        body: jsonEncode({'rating': rating, 'comment': comment}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/stores/$merchantId/reviews/$reviewId');
  }

  Future<Map<String, dynamic>> getProductReviews(
    String productId, {
    String sort = 'newest',
    int page = 1,
    int limit = 15,
  }) async {
    final enc = Uri.encodeComponent(productId);
    final qp = <String, String>{'sort': sort, 'page': '$page', 'limit': '$limit'};
    final res = hasTokens
        ? await _sendWithAuth((h) => http.get(_apiUri('/api/products/$enc/reviews', queryParameters: qp), headers: h))
        : await _execute(
            () => http.get(_apiUri('/api/products/$enc/reviews', queryParameters: qp), headers: _headers(includeAuth: false)),
          );
    return _decode(res, endpointHint: '/api/products/$productId/reviews');
  }

  Future<Map<String, dynamic>> submitProductReview(
    String productId, {
    required String orderId,
    required int rating,
    required String comment,
    List<String> imageUrls = const [],
  }) async {
    final enc = Uri.encodeComponent(productId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/products/$enc/reviews'),
        headers: h,
        body: jsonEncode({
          'order_id': orderId,
          'rating': rating,
          'comment': comment,
          if (imageUrls.isNotEmpty) 'image_urls': imageUrls,
        }),
      ),
      json: true,
      timeout: _uploadTimeout,
    );
    return _decode(res, endpointHint: '/api/products/$productId/reviews');
  }

  Future<Map<String, dynamic>> reportReview({
    required String reviewType,
    required String reviewId,
    required String reason,
    String details = '',
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/reviews/report'),
        headers: h,
        body: jsonEncode({
          'review_type': reviewType,
          'review_id': reviewId,
          'reason': reason,
          'details': details,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/reviews/report');
  }

  Future<Map<String, dynamic>> followStore(String merchantId, {Map<String, bool>? prefs}) async {
    final enc = Uri.encodeComponent(merchantId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/stores/$enc/follow'),
        headers: h,
        body: jsonEncode(prefs ?? const <String, bool>{}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/stores/$merchantId/follow');
  }

  Future<Map<String, dynamic>> unfollowStore(String merchantId) async {
    final enc = Uri.encodeComponent(merchantId);
    final res = await _sendWithAuth(
      (h) => http.delete(_apiUri('/api/stores/$enc/follow'), headers: h),
    );
    return _decode(res, endpointHint: '/api/stores/$merchantId/follow');
  }

  Future<Map<String, dynamic>> updateStoreFollowPreferences(
    String merchantId, {
    required bool notifyNewOffers,
    required bool notifyDiscounts,
    required bool notifyNewProducts,
    required bool notifyBackInStock,
  }) async {
    final enc = Uri.encodeComponent(merchantId);
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/stores/$enc/follow/preferences'),
        headers: h,
        body: jsonEncode({
          'notify_new_offers': notifyNewOffers,
          'notify_discounts': notifyDiscounts,
          'notify_new_products': notifyNewProducts,
          'notify_back_in_stock': notifyBackInStock,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/stores/$merchantId/follow/preferences');
  }

  Future<Map<String, dynamic>> getFollowedStores() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/customer/followed-stores'), headers: h),
    );
    return _decode(res, endpointHint: '/api/customer/followed-stores');
  }

  Future<Map<String, dynamic>> getRecipes({String? q, String? category}) async {
    final qp = <String, String>{};
    if (q != null && q.trim().isNotEmpty) qp['q'] = q.trim();
    if (category != null && category.trim().isNotEmpty && category != 'all') {
      qp['category'] = category.trim();
    }
    final res = await _execute(
      () => http.get(
        _apiUri('/api/recipes', queryParameters: qp.isEmpty ? null : qp),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/recipes');
  }

  Future<Map<String, dynamic>> getRecipeDetail(String recipeId) async {
    final enc = Uri.encodeComponent(recipeId);
    final res = await _execute(
      () => http.get(
        _apiUri('/api/recipes/$enc'),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/recipes/$recipeId');
  }

  Future<Map<String, dynamic>> getMainCategories() async {
    final res = await _execute(
      () => http.get(
        _apiUri('/api/main-categories'),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/main-categories');
  }

  Future<Map<String, dynamic>> exploreMainCategory(
    String mainCategoryId, {
    String? merchantId,
    String? internalCategoryId,
    String? q,
    int page = 1,
    int limit = 24,
  }) async {
    final enc = Uri.encodeComponent(mainCategoryId);
    final qp = <String, String>{
      'page': '$page',
      'limit': '$limit',
    };
    if (merchantId != null && merchantId.trim().isNotEmpty) {
      qp['merchant_id'] = merchantId.trim();
    }
    if (internalCategoryId != null && internalCategoryId.trim().isNotEmpty) {
      qp['internal_category_id'] = internalCategoryId.trim();
    }
    if (q != null && q.trim().isNotEmpty) {
      qp['q'] = q.trim();
    }
    final res = await _execute(
      () => http.get(
        _apiUri('/api/main-categories/$enc/explore', queryParameters: qp),
        headers: _headers(includeAuth: false),
      ),
    );
    return _decode(res, endpointHint: '/api/main-categories/$mainCategoryId/explore');
  }

  // ==================== AUTHORIZED CUSTOMER-APP ADMIN: MAIN CATEGORIES & LINKS ====================

  Future<Map<String, dynamic>> adminGetMainCategories() async {
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/admin/main-categories'),
        headers: h,
      ),
    );
    return _decode(res, endpointHint: '/api/admin/main-categories');
  }

  Future<Map<String, dynamic>> adminCreateMainCategory(Map<String, dynamic> payload) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/admin/main-categories'),
        headers: h,
        body: jsonEncode(payload),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/admin/main-categories');
  }

  Future<Map<String, dynamic>> adminUpdateMainCategory(
    String id,
    Map<String, dynamic> payload,
  ) async {
    final enc = Uri.encodeComponent(id);
    final res = await _sendWithAuth(
      (h) => http.patch(
        _apiUri('/api/admin/main-categories/$enc'),
        headers: h,
        body: jsonEncode(payload),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/admin/main-categories/$id');
  }

  Future<Map<String, dynamic>> adminReorderMainCategories(List<String> orderedIds) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/admin/main-categories/reorder'),
        headers: h,
        body: jsonEncode({'ordered_ids': orderedIds}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/admin/main-categories/reorder');
  }

  Future<Map<String, dynamic>> adminDeleteMainCategory(String id) async {
    final enc = Uri.encodeComponent(id);
    final res = await _sendWithAuth(
      (h) => http.delete(
        _apiUri('/api/admin/main-categories/$enc'),
        headers: h,
      ),
    );
    return _decode(res, endpointHint: '/api/admin/main-categories/$id');
  }

  Future<Map<String, dynamic>> adminGetMainCategoryLinks(String mainCategoryId) async {
    final enc = Uri.encodeComponent(mainCategoryId);
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/admin/main-categories/$enc/links'),
        headers: h,
      ),
    );
    return _decode(res, endpointHint: '/api/admin/main-categories/$mainCategoryId/links');
  }

  Future<Map<String, dynamic>> adminGetMerchantInternalCategories(
    String merchantId, {
    String? mainCategoryId,
  }) async {
    final enc = Uri.encodeComponent(merchantId);
    final qp = <String, String>{};
    if (mainCategoryId != null && mainCategoryId.trim().isNotEmpty) {
      qp['main_category_id'] = mainCategoryId.trim();
    }
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri(
          '/api/admin/main-categories/merchants/$enc/internal-categories',
          queryParameters: qp.isEmpty ? null : qp,
        ),
        headers: h,
      ),
    );
    return _decode(
      res,
      endpointHint: '/api/admin/main-categories/merchants/$merchantId/internal-categories',
    );
  }

  Future<Map<String, dynamic>> adminLinkMerchantToMainCategory(
    String mainCategoryId,
    Map<String, dynamic> payload,
  ) async {
    final enc = Uri.encodeComponent(mainCategoryId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/admin/main-categories/$enc/merchant-links'),
        headers: h,
        body: jsonEncode(payload),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/admin/main-categories/$mainCategoryId/merchant-links');
  }

  Future<Map<String, dynamic>> adminUnlinkMerchantFromMainCategory(
    String mainCategoryId,
    String merchantId,
  ) async {
    final encMc = Uri.encodeComponent(mainCategoryId);
    final encMer = Uri.encodeComponent(merchantId);
    final res = await _sendWithAuth(
      (h) => http.delete(
        _apiUri('/api/admin/main-categories/$encMc/merchant-links/$encMer'),
        headers: h,
      ),
    );
    return _decode(
      res,
      endpointHint: '/api/admin/main-categories/$mainCategoryId/merchant-links/$merchantId',
    );
  }

  Future<Map<String, dynamic>> adminUnlinkInternalCategoryFromMainCategory(
    String mainCategoryId,
    String linkId,
  ) async {
    final encMc = Uri.encodeComponent(mainCategoryId);
    final encLink = Uri.encodeComponent(linkId);
    final res = await _sendWithAuth(
      (h) => http.delete(
        _apiUri('/api/admin/main-categories/$encMc/category-links/$encLink'),
        headers: h,
      ),
    );
    return _decode(
      res,
      endpointHint: '/api/admin/main-categories/$mainCategoryId/category-links/$linkId',
    );
  }

  // ===========================================================================
  // Intercity Travel Bookings («حجز للسفر» - Private & Public)
  // ===========================================================================

  Future<List<Map<String, dynamic>>> getTravelTrips({
    String travelType = 'public',
    String? fromCity,
    String? toCity,
  }) async {
    final query = <String, String>{};
    final cleanType = travelType.trim().toLowerCase();
    if (cleanType == 'private' || cleanType == 'public') {
      query['travel_type'] = cleanType;
    }
    if (fromCity != null && fromCity.trim().isNotEmpty) {
      query['from'] = fromCity.trim();
    }
    if (toCity != null && toCity.trim().isNotEmpty) {
      query['to'] = toCity.trim();
    }

    final res = hasTokens
        ? await _sendWithAuth(
            (h) => http.get(_apiUri('/api/travel-trips', queryParameters: query), headers: h),
          )
        : await _execute(
            () => http.get(
              _apiUri('/api/travel-trips', queryParameters: query),
              headers: _headers(includeAuth: false),
            ),
          );
    final decoded = _decode(res, endpointHint: '/api/travel-trips');
    final rawList = (decoded['travel_trips'] as List?) ?? [];
    return rawList
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  Future<Map<String, dynamic>> bookTravelTrip(
    String tripId, {
    int seatsBooked = 1,
    String paymentMethod = 'cash',
    String paymentProofImageUrl = '',
    String? idempotencyKey,
  }) async {
    final encId = Uri.encodeComponent(tripId);
    final key = _resolveIdempotencyKey(null, explicitKey: idempotencyKey, prefix: 'trv');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/travel-trips/$encId/book'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode({
          'seats_booked': seatsBooked < 1 ? 1 : seatsBooked,
          'payment_method': paymentMethod,
          if (paymentProofImageUrl.trim().isNotEmpty)
            'payment_proof_image_url': paymentProofImageUrl.trim(),
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/travel-trips/$tripId/book');
  }

  Future<List<Map<String, dynamic>>> getCustomerTravelBookings() async {
    if (!hasTokens) return [];
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/customer/travel-bookings'), headers: h),
    );
    final decoded = _decode(res, endpointHint: '/api/customer/travel-bookings');
    final rawList = (decoded['bookings'] as List?) ?? [];
    return rawList
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  Future<Map<String, dynamic>> cancelCustomerTravelBooking(
    String bookingId, {
    String? reason,
  }) async {
    final encId = Uri.encodeComponent(bookingId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/customer/travel-bookings/$encId/cancel'),
        headers: h,
        body: jsonEncode({
          if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/customer/travel-bookings/$bookingId/cancel');
  }

  Future<Map<String, dynamic>> getCustomerTravelTicketLink(String bookingId) async {
    final encId = Uri.encodeComponent(bookingId);
    final res = await _sendWithAuth(
      (h) => http.get(
        _apiUri('/api/customer/travel-bookings/$encId/ticket-link'),
        headers: h,
      ),
    );
    return _decode(res, endpointHint: '/api/customer/travel-bookings/$bookingId/ticket-link');
  }

  Future<Map<String, bool>> fetchMerchantOpenStates() async {
    final res = await _execute(
      () => http.get(
        _apiUri('/api/merchants', queryParameters: const {'approved_only': '1'}),
        headers: _headers(includeAuth: false),
      ),
      timeout: const Duration(seconds: 10),
    );
    final decoded = parseJsonResponse(res, endpointHint: '/api/merchants?approved_only=1');
    final list = decoded is List
        ? decoded
        : (decoded is Map && decoded['merchants'] is List ? decoded['merchants'] as List : const []);
    final states = <String, bool>{};
    for (final raw in list) {
      if (raw is Map) {
        final id = (raw['id'] ?? '').toString().trim();
        if (id.isNotEmpty) {
          final v = raw.containsKey('is_open_now') ? raw['is_open_now'] : raw['is_open'];
          states[id] = v == true || v == 1 || v == '1' || v == 'true';
        }
      }
    }
    return states;
  }

  // =========================================================================
  // Otlobha Rewards («افتحها من اطلبها») APIs
  // =========================================================================
  Future<Map<String, dynamic>> getRewardsPublicConfig() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/rewards/public-config'), headers: h),
    );
    return _decode(res, endpointHint: '/api/rewards/public-config');
  }

  Future<Map<String, dynamic>> getMyRewards() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/rewards/me'), headers: h),
    );
    return _decode(res, endpointHint: '/api/rewards/me');
  }

  Future<Map<String, dynamic>> openRewardBox(
    String boxId, {
    String? idempotencyKey,
  }) async {
    final enc = Uri.encodeComponent(boxId);
    final key = idempotencyKey ?? _resolveIdempotencyKey({'boxId': boxId}, prefix: 'rwbox');
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rewards/boxes/$enc/open'),
        headers: {...h, 'Idempotency-Key': key},
        body: jsonEncode({'idempotency_key': key}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rewards/boxes/$boxId/open');
  }

  Future<Map<String, dynamic>> acknowledgeRewardOpening(String openingId) async {
    final enc = Uri.encodeComponent(openingId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rewards/openings/$enc/acknowledge'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rewards/openings/$openingId/acknowledge');
  }

  Future<Map<String, dynamic>> evaluateCartRewards({
    required double subtotal,
    required double deliveryFee,
    required List<String> merchantIds,
    List<String> categoryIds = const [],
    List<String> productIds = const [],
    String? couponCode,
    String serviceKey = 'stores',
  }) async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rewards/cart/evaluate'),
        headers: h,
        body: jsonEncode({
          'subtotal': subtotal,
          'delivery_fee': deliveryFee,
          'merchant_ids': merchantIds,
          'category_ids': categoryIds,
          'product_ids': productIds,
          if (couponCode != null && couponCode.trim().isNotEmpty) 'coupon_code': couponCode.trim(),
          'service_key': serviceKey,
        }),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rewards/cart/evaluate');
  }

  // «رادار اطلبها – تحدي المفتاح» APIs
  Future<Map<String, dynamic>> getMyRadarChallenge() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/radar/me'), headers: h),
    );
    return _decode(res, endpointHint: '/api/radar/me');
  }

  // «كوبون الخدش»: coupons merged into افتحها keys.
  Future<Map<String, dynamic>> getMyScratchCoupons() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/rewards/scratch/me'), headers: h),
    );
    return _decode(res, endpointHint: '/api/rewards/scratch/me');
  }

  Future<Map<String, dynamic>> issueScratchCoupon() async {
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rewards/scratch/issue'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rewards/scratch/issue');
  }

  Future<Map<String, dynamic>> revealScratchCoupon(String cardId) async {
    final enc = Uri.encodeComponent(cardId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/rewards/scratch/$enc/reveal'),
        headers: h,
        body: jsonEncode({}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/rewards/scratch/$cardId/reveal');
  }

  Future<Map<String, dynamic>> answerRadarChallenge(String challengeId, bool hasOrder) async {
    final enc = Uri.encodeComponent(challengeId);
    final res = await _sendWithAuth(
      (h) => http.post(
        _apiUri('/api/radar/challenges/$enc/answer'),
        headers: h,
        body: jsonEncode({'has_order': hasOrder}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/radar/challenges/$challengeId/answer');
  }

  // «السلة المتروكة»: saved cart sync so the cart survives closing the app.
  Future<Map<String, dynamic>> getSavedCart() async {
    final res = await _sendWithAuth(
      (h) => http.get(_apiUri('/api/customer/cart'), headers: h),
    );
    return _decode(res, endpointHint: '/api/customer/cart');
  }

  Future<Map<String, dynamic>> syncSavedCart(List<Map<String, dynamic>> items) async {
    final res = await _sendWithAuth(
      (h) => http.put(
        _apiUri('/api/customer/cart'),
        headers: h,
        body: jsonEncode({'items': items}),
      ),
      json: true,
    );
    return _decode(res, endpointHint: '/api/customer/cart');
  }
}
