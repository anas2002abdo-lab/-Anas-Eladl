import 'dart:async';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api_client.dart';
import '../core/cart_addons_helper.dart';
import '../widgets/cached_catalog_image.dart';

class CustomerOrderDetailsScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String orderId;
  final Map<String, dynamic>? initialOrder;
  final void Function(String orderId) onOpenOrderChat;
  final Future<void> Function(Map<String, dynamic> target)? onRateCaptain;
  final Map<String, dynamic>? existingRating;

  const CustomerOrderDetailsScreen({
    super.key,
    required this.api,
    required this.orderId,
    this.initialOrder,
    required this.onOpenOrderChat,
    this.onRateCaptain,
    this.existingRating,
  });

  @override
  State<CustomerOrderDetailsScreen> createState() =>
      _CustomerOrderDetailsScreenState();
}

class _CustomerOrderDetailsScreenState
    extends State<CustomerOrderDetailsScreen> {
  static const Color _bgPage = Color(0xFFF8FAFC);
  static const Color _crimson = Color(0xFFA92224);
  static const Color _crimsonSoft = Color(0xFFFEF2F2);
  static const Color _crimsonBorder = Color(0xFFFECACA);
  static const Color _emerald = Color(0xFF059669);
  static const Color _emeraldSoft = Color(0xFFECFDF5);
  static const Color _emeraldBorder = Color(0xFFA7F3D0);
  static const Color _inkDark = Color(0xFF0F172A);
  static const Color _inkMuted = Color(0xFF64748B);
  static const Color _borderSubtle = Color(0xFFE2E8F0);

  Map<String, dynamic>? _tracking;
  bool _loading = true;
  bool _refreshing = false;
  String? _error;
  Timer? _pollTimer;
  bool _quoteBusy = false;

  @override
  void initState() {
    super.initState();
    if (widget.initialOrder != null) {
      _tracking = {'order': widget.initialOrder};
      _loading = false;
    }
    _fetchDetails(silent: widget.initialOrder != null);
    _pollTimer = Timer.periodic(
      const Duration(seconds: 20),
      (_) => _fetchDetails(silent: true),
    );
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> _fetchDetails({bool silent = false}) async {
    if (!mounted) return;
    setState(() {
      if (silent) {
        _refreshing = true;
      } else {
        _loading = true;
      }
      _error = null;
    });
    try {
      final res = await widget.api.getOrderTracking(widget.orderId);
      if (!mounted) return;
      setState(() {
        _tracking = res;
        _loading = false;
        _refreshing = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
        _refreshing = false;
      });
    }
  }

  Future<void> _decideQuote(String decision) async {
    if (_quoteBusy) return;
    setState(() => _quoteBusy = true);
    try {
      await widget.api.decideOrderQuote(widget.orderId, decision);
      await _fetchDetails(silent: true);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              decision == 'approve'
                  ? 'وافقت على التسعيرة، الصيدلية هتجهز طلبك'
                  : 'رفضت التسعيرة واتقفل طلب الروشتة',
            ),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _quoteBusy = false);
    }
  }

  Future<void> _dialPhone(String phone) async {
    final clean = phone.trim();
    if (clean.isEmpty) return;
    final uri = Uri(scheme: 'tel', path: clean);
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri);
    }
  }

  double _toNum(dynamic v) {
    if (v is num) return v.toDouble();
    return double.tryParse(v?.toString() ?? '') ?? 0.0;
  }

  String _formatMoney(dynamic v) {
    return _toNum(v).toStringAsFixed(2);
  }

  int _resolveStepIndex(Map<String, dynamic> order) {
    final st = (order['status'] ?? '').toString().toLowerCase();
    if (st == 'cancelled') return -1;
    if (st == 'delivered') return 4;
    if (st == 'on_the_way') return 3;
    if (st == 'picked_up') return 2;
    if (st == 'ready_for_pickup') {
      final sections = (order['store_sections'] as List?) ?? [];
      final picked = sections.any((s) =>
          s is Map &&
          s['captain_picked_up_at'] != null &&
          s['captain_picked_up_at'].toString().isNotEmpty);
      return picked ? 2 : 1;
    }
    return 0;
  }

  _StatusBadgeStyle _statusBadge(String status) {
    switch (status.toLowerCase()) {
      case 'delivered':
        return const _StatusBadgeStyle(
          label: 'تم التوصيل',
          bg: _emeraldSoft,
          border: _emeraldBorder,
          fg: _emerald,
        );
      case 'on_the_way':
        return const _StatusBadgeStyle(
          label: 'جاري التوصيل',
          bg: _crimsonSoft,
          border: _crimsonBorder,
          fg: _crimson,
        );
      case 'picked_up':
        return const _StatusBadgeStyle(
          label: 'مع الطيار',
          bg: _crimsonSoft,
          border: _crimsonBorder,
          fg: _crimson,
        );
      case 'ready_for_pickup':
        return const _StatusBadgeStyle(
          label: 'جاهز للاستلام',
          bg: Color(0xFFFFFBEB),
          border: Color(0xFFFDE68A),
          fg: Color(0xFFB45309),
        );
      case 'cancelled':
        return const _StatusBadgeStyle(
          label: 'ملغى',
          bg: Color(0xFFFFF1F2),
          border: Color(0xFFFECDD3),
          fg: Color(0xFFBE123C),
        );
      case 'awaiting_quote_approval':
        return const _StatusBadgeStyle(
          label: 'بانتظار موافقتك على التسعيرة',
          bg: Color(0xFFFFFBEB),
          border: Color(0xFFFDE68A),
          fg: Color(0xFFB45309),
        );
      case 'awaiting_quote':
        return const _StatusBadgeStyle(
          label: 'بانتظار التسعير',
          bg: Color(0xFFFFFBEB),
          border: Color(0xFFFDE68A),
          fg: Color(0xFFB45309),
        );
      default:
        return const _StatusBadgeStyle(
          label: 'في التجهيز',
          bg: _crimsonSoft,
          border: _crimsonBorder,
          fg: _crimson,
        );
    }
  }

  String _vehicleLabel(dynamic type, dynamic model) {
    final rawType = (type ?? '').toString().trim().toLowerCase();
    final rawModel = (model ?? '').toString().trim();
    const map = {
      'moto': 'موتوسيكل',
      'motorcycle': 'موتوسيكل',
      'bike': 'دراجة',
      'bicycle': 'دراجة',
      'scooter': 'سكوتر',
      'toktok': 'توكتوك',
      'tuktuk': 'توكتوك',
      'car': 'سيارة',
      'van': 'فان',
    };
    if (map.containsKey(rawType)) return map[rawType]!;
    if (rawModel.isNotEmpty) return rawModel;
    return 'موتوسيكل';
  }

  _PaymentMeta _paymentMeta(dynamic method) {
    final raw = (method ?? 'cash').toString().trim().toLowerCase();
    if (raw == 'card' || raw == 'visa' || raw == 'mastercard' || raw == 'bank_card') {
      return const _PaymentMeta('بطاقة بنكية', Icons.credit_card_rounded);
    }
    if (raw == 'vodafone_cash') {
      return const _PaymentMeta('فودافون كاش', Icons.account_balance_wallet_rounded);
    }
    if (raw == 'instapay') {
      return const _PaymentMeta('إنستا باي', Icons.account_balance_wallet_rounded);
    }
    if (raw == 'wallet') {
      return const _PaymentMeta('محفظة إلكترونية', Icons.account_balance_wallet_rounded);
    }
    if (raw == 'credit' || raw == 'deferred') {
      return const _PaymentMeta('آجل', Icons.account_balance_wallet_rounded);
    }
    return const _PaymentMeta('نقدًا عند الاستلام', Icons.payments_outlined);
  }

  List<_OrderLineItem> _extractItems(Map<String, dynamic> order) {
    final result = <_OrderLineItem>[];
    final sections = (order['store_sections'] as List?) ?? [];
    if (sections.isNotEmpty) {
      for (final rawSec in sections) {
        if (rawSec is! Map) continue;
        final sec = Map<String, dynamic>.from(rawSec);
        final secName = (sec['merchant_name'] ?? '').toString().trim();
        final secItems = (sec['items'] as List?) ?? [];
        for (final rawIt in secItems) {
          if (rawIt is! Map) continue;
          final it = Map<String, dynamic>.from(rawIt);
          final qty = _toNum(it['quantity'] ?? 1).round().clamp(1, 999).toInt();
          final unit = _toNum(it['unit_price']);
          final total = it['total_price'] != null ? _toNum(it['total_price']) : qty * unit;
          result.add(_OrderLineItem(
            name: (it['name_ar'] ?? 'صنف').toString(),
            storeName: sections.length > 1 && secName.isNotEmpty ? secName : null,
            addonsText: formatSelectedAddonsSummary(normalizeProductAddonsList(it['addons'])),
            quantity: qty,
            unitPrice: unit,
            lineTotal: total,
            rejected: (it['status'] ?? '').toString() == 'rejected',
            rejectionReason: it['rejection_reason']?.toString(),
            imageUrl: (it['image_url'] ?? '').toString(),
          ));
        }
      }
      if (result.isNotEmpty) return result;
    }

    final items = (order['items'] as List?) ?? [];
    for (final rawIt in items) {
      if (rawIt is! Map) continue;
      final it = Map<String, dynamic>.from(rawIt);
      final qty = _toNum(it['quantity'] ?? 1).round().clamp(1, 999).toInt();
      final unit = _toNum(it['unit_price']);
      final total = it['total_price'] != null ? _toNum(it['total_price']) : qty * unit;
      result.add(_OrderLineItem(
        name: (it['name_ar'] ?? 'صنف').toString(),
        storeName: null,
        addonsText: formatSelectedAddonsSummary(normalizeProductAddonsList(it['addons'])),
        quantity: qty,
        unitPrice: unit,
        lineTotal: total,
        rejected: (it['status'] ?? '').toString() == 'rejected',
        rejectionReason: it['rejection_reason']?.toString(),
        imageUrl: (it['image_url'] ?? '').toString(),
      ));
    }
    return result;
  }

  Widget _itemThumb(String rawUrl) {
    final resolved = OtlobhaCustomerApi.resolveMediaUrl(rawUrl);
    Widget fallback() => Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(
            color: const Color(0xFFF1F5F9),
            borderRadius: BorderRadius.circular(10),
          ),
          child: const Icon(Icons.shopping_bag_outlined, size: 20, color: Color(0xFF94A3B8)),
        );
    if (resolved.isEmpty) return fallback();
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: CachedCatalogImage(
        resolved,
        width: 44,
        height: 44,
        fit: BoxFit.cover,
        cacheWidth: 120,
        errorBuilder: (_, __, ___) => fallback(),
      ),
    );
  }

  Widget _buildCard({required Widget child, EdgeInsets padding = const EdgeInsets.all(16)}) {
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: _borderSubtle),
        boxShadow: const [
          BoxShadow(
            color: Color(0x0A0F172A),
            blurRadius: 12,
            offset: Offset(0, 3),
          ),
        ],
      ),
      padding: padding,
      child: child,
    );
  }

  @override
  Widget build(BuildContext context) {
    final orderMap = (_tracking?['order'] is Map)
        ? Map<String, dynamic>.from(_tracking!['order'] as Map)
        : (widget.initialOrder != null
            ? Map<String, dynamic>.from(widget.initialOrder!)
            : null);

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _bgPage,
        appBar: PreferredSize(
          preferredSize: const Size.fromHeight(64),
          child: Container(
            decoration: const BoxDecoration(
              color: Colors.white,
              border: Border(bottom: BorderSide(color: _borderSubtle)),
            ),
            child: SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Material(
                      color: const Color(0xFFF1F5F9),
                      shape: const CircleBorder(),
                      child: InkWell(
                        customBorder: const CircleBorder(),
                        onTap: () => Navigator.of(context).pop(),
                        child: const SizedBox(
                          width: 40,
                          height: 40,
                          child: Icon(
                            Icons.chevron_left_rounded,
                            color: _inkDark,
                            size: 26,
                          ),
                        ),
                      ),
                    ),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(10),
                      child: Image.asset(
                        'assets/images/otlobha_logo.jpg',
                        height: 44,
                        fit: BoxFit.contain,
                        errorBuilder: (_, __, ___) => const Text(
                          'اطلبها',
                          style: TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w900,
                            color: _crimson,
                          ),
                        ),
                      ),
                    ),
                    Material(
                      color: const Color(0xFFF1F5F9),
                      shape: const CircleBorder(),
                      child: InkWell(
                        customBorder: const CircleBorder(),
                        onTap: _refreshing ? null : () => _fetchDetails(silent: true),
                        child: SizedBox(
                          width: 40,
                          height: 40,
                          child: _refreshing
                              ? const Padding(
                                  padding: EdgeInsets.all(10),
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2.2,
                                    color: _crimson,
                                  ),
                                )
                              : const Icon(
                                  Icons.refresh_rounded,
                                  color: _inkDark,
                                  size: 20,
                                ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
        body: _loading && orderMap == null
            ? const Center(
                child: CircularProgressIndicator(color: _crimson),
              )
            : orderMap == null
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.error_outline_rounded,
                              color: _crimson, size: 44),
                          const SizedBox(height: 12),
                          Text(
                            _error ?? 'تعذر تحميل تفاصيل هذا الطلب',
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              fontWeight: FontWeight.bold,
                              color: _inkDark,
                            ),
                          ),
                          const SizedBox(height: 14),
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: _crimson,
                              foregroundColor: Colors.white,
                            ),
                            onPressed: () => _fetchDetails(silent: false),
                            child: const Text('إعادة المحاولة'),
                          ),
                        ],
                      ),
                    ),
                  )
                : RefreshIndicator(
                    color: _crimson,
                    onRefresh: () => _fetchDetails(silent: true),
                    child: _buildBody(orderMap),
                  ),
      ),
    );
  }

  Widget _buildBody(Map<String, dynamic> order) {
    final captainInfo = (_tracking?['captain_info'] is Map)
        ? Map<String, dynamic>.from(_tracking!['captain_info'] as Map)
        : null;
    final merchantInfo = (_tracking?['merchant_info'] is Map)
        ? Map<String, dynamic>.from(_tracking!['merchant_info'] as Map)
        : null;
    final etaSummary = (_tracking?['eta_summary'] is Map)
        ? Map<String, dynamic>.from(_tracking!['eta_summary'] as Map)
        : null;

    final statusStr = (order['status'] ?? 'pending_merchant').toString();
    final isCancelled = statusStr == 'cancelled';
    final isDelivered = statusStr == 'delivered';
    final stepIndex = _resolveStepIndex(order);
    final badge = _statusBadge(statusStr);
    final activeColor = isDelivered ? _emerald : _crimson;
    final activeRingColor =
        isDelivered ? const Color(0xFFD1FAE5) : const Color(0xFFFEE2E2);

    final orderNumRaw = (order['order_number'] ?? order['id'] ?? '').toString();
    final displayOrderNum =
        orderNumRaw.startsWith('#') ? orderNumRaw.substring(1) : orderNumRaw;

    final captainName =
        (captainInfo?['full_name'] ?? order['captain_name'] ?? '').toString().trim();
    final captainPhone = (captainInfo?['phone'] ?? '').toString().trim();
    final captainRatingRaw = captainInfo?['rating_avg'];
    final double? captainRating =
        captainRatingRaw != null ? _toNum(captainRatingRaw) : null;
    final vehicleLabel = _vehicleLabel(
      captainInfo?['vehicle_type'],
      captainInfo?['vehicle_model'],
    );
    final plateNumber = (captainInfo?['plate_number'] ?? '').toString().trim();

    final etaRaw = etaSummary?['eta_min'];
    final int? etaMin =
        etaRaw != null ? _toNum(etaRaw).round().clamp(1, 300).toInt() : null;

    final items = _extractItems(order);
    final subtotal = _toNum(order['subtotal']);
    final deliveryFee = _toNum(order['delivery_fee']);
    final serviceFee = _toNum(order['service_fee']);
    final discount = _toNum(order['discount_amount']);
    final total = order['total_amount'] != null
        ? _toNum(order['total_amount'])
        : (subtotal + deliveryFee + serviceFee - discount);
    final payment = _paymentMeta(order['payment_method']);

    final sections = (order['store_sections'] as List?) ?? [];
    final activeSections = sections
        .whereType<Map>()
        .where((s) => (s['prep_status'] ?? '') != 'cancelled')
        .toList();
    final isMultiStore = activeSections.length > 1;
    final headerStoreName = isMultiStore
        ? '${activeSections.length} متاجر'
        : ((merchantInfo?['name'] ?? order['merchant_name'] ?? 'متجر اطلبها')
            .toString()
            .trim());

    final customerAddrLines = <String>[
      (order['address_landmark'] ?? order['customer_landmark'] ?? '')
          .toString()
          .trim(),
      (order['zone_name'] ?? order['customer_zone'] ?? '').toString().trim(),
    ].where((s) => s.isNotEmpty).toSet().toList();

    final merchantAddrLines = isMultiStore
        ? activeSections
            .map((s) => (s['merchant_name'] ?? '').toString().trim())
            .where((s) => s.isNotEmpty)
            .toList()
        : <String>[
            (merchantInfo?['name'] ?? order['merchant_name'] ?? '').toString().trim(),
            (merchantInfo?['full_address'] ?? merchantInfo?['zone_name'] ?? '')
                .toString()
                .trim(),
          ].where((s) => s.isNotEmpty).toSet().toList();

    final supportPhone = (_tracking?['support_phone'] ?? '01012345678')
        .toString()
        .trim();

    final steps = const [
      _StepNode('في التجهيز', Icons.storefront_rounded),
      _StepNode('جاهز', Icons.restaurant_rounded),
      _StepNode('مع الطيار', Icons.inventory_2_rounded),
      _StepNode('في الطريق إليك', Icons.two_wheeler_rounded),
      _StepNode('تم التوصيل', Icons.check_rounded),
    ];

    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 28),
      children: [
        if (_error != null) ...[
          Container(
            margin: const EdgeInsets.only(bottom: 12),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF1F2),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xFFFECDD3)),
            ),
            child: Text(
              _error!,
              style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: Color(0xFFBE123C),
              ),
            ),
          ),
        ],

        if (statusStr == 'awaiting_quote_approval') ...[
          _buildCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  'تسعيرة الصيدلية وصلت',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: _inkDark),
                ),
                const SizedBox(height: 6),
                Text(
                  'قيمة الروشتة ${_formatMoney(subtotal)} ج.م + رسوم توصيل ${_formatMoney(deliveryFee)} ج.م = الإجمالي ${_formatMoney(total)} ج.م',
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: _inkMuted),
                ),
                const SizedBox(height: 6),
                const Text(
                  'وافق عشان الصيدلية تجهز طلبك، أو ارفض لو السعر مش مناسبك. وتقدر تسأل الصيدلية في الشات قبل ما تقرر.',
                  style: TextStyle(fontSize: 12.5, color: _inkMuted),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: SizedBox(
                        height: 46,
                        child: ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: _crimson,
                            foregroundColor: Colors.white,
                            elevation: 0,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                          ),
                          onPressed: _quoteBusy ? null : () => _decideQuote('approve'),
                          child: Text(
                            _quoteBusy ? 'جاري التأكيد…' : 'موافق على التسعيرة',
                            style: const TextStyle(fontWeight: FontWeight.w900),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: SizedBox(
                        height: 46,
                        child: OutlinedButton(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: const Color(0xFFBE123C),
                            side: const BorderSide(color: Color(0xFFFDA4AF)),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                          ),
                          onPressed: _quoteBusy ? null : () => _decideQuote('reject'),
                          child: const Text('رفض التسعيرة', style: TextStyle(fontWeight: FontWeight.w900)),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                SizedBox(
                  height: 44,
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _inkDark,
                      side: const BorderSide(color: _borderSubtle),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                    onPressed: () => widget.onOpenOrderChat(order['id'].toString()),
                    icon: const Icon(Icons.chat_bubble_rounded, size: 17),
                    label: const Text('شات الصيدلية', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
        ],

        // 1. Order Number, Status & 5-Step Progress Tracker
        _buildCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Flexible(
                    child: Text(
                      'طلب رقم #$displayOrderNum',
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w900,
                        color: _inkDark,
                      ),
                    ),
                  ),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
                    decoration: BoxDecoration(
                      color: badge.bg,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: badge.border),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 8,
                          height: 8,
                          decoration: BoxDecoration(
                            color: badge.fg,
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          badge.label,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                            color: badge.fg,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 18),
              if (isCancelled)
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFF1F2),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: const Color(0xFFFECDD3)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'تم إلغاء هذا الطلب',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w900,
                          color: Color(0xFF9F1239),
                        ),
                      ),
                      if ((order['rejection_reason'] ?? '')
                          .toString()
                          .trim()
                          .isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Text(
                          'السبب: ${order['rejection_reason']}',
                          style: const TextStyle(
                            fontSize: 12,
                            color: Color(0xFF881337),
                          ),
                        ),
                      ],
                    ],
                  ),
                )
              else
                _buildFiveStepTracker(
                  steps: steps,
                  activeIndex: stepIndex,
                  activeColor: activeColor,
                  activeRingColor: activeRingColor,
                ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // 2. ETA + Captain Info + Chat/Call Buttons
        _buildCard(
          child: Column(
            children: [
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    // Right side (RTL start): ETA
                    Expanded(
                      flex: 5,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          const Text(
                            'الوقت المتوقع للوصول',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              color: _inkMuted,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              const Icon(Icons.timer_outlined,
                                  color: _crimson, size: 20),
                              const SizedBox(width: 5),
                              Flexible(
                                child: Text(
                                  isCancelled
                                      ? 'ملغى'
                                      : isDelivered
                                          ? 'تم التوصيل'
                                          : etaMin != null
                                              ? '$etaMin دقيقة'
                                              : 'جاري الحساب',
                                  style: const TextStyle(
                                    fontSize: 16,
                                    fontWeight: FontWeight.w900,
                                    color: _inkDark,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    Container(
                      width: 1,
                      margin: const EdgeInsets.symmetric(horizontal: 10),
                      color: _borderSubtle,
                    ),
                    // Left side (RTL end): Captain details + Avatar
                    Expanded(
                      flex: 7,
                      child: captainName.isNotEmpty
                          ? Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    children: [
                                      Text(
                                        captainName,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w900,
                                          color: _inkDark,
                                        ),
                                      ),
                                      if (captainRating != null) ...[
                                        const SizedBox(height: 2),
                                        Row(
                                          children: [
                                            const Icon(Icons.star_rounded,
                                                color: Color(0xFFF59E0B),
                                                size: 15),
                                            const SizedBox(width: 3),
                                            Text(
                                              'تقييم ${captainRating.toStringAsFixed(1)}',
                                              style: const TextStyle(
                                                fontSize: 11.5,
                                                fontWeight: FontWeight.w700,
                                                color: Color(0xFF475569),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ],
                                      const SizedBox(height: 2),
                                      Text(
                                        plateNumber.isNotEmpty
                                            ? '$vehicleLabel - رقم المركبة: $plateNumber'
                                            : vehicleLabel,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.w600,
                                          color: _inkMuted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Container(
                                  width: 52,
                                  height: 52,
                                  decoration: BoxDecoration(
                                    color: _crimsonSoft,
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                        color: _crimsonBorder, width: 2),
                                  ),
                                  child: const Icon(
                                    Icons.person_rounded,
                                    color: _crimson,
                                    size: 28,
                                  ),
                                ),
                              ],
                            )
                          : Row(
                              children: [
                                Container(
                                  width: 42,
                                  height: 42,
                                  decoration: BoxDecoration(
                                    color: const Color(0xFFF1F5F9),
                                    shape: BoxShape.circle,
                                    border: Border.all(color: _borderSubtle),
                                  ),
                                  child: const Icon(
                                    Icons.two_wheeler_rounded,
                                    color: _inkMuted,
                                    size: 20,
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      const Text(
                                        'مندوب التوصيل',
                                        style: TextStyle(
                                          fontSize: 12.5,
                                          fontWeight: FontWeight.w800,
                                          color: _inkDark,
                                        ),
                                      ),
                                      Text(
                                        isCancelled
                                            ? 'لم يتم تعيين طيار'
                                            : 'جاري تعيين أقرب طيار...',
                                        style: const TextStyle(
                                          fontSize: 11,
                                          color: _inkMuted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: SizedBox(
                      height: 44,
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: _crimson,
                          foregroundColor: Colors.white,
                          elevation: 0,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        onPressed: () =>
                            widget.onOpenOrderChat(order['id'].toString()),
                        icon: const Icon(Icons.chat_bubble_rounded, size: 17),
                        label: const Text(
                          'محادثة',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: SizedBox(
                      height: 44,
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          backgroundColor: const Color(0xFFF1F5F9),
                          foregroundColor:
                              captainPhone.isNotEmpty ? _inkDark : _inkMuted,
                          side: const BorderSide(color: _borderSubtle),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        onPressed: captainPhone.isNotEmpty
                            ? () => _dialPhone(captainPhone)
                            : null,
                        icon: Icon(
                          Icons.phone_in_talk_rounded,
                          size: 17,
                          color: captainPhone.isNotEmpty ? _crimson : _inkMuted,
                        ),
                        label: const Text(
                          'اتصال',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              if (isDelivered &&
                  order['captain_id'] != null &&
                  widget.onRateCaptain != null) ...[
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 10),
                  child: Divider(height: 1, color: Color(0xFFF1F5F9)),
                ),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'تقييم تجربة التوصيل',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: Color(0xFF475569),
                      ),
                    ),
                    if (widget.existingRating != null)
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFBEB),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: const Color(0xFFFDE68A)),
                        ),
                        child: Text(
                          '★ ${widget.existingRating!['rating']}/5',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w800,
                            color: Color(0xFFB45309),
                          ),
                        ),
                      )
                    else
                      ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFFD97706),
                          foregroundColor: Colors.white,
                          elevation: 0,
                          padding: const EdgeInsets.symmetric(
                              horizontal: 12, vertical: 6),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                          ),
                        ),
                        onPressed: () => widget.onRateCaptain!({
                          'captain_id': order['captain_id'],
                          'captain_name': order['captain_name'] ?? 'الطيار',
                          'ref_type': 'order',
                          'ref_id': order['id'],
                          'ref_number': order['order_number'],
                          'final_amount': order['total_amount'],
                        }),
                        icon: const Icon(Icons.star_rounded, size: 15),
                        label: const Text(
                          'تقييم الطيار',
                          style: TextStyle(
                              fontSize: 11.5, fontWeight: FontWeight.w800),
                        ),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),

        // 3. Order Details + 4-Column Items + Financial Summary
        _buildCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Row(
                    children: [
                      Icon(Icons.shopping_bag_rounded,
                          color: _crimson, size: 20),
                      SizedBox(width: 7),
                      Text(
                        'تفاصيل الطلب',
                        style: TextStyle(
                          fontSize: 15.5,
                          fontWeight: FontWeight.w900,
                          color: _inkDark,
                        ),
                      ),
                    ],
                  ),
                  Flexible(
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.storefront_rounded,
                            color: _crimson, size: 17),
                        const SizedBox(width: 5),
                        Flexible(
                          child: Text(
                            headerStoreName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: _inkDark,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 11),
                child: Divider(height: 1, color: Color(0xFFF1F5F9)),
              ),
              if (items.isNotEmpty) ...[
                const Padding(
                  padding: EdgeInsets.only(bottom: 6),
                  child: Row(
                    children: [
                      const SizedBox(width: 52),
                      Expanded(
                        flex: 5,
                        child: Text(
                          'الصنف',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: _inkMuted,
                          ),
                        ),
                      ),
                      Expanded(
                        flex: 1,
                        child: Text(
                          'العدد',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: _inkMuted,
                          ),
                        ),
                      ),
                      Expanded(
                        flex: 3,
                        child: Text(
                          'السعر',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: _inkMuted,
                          ),
                        ),
                      ),
                      Expanded(
                        flex: 3,
                        child: Text(
                          'الإجمالي',
                          textAlign: TextAlign.left,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: _inkMuted,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                ...items.asMap().entries.map((entry) {
                  final idx = entry.key;
                  final it = entry.value;
                  return Container(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    decoration: BoxDecoration(
                      border: idx > 0
                          ? const Border(
                              top: BorderSide(color: Color(0xFFF1F5F9)))
                          : null,
                    ),
                    child: Opacity(
                      opacity: it.rejected ? 0.6 : 1.0,
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _itemThumb(it.imageUrl),
                          const SizedBox(width: 8),
                          Expanded(
                            flex: 5,
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  it.name,
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                    color: it.rejected
                                        ? const Color(0xFFBE123C)
                                        : _inkDark,
                                    decoration: it.rejected
                                        ? TextDecoration.lineThrough
                                        : TextDecoration.none,
                                  ),
                                ),
                                if (it.storeName != null)
                                  Text(
                                    it.storeName!,
                                    style: const TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w700,
                                      color: _crimson,
                                    ),
                                  ),
                                if (it.addonsText.isNotEmpty)
                                  Text(
                                    it.addonsText,
                                    style: const TextStyle(
                                      fontSize: 10.5,
                                      color: _inkMuted,
                                    ),
                                  ),
                                if (it.rejected)
                                  Text(
                                    'مرفوض: ${it.rejectionReason ?? 'غير متوفر'}',
                                    style: const TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w700,
                                      color: Color(0xFFBE123C),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          Expanded(
                            flex: 1,
                            child: Text(
                              '${it.quantity}',
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: Color(0xFF334155),
                              ),
                            ),
                          ),
                          Expanded(
                            flex: 3,
                            child: Text(
                              '${_formatMoney(it.unitPrice)} ج.م',
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFF475569),
                              ),
                            ),
                          ),
                          Expanded(
                            flex: 3,
                            child: Text(
                              '${_formatMoney(it.lineTotal)} ج.م',
                              textAlign: TextAlign.left,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w800,
                                color: _inkDark,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                }),
              ] else ...[
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: _bgPage,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: _borderSubtle),
                  ),
                  child: Text(
                    (order['free_order_text'] ?? '').toString().trim().isNotEmpty
                        ? order['free_order_text'].toString()
                        : 'طلب مخصص / روشتة',
                    style: const TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF334155),
                    ),
                  ),
                ),
              ],
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 11),
                child: Divider(height: 1, color: Color(0xFFF1F5F9)),
              ),
              _buildSummaryRow('مجموع الأصناف', '${_formatMoney(subtotal)} ج.م'),
              const SizedBox(height: 7),
              _buildSummaryRow(
                  'رسوم التوصيل', '${_formatMoney(deliveryFee)} ج.م'),
              if (serviceFee > 0) ...[
                const SizedBox(height: 7),
                _buildSummaryRow(
                    'رسوم الخدمة', '${_formatMoney(serviceFee)} ج.م'),
              ],
              if (discount > 0) ...[
                const SizedBox(height: 7),
                _buildSummaryRow(
                  'الخصم',
                  '-${_formatMoney(discount)} ج.م',
                  valueColor: _emerald,
                  labelColor: _emerald,
                ),
              ],
              const SizedBox(height: 10),
              // Highlighted Grand Total Strip — Otlobha Crimson Theme
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                decoration: BoxDecoration(
                  color: _crimsonSoft,
                  borderRadius: BorderRadius.circular(15),
                  border: Border.all(color: _crimsonBorder),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'الإجمالي الكلي',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w900,
                        color: _crimson,
                      ),
                    ),
                    Text(
                      '${_formatMoney(total)} ج.م',
                      style: const TextStyle(
                        fontSize: 17.5,
                        fontWeight: FontWeight.w900,
                        color: _crimson,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 11),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'طريقة الدفع',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: _inkMuted,
                    ),
                  ),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(payment.icon, color: _crimson, size: 17),
                      const SizedBox(width: 6),
                      Text(
                        payment.label,
                        style: const TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w800,
                          color: _inkDark,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // 4. Two Side-by-Side Address Cards
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: _buildCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.location_on_rounded,
                              color: _crimson, size: 17),
                          SizedBox(width: 5),
                          Text(
                            'عنوان العميل',
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w900,
                              color: _inkDark,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      if (customerAddrLines.isEmpty)
                        const Text(
                          'غير محدد',
                          style: TextStyle(fontSize: 11.5, color: _inkMuted),
                        )
                      else
                        ...customerAddrLines.map(
                          (line) => Padding(
                            padding: const EdgeInsets.only(bottom: 2),
                            child: Text(
                              line,
                              style: const TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFF475569),
                                height: 1.4,
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _buildCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.storefront_rounded,
                              color: _crimson, size: 17),
                          SizedBox(width: 5),
                          Text(
                            'عنوان المتجر',
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w900,
                              color: _inkDark,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      if (merchantAddrLines.isEmpty)
                        Text(
                          headerStoreName,
                          style: const TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: Color(0xFF475569),
                          ),
                        )
                      else
                        ...merchantAddrLines.map(
                          (line) => Padding(
                            padding: const EdgeInsets.only(bottom: 2),
                            child: Text(
                              line,
                              style: const TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: Color(0xFF475569),
                                height: 1.4,
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // 5. Customer Support Footer Card
        InkWell(
          borderRadius: BorderRadius.circular(22),
          onTap: () => _dialPhone(supportPhone),
          child: _buildCard(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            child: Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: _crimsonSoft,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: _crimsonBorder),
                  ),
                  child: const Icon(
                    Icons.headset_mic_rounded,
                    color: _crimson,
                    size: 22,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'هل تحتاج إلى مساعدة؟',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w800,
                          color: _inkDark,
                        ),
                      ),
                      const SizedBox(height: 2),
                      RichText(
                        text: TextSpan(
                          style: const TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF475569),
                          ),
                          children: [
                            const TextSpan(text: 'خدمة عملاء اطلبها: '),
                            TextSpan(
                              text: supportPhone,
                              style: const TextStyle(
                                color: _crimson,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                Container(
                  width: 36,
                  height: 36,
                  decoration: const BoxDecoration(
                    color: _crimsonSoft,
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.phone_rounded,
                      color: _crimson, size: 18),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildFiveStepTracker({
    required List<_StepNode> steps,
    required int activeIndex,
    required Color activeColor,
    required Color activeRingColor,
  }) {
    final double progressRatio = activeIndex <= 0
        ? 0.0
        : (activeIndex / (steps.length - 1)).clamp(0.0, 1.0).toDouble();
    return LayoutBuilder(
      builder: (context, constraints) {
        final totalWidth = constraints.maxWidth;
        final edgeInset = totalWidth / (steps.length * 2);
        final double trackWidth =
            (totalWidth - edgeInset * 2).clamp(0.0, totalWidth).toDouble();
        return Stack(
          alignment: Alignment.topCenter,
          children: [
            Positioned(
              top: 19,
              right: edgeInset,
              left: edgeInset,
              child: Container(
                height: 3,
                decoration: BoxDecoration(
                  color: _borderSubtle,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            ),
            Positioned(
              top: 19,
              right: edgeInset,
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 350),
                height: 3,
                width: trackWidth * progressRatio,
                decoration: BoxDecoration(
                  color: activeColor,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: List.generate(steps.length, (idx) {
                final st = steps[idx];
                final completed = idx <= activeIndex;
                final isCurrent = idx == activeIndex;
                return Expanded(
                  child: Column(
                    children: [
                      Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: completed
                              ? activeColor
                              : const Color(0xFFF1F5F9),
                          shape: BoxShape.circle,
                          border: completed
                              ? null
                              : Border.all(color: _borderSubtle),
                          boxShadow: isCurrent
                              ? [
                                  BoxShadow(
                                    color: activeRingColor,
                                    blurRadius: 0,
                                    spreadRadius: 4,
                                  ),
                                ]
                              : null,
                        ),
                        child: Icon(
                          st.icon,
                          size: 19,
                          color: completed
                              ? Colors.white
                              : const Color(0xFF94A3B8),
                        ),
                      ),
                      const SizedBox(height: 7),
                      Text(
                        st.label,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 10.5,
                          height: 1.25,
                          fontWeight: FontWeight.w800,
                          color: completed ? _inkDark : const Color(0xFF94A3B8),
                        ),
                      ),
                    ],
                  ),
                );
              }),
            ),
          ],
        );
      },
    );
  }

  Widget _buildSummaryRow(
    String label,
    String value, {
    Color labelColor = const Color(0xFF475569),
    Color valueColor = _inkDark,
  }) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w700,
            color: labelColor,
          ),
        ),
        Text(
          value,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w800,
            color: valueColor,
          ),
        ),
      ],
    );
  }
}

class _StepNode {
  final String label;
  final IconData icon;
  const _StepNode(this.label, this.icon);
}

class _StatusBadgeStyle {
  final String label;
  final Color bg;
  final Color border;
  final Color fg;
  const _StatusBadgeStyle({
    required this.label,
    required this.bg,
    required this.border,
    required this.fg,
  });
}

class _PaymentMeta {
  final String label;
  final IconData icon;
  const _PaymentMeta(this.label, this.icon);
}

class _OrderLineItem {
  final String name;
  final String? storeName;
  final String addonsText;
  final int quantity;
  final double unitPrice;
  final double lineTotal;
  final bool rejected;
  final String? rejectionReason;
  final String imageUrl;

  const _OrderLineItem({
    required this.name,
    required this.storeName,
    required this.addonsText,
    required this.quantity,
    required this.unitPrice,
    required this.lineTotal,
    required this.rejected,
    this.rejectionReason,
    this.imageUrl = '',
  });
}
