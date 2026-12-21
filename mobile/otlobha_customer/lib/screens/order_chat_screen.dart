import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';
import '../core/ws_backoff.dart';

class OrderChatScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String orderId;
  final String customerName;

  const OrderChatScreen({
    super.key,
    required this.api,
    required this.orderId,
    required this.customerName,
  });

  @override
  State<OrderChatScreen> createState() => _OrderChatScreenState();
}

class _OrderChatScreenState extends State<OrderChatScreen> {
  final TextEditingController _msgCtrl = TextEditingController();
  final ScrollController _scrollCtrl = ScrollController();

  Map<String, dynamic>? _order;
  List<Map<String, dynamic>> _messages = [];
  Map<String, dynamic>? _captainInfo;
  int? _etaToStoreMin;
  int? _etaToCustomerMin;
  int? _etaMin;
  String _etaNoteAr = 'الوقت المعروض تقديري وقد يتغير حسب ظروف الطريق والتجهيز.';
  bool _loading = true;
  bool _sending = false;
  bool _chatLockedForMe = false;
  String _chatPhase = 'general';
  String? _chatLockReasonAr;

  // After delivery the chat is read-only: old messages stay visible,
  // but no new message or image can be sent.
  bool get _chatLocked =>
      _chatLockedForMe ||
      _order?['status']?.toString() == 'delivered' ||
      ((_order?['delivered_at']?.toString().trim().isNotEmpty) ?? false);
  bool _wsConnected = false;
  bool _disposed = false;
  final Map<String, String> _localPollVotes = {};
  String? _votingMsgId;
  WebSocketChannel? _channel;
  StreamSubscription? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();

  @override
  void initState() {
    super.initState();
    _loadChat();
    _connectWs();
  }

