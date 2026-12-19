import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'admin_api_client.dart';

class AdminPushChannels {
  static const String tasks = 'otlobha_tasks_channel';
  static const String dispatch = 'otlobha_dispatch_channel';
  static const String admin = 'otlobha_admin_alerts_v2_channel';
  static const String orders = 'otlobha_orders_channel';
  static const String chat = 'otlobha_chat_channel';
  static const String silent = 'otlobha_silent_channel';

  static List<AndroidNotificationChannel> all() => [
        AndroidNotificationChannel(
          tasks,
          'مهام وتكليفات الإدارة',
          description: 'إشعارات المهام والتكليفات الفورية من السوبر أدمن وتحديثات حالتها',
          importance: Importance.max,
          playSound: true,
          enableVibration: true,
          vibrationPattern: Int64List.fromList([0, 420, 160, 420, 160, 420]),
        ),
        AndroidNotificationChannel(
          dispatch,
          'تنبيهات تشغيلية عاجلة',
          description: 'تأخر إسناد الطلبات، التصعيد العاجل، وحالات الطوارئ التشغيلية',
          importance: Importance.max,
          playSound: true,
          enableVibration: true,
          vibrationPattern: Int64List.fromList([0, 450, 180, 450, 180, 450]),
        ),
        AndroidNotificationChannel(
          admin,
          'تنبيهات الإدارة والتصعيد',
          description: 'تنبيهات الشكاوى، التسويات المالية، وتحديثات مركز العمليات',
          importance: Importance.max,
          playSound: true,
          enableVibration: true,
          vibrationPattern: Int64List.fromList([0, 300, 150, 300]),
        ),
        AndroidNotificationChannel(
          orders,
          'مراقبة الطلبات',
          description: 'تنبيهات متابعة مراحل الطلبات والمتاجر',
          importance: Importance.high,
          playSound: true,
          enableVibration: true,
          vibrationPattern: Int64List.fromList([0, 220, 120, 220]),
        ),
        AndroidNotificationChannel(
          chat,
          'محادثات الدعم والطلبات',
          description: 'تنبيهات الرسائل التي تتطلب تدخل الدعم الفني أو الإدارة',
          importance: Importance.high,
          playSound: true,
          enableVibration: true,
          vibrationPattern: Int64List.fromList([0, 200, 100, 200]),
        ),
        const AndroidNotificationChannel(
          silent,
          'تنبيهات صامتة',
          description: 'إشعارات صامتة بدون صوت أو اهتزاز',
          importance: Importance.defaultImportance,
          playSound: false,
          enableVibration: false,
        ),
      ];
}

@pragma('vm:entry-point')
Future<void> otlobhaAdminBackgroundHandler(RemoteMessage message) async {
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp();
    }
    final incomingId = (message.data['notification_id'] ?? message.data['id'] ?? '').toString().trim();
    if (incomingId.isNotEmpty) {
      try {
        final prefs = await SharedPreferences.getInstance();
        final existingCsv = prefs.getString('otlobha_bg_shown_ids_csv') ?? '';
        final parts = existingCsv.split(',').where((e) => e.trim().isNotEmpty).toList();
        if (!parts.contains(incomingId)) {
          parts.add(incomingId);
          while (parts.length > 200) {
            parts.removeAt(0);
          }
          await prefs.setString('otlobha_bg_shown_ids_csv', parts.join(','));
        }
      } catch (_) {}
    }
    // When FCM sends a data-only message (or without notification block), display it via local notifications
    // with the proper high-priority channel so it wakes the screen even when the app is terminated.
    if (message.notification == null && message.data.isNotEmpty) {
      final title = message.data['title_ar']?.toString() ??
          message.data['title']?.toString() ??
          'تنبيه إداري – اطلبها';
      final body = message.data['body_ar']?.toString() ?? message.data['body']?.toString() ?? '';
      if (title.isNotEmpty || body.isNotEmpty) {
        final plugin = FlutterLocalNotificationsPlugin();
        const initSettings = InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
          iOS: DarwinInitializationSettings(),
        );
        await plugin.initialize(initSettings);
        final androidPlugin = plugin.resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>();
        if (androidPlugin != null) {
          for (final ch in AdminPushChannels.all()) {
            await androidPlugin.createNotificationChannel(ch);
          }
        }
        final channelId = message.data['channel_id']?.toString() ??
            ((message.data['task_id']?.toString() ?? '').isNotEmpty
                ? AdminPushChannels.tasks
                : AdminPushChannels.admin);
        await plugin.show(
          DateTime.now().millisecondsSinceEpoch.remainder(1000000),
          title,
          body,
          NotificationDetails(
            android: AndroidNotificationDetails(
              channelId,
              'تنبيهات اطلبها الإدارة',
              importance: Importance.max,
              priority: Priority.max,
              playSound: true,
              enableVibration: true,
              icon: '@mipmap/ic_launcher',
              styleInformation: BigTextStyleInformation(body),
            ),
            iOS: const DarwinNotificationDetails(
              presentAlert: true,
              presentBadge: true,
              presentSound: true,
            ),
          ),
          payload: jsonEncode(message.data),
        );
      }
    }
  } catch (e) {
    debugPrint('[AdminPush] Background handler skipped: $e');
  }
}

