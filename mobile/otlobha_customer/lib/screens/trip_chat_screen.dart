import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../core/api_client.dart';
import '../core/num_utils.dart';
import '../core/ws_backoff.dart';

class TripChatScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String tripId;
  final String customerName;

  const TripChatScreen({
    super.key,
    required this.api,
    required this.tripId,
    required this.customerName,
  });

  @override
  State<TripChatScreen> createState() => _TripChatScreenState();
}

class _TripChatScreenState extends State<TripChatScreen> {
  final TextEditingController _msgCtrl = TextEditingController();
  final TextEditingController _fareCtrl = TextEditingController();
  final ScrollController _scrollCtrl = ScrollController();

  Map<String, dynamic>? _trip;
  List<Map<String, dynamic>> _messages = [];
  double? _distanceToPickupKm;
  int? _etaMin;
  String _etaNoteAr = 'الوقت المعروض تقديري وقد يتغير حسب ظروف الطريق.';
  bool _loading = true;
  bool _sending = false;
  bool _actingTrip = false;
  bool _tripClosed = false;
  bool _hasPopped = false;
  bool _wsConnected = false;
  bool _disposed = false;

  void _safeCloseScreen() {
    if (_hasPopped || !mounted) return;
    _hasPopped = true;
    final nav = Navigator.of(context);
    if (nav.canPop()) {
      nav.pop();
    }
  }

  WebSocketChannel? _channel;
  StreamSubscription? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();

  static const Map<String, String> _statusLabels = {
    'searching': 'بندور لك على كابتن',
    'offered': 'بندور لك على كابتن',
    'no_driver': 'بندور لك على كابتن',
    'expired': 'بندور لك على كابتن',
    'accepted': 'الكابتن قبل وهو في طريقه إليك',
    'captain_accepted': 'الكابتن قبل وهو في طريقه إليك',
    'captain_arrived': 'الكابتن وصل عند نقطة الانطلاق',
    'arrived': 'الطيار وصل عند نقطة الانطلاق',
    'in_progress': 'الرحلة جارية الآن',
    'completed': 'تم إنهاء المشوار',
    'cancelled': 'تم إلغاء المشوار',
  };

  @override
  void initState() {
    super.initState();
    _loadData();
    _connectWs();
  }

