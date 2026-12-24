import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nfc_manager/ndef_record.dart';
import 'package:nfc_manager/nfc_manager.dart';
import 'package:nfc_manager_ndef/nfc_manager_ndef.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/nfc_share.dart';

/// «شارك اطلبها بـNFC» في «حسابي» — الأساس موبايل لموبايل:
/// أندرويد يبث رابط الموقع كتاج NDEF (HCE) فيقرأه موبايل صاحبك
/// (أندرويد أو آيفون) ويفتح اطلبها. كتابة كارت NFC خيار ثانوي،
/// وQR/المشاركة احتياطي صغير لغير المدعوم. الإرسال من آيفون نفسه
/// غير متاح لتطبيق عادي من آبل، والواجهة بتقول ده صراحة.
class NfcShareCard extends StatefulWidget {
  const NfcShareCard({super.key});

  @override
  State<NfcShareCard> createState() => _NfcShareCardState();
}

class _NfcShareCardState extends State<NfcShareCard> {
  NfcBroadcastState _broadcast = NfcBroadcastState.idle;
  NfcShareState _state = NfcShareState.ready;
  String? _detail;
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
    final prefs = await SharedPreferences.getInstance();
    final until = DateTime.now().add(nfcBroadcastWindow);
    await prefs.setBool('nfc_hce_enabled', true);
    await prefs.setString(
      'nfc_hce_until',
      until.millisecondsSinceEpoch.toString(),
    );
    if (!mounted) return;
    setState(() => _broadcast = NfcBroadcastState.broadcasting);
    _broadcastTimer?.cancel();
    _broadcastTimer = Timer(nfcBroadcastWindow, () {
      if (mounted) setState(() => _broadcast = NfcBroadcastState.idle);
    });
  }

  Future<void> _stopBroadcast() async {
    _broadcastTimer?.cancel();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('nfc_hce_enabled', false);
    await prefs.setString('nfc_hce_until', '0');
    if (mounted) setState(() => _broadcast = NfcBroadcastState.idle);
  }

  Future<void> _writeTag() async {
    setState(() {
      _state = NfcShareState.waiting;
      _detail = null;
    });
    try {
      final availability = await NfcManager.instance.checkAvailability();
      if (availability == NfcAvailability.unsupported) {
        if (mounted) setState(() => _state = NfcShareState.unsupported);
        return;
      }
      if (availability == NfcAvailability.disabled) {
        if (mounted) setState(() => _state = NfcShareState.disabled);
        return;
      }
      await NfcManager.instance.startSession(
        pollingOptions: {NfcPollingOption.iso14443},
        alertMessageIos: 'قرّب موبايلك من كارت NFC الفاضي',
        onSessionErrorIos: (error) {
          if (!mounted) return;
          setState(() {
            _state = NfcShareState.error;
            _detail = 'اتقفلت جلسة NFC قبل الكتابة. حاول تاني.';
          });
        },
        onDiscovered: (tag) async {
          try {
            final ndef = Ndef.from(tag);
            if (ndef == null) {
              await NfcManager.instance.stopSession(
                errorMessageIos: 'الكارت ده مش قابل لكتابة NDEF',
              );
              if (mounted) {
                setState(() {
                  _state = NfcShareState.error;
                  _detail = 'الكارت ده مش قابل لكتابة رابط. جرّب كارت NFC فاضي تاني.';
                });
              }
              return;
            }
            if (!ndef.isWritable) {
              await NfcManager.instance.stopSession(
                errorMessageIos: 'الكارت مقفول للكتابة',
              );
              if (mounted) {
                setState(() {
                  _state = NfcShareState.error;
                  _detail = 'الكارت مقفول للكتابة (read-only). جرّب كارت فاضي تاني.';
                });
              }
              return;
            }
            await ndef.write(
              message: NdefMessage(
                records: [
                  NdefRecord(
                    typeNameFormat: TypeNameFormat.wellKnown,
                    type: Uint8List.fromList([0x55]), // 'U' = URI record
                    identifier: Uint8List(0),
                    payload: ndefUriPayload(otlobhaSiteUrl),
                  ),
                ],
              ),
            );
            await NfcManager.instance.stopSession(
              alertMessageIos: 'اتكتب رابط اطلبها على الكارت ✓',
            );
            if (mounted) setState(() => _state = NfcShareState.done);
          } catch (e) {
            await NfcManager.instance.stopSession().catchError((_) {});
            if (mounted) {
              setState(() {
                _state = NfcShareState.error;
                _detail = 'قرّب الكارت وخلّيه ثابت، وحاول تاني.';
              });
            }
          }
        },
      );
    } catch (e) {
      if (mounted) {
        setState(() {
          _state = NfcShareState.error;
          _detail = null;
        });
      }
    }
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
            const SizedBox(height: 14),
            const Text(
              'خيار تاني: كارت أو استيكر NFC',
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5),
            ),
            const SizedBox(height: 6),
            _statusBox(
              nfcShareStateMessageAr(_state, detail: _detail),
              _state == NfcShareState.done
                  ? const Color(0xFFECFDF5)
                  : _state == NfcShareState.error
                      ? const Color(0xFFFFF1F2)
                      : const Color(0xFFF8FAFC),
              _state == NfcShareState.done
                  ? const Color(0xFF047857)
                  : _state == NfcShareState.error
                      ? const Color(0xFFBE123C)
                      : const Color(0xFF475569),
            ),
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: const Color(0xFFA92224),
                  side: const BorderSide(color: Color(0xFFFECACA)),
                  minimumSize: const Size.fromHeight(42),
                ),
                onPressed: _state == NfcShareState.waiting ? null : _writeTag,
                icon: const Icon(Icons.credit_card_rounded, size: 17),
                label: Text(
                  _state == NfcShareState.waiting
                      ? 'مستني الكارت…'
                      : 'اكتب رابط اطلبها على كارت NFC فاضي',
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5),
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
