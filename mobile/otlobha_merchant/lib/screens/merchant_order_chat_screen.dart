import 'dart:async';
import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/config.dart';

// Pharmacy ↔ customer chat for one order. The server locks this chat once
// the captain picks the order up (the conversation then moves to the
// captain chat) and after delivery; the banner shows the server reason.
class MerchantOrderChatScreen extends StatefulWidget {
  final MerchantApiClient api;
  final String orderId;
  final String orderNumber;

  const MerchantOrderChatScreen({
    super.key,
    required this.api,
    required this.orderId,
    required this.orderNumber,
  });

  @override
  State<MerchantOrderChatScreen> createState() => _MerchantOrderChatScreenState();
}

class _MerchantOrderChatScreenState extends State<MerchantOrderChatScreen> {
  final TextEditingController _msgCtrl = TextEditingController();
  final ScrollController _scrollCtrl = ScrollController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  bool _lockedForMe = false;
  String? _lockReasonAr;
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    _load();
    _pollTimer = Timer.periodic(const Duration(seconds: 8), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _msgCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final res = await widget.api.getOrderChat(widget.orderId);
      if (!mounted) return;
      final raw = (res['messages'] as List?) ?? const [];
      setState(() {
        _messages = raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        _lockedForMe = res['chat_locked_for_me'] == true;
        _lockReasonAr = res['chat_lock_reason_ar']?.toString();
        _loading = false;
      });
      _scrollToBottom();
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      if (!silent) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollCtrl.hasClients) {
        _scrollCtrl.jumpTo(_scrollCtrl.position.maxScrollExtent);
      }
    });
  }

  Future<void> _send() async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _sending || _lockedForMe) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendOrderChatMessage(widget.orderId, text);
      _msgCtrl.clear();
      await _load(silent: true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
      await _load(silent: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: MerchantAppConfig.surfaceBg,
        appBar: AppBar(
          backgroundColor: MerchantAppConfig.brandSlate,
          foregroundColor: Colors.white,
          title: Text(
            'شات الزبون · طلب #${widget.orderNumber}',
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
          ),
        ),
        body: Column(
          children: [
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _messages.isEmpty
                      ? const Center(
                          child: Text(
                            'لسه مفيش رسائل — ابعت للزبون هنا لو محتاج توضيح عن الروشتة.',
                            textAlign: TextAlign.center,
                            style: TextStyle(color: Color(0xFF64748B), fontSize: 13),
                          ),
                        )
                      : ListView.builder(
                          controller: _scrollCtrl,
                          padding: const EdgeInsets.all(14),
                          itemCount: _messages.length,
                          itemBuilder: (_, i) {
                            final m = _messages[i];
                            final role = (m['sender_role'] ?? '').toString();
                            final mine = role == 'merchant';
                            final system = role == 'system';
                            final img = MerchantApiClient.resolveMediaUrl(m['image_url']);
                            if (system) {
                              return Container(
                                margin: const EdgeInsets.symmetric(vertical: 6),
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFFFFBEB),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(color: const Color(0xFFFDE68A)),
                                ),
                                child: Text(
                                  (m['message_text'] ?? '').toString(),
                                  textAlign: TextAlign.center,
                                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                                ),
                              );
                            }
                            return Align(
                              alignment: mine ? Alignment.centerLeft : Alignment.centerRight,
                              child: Container(
                                margin: const EdgeInsets.symmetric(vertical: 4),
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                                constraints: BoxConstraints(
                                  maxWidth: MediaQuery.of(context).size.width * 0.78,
                                ),
                                decoration: BoxDecoration(
                                  color: mine ? MerchantAppConfig.brandRed : Colors.white,
                                  borderRadius: BorderRadius.circular(14),
                                  border: Border.all(
                                    color: mine ? MerchantAppConfig.brandRed : const Color(0xFFE2E8F0),
                                  ),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      (m['sender_name'] ?? '').toString(),
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w800,
                                        color: mine ? Colors.white70 : const Color(0xFF64748B),
                                      ),
                                    ),
                                    if (img.isNotEmpty) ...[
                                      const SizedBox(height: 6),
                                      ClipRRect(
                                        borderRadius: BorderRadius.circular(10),
                                        child: Image.network(img, width: 200, fit: BoxFit.cover),
                                      ),
                                    ],
                                    if ((m['message_text'] ?? '').toString().trim().isNotEmpty) ...[
                                      const SizedBox(height: 3),
                                      Text(
                                        (m['message_text'] ?? '').toString(),
                                        style: TextStyle(
                                          fontSize: 13.5,
                                          color: mine ? Colors.white : const Color(0xFF0F172A),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
            ),
            if (_lockedForMe)
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(14),
                color: const Color(0xFFFFFBEB),
                child: Text(
                  _lockReasonAr ?? 'الشات مقفول للإرسال، تقدر تشوف الرسائل القديمة بس.',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                ),
              )
            else
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
                  child: Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _msgCtrl,
                          decoration: InputDecoration(
                            hintText: 'اكتب رسالة للزبون…',
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                            isDense: true,
                            filled: true,
                            fillColor: Colors.white,
                          ),
                          onSubmitted: (_) => _send(),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        style: FilledButton.styleFrom(
                          backgroundColor: MerchantAppConfig.brandRed,
                          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                        ),
                        onPressed: _sending ? null : _send,
                        child: _sending
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Text('ابعت', style: TextStyle(fontWeight: FontWeight.w800)),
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
