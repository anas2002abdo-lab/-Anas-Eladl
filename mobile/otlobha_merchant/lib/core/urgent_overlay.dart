import 'dart:convert';
import 'dart:io';

import 'package:android_intent_plus/android_intent.dart';
import 'package:flutter/foundation.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../widgets/urgent_order_alert.dart';

/// Floating urgent-order window shown over other apps (like the reference
/// image أنس sent): the app itself stays closed until the user swipes
/// «اسحب لفتح الطلب» on the overlay. Needs the Android
/// "display over other apps" permission; without it callers fall back to
/// the full-screen-intent notification.
const String kUrgentOverlayOpenPayloadKey = 'otlobha_urgent_open_payload';
const String _kOverlayRequestedKey = 'otlobha_urgent_overlay_requested_v1';

Future<bool> urgentOverlayPermissionGranted() async {
  if (kIsWeb || !Platform.isAndroid) return false;
  try {
    return await Permission.systemAlertWindow.isGranted;
  } catch (_) {
    return false;
  }
}

/// Ask once for "display over other apps". Opens the system settings page;
/// if the user refuses, urgent orders keep arriving as full-screen /
/// heads-up notifications and the in-app alert still works.
Future<void> requestUrgentOverlayPermissionOnce() async {
  if (kIsWeb || !Platform.isAndroid) return;
  try {
    if (await Permission.systemAlertWindow.isGranted) return;
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getBool(_kOverlayRequestedKey) ?? false) return;
    await prefs.setBool(_kOverlayRequestedKey, true);
    await Permission.systemAlertWindow.request();
  } catch (_) {}
}

/// Show the floating window for an urgent order. Returns false when the
/// overlay permission is missing so the caller can fall back to the
/// full-screen notification instead.
Future<bool> tryShowUrgentOverlay({
  required UrgentOrderAlertData urgent,
  required String appPackage,
  required String roleLabel,
}) async {
  if (kIsWeb || !Platform.isAndroid) return false;
  try {
    if (!await Permission.systemAlertWindow.isGranted) return false;
    final payload = Map<String, dynamic>.from(urgent.payload)
      ..['overlay_opened'] = '1';
    final intent = AndroidIntent(
      action: 'com.otlobha.URGENT_ORDER_OVERLAY',
      package: appPackage,
      componentName: 'com.otlobha.overlay.UrgentOverlayReceiver',
      arguments: <String, dynamic>{
        'title': urgent.title,
        'body': urgent.body,
        'role_label': roleLabel,
        'order_id': urgent.orderId,
        'order_number': urgent.orderNumber,
        'zone_name': urgent.zoneName,
        'items_count': urgent.itemsCount,
        'payment_method': urgent.paymentMethod,
        'order_time': urgent.orderTime,
        'payload_json': jsonEncode(payload),
      },
    );
    await intent.sendBroadcast();
    return true;
  } catch (e) {
    debugPrint('[UrgentOverlay] show failed: $e');
    return false;
  }
}

/// Payload handed over by the overlay swipe, if any. Cleared on read.
Future<Map<String, dynamic>?> consumeUrgentOverlayOpenPayload() async {
  try {
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    final raw = prefs.getString(kUrgentOverlayOpenPayloadKey);
    if (raw == null || raw.trim().isEmpty) return null;
    await prefs.remove(kUrgentOverlayOpenPayloadKey);
    final decoded = jsonDecode(raw);
    if (decoded is Map) return Map<String, dynamic>.from(decoded);
  } catch (_) {}
  return null;
}
