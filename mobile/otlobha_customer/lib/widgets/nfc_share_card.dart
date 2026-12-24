import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:nfc_manager/ndef_record.dart';
import 'package:nfc_manager/nfc_manager.dart';
import 'package:nfc_manager_ndef/nfc_manager_ndef.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';

import '../core/nfc_share.dart';

/// «شارك اطلبها بـNFC» في «حسابي»: كتابة رابط الموقع على كارت/استيكر
/// NFC فاضي، مع بديل مشاركة/نسخ/QR لو الجهاز بلا NFC.
class NfcShareCard extends StatefulWidget {
  const NfcShareCard({super.key});

  @override
  State<NfcShareCard> createState() => _NfcShareCardState();
}

class _NfcShareCardState extends State<NfcShareCard> {
  NfcShareState _state = NfcShareState.ready;
  String? _detail;
  bool _copied = false;

  @override
  void dispose() {
    NfcManager.instance.stopSession().catchError((_) {});
    super.dispose();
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

  @override
  Widget build(BuildContext context) {
    final message = nfcShareStateMessageAr(_state, detail: _detail);
    final statusColor = switch (_state) {
      NfcShareState.done => const Color(0xFF047857),
      NfcShareState.error => const Color(0xFFBE123C),
      _ => const Color(0xFF92400E),
    };
    final statusBg = switch (_state) {
      NfcShareState.done => const Color(0xFFECFDF5),
      NfcShareState.error => const Color(0xFFFFF1F2),
      _ => const Color(0xFFFFFBEB),
    };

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
                        'قرّب موبايلك من كارت أو استيكر NFC فاضي، هيتكتب عليه رابط الموقع، وأي حد يقرّب موبايله من الكارت بعدها يفتح اطلبها على طول.',
                        style: TextStyle(fontSize: 11.5, color: Colors.black54),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: statusBg,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                message,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: statusColor,
                ),
              ),
            ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFFA92224),
                  foregroundColor: Colors.white,
                  minimumSize: const Size.fromHeight(44),
                ),
                onPressed: _state == NfcShareState.waiting ? null : _writeTag,
                icon: const Icon(Icons.nfc_rounded, size: 18),
                label: Text(
                  _state == NfcShareState.waiting
                      ? 'مستني الكارت…'
                      : 'اكتب رابط اطلبها على الكارت',
                  style: const TextStyle(fontWeight: FontWeight.w800),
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
                    size: 96,
                    padding: const EdgeInsets.all(6),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Directionality(
                        textDirection: TextDirection.ltr,
                        child: Text(
                          otlobhaSiteUrl,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF475569),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: ElevatedButton.icon(
                              style: ElevatedButton.styleFrom(
                                backgroundColor: const Color(0xFF0F172A),
                                foregroundColor: Colors.white,
                                padding: const EdgeInsets.symmetric(vertical: 10),
                              ),
                              onPressed: _shareLink,
                              icon: const Icon(Icons.share_rounded, size: 15),
                              label: const Text('مشاركة', style: TextStyle(fontSize: 12)),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton.icon(
                              style: OutlinedButton.styleFrom(
                                padding: const EdgeInsets.symmetric(vertical: 10),
                              ),
                              onPressed: _copyLink,
                              icon: Icon(
                                _copied ? Icons.check_circle_rounded : Icons.copy_rounded,
                                size: 15,
                                color: _copied ? const Color(0xFF059669) : null,
                              ),
                              label: Text(
                                _copied ? 'اتنسخ' : 'نسخ الرابط',
                                style: const TextStyle(fontSize: 12),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      const Text(
                        'أو خلّي اللي قدامك يصوّر QR بكاميرا موبايله فيفتح الموقع.',
                        style: TextStyle(fontSize: 10.5, color: Colors.black54),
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
