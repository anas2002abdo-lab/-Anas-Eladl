import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// A new-order alert that must be opened by swiping.
///
/// The alert never accepts an order by itself: [onOpen] only navigates to
/// the order details, where the merchant/captain makes the actual decision.
class UrgentOrderAlertData {
  const UrgentOrderAlertData({
    required this.payload,
    required this.title,
    required this.body,
    required this.orderId,
    required this.orderNumber,
    this.zoneName = '',
    this.itemsCount = '',
    this.paymentMethod = '',
    this.orderTime = '',
  });

  final Map<String, dynamic> payload;
  final String title;
  final String body;
  final String orderId;
  final String orderNumber;
  final String zoneName;
  final String itemsCount;
  final String paymentMethod;
  final String orderTime;

  static bool isUrgentOrder(Map<String, dynamic> data, {String? title}) {
    final flag = (data['urgent_order'] ?? '').toString().trim().toLowerCase();
    if (flag == '1' || flag == 'true') return true;

    // Compatibility with notifications sent before the server started
    // marking urgent orders explicitly.
    final deepLink = (data['deep_link'] ?? '').toString().trim().toLowerCase();
    if (deepLink.contains('chat')) return false;
    if (deepLink != 'order' && deepLink != 'orders') return false;
    final text = (title ?? data['title_ar'] ?? data['title'] ?? '').toString();
    return text.contains('طلب جديد') ||
        text.contains('مسند إليك') ||
        text.contains('إسناد طلب') ||
        text.contains('جاهز للاستلام') ||
        text.contains('طلب مخصص') ||
        text.contains('طلب مقسم');
  }

  static UrgentOrderAlertData? tryParse(
    Map<String, dynamic> data, {
    String? title,
    String? body,
  }) {
    final resolvedTitle =
        (title ?? data['title_ar'] ?? data['title'] ?? '').toString().trim();
    if (!isUrgentOrder(data, title: resolvedTitle)) return null;
    final resolvedBody =
        (body ?? data['body_ar'] ?? data['body'] ?? '').toString().trim();
    var orderNumber =
        (data['order_number'] ?? '').toString().trim().replaceFirst('#', '');
    if (orderNumber.isEmpty) {
      final match = RegExp(r'#([A-Za-z0-9_-]+)').firstMatch(resolvedTitle);
      orderNumber = match?.group(1) ?? '';
    }
    String pick(List<String> keys) {
      for (final key in keys) {
        final value = (data[key] ?? '').toString().trim();
        if (value.isNotEmpty) return value;
      }
      return '';
    }

    // Fallbacks parsed from the notification body for payloads sent before
    // the server started carrying these fields explicitly.
    var itemsCount = pick(['items_count', 'item_count', 'items']);
    if (itemsCount.isEmpty) {
      itemsCount =
          RegExp(r'\((\d+)\s*صنف\)').firstMatch(resolvedBody)?.group(1) ?? '';
    }
    var paymentMethod =
        pick(['payment_method_ar', 'payment_method', 'payment']);
    if (paymentMethod.isEmpty) {
      paymentMethod = RegExp(r'الدفع:\s*([^·.]+)')
              .firstMatch(resolvedBody)
              ?.group(1)
              ?.trim() ??
          '';
    }
    return UrgentOrderAlertData(
      payload: Map<String, dynamic>.from(data),
      title: resolvedTitle.isEmpty ? 'طلب جديد في اطلبها' : resolvedTitle,
      body: resolvedBody,
      orderId: (data['order_id'] ?? '').toString().trim(),
      orderNumber: orderNumber,
      zoneName: pick(['zone_name', 'zone', 'area_name']),
      itemsCount: itemsCount,
      paymentMethod: paymentMethod,
      orderTime: pick(['order_time', 'created_at_time']),
    );
  }
}

class UrgentOrderAlert extends StatefulWidget {
  const UrgentOrderAlert({
    super.key,
    required this.data,
    required this.roleLabel,
    required this.onOpen,
    required this.onDismiss,
    this.soundEnabled = true,
    this.vibrationEnabled = true,
    this.timeout = const Duration(seconds: 60),
  });

  final UrgentOrderAlertData data;
  final String roleLabel;
  final VoidCallback onOpen;
  final VoidCallback onDismiss;
  final bool soundEnabled;
  final bool vibrationEnabled;
  final Duration timeout;

  @override
  State<UrgentOrderAlert> createState() => _UrgentOrderAlertState();
}

class _UrgentOrderAlertState extends State<UrgentOrderAlert> {
  Timer? _repeatTimer;
  Timer? _timeoutTimer;
  double _drag = 0;
  bool _opened = false;

  @override
  void initState() {
    super.initState();
    _alertOnce();
    _repeatTimer = Timer.periodic(const Duration(milliseconds: 2500), (_) {
      _alertOnce();
    });
    _timeoutTimer = Timer(widget.timeout, () {
      if (mounted && !_opened) widget.onDismiss();
    });
  }

  @override
  void dispose() {
    _repeatTimer?.cancel();
    _timeoutTimer?.cancel();
    super.dispose();
  }

  void _alertOnce() {
    if (widget.vibrationEnabled) {
      HapticFeedback.heavyImpact();
      Future<void>.delayed(const Duration(milliseconds: 220), () {
        if (mounted) HapticFeedback.heavyImpact();
      });
    }
    if (widget.soundEnabled) {
      SystemSound.play(SystemSoundType.alert);
    }
  }

  void _open() {
    if (_opened) return;
    _opened = true;
    _repeatTimer?.cancel();
    _timeoutTimer?.cancel();
    widget.onOpen();
  }

