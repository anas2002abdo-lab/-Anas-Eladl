import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

class CaptainOrderDetailsBlock extends StatelessWidget {
  final Map<String, dynamic> order;
  final bool showHeaderNumberAndPrice;

  const CaptainOrderDetailsBlock({
    super.key,
    required this.order,
    this.showHeaderNumberAndPrice = true,
  });

  static ({double lat, double lng, String label})? parseCoords(dynamic latRaw, dynamic lngRaw) {
    final lat = latRaw is num ? latRaw.toDouble() : double.tryParse((latRaw ?? '').toString());
    final lng = lngRaw is num ? lngRaw.toDouble() : double.tryParse((lngRaw ?? '').toString());
    if (lat == null || lng == null || !lat.isFinite || !lng.isFinite || (lat == 0 && lng == 0)) {
      return null;
    }
    return (lat: lat, lng: lng, label: '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}');
  }

  static String resolveStoreNames(Map<String, dynamic> o) {
    final rawSections = (o['store_sections'] as List?) ?? [];
    if (rawSections.isNotEmpty) {
      final active = rawSections.where((s) => s is Map && s['prep_status'] != 'cancelled').toList();
      final pool = active.isNotEmpty ? active : rawSections;
      final names = <String>[];
      for (final s in pool) {
        if (s is Map) {
          final n = (s['merchant_name'] ?? '').toString().trim();
          if (n.isNotEmpty && !names.contains(n)) names.add(n);
        }
      }
      if (names.isNotEmpty) return names.join(' + ');
    }
    final fallback = (o['merchant_name'] ?? '').toString().trim();
    return fallback.isNotEmpty ? fallback : 'متجر اطلبها';
  }

  static List<Map<String, dynamic>> resolveAcceptedItems(Map<String, dynamic> o) {
    final rawSections = (o['store_sections'] as List?) ?? [];
    final acceptedItems = <Map<String, dynamic>>[];

    if (rawSections.isNotEmpty) {
      for (final sec in rawSections) {
        if (sec is! Map) continue;
        if (sec['prep_status'] == 'cancelled') continue;
        final secItems = (sec['items'] as List?) ?? [];
        for (final it in secItems) {
          if (it is Map && it['status'] != 'rejected') {
            acceptedItems.add(Map<String, dynamic>.from(it));
          }
        }
      }
    } else {
      final rawItems = (o['items'] as List?) ?? [];
      for (final it in rawItems) {
        if (it is Map && it['status'] != 'rejected') {
          acceptedItems.add(Map<String, dynamic>.from(it));
        }
      }
    }
    return acceptedItems;
  }

  static String resolveItemsSummary(Map<String, dynamic> o) {
    final acceptedItems = resolveAcceptedItems(o);

    if (acceptedItems.isNotEmpty) {
      final distinct = acceptedItems.length;
      int totalQty = 0;
      for (final it in acceptedItems) {
        final q = (it['quantity'] as num?)?.toInt() ?? int.tryParse((it['quantity'] ?? '1').toString()) ?? 1;
        totalQty += q < 1 ? 1 : q;
      }
      final noun = distinct == 1
          ? 'صنف'
          : distinct == 2
              ? 'صنفان'
              : distinct <= 10
                  ? 'أصناف'
                  : 'صنف';
      if (totalQty != distinct) {
        return '$distinct $noun ($totalQty قطعة)';
      }
      return '$distinct $noun';
    }

    if ((o['order_channel'] ?? '').toString() == 'prescription') {
      return 'روشتة طبية (1 طلب)';
    }

    final freeText = (o['free_order_text'] ?? '').toString().trim();
    if (freeText.isNotEmpty) {
      final lines = freeText.split(RegExp(r'\r?\n')).map((e) => e.trim()).where((e) => e.isNotEmpty).length;
      if (lines > 1) return '$lines بنود (طلب نصي)';
      return '1 صنف (طلب نصي)';
    }

    return '1 صنف';
  }

