import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api_client.dart';
import '../core/config.dart';

/// Official 85mm monochrome black-and-white thermal invoice screen for Otlobha Merchant App.
/// Pulls live order data + Super Admin DB template settings automatically without manual entry.
class MerchantInvoiceScreen extends StatefulWidget {
  final MerchantApiClient api;
  final String orderId;
  final String orderNumber;
  final bool initialPreviewMode;
  final bool autoTriggerPrint;

  const MerchantInvoiceScreen({
    super.key,
    required this.api,
    required this.orderId,
    required this.orderNumber,
    this.initialPreviewMode = false,
    this.autoTriggerPrint = false,
  });

  @override
  State<MerchantInvoiceScreen> createState() => _MerchantInvoiceScreenState();
}

class _MerchantInvoiceScreenState extends State<MerchantInvoiceScreen> {
  static const List<String> _defaultFieldOrder = [
    'order_number',
    'customer_name',
    'customer_phone',
    'delivery_address',
    'captain_name',
    'merchant_name',
  ];

  // High-contrast monochrome grayscale matrix for thermal logo rendering
  static const List<double> _monochromeContrastMatrix = <double>[
    0.42, 0.85, 0.10, 0, -45,
    0.42, 0.85, 0.10, 0, -45,
    0.42, 0.85, 0.10, 0, -45,
    0,    0,    0,    1,   0,
  ];

  bool _loading = true;
  bool _printing = false;
  bool _previewMode = false;
  String? _error;
  Map<String, dynamic>? _invoice;
  Map<String, dynamic>? _design;

  @override
  void initState() {
    super.initState();
    _previewMode = widget.initialPreviewMode;
    _loadInvoice();
  }

