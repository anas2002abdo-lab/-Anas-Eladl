import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/api_client.dart';

class CaptainTravelScreen extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final Map<String, dynamic> captain;
  final Future<void> Function() onRefresh;

  const CaptainTravelScreen({
    super.key,
    required this.api,
    required this.captain,
    required this.onRefresh,
  });

  @override
  State<CaptainTravelScreen> createState() => _CaptainTravelScreenState();
}

class _CaptainTravelScreenState extends State<CaptainTravelScreen> {
  static const Color _primaryRed = Color(0xFFA92224);
  static const Color _indigo = Color(0xFF4F46E5);
  static const Color _amber = Color(0xFFD97706);

  bool _canPrivate = false;
  bool _canPublic = false;
  String _selectedType = 'public'; // 'public' | 'private'
  int _totalSeats = 4;
  DateTime _departureDateTime = DateTime.now().add(const Duration(hours: 2));

  final TextEditingController _fromCtrl = TextEditingController(text: 'المنزلة');
  final TextEditingController _toCtrl = TextEditingController();
  final TextEditingController _pickupCtrl = TextEditingController();
  final TextEditingController _priceCtrl = TextEditingController();
  final TextEditingController _carModelCtrl = TextEditingController();
  final TextEditingController _notesCtrl = TextEditingController();

  List<Map<String, dynamic>> _trips = [];
  double _platformCommissionRate = 10;
  bool _loading = true;
  bool _publishing = false;
  String? _endingTripId;
  String? _removingBookingId;
  DateTime _now = DateTime.now();
  Timer? _tickTimer;

  bool _isTruthy(dynamic v) => v == true || v == 1 || v == '1' || v == 'true';

