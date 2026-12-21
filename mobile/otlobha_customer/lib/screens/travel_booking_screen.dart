import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:gal/gal.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';

class TravelBookingScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Future<void> Function()? onRefresh;
  final bool embedded;

  const TravelBookingScreen({
    super.key,
    required this.api,
    this.onRefresh,
    this.embedded = false,
  });

  @override
  State<TravelBookingScreen> createState() => _TravelBookingScreenState();
}

class _TravelBookingScreenState extends State<TravelBookingScreen> {
  static const Color _primaryRed = Color(0xFFA92224);
  static const Color _indigo = Color(0xFF4F46E5);
  static const Color _amber = Color(0xFFD97706);
  static const int _maxSeatsPerBooking = 3;

  String _travelType = 'public'; // 'public' | 'private'
  String _viewMode = 'browse'; // 'browse' | 'my_bookings'

  final TextEditingController _fromCtrl = TextEditingController();
  final TextEditingController _toCtrl = TextEditingController();
  final ImagePicker _imagePicker = ImagePicker();

  List<Map<String, dynamic>> _trips = [];
  List<Map<String, dynamic>> _bookings = [];
  Map<String, dynamic> _paymentSettings = const {};
  bool _loadingTrips = true;
  bool _loadingBookings = false;
  String? _downloadingBookingId;
  String? _errorMsg;
  DateTime _now = DateTime.now();
  Timer? _tickTimer;

