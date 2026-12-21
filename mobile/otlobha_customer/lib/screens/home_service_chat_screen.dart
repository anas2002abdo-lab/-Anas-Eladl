import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/service_voice.dart';

/// شات طلب خدمة بين العميل والفني: نص وصور وريكوردات،
/// ورسائل موقع تفتح Google Maps، وفواتير، وزرار طوارئ.
class HomeServiceChatScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> request;

  const HomeServiceChatScreen({
    super.key,
    required this.api,
    required this.request,
  });

  @override
  State<HomeServiceChatScreen> createState() => _HomeServiceChatScreenState();
}

class _HomeServiceChatScreenState extends State<HomeServiceChatScreen> {
  final _textCtrl = TextEditingController();
  final _scrollCtrl = ScrollController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  String? _error;
  Timer? _pollTimer;
  String? _pendingVoiceDataUrl;
  bool _showVoiceBar = false;

  String get _requestId => (widget.request['id'] ?? '').toString();
  bool get _isCancelled =>
      (widget.request['status'] ?? '').toString() == 'cancelled';

  @override
  void initState() {
    super.initState();
    _load(scrollToEnd: true);
    _pollTimer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (!_sending) _load();
    });
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _textCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _load({bool scrollToEnd = false}) async {
    try {
      final list = await widget.api.getHomeServiceRequestMessages(_requestId);
      if (!mounted) return;
      final changed = list.length != _messages.length;
      setState(() {
        _messages = list;
        _loading = false;
        _error = null;
      });
      if (scrollToEnd || changed) _scrollToBottom();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = _messages.isEmpty
            ? e.toString().replaceFirst('Exception: ', '')
            : null;
      });
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scrollCtrl.hasClients) return;
      _scrollCtrl.animateTo(
        _scrollCtrl.position.maxScrollExtent,
        duration: const Duration(milliseconds: 280),
        curve: Curves.easeOut,
      );
    });
  }

  String _resolveMediaUrl(String raw) {
    final s = raw.trim();
    if (s.isEmpty || s.startsWith('data:')) return s;
    if (s.startsWith('http://') || s.startsWith('https://')) return s;
    final base =
        OtlobhaCustomerApi.normalizeBaseUrl(OtlobhaCustomerApi.baseUrl);
    return '$base${s.startsWith('/') ? s : '/$s'}';
  }

  Future<void> _send(Map<String, dynamic> payload) async {
    if (_sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendHomeServiceRequestMessage(_requestId, payload);
      await _load(scrollToEnd: true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _sendText() async {
    final text = _textCtrl.text.trim();
    if (text.isEmpty) return;
    _textCtrl.clear();
    await _send({'type': 'text', 'body': text});
  }

  Future<void> _sendImage(ImageSource source) async {
    final picked = await SafeCameraPicker.pickImage(
      source: source,
      maxWidth: 1400,
      imageQuality: 80,
    );
    if (picked == null) return;
    final ext = picked.filePath.toLowerCase().endsWith('.png')
        ? 'image/png'
        : 'image/jpeg';
    await _send({
      'type': 'image',
      'body': '',
      'media_data_url': 'data:$ext;base64,${base64Encode(picked.bytes)}',
    });
  }

  Future<void> _sendVoice() async {
    final voice = _pendingVoiceDataUrl;
    if (voice == null) return;
    setState(() {
      _pendingVoiceDataUrl = null;
      _showVoiceBar = false;
    });
    await _send({'type': 'voice', 'body': '', 'media_data_url': voice});
  }

  Future<void> _sendEmergency() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Row(
          children: [
            Icon(Icons.warning_amber_rounded, color: kOtlobhaRed),
            SizedBox(width: 8),
            Text('رسالة طوارئ'),
          ],
        ),
        content: const Text(
          'هتبعت تنبيه طوارئ عاجل للفني وإدارة «اطلبها» بخصوص طلب الخدمة ده. متأكد؟',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('إلغاء'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: kOtlobhaRed,
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('ابعت طوارئ'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    await _send({
      'type': 'emergency',
      'body': 'طوارئ: العميل يحتاج تدخلًا عاجلًا في طلب الخدمة',
    });
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تم إرسال تنبيه الطوارئ للفني والإدارة')),
      );
    }
  }

  void _openImageViewer(String source) {
    showDialog(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.black,
        insetPadding: EdgeInsets.zero,
        child: Stack(
          children: [
            Center(
              child: InteractiveViewer(
                child: source.startsWith('data:')
                    ? Image.memory(
                        base64Decode(source.substring(source.indexOf(',') + 1)),
                        fit: BoxFit.contain,
                      )
                    : Image.network(source, fit: BoxFit.contain),
              ),
            ),
            Positioned(
              top: 36,
              left: 12,
              child: IconButton(
                onPressed: () => Navigator.pop(ctx),
                icon: const Icon(Icons.close, color: Colors.white, size: 30),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final title = (widget.request['service_name_ar'] ??
            widget.request['category_name_ar'] ??
            'طلب خدمة')
        .toString();
    final providerName =
        (widget.request['provider_name'] ?? '').toString().trim();
    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        backgroundColor: kOtlobhaRed,
        foregroundColor: Colors.white,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title,
                style:
                    const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
            if (providerName.isNotEmpty)
              Text('الفني: $providerName',
                  style: const TextStyle(fontSize: 11, color: Colors.white70)),
          ],
        ),
        actions: [
          if (!_isCancelled)
            TextButton.icon(
              onPressed: _sending ? null : _sendEmergency,
              icon: const Icon(Icons.warning_amber_rounded,
                  color: kOtlobhaYellow, size: 20),
              label: const Text('طوارئ',
                  style: TextStyle(
                      color: kOtlobhaYellow, fontWeight: FontWeight.w900)),
            ),
        ],
      ),
      body: Column(
        children: [
          Expanded(child: _buildMessages()),
          if (_isCancelled)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              color: const Color(0xFFFEF2F2),
              child: const Text(
                'الطلب ده ملغي، الشات مقفول.',
                textAlign: TextAlign.center,
                style:
                    TextStyle(fontWeight: FontWeight.w700, color: kOtlobhaRed),
              ),
            )
          else
            _buildComposer(),
        ],
      ),
    );
  }

  Widget _buildMessages() {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_error!, textAlign: TextAlign.center),
              const SizedBox(height: 10),
              ElevatedButton(
                onPressed: () => _load(scrollToEnd: true),
                child: const Text('إعادة المحاولة'),
              ),
            ],
          ),
        ),
      );
    }
    if (_messages.isEmpty) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'لسه مفيش رسائل.\nاكتب للفني أو ابعت صورة أو ريكورد يوضح المشكلة.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.grey, height: 1.5),
          ),
        ),
      );
    }
    return ListView.builder(
      controller: _scrollCtrl,
      padding: const EdgeInsets.all(12),
      itemCount: _messages.length,
      itemBuilder: (_, i) => _buildMessage(_messages[i]),
    );
  }

  Widget _buildMessage(Map<String, dynamic> m) {
    final type = (m['type'] ?? 'text').toString();
    final mine = (m['sender_role'] ?? '').toString() == 'customer';
    final body = (m['body'] ?? '').toString().trim();
    final media = _resolveMediaUrl((m['media_url'] ?? '').toString());

    Widget content;
    switch (type) {
      case 'image':
        content = Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (media.isNotEmpty)
              GestureDetector(
                onTap: () => _openImageViewer(media),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: media.startsWith('data:')
                      ? Image.memory(
                          base64Decode(media.substring(media.indexOf(',') + 1)),
                          width: 220,
                          fit: BoxFit.cover,
                        )
                      : Image.network(
                          media,
                          width: 220,
                          fit: BoxFit.cover,
                          errorBuilder: (_, __, ___) => Container(
                            width: 220,
                            height: 140,
                            color: Colors.grey.shade200,
                            child: const Icon(Icons.broken_image_outlined),
                          ),
                        ),
                ),
              ),
            if (body.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(body),
            ],
          ],
        );
        break;
      case 'voice':
        content = SizedBox(
          width: 230,
          child: VoicePlaybackButton(
            source: media,
            label: mine ? 'ريكوردك' : 'ريكورد الفني',
          ),
        );
        break;
      case 'location':
        content = _buildLocationCard(m, body);
        break;
      case 'invoice':
        content = _buildInvoiceCard(m, body);
        break;
      case 'emergency':
        content = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.warning_amber_rounded, color: kOtlobhaRed),
            const SizedBox(width: 8),
            Flexible(
              child: Text(
                body.isEmpty ? 'رسالة طوارئ' : body,
                style: const TextStyle(
                    fontWeight: FontWeight.w800, color: kOtlobhaRed),
              ),
            ),
          ],
        );
        break;
      default:
        content = Text(body, style: const TextStyle(height: 1.4));
    }

    final isEmergency = type == 'emergency';
    return Align(
      alignment: mine ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        constraints: BoxConstraints(
          maxWidth: MediaQuery.of(context).size.width * 0.82,
        ),
        decoration: BoxDecoration(
          color: isEmergency
              ? const Color(0xFFFEF2F2)
              : mine
                  ? const Color(0xFFFFF7E0)
                  : Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: isEmergency
                ? kOtlobhaRed.withValues(alpha: 0.5)
                : mine
                    ? kOtlobhaYellow.withValues(alpha: 0.7)
                    : Colors.grey.shade200,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            content,
            const SizedBox(height: 4),
            Text(
              mine ? 'أنت' : _senderLabel(m),
              style: TextStyle(fontSize: 10, color: Colors.grey.shade600),
            ),
          ],
        ),
      ),
    );
  }

  String _senderLabel(Map<String, dynamic> m) {
    switch ((m['sender_role'] ?? '').toString()) {
      case 'provider':
      case 'craftsman':
      case 'merchant':
        return 'الفني';
      case 'admin':
      case 'support':
        return 'إدارة اطلبها';
      default:
        return 'الفني';
    }
  }

  Widget _buildLocationCard(Map<String, dynamic> m, String body) {
    final lat = (m['lat'] as num?)?.toDouble();
    final lng = (m['lng'] as num?)?.toDouble();
    return InkWell(
      onTap: (lat == null || lng == null)
          ? null
          : () async {
              final uri = Uri.parse(
                'https://www.google.com/maps/search/?api=1&query=$lat,$lng',
              );
              await launchUrl(uri, mode: LaunchMode.externalApplication);
            },
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: kOtlobhaRed.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Icon(Icons.location_on_rounded, color: kOtlobhaRed),
          ),
          const SizedBox(width: 10),
          Flexible(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  body.isEmpty ? 'موقع على الخريطة' : body,
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                const Text(
                  'اضغط لفتح الموقع في Google Maps',
                  style: TextStyle(fontSize: 11, color: Colors.grey),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Map<String, dynamic> _metadataOf(Map<String, dynamic> m) {
    final raw = m['metadata'];
    if (raw is Map) return Map<String, dynamic>.from(raw);
    if (raw is String && raw.trim().isNotEmpty) {
      try {
        final decoded = jsonDecode(raw);
        if (decoded is Map) return Map<String, dynamic>.from(decoded);
      } catch (_) {}
    }
    return {};
  }

  Widget _buildInvoiceCard(Map<String, dynamic> m, String body) {
    final meta = _metadataOf(m);
    final items = (meta['items'] as List?)
            ?.whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList() ??
        [];
    final total = meta['total'] ?? meta['final_price'] ?? meta['amount'];
    final number = (meta['invoice_number'] ?? meta['number'] ?? '').toString();
    return SizedBox(
      width: 260,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              const Icon(Icons.receipt_long_rounded, color: kOtlobhaRed),
              const SizedBox(width: 8),
              Text(
                number.isEmpty ? 'فاتورة الخدمة' : 'فاتورة رقم $number',
                style:
                    const TextStyle(fontWeight: FontWeight.w900, fontSize: 14),
              ),
            ],
          ),
          if (body.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(body,
                style: TextStyle(fontSize: 12, color: Colors.grey.shade700)),
          ],
          if (items.isNotEmpty) ...[
            const Divider(height: 18),
            ...items.map((item) {
              final title =
                  (item['title'] ?? item['name'] ?? item['label'] ?? '')
                      .toString();
              final qty = item['qty'] ?? item['quantity'];
              final price = item['price'] ?? item['amount'] ?? item['total'];
              return Padding(
                padding: const EdgeInsets.symmetric(vertical: 3),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        qty == null ? title : '$title × $qty',
                        style: const TextStyle(fontSize: 12),
                      ),
                    ),
                    if (price != null)
                      Text('$price ج.م',
                          style: const TextStyle(
                              fontSize: 12, fontWeight: FontWeight.w700)),
                  ],
                ),
              );
            }),
          ],
          if (total != null) ...[
            const Divider(height: 18),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('الإجمالي',
                    style: TextStyle(fontWeight: FontWeight.w900)),
                Text('$total ج.م',
                    style: const TextStyle(
                        fontWeight: FontWeight.w900, color: kOtlobhaRed)),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildComposer() {
    return Container(
      padding: EdgeInsets.only(
        left: 10,
        right: 10,
        top: 8,
        bottom: MediaQuery.of(context).viewInsets.bottom > 0 ? 8 : 14,
      ),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: Colors.grey.shade200)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (_showVoiceBar) ...[
            Row(
              children: [
                Expanded(
                  child: VoiceRecorderBar(
                    idleLabel: 'اضغط وسجّل رسالتك الصوتية',
                    onChanged: (v) => setState(() => _pendingVoiceDataUrl = v),
                  ),
                ),
                if (_pendingVoiceDataUrl != null) ...[
                  const SizedBox(width: 8),
                  ElevatedButton.icon(
                    onPressed: _sending ? null : _sendVoice,
                    icon: const Icon(Icons.send_rounded, size: 18),
                    label: const Text('إرسال'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: kOtlobhaRed,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                ],
                IconButton(
                  tooltip: 'إغلاق التسجيل',
                  onPressed: () => setState(() {
                    _showVoiceBar = false;
                    _pendingVoiceDataUrl = null;
                  }),
                  icon: const Icon(Icons.close_rounded),
                ),
              ],
            ),
            const SizedBox(height: 8),
          ],
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              PopupMenuButton<ImageSource>(
                tooltip: 'إرفاق صورة',
                icon: const Icon(Icons.attach_file_rounded, color: kOtlobhaRed),
                onSelected: _sendImage,
                itemBuilder: (_) => const [
                  PopupMenuItem(
                    value: ImageSource.camera,
                    child: ListTile(
                      leading: Icon(Icons.camera_alt_outlined),
                      title: Text('تصوير'),
                      contentPadding: EdgeInsets.zero,
                    ),
                  ),
                  PopupMenuItem(
                    value: ImageSource.gallery,
                    child: ListTile(
                      leading: Icon(Icons.photo_library_outlined),
                      title: Text('من المعرض'),
                      contentPadding: EdgeInsets.zero,
                    ),
                  ),
                ],
              ),
              IconButton(
                tooltip: 'تسجيل صوتي',
                onPressed: () => setState(() => _showVoiceBar = !_showVoiceBar),
                icon: Icon(
                  Icons.mic_rounded,
                  color: _showVoiceBar ? kOtlobhaYellow : kOtlobhaRed,
                ),
              ),
              Expanded(
                child: TextField(
                  controller: _textCtrl,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _sendText(),
                  decoration: InputDecoration(
                    hintText: 'اكتب رسالتك للفني…',
                    filled: true,
                    fillColor: const Color(0xFFF1F5F9),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(18),
                      borderSide: BorderSide.none,
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                        horizontal: 14, vertical: 10),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              CircleAvatar(
                backgroundColor: kOtlobhaRed,
                child: IconButton(
                  onPressed: _sending ? null : _sendText,
                  icon: _sending
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.send_rounded,
                          color: Colors.white, size: 20),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
