import 'package:flutter/material.dart';
import '../core/api_client.dart';

/// قناة دعم مباشرة بين الصنايعي وإدارة اطلبها (طلب أنس 2026-12-22).
class ProviderSupportScreen extends StatefulWidget {
  final MerchantApiClient api;
  const ProviderSupportScreen({super.key, required this.api});

  @override
  State<ProviderSupportScreen> createState() => _ProviderSupportScreenState();
}

class _ProviderSupportScreenState extends State<ProviderSupportScreen> {
  final _ctrl = TextEditingController();
  final _scroll = ScrollController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final msgs = await widget.api.fetchProviderSupportMessages();
      if (!mounted) return;
      setState(() {
        _messages = msgs;
        _loading = false;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) {
          _scroll.jumpTo(_scroll.position.maxScrollExtent);
        }
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _send() async {
    final text = _ctrl.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendProviderSupportMessage(text);
      _ctrl.clear();
      await _load();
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('دعم إدارة اطلبها'),
        backgroundColor: const Color(0xFF0F766E),
        foregroundColor: Colors.white,
        actions: [
          IconButton(onPressed: _load, icon: const Icon(Icons.refresh)),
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
                            'دي قناتك المباشرة مع إدارة اطلبها.\nاكتب أي مشكلة أو استفسار وهنرد عليك هنا.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontWeight: FontWeight.bold, height: 1.6),
                          ),
                        ),
                      )
                    : ListView.builder(
                        controller: _scroll,
                        padding: const EdgeInsets.all(14),
                        itemCount: _messages.length,
                        itemBuilder: (_, i) {
                          final m = _messages[i];
                          final mine = m['sender_role'] == 'service_provider';
                          return Align(
                            alignment: mine ? Alignment.centerLeft : Alignment.centerRight,
                            child: Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                              constraints: BoxConstraints(
                                maxWidth: MediaQuery.of(context).size.width * 0.8,
                              ),
                              decoration: BoxDecoration(
                                color: mine ? const Color(0xFF0F766E) : Colors.white,
                                border: Border.all(color: const Color(0xFFE2E8F0)),
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    (m['sender_name'] ?? '').toString(),
                                    style: TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w800,
                                      color: mine ? Colors.white70 : Colors.grey.shade600,
                                    ),
                                  ),
                                  Text(
                                    (m['body'] ?? '').toString(),
                                    style: TextStyle(
                                      fontSize: 13.5,
                                      height: 1.5,
                                      color: mine ? Colors.white : Colors.black87,
                                    ),
                                  ),
                                  Text(
                                    (m['created_at'] ?? '').toString(),
                                    style: TextStyle(
                                      fontSize: 9.5,
                                      color: mine ? Colors.white60 : Colors.grey.shade500,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 6, 12, 12),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _ctrl,
                      minLines: 1,
                      maxLines: 4,
                      decoration: const InputDecoration(
                        hintText: 'اكتب رسالتك للإدارة...',
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.all(Radius.circular(14)),
                        ),
                      ),
                      onSubmitted: (_) => _send(),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF0F766E),
                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
                    ),
                    onPressed: _sending ? null : _send,
                    child: const Text('إرسال'),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// إشعارات الصنايعي (طلب أنس 2026-12-22): زرار الإشعارات يفتح دي.
class ProviderNotificationsScreen extends StatefulWidget {
  final MerchantApiClient api;
  const ProviderNotificationsScreen({super.key, required this.api});

  @override
  State<ProviderNotificationsScreen> createState() =>
      _ProviderNotificationsScreenState();
}

class _ProviderNotificationsScreenState
    extends State<ProviderNotificationsScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final items = await widget.api.fetchNotifications();
      if (!mounted) return;
      setState(() {
        _items = items;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _markAllRead() async {
    try {
      await widget.api.markAllNotificationsRead(
        ids: _items.map((e) => (e['id'] ?? '').toString()).where((e) => e.isNotEmpty).toList(),
      );
      await _load();
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final unread = _items.where((e) => e['is_read'] != true && e['is_read'] != 1).length;
    return Scaffold(
      appBar: AppBar(
        title: Text(unread > 0 ? 'إشعاراتي ($unread جديد)' : 'إشعاراتي'),
        backgroundColor: const Color(0xFF0F766E),
        foregroundColor: Colors.white,
        actions: [
          IconButton(onPressed: _load, icon: const Icon(Icons.refresh)),
          if (unread > 0)
            TextButton(
              onPressed: _markAllRead,
              child: const Text('تعليم الكل كمقروء', style: TextStyle(color: Colors.white)),
            ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _items.isEmpty
              ? const Center(
                  child: Text(
                    'لا توجد إشعارات حتى الآن',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView.builder(
                    padding: const EdgeInsets.all(14),
                    itemCount: _items.length,
                    itemBuilder: (_, i) {
                      final n = _items[i];
                      final isRead = n['is_read'] == true || n['is_read'] == 1;
                      return Card(
                        margin: const EdgeInsets.only(bottom: 10),
                        color: isRead ? null : const Color(0xFFF0FDF9),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: ListTile(
                          leading: Icon(
                            isRead
                                ? Icons.notifications_none
                                : Icons.notifications_active,
                            color: const Color(0xFF0F766E),
                          ),
                          title: Text(
                            (n['title_ar'] ?? '').toString(),
                            style: TextStyle(
                              fontWeight: isRead ? FontWeight.w600 : FontWeight.w900,
                              fontSize: 13.5,
                            ),
                          ),
                          subtitle: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text((n['body_ar'] ?? '').toString()),
                              const SizedBox(height: 4),
                              Text(
                                (n['created_at'] ?? '').toString(),
                                style: TextStyle(fontSize: 10.5, color: Colors.grey.shade600),
                              ),
                            ],
                          ),
                          onTap: () async {
                            final id = (n['id'] ?? '').toString();
                            if (id.isNotEmpty && !isRead) {
                              try {
                                await widget.api.markNotificationRead(id);
                                await _load();
                              } catch (_) {}
                            }
                          },
                        ),
                      );
                    },
                  ),
                ),
    );
  }
}
