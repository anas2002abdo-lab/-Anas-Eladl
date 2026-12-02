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

  String _travelType = 'public'; // 'public' | 'private'
  String _viewMode = 'browse'; // 'browse' | 'my_bookings'

  final TextEditingController _fromCtrl = TextEditingController();
  final TextEditingController _toCtrl = TextEditingController();

  List<Map<String, dynamic>> _trips = [];
  List<Map<String, dynamic>> _bookings = [];
  bool _loadingTrips = true;
  bool _loadingBookings = false;
  String? _errorMsg;

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  @override
  void dispose() {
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
    if (availableSeats <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('هذه الرحلة مكتملة الحجز حاليًا')),
      );
      return;
    }

    final maxSelectable = availableSeats > 6 ? 6 : availableSeats;
    int selectedSeats = 1;
    bool submitting = false;
    final unitPrice = double.tryParse('${trip['price'] ?? 0}') ?? 0;
    final captain = (trip['captain'] is Map)
        ? Map<String, dynamic>.from(trip['captain'] as Map)
        : <String, dynamic>{};

    final confirmed = await showModalBottomSheet<bool>(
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
                      onPressed: submitting ? null : () => Navigator.pop(ctx, false),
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
                        'موعد السفر: ${trip['departure_time'] ?? ''}',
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
                const Text('عدد المقاعد المطلوبة:', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: List.generate(maxSelectable, (idx) {
                    final n = idx + 1;
                    final isSel = selectedSeats == n;
                    return ChoiceChip(
                      label: Text('$n ${n == 1 ? 'مقعد' : 'مقاعد'}'),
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
                        onPressed: submitting ? null : () => Navigator.pop(ctx, false),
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
                                  await widget.api.bookTravelTrip(
                                    trip['id'].toString(),
                                    seatsBooked: selectedSeats,
                                  );
                                  if (ctx.mounted) Navigator.pop(ctx, true);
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
                            : const Icon(Icons.check_circle_outline, size: 18),
                        label: Text(
                          submitting ? 'جاري التأكيد...' : 'تأكيد حجز المقعد',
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

    if (confirmed == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('تم تأكيد حجز رحلة السفر بنجاح ✓'),
          backgroundColor: Color(0xFF059669),
        ),
      );
      await _loadAll();
      await widget.onRefresh?.call();
      if (mounted) {
        setState(() => _viewMode = 'my_bookings');
      }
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
                  '${price.toStringAsFixed(0)} ج.م',
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: _indigo),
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
                    style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.bold, color: Color(0xFF0F172A)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                const Icon(Icons.schedule_rounded, size: 16, color: Color(0xFF64748B)),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    'موعد السفر: ${trip['departure_time'] ?? ''}',
                    style: const TextStyle(fontSize: 12.5, color: Color(0xFF475569)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    const Icon(Icons.event_seat_rounded, size: 16, color: _indigo),
                    const SizedBox(width: 6),
                    Text(
                      'المقاعد المتاحة: $availSeats من $totalSeats',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF334155)),
                    ),
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    color: availSeats > 0 ? const Color(0xFFECFDF5) : const Color(0xFFFEF2F2),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    availSeats > 0 ? 'مفعّل وجاهز' : 'مكتمل',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      color: availSeats > 0 ? const Color(0xFF047857) : _primaryRed,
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
                  onPressed: availSeats > 0 ? () => _openBookingDialog(trip) : null,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _indigo,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: const Color(0xFFCBD5E1),
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                  child: Text(
                    availSeats > 0 ? 'حجز مقعد' : 'مكتمل الحجز',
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
              'موعد السفر: ${b['departure_time'] ?? ''} • المقاعد: ${b['seats_booked'] ?? 1}',
              style: const TextStyle(fontSize: 12, color: Color(0xFF475569)),
            ),
            const SizedBox(height: 4),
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
            if (captainPhone.isNotEmpty) ...[
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => _callCaptain(captainPhone),
                  icon: const Icon(Icons.call, size: 16, color: Color(0xFF059669)),
                  label: Text('اتصال بالسائق ($captainPhone)', style: const TextStyle(fontSize: 12)),
                ),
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
                        'اختر رحلات سفر عامة أو خاصة مع سائقين معتمدين',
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
                        'حجوزاتي المسجلة (${_bookings.length})',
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
          // Public vs Private selector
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

          // Search filters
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
                    'سجّل الدخول لعرض حجوزات السفر الخاصة بك',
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
                  Icon(Icons.calendar_today_outlined, size: 42, color: Color(0xFFCBD5E1)),
                  SizedBox(height: 10),
                  Text(
                    'ليس لديك أي حجوزات سفر مسجلة حاليًا',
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
