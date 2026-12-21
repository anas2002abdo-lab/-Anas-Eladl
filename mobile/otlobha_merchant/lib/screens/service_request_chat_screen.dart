import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:record/record.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/service_catalog_picker.dart';
import '../widgets/voice_message_player.dart';

/// Chat between the service provider and the customer for one home-service
/// request: text / image / voice / location (fixed providers only) /
/// invoice / emergency.
class ServiceRequestChatScreen extends StatefulWidget {
  final MerchantApiClient api;
  final String requestId;
  final String requestNumber;
  final String providerMode; // mobile | fixed
  final double? providerLat;
  final double? providerLng;
  final String? myProviderId;

  const ServiceRequestChatScreen({
    super.key,
    required this.api,
    required this.requestId,
    required this.requestNumber,
    required this.providerMode,
    this.providerLat,
    this.providerLng,
    this.myProviderId,
  });

  @override
  State<ServiceRequestChatScreen> createState() =>
      _ServiceRequestChatScreenState();
}

class _ServiceRequestChatScreenState extends State<ServiceRequestChatScreen> {
  final TextEditingController _msgCtrl = TextEditingController();
  final ScrollController _scrollCtrl = ScrollController();
  final AudioRecorder _recorder = AudioRecorder();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  bool _recording = false;
  DateTime? _recordStartedAt;
  Timer? _pollTimer;

  bool get _isFixed => widget.providerMode == 'fixed';

