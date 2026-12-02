import 'dart:async';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api_client.dart';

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

  List<Map<String, dynamic>> _trips = [];
  List<Map<String, dynamic>> _bookings = [];
  bool _loadingTrips = true;
  bool _loadingBookings = false;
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
    ]);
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
                              color: const Color(0xFF10B981),
                              borderRadius: BorderRadius.circular(20),
                            ),
                            child: const Text(
                              'حجز مؤكد ✓',
                              style: TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.bold),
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
                      // Passenger Info Section
                      const Text(
                        'بيانات الراكب (الحاجز)',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold, color: _indigo),
                      ),
                      const SizedBox(height: 6),
                      _ticketRow('الاسم', customerName),
                      if (customerPhone.isNotEmpty) _ticketRow('رقم الهاتف', customerPhone),
                      _ticketRow('عدد الأفراد المحجوزين', '$seatsBooked ${seatsBooked == 1 ? 'فرد' : 'أفراد'}'),
                      _ticketRow('إجمالي الأجرة', '${totalPrice.toStringAsFixed(0)} ج.م', highlight: true),

                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 10),
                        child: Divider(thickness: 1),
                      ),

                      // Trip Info Section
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

                      // Captain & Vehicle Info Section
                      const Text(
                        'بيانات السائق والمركبة',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold, color: _indigo),
                      ),
                      const SizedBox(height: 6),
                      _ticketRow('اسم السائق', captainName.isNotEmpty ? captainName : 'سائق معتمد'),
                      if (captainPhone.isNotEmpty) _ticketRow('هاتف السائق', captainPhone),
                      if (carModel.isNotEmpty) _ticketRow('المركبة', carModel),
                      if (plate.isNotEmpty) _ticketRow('رقم اللوحة', plate),

                      const SizedBox(height: 16),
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
    bool submitting = false;
    final unitPrice = double.tryParse('${trip['price'] ?? 0}') ?? 0;
    final pickup = (trip['pickup_location'] ?? trip['from_city'] ?? '').toString();
    final captain = (trip['captain'] is Map)
        ? Map<String, dynamic>.from(trip['captain'] as Map)
        : <String, dynamic>{};

    final createdTicket = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) => Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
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
                const SizedBox(height: 14),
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
                const SizedBox(height: 16),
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
                const SizedBox(height: 16),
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
                        onPressed: submitting
                            ? null
                            : () async {
                                setSheetState(() => submitting = true);
                                try {
                                  final res = await widget.api.bookTravelTrip(
                                    trip['id'].toString(),
                                    seatsBooked: selectedSeats,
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
                          submitting ? 'جاري إصدار التذكرة...' : 'تأكيد وإصدار التذكرة',
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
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

    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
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
                Wrap(
                  spacing: 6,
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
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                  decoration: BoxDecoration(
                    color: const Color(0xFFECFDF5),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: const Text(
                    'مؤكد ✓',
                    style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Color(0xFF047857)),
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
                if (captainPhone.isNotEmpty) ...[
                  const SizedBox(width: 8),
                  OutlinedButton.icon(
                    onPressed: () => _callCaptain(captainPhone),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: const Color(0xFF059669),
                      side: const BorderSide(color: Color(0xFF059669)),
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    icon: const Icon(Icons.call, size: 16),
                    label: const Text('اتصال', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                  ),
                ],
              ],
            ),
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