  @override
  Widget build(BuildContext context) {
    final now = TimeOfDay.now().format(context);
    return Positioned.fill(
      child: Material(
        color: Colors.black.withValues(alpha: 0.58),
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Container(
                constraints: const BoxConstraints(maxWidth: 520),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(28),
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x66000000),
                      blurRadius: 28,
                      offset: Offset(0, 14),
                    ),
                  ],
                ),
                clipBehavior: Clip.antiAlias,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      padding: const EdgeInsets.fromLTRB(18, 16, 10, 16),
                      decoration: const BoxDecoration(
                        gradient: LinearGradient(
                          colors: [Color(0xFF7F1517), Color(0xFFA92224)],
                        ),
                      ),
                      child: Row(
                        children: [
                          const CircleAvatar(
                            radius: 24,
                            backgroundColor: Color(0xFFFACC15),
                            child: Icon(
                              Icons.delivery_dining_rounded,
                              color: Color(0xFF7F1517),
                              size: 29,
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  'اطلبها',
                                  style: TextStyle(
                                    color: Colors.white,
                                    fontSize: 24,
                                    fontWeight: FontWeight.w900,
                                    height: 1.05,
                                  ),
                                ),
                                Text(
                                  widget.roleLabel,
                                  style: const TextStyle(
                                    color: Color(0xFFFDE68A),
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const Icon(
                            Icons.notifications_active_rounded,
                            color: Color(0xFFFACC15),
                            size: 30,
                          ),
                          IconButton(
                            tooltip: 'إغلاق التنبيه',
                            onPressed: widget.onDismiss,
                            icon: const Icon(Icons.close_rounded, color: Colors.white),
                          ),
                        ],
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 18, 20, 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            widget.data.title,
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              fontSize: 21,
                              fontWeight: FontWeight.w900,
                              color: Color(0xFF0F172A),
                            ),
                          ),
                          if (widget.data.body.isNotEmpty) ...[
                            const SizedBox(height: 10),
                            Text(
                              widget.data.body,
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                fontSize: 15,
                                height: 1.55,
                                color: Color(0xFF334155),
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                          const SizedBox(height: 16),
                          Row(
                            children: [
                              Expanded(
                                child: _DetailChip(
                                  icon: Icons.schedule_rounded,
                                  label: 'وقت الطلب',
                                  value: widget.data.orderTime.isEmpty
                                      ? now
                                      : widget.data.orderTime,
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: _DetailChip(
                                  icon: Icons.location_on_rounded,
                                  label: 'منطقة الطلب',
                                  value: widget.data.zoneName.isEmpty
                                      ? '—'
                                      : widget.data.zoneName,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: _DetailChip(
                                  icon: Icons.shopping_cart_rounded,
                                  label: 'عدد الأصناف',
                                  value: widget.data.itemsCount.isEmpty
                                      ? '—'
                                      : '${widget.data.itemsCount} أصناف',
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: _DetailChip(
                                  icon: Icons.account_balance_wallet_rounded,
                                  label: 'طريقة الدفع',
                                  value: widget.data.paymentMethod.isEmpty
                                      ? '—'
                                      : widget.data.paymentMethod,
                                ),
                              ),
                            ],
                          ),
                          if (widget.data.orderNumber.isNotEmpty) ...[
                            const SizedBox(height: 10),
                            Text(
                              'رقم الطلب: #${widget.data.orderNumber}',
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w900,
                                color: Color(0xFFA92224),
                              ),
                            ),
                          ],
                          const SizedBox(height: 12),
                          const Text(
                            'صوت مميز للطلبات الجديدة — السحب يفتح التفاصيل فقط ولا يقبل الطلب تلقائيًا.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 12,
                              color: Color(0xFF64748B),
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(18, 10, 18, 20),
                      child: LayoutBuilder(
                        builder: (context, constraints) {
                          const thumbSize = 58.0;
                          final maxDrag = (constraints.maxWidth - thumbSize)
                              .clamp(0.0, double.infinity)
                              .toDouble();
                          final progress =
                              maxDrag == 0 ? 0.0 : (_drag / maxDrag).clamp(0.0, 1.0);
                          return Semantics(
                            button: true,
                            label: 'اسحب لفتح الطلب',
                            onTap: _open,
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onHorizontalDragUpdate: (details) {
                                setState(() {
                                  _drag = (_drag + details.delta.dx)
                                      .clamp(0.0, maxDrag)
                                      .toDouble();
                                });
                              },
                              onHorizontalDragEnd: (_) {
                                if (progress >= 0.62) {
                                  _open();
                                } else {
                                  setState(() => _drag = 0);
                                }
                              },
                              onTap: _open,
                              child: Container(
                                height: 68,
                                decoration: BoxDecoration(
                                  gradient: const LinearGradient(
                                    colors: [Color(0xFFA92224), Color(0xFF7F1517)],
                                  ),
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Stack(
                                  alignment: Alignment.center,
                                  children: [
                                    const Text(
                                      'اسحب لفتح الطلب',
                                      style: TextStyle(
                                        color: Colors.white,
                                        fontSize: 19,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                    Positioned(
                                      left: 5 + _drag,
                                      child: Container(
                                        width: thumbSize,
                                        height: thumbSize,
                                        decoration: const BoxDecoration(
                                          color: Color(0xFFFACC15),
                                          shape: BoxShape.circle,
                                        ),
                                        child: const Icon(
                                          Icons.keyboard_double_arrow_right_rounded,
                                          color: Color(0xFF7F1517),
                                          size: 34,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DetailChip extends StatelessWidget {
  const _DetailChip({
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFBEB),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFFDE68A)),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(icon, size: 20, color: const Color(0xFFA92224)),
          const SizedBox(width: 7),
          Flexible(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(fontSize: 11, color: Color(0xFF64748B)),
                ),
                Text(
                  value,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w900,
                    color: Color(0xFF0F172A),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