  @override
  void initState() {
    super.initState();
    _loadAll();
    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _now = DateTime.now());
    });
  }

  @override
  void dispose() {
    _tickTimer?.cancel();
    _fromCtrl.dispose();
    _toCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    await Future.wait([
      _loadTrips(),
      _loadBookings(),
      _loadPaymentSettings(),
    ]);
  }

  Future<void> _loadPaymentSettings() async {
    try {
      final cfg = await widget.api.getPaymentSettings();
      if (!mounted) return;
      setState(() => _paymentSettings = cfg);
    } catch (_) {}
  }

  Future<void> _loadTrips() async {
    if (mounted) {
      setState(() {
        _loadingTrips = true;
        _errorMsg = null;
      });
    }
    try {
      final list = await widget.api.getTravelTrips(
        travelType: _travelType,
        fromCity: _fromCtrl.text.trim(),
        toCity: _toCtrl.text.trim(),
      );
      if (!mounted) return;
      setState(() {
        _trips = list;
        _loadingTrips = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _errorMsg = e.toString().replaceFirst('Exception: ', '');
        _loadingTrips = false;
      });
    }
  }

  Future<void> _loadBookings() async {
    if (!widget.api.hasTokens) {
      if (mounted) setState(() => _bookings = []);
      return;
    }
    if (mounted) setState(() => _loadingBookings = true);
    try {
      final list = await widget.api.getCustomerTravelBookings();
      if (!mounted) return;
      setState(() {
        _bookings = list;
        _loadingBookings = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loadingBookings = false);
    }
  }

  Future<void> _callCaptain(String phone) async {
    final clean = phone.trim();
    if (clean.isEmpty) return;
    final uri = Uri(scheme: 'tel', path: clean);
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {}
  }

  Future<Uint8List> _buildTicketPngBytes(Map<String, dynamic> ticket) async {
    const double width = 900;
    const double height = 1280;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder, const Rect.fromLTWH(0, 0, width, height));

    // Light slate background
    canvas.drawRect(
      const Rect.fromLTWH(0, 0, width, height),
      Paint()..color = const Color(0xFFF8FAFC),
    );

    // Top Indigo Header
    final headerPaint = Paint()
      ..shader = const LinearGradient(
        begin: Alignment.centerRight,
        end: Alignment.centerLeft,
        colors: [Color(0xFF4338CA), Color(0xFF312E81)],
      ).createShader(const Rect.fromLTWH(0, 0, width, 345));
    canvas.drawRect(const Rect.fromLTWH(0, 0, width, 345), headerPaint);

    void drawText(
      String text, {
      required double x,
      required double y,
      required double maxWidth,
      required double fontSize,
      Color color = const Color(0xFF0F172A),
      FontWeight fontWeight = FontWeight.normal,
      TextAlign textAlign = TextAlign.right,
      int maxLines = 2,
    }) {
      final tp = TextPainter(
        text: TextSpan(
          text: text,
          style: TextStyle(
            fontSize: fontSize,
            color: color,
            fontWeight: fontWeight,
            height: 1.25,
          ),
        ),
        textDirection: TextDirection.rtl,
        textAlign: textAlign,
        maxLines: maxLines,
        ellipsis: '...',
      );
      tp.layout(minWidth: maxWidth, maxWidth: maxWidth);
      tp.paint(canvas, Offset(x, y));
    }

    final rawId = (ticket['id'] ?? '').toString().trim();
    final fallbackSuffix = rawId.length >= 6
        ? rawId.substring(rawId.length - 6).toUpperCase()
        : rawId.toUpperCase();
    final ticketNo = (ticket['ticket_number'] ?? '').toString().trim().isNotEmpty
        ? (ticket['ticket_number'] ?? '').toString().trim()
        : 'OTL-TRV-$fallbackSuffix';
    final isPrivate = ticket['travel_type']?.toString() == 'private';
    final status = (ticket['status'] ?? 'confirmed').toString();
    final isConfirmed = status == 'confirmed';
    final statusLabel = isConfirmed
        ? 'حجز مؤكد ✓'
        : (status == 'cancelled_by_captain' ? 'ملغاة من السائق' : 'ملغاة من العميل');
    final fromCity = (ticket['from_city'] ?? '').toString();
    final toCity = (ticket['to_city'] ?? '').toString();
    final pickupLocation = (ticket['pickup_location'] ?? fromCity).toString();
    final departureTime = (ticket['departure_time'] ?? '').toString();
    final customerName = (ticket['customer_name'] ?? 'عميل اطلبها').toString();
    final customerPhone = (ticket['customer_phone'] ?? '').toString().trim();
    final seatsBooked = int.tryParse('${ticket['seats_booked'] ?? 1}') ?? 1;
    final totalPrice = double.tryParse('${ticket['total_price'] ?? 0}') ?? 0;
    final paymentLabel = (ticket['payment_method_label_ar'] ?? 'الدفع عند الوصول (كاش)').toString();
    final captainName = (ticket['captain_name'] ?? 'سائق اطلبها').toString();
    final captainPhone = (ticket['captain_phone'] ?? '').toString().trim();
    final carModel = (ticket['car_model'] ?? ticket['vehicle_type'] ?? 'سيارة مجهزة').toString();
    final plate = (ticket['plate_number'] ?? '').toString().trim();
    final vehicleLabel = plate.isNotEmpty ? '$carModel ($plate)' : carModel;

    drawText(
      'تذكرة رحلة سفر رسمية — منصة اطلبها',
      x: 40,
      y: 44,
      maxWidth: 820,
      fontSize: 24,
      color: Colors.white70,
      fontWeight: FontWeight.bold,
      textAlign: TextAlign.center,
    );

    drawText(
      ticketNo,
      x: 40,
      y: 96,
      maxWidth: 820,
      fontSize: 44,
      color: Colors.white,
      fontWeight: FontWeight.w900,
      textAlign: TextAlign.center,
      maxLines: 1,
    );

    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(80, 174, 740, 76),
        const Radius.circular(18),
      ),
      Paint()..color = const Color.fromRGBO(255, 255, 255, 0.16),
    );
    drawText(
      '$fromCity  ←  $toCity',
      x: 100,
      y: 192,
      maxWidth: 700,
      fontSize: 28,
      color: Colors.white,
      fontWeight: FontWeight.bold,
      textAlign: TextAlign.center,
      maxLines: 1,
    );

    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(230, 272, 440, 46),
        const Radius.circular(23),
      ),
      Paint()..color = isConfirmed ? const Color(0xFF10B981) : _primaryRed,
    );
    drawText(
      '${isPrivate ? 'تذكرة سفر خاصة' : 'تذكرة سفر عامة'}  ·  $statusLabel',
      x: 240,
      y: 280,
      maxWidth: 420,
      fontSize: 20,
      color: Colors.white,
      fontWeight: FontWeight.bold,
      textAlign: TextAlign.center,
      maxLines: 1,
    );

    // White Card Body
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(36, 372, 828, 820),
        const Radius.circular(24),
      ),
      Paint()..color = Colors.white,
    );

    double y = 402;
    void drawSection(String title, List<List<String>> rows, {bool drawDivider = true}) {
      drawText(
        title,
        x: 70,
        y: y,
        maxWidth: 760,
        fontSize: 24,
        color: const Color(0xFF4338CA),
        fontWeight: FontWeight.bold,
      );
      y += 46;
      for (final row in rows) {
        drawText(
          '${row[0]}:',
          x: 520,
          y: y,
          maxWidth: 310,
          fontSize: 21,
          color: const Color(0xFF64748B),
        );
        drawText(
          row[1],
          x: 70,
          y: y,
          maxWidth: 440,
          fontSize: 21,
          color: const Color(0xFF0F172A),
          fontWeight: FontWeight.bold,
          textAlign: TextAlign.left,
        );
        y += 48;
      }
      if (drawDivider) {
        y += 6;
        final linePaint = Paint()
          ..color = const Color(0xFFE2E8F0)
          ..strokeWidth = 2;
        canvas.drawLine(Offset(70, y), Offset(830, y), linePaint);
        y += 28;
      }
    }

    drawSection('بيانات الراكب (الحاجز)', [
      ['الاسم', customerName],
      if (customerPhone.isNotEmpty) ['رقم الهاتف', customerPhone],
      ['عدد الأفراد', '$seatsBooked ${seatsBooked == 1 ? 'فرد' : 'أفراد'}'],
      ['طريقة الدفع', paymentLabel],
      ['إجمالي الأجرة', '${totalPrice.toStringAsFixed(0)} ج.م'],
    ]);

    drawSection('تفاصيل الرحلة المحجوزة', [
      ['مكان التواجد', pickupLocation],
      ['موعد الانطلاق', departureTime],
    ]);

    drawSection(
      'بيانات السائق والمركبة',
      [
        ['السائق', captainName.isNotEmpty ? captainName : 'سائق اطلبها'],
        if (captainPhone.isNotEmpty) ['هاتف السائق', captainPhone],
        ['المركبة', vehicleLabel],
      ],
      drawDivider: false,
    );

    drawText(
      'تذكرة إلكترونية صادرة من منصة اطلبها — يرجى إبرازها للسائق عند التجمع',
      x: 40,
      y: 1218,
      maxWidth: 820,
      fontSize: 18,
      color: const Color(0xFF64748B),
      textAlign: TextAlign.center,
    );

    final picture = recorder.endRecording();
    final image = await picture.toImage(width.toInt(), height.toInt());
    final byteData = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    if (byteData == null) {
      throw Exception('تعذر تجهيز صورة التذكرة');
    }
    return byteData.buffer.asUint8List();
  }

  Future<void> _downloadTicket(Map<String, dynamic> ticket) async {
    final bookingId = (ticket['id'] ?? '').toString().trim();
    if (bookingId.isEmpty) return;

    if (mounted) setState(() => _downloadingBookingId = bookingId);
    try {
      final pngBytes = await _buildTicketPngBytes(ticket);
      final rawNo = (ticket['ticket_number'] ?? '').toString().trim();
      final displayNo = rawNo.isNotEmpty ? rawNo : 'OTL-TRV';
      final safeNo = displayNo.replaceAll(RegExp(r'[^A-Za-z0-9_-]'), '');
      final fileName = 'Otlobha-Ticket-${safeNo.isEmpty ? 'ticket' : safeNo}';

      bool savedToGallery = false;
      try {
        final hasAccess = await Gal.hasAccess(toAlbum: true);
        if (!hasAccess) {
          final granted = await Gal.requestAccess(toAlbum: true);
          if (!granted) {
            throw Exception('يرجى السماح بصلاحية حفظ الصور لحفظ التذكرة في جهازك');
          }
        }
        await Gal.putImageBytes(pngBytes, album: 'Otlobha', name: fileName);
        savedToGallery = true;
      } on MissingPluginException {
        savedToGallery = false;
      } on UnsupportedError {
        savedToGallery = false;
      }

      if (savedToGallery) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: const Color(0xFF059669),
            content: Text('تم تنزيل وحفظ التذكرة ($displayNo) في معرض الصور بنجاح ✓'),
          ),
        );
        return;
      }

      // Fallback only for unsupported environments (e.g. Flutter Web/Desktop without Gal plugin)
      if (!widget.api.hasTokens) {
        throw Exception('تعذر حفظ التذكرة على هذا الجهاز');
      }
      final res = await widget.api.getCustomerTravelTicketLink(bookingId);
      final rawPath = (res['download_url'] ?? res['view_url'] ?? '').toString().trim();
      if (rawPath.isEmpty) {
        throw Exception('تعذر تجهيز رابط تنزيل التذكرة');
      }
      final uri = widget.api.resolveApiUri(rawPath);
      final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!launched) {
        throw Exception('تعذر فتح المتصفح لتنزيل التذكرة');
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: Color(0xFF059669),
          content: Text('جاري فتح وتنزيل تذكرة السفر...'),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: _primaryRed,
          content: Text(e.toString().replaceFirst('Exception: ', '')),
        ),
      );
    } finally {
      if (mounted && _downloadingBookingId == bookingId) {
        setState(() => _downloadingBookingId = null);
      }
    }
  }

  String _formatCountdown(String? iso) {
    if (iso == null || iso.trim().isEmpty) return '';
    final target = DateTime.tryParse(iso)?.toLocal();
    if (target == null) return '';
    final diff = target.difference(_now);
    if (diff.isNegative || diff.inSeconds <= 0) return 'انتهى موعد الانطلاق';
    final days = diff.inDays;
    final hours = diff.inHours % 24;
    final mins = diff.inMinutes % 60;
    final secs = diff.inSeconds % 60;
    if (days > 0) {
      return 'ينطلق خلال $days يوم و $hours س و $mins د';
    }
    return 'ينطلق خلال ${hours.toString().padLeft(2, '0')}:${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }

  bool _isExpired(Map<String, dynamic> trip) {
    final iso = trip['departure_at']?.toString();
    if (iso == null || iso.trim().isEmpty) return false;
    final target = DateTime.tryParse(iso)?.toLocal();
    if (target == null) return false;
    return !target.isAfter(_now);
  }

  Future<void> _copyValue(String value, String label) async {
    final clean = value.trim();
    if (clean.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: clean));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('تم نسخ $label: $clean')),
    );
  }

  Future<void> _confirmCancelBooking(Map<String, dynamic> b, {VoidCallback? onCancelled}) async {
    final canCancel = b['can_customer_cancel'] == true;
    if (!canCancel) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: _primaryRed,
          content: Text('عذراً، لا يمكن إلغاء التذكرة إلا قبل موعد الانطلاق بـ 3 ساعات على الأقل'),
        ),
      );
      return;
    }

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تأكيد إلغاء تذكرة السفر'),
          content: Text(
            'هل تريد إلغاء التذكرة (${b['ticket_number'] ?? ''}) على رحلة ${b['from_city'] ?? ''} ← ${b['to_city'] ?? ''}؟ ستعود المقاعد متاحة للحجز مرة أخرى.',
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('تأكيد الإلغاء'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || !mounted) return;

    try {
      final res = await widget.api.cancelCustomerTravelBooking(b['id'].toString());
      if (!mounted) return;
      onCancelled?.call();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: const Color(0xFF059669),
          content: Text((res['message'] ?? 'تم إلغاء التذكرة بنجاح').toString()),
        ),
      );
      await _loadAll();
      await widget.onRefresh?.call();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: _primaryRed,
          content: Text(e.toString().replaceFirst('Exception: ', '')),
        ),
      );
    }
  }

  Uint8List? _tryDecodeDataUrl(String raw) {
    final trimmed = raw.trim();
    if (!trimmed.startsWith('data:image/')) return null;
    final comma = trimmed.indexOf(',');
    if (comma < 0 || comma + 1 >= trimmed.length) return null;
    try {
      return base64Decode(trimmed.substring(comma + 1).replaceAll(RegExp(r'\s+'), ''));
    } catch (_) {
      return null;
    }
  }

  Future<void> _showTicketDialog(Map<String, dynamic> ticket) async {
    final isPrivate = ticket['travel_type']?.toString() == 'private';
    final ticketNo = (ticket['ticket_number'] ?? '').toString().trim();
    final customerName = (ticket['customer_name'] ?? 'عميل اطلبها').toString();
    final customerPhone = (ticket['customer_phone'] ?? '').toString().trim();
    final fromCity = (ticket['from_city'] ?? '').toString();
    final toCity = (ticket['to_city'] ?? '').toString();
    final pickupLocation = (ticket['pickup_location'] ?? fromCity).toString();
    final departureTime = (ticket['departure_time'] ?? '').toString();
    final seatsBooked = int.tryParse('${ticket['seats_booked'] ?? 1}') ?? 1;
    final totalPrice = double.tryParse('${ticket['total_price'] ?? 0}') ?? 0;
    final captainName = (ticket['captain_name'] ?? '').toString();
    final captainPhone = (ticket['captain_phone'] ?? '').toString().trim();
    final carModel = (ticket['car_model'] ?? ticket['vehicle_type'] ?? '').toString();
    final plate = (ticket['plate_number'] ?? '').toString();
    final paymentLabel = (ticket['payment_method_label_ar'] ?? 'الدفع عند الوصول (كاش)').toString();
    final status = (ticket['status'] ?? 'confirmed').toString();
    final isConfirmed = status == 'confirmed';
    final canCancel = isConfirmed && ticket['can_customer_cancel'] == true;
    final cancelReasonText = (ticket['cancel_eligibility_reason_ar'] ?? '').toString().trim();

    await showDialog<void>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: Dialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
          insetPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 24),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // Ticket Top Header
                Container(
                  padding: const EdgeInsets.all(18),
                  decoration: const BoxDecoration(
                    gradient: LinearGradient(colors: [_indigo, Color(0xFF312E81)]),
                    borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
                  ),
                  child: Column(
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: Colors.white.withOpacity(0.18),
                              borderRadius: BorderRadius.circular(20),
                            ),
                            child: Text(
                              isPrivate ? 'تذكرة سفر خاصة' : 'تذكرة سفر عامة',
                              style: const TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.bold),
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: isConfirmed ? const Color(0xFF10B981) : _primaryRed,
                              borderRadius: BorderRadius.circular(20),
                            ),
                            child: Text(
                              isConfirmed
                                  ? 'حجز مؤكد ✓'
                                  : (status == 'cancelled_by_captain' ? 'ملغاة من السائق' : 'ملغاة من العميل'),
                              style: const TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.bold),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      const Text(
                        'تذكرة رحلة سفر — اطلبها',
                        style: TextStyle(color: Colors.white70, fontSize: 12),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        ticketNo.isNotEmpty ? ticketNo : 'OTL-TRV',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 20,
                          fontWeight: FontWeight.w900,
                          letterSpacing: 1.2,
                        ),
                      ),
                      const SizedBox(height: 10),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                        decoration: BoxDecoration(
                          color: Colors.white.withOpacity(0.12),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(
                          '$fromCity  ←  $toCity',
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.bold),
                        ),
                      ),
                    ],
                  ),
                ),

                Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Text(
                        'بيانات الراكب (الحاجز)',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold, color: _indigo),
                      ),
                      const SizedBox(height: 6),
                      _ticketRow('الاسم', customerName),
                      if (customerPhone.isNotEmpty) _ticketRow('رقم الهاتف', customerPhone),
                      _ticketRow('عدد الأفراد المحجوزين', '$seatsBooked ${seatsBooked == 1 ? 'فرد' : 'أفراد'}'),
                      _ticketRow('طريقة الدفع', paymentLabel),
                      _ticketRow('إجمالي الأجرة', '${totalPrice.toStringAsFixed(0)} ج.م', highlight: true),

                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 10),
                        child: Divider(thickness: 1),
                      ),

                      const Text(
                        'تفاصيل الرحلة المحجوزة',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold, color: _indigo),
                      ),
                      const SizedBox(height: 6),
                      _ticketRow('نوع الرحلة', isPrivate ? 'رحلة خاصة' : 'رحلة عامة'),
                      _ticketRow('مكان التواجد والتجمع', pickupLocation),
                      _ticketRow('موعد الانطلاق', departureTime),

                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 10),
                        child: Divider(thickness: 1),
                      ),

                      const Text(
                        'بيانات السائق والمركبة',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold, color: _indigo),
                      ),
                      const SizedBox(height: 6),
                      _ticketRow('اسم السائق', captainName.isNotEmpty ? captainName : 'سائق معتمد'),
                      if (captainPhone.isNotEmpty) _ticketRow('هاتف السائق', captainPhone),
                      if (carModel.isNotEmpty) _ticketRow('المركبة', carModel),
                      if (plate.isNotEmpty) _ticketRow('رقم اللوحة', plate),

                      if (cancelReasonText.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF8FAFC),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: const Color(0xFFE2E8F0)),
                          ),
                          child: Text(
                            cancelReasonText,
                            style: const TextStyle(fontSize: 11.5, color: Color(0xFF475569)),
                          ),
                        ),
                      ],

                      const SizedBox(height: 16),
                      StatefulBuilder(
                        builder: (btnCtx, setBtnState) {
                          final busy = _downloadingBookingId == (ticket['id'] ?? '').toString();
                          return ElevatedButton.icon(
                            onPressed: busy
                                ? null
                                : () async {
                                    setBtnState(() {});
                                    await _downloadTicket(ticket);
                                    if (btnCtx.mounted) setBtnState(() {});
                                  },
                            style: ElevatedButton.styleFrom(
                              backgroundColor: _indigo,
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(vertical: 12),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                            icon: busy
                                ? const SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                  )
                                : const Icon(Icons.download_rounded, size: 18),
                            label: Text(
                              busy ? 'جاري حفظ التذكرة...' : 'تنزيل التذكرة',
                              style: const TextStyle(fontWeight: FontWeight.bold),
                            ),
                          );
                        },
                      ),
                      const SizedBox(height: 8),
                      if (captainPhone.isNotEmpty) ...[
                        ElevatedButton.icon(
                          onPressed: () => _callCaptain(captainPhone),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFF059669),
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          icon: const Icon(Icons.call, size: 18),
                          label: Text('اتصال بالسائق ($captainPhone)', style: const TextStyle(fontWeight: FontWeight.bold)),
                        ),
                        const SizedBox(height: 8),
                      ],
                      if (canCancel) ...[
                        OutlinedButton.icon(
                          onPressed: () => _confirmCancelBooking(
                            ticket,
                            onCancelled: () {
                              if (ctx.mounted) Navigator.pop(ctx);
                            },
                          ),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: _primaryRed,
                            side: const BorderSide(color: _primaryRed),
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          icon: const Icon(Icons.cancel_outlined, size: 18),
                          label: const Text('إلغاء التذكرة (قبل الموعد بـ 3 ساعات)', style: TextStyle(fontWeight: FontWeight.bold)),
                        ),
                        const SizedBox(height: 8),
                      ],
                      OutlinedButton(
                        onPressed: () => Navigator.pop(ctx),
                        style: OutlinedButton.styleFrom(
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        child: const Text('إغلاق التذكرة', style: TextStyle(fontWeight: FontWeight.bold)),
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
  }

  Widget _ticketRow(String label, String value, {bool highlight = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text('$label:', style: const TextStyle(fontSize: 12, color: Color(0xFF64748B))),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.left,
              style: TextStyle(
                fontSize: highlight ? 14 : 12.5,
                fontWeight: highlight ? FontWeight.w900 : FontWeight.bold,
                color: highlight ? _indigo : const Color(0xFF0F172A),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _openBookingDialog(Map<String, dynamic> trip) async {
    if (!widget.api.hasTokens) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('يرجى تسجيل الدخول أولاً لإتمام حجز مقعد السفر'),
          backgroundColor: _primaryRed,
        ),
      );
      return;
    }

    final availableSeats = int.tryParse('${trip['available_seats'] ?? 0}') ?? 0;
    if (availableSeats <= 0 || _isExpired(trip)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('هذه الرحلة لم تعد متاحة للحجز حاليًا')),
      );
      return;
    }

    final maxSelectable = availableSeats > _maxSeatsPerBooking ? _maxSeatsPerBooking : availableSeats;
    int selectedSeats = 1;
    String paymentMethod = 'cash'; // cash | vodafone_cash | instapay
    String? proofDataUrl;
    Uint8List? proofBytes;
    bool submitting = false;
    final unitPrice = double.tryParse('${trip['price'] ?? 0}') ?? 0;
    final pickup = (trip['pickup_location'] ?? trip['from_city'] ?? '').toString();
    final captain = (trip['captain'] is Map)
        ? Map<String, dynamic>.from(trip['captain'] as Map)
        : <String, dynamic>{};

    final vfEnabled = _paymentSettings['vodafone_cash_enabled'] != false;
    final vfNumber = (_paymentSettings['vodafone_cash_number'] ?? '').toString().trim();
    final ipEnabled = _paymentSettings['instapay_enabled'] != false;
    final ipLink = (_paymentSettings['instapay_link'] ?? '').toString().trim();
    final ipQr = (_paymentSettings['instapay_qr_image_url'] ?? '').toString().trim();

    final createdTicket = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          final requiresProof = paymentMethod == 'vodafone_cash' || paymentMethod == 'instapay';
          final missingProof = requiresProof && (proofDataUrl == null || proofDataUrl!.trim().isEmpty);

          Future<void> pickProof(ImageSource source) async {
            try {
              final picked = await SafeCameraPicker.pickImage(source: source, maxWidth: 1200, imageQuality: 78);
              if (picked == null) return;
              final bytes = picked.bytes;
              final url = 'data:image/jpeg;base64,${base64Encode(bytes)}';
              setSheetState(() {
                proofBytes = bytes;
                proofDataUrl = url;
              });
            } catch (_) {}
          }

          return Directionality(
            textDirection: TextDirection.rtl,
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(
                18,
                18,
                18,
                MediaQuery.of(ctx).viewInsets.bottom + 20,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.confirmation_number_rounded, color: _indigo),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'تأكيد حجز مقعد السفر',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                        ),
                      ),
                      IconButton(
                        onPressed: submitting ? null : () => Navigator.pop(ctx),
                        icon: const Icon(Icons.close),
                      ),
                    ],
                  ),
                  const Divider(),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFFEEF2FF),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: const Color(0xFFC7D2FE)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${trip['from_city'] ?? ''} ← ${trip['to_city'] ?? ''}',
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF1E1B4B)),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'مكان التواجد: $pickup',
                          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'موعد الانطلاق: ${trip['departure_time'] ?? ''}',
                          style: const TextStyle(fontSize: 12.5, color: Color(0xFF475569)),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'السائق: ${captain['name'] ?? trip['captain_name'] ?? 'سائق معتمد'}',
                          style: const TextStyle(fontSize: 12.5, color: Color(0xFF475569)),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'عدد الأفراد المطلوب حجزهم (بحد أقصى 3 أفراد):',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: List.generate(maxSelectable, (idx) {
                      final n = idx + 1;
                      final isSel = selectedSeats == n;
                      return ChoiceChip(
                        label: Text('$n ${n == 1 ? 'فرد' : 'أفراد'}'),
                        selected: isSel,
                        selectedColor: _indigo,
                        labelStyle: TextStyle(
                          color: isSel ? Colors.white : const Color(0xFF1E293B),
                          fontWeight: FontWeight.bold,
                        ),
                        onSelected: submitting ? null : (_) => setSheetState(() => selectedSeats = n),
                      );
                    }),
                  ),
                  const SizedBox(height: 14),
                  const Text(
                    'طريقة الدفع:',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      ChoiceChip(
                        label: const Text('كاش عند الوصول'),
                        selected: paymentMethod == 'cash',
                        selectedColor: const Color(0xFF059669),
                        labelStyle: TextStyle(
                          color: paymentMethod == 'cash' ? Colors.white : const Color(0xFF1E293B),
                          fontWeight: FontWeight.bold,
                          fontSize: 12,
                        ),
                        onSelected: submitting
                            ? null
                            : (_) => setSheetState(() {
                                  paymentMethod = 'cash';
                                  proofBytes = null;
                                  proofDataUrl = null;
                                }),
                      ),
                      if (vfEnabled)
                        ChoiceChip(
                          label: const Text('فودافون كاش'),
                          selected: paymentMethod == 'vodafone_cash',
                          selectedColor: const Color(0xFFDC2626),
                          labelStyle: TextStyle(
                            color: paymentMethod == 'vodafone_cash' ? Colors.white : const Color(0xFF1E293B),
                            fontWeight: FontWeight.bold,
                            fontSize: 12,
                          ),
                          onSelected: submitting ? null : (_) => setSheetState(() => paymentMethod = 'vodafone_cash'),
                        ),
                      if (ipEnabled)
                        ChoiceChip(
                          label: const Text('إنستا باي InstaPay'),
                          selected: paymentMethod == 'instapay',
                          selectedColor: const Color(0xFF7C3AED),
                          labelStyle: TextStyle(
                            color: paymentMethod == 'instapay' ? Colors.white : const Color(0xFF1E293B),
                            fontWeight: FontWeight.bold,
                            fontSize: 12,
                          ),
                          onSelected: submitting ? null : (_) => setSheetState(() => paymentMethod = 'instapay'),
                        ),
                    ],
                  ),
                  if (paymentMethod == 'vodafone_cash') ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF2F2),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFFECACA)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text('رقم فودافون كاش:', style: TextStyle(fontSize: 11, color: Color(0xFF64748B))),
                                SelectableText(
                                  vfNumber.isNotEmpty ? vfNumber : 'لم يتم إضافة الرقم بعد',
                                  textDirection: TextDirection.ltr,
                                  style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15),
                                ),
                              ],
                            ),
                          ),
                          if (vfNumber.isNotEmpty)
                            TextButton.icon(
                              onPressed: () => _copyValue(vfNumber, 'رقم فودافون كاش'),
                              icon: const Icon(Icons.copy, size: 16),
                              label: const Text('نسخ'),
                            ),
                        ],
                      ),
                    ),
                  ],
                  if (paymentMethod == 'instapay') ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF5F3FF),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFDDD6FE)),
                      ),
                      child: Column(
                        children: [
                          if (ipQr.isNotEmpty) ...[
                            Builder(builder: (_) {
                              final qrBytes = _tryDecodeDataUrl(ipQr);
                              if (qrBytes != null) {
                                return Image.memory(qrBytes, width: 120, height: 120, fit: BoxFit.contain);
                              }
                              return Image.network(ipQr, width: 120, height: 120, fit: BoxFit.contain);
                            }),
                            const SizedBox(height: 6),
                          ],
                          Row(
                            children: [
                              Expanded(
                                child: SelectableText(
                                  ipLink.isNotEmpty ? ipLink : 'لم يتم إضافة رابط إنستا باي بعد',
                                  textDirection: TextDirection.ltr,
                                  style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12),
                                ),
                              ),
                              if (ipLink.isNotEmpty)
                                TextButton.icon(
                                  onPressed: () => _copyValue(ipLink, 'رابط إنستا باي'),
                                  icon: const Icon(Icons.copy, size: 16),
                                  label: const Text('نسخ'),
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                  if (requiresProof) ...[
                    const SizedBox(height: 10),
                    if (proofBytes != null)
                      Column(
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(10),
                            child: Image.memory(proofBytes!, height: 120, width: double.infinity, fit: BoxFit.cover),
                          ),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              const Text('تم إرفاق صورة التحويل ✓',
                                  style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold, color: Color(0xFF047857))),
                              TextButton.icon(
                                onPressed: () => setSheetState(() {
                                  proofBytes = null;
                                  proofDataUrl = null;
                                }),
                                icon: const Icon(Icons.delete_outline, color: _primaryRed, size: 16),
                                label: const Text('حذف', style: TextStyle(color: _primaryRed)),
                              ),
                            ],
                          ),
                        ],
                      )
                    else
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: () => pickProof(ImageSource.gallery),
                              icon: const Icon(Icons.photo_library_outlined, size: 17),
                              label: const Text('صورة الإيصال (معرض)', style: TextStyle(fontSize: 11.5)),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: () => pickProof(ImageSource.camera),
                              icon: const Icon(Icons.camera_alt_outlined, size: 17),
                              label: const Text('تصوير الإيصال', style: TextStyle(fontSize: 11.5)),
                            ),
                          ),
                        ],
                      ),
                  ],
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(9),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFFBEB),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: const Color(0xFFFDE68A)),
                    ),
                    child: const Text(
                      'سياسة الإلغاء: يمكن إلغاء التذكرة قبل موعد الانطلاق بـ 3 ساعات على الأقل.',
                      style: TextStyle(fontSize: 11, color: Color(0xFF92400E), fontWeight: FontWeight.w600),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('إجمالي التكلفة:', style: TextStyle(fontSize: 14, fontWeight: FontWeight.bold)),
                      Text(
                        '${(unitPrice * selectedSeats).toStringAsFixed(0)} ج.م',
                        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900, color: _indigo),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: submitting ? null : () => Navigator.pop(ctx),
                          style: OutlinedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(vertical: 13),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          child: const Text('إلغاء'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        flex: 2,
                        child: ElevatedButton.icon(
                          onPressed: (submitting || missingProof)
                              ? null
                              : () async {
                                  setSheetState(() => submitting = true);
                                  try {
                                    final res = await widget.api.bookTravelTrip(
                                      trip['id'].toString(),
                                      seatsBooked: selectedSeats,
                                      paymentMethod: paymentMethod,
                                      paymentProofImageUrl: proofDataUrl ?? '',
                                    );
                                    final rawTicket = res['ticket'] ?? res['booking'];
                                    final ticketMap = rawTicket is Map
                                        ? Map<String, dynamic>.from(rawTicket)
                                        : <String, dynamic>{};
                                    if (ctx.mounted) Navigator.pop(ctx, ticketMap);
                                  } catch (e) {
                                    setSheetState(() => submitting = false);
                                    if (mounted) {
                                      ScaffoldMessenger.of(context).showSnackBar(
                                        SnackBar(
                                          content: Text(e.toString().replaceFirst('Exception: ', '')),
                                          backgroundColor: _primaryRed,
                                        ),
                                      );
                                    }
                                  }
                                },
                          style: ElevatedButton.styleFrom(
                            backgroundColor: _indigo,
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(vertical: 13),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          icon: submitting
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                )
                              : const Icon(Icons.confirmation_number_outlined, size: 18),
                          label: Text(
                            submitting
                                ? 'جاري إصدار التذكرة...'
                                : (missingProof ? 'أرفق إيصال التحويل أولاً' : 'تأكيد وإصدار التذكرة'),
                            style: const TextStyle(fontWeight: FontWeight.bold),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );

    if (createdTicket != null && mounted) {
      await _loadAll();
      await widget.onRefresh?.call();
      if (!mounted) return;
      setState(() => _viewMode = 'my_bookings');
      await _showTicketDialog(createdTicket);
    }
  }

  Widget _buildTypeCard({
    required String type,
    required String title,
    required String subtitle,
    required IconData icon,
    required Color activeColor,
  }) {
    final isSelected = _travelType == type;
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () {
          if (_travelType == type) return;
          setState(() => _travelType = type);
          _loadTrips();
        },
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: isSelected ? activeColor.withOpacity(0.10) : Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: isSelected ? activeColor : const Color(0xFFE2E8F0),
              width: isSelected ? 1.8 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(icon, size: 20, color: isSelected ? activeColor : const Color(0xFF64748B)),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      title,
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 13,
                        color: isSelected ? activeColor : const Color(0xFF1E293B),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                subtitle,
                style: const TextStyle(fontSize: 11, color: Color(0xFF64748B)),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildTripCard(Map<String, dynamic> trip) {
    final isPrivate = trip['travel_type']?.toString() == 'private';
    final availSeats = int.tryParse('${trip['available_seats'] ?? 0}') ?? 0;
    final totalSeats = int.tryParse('${trip['total_seats'] ?? 4}') ?? 4;
    final price = double.tryParse('${trip['price'] ?? 0}') ?? 0;
    final pickup = (trip['pickup_location'] ?? trip['from_city'] ?? '').toString();
    final countdown = _formatCountdown(trip['departure_at']?.toString());
    final expired = _isExpired(trip);
    final canBook = availSeats > 0 && !expired;
    final captain = (trip['captain'] is Map)
        ? Map<String, dynamic>.from(trip['captain'] as Map)
        : <String, dynamic>{};
    final captainName = (captain['name'] ?? trip['captain_name'] ?? 'سائق معتمد').toString();
    final captainRating = (captain['rating'] ?? trip['captain_rating'] ?? 5.0).toString();
    final plate = (captain['plate_number'] ?? trip['plate_number'] ?? '').toString();
    final carModel = (trip['car_model'] ?? captain['vehicle_type'] ?? 'سيارة مجهزة').toString();
    final notes = (trip['notes'] ?? '').toString().trim();

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      elevation: 1,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: Color(0xFFE2E8F0)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: isPrivate ? const Color(0xFFFEF3C7) : const Color(0xFFE0E7FF),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(
                        isPrivate ? 'رحلة خاصة' : 'رحلة عامة',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.bold,
                          color: isPrivate ? const Color(0xFF92400E) : const Color(0xFF3730A3),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      carModel.isEmpty ? 'سيارة مجهزة' : carModel,
                      style: const TextStyle(fontSize: 12, color: Color(0xFF64748B), fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
                Text(
                  '${price.toStringAsFixed(0)} ج.م / فرد',
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: _indigo),
                ),
              ],
            ),
            const Divider(height: 18),
            Row(
              children: [
                const Icon(Icons.route_rounded, size: 18, color: Color(0xFF059669)),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    '${trip['from_city'] ?? ''}  ←  ${trip['to_city'] ?? ''}',
                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF0F172A)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                const Icon(Icons.location_on_outlined, size: 16, color: _indigo),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    'مكان التواجد: $pickup',
                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Color(0xFF1E293B)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 5),
            Row(
              children: [
                const Icon(Icons.schedule_rounded, size: 16, color: Color(0xFF64748B)),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    'موعد الانطلاق: ${trip['departure_time'] ?? ''}',
                    style: const TextStyle(fontSize: 12.5, color: Color(0xFF475569)),
                  ),
                ),
              ],
            ),
            if (countdown.isNotEmpty) ...[
              const SizedBox(height: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: expired ? const Color(0xFFFEF2F2) : const Color(0xFFFFFBEB),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: expired ? const Color(0xFFFECACA) : const Color(0xFFFDE68A)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.timer_outlined, size: 14, color: expired ? _primaryRed : _amber),
                    const SizedBox(width: 5),
                    Text(
                      countdown,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.bold,
                        color: expired ? _primaryRed : const Color(0xFF92400E),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    const Icon(Icons.event_seat_rounded, size: 16, color: _indigo),
                    const SizedBox(width: 6),
                    Text(
                      'متاح $availSeats من $totalSeats فرد (حد أقصى 3)',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                    ),
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    color: canBook ? const Color(0xFFECFDF5) : const Color(0xFFFEF2F2),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    canBook ? 'متاح للحجز' : (expired ? 'منتهي' : 'مكتمل'),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      color: canBook ? const Color(0xFF047857) : _primaryRed,
                    ),
                  ),
                ),
              ],
            ),
            if (notes.isNotEmpty) ...[
              const SizedBox(height: 8),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFFF8FAFC),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                ),
                child: Text(notes, style: const TextStyle(fontSize: 12, color: Color(0xFF475569))),
              ),
            ],
            const Divider(height: 18),
            Row(
              children: [
                CircleAvatar(
                  radius: 18,
                  backgroundColor: const Color(0xFFEEF2FF),
                  child: Text(
                    captainName.isNotEmpty ? captainName.characters.first : 'ك',
                    style: const TextStyle(fontWeight: FontWeight.bold, color: _indigo),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(captainName, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12.5)),
                      Row(
                        children: [
                          const Icon(Icons.star, size: 13, color: Color(0xFFF59E0B)),
                          const SizedBox(width: 2),
                          Text(
                            '$captainRating${plate.isNotEmpty ? ' • $plate' : ''}',
                            style: const TextStyle(fontSize: 11, color: Color(0xFF64748B)),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                ElevatedButton(
                  onPressed: canBook ? () => _openBookingDialog(trip) : null,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _indigo,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: const Color(0xFFCBD5E1),
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                  child: Text(
                    canBook ? 'احجز الآن' : (expired ? 'انتهى' : 'مكتمل'),
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildBookingCard(Map<String, dynamic> b) {
    final isPrivate = b['travel_type']?.toString() == 'private';
    final captainPhone = (b['captain_phone'] ?? '').toString().trim();
    final totalPrice = double.tryParse('${b['total_price'] ?? 0}') ?? 0;
    final ticketNo = (b['ticket_number'] ?? '').toString();
    final pickup = (b['pickup_location'] ?? b['from_city'] ?? '').toString();
    final paymentLabel = (b['payment_method_label_ar'] ?? 'كاش عند الوصول').toString();
    final status = (b['status'] ?? 'confirmed').toString();
    final isConfirmed = status == 'confirmed';
    final canCancel = isConfirmed && b['can_customer_cancel'] == true;

    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: isConfirmed ? const Color(0xFFE2E8F0) : const Color(0xFFFECACA)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: isPrivate ? const Color(0xFFFEF3C7) : const Color(0xFFE0E7FF),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        isPrivate ? 'رحلة خاصة' : 'رحلة عامة',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.bold,
                          color: isPrivate ? const Color(0xFF92400E) : const Color(0xFF3730A3),
                        ),
                      ),
                    ),
                    if (ticketNo.isNotEmpty)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF1F5F9),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          ticketNo,
                          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Color(0xFF334155)),
                        ),
                      ),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: const Color(0xFFECFDF5),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        paymentLabel,
                        style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.bold, color: Color(0xFF047857)),
                      ),
                    ),
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                  decoration: BoxDecoration(
                    color: isConfirmed ? const Color(0xFFECFDF5) : const Color(0xFFFEF2F2),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Text(
                    isConfirmed
                        ? 'مؤكد ✓'
                        : (status == 'cancelled_by_captain' ? 'ملغاة من السائق' : 'ملغاة من العميل'),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      color: isConfirmed ? const Color(0xFF047857) : _primaryRed,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              '${b['from_city'] ?? ''} ← ${b['to_city'] ?? ''}',
              style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 4),
            Text(
              'مكان التواجد: $pickup',
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
            ),
            const SizedBox(height: 3),
            Text(
              'موعد الانطلاق: ${b['departure_time'] ?? ''} • الأفراد: ${b['seats_booked'] ?? 1}',
              style: const TextStyle(fontSize: 12, color: Color(0xFF475569)),
            ),
            const SizedBox(height: 6),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(
                    'السائق: ${b['captain_name'] ?? ''}${b['car_model'] != null && '${b['car_model']}'.isNotEmpty ? ' • ${b['car_model']}' : ''}',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF334155), fontWeight: FontWeight.w600),
                  ),
                ),
                Text(
                  '${totalPrice.toStringAsFixed(0)} ج.م',
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: _indigo),
                ),
              ],
            ),
            if (!isConfirmed && (b['cancel_reason'] ?? '').toString().trim().isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                'سبب الإلغاء: ${b['cancel_reason']}',
                style: const TextStyle(fontSize: 11, color: _primaryRed, fontWeight: FontWeight.w600),
              ),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: () => _showTicketDialog(b),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _indigo,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    icon: const Icon(Icons.confirmation_number_outlined, size: 16),
                    label: const Text('عرض التذكرة', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _downloadingBookingId == (b['id'] ?? '').toString()
                        ? null
                        : () => _downloadTicket(b),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _indigo,
                      side: const BorderSide(color: _indigo),
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    icon: _downloadingBookingId == (b['id'] ?? '').toString()
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2, color: _indigo),
                          )
                        : const Icon(Icons.download_rounded, size: 16),
                    label: const Text('تنزيل التذكرة', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                  ),
                ),
              ],
            ),
            if (canCancel || captainPhone.isNotEmpty) ...[
              const SizedBox(height: 8),
              Row(
                children: [
                  if (canCancel)
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _confirmCancelBooking(b),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: _primaryRed,
                          side: const BorderSide(color: _primaryRed),
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                        icon: const Icon(Icons.cancel_outlined, size: 16),
                        label: const Text('إلغاء التذكرة', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                      ),
                    ),
                  if (canCancel && captainPhone.isNotEmpty) const SizedBox(width: 8),
                  if (captainPhone.isNotEmpty)
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _callCaptain(captainPhone),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xFF059669),
                          side: const BorderSide(color: Color(0xFF059669)),
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                        icon: const Icon(Icons.call, size: 16),
                        label: const Text('اتصال بالسائق', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                      ),
                    ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final content = ListView(
      padding: EdgeInsets.all(widget.embedded ? 0 : 14),
      shrinkWrap: widget.embedded,
      physics: widget.embedded ? const NeverScrollableScrollPhysics() : const AlwaysScrollableScrollPhysics(),
      children: [
        if (!widget.embedded) ...[
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              gradient: const LinearGradient(colors: [_indigo, Color(0xFF312E81)]),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              children: [
                const Icon(Icons.commute_rounded, color: Colors.white, size: 30),
                const SizedBox(width: 12),
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'حجز للسفر بين المحافظات والمدن',
                        style: TextStyle(color: Colors.white, fontSize: 15.5, fontWeight: FontWeight.bold),
                      ),
                      SizedBox(height: 3),
                      Text(
                        'احجز حتى 3 أفراد واحصل على تذكرتك الرسمية فورًا',
                        style: TextStyle(color: Colors.white70, fontSize: 11.5),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: _loadAll,
                  icon: const Icon(Icons.refresh, color: Colors.white),
                  tooltip: 'تحديث الرحلات',
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],

        // Browse vs My Bookings switcher
        Container(
          padding: const EdgeInsets.all(4),
          decoration: BoxDecoration(
            color: const Color(0xFFF1F5F9),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            children: [
              Expanded(
                child: InkWell(
                  borderRadius: BorderRadius.circular(9),
                  onTap: () => setState(() => _viewMode = 'browse'),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    decoration: BoxDecoration(
                      color: _viewMode == 'browse' ? Colors.white : Colors.transparent,
                      borderRadius: BorderRadius.circular(9),
                      boxShadow: _viewMode == 'browse'
                          ? const [BoxShadow(color: Color(0x14000000), blurRadius: 4, offset: Offset(0, 1))]
                          : null,
                    ),
                    child: Center(
                      child: Text(
                        'تصفح الرحلات المتاحة',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.bold,
                          color: _viewMode == 'browse' ? _indigo : const Color(0xFF475569),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              Expanded(
                child: InkWell(
                  borderRadius: BorderRadius.circular(9),
                  onTap: () {
                    setState(() => _viewMode = 'my_bookings');
                    _loadBookings();
                  },
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    decoration: BoxDecoration(
                      color: _viewMode == 'my_bookings' ? Colors.white : Colors.transparent,
                      borderRadius: BorderRadius.circular(9),
                      boxShadow: _viewMode == 'my_bookings'
                          ? const [BoxShadow(color: Color(0x14000000), blurRadius: 4, offset: Offset(0, 1))]
                          : null,
                    ),
                    child: Center(
                      child: Text(
                        'تذاكري وحجوزاتي (${_bookings.length})',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.bold,
                          color: _viewMode == 'my_bookings' ? _indigo : const Color(0xFF475569),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        if (_viewMode == 'browse') ...[
          Row(
            children: [
              _buildTypeCard(
                type: 'public',
                title: 'رحلات سفر عامة',
                subtitle: 'مقاعد جماعية للحجز الفوري',
                icon: Icons.groups_rounded,
                activeColor: _indigo,
              ),
              const SizedBox(width: 10),
              _buildTypeCard(
                type: 'private',
                title: 'رحلات سفر خاصة',
                subtitle: 'سائقون معتمدون خصيصًا',
                icon: Icons.verified_user_rounded,
                activeColor: _amber,
              ),
            ],
          ),
          const SizedBox(height: 12),

          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xFFE2E8F0)),
            ),
            child: Column(
              children: [
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _fromCtrl,
                        decoration: InputDecoration(
                          labelText: 'مدينة الانطلاق (من)',
                          hintText: 'مثال: المنزلة',
                          isDense: true,
                          border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: _toCtrl,
                        decoration: InputDecoration(
                          labelText: 'مدينة الوصول (إلى)',
                          hintText: 'مثال: القاهرة',
                          isDense: true,
                          border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton.icon(
                    onPressed: _loadTrips,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _indigo,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    icon: const Icon(Icons.search, size: 18),
                    label: const Text('بحث عن رحلات السفر', style: TextStyle(fontWeight: FontWeight.bold)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          if (_loadingTrips)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 36),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_errorMsg != null)
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: const Color(0xFFFEF2F2),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: const Color(0xFFFECACA)),
              ),
              child: Column(
                children: [
                  Text(_errorMsg!, style: const TextStyle(color: _primaryRed, fontSize: 13)),
                  const SizedBox(height: 8),
                  OutlinedButton(onPressed: _loadTrips, child: const Text('إعادة المحاولة')),
                ],
              ),
            )
          else if (_trips.isEmpty)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 34),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: Column(
                children: [
                  const Icon(Icons.directions_car_outlined, size: 46, color: Color(0xFFCBD5E1)),
                  const SizedBox(height: 10),
                  Text(
                    'لا توجد رحلات سفر ${_travelType == 'private' ? 'خاصة' : 'عامة'} متاحة حاليًا',
                    textAlign: TextAlign.center,
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: Color(0xFF1E293B)),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'جرّب البحث بمدن أخرى أو التبديل بين الرحلات العامة والخاصة.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
                  ),
                ],
              ),
            )
          else
            ..._trips.map(_buildTripCard),
        ] else ...[
          if (!widget.api.hasTokens)
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: const Column(
                children: [
                  Icon(Icons.lock_outline, size: 40, color: Color(0xFF94A3B8)),
                  SizedBox(height: 8),
                  Text(
                    'سجّل الدخول لعرض تذاكر وحجوزات السفر الخاصة بك',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5),
                  ),
                ],
              ),
            )
          else if (_loadingBookings)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 36),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_bookings.isEmpty)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 34),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: const Column(
                children: [
                  Icon(Icons.confirmation_number_outlined, size: 42, color: Color(0xFFCBD5E1)),
                  SizedBox(height: 10),
                  Text(
                    'ليس لديك أي تذاكر سفر مسجلة حاليًا',
                    style: TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: Color(0xFF1E293B)),
                  ),
                ],
              ),
            )
          else
            ..._bookings.map(_buildBookingCard),
        ],
      ],
    );

    if (widget.embedded) {
      return content;
    }

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: content,
    );
  }
}
