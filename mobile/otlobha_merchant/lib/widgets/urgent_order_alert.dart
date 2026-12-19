/// Data for the floating urgent-order window. The old in-app urgent
/// screen was removed; the overlay is the only urgent presentation.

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