class AdminPushNotificationService {
  AdminPushNotificationService._();
  static final AdminPushNotificationService instance = AdminPushNotificationService._();

  static const String _prefDeviceIdKey = 'otlobha_admin_push_device_id_v1';
  static const String _prefSoundKey = 'otlobha_admin_push_sound_v1';
  static const String _prefVibrationKey = 'otlobha_admin_push_vibration_v1';
  static const String _prefSubscribedTopicsKey = 'otlobha_admin_fcm_topics_v1';
  static const String _prefNotifiedAlertsKey = 'otlobha_admin_notified_alerts_v1';
  static const String _prefBgShownIdsCsvKey = 'otlobha_bg_shown_ids_csv';
  static const String _prefBgApiBaseUrlKey = 'otlobha_bg_api_base_url';
  static const MethodChannel _bgChannel = MethodChannel('com.otlobha/background_push');

  final FlutterLocalNotificationsPlugin _local = FlutterLocalNotificationsPlugin();
  final Set<String> _notifiedKeys = <String>{};
  bool _initialized = false;
  bool _firebaseReady = false;
  bool _soundEnabled = true;
  bool _vibrationEnabled = true;
  String? _currentToken;
  String? _deviceId;
  OtlobhaAdminApi? _boundApi;
  void Function(Map<String, dynamic> data)? _onTap;
  VoidCallback? _onForegroundMessage;
  Map<String, dynamic>? _pendingTap;
  StreamSubscription<RemoteMessage>? _msgSub;
  StreamSubscription<RemoteMessage>? _openSub;
  StreamSubscription<String>? _refreshSub;

  bool get isFirebaseReady => _firebaseReady;
  bool get soundEnabled => _soundEnabled;
  bool get vibrationEnabled => _vibrationEnabled;
  String? get currentToken => _currentToken;
  String? get deviceId => _deviceId;

  Future<void> initialize({
    void Function(Map<String, dynamic> data)? onTap,
    VoidCallback? onForegroundMessage,
  }) async {
    _onTap = onTap;
    _onForegroundMessage = onForegroundMessage;
    if (_initialized) {
      _flushPendingTap();
      return;
    }
    _initialized = true;

    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefBgApiBaseUrlKey, OtlobhaAdminApi.baseUrl);
    _soundEnabled = prefs.getBool(_prefSoundKey) ?? true;
    _vibrationEnabled = prefs.getBool(_prefVibrationKey) ?? true;
    final savedNotified = prefs.getStringList(_prefNotifiedAlertsKey) ?? const [];
    _notifiedKeys.addAll(savedNotified);
    final bgCsv = prefs.getString(_prefBgShownIdsCsvKey) ?? '';
    for (final rawId in bgCsv.split(',')) {
      final cleanId = rawId.trim();
      if (cleanId.isNotEmpty) _notifiedKeys.add(cleanId);
    }
    var savedDevice = prefs.getString(_prefDeviceIdKey);
    if (savedDevice == null || savedDevice.isEmpty) {
      savedDevice = 'adm_${DateTime.now().millisecondsSinceEpoch}_${Random.secure().nextInt(99999)}';
      await prefs.setString(_prefDeviceIdKey, savedDevice);
    }
    _deviceId = savedDevice;