  @override
  void initState() {
    super.initState();
    _syncPermsFromCaptain(widget.captain);
    _carModelCtrl.text = (widget.captain['vehicle_model'] ?? '').toString();
    _loadTrips();
    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _now = DateTime.now());
    });
  }

  @override
  void didUpdateWidget(covariant CaptainTravelScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncPermsFromCaptain(widget.captain);
  }

  @override
  void dispose() {
    _tickTimer?.cancel();
    _fromCtrl.dispose();
    _toCtrl.dispose();
    _pickupCtrl.dispose();
    _priceCtrl.dispose();
    _carModelCtrl.dispose();
    _notesCtrl.dispose();
    super.dispose();
  }

  void _syncPermsFromCaptain(Map<String, dynamic> cap) {
    final p = _isTruthy(cap['can_publish_private_travel']);
    final pub = _isTruthy(cap['can_publish_public_travel']);
    _canPrivate = p;
    _canPublic = pub;
    if (_selectedType == 'public' && !pub && p) {
      _selectedType = 'private';
    } else if (_selectedType == 'private' && !p && pub) {
      _selectedType = 'public';
    }
  }

  Future<void> _loadTrips() async {
    if (mounted) setState(() => _loading = true);
    try {
      final res = await widget.api.getCaptainTravelTrips();
      if (!mounted) return;
      final perms = res['permissions'];
      if (perms is Map) {
        _canPrivate = _isTruthy(perms['can_publish_private_travel']);
        _canPublic = _isTruthy(perms['can_publish_public_travel']);
        if (_selectedType == 'public' && !_canPublic && _canPrivate) {
          _selectedType = 'private';
        } else if (_selectedType == 'private' && !_canPrivate && _canPublic) {
          _selectedType = 'public';
        }
      }
      final commRate = double.tryParse('${res['platform_commission_rate'] ?? ''}');
      final raw = (res['travel_trips'] as List?) ?? [];
      setState(() {
        if (commRate != null && commRate >= 0) {
          _platformCommissionRate = commRate;
        }
        _trips = raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    }
  }

  String _formatDateTimeArabic(DateTime dt) {
    final local = dt.toLocal();
    final d = '${local.year}/${local.month.toString().padLeft(2, '0')}/${local.day.toString().padLeft(2, '0')}';
    final hour12 = local.hour == 0 ? 12 : (local.hour > 12 ? local.hour - 12 : local.hour);
    final period = local.hour >= 12 ? 'م' : 'ص';
    final t = '${hour12.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')} $period';
    return '$d - $t';
  }

  String _formatCountdown(String? iso) {
    if (iso == null || iso.trim().isEmpty) return '';
    final target = DateTime.tryParse(iso)?.toLocal();
    if (target == null) return '';
    final diff = target.difference(_now);
    if (diff.isNegative || diff.inSeconds <= 0) return 'انتهى الموعد';
    final days = diff.inDays;
    final hours = diff.inHours % 24;
    final mins = diff.inMinutes % 60;
    final secs = diff.inSeconds % 60;
    if (days > 0) {
      return 'متبقي $days يوم و $hours س و $mins د';
    }
    return 'متبقي ${hours.toString().padLeft(2, '0')}:${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }

  Future<void> _pickDepartureDateTime() async {
    final now = DateTime.now();
    final pickedDate = await showDatePicker(
      context: context,
      initialDate: _departureDateTime.isAfter(now) ? _departureDateTime : now,
      firstDate: now,
      lastDate: now.add(const Duration(days: 30)),
    );
    if (pickedDate == null || !mounted) return;
    final pickedTime = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_departureDateTime),
    );
    if (pickedTime == null || !mounted) return;
    final combined = DateTime(
      pickedDate.year,
      pickedDate.month,
      pickedDate.day,
      pickedTime.hour,
      pickedTime.minute,
    );
    if (!combined.isAfter(DateTime.now().add(const Duration(minutes: 1)))) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('يجب اختيار موعد انطلاق قادم (بعد الوقت الحالي)'),
          backgroundColor: _primaryRed,
        ),
      );
      return;
    }
    setState(() => _departureDateTime = combined);
  }

  Future<void> _publishAnnouncement() async {
    final fromCity = _fromCtrl.text.trim();
    final toCity = _toCtrl.text.trim();
    final pickup = _pickupCtrl.text.trim();
    final price = double.tryParse(_priceCtrl.text.trim()) ?? 0;

    if (fromCity.isEmpty || toCity.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('يرجى إدخال مدينة الانطلاق ومدينة الوصول')),
      );
      return;
    }
    if (pickup.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('يرجى تحديد مكان التواجد والتجمع للركاب')),
      );
      return;
    }
    if (price <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('يرجى إدخال أجرة صحيحة للفرد')),
      );
      return;
    }
    if (!_departureDateTime.isAfter(DateTime.now().add(const Duration(minutes: 1)))) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('موعد الانطلاق يجب أن يكون في وقت قادم')),
      );
      return;
    }

    setState(() => _publishing = true);
    try {
      await widget.api.createCaptainTravelTrip(
        travelType: _selectedType,
        fromCity: fromCity,
        toCity: toCity,
        pickupLocation: pickup,
        departureTime: _formatDateTimeArabic(_departureDateTime),
        departureAtIso: _departureDateTime.toUtc().toIso8601String(),
        price: price,
        totalSeats: _totalSeats,
        carModel: _carModelCtrl.text.trim(),
        notes: _notesCtrl.text.trim(),
      );
      if (!mounted) return;
      _toCtrl.clear();
      _pickupCtrl.clear();
      _priceCtrl.clear();
      _notesCtrl.clear();
      setState(() {
        _departureDateTime = DateTime.now().add(const Duration(hours: 2));
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('تم نشر إعلان السفر بنجاح ✓ سيظهر للعملاء حتى موعد الانطلاق أو اكتمال المقاعد'),
          backgroundColor: Color(0xFF059669),
        ),
      );
      await _loadTrips();
      await widget.onRefresh();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: _primaryRed,
        ),
      );
    } finally {
      if (mounted) setState(() => _publishing = false);
    }
  }

  Future<void> _confirmEndEarly(Map<String, dynamic> trip) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('إنهاء إعلان السفر مبكرًا'),
          content: Text(
            'هل تريد إنهاء إعلان الرحلة (${trip['from_city']} ← ${trip['to_city']}) وإيقاف استقبال أي حجوزات جديدة الآن؟',
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('نعم، إنهاء الإعلان'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || !mounted) return;

    final id = trip['id'].toString();
    setState(() => _endingTripId = id);
    try {
      await widget.api.updateCaptainTravelTripStatus(id, 'ended');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('تم إنهاء إعلان السفر قبل موعده بنجاح'),
          backgroundColor: Color(0xFF059669),
        ),
      );
      await _loadTrips();
      await widget.onRefresh();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', '')), backgroundColor: _primaryRed),
      );
    } finally {
      if (mounted) setState(() => _endingTripId = null);
    }
  }

  Future<void> _confirmRemovePassenger(Map<String, dynamic> trip, Map<String, dynamic> booking) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('مسح / إلغاء حجز الراكب'),
          content: Text(
            'هل تريد مسح الراكب (${booking['customer_name'] ?? 'عميل'}) وإعادة مقاعده (${booking['seats_booked'] ?? 1}) للحجز مرة أخرى؟',
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('تأكيد المسح'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || !mounted) return;

    final bookingId = booking['id'].toString();
    setState(() => _removingBookingId = bookingId);
    try {
      final res = await widget.api.removeTravelBooking(trip['id'].toString(), bookingId);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text((res['message'] ?? 'تم مسح الراكب من الرحلة بنجاح').toString()),
          backgroundColor: const Color(0xFF059669),
        ),
      );
      await _loadTrips();
      await widget.onRefresh();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', '')), backgroundColor: _primaryRed),
      );
    } finally {
      if (mounted) setState(() => _removingBookingId = null);
    }
  }

  (String, Color, Color) _statusBadge(String status) {
    switch (status) {
      case 'active':
        return ('مفعّل ويستقبل حجوزات', const Color(0xFFECFDF5), const Color(0xFF047857));
      case 'full':
        return ('مكتمل العدد', const Color(0xFFEEF2FF), const Color(0xFF3730A3));
      case 'expired':
        return ('انتهى موعد الانطلاق', const Color(0xFFF1F5F9), const Color(0xFF475569));
      case 'ended':
      case 'cancelled':
        return ('تم إنهاؤه مبكرًا', const Color(0xFFFEF2F2), const Color(0xFFB91C1C));
      case 'completed':
        return ('رحلة مكتملة', const Color(0xFFECFDF5), const Color(0xFF065F46));
      default:
        return (status, const Color(0xFFF1F5F9), const Color(0xFF475569));
    }
  }

  @override
  Widget build(BuildContext context) {
    final canAny = _canPrivate || _canPublic;

    return RefreshIndicator(
      onRefresh: () async {
        await widget.onRefresh();
        await _loadTrips();
      },
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          // Header banner
          Container(
            padding: const EdgeInsets.all(15),
            decoration: BoxDecoration(
              gradient: const LinearGradient(colors: [_indigo, Color(0xFF312E81)]),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              children: [
                const Icon(Icons.commute_rounded, color: Colors.white, size: 30),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'إعلانات رحلات السفر (بين المحافظات)',
                        style: TextStyle(color: Colors.white, fontSize: 15.5, fontWeight: FontWeight.bold),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        canAny
                            ? 'انشر إعلان رحلتك بمدة زمنية محددة (عمولة المنصة الحالية: ${_platformCommissionRate.toStringAsFixed(0)}%)'
                            : 'حسابك غير مصرح له بنشر رحلات السفر حاليًا',
                        style: const TextStyle(color: Colors.white70, fontSize: 11.5),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: _loadTrips,
                  icon: const Icon(Icons.refresh, color: Colors.white),
                  tooltip: 'تحديث',
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          if (!canAny)
            Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                color: const Color(0xFFFEF3C7),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFFCD34D)),
              ),
              child: const Column(
                children: [
                  Icon(Icons.lock_outline, size: 36, color: _amber),
                  SizedBox(height: 8),
                  Text(
                    'صلاحية نشر إعلانات السفر غير مفعّلة لحسابك حاليًا',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14, color: Color(0xFF92400E)),
                  ),
                  SizedBox(height: 4),
                  Text(
                    'تواصل مع إدارة اطلبها لتفعيل صلاحية السفر العام أو الخاص على حسابك.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: Color(0xFF78350F)),
                  ),
                ],
              ),
            )
          else ...[
            // Publish Form Card
            Card(
              elevation: 1,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: const BorderSide(color: Color(0xFFE2E8F0)),
              ),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Row(
                      children: [
                        Icon(Icons.campaign_rounded, color: _indigo, size: 20),
                        SizedBox(width: 8),
                        Text(
                          'نشر إعلان رحلة سفر جديد',
                          style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),

                    // Type Selector (Private vs Public)
                    const Text('نوع رحلة السفر:', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        if (_canPublic)
                          Expanded(
                            child: InkWell(
                              borderRadius: BorderRadius.circular(12),
                              onTap: () => setState(() => _selectedType = 'public'),
                              child: Container(
                                padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 10),
                                decoration: BoxDecoration(
                                  color: _selectedType == 'public' ? const Color(0xFFEEF2FF) : Colors.white,
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(
                                    color: _selectedType == 'public' ? _indigo : const Color(0xFFCBD5E1),
                                    width: _selectedType == 'public' ? 1.8 : 1,
                                  ),
                                ),
                                child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    Icon(Icons.groups_rounded,
                                        size: 18, color: _selectedType == 'public' ? _indigo : Colors.black54),
                                    const SizedBox(width: 6),
                                    Text(
                                      'رحلة عامة',
                                      style: TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 12.5,
                                        color: _selectedType == 'public' ? _indigo : Colors.black87,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        if (_canPublic && _canPrivate) const SizedBox(width: 8),
                        if (_canPrivate)
                          Expanded(
                            child: InkWell(
                              borderRadius: BorderRadius.circular(12),
                              onTap: () => setState(() => _selectedType = 'private'),
                              child: Container(
                                padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 10),
                                decoration: BoxDecoration(
                                  color: _selectedType == 'private' ? const Color(0xFFFEF3C7) : Colors.white,
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(
                                    color: _selectedType == 'private' ? _amber : const Color(0xFFCBD5E1),
                                    width: _selectedType == 'private' ? 1.8 : 1,
                                  ),
                                ),
                                child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    Icon(Icons.verified_user_rounded,
                                        size: 18, color: _selectedType == 'private' ? _amber : Colors.black54),
                                    const SizedBox(width: 6),
                                    Text(
                                      'رحلة خاصة',
                                      style: TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 12.5,
                                        color: _selectedType == 'private' ? const Color(0xFF92400E) : Colors.black87,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 12),

                    // From & To Cities
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _fromCtrl,
                            decoration: InputDecoration(
                              labelText: 'من مدينة',
                              hintText: 'المنزلة',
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
                              labelText: 'إلى مدينة',
                              hintText: 'القاهرة / المنصورة',
                              isDense: true,
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),

                    // Pickup Location
                    TextField(
                      controller: _pickupCtrl,
                      decoration: InputDecoration(
                        labelText: 'مكان التواجد ونقطة التجمع *',
                        hintText: 'مثال: موقف المنزلة الرئيسي أمام البوابة',
                        prefixIcon: const Icon(Icons.location_on_outlined, size: 20),
                        isDense: true,
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                    const SizedBox(height: 10),

                    // Seats & Price
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _priceCtrl,
                            keyboardType: const TextInputType.numberWithOptions(decimal: true),
                            decoration: InputDecoration(
                              labelText: 'أجرة التوصيل للفرد (ج.م) *',
                              hintText: 'مثال: 150',
                              prefixIcon: const Icon(Icons.payments_outlined, size: 20),
                              isDense: true,
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                            decoration: BoxDecoration(
                              border: Border.all(color: const Color(0xFF94A3B8)),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text('متاح الحجز لكم فرد؟', style: TextStyle(fontSize: 10.5, color: Colors.black54)),
                                Row(
                                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                  children: [
                                    IconButton(
                                      padding: EdgeInsets.zero,
                                      constraints: const BoxConstraints(),
                                      onPressed: _totalSeats > 1 ? () => setState(() => _totalSeats--) : null,
                                      icon: const Icon(Icons.remove_circle_outline, size: 22),
                                    ),
                                    Text(
                                      '$_totalSeats فرد',
                                      style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: _indigo),
                                    ),
                                    IconButton(
                                      padding: EdgeInsets.zero,
                                      constraints: const BoxConstraints(),
                                      onPressed: _totalSeats < 30 ? () => setState(() => _totalSeats++) : null,
                                      icon: const Icon(Icons.add_circle_outline, size: 22),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),

                    // Departure Time (Ad Expiration)
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF8FAFC),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFCBD5E1)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Row(
                            children: [
                              Icon(Icons.timer_outlined, size: 18, color: _indigo),
                              SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'موعد الانطلاق (وهو موعد انتهاء الإعلان تلقائيًا)',
                                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              for (final preset in const [
                                (label: 'بعد 30 د', mins: 30),
                                (label: 'بعد ساعة', mins: 60),
                                (label: 'بعد ساعتين', mins: 120),
                                (label: 'بعد 3 ساعات', mins: 180),
                              ])
                                ActionChip(
                                  label: Text(preset.label, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600)),
                                  onPressed: () {
                                    setState(() {
                                      _departureDateTime = DateTime.now().add(Duration(minutes: preset.mins));
                                    });
                                  },
                                ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          InkWell(
                            onTap: _pickDepartureDateTime,
                            borderRadius: BorderRadius.circular(10),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(10),
                                border: Border.all(color: _indigo.withOpacity(0.4)),
                              ),
                              child: Row(
                                children: [
                                  const Icon(Icons.calendar_month, color: _indigo, size: 18),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      _formatDateTimeArabic(_departureDateTime),
                                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                                    ),
                                  ),
                                  const Text('تعديل الموعد', style: TextStyle(color: _indigo, fontSize: 11.5, fontWeight: FontWeight.bold)),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 10),

                    // Car Model & Notes
                    TextField(
                      controller: _carModelCtrl,
                      decoration: InputDecoration(
                        labelText: 'نوع وموديل المركبة (اختياري)',
                        isDense: true,
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _notesCtrl,
                      maxLines: 2,
                      decoration: InputDecoration(
                        labelText: 'ملاحظات إضافية للركاب (اختياري)',
                        hintText: 'مثال: السيارة مكيفة - التحرك بالموعد المحدد تمامًا',
                        isDense: true,
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                    const SizedBox(height: 14),

                    ElevatedButton.icon(
                      onPressed: _publishing ? null : _publishAnnouncement,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: _indigo,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 13),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      icon: _publishing
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : const Icon(Icons.send_rounded, size: 18),
                      label: Text(
                        _publishing ? 'جاري نشر الإعلان...' : 'نشر إعلان السفر الآن',
                        style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],

          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                'إعلانات السفر الخاصة بي (${_trips.length})',
                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
              ),
              TextButton.icon(
                onPressed: _loadTrips,
                icon: const Icon(Icons.refresh, size: 16),
                label: const Text('تحديث'),
              ),
            ],
          ),
          const SizedBox(height: 6),

          if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 28),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_trips.isEmpty)
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: const Column(
                children: [
                  Icon(Icons.directions_bus_outlined, size: 42, color: Color(0xFFCBD5E1)),
                  SizedBox(height: 8),
                  Text('لم تنشر أي إعلانات سفر بعد', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5)),
                ],
              ),
            )
          else
            ..._trips.map(_buildTripCard),
        ],
      ),
    );
  }

  Widget _buildTripCard(Map<String, dynamic> trip) {
    final status = (trip['status'] ?? 'active').toString();
    final isActive = status == 'active';
    final isPrivate = trip['travel_type']?.toString() == 'private';
    final (badgeText, badgeBg, badgeFg) = _statusBadge(status);
    final totalSeats = int.tryParse('${trip['total_seats'] ?? 4}') ?? 4;
    final availSeats = int.tryParse('${trip['available_seats'] ?? 0}') ?? 0;
    final bookedSeats = (totalSeats - availSeats).clamp(0, totalSeats);
    final price = double.tryParse('${trip['price'] ?? 0}') ?? 0;
    final countdown = isActive ? _formatCountdown(trip['departure_at']?.toString()) : '';
    final bookings = (trip['bookings'] is List)
        ? (trip['bookings'] as List).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: isActive ? _indigo.withOpacity(0.45) : const Color(0xFFE2E8F0), width: isActive ? 1.5 : 1),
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
                        borderRadius: BorderRadius.circular(12),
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
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(color: badgeBg, borderRadius: BorderRadius.circular(12)),
                      child: Text(badgeText, style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: badgeFg)),
                    ),
                  ],
                ),
                Text('${price.toStringAsFixed(0)} ج.م / فرد',
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w900, color: _indigo)),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              '${trip['from_city'] ?? ''}  ←  ${trip['to_city'] ?? ''}',
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 4),
            Row(
              children: [
                const Icon(Icons.location_on_outlined, size: 15, color: Color(0xFF059669)),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    'مكان التواجد: ${trip['pickup_location'] ?? trip['from_city'] ?? ''}',
                    style: const TextStyle(fontSize: 12.5, color: Color(0xFF334155), fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Row(
              children: [
                const Icon(Icons.schedule_rounded, size: 15, color: Color(0xFF64748B)),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    'موعد الانطلاق: ${trip['departure_time'] ?? ''}',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF475569)),
                  ),
                ),
              ],
            ),
            if (countdown.isNotEmpty) ...[
              const SizedBox(height: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: const Color(0xFFFFFBEB),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0xFFFDE68A)),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.hourglass_bottom_rounded, size: 14, color: _amber),
                    const SizedBox(width: 5),
                    Text(countdown, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold, color: Color(0xFF92400E))),
                  ],
                ),
              ),
            ],
            if (double.tryParse('${trip['total_gross_revenue'] ?? 0}') != null &&
                (double.tryParse('${trip['total_gross_revenue'] ?? 0}') ?? 0) > 0) ...[
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                decoration: BoxDecoration(
                  color: const Color(0xFFECFDF5),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: const Color(0xFFA7F3D0)),
                ),
                child: Wrap(
                  spacing: 10,
                  runSpacing: 4,
                  children: [
                    Text(
                      'إجمالي التذاكر: ${trip['total_gross_revenue']} ج.م',
                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold, color: Color(0xFF1E293B)),
                    ),
                    Text(
                      'عمولة المنصة: ${trip['total_platform_commission']} ج.م',
                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: _primaryRed),
                    ),
                    Text(
                      'صافي السائق: ${trip['total_captain_net']} ج.م',
                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w900, color: Color(0xFF047857)),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 10),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'المحجوز: $bookedSeats من $totalSeats  •  المتبقي: $availSeats',
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFF1E293B)),
                ),
                if (isActive)
                  OutlinedButton.icon(
                    onPressed: _endingTripId == trip['id'].toString() ? null : () => _confirmEndEarly(trip),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _primaryRed,
                      side: const BorderSide(color: _primaryRed),
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      visualDensity: VisualDensity.compact,
                    ),
                    icon: const Icon(Icons.stop_circle_outlined, size: 16),
                    label: const Text('إنهاء الإعلان مبكرًا', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold)),
                  ),
              ],
            ),
            if (bookings.isNotEmpty) ...[
              const Divider(height: 18),
              Text(
                'الركاب الحاجزون (${bookings.length}):',
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold, color: _indigo),
              ),
              const SizedBox(height: 6),
              ...bookings.map((b) {
                final phone = (b['customer_phone'] ?? '').toString().trim();
                final bStatus = (b['status'] ?? 'confirmed').toString();
                final isConfirmed = bStatus == 'confirmed';
                final payLabel = (b['payment_method_label_ar'] ?? 'كاش').toString();
                final captainNet = b['captain_net_amount'] ?? b['total_price'] ?? 0;
                return Container(
                  margin: const EdgeInsets.only(bottom: 6),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: isConfirmed ? const Color(0xFFF8FAFC) : const Color(0xFFFEF2F2),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: isConfirmed ? const Color(0xFFE2E8F0) : const Color(0xFFFECACA)),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Wrap(
                              spacing: 6,
                              children: [
                                Text(
                                  '${b['customer_name'] ?? 'عميل'}  •  ${b['seats_booked'] ?? 1} فرد',
                                  style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12.5),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                                  decoration: BoxDecoration(
                                    color: isConfirmed ? const Color(0xFFECFDF5) : const Color(0xFFFEE2E2),
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    isConfirmed
                                        ? 'مؤكد'
                                        : (bStatus == 'cancelled_by_customer' ? 'ألغاه العميل' : 'تم مسحه'),
                                    style: TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.bold,
                                      color: isConfirmed ? const Color(0xFF047857) : _primaryRed,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            Text(
                              'تذكرة: ${b['ticket_number'] ?? ''}  •  $payLabel  •  صافي: $captainNet ج.م${phone.isNotEmpty ? '  •  $phone' : ''}',
                              style: const TextStyle(fontSize: 11, color: Color(0xFF64748B)),
                            ),
                          ],
                        ),
                      ),
                      if (phone.isNotEmpty)
                        IconButton(
                          tooltip: 'نسخ رقم الراكب',
                          icon: const Icon(Icons.copy_rounded, size: 17, color: _indigo),
                          onPressed: () {
                            Clipboard.setData(ClipboardData(text: phone));
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text('تم نسخ رقم الراكب: $phone')),
                            );
                          },
                        ),
                      if (isConfirmed)
                        IconButton(
                          tooltip: 'مسح الراكب من الرحلة',
                          icon: _removingBookingId == b['id'].toString()
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : const Icon(Icons.person_remove_outlined, size: 18, color: _primaryRed),
                          onPressed: _removingBookingId == b['id'].toString()
                              ? null
                              : () => _confirmRemovePassenger(trip, b),
                        ),
                    ],
                  ),
                );
              }),
            ],
          ],
        ),
      ),
    );
  }
}
