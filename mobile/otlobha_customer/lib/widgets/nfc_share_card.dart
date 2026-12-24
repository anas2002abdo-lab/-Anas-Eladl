import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nfc_manager/nfc_manager.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/nfc_share.dart';

/// «شارك اطلبها بـNFC» في «حسابي» — موبايل لموبايل:
/// أندرويد يبث رابط الموقع كتاج NDEF (HCE) فيقرأه موبايل صاحبك
/// (أندرويد أو آيفون) ويفتح اطلبها، وQR/المشاركة احتياطي صغير
/// لغير المدعوم. كتابة كارت NFC في الداش بورد بس (أنس 2026-12-24).
/// الإرسال من آيفون نفسه غير متاح لتطبيق عادي من آبل، والواجهة
/// بتقول ده صراحة.
class NfcShareCard extends StatefulWidget {
  const NfcShareCard({super.key});

  @override
  State<NfcShareCard> createState() => _NfcShareCardState();
}

class _NfcShareCardState extends State<NfcShareCard> {
  static const _nfcChannel = MethodChannel('com.otlobha/nfc_hce');

  NfcBroadcastState _broadcast = NfcBroadcastState.idle;
  bool _copied = false;
  Timer? _broadcastTimer;

  bool get _isAndroid => defaultTargetPlatform == TargetPlatform.android;
  bool get _isIos => defaultTargetPlatform == TargetPlatform.iOS;

  @override
  void dispose() {
    _broadcastTimer?.cancel();
    NfcManager.instance.stopSession().catchError((_) {});
    super.dispose();
  }

  Future<void> _startBroadcast() async {
    if (_isIos) {
      setState(() => _broadcast = NfcBroadcastState.iosSender);
      return;
    }
    if (!_isAndroid) {
      setState(() => _broadcast = NfcBroadcastState.unsupported);
      return;
    }
    final availability = await NfcManager.instance.checkAvailability();
    if (!mounted) return;
    if (availability == NfcAvailability.unsupported) {
      setState(() => _broadcast = NfcBroadcastState.unsupported);
      return;
    }
    if (availability == NfcAvailability.disabled) {
      setState(() => _broadcast = NfcBroadcastState.disabled);
      return;
    }
    // أي جلسة قراءة شغالة بتزاحم البث؛ نقفلها الأول.
    await NfcManager.instance.stopSession().catchError((_) {});
    final prefs = await SharedPreferences.getInstance();
    final until = DateTime.now().add(nfcBroadcastWindow);
    await prefs.setBool('nfc_hce_enabled', true);
    await prefs.setString(
      'nfc_hce_until',
      until.millisecondsSinceEpoch.toString(),
    );
    // الأهم (إصلاح 2026-12-24): نطلب من أندرويد توجيه بث NDEF لخدمتنا
    // طول ما التطبيق في الواجهة، عشان خدمة افتراضية تانية على الموبايل
    // ما تاخدش البث. الكود الأصلي بيكتب علم التفعيل كمان بـcommit فوري.
    try {
      await _nfcChannel.invokeMethod('startBroadcast', {
        'minutes': nfcBroadcastWindow.inMinutes,
      });
    } on MissingPluginException {
      // نسخة أندرويد قديمة من غير القناة: علم التفعيل فوق هو الاحتياطي.
    } on PlatformException {
      // لو طلب الأولوية فشل، البث بيحاول بعلم التفعيل زي قبل كده.
    }
    if (!mounted) return;
    setState(() => _broadcast = NfcBroadcastState.broadcasting);
    _broadcastTimer?.cancel();
    _broadcastTimer = Timer(nfcBroadcastWindow, () {
      _stopBroadcast();
    });
  }

  Future<void> _stopBroadcast() async {
    _broadcastTimer?.cancel();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('nfc_hce_enabled', false);
    await prefs.setString('nfc_hce_until', '0');
    try {
      await _nfcChannel.invokeMethod('stopBroadcast');
    } on MissingPluginException {
      // مفيش قناة أصلية؛ علم التفعيل اتقفل فوق.
    } on PlatformException {
      // علم التفعيل اتقفل فوق حتى لو فك الأولوية فشل.
    }
    if (mounted) setState(() => _broadcast = NfcBroadcastState.idle);
  }

  Future<void> _shareLink() async {
    try {
      await SharePlus.instance.share(
        ShareParams(text: nfcShareTextAr(), subject: 'اطلبها المنزلة'),
      );
    } catch (_) {
      await _copyLink();
    }
  }

  Future<void> _copyLink() async {
    await Clipboard.setData(const ClipboardData(text: otlobhaSiteUrl));
    if (!mounted) return;
    setState(() => _copied = true);
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('اتنسخ رابط اطلبها ✓')),
    );
    Future.delayed(const Duration(seconds: 2), () {
      if (mounted) setState(() => _copied = false);
    });
  }

  Widget _statusBox(String message, Color bg, Color fg) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(10)),
      child: Text(
        message,
        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: fg),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final broadcasting = _broadcast == NfcBroadcastState.broadcasting;
    final broadcastMessage = _isIos && _broadcast == NfcBroadcastState.idle
        ? nfcBroadcastMessageAr(NfcBroadcastState.iosSender)
        : nfcBroadcastMessageAr(_broadcast);

    return Card(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: const Color(0xFFFEF2F2),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: const Icon(Icons.nfc_rounded, color: Color(0xFFA92224)),
                ),
                const SizedBox(width: 10),
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'شارك اطلبها بـNFC',
                        style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14),
                      ),
                      Text(
                        'قرّب موبايلك من موبايل صاحبك، هيدخل على اطلبها على طول بدل ما تبعتله الرابط.',
                        style: TextStyle(fontSize: 11.5, color: Colors.black54),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            _statusBox(
              broadcastMessage,
              broadcasting ? const Color(0xFFECFDF5) : const Color(0xFFFFFBEB),
              broadcasting ? const Color(0xFF047857) : const Color(0xFF92400E),
            ),
            const SizedBox(height: 10),
            if (!_isIos)
              SizedBox(
                width: double.infinity,
                child: ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFFA92224),
                    foregroundColor: Colors.white,
                    minimumSize: const Size.fromHeight(48),
                  ),
                  onPressed: broadcasting ? _stopBroadcast : _startBroadcast,
                  icon: const Icon(Icons.nfc_rounded, size: 20),
                  label: Text(
                    broadcasting ? 'إيقاف البث' : 'ابدأ البث بـNFC',
                    style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14),
                  ),
                ),
              ),
            const SizedBox(height: 12),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  decoration: BoxDecoration(
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: QrImageView(
                    data: otlobhaSiteUrl,
                    size: 76,
                    padding: const EdgeInsets.all(5),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'احتياطي لو NFC مش متاح:',
                        style: TextStyle(fontSize: 11, color: Colors.black54),
                      ),
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: _shareLink,
                              icon: const Icon(Icons.share_rounded, size: 14),
                              label: const Text('مشاركة', style: TextStyle(fontSize: 11.5)),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: _copyLink,
                              icon: Icon(
                                _copied ? Icons.check_circle_rounded : Icons.copy_rounded,
                                size: 14,
                                color: _copied ? const Color(0xFF059669) : null,
                              ),
                              label: Text(
                                _copied ? 'اتنسخ' : 'نسخ الرابط',
                                style: const TextStyle(fontSize: 11.5),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