  Future<void> _loadInvoice() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.fetchOrderInvoice(widget.orderId);
      if (!mounted) return;
      final inv = res['invoice'] is Map ? Map<String, dynamic>.from(res['invoice'] as Map) : null;
      final dsg = res['design'] is Map ? Map<String, dynamic>.from(res['design'] as Map) : <String, dynamic>{};
      if (inv == null) {
        setState(() {
          _error = 'تعذر تحميل بيانات الفاتورة لهذا الطلب.';
          _loading = false;
        });
        return;
      }
      setState(() {
        _invoice = inv;
        _design = dsg;
        _loading = false;
      });
      if (widget.autoTriggerPrint) {
        await _handlePrint();
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _handlePrint() async {
    if (_printing) return;
    setState(() => _printing = true);
    try {
      final res = await widget.api.issueOrderInvoice(
        widget.orderId,
        printedVia: 'mobile_print',
      );
      final printUrlPath = res['print_url']?.toString() ?? '';
      if (printUrlPath.isEmpty) {
        throw Exception('تعذر تجهيز رابط الطباعة الحرارية');
      }
      final fullUrl = printUrlPath.startsWith('http')
          ? printUrlPath
          : '${MerchantAppConfig.normalizedBaseUrl}$printUrlPath';
      final uri = Uri.parse(fullUrl);
      final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!mounted) return;
      if (launched) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('تم فتح صفحة الطباعة الحرارية (85mm) — اختر الطابعة للطباعة الآن'),
            backgroundColor: Colors.black87,
          ),
        );
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('تعذر فتح متصفح الطباعة على الجهاز'),
            backgroundColor: Color(0xFFBE123C),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(e.toString()),
          backgroundColor: const Color(0xFFBE123C),
        ),
      );
    } finally {
      if (mounted) setState(() => _printing = false);
    }
  }

  double _toDouble(dynamic val, [double fallback = 0.0]) {
    if (val is num) return val.toDouble();
    final parsed = double.tryParse(val?.toString() ?? '');
    return parsed ?? fallback;
  }

  bool _cfgBool(String key, [bool fallback = true]) {
    final map = _design;
    if (map == null || !map.containsKey(key) || map[key] == null) return fallback;
    final v = map[key];
    if (v is bool) return v;
    if (v is num) return v != 0;
    return v.toString().toLowerCase() == 'true';
  }

  double _cfgNum(String key, double fallback, double min, double max) {
    final v = _toDouble(_design?[key], fallback);
    if (v < min) return min;
    if (v > max) return max;
    return v;
  }

  String _formatMoney(dynamic val) {
    return '${_toDouble(val).toStringAsFixed(2)} ج.م';
  }

  String _formatQty(dynamic val) {
    final n = _toDouble(val, 1);
    if (n == n.roundToDouble()) return n.toInt().toString();
    return n.toStringAsFixed(2);
  }

  List<String> _resolveFieldOrder() {
    final raw = _design?['field_order'];
    final result = <String>[];
    if (raw is List) {
      for (final item in raw) {
        final k = item.toString();
        if (_defaultFieldOrder.contains(k) && !result.contains(k)) {
          result.add(k);
        }
      }
    }
    for (final k in _defaultFieldOrder) {
      if (!result.contains(k)) result.add(k);
    }
    return result;
  }

  List<Map<String, dynamic>> _buildMetadataRows(Map<String, dynamic> inv) {
    final rows = <Map<String, dynamic>>[];
    final orderNumRaw = (inv['order_number'] ?? widget.orderNumber).toString().trim();
    final orderNumTag = orderNumRaw.startsWith('#') ? orderNumRaw : '#$orderNumRaw';
    final deliveryAddr = (inv['delivery_address'] ?? '').toString().trim();
    final zone = (inv['zone_name'] ?? '').toString().trim();
    final landmark = (inv['address_landmark'] ?? '').toString().trim();
    final resolvedAddress = deliveryAddr.isNotEmpty
        ? deliveryAddr
        : [zone, landmark].where((s) => s.isNotEmpty).join(' — ');

    for (final key in _resolveFieldOrder()) {
      if (key == 'order_number' && _cfgBool('show_order_number', true) && orderNumRaw.isNotEmpty) {
        rows.add({'label': 'رقم الطلب', 'value': orderNumTag, 'ltr': true});
      } else if (key == 'customer_name' && _cfgBool('show_customer_name', true)) {
        final val = (inv['customer_name'] ?? '').toString().trim();
        if (val.isNotEmpty) rows.add({'label': 'اسم العميل', 'value': val, 'ltr': false});
      } else if (key == 'customer_phone' && _cfgBool('show_customer_phone', true)) {
        final val = (inv['customer_phone'] ?? '').toString().trim();
        if (val.isNotEmpty) rows.add({'label': 'هاتف العميل', 'value': val, 'ltr': true});
      } else if (key == 'delivery_address' && _cfgBool('show_delivery_address', true)) {
        if (resolvedAddress.isNotEmpty) {
          rows.add({'label': 'عنوان التوصيل', 'value': resolvedAddress, 'ltr': false});
        }
      } else if (key == 'captain_name' && _cfgBool('show_captain_info', true)) {
        final val = (inv['captain_name'] ?? '').toString().trim();
        if (val.isNotEmpty) rows.add({'label': 'اسم الطيار', 'value': val, 'ltr': false});
      } else if (key == 'merchant_name' && _cfgBool('show_merchant_name', true)) {
        final val = (inv['merchant_name'] ?? '').toString().trim();
        if (val.isNotEmpty) rows.add({'label': 'اسم المتجر', 'value': val, 'ltr': false});
      }
    }
    return rows;
  }

  Widget _buildDashedRule({double verticalMargin = 8}) {
    return Padding(
      padding: EdgeInsets.symmetric(vertical: verticalMargin),
      child: LayoutBuilder(
        builder: (context, constraints) {
          const dashWidth = 4.0;
          const dashSpace = 3.0;
          final count = (constraints.maxWidth / (dashWidth + dashSpace)).floor().clamp(8, 120).toInt();
          return Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: List.generate(
              count,
              (_) => const SizedBox(
                width: dashWidth,
                height: 1.4,
                child: DecoratedBox(decoration: BoxDecoration(color: Colors.black)),
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildThermalPaper(Map<String, dynamic> inv) {
    final spacingMode = (_design?['spacing_mode'] ?? 'normal').toString();
    final borderStyle = (_design?['table_border_style'] ?? 'solid').toString();
    final logoSize = _cfgNum('logo_size_px', 70, 40, 110);
    final baseFont = _cfgNum('font_size_base', 12, 9, 16);
    final headerFont = _cfgNum('font_size_header', 13, 10, 18);
    final totalFont = _cfgNum('font_size_total', 17, 14, 24);
    final supportPhone = (_design?['support_phone'] ?? '01012345678').toString().trim();
    final footerMsg = (_design?['footer_message'] ?? 'شكرًا لاستخدامكم منصة اطلبها').toString().trim();

    final padY = spacingMode == 'compact' ? 12.0 : spacingMode == 'relaxed' ? 22.0 : 16.0;
    final padX = spacingMode == 'compact' ? 10.0 : spacingMode == 'relaxed' ? 16.0 : 13.0;
    final rowGap = spacingMode == 'compact' ? 3.0 : spacingMode == 'relaxed' ? 7.0 : 5.0;
    final cellPadY = spacingMode == 'compact' ? 5.0 : spacingMode == 'relaxed' ? 9.0 : 7.0;
    final sectionGap = spacingMode == 'compact' ? 7.0 : spacingMode == 'relaxed' ? 12.0 : 9.0;

    final metaRows = _buildMetadataRows(inv);
    final rawItems = inv['items'] is List
        ? (inv['items'] as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];

    final itemsSubtotal = _toDouble(inv['items_subtotal']);
    final deliveryFee = _toDouble(inv['delivery_fee']);
    final discountAmount = _toDouble(inv['discount_amount']);
    final extraFees = _toDouble(inv['extra_fees']);
    final extraFeesLabel = (inv['extra_fees_label_ar'] ?? 'رسوم إضافية').toString();
    final totalAmount = _toDouble(inv['total_amount']);

    final pmLower = (inv['payment_method'] ?? 'cash').toString().toLowerCase();
    final pmLabel = (inv['payment_method_label_ar'] ?? 'نقدي عند الاستلام').toString();
    final isCash = pmLower == 'cash' || pmLower == 'cod';

    final showPayment = _cfgBool('show_payment_method', true) && pmLabel.isNotEmpty;
    final showSupport = _cfgBool('show_support_phone', true) && supportPhone.isNotEmpty;

    final borderWidth = borderStyle == 'minimal' ? 1.0 : 1.4;
    final verticalBorder = borderStyle == 'minimal'
        ? BorderSide.none
        : BorderSide(color: Colors.black, width: borderWidth);
    final horizontalBorder = BorderSide(color: Colors.black, width: borderWidth);

    return Container(
      width: 340,
      constraints: const BoxConstraints(maxWidth: 360),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: const Color(0xFFCBD5E1)),
        boxShadow: const [
          BoxShadow(color: Color(0x1A000000), blurRadius: 10, offset: Offset(0, 3)),
        ],
      ),
      padding: EdgeInsets.symmetric(horizontal: padX, vertical: padY),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          // Original Otlobha logo ONLY, centered, monochrome B&W
          if (_cfgBool('show_logo', true)) ...[
            Center(
              child: ColorFiltered(
                colorFilter: const ColorFilter.matrix(_monochromeContrastMatrix),
                child: Image.asset(
                  'assets/images/otlobha_logo.jpg',
                  height: logoSize,
                  fit: BoxFit.contain,
                  errorBuilder: (_, __, ___) => Text(
                    'اطلبها لتوصيل الطلبات',
                    style: TextStyle(
                      color: Colors.black,
                      fontWeight: FontWeight.w900,
                      fontSize: headerFont + 3,
                    ),
                  ),
                ),
              ),
            ),
            SizedBox(height: sectionGap),
          ],

          // Solid black horizontal rule
          const Divider(color: Colors.black, thickness: 1.6, height: 2),
          SizedBox(height: sectionGap),

          // Metadata Block (Order #, Customer, Phone, Full Address, Captain, Store)
          ...metaRows.map(
            (r) => Padding(
              padding: EdgeInsets.only(bottom: rowGap),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 84,
                    child: Text(
                      r['label'].toString(),
                      style: TextStyle(
                        color: Colors.black,
                        fontWeight: FontWeight.w700,
                        fontSize: headerFont,
                        height: 1.3,
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    child: Text(
                      ':',
                      style: TextStyle(
                        color: Colors.black,
                        fontWeight: FontWeight.w900,
                        fontSize: headerFont,
                      ),
                    ),
                  ),
                  Expanded(
                    child: Directionality(
                      textDirection: r['ltr'] == true ? TextDirection.ltr : TextDirection.rtl,
                      child: Text(
                        r['value'].toString(),
                        textAlign: TextAlign.left,
                        softWrap: true,
                        style: TextStyle(
                          color: Colors.black,
                          fontWeight: FontWeight.w800,
                          fontSize: headerFont,
                          height: 1.3,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),

          // 4-Column Items Table
          if (_cfgBool('show_items_table', true)) ...[
            _buildDashedRule(verticalMargin: sectionGap),
            Container(
              decoration: BoxDecoration(
                border: Border.all(color: Colors.black, width: borderWidth),
                borderRadius: BorderRadius.circular(borderStyle == 'minimal' ? 2 : 7),
              ),
              clipBehavior: Clip.antiAlias,
              child: Table(
                columnWidths: const {
                  0: FlexColumnWidth(4.3),
                  1: FlexColumnWidth(1.2),
                  2: FlexColumnWidth(2.2),
                  3: FlexColumnWidth(2.3),
                },
                border: TableBorder(
                  horizontalInside: horizontalBorder,
                  verticalInside: verticalBorder,
                ),
                defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                children: [
                  TableRow(
                    decoration: const BoxDecoration(color: Color(0xFFEAEAEA)),
                    children: [
                      _headerCell('الصنف', baseFont, cellPadY),
                      _headerCell('العدد', baseFont, cellPadY),
                      _headerCell('السعر', baseFont, cellPadY),
                      _headerCell('الإجمالي', baseFont, cellPadY),
                    ],
                  ),
                  ...rawItems.map((item) {
                    final qty = _toDouble(item['qty'], 1);
                    final unit = _toDouble(item['unit_price']);
                    final lineTotal = _toDouble(item['line_total'], qty * unit);
                    final addons = item['addons'] is List
                        ? (item['addons'] as List).whereType<Map>().toList()
                        : const <Map>[];
                    return TableRow(
                      children: [
                        Padding(
                          padding: EdgeInsets.symmetric(horizontal: 5, vertical: cellPadY),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                (item['name_ar'] ?? '').toString(),
                                softWrap: true,
                                style: TextStyle(
                                  color: Colors.black,
                                  fontWeight: FontWeight.w700,
                                  fontSize: baseFont,
                                  height: 1.25,
                                ),
                              ),
                              if (addons.isNotEmpty)
                                Padding(
                                  padding: const EdgeInsets.only(top: 2),
                                  child: Text(
                                    addons
                                        .map((a) {
                                          final lbl = (a['label'] ?? '').toString();
                                          final p = _toDouble(a['price']);
                                          return p > 0 ? '$lbl (+${p.toStringAsFixed(2)})' : lbl;
                                        })
                                        .join(' · '),
                                    style: TextStyle(
                                      color: Colors.black,
                                      fontSize: (baseFont - 2).clamp(8.5, 14.0).toDouble(),
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                        _numCell(_formatQty(qty), baseFont, cellPadY, bold: true),
                        _numCell(_formatMoney(unit), (baseFont - 0.8).clamp(9.0, 15.0).toDouble(), cellPadY),
                        _numCell(
                          _formatMoney(lineTotal),
                          (baseFont - 0.8).clamp(9.0, 15.0).toDouble(),
                          cellPadY,
                          bold: true,
                        ),
                      ],
                    );
                  }),
                ],
              ),
            ),
          ],

          SizedBox(height: sectionGap),

          // Totals Breakdown
          _summaryRow('مجموع الأصناف :', _formatMoney(itemsSubtotal), headerFont),
          if (_cfgBool('show_delivery_fee', true)) ...[
            _buildDashedRule(verticalMargin: (rowGap + 1).clamp(3.0, 8.0).toDouble()),
            _summaryRow('رسوم التوصيل :', _formatMoney(deliveryFee), headerFont),
          ],
          if (_cfgBool('show_discount', true) && discountAmount > 0) ...[
            SizedBox(height: rowGap),
            _summaryRow('الخصم :', '-${_formatMoney(discountAmount)}', headerFont),
          ],
          if (_cfgBool('show_extra_fees', true) && extraFees > 0) ...[
            SizedBox(height: rowGap),
            _summaryRow('$extraFeesLabel :', _formatMoney(extraFees), headerFont),
          ],

          // Prominent Solid Black Grand Total Bar
          SizedBox(height: sectionGap),
          Container(
            padding: EdgeInsets.symmetric(horizontal: 10, vertical: cellPadY + 2),
            decoration: BoxDecoration(
              color: Colors.black,
              borderRadius: BorderRadius.circular(7),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'الإجمالي الكلي :',
                  style: TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w900,
                    fontSize: totalFont,
                  ),
                ),
                Text(
                  _formatMoney(totalAmount),
                  style: TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w900,
                    fontSize: totalFont,
                  ),
                ),
              ],
            ),
          ),

          // Footer 2-Column Strip (Payment Method + Support Phone)
          if (showPayment || showSupport) ...[
            _buildDashedRule(verticalMargin: sectionGap),
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  if (showPayment)
                    Expanded(
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(
                            isCash ? Icons.payments_outlined : Icons.credit_card_outlined,
                            color: Colors.black,
                            size: 22,
                          ),
                          const SizedBox(width: 6),
                          Flexible(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  'طريقة الدفع :',
                                  style: TextStyle(
                                    color: Colors.black,
                                    fontSize: (baseFont - 0.5).clamp(9.5, 14.0).toDouble(),
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                Text(
                                  pmLabel,
                                  style: TextStyle(
                                    color: Colors.black,
                                    fontSize: baseFont,
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  if (showPayment && showSupport)
                    Container(
                      width: 1.5,
                      height: 36,
                      color: Colors.black,
                      margin: const EdgeInsets.symmetric(horizontal: 6),
                    ),
                  if (showSupport)
                    Expanded(
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Flexible(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.center,
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  'خدمة العملاء',
                                  style: TextStyle(
                                    color: Colors.black,
                                    fontSize: (baseFont - 0.5).clamp(9.5, 14.0).toDouble(),
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                Directionality(
                                  textDirection: TextDirection.ltr,
                                  child: Text(
                                    supportPhone,
                                    style: TextStyle(
                                      color: Colors.black,
                                      fontSize: baseFont,
                                      fontWeight: FontWeight.w900,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 6),
                          const Icon(Icons.headset_mic_outlined, color: Colors.black, size: 22),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ],

          // Closing Message flanked by solid lines
          if (_cfgBool('show_footer_message', true) && footerMsg.isNotEmpty) ...[
            SizedBox(height: sectionGap + 2),
            Row(
              children: [
                const Expanded(child: Divider(color: Colors.black, thickness: 1.5)),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: Text(
                    footerMsg,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      color: Colors.black,
                      fontWeight: FontWeight.w900,
                      fontSize: (headerFont - 0.5).clamp(10.5, 16.0).toDouble(),
                    ),
                  ),
                ),
                const Expanded(child: Divider(color: Colors.black, thickness: 1.5)),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _headerCell(String text, double fontSize, double padY) {
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: 3, vertical: padY),
      child: Text(
        text,
        textAlign: TextAlign.center,
        style: TextStyle(
          color: Colors.black,
          fontWeight: FontWeight.w900,
          fontSize: fontSize,
        ),
      ),
    );
  }

  Widget _numCell(String text, double fontSize, double padY, {bool bold = false}) {
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: 2, vertical: padY),
      child: Text(
        text,
        textAlign: TextAlign.center,
        style: TextStyle(
          color: Colors.black,
          fontWeight: bold ? FontWeight.w800 : FontWeight.w700,
          fontSize: fontSize,
        ),
      ),
    );
  }

  Widget _summaryRow(String label, String value, double fontSize) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            style: TextStyle(
              color: Colors.black,
              fontWeight: FontWeight.w800,
              fontSize: fontSize,
            ),
          ),
          Text(
            value,
            style: TextStyle(
              color: Colors.black,
              fontWeight: FontWeight.w800,
              fontSize: fontSize,
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: const Color(0xFFF1F5F9),
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: Colors.white,
          title: Text(
            _previewMode
                ? 'معاينة الفاتورة الحرارية 85mm'
                : 'فاتورة الطلب #${widget.orderNumber}',
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
          ),
          actions: [
            IconButton(
              icon: Icon(_previewMode ? Icons.receipt_long : Icons.visibility_outlined),
              tooltip: _previewMode ? 'عرض الفاتورة' : 'معاينة',
              onPressed: () => setState(() => _previewMode = !_previewMode),
            ),
            IconButton(
              icon: const Icon(Icons.refresh),
              tooltip: 'تحديث',
              onPressed: _loadInvoice,
            ),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator(color: Colors.black))
            : _error != null
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.error_outline, size: 42, color: Color(0xFFBE123C)),
                          const SizedBox(height: 12),
                          Text(
                            _error!,
                            textAlign: TextAlign.center,
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                          ),
                          const SizedBox(height: 14),
                          FilledButton(
                            style: FilledButton.styleFrom(backgroundColor: Colors.black),
                            onPressed: _loadInvoice,
                            child: const Text('إعادة المحاولة'),
                          ),
                        ],
                      ),
                    ),
                  )
                : Column(
                    children: [
                      if (!_previewMode)
                        Container(
                          width: double.infinity,
                          color: Colors.white,
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  'عرض 85mm حراري أبيض وأسود · ${(_invoice?['items'] as List?)?.length ?? 0} صنف',
                                  style: const TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                    color: Color(0xFF334155),
                                  ),
                                ),
                              ),
                              OutlinedButton.icon(
                                onPressed: () => setState(() => _previewMode = true),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: Colors.black,
                                  side: const BorderSide(color: Color(0xFFCBD5E1)),
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                ),
                                icon: const Icon(Icons.visibility_outlined, size: 16),
                                label: const Text('معاينة', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                              ),
                            ],
                          ),
                        ),
                      Expanded(
                        child: SingleChildScrollView(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 16),
                          child: Center(
                            child: _invoice != null ? _buildThermalPaper(_invoice!) : const SizedBox.shrink(),
                          ),
                        ),
                      ),
                      SafeArea(
                        top: false,
                        child: Container(
                          padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
                          decoration: const BoxDecoration(
                            color: Colors.white,
                            border: Border(top: BorderSide(color: Color(0xFFE2E8F0))),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: OutlinedButton.icon(
                                  style: OutlinedButton.styleFrom(
                                    foregroundColor: Colors.black,
                                    side: const BorderSide(color: Colors.black),
                                    padding: const EdgeInsets.symmetric(vertical: 12),
                                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                  ),
                                  onPressed: () => setState(() => _previewMode = !_previewMode),
                                  icon: Icon(
                                    _previewMode ? Icons.receipt_long : Icons.visibility_outlined,
                                    size: 18,
                                  ),
                                  label: Text(
                                    _previewMode ? 'عرض الفاتورة' : 'معاينة',
                                    style: const TextStyle(fontWeight: FontWeight.w800),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                flex: 2,
                                child: FilledButton.icon(
                                  style: FilledButton.styleFrom(
                                    backgroundColor: Colors.black,
                                    foregroundColor: Colors.white,
                                    padding: const EdgeInsets.symmetric(vertical: 12),
                                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                  ),
                                  onPressed: _printing ? null : _handlePrint,
                                  icon: _printing
                                      ? const SizedBox(
                                          width: 16,
                                          height: 16,
                                          child: CircularProgressIndicator(
                                            strokeWidth: 2,
                                            color: Colors.white,
                                          ),
                                        )
                                      : const Icon(Icons.print_outlined, size: 18),
                                  label: Text(
                                    _printing ? 'جاري التجهيز...' : 'طباعة الفاتورة (85mm)',
                                    style: const TextStyle(fontWeight: FontWeight.w800),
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
    );
  }
}