  @override
  void dispose() {
    _disposed = true;
    _wsBackoff.dispose();
    _wsSub?.cancel();
    _channel?.sink.close();
    _msgCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadChat() async {
    try {
      final results = await Future.wait([
        widget.api.getOrderChat(widget.orderId),
        widget.api.getOrderTracking(widget.orderId),
      ]);
      if (!mounted) return;
      final data = results[0];
      final track = results[1];
      final list = ((data['messages'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      final capGps = track['captain_gps'] as Map?;
      final etaSummary = track['eta_summary'] as Map?;
      final capInfo = track['captain_info'] as Map?;
      setState(() {
        _order = Map<String, dynamic>.from(data['order'] as Map);
        _chatLockedForMe = data['chat_locked_for_me'] == true;
        _chatPhase = (data['chat_phase'] ?? 'general').toString();
        _chatLockReasonAr = data['chat_lock_reason_ar']?.toString();
        _messages = list;
        _captainInfo = capInfo != null ? Map<String, dynamic>.from(capInfo) : null;
        _etaToStoreMin = (etaSummary?['eta_to_store_min'] as num?)?.toInt() ??
            (capGps?['eta_to_store_min'] as num?)?.toInt();
        _etaToCustomerMin = (etaSummary?['eta_to_customer_min'] as num?)?.toInt() ??
            (capGps?['eta_to_customer_min'] as num?)?.toInt();
        _etaMin = (etaSummary?['eta_min'] as num?)?.toInt() ??
            (capGps?['eta_min'] as num?)?.toInt();
        final note = (etaSummary?['note_ar'] ?? capGps?['note_ar'])?.toString().trim();
        if (note != null && note.isNotEmpty) {
          _etaNoteAr = note;
        }
        _loading = false;
      });
      _scrollToBottom();
    } catch (e) {
      if (mounted) {
        setState(() => _loading = false);
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    }
  }

  void _connectWs() {
    if (_disposed || !widget.api.hasTokens) return;
    if (!_wsBackoff.beginConnect()) return;
    try {
      _wsSub?.cancel();
      _channel?.sink.close();
      _channel = IOWebSocketChannel.connect(widget.api.orderChatWsUri(widget.orderId), headers: widget.api.wsHeaders);
      _wsBackoff.onConnected();
      if (mounted) setState(() => _wsConnected = true);

      _wsSub = _channel!.stream.listen(
        (raw) {
          try {
            final payload = jsonDecode(raw.toString()) as Map<String, dynamic>;
            if (payload['order_id'] != null && payload['order_id'] != widget.orderId) return;

            if ((payload['type'] == 'chat:message' || payload['type'] == 'chat:message_updated') &&
                payload['message'] is Map) {
              final incoming = Map<String, dynamic>.from(payload['message'] as Map);
              if (!mounted) return;
              setState(() {
                final idx = _messages.indexWhere((m) => m['id'] == incoming['id']);
                if (idx >= 0) {
                  if (incoming['my_poll_vote'] == null && _messages[idx]['my_poll_vote'] != null) {
                    incoming['my_poll_vote'] = _messages[idx]['my_poll_vote'];
                  }
                  _messages[idx] = incoming;
                } else {
                  _messages.add(incoming);
                }
                if (payload['delivery_proof_image_url'] != null && _order != null) {
                  _order!['delivery_proof_image_url'] = payload['delivery_proof_image_url'];
                }
              });
              if (payload['type'] == 'chat:message') {
                _scrollToBottom();
              }
            } else if (payload['type'] == 'order:status' && payload['status'] != null) {
              if (mounted && _order != null) {
                setState(() => _order!['status'] = payload['status']);
                _loadChat();
              }
            }
          } catch (_) {}
        },
        onDone: _scheduleReconnect,
        onError: (_) => _scheduleReconnect(),
      );
    } catch (_) {
      _scheduleReconnect();
    }
  }

  void _scheduleReconnect() {
    if (_disposed) return;
    if (mounted) setState(() => _wsConnected = false);
    _wsBackoff.scheduleReconnect(_connectWs);
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollCtrl.hasClients) {
        _scrollCtrl.animateTo(
          _scrollCtrl.position.maxScrollExtent,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _sendText() async {
    if (_chatLocked) return;
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      final res = await widget.api.sendOrderChatMessage(widget.orderId, {
        'sender_role': 'customer',
        'sender_name': widget.customerName,
        'message_text': text,
        'is_delivery_proof': false,
      });
      _msgCtrl.clear();
      if (res['message'] is Map && mounted) {
        final msg = Map<String, dynamic>.from(res['message'] as Map);
        setState(() {
          if (!_messages.any((m) => m['id'] == msg['id'])) {
            _messages.add(msg);
          }
        });
        _scrollToBottom();
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _sendImage() async {
    if (_chatLocked) return;
    try {
      final picked = await SafeCameraPicker.pickImage(
        source: ImageSource.gallery,
        targetKey: 'order_chat_${widget.orderId}',
        maxWidth: 1000,
        maxHeight: 1000,
        imageQuality: 76,
      );
      if (picked == null || !mounted) return;
      final b64 = picked.dataUrl;
      setState(() => _sending = true);
      final res = await widget.api.sendOrderChatMessage(widget.orderId, {
        'sender_role': 'customer',
        'sender_name': widget.customerName,
        'message_text': 'صورة مرفقة من العميل',
        'image_url': b64,
        'is_delivery_proof': false,
      });
      if (res['message'] is Map && mounted) {
        final msg = Map<String, dynamic>.from(res['message'] as Map);
        setState(() {
          if (!_messages.any((m) => m['id'] == msg['id'])) {
            _messages.add(msg);
          }
        });
        _scrollToBottom();
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Widget _buildChatImage(String url) {
    if (url.startsWith('data:image')) {
      final commaIdx = url.indexOf(',');
      if (commaIdx != -1) {
        final bytes = base64Decode(url.substring(commaIdx + 1));
        return ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: Image.memory(bytes, height: 180, fit: BoxFit.cover),
        );
      }
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: Image.network(url, height: 180, fit: BoxFit.cover),
    );
  }

  Map<String, dynamic>? _parseRichContent(Map<String, dynamic> m) {
    dynamic candidate = m['rich_content'];
    if (candidate is! Map) {
      final rawText = (m['message_text']?.toString() ?? '').trim();
      if (!rawText.startsWith('{') || !rawText.endsWith('}')) return null;
      try {
        final decoded = jsonDecode(rawText);
        if (decoded is Map) {
          candidate = decoded;
        }
      } catch (_) {
        return null;
      }
    }
    if (candidate is! Map) return null;
    final map = Map<String, dynamic>.from(candidate);
    final rawType = (map['type']?.toString() ?? '').trim();
    final hasMarker = map.containsKey('poll_options') ||
        map.containsKey('votes') ||
        map.containsKey('media_url') ||
        rawType == 'text' ||
        rawType == 'image' ||
        rawType == 'video' ||
        rawType == 'poll';
    if (!hasMarker) return null;

    final type = (rawType == 'image' || rawType == 'video' || rawType == 'poll') ? rawType : 'text';
    final text = (map['text']?.toString() ?? '').trim();
    final mediaUrl = (map['media_url']?.toString() ?? '').trim();
    final opts = <String>[];
    if (map['poll_options'] is List) {
      for (final o in (map['poll_options'] as List)) {
        final s = (o?.toString() ?? '').trim();
        if (s.isNotEmpty) opts.add(s);
      }
    }
    final votes = <String, dynamic>{};
    if (map['votes'] is Map) {
      (map['votes'] as Map).forEach((k, v) {
        final cleanKey = k.toString().trim();
        if (cleanKey.isNotEmpty) votes[cleanKey] = v;
      });
    }
    return {
      'type': type,
      'text': text,
      'media_url': mediaUrl,
      'poll_options': opts,
      'votes': votes,
    };
  }

  int _countVotes(Map<String, dynamic> votes, String option) {
    final target = option.trim();
    dynamic val;
    votes.forEach((k, v) {
      if (k.trim() == target) val = v;
    });
    if (val is List) return val.length;
    if (val is num) return val.toInt();
    return 0;
  }

  String? _selectedPollOption(Map<String, dynamic> m, Map<String, dynamic> rich) {
    final msgId = m['id']?.toString() ?? '';
    final localOpt = _localPollVotes[msgId];
    final opts = (rich['poll_options'] as List<String>);
    if (localOpt != null && opts.contains(localOpt)) return localOpt;

    final customerId = _order?['customer_id']?.toString() ?? '';
    final voterKey = customerId.isNotEmpty ? 'customer:$customerId' : '';
    final votes = rich['votes'] as Map<String, dynamic>;
    if (voterKey.isNotEmpty) {
      for (final entry in votes.entries) {
        if (entry.value is List && (entry.value as List).map((e) => e.toString()).contains(voterKey)) {
          return entry.key.trim();
        }
      }
    }
    final serverOpt = m['my_poll_vote']?.toString();
    if (serverOpt != null && serverOpt.isNotEmpty) return serverOpt;
    return null;
  }

  String? _safeMediaUrl(String raw, {bool allowDataImage = false}) {
    final s = raw.trim();
    if (s.isEmpty) return null;
    if (allowDataImage && s.startsWith('data:image/')) return s;
    final uri = Uri.tryParse(s);
    if (uri != null && (uri.scheme == 'https' || uri.scheme == 'http')) return s;
    return null;
  }

  Future<void> _openVideoUrl(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) return;
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر فتح رابط الفيديو')),
        );
      }
    }
  }

  Future<void> _votePoll(String msgId, String option) async {
    if (_votingMsgId != null || msgId.isEmpty) return;
    setState(() {
      _votingMsgId = msgId;
      _localPollVotes[msgId] = option;
    });
    try {
      final res = await widget.api.voteOrderChatPoll(widget.orderId, msgId, option);
      if (!mounted) return;
      if (res['message'] is Map) {
        final updated = Map<String, dynamic>.from(res['message'] as Map);
        setState(() {
          final idx = _messages.indexWhere((m) => m['id'] == msgId);
          if (idx >= 0) _messages[idx] = updated;
        });
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => _votingMsgId = null);
    }
  }

  Widget _buildRichMessageContent(Map<String, dynamic> m, {bool isSystem = false}) {
    final rich = _parseRichContent(m);
    if (rich == null) {
      final rawText = m['message_text']?.toString() ?? '';
      if (rawText.isEmpty) return const SizedBox.shrink();
      return Text(
        rawText,
        textAlign: isSystem ? TextAlign.center : TextAlign.start,
        style: TextStyle(fontSize: isSystem ? 11 : 13, color: isSystem ? Colors.black54 : null),
      );
    }

    final type = rich['type'] as String;
    final text = rich['text'] as String;
    final mediaUrl = rich['media_url'] as String;
    final pollOptions = rich['poll_options'] as List<String>;
    final votes = rich['votes'] as Map<String, dynamic>;
    final msgId = m['id']?.toString() ?? '';
    final existingImgUrl = (m['image_url']?.toString() ?? '').trim();
    final safeImage = type == 'image' ? _safeMediaUrl(mediaUrl, allowDataImage: true) : null;
    final showExtraImage = safeImage != null && safeImage != existingImgUrl;
    final safeVideo = type == 'video' ? _safeMediaUrl(mediaUrl) : null;

    int totalVotes = 0;
    if (type == 'poll') {
      for (final opt in pollOptions) {
        totalVotes += _countVotes(votes, opt);
      }
    }
    final selectedOpt = type == 'poll' ? _selectedPollOption(m, rich) : null;
    final isVotingThis = _votingMsgId == msgId;

    return Column(
      crossAxisAlignment: isSystem ? CrossAxisAlignment.center : CrossAxisAlignment.start,
      children: [
        if (text.isNotEmpty)
          Text(
            text,
            textAlign: isSystem ? TextAlign.center : TextAlign.start,
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Color(0xFF0F172A)),
          ),
        if (showExtraImage) ...[
          const SizedBox(height: 6),
          _buildChatImage(safeImage),
        ],
        if (safeVideo != null) ...[
          const SizedBox(height: 8),
          InkWell(
            onTap: () => _openVideoUrl(safeVideo),
            borderRadius: BorderRadius.circular(10),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: const Color(0xFF0F172A),
                borderRadius: BorderRadius.circular(10),
              ),
              child: const Row(
                children: [
                  Icon(Icons.play_circle_fill, color: Color(0xFFFB923C), size: 24),
                  SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'مشاهدة الفيديو المرفق',
                      style: TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.bold),
                    ),
                  ),
                  Icon(Icons.open_in_new, color: Colors.white70, size: 16),
                ],
              ),
            ),
          ),
        ],
        if (type == 'poll' && pollOptions.isNotEmpty) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFC7D2FE)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Row(
                      children: [
                        Icon(Icons.bar_chart, size: 15, color: Color(0xFF4338CA)),
                        SizedBox(width: 4),
                        Text(
                          'اختر تقييمك',
                          style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Color(0xFF3730A3)),
                        ),
                      ],
                    ),
                    Text(
                      '$totalVotes صوت',
                      style: const TextStyle(fontSize: 10.5, color: Color(0xFF64748B)),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                ...pollOptions.map((opt) {
                  final count = _countVotes(votes, opt);
                  final ratio = totalVotes > 0 ? count / totalVotes : 0.0;
                  final pct = (ratio * 100).round();
                  final isSelected = selectedOpt == opt;

                  return Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: InkWell(
                      onTap: isVotingThis || msgId.isEmpty ? null : () => _votePoll(msgId, opt),
                      borderRadius: BorderRadius.circular(8),
                      child: Container(
                        decoration: BoxDecoration(
                          color: isSelected ? const Color(0xFFEEF2FF) : const Color(0xFFF8FAFC),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: isSelected ? const Color(0xFF4F46E5) : const Color(0xFFE2E8F0),
                            width: isSelected ? 1.4 : 1,
                          ),
                        ),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(7),
                          child: Stack(
                            children: [
                              Positioned.fill(
                                child: FractionallySizedBox(
                                  alignment: AlignmentDirectional.centerStart,
                                  widthFactor: ratio.clamp(0.0, 1.0),
                                  child: Container(
                                    color: isSelected
                                        ? const Color(0xFFC7D2FE).withOpacity(0.55)
                                        : const Color(0xFFE2E8F0).withOpacity(0.6),
                                  ),
                                ),
                              ),
                              Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                child: Row(
                                  children: [
                                    if (isSelected) ...[
                                      const Icon(Icons.check_circle, size: 15, color: Color(0xFF4F46E5)),
                                      const SizedBox(width: 6),
                                    ],
                                    Expanded(
                                      child: Text(
                                        opt,
                                        style: TextStyle(
                                          fontSize: 12,
                                          fontWeight: isSelected ? FontWeight.bold : FontWeight.w600,
                                          color: isSelected ? const Color(0xFF1E1B4B) : const Color(0xFF1E293B),
                                        ),
                                      ),
                                    ),
                                    Text(
                                      '$count ($pct%)',
                                      style: const TextStyle(fontSize: 10.5, color: Color(0xFF475569)),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  );
                }),
              ],
            ),
          ),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final proofUrl = _order?['delivery_proof_image_url']?.toString();
    final hasProof = proofUrl != null && proofUrl.isNotEmpty;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _chatPhase == 'pharmacy'
                    ? 'شات الصيدلية · طلب ${_order?['order_number'] ?? ''}'
                    : _chatPhase == 'captain'
                        ? 'شات الكابتن · طلب ${_order?['order_number'] ?? ''}'
                        : 'شات الطلب ${_order?['order_number'] ?? ''}',
                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
              ),
              Text(
                _chatPhase == 'pharmacy'
                    ? '${_order?['merchant_name'] ?? 'الصيدلية'} · ${_wsConnected ? 'متصل لحظيًا' : 'جاري الاتصال'}'
                    : '${_order?['captain_name'] ?? 'الطيار'} · ${_wsConnected ? 'متصل لحظيًا' : 'جاري الاتصال'}',
                style: const TextStyle(fontSize: 11, color: Colors.white70),
              ),
            ],
          ),
          actions: [
            IconButton(
              onPressed: _loadChat,
              icon: const Icon(Icons.refresh),
              tooltip: 'تحديث الحالة والوقت التقديري',
            ),
          ],
        ),
        body: Column(
          children: [
            if (_order?['captain_id'] != null)
              Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                decoration: const BoxDecoration(
                  color: Color(0xFFF0FDFA),
                  border: Border(bottom: BorderSide(color: Color(0xFFCCFBF1))),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.delivery_dining, size: 18, color: Color(0xFF0F766E)),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'تم تعيين الكابتن: ${_captainInfo?['full_name'] ?? _order?['captain_name'] ?? 'الطيار'}'
                            '${(_captainInfo?['vehicle_model']?.toString().isNotEmpty ?? false) ? ' · ${_captainInfo!['vehicle_model']}' : ''}'
                            '${(_captainInfo?['plate_number']?.toString().isNotEmpty ?? false) ? ' (${_captainInfo!['plate_number']})' : ''}',
                            style: const TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.bold,
                              color: Color(0xFF0F172A),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 8,
                      runSpacing: 4,
                      children: [
                        if (_etaToStoreMin != null)
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFEF3C7),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              'الوصول للمتجر (تقريبي): ~$_etaToStoreMin دقيقة',
                              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                            ),
                          ),
                        if (_etaToCustomerMin != null)
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(
                              color: const Color(0xFFCCFBF1),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              'الوصول إليك (تقريبي): ~$_etaToCustomerMin دقيقة',
                              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Color(0xFF115E59)),
                            ),
                          ),
                        if (_etaToStoreMin == null && _etaToCustomerMin == null && _etaMin != null)
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(
                              color: const Color(0xFFCCFBF1),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              'الوقت التقديري للوصول: ~$_etaMin دقيقة',
                              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Color(0xFF115E59)),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      _etaNoteAr,
                      style: const TextStyle(fontSize: 10.5, color: Color(0xFF64748B)),
                    ),
                  ],
                ),
              ),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              color: hasProof ? const Color(0xFFCCFBF1) : const Color(0xFFFEF3C7),
              child: Row(
                children: [
                  Icon(
                    hasProof ? Icons.check_circle : Icons.camera_alt_outlined,
                    size: 18,
                    color: hasProof ? const Color(0xFF0F766E) : const Color(0xFFB45309),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      hasProof
                          ? 'قام الطيار بتصوير الأوردر عند منزلك وإرسال الصورة في الشات ✓'
                          : 'سيتواصل الطيار معك هنا وسيصوّر الأوردر عند منزلك قبل تأكيد التسليم.',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: hasProof ? const Color(0xFF115E59) : const Color(0xFF92400E),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : ListView.builder(
                      controller: _scrollCtrl,
                      padding: const EdgeInsets.all(14),
                      itemCount: _messages.length,
                      itemBuilder: (_, i) {
                        final m = _messages[i];
                        final role = m['sender_role']?.toString() ?? 'customer';
                        if (role == 'system') {
                          return Center(
                            child: Container(
                              margin: const EdgeInsets.symmetric(vertical: 6),
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(color: Colors.grey.shade300),
                              ),
                              child: _buildRichMessageContent(m, isSystem: true),
                            ),
                          );
                        }

                        final isMine = role == 'customer';
                        final isProof = m['is_delivery_proof'] == true;
                        final imgUrl = m['image_url']?.toString();

                        return Align(
                          alignment: isMine ? Alignment.centerRight : Alignment.centerLeft,
                          child: Container(
                            margin: const EdgeInsets.symmetric(vertical: 4),
                            padding: const EdgeInsets.all(11),
                            constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
                            decoration: BoxDecoration(
                              color: isMine
                                  ? Colors.white
                                  : role == 'admin'
                                      ? const Color(0xFFEEF2FF)
                                      : const Color(0xFFFFF7ED),
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(
                                color: isMine
                                    ? Colors.grey.shade300
                                    : role == 'admin'
                                        ? const Color(0xFFC7D2FE)
                                        : const Color(0xFFFED7AA),
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${role == 'captain' ? 'الطيار' : role == 'admin' ? 'الإدارة' : 'أنت'} · ${m['sender_name'] ?? ''}',
                                  style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Color(0xFF0F172A)),
                                ),
                                if (isProof) ...[
                                  const SizedBox(height: 4),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFF0D9488),
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                    child: const Text(
                                      'صورة إثبات التسليم عند المنزل',
                                      style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold),
                                    ),
                                  ),
                                ],
                                if (imgUrl != null && imgUrl.isNotEmpty) ...[
                                  const SizedBox(height: 6),
                                  _buildChatImage(imgUrl),
                                ],
                                if ((m['message_text']?.toString() ?? '').isNotEmpty || m['rich_content'] is Map) ...[
                                  const SizedBox(height: 4),
                                  _buildRichMessageContent(m),
                                ],
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
            if (_chatLocked)
              SafeArea(
                child: Container(
                  width: double.infinity,
                  padding: EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  color: Color(0xFFF1F5F9),
                  child: Row(
                    children: [
                      Icon(Icons.lock_outline, size: 18, color: Color(0xFF475569)),
                      SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _chatLockReasonAr ??
                              'تم تسليم الطلب، والشات مقفول للإرسال. تقدر تشوف الرسائل القديمة بس، ولو محتاج حاجة كلّم الدعم.',
                          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            else
            SafeArea(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                decoration: BoxDecoration(
                  color: Colors.white,
                  border: Border(top: BorderSide(color: Colors.grey.shade300)),
                ),
                child: Row(
                  children: [
                    IconButton(
                      onPressed: _sending ? null : _sendImage,
                      icon: const Icon(Icons.image_outlined, color: Color(0xFF0F172A)),
                      tooltip: 'إرسال صورة',
                    ),
                    Expanded(
                      child: TextField(
                        controller: _msgCtrl,
                        decoration: InputDecoration(
                          hintText: _chatPhase == 'pharmacy' ? 'تحدث مع الصيدلية هنا...' : 'تحدث مع الطيار هنا...',
                          border: const OutlineInputBorder(),
                          isDense: true,
                          contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFEA580C),
                        foregroundColor: Colors.white,
                        minimumSize: const Size(52, 44),
                      ),
                      onPressed: _sending ? null : _sendText,
                      child: const Icon(Icons.send, size: 18),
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