  Future<void> _openGoogleMaps(BuildContext context, dynamic latRaw, dynamic lngRaw) async {
    final coords = parseCoords(latRaw, lngRaw);
    if (coords == null) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('لا توجد إحداثيات مسجلة لعنوان التوصيل في هذا الطلب')),
        );
      }
      return;
    }
    final latStr = coords.lat.toStringAsFixed(6);
    final lngStr = coords.lng.toStringAsFixed(6);
    final webMapsUri = Uri.parse('https://www.google.com/maps/search/?api=1&query=$latStr,$lngStr');
    final geoUri = Uri.parse('geo:$latStr,$lngStr?q=$latStr,$lngStr');
    try {
      if (await launchUrl(webMapsUri, mode: LaunchMode.externalApplication)) return;
      if (await launchUrl(geoUri, mode: LaunchMode.externalApplication)) return;
    } catch (_) {
      try {
        if (await launchUrl(geoUri, mode: LaunchMode.externalApplication)) return;
      } catch (_) {}
    }
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('تعذر فتح خرائط جوجل على الإحداثيات: ${coords.label}')),
      );
    }
  }

  Future<void> _callCustomer(BuildContext context, String phone) async {
    final clean = phone.trim();
    if (clean.isEmpty) return;
    final telUri = Uri(scheme: 'tel', path: clean);
    try {
      final ok = await launchUrl(telUri);
      if (ok) return;
    } catch (_) {}
    await Clipboard.setData(ClipboardData(text: clean));
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('تم نسخ رقم هاتف العميل: $clean')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final orderNumber = (order['order_number'] ?? '').toString();
    final storeNames = resolveStoreNames(order);
    final zoneName = (order['zone_name'] ?? '').toString().trim();
    final landmark = (order['address_landmark'] ?? '').toString().trim();
    final addressText = zoneName.isNotEmpty && landmark.isNotEmpty && !landmark.contains(zoneName)
        ? '$zoneName — $landmark'
        : (landmark.isNotEmpty ? landmark : (zoneName.isNotEmpty ? zoneName : 'غير محدد'));
    final customerName = (order['customer_name'] ?? '').toString().trim();
    final customerPhone = (order['customer_phone'] ?? '').toString().trim();
    final totalAmount = order['total_amount'] ?? 0;
    final acceptedItems = resolveAcceptedItems(order);
    final itemsSummary = resolveItemsSummary(order);
    final coords = parseCoords(order['customer_lat'], order['customer_lng']);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (showHeaderNumberAndPrice) ...[
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Row(
                  children: [
                    const Icon(Icons.receipt_long_rounded, size: 16, color: Color(0xFFA92224)),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        'طلب #$orderNumber',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5, color: Color(0xFF0F172A)),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                decoration: BoxDecoration(
                  color: const Color(0xFFECFDF5),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0xFFA7F3D0)),
                ),
                child: Text(
                  '$totalAmount ج.م',
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: Color(0xFF047857)),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
        ],

        // Store Name
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Icon(Icons.storefront_rounded, size: 15, color: Color(0xFFEA580C)),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                'المحل: $storeNames',
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: Color(0xFF1E293B)),
              ),
            ),
          ],
        ),
        const SizedBox(height: 6),

        // Delivery Address + Google Maps Coordinates Button right beside it
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            color: const Color(0xFFF8FAFC),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: const Color(0xFFE2E8F0)),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              const Icon(Icons.location_on_outlined, size: 16, color: Color(0xFF0284C7)),
              const SizedBox(width: 5),
              Expanded(
                child: Text(
                  'التوصيل: $addressText',
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                ),
              ),
              const SizedBox(width: 6),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: coords != null ? const Color(0xFF059669) : Colors.grey.shade300,
                  foregroundColor: coords != null ? Colors.white : Colors.grey.shade700,
                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
                  minimumSize: const Size(0, 40),
                  tapTargetSize: MaterialTapTargetSize.padded,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
                onPressed: () => _openGoogleMaps(context, order['customer_lat'], order['customer_lng']),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.map_outlined, size: 14),
                        SizedBox(width: 4),
                        Text('الإحداثيات', style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold)),
                      ],
                    ),
                    Text(
                      coords?.label ?? 'غير متوفرة',
                      style: const TextStyle(fontSize: 9, fontWeight: FontWeight.w600),
                      textDirection: TextDirection.ltr,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 6),

        // Customer Phone + Price (if hidden from header) + Items Count
        Wrap(
          spacing: 8,
          runSpacing: 6,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            InkWell(
              onTap: customerPhone.isNotEmpty ? () => _callCustomer(context, customerPhone) : null,
              borderRadius: BorderRadius.circular(8),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
                decoration: BoxDecoration(
                  color: const Color(0xFFEFF6FF),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0xFFBFDBFE)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.phone_in_talk_rounded, size: 14, color: Color(0xFF1D4ED8)),
                    const SizedBox(width: 5),
                    Text(
                      customerPhone.isNotEmpty
                          ? (customerName.isNotEmpty ? '$customerName · $customerPhone' : customerPhone)
                          : (customerName.isNotEmpty ? customerName : 'هاتف غير مسجل'),
                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF1E40AF)),
                    ),
                  ],
                ),
              ),
            ),
            if (!showHeaderNumberAndPrice)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
                decoration: BoxDecoration(
                  color: const Color(0xFFECFDF5),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0xFFA7F3D0)),
                ),
                child: Text(
                  'السعر: $totalAmount ج.م',
                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: Color(0xFF047857)),
                ),
              ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
              decoration: BoxDecoration(
                color: const Color(0xFFFFF7ED),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xFFFED7AA)),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(Icons.inventory_2_outlined, size: 14, color: Color(0xFFC2410C)),
                  const SizedBox(width: 4),
                  Text(
                    itemsSummary,
                    style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Color(0xFF9A3412)),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (acceptedItems.isNotEmpty) ...[
          const SizedBox(height: 6),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            decoration: BoxDecoration(
              color: const Color(0xFFF8FAFC),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0xFFE2E8F0)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: acceptedItems.map((it) {
                final nameAr = (it['name_ar'] ?? '').toString().trim();
                final qty = it['quantity'] ?? 1;
                final rawAddons = it['addons'];
                final addons = rawAddons is List
                    ? rawAddons.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
                    : const <Map<String, dynamic>>[];
                return Padding(
                  padding: const EdgeInsets.only(bottom: 3),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '• $nameAr × $qty',
                        style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF1E293B),
                        ),
                      ),
                      if (addons.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(right: 10, top: 2),
                          child: Wrap(
                            spacing: 4,
                            runSpacing: 3,
                            children: addons.map((a) {
                              final label = (a['label'] ?? a['name_ar'] ?? '').toString().trim();
                              final p = a['price'] is num
                                  ? (a['price'] as num).toDouble()
                                  : (double.tryParse('${a['price'] ?? 0}') ?? 0.0);
                              final tag = p > 0
                                  ? '+${p == p.roundToDouble() ? p.toInt() : p} ج'
                                  : 'مجانًا';
                              return Container(
                                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                                decoration: BoxDecoration(
                                  color: p > 0 ? const Color(0xFFFFFBEB) : const Color(0xFFECFDF5),
                                  borderRadius: BorderRadius.circular(5),
                                  border: Border.all(
                                    color: p > 0 ? const Color(0xFFFDE68A) : const Color(0xFFA7F3D0),
                                  ),
                                ),
                                child: Text(
                                  '$label ($tag)',
                                  style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w800,
                                    color: p > 0 ? const Color(0xFF92400E) : const Color(0xFF047857),
                                  ),
                                ),
                              );
                            }).toList(),
                          ),
                        ),
                    ],
                  ),
                );
              }).toList(),
            ),
          ),
        ],
      ],
    );
  }
}