    await _initNativeBackgroundBridge();
    await _initLocalNotifications();
    await _initFirebaseMessaging();
    unawaited(scheduleNativeBackgroundSync(fastCheck: false));
    _flushPendingTap();
  }

  Future<void> _initNativeBackgroundBridge() async {
    if (kIsWeb || !Platform.isAndroid) return;
    try {
      _bgChannel.setMethodCallHandler((MethodCall call) async {
        if (call.method == 'onBackgroundNotificationTap') {
          final raw = call.arguments?.toString() ?? '';
          if (raw.trim().isNotEmpty) {
            try {
              final decoded = jsonDecode(raw);
              if (decoded is Map) {
                _dispatchTap(Map<String, dynamic>.from(decoded));
              }
            } catch (_) {}
          }
        }
      });

      final initialPayload = await _bgChannel
          .invokeMethod<String>('consumeInitialNotification')
          .timeout(const Duration(seconds: 3), onTimeout: () => null);
      if (initialPayload != null && initialPayload.trim().isNotEmpty) {
        try {
          final decoded = jsonDecode(initialPayload);
          if (decoded is Map) {
            _pendingTap = Map<String, dynamic>.from(decoded);
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  Future<void> scheduleNativeBackgroundSync({bool fastCheck = false}) async {
    if (kIsWeb || !Platform.isAndroid) return;
    final cleanBase = OtlobhaAdminApi.baseUrl.trim().replaceAll(RegExp(r'/+$'), '');
    try {
      final prefs = await SharedPreferences.getInstance();
      if (cleanBase.isNotEmpty) {
        await prefs.setString(_prefBgApiBaseUrlKey, cleanBase);
      }
    } catch (_) {}
    try {
      await _bgChannel.invokeMethod<void>('scheduleBackgroundSync', <String, dynamic>{
        'fast_check': fastCheck,
        'api_base_url': cleanBase,
        'app': 'admin',
      }).timeout(const Duration(seconds: 3));
    } catch (_) {}
  }

  Future<void> refreshShownIdsFromStorage() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.reload();
      final bgCsv = prefs.getString(_prefBgShownIdsCsvKey) ?? '';
      for (final rawId in bgCsv.split(',')) {
        final cleanId = rawId.trim();
        if (cleanId.isNotEmpty) _notifiedKeys.add(cleanId);
      }
    } catch (_) {}
  }

  Future<void> _initLocalNotifications() async {
    try {
      const initSettings = InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        iOS: DarwinInitializationSettings(
          requestAlertPermission: false,
          requestBadgePermission: false,
          requestSoundPermission: false,
        ),
      );
      await _local.initialize(
        initSettings,
        onDidReceiveNotificationResponse: (NotificationResponse response) {
          final payload = response.payload ?? '';
          if (payload.isNotEmpty) {
            try {
              final decoded = jsonDecode(payload);
              if (decoded is Map) {
                _dispatchTap(Map<String, dynamic>.from(decoded));
              }
            } catch (_) {}
          }
        },
      );

      // Handle cold-start tap when launched from a local notification while terminated
      final launchDetails = await _local.getNotificationAppLaunchDetails();
      final launchPayload = launchDetails?.notificationResponse?.payload ?? '';
      if (launchDetails?.didNotificationLaunchApp == true && launchPayload.isNotEmpty) {
        try {
          final decoded = jsonDecode(launchPayload);
          if (decoded is Map) {
            _pendingTap = Map<String, dynamic>.from(decoded);
          }
        } catch (_) {}
      }

      final androidPlugin = _local.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      if (androidPlugin != null) {
        for (final ch in AdminPushChannels.all()) {
          await androidPlugin.createNotificationChannel(ch);
        }
        await androidPlugin.requestNotificationsPermission();
      }
    } catch (e) {
      debugPrint('[AdminPush] Local notification init skipped: $e');
    }
  }

  Future<void> _initFirebaseMessaging() async {
    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp().timeout(const Duration(seconds: 5));
      }
      _firebaseReady = Firebase.apps.isNotEmpty;
    } catch (e) {
      debugPrint('[AdminPush] Firebase init skipped: $e');
      _firebaseReady = false;
      return;
    }
    if (!_firebaseReady) return;

    try {
      final messaging = FirebaseMessaging.instance;
      await messaging.setAutoInitEnabled(true);
      await messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
        provisional: false,
      );
      await messaging.setForegroundNotificationPresentationOptions(
        alert: true,
        badge: true,
        sound: true,
      );

      _msgSub?.cancel();
      _msgSub = FirebaseMessaging.onMessage.listen((RemoteMessage msg) {
        _onForegroundMessage?.call();
        _showLocalFromRemote(msg);
      });

      _openSub?.cancel();
      _openSub = FirebaseMessaging.onMessageOpenedApp.listen((RemoteMessage msg) {
        _dispatchTap(Map<String, dynamic>.from(msg.data));
      });

      final initial = await messaging.getInitialMessage();
      if (initial != null) {
        _pendingTap = Map<String, dynamic>.from(initial.data);
      }

      _refreshSub?.cancel();
      _refreshSub = messaging.onTokenRefresh.listen((newToken) {
        final clean = newToken.trim();
        if (clean.isNotEmpty) {
          _currentToken = clean;
          if (_boundApi != null && _boundApi!.isAuthenticated) {
            unawaited(syncTokenToBackend(_boundApi!));
          }
        }
      });

      final tok = await messaging
          .getToken()
          .timeout(const Duration(seconds: 8), onTimeout: () => null);
      if (tok != null && tok.trim().isNotEmpty) {
        _currentToken = tok.trim();
      }
    } catch (e) {
      debugPrint('[AdminPush] Messaging setup warning: $e');
    }
  }

  Future<void> _markNotified(String key) async {
    final cleanKey = key.trim();
    if (cleanKey.isEmpty) return;
    _notifiedKeys.add(cleanKey);
    try {
      final prefs = await SharedPreferences.getInstance();
      final list = _notifiedKeys.toList();
      final trimmed = list.length > 160 ? list.sublist(list.length - 160) : list;
      _notifiedKeys
        ..clear()
        ..addAll(trimmed);
      await prefs.setStringList(_prefNotifiedAlertsKey, trimmed);
      final bgCsv = prefs.getString(_prefBgShownIdsCsvKey) ?? '';
      final bgParts = bgCsv.split(',').map((e) => e.trim()).where((e) => e.isNotEmpty).toList();
      if (!bgParts.contains(cleanKey)) {
        bgParts.add(cleanKey);
        final bgTrimmed = bgParts.length > 200 ? bgParts.sublist(bgParts.length - 200) : bgParts;
        await prefs.setString(_prefBgShownIdsCsvKey, bgTrimmed.join(','));
      }
    } catch (_) {}
  }

  Future<void> syncUnreadNotificationsToStatusBar(List<Map<String, dynamic>> notifications) async {
    if (notifications.isEmpty) return;
    await refreshShownIdsFromStorage();
    for (final n in notifications.take(5)) {
      final id = (n['id'] ?? '').toString().trim();
      if (id.isEmpty || _notifiedKeys.contains(id)) continue;
      final isRead = n['is_read'] == true || n['is_read'] == 1;
      if (isRead) {
        await _markNotified(id);
        continue;
      }
      final title = (n['title_ar'] ?? 'تنبيه إداري – اطلبها').toString().trim();
      final body = (n['body_ar'] ?? '').toString().trim();
      final cat = (n['category'] ?? 'operational').toString().toLowerCase();
      final dl = (n['deep_link'] ?? 'notifications').toString();
      await showSystemAlertNotification(
        dedupeKey: id,
        title: title,
        body: body,
        urgent: cat == 'alert' || dl.startsWith('order:'),
        data: {
          'notification_id': id,
          'deep_link': dl,
          'category': cat,
          if (dl.startsWith('order:')) 'order_id': dl.substring(6).trim(),
        },
      );
    }
  }

  Future<bool> showSystemAlertNotification({
    required String dedupeKey,
    required String title,
    required String body,
    bool urgent = false,
    Map<String, dynamic>? data,
  }) async {
    final cleanKey = dedupeKey.trim();
    if (cleanKey.isNotEmpty && _notifiedKeys.contains(cleanKey)) {
      return false;
    }
    if (cleanKey.isNotEmpty) {
      await _markNotified(cleanKey);
    }

    final requestedChannel = urgent ? AdminPushChannels.dispatch : AdminPushChannels.admin;
    final channelId =
        (!_soundEnabled && !_vibrationEnabled) ? AdminPushChannels.silent : requestedChannel;
    final payloadMap = Map<String, dynamic>.from(data ?? const <String, dynamic>{});
    final notifId = (cleanKey.isNotEmpty
            ? cleanKey.hashCode.abs()
            : DateTime.now().millisecondsSinceEpoch)
        .remainder(1000000);

    try {
      await _local.show(
        notifId,
        title.isEmpty ? 'تنبيه تأخر طلب – اطلبها' : title,
        body,
        NotificationDetails(
          android: AndroidNotificationDetails(
            channelId,
            urgent ? 'تنبيهات تشغيلية عاجلة' : 'تنبيهات الإدارة والتصعيد',
            importance: Importance.max,
            priority: Priority.max,
            playSound: _soundEnabled,
            enableVibration: _vibrationEnabled,
            icon: '@mipmap/ic_launcher',
            styleInformation: BigTextStyleInformation(body),
          ),
          iOS: DarwinNotificationDetails(
            presentAlert: true,
            presentBadge: true,
            presentSound: _soundEnabled,
          ),
        ),
        payload: jsonEncode(payloadMap),
      );
      return true;
    } catch (e) {
      debugPrint('[AdminPush] Local alert display warning: $e');
      return false;
    }
  }

  Future<void> _showLocalFromRemote(RemoteMessage msg) async {
    final alertId = (msg.data['alert_id'] ?? '').toString().trim();
    final escLevel = (msg.data['escalation_level'] ?? '0').toString().trim();
    if (alertId.isNotEmpty) {
      final key = 'alert:$alertId:$escLevel';
      if (_notifiedKeys.contains(key)) return;
      await _markNotified(key);
    }

    final title = msg.notification?.title ??
        msg.data['title_ar']?.toString() ??
        'تنبيه إداري – اطلبها';
    final body = msg.notification?.body ?? msg.data['body_ar']?.toString() ?? '';
    final requestedChannel = msg.data['channel_id']?.toString() ??
        ((msg.data['task_id']?.toString() ?? '').isNotEmpty
            ? AdminPushChannels.tasks
            : AdminPushChannels.admin);
    final channelId =
        (!_soundEnabled && !_vibrationEnabled) ? AdminPushChannels.silent : requestedChannel;

    try {
      await _local.show(
        DateTime.now().millisecondsSinceEpoch.remainder(1000000),
        title,
        body,
        NotificationDetails(
          android: AndroidNotificationDetails(
            channelId,
            'تنبيهات اطلبها الإدارة',
            importance: Importance.max,
            priority: Priority.max,
            playSound: _soundEnabled,
            enableVibration: _vibrationEnabled,
            icon: '@mipmap/ic_launcher',
            styleInformation: BigTextStyleInformation(body),
          ),
          iOS: DarwinNotificationDetails(
            presentAlert: true,
            presentBadge: true,
            presentSound: _soundEnabled,
          ),
        ),
        payload: jsonEncode(msg.data),
      );
    } catch (_) {}
  }

  String _sanitizeTopic(String raw) {
    return raw.replaceAll(RegExp(r'[^a-zA-Z0-9-_.~%]'), '_');
  }

  Future<void> _syncAdminTopics(AdminSessionUser user) async {
    if (!_firebaseReady) return;
    try {
      final desired = <String>{
        'otlobha_admin_all',
        _sanitizeTopic('otlobha_admin_${user.id}'),
        _sanitizeTopic('otlobha_admin_role_${user.roleCode}'),
      };
      final prefs = await SharedPreferences.getInstance();
      final prev = (prefs.getStringList(_prefSubscribedTopicsKey) ?? const []).toSet();

      for (final oldTopic in prev.difference(desired)) {
        try {
          await FirebaseMessaging.instance.unsubscribeFromTopic(oldTopic);
        } catch (_) {}
      }
      for (final topic in desired) {
        try {
          await FirebaseMessaging.instance.subscribeToTopic(topic);
        } catch (_) {}
      }
      await prefs.setStringList(_prefSubscribedTopicsKey, desired.toList());
    } catch (e) {
      debugPrint('[AdminPush] Topic sync warning: $e');
    }
  }

  Future<void> unsubscribeAllTopicsOnLogout() async {
    if (!_firebaseReady) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      final prev = prefs.getStringList(_prefSubscribedTopicsKey) ?? const [];
      for (final topic in prev) {
        try {
          await FirebaseMessaging.instance.unsubscribeFromTopic(topic);
        } catch (_) {}
      }
      await prefs.remove(_prefSubscribedTopicsKey);
    } catch (_) {}
  }

  Future<void> syncTokenToBackend(OtlobhaAdminApi api) async {
    _boundApi = api;
    unawaited(scheduleNativeBackgroundSync(fastCheck: true));
    final user = api.currentUser;
    if (!api.isAuthenticated || user == null) return;

    // Subscribe to role/user/broadcast topics for resilient background & terminated delivery
    unawaited(_syncAdminTopics(user));

    if ((_currentToken ?? '').isEmpty && _firebaseReady) {
      try {
        final t = await FirebaseMessaging.instance
            .getToken()
            .timeout(const Duration(seconds: 6), onTimeout: () => null);
        if (t != null && t.trim().isNotEmpty) {
          _currentToken = t.trim();
        }
      } catch (_) {}
    }

    final tok = _currentToken;
    final dev = _deviceId;
    if (tok == null || tok.length < 20 || dev == null) return;

    // Retry up to 3 times with backoff so intermittent network never leaves a device unregistered
    for (var attempt = 1; attempt <= 3; attempt++) {
      try {
        final ok = await api.registerPushDevice(
          fcmToken: tok,
          deviceId: dev,
          appVersion: '2.0.0',
          deviceLabel: '${Platform.isIOS ? 'iOS' : 'Android'} Admin (${user.roleCode})',
        );
        if (ok) return;
      } catch (e) {
        debugPrint('[AdminPush] Token sync attempt $attempt failed: $e');
      }
      if (attempt < 3) {
        await Future<void>.delayed(Duration(seconds: attempt * 2));
      }
    }
  }

  Future<void> setSoundEnabled(bool val) async {
    _soundEnabled = val;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_prefSoundKey, val);
  }

  Future<void> setVibrationEnabled(bool val) async {
    _vibrationEnabled = val;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_prefVibrationKey, val);
  }

  void _dispatchTap(Map<String, dynamic> data) {
    if (_onTap != null) {
      _onTap!(data);
    } else {
      _pendingTap = data;
    }
  }

  void _flushPendingTap() {
    if (_pendingTap != null && _onTap != null) {
      final data = _pendingTap!;
      _pendingTap = null;
      _onTap!(data);
    }
  }

  void dispose() {
    _msgSub?.cancel();
    _openSub?.cancel();
    _refreshSub?.cancel();
  }
}
