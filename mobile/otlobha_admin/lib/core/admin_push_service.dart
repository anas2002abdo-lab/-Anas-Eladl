import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'admin_api_client.dart';

class AdminPushChannels {
  static const String dispatch = 'otlobha_dispatch_channel';
  static const String admin = 'otlobha_admin_channel';
  static const String orders = 'otlobha_orders_channel';
  static const String chat = 'otlobha_chat_channel';
  static const String silent = 'otlobha_silent_channel';

  static List<AndroidNotificationChannel> all() => [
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
          importance: Importance.high,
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
    if (message.notification == null && message.data.isNotEmpty) {
      final title = message.data['title_ar']?.toString() ?? message.data['title']?.toString() ?? 'تنبيه إداري – اطلبها';
      final body = message.data['body_ar']?.toString() ?? message.data['body']?.toString() ?? '';
      if (title.isNotEmpty || body.isNotEmpty) {
        final plugin = FlutterLocalNotificationsPlugin();
        const initSettings = InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
          iOS: DarwinInitializationSettings(),
        );
        await plugin.initialize(initSettings);
        final androidPlugin = plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
        if (androidPlugin != null) {
          for (final ch in AdminPushChannels.all()) {
            await androidPlugin.createNotificationChannel(ch);
          }
        }
        final channelId = message.data['channel_id']?.toString() ?? AdminPushChannels.admin;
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
            iOS: const DarwinNotificationDetails(presentAlert: true, presentBadge: true, presentSound: true),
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

  final FlutterLocalNotificationsPlugin _local = FlutterLocalNotificationsPlugin();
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
    _soundEnabled = prefs.getBool(_prefSoundKey) ?? true;
    _vibrationEnabled = prefs.getBool(_prefVibrationKey) ?? true;
    var savedDevice = prefs.getString(_prefDeviceIdKey);
    if (savedDevice == null || savedDevice.isEmpty) {
      savedDevice = 'adm_${DateTime.now().millisecondsSinceEpoch}_${Random.secure().nextInt(99999)}';
      await prefs.setString(_prefDeviceIdKey, savedDevice);
    }
    _deviceId = savedDevice;

    await _initLocalNotifications();
    await _initFirebaseMessaging();
    _flushPendingTap();
  }

  Future<void> _initLocalNotifications() async {
    try {
      const initSettings = InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        iOS: DarwinInitializationSettings(requestAlertPermission: false, requestBadgePermission: false, requestSoundPermission: false),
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
      final androidPlugin = _local.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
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
        await Firebase.initializeApp().timeout(const Duration(seconds: 4));
      }
      _firebaseReady = Firebase.apps.isNotEmpty;
    } catch (e) {
      debugPrint('[AdminPush] Firebase init skipped (google-services.json not active?): $e');
      _firebaseReady = false;
      return;
    }
    if (!_firebaseReady) return;

    try {
      final messaging = FirebaseMessaging.instance;
      await messaging.requestPermission(alert: true, badge: true, sound: true);
      await messaging.setForegroundNotificationPresentationOptions(alert: true, badge: true, sound: true);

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
        _currentToken = newToken;
        if (_boundApi != null && _boundApi!.isAuthenticated) {
          unawaited(syncTokenToBackend(_boundApi!));
        }
      });

      final tok = await messaging.getToken().timeout(const Duration(seconds: 6), onTimeout: () => null);
      if (tok != null && tok.trim().isNotEmpty) {
        _currentToken = tok.trim();
      }
    } catch (e) {
      debugPrint('[AdminPush] Messaging setup warning: $e');
    }
  }

  Future<void> _showLocalFromRemote(RemoteMessage msg) async {
    final title = msg.notification?.title ?? msg.data['title_ar']?.toString() ?? 'تنبيه إداري – اطلبها';
    final body = msg.notification?.body ?? msg.data['body_ar']?.toString() ?? '';
    final requestedChannel = msg.data['channel_id']?.toString() ?? AdminPushChannels.admin;
    final channelId = (!_soundEnabled && !_vibrationEnabled) ? AdminPushChannels.silent : requestedChannel;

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
          iOS: DarwinNotificationDetails(presentAlert: true, presentBadge: true, presentSound: _soundEnabled),
        ),
        payload: jsonEncode(msg.data),
      );
    } catch (_) {}
  }

  Future<void> syncTokenToBackend(OtlobhaAdminApi api) async {
    _boundApi = api;
    if (!api.isAuthenticated) return;
    if ((_currentToken ?? '').isEmpty && _firebaseReady) {
      try {
        final t = await FirebaseMessaging.instance.getToken().timeout(const Duration(seconds: 5), onTimeout: () => null);
        if (t != null && t.trim().isNotEmpty) {
          _currentToken = t.trim();
        }
      } catch (_) {}
    }
    final tok = _currentToken;
    final dev = _deviceId;
    if (tok == null || tok.length < 20 || dev == null) return;
    try {
      await api.registerPushDevice(
        fcmToken: tok,
        deviceId: dev,
        appVersion: '1.0.0',
        deviceLabel: Platform.isIOS ? 'iOS Admin' : 'Android Admin',
      );
    } catch (e) {
      debugPrint('[AdminPush] Token sync warning: $e');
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