  @override
  void initState() {
    super.initState();
    _load();
    _pollTimer =
        Timer.periodic(const Duration(seconds: 8), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _msgCtrl.dispose();
    _scrollCtrl.dispose();
    _recorder.dispose();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final msgs =
          await widget.api.fetchServiceRequestMessages(widget.requestId);
      if (!mounted) return;
      setState(() {
        _messages = msgs;
        _loading = false;
      });
      _scrollToBottom();
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      if (!silent) _snack(e.toString().replaceFirst('Exception: ', ''));
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollCtrl.hasClients) {
        _scrollCtrl.jumpTo(_scrollCtrl.position.maxScrollExtent);
      }
    });
  }

  void _snack(String msg) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
    }
  }

  Future<void> _send(Map<String, dynamic> payload) async {
    if (_sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendServiceRequestMessage(widget.requestId, payload);
      await _load(silent: true);
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Map<String, dynamic> _textPayload(String type, String text) => {
        'type': type,
        'message_type': type,
        'text': text,
        'body': text,
        'message_text': text,
      };

  Future<void> _sendText() async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty) return;
    _msgCtrl.clear();
    await _send(_textPayload('text', text));
  }

  Future<void> _sendImage(ImageSource source) async {
    final picked = await SafeCameraPicker.pickImage(
        source: source, maxWidth: 1400, imageQuality: 80);
    if (picked == null) return;
    final dataUrl = picked.dataUrl;
    await _send({
      ..._textPayload('image', ''),
      'image_data_url': dataUrl,
      'image_url': dataUrl,
      'attachment_data_url': dataUrl,
    });
  }

  Future<void> _toggleRecording() async {
    if (_recording) {
      final path = await _recorder.stop();
      final started = _recordStartedAt;
      setState(() => _recording = false);
      if (path == null) return;
      try {
        final bytes = await File(path).readAsBytes();
        if (bytes.isEmpty) return;
        final dataUrl = 'data:audio/mp4;base64,${base64Encode(bytes)}';
        final seconds = started == null
            ? null
            : DateTime.now().difference(started).inSeconds;
        await _send({
          ..._textPayload('voice', ''),
          'voice_data_url': dataUrl,
          'audio_data_url': dataUrl,
          'attachment_data_url': dataUrl,
          if (seconds != null) 'duration_seconds': seconds,
        });
      } catch (_) {
        _snack('تعذر إرسال الريكورد');
      }
      return;
    }
    final mic = await Permission.microphone.request();
    if (!mic.isGranted) {
      _snack(
          'محتاجين إذن الميكروفون عشان تسجل ريكورد. فعّله من إعدادات التطبيق.');
      return;
    }
    if (!await _recorder.hasPermission()) {
      _snack('محتاجين إذن الميكروفون عشان تسجل ريكورد.');
      return;
    }
    final path =
        '${Directory.systemTemp.path}/otlobha_voice_${DateTime.now().millisecondsSinceEpoch}.m4a';
    await _recorder.start(const RecordConfig(encoder: AudioEncoder.aacLc),
        path: path);
    setState(() {
      _recording = true;
      _recordStartedAt = DateTime.now();
    });
  }

  Future<void> _sendLocation() async {
    // Fixed providers only: send the workshop coordinates.
    double? lat = widget.providerLat;
    double? lng = widget.providerLng;
    if (lat == null || lng == null) {
      final pos = await captureCurrentLocation(context, onError: _snack);
      if (pos == null) return;
      lat = pos.lat;
      lng = pos.lng;
    }
    await _send({
      ..._textPayload('location', 'ده موقع الورشة / مكاني الثابت'),
      'lat': lat,
      'lng': lng,
      'latitude': lat,
      'longitude': lng,
    });
  }

  Future<void> _sendInvoice() async {
    final amountCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('إرسال فاتورة للعميل'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: amountCtrl,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(
                  labelText: 'إجمالي الفاتورة (ج.م) *',
                  border: OutlineInputBorder()),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: notesCtrl,
              maxLines: 3,
              decoration: const InputDecoration(
                labelText: 'تفاصيل الفاتورة',
                hintText: 'مثال: مصنعية 200 + قطع غيار 150',
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('إلغاء')),
          ElevatedButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('إرسال الفاتورة')),
        ],
      ),
    );
    if (ok != true) return;
    final amount = double.tryParse(amountCtrl.text.trim());
    if (amount == null || amount < 0) {
      _snack('اكتب مبلغ فاتورة صحيح');
      return;
    }
    final notes = notesCtrl.text.trim();
    await _send({
      ..._textPayload(
          'invoice', notes.isEmpty ? 'فاتورة بمبلغ $amount ج.م' : notes),
      'amount': amount,
      'invoice_amount': amount,
      'total': amount,
      if (notes.isNotEmpty) 'invoice_notes': notes,
    });
  }

  Future<void> _sendEmergency() async {
    final textCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('رسالة طارئة'),
        content: TextField(
          controller: textCtrl,
          maxLines: 3,
          decoration: const InputDecoration(
            labelText: 'إيه الطارئ؟',
            hintText: 'مثال: المياه بتسرب جامد، اقفل المحبس الرئيسي دلوقتي',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('إلغاء')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFFDC2626),
                foregroundColor: Colors.white),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('إرسال كطارئ'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    final text = textCtrl.text.trim().isEmpty
        ? 'رسالة طارئة بخصوص طلب الخدمة'
        : textCtrl.text.trim();
    await _send(_textPayload('emergency', text));
  }

  bool _isMine(Map<String, dynamic> m) {
    final role = (m['sender_role'] ?? m['sender_type'] ?? '').toString();
    if (['provider', 'service_provider', 'merchant', 'technician'].contains(role)) {
      return true;
    }
    final senderId = (m['sender_id'] ?? m['provider_id'] ?? '').toString();
    return widget.myProviderId != null &&
        senderId.isNotEmpty &&
        senderId == widget.myProviderId;
  }

  String _typeOf(Map<String, dynamic> m) =>
      (m['type'] ?? m['message_type'] ?? 'text').toString();

  String _textOf(Map<String, dynamic> m) =>
      (m['text'] ?? m['body'] ?? m['message_text'] ?? '').toString().trim();

  Widget _messageBody(Map<String, dynamic> m, bool mine) {
    final type = _typeOf(m);
    final text = _textOf(m);
    final fg = mine ? Colors.white : const Color(0xFF0F172A);
    final children = <Widget>[];

    if (type == 'emergency') {
      children.add(Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(Icons.warning_amber_rounded,
            size: 17, color: mine ? Colors.white : const Color(0xFFDC2626)),
        const SizedBox(width: 5),
        Text('طارئ',
            style: TextStyle(
                fontWeight: FontWeight.w900,
                color: mine ? Colors.white : const Color(0xFFDC2626))),
      ]));
    }
    if (type == 'invoice') {
      final amount = m['amount'] ?? m['invoice_amount'] ?? m['total'];
      children.add(Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(Icons.receipt_long_outlined, size: 17, color: fg),
        const SizedBox(width: 5),
        Text(amount != null ? 'فاتورة: $amount ج.م' : 'فاتورة',
            style: TextStyle(fontWeight: FontWeight.w900, color: fg)),
      ]));
    }

    final image = MerchantApiClient.resolveMediaUrl(m['image_url'] ??
        m['image_data_url'] ??
        (type == 'image' ? m['attachment_url'] : null));
    if (image.isNotEmpty) {
      children.add(Padding(
        padding: const EdgeInsets.only(top: 6),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: image.startsWith('data:')
              ? Image.memory(base64Decode(image.split(',').last),
                  width: 210, fit: BoxFit.cover)
              : Image.network(image,
                  width: 210,
                  fit: BoxFit.cover,
                  errorBuilder: (_, __, ___) =>
                      const Icon(Icons.broken_image_outlined)),
        ),
      ));
    }

    final voice = voiceSourceOf(m);
    if (type == 'voice' || voice.isNotEmpty) {
      if (voice.isNotEmpty) {
        children.add(Padding(
          padding: const EdgeInsets.only(top: 6),
          child: SizedBox(
            width: 220,
            child: VoiceMessagePlayer(
                source: voice,
                label: 'ريكورد صوتي',
                foreground: mine ? Colors.white : null),
          ),
        ));
      }
    }

    final lat = m['lat'] ?? m['latitude'];
    final lng = m['lng'] ?? m['longitude'];
    if (type == 'location' && lat != null && lng != null) {
      children.add(Padding(
        padding: const EdgeInsets.only(top: 6),
        child: OutlinedButton.icon(
          onPressed: () => launchUrl(
            Uri.parse(
                'https://www.google.com/maps/search/?api=1&query=$lat,$lng'),
            mode: LaunchMode.externalApplication,
          ),
          icon: const Icon(Icons.location_on_outlined, size: 17),
          label: const Text('فتح الموقع على الخريطة'),
        ),
      ));
    }

    if (text.isNotEmpty) {
      children.add(Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text(text,
            style: TextStyle(fontSize: 13.5, color: fg, height: 1.45)),
      ));
    }
    if (children.isEmpty) {
      children.add(Text('رسالة', style: TextStyle(color: fg)));
    }
    return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: children);
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          backgroundColor: const Color(0xFF0F766E),
          foregroundColor: Colors.white,
          title: Text('شات العميل · طلب ${widget.requestNumber}',
              style:
                  const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
          actions: [
            IconButton(
                onPressed: () => _load(), icon: const Icon(Icons.refresh))
          ],
        ),
        body: Column(
          children: [
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _messages.isEmpty
                      ? const Center(
                          child: Padding(
                            padding: EdgeInsets.all(24),
                            child: Text(
                              'لسه مفيش رسائل — كلم العميل هنا نص أو صورة أو ريكورد، وابعت الفاتورة من الزرار تحت.',
                              textAlign: TextAlign.center,
                              style: TextStyle(color: Color(0xFF64748B)),
                            ),
                          ),
                        )
                      : ListView.builder(
                          controller: _scrollCtrl,
                          padding: const EdgeInsets.all(14),
                          itemCount: _messages.length,
                          itemBuilder: (_, i) {
                            final m = _messages[i];
                            final role = (m['sender_role'] ?? '').toString();
                            if (role == 'system' || _typeOf(m) == 'system') {
                              return Container(
                                margin: const EdgeInsets.symmetric(vertical: 6),
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 12, vertical: 8),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFFFFBEB),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(
                                      color: const Color(0xFFFDE68A)),
                                ),
                                child: Text(_textOf(m),
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                        fontSize: 12.5,
                                        fontWeight: FontWeight.w700)),
                              );
                            }
                            final mine = _isMine(m);
                            final emergency = _typeOf(m) == 'emergency';
                            return Align(
                              alignment: mine
                                  ? Alignment.centerLeft
                                  : Alignment.centerRight,
                              child: Container(
                                margin: const EdgeInsets.symmetric(vertical: 4),
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 12, vertical: 9),
                                constraints: BoxConstraints(
                                    maxWidth:
                                        MediaQuery.of(context).size.width *
                                            0.82),
                                decoration: BoxDecoration(
                                  color: emergency
                                      ? (mine
                                          ? const Color(0xFFDC2626)
                                          : const Color(0xFFFEF2F2))
                                      : (mine
                                          ? const Color(0xFF0F766E)
                                          : Colors.white),
                                  borderRadius: BorderRadius.circular(14),
                                  border: Border.all(
                                    color: emergency
                                        ? const Color(0xFFDC2626)
                                        : (mine
                                            ? const Color(0xFF0F766E)
                                            : const Color(0xFFE2E8F0)),
                                  ),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      (m['sender_name'] ??
                                              (mine ? 'أنت' : 'العميل'))
                                          .toString(),
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w800,
                                        color: mine
                                            ? Colors.white70
                                            : const Color(0xFF64748B),
                                      ),
                                    ),
                                    _messageBody(m, mine),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
            ),
            SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(10, 6, 10, 10),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        ActionChip(
                          avatar: const Icon(Icons.photo_library_outlined,
                              size: 17),
                          label: const Text('صورة'),
                          onPressed: _sending
                              ? null
                              : () => _sendImage(ImageSource.gallery),
                        ),
                        ActionChip(
                          avatar:
                              const Icon(Icons.camera_alt_outlined, size: 17),
                          label: const Text('تصوير'),
                          onPressed: _sending
                              ? null
                              : () => _sendImage(ImageSource.camera),
                        ),
                        ActionChip(
                          avatar: Icon(
                              _recording
                                  ? Icons.stop_circle_outlined
                                  : Icons.mic_none_outlined,
                              size: 17,
                              color:
                                  _recording ? const Color(0xFFDC2626) : null),
                          label: Text(
                              _recording ? 'إيقاف وإرسال الريكورد' : 'ريكورد'),
                          backgroundColor:
                              _recording ? const Color(0xFFFEF2F2) : null,
                          onPressed: _sending ? null : _toggleRecording,
                        ),
                        if (_isFixed)
                          ActionChip(
                            avatar: const Icon(Icons.location_on_outlined,
                                size: 17),
                            label: const Text('إحداثيات مكاني'),
                            onPressed: _sending ? null : _sendLocation,
                          ),
                        ActionChip(
                          avatar:
                              const Icon(Icons.receipt_long_outlined, size: 17),
                          label: const Text('فاتورة'),
                          onPressed: _sending ? null : _sendInvoice,
                        ),
                        ActionChip(
                          avatar: const Icon(Icons.warning_amber_rounded,
                              size: 17, color: Color(0xFFDC2626)),
                          label: const Text('طارئ'),
                          onPressed: _sending ? null : _sendEmergency,
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _msgCtrl,
                            decoration: InputDecoration(
                              hintText: _recording
                                  ? 'بيتسجل دلوقتي… دوس إيقاف للإرسال'
                                  : 'اكتب رسالة للعميل…',
                              border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(14)),
                              isDense: true,
                              filled: true,
                              fillColor: Colors.white,
                            ),
                            onSubmitted: (_) => _sendText(),
                          ),
                        ),
                        const SizedBox(width: 8),
                        FilledButton(
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xFF0F766E),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 18, vertical: 14),
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(14)),
                          ),
                          onPressed: _sending ? null : _sendText,
                          child: _sending
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2, color: Colors.white))
                              : const Text('ابعت',
                                  style:
                                      TextStyle(fontWeight: FontWeight.w800)),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