  @override
  void dispose() {
    _disposed = true;
    _tripClosed = true;
    _wsBackoff.dispose();
    _wsSub?.cancel();
    _channel?.sink.close();
    _msgCtrl.dispose();
    _fareCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadData() async {
    if (_tripClosed) return;
    try {
      final results = await Future.wait([
        widget.api.getRideChat(widget.tripId),
        widget.api.getRideTracking(widget.tripId),
      ]);
      if (!mounted || _tripClosed) return;
      final chatData = results[0];
      final trackData = results[1];
      final tripMap = Map<String, dynamic>.from(chatData['trip'] as Map);
      final list = ((chatData['messages'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      final capGps = trackData['captain_gps'] as Map?;
      final etaSummary = trackData['eta_summary'] as Map?;
      setState(() {
        _trip = tripMap;
        if (_fareCtrl.text.trim().isEmpty) {
          final currentFare = tripMap['final_fare'] ?? tripMap['estimated_fare'] ?? '';
          _fareCtrl.text = '$currentFare';
        }
        _messages = list;
        _distanceToPickupKm = (etaSummary?['distance_to_pickup_km'] as num?)?.toDouble() ??
            (capGps?['distance_to_pickup_km'] as num?)?.toDouble();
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
      if (mounted && !_tripClosed) {
        setState(() => _loading = false);
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    }
  }

  void _connectWs() {
    if (_disposed || _tripClosed || !widget.api.hasTokens) return;
    if (!_wsBackoff.beginConnect()) return;
    try {
      _wsSub?.cancel();
      _channel?.sink.close();
      _channel = IOWebSocketChannel.connect(widget.api.tripChatWsUri(widget.tripId), headers: widget.api.wsHeaders);
      _wsBackoff.onConnected();
      if (mounted) setState(() => _wsConnected = true);

      _wsSub = _channel!.stream.listen(
        (raw) {
          try {
            final payload = jsonDecode(raw.toString()) as Map<String, dynamic>;
            final type = payload['type']?.toString();
            if ((type == 'trip_chat:message' || type == 'trip:chat:message') &&
                payload['trip_id'] == widget.tripId &&
                payload['message'] is Map) {
              final incoming = Map<String, dynamic>.from(payload['message'] as Map);
              if (!mounted) return;
              setState(() {
                if (!_messages.any((m) => m['id'] == incoming['id'])) {
                  _messages.add(incoming);
                }
              });
              _scrollToBottom();
            } else if (type == 'trip:fare_updated' && payload['trip_id'] == widget.tripId) {
              if (!mounted) return;
              setState(() {
                if (payload['trip'] is Map) {
                  _trip = Map<String, dynamic>.from(payload['trip'] as Map);
                }
                if (payload['final_fare'] != null) {
                  _fareCtrl.text = '${payload['final_fare']}';
                }
                if (payload['message'] is Map) {
                  final incoming = Map<String, dynamic>.from(payload['message'] as Map);
                  if (!_messages.any((m) => m['id'] == incoming['id'])) {
                    _messages.add(incoming);
                  }
                }
              });
              _scrollToBottom();
            } else if ((type == 'trip:status' || type == 'trip:accepted' || type == 'trip:captain_updated') &&
                payload['trip_id'] == widget.tripId &&
                payload['trip'] is Map) {
              if (!mounted) return;
              setState(() {
                _trip = Map<String, dynamic>.from(payload['trip'] as Map);
              });
            } else if (type == 'ride:eta_updated' && payload['trip_id'] == widget.tripId && !_tripClosed) {
              if (!mounted) return;
              setState(() {
                if (payload['remaining_distance_km'] is num) {
                  _distanceToPickupKm = (payload['remaining_distance_km'] as num).toDouble();
                }
                if (payload['remaining_eta_min'] is num) {
                  _etaMin = (payload['remaining_eta_min'] as num).toInt();
                }
              });
            } else if (type == 'trip:completed' && payload['trip_id'] == widget.tripId) {
              if (_tripClosed || _hasPopped) return;
              _tripClosed = true;
              _wsBackoff.cancelPending();
              if (!mounted) return;
              final prompt = payload['rating_prompt'] is Map
                  ? Map<String, dynamic>.from(payload['rating_prompt'] as Map)
                  : null;
              if (prompt != null) {
                _showPostTripRatingDialog(prompt);
              } else {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('تم إنهاء المشوار وحذفه من النظام ✓')),
                );
                _safeCloseScreen();
              }
            } else if (type == 'trip:cancelled' && payload['trip_id'] == widget.tripId) {
              if (_tripClosed || _hasPopped) return;
              _tripClosed = true;
              _wsBackoff.cancelPending();
              if (!mounted) return;
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('تم إلغاء المشوار وحذفه من النظام')),
              );
              _safeCloseScreen();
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
    if (_disposed || _tripClosed) return;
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
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _sending || _tripClosed) return;
    setState(() => _sending = true);
    try {
      final res = await widget.api.sendRideChatMessage(widget.tripId, {
        'sender_role': 'customer',
        'sender_name': widget.customerName,
        'message_text': text,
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

  Future<void> _finishTrip() async {
    if (_actingTrip || _tripClosed || _hasPopped) return;
    setState(() => _actingTrip = true);
    _tripClosed = true;
    _wsBackoff.cancelPending();
    try {
      final res = await widget.api.finishTrip(
        widget.tripId,
        actorRole: 'customer',
        actorName: widget.customerName,
      );
      if (!mounted) return;
      final prompt = res['rating_prompt'] is Map
          ? Map<String, dynamic>.from(res['rating_prompt'] as Map)
          : null;
      if (prompt != null) {
        await _showPostTripRatingDialog(prompt);
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('تم إنهاء المشوار، الأجرة ${res['fare']} ج.م ✓')),
        );
        _safeCloseScreen();
      }
    } catch (e) {
      _tripClosed = false;
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _actingTrip = false);
    }
  }

  Future<void> _cancelTrip() async {
    if (_actingTrip || _tripClosed || _hasPopped) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تأكيد إلغاء الرحلة'),
          content: const Text('سيتم إلغاء المشوار وحذفه نهائيًا من النظام بدون أي غرامة على العميل. هل تريد المتابعة؟'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: Colors.red, foregroundColor: Colors.white),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('تأكيد الإلغاء'),
            ),
          ],
        ),
      ),
    );
    if (confirmed != true || _tripClosed || _hasPopped) return;
    setState(() => _actingTrip = true);
    _tripClosed = true;
    _wsBackoff.cancelPending();
    try {
      await widget.api.cancelTrip(
        widget.tripId,
        actorRole: 'customer',
        actorName: widget.customerName,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تم إلغاء الرحلة وحذفها من النظام')),
      );
      _safeCloseScreen();
    } catch (e) {
      _tripClosed = false;
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _actingTrip = false);
    }
  }

  Future<void> _showPostTripRatingDialog(Map<String, dynamic> prompt) async {
    int stars = 5;
    final commentCtrl = TextEditingController();
    bool submitting = false;

    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: Text('قيّم الطيار ${prompt['captain_name'] ?? _trip?['captain_name'] ?? ''} ⭐'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  'تم إنهاء المشوار (${prompt['final_amount'] ?? _trip?['final_fare'] ?? '--'} ج.م) وحذفه من النشطة. ما تقييمك للطيار؟',
                  style: const TextStyle(fontSize: 12.5),
                ),
                const SizedBox(height: 10),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: List.generate(5, (i) {
                    final s = i + 1;
                    return IconButton(
                      onPressed: () => setModalState(() => stars = s),
                      icon: Icon(
                        s <= stars ? Icons.star : Icons.star_border,
                        color: const Color(0xFFF59E0B),
                        size: 30,
                      ),
                    );
                  }),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: commentCtrl,
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    labelText: 'اكتب تعليقك عن الطيار (اختياري)',
                    isDense: true,
                  ),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: submitting ? null : () => Navigator.pop(ctx),
                child: const Text('لاحقًا'),
              ),
              ElevatedButton(
                style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0D9488), foregroundColor: Colors.white),
                onPressed: submitting
                    ? null
                    : () async {
                        setModalState(() => submitting = true);
                        try {
                          await widget.api.submitRating(
                            ratingId: prompt['id']?.toString(),
                            captainId: prompt['captain_id']?.toString(),
                            customerName: widget.customerName,
                            refType: 'trip',
                            refId: widget.tripId,
                            refNumber: prompt['ref_number']?.toString() ?? _trip?['trip_number']?.toString(),
                            finalAmount: (prompt['final_amount'] as num?)?.toDouble(),
                            rating: stars,
                            comment: commentCtrl.text.trim(),
                          );
                          if (ctx.mounted) Navigator.pop(ctx);
                        } catch (e) {
                          setModalState(() => submitting = false);
                          if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                        }
                      },
                child: Text(submitting ? 'جاري الحفظ...' : 'إرسال التقييم'),
              ),
            ],
          ),
        ),
      ),
    );
    commentCtrl.dispose();
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('شكرًا لك! تم تسجيل التقييم وإنهاء المشوار ✓')),
      );
      _safeCloseScreen();
    }
  }

  @override
  Widget build(BuildContext context) {
    final status = _trip?['status']?.toString() ?? 'searching';
    final statusLabel = _statusLabels[status] ?? 'بندور لك على كابتن';
    final currentFare = ((_trip?['final_fare'] ?? _trip?['estimated_fare'] ?? 0) as num).toDouble();

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('مشوار ${_trip?['trip_number'] ?? ''}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
              Text(
                '${_trip?['captain_name'] ?? 'بانتظار الطيار'} · ${_wsConnected ? 'متصل' : 'جاري الاتصال'}',
                style: const TextStyle(fontSize: 11, color: Colors.white70),
              ),
            ],
          ),
          actions: [
            IconButton(
              onPressed: _loadData,
              icon: const Icon(Icons.refresh),
              tooltip: 'تحديث الحالة والوقت التقديري',
            ),
          ],
        ),
        body: Column(
          children: [
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              color: const Color(0xFFF0FDFA),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.navigation, size: 17, color: Color(0xFF0D9488)),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(statusLabel, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFF0F172A))),
                            Text(
                              'الأجرة الثابتة: $currentFare ج.م · ${_trip?['distance_km'] ?? '--'} كم'
                              '${_etaMin != null ? ' · الوقت التقديري للوصول: ~$_etaMin دقيقة${_distanceToPickupKm != null ? ' (${_distanceToPickupKm!.toStringAsFixed(1)} كم)' : ''}' : ''}',
                              style: const TextStyle(fontSize: 10.5, color: Color(0xFF0F766E)),
                            ),
                            if (_trip?['captain_id'] != null)
                              Text(
                                _etaNoteAr,
                                style: const TextStyle(fontSize: 10, color: Color(0xFF64748B)),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: const Color(0xFFCCFBF1)),
                    ),
                    child: Text(
                      'الأجرة ثابتة ومعلنة من الأول: $currentFare ج.م',
                      style: const TextStyle(fontSize: 11.5, color: Color(0xFF0F172A), fontWeight: FontWeight.w600),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      Expanded(
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFF0D9488),
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(vertical: 8),
                          ),
                          onPressed: _actingTrip ? null : _finishTrip,
                          icon: const Icon(Icons.check_circle_outline, size: 15),
                          label: const Text('إنهاء المشوار', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold)),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: Colors.red.shade700,
                            side: BorderSide(color: Colors.red.shade300),
                            padding: const EdgeInsets.symmetric(vertical: 8),
                          ),
                          onPressed: _actingTrip ? null : _cancelTrip,
                          icon: const Icon(Icons.cancel_outlined, size: 15),
                          label: const Text('إلغاء الرحلة', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold)),
                        ),
                      ),
                    ],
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
                              child: Text(
                                m['message_text']?.toString() ?? '',
                                textAlign: TextAlign.center,
                                style: const TextStyle(fontSize: 11, color: Colors.black54),
                              ),
                            ),
                          );
                        }

                        final isMine = role == 'customer';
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
                                const SizedBox(height: 4),
                                Text(m['message_text']?.toString() ?? '', style: const TextStyle(fontSize: 13)),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
            SafeArea(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                decoration: BoxDecoration(
                  color: Colors.white,
                  border: Border(top: BorderSide(color: Colors.grey.shade300)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _msgCtrl,
                        decoration: const InputDecoration(
                          hintText: 'اتكلم مع الكابتن عن مكانك ووصوله...',
                          border: OutlineInputBorder(),
                          isDense: true,
                          contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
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
