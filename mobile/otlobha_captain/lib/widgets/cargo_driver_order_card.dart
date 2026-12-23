import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api_client.dart';
import '../core/captain_theme.dart';

/// Cargo ("انقل أشيائك") driver order card.
///
/// Layout follows the design أنس approved on 2026-12-23 (driver after
/// accepting the order), with the map removed exactly as he asked:
/// red acceptance banner, 4-step status timeline, customer card with
/// WhatsApp + call, loading/destination locations with badges and a
/// distance/appointment/vehicle row, items and workers side by side
/// (each worker a card with photo, name, rating/status and call),
/// payment/notes row with expandable order details, and the big red
/// gradient action button. Only real payload fields are shown; a field
/// the server does not have (customer rating, payment method, expected
/// duration) is never invented.
class CargoDriverOrderCard extends StatefulWidget {
  final Map<String, dynamic> move;

  /// Advance the move to [status] ('driver_on_the_way', 'loading',
  /// 'in_transit', 'delivered'). [otp] is only used for delivery.
  final Future<void> Function(String status, {String? otp}) onAdvance;

  /// Accept/reject a move still offered to this driver.
  final Future<void> Function(bool accept) onRespondOffer;

  /// Open external directions to a point.
  final void Function(Object? lat, Object? lng, String pointName)
      onDirections;

  const CargoDriverOrderCard({
    super.key,
    required this.move,
    required this.onAdvance,
    required this.onRespondOffer,
    required this.onDirections,
  });

  @override
  State<CargoDriverOrderCard> createState() => _CargoDriverOrderCardState();
}

class _CargoDriverOrderCardState extends State<CargoDriverOrderCard> {
  final TextEditingController _otpCtrl = TextEditingController();
  bool _showDetails = false;
  bool _busy = false;

  Map<String, dynamic> get m => widget.move;
  String get _status => (m['status'] ?? '').toString();
  bool get _offered =>
      m['offered_captain_id'] != null && m['captain_id'] == null;

  List<Map<String, dynamic>> get _workers =>
      ((m['workers'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .where((w) => w['status'] != 'declined')
          .toList();

  List<Map<String, dynamic>> get _items => ((m['items'] as List?) ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .where((i) => (i['name_ar'] ?? i['name'] ?? '').toString().isNotEmpty)
      .toList();

  List<String> get _photos =>
      ((m['photos'] as List?) ?? const []).map((e) => e.toString()).toList();

  // أنس 2026-12-23: item photos never showed for the driver because the
  // server stores them as relative /api/public/cargo-media/… paths and
  // the card only rendered absolute http URLs.
  String _resolvePhoto(String raw) {
    final v = raw.trim();
    if (v.startsWith('http') || v.startsWith('data:')) return v;
    if (v.startsWith('/')) return '${OtlobhaCaptainApi.baseUrl}$v';
    return v;
  }

  Widget _photoImage(String raw, {double size = 52}) {
    final v = _resolvePhoto(raw);
    if (v.startsWith('data:')) {
      try {
        return Image.memory(base64Decode(v.split(',').last),
            width: size, height: size, fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => _photoPlaceholder());
      } catch (_) {
        return _photoPlaceholder();
      }
    }
    if (v.startsWith('http')) {
      return Image.network(v,
          width: size, height: size, fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => _photoPlaceholder());
    }
    return _photoPlaceholder();
  }

  void _openPhoto(String raw) {
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.black,
        insetPadding: const EdgeInsets.all(12),
        child: Stack(children: [
          Center(child: InteractiveViewer(child: _photoImage(raw, size: 600))),
          Positioned(
            top: 4, left: 4,
            child: IconButton(
              onPressed: () => Navigator.pop(ctx),
              icon: const Icon(Icons.close_rounded, color: Colors.white),
            ),
          ),
        ]),
      ),
    );
  }

  int get _needed => (m['workers_count'] as num?)?.toInt() ?? 0;
  int get _accepted =>
      (m['workers_accepted_count'] as num?)?.toInt() ??
      _workers
          .where((w) => w['status'] == 'accepted' || w['status'] == 'arrived')
          .length;
  int get _arrived =>
      (m['workers_arrived_count'] as num?)?.toInt() ??
      _workers.where((w) => w['status'] == 'arrived').length;

  @override
  void dispose() {
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() fn) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await fn();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _fmtNum(Object? v) {
    final n = (v as num?)?.toDouble() ?? double.tryParse('${v ?? ''}') ?? 0;
    return n == n.roundToDouble() ? '${n.toInt()}' : n.toStringAsFixed(2);
  }

  String _fmtWhen() {
    final raw = (m['scheduled_at'] ?? m['created_at'] ?? '').toString();
    final dt = DateTime.tryParse(raw)?.toLocal();
    if (dt == null) return '';
    final now = DateTime.now();
    final day = (dt.year == now.year && dt.month == now.month && dt.day == now.day)
        ? 'اليوم'
        : '${dt.day}/${dt.month}';
    final h12 = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
    final period = dt.hour < 12 ? 'ص' : 'م';
    final min = dt.minute.toString().padLeft(2, '0');
    return '$day • $h12:$min $period';
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _banner(),
        const SizedBox(height: 10),
        _timelineCard(),
        const SizedBox(height: 10),
        _customerCard(),
        const SizedBox(height: 10),
        _locationsCard(),
        const SizedBox(height: 10),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(flex: 11, child: _itemsCard()),
              const SizedBox(width: 10),
              Expanded(flex: 9, child: _workersCard()),
            ],
          ),
        ),
        const SizedBox(height: 10),
        _paymentCard(),
        const SizedBox(height: 12),
        _actionArea(),
      ],
    );
  }

  BoxDecoration _card({double radius = 18}) => BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(radius),
        boxShadow: const [
          BoxShadow(color: Color(0x140F172A), blurRadius: 14, offset: Offset(0, 4)),
        ],
      );

  // 1) Red acceptance banner ---------------------------------------------
  Widget _banner() {
    final title = switch (_status) {
      'pending' => _offered ? 'أوردر نقل جديد' : 'في انتظار القبول',
      'captain_assigned' => 'تم قبول الأوردر',
      'driver_on_the_way' => 'في الطريق للتحميل',
      'loading' => 'جاري التحميل',
      'in_transit' => 'في الطريق للوصول',
      _ => _status,
    };
    final subtitle = _offered
        ? 'أوردر نقل أغراض معروض عليك'
        : 'أنت السائق المسؤول عن النقل';
    final when = _fmtWhen();
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 18),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topRight,
          end: Alignment.bottomLeft,
          colors: [CaptainBrand.crimsonBright, CaptainBrand.crimson, CaptainBrand.crimsonDark],
        ),
        borderRadius: BorderRadius.circular(22),
      ),
      child: Row(
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: Colors.white,
              shape: BoxShape.circle,
              border: Border.all(color: CaptainBrand.gold, width: 3),
            ),
            child: Icon(
              _offered ? Icons.local_shipping_rounded : Icons.check_rounded,
              color: CaptainBrand.onlineGreen,
              size: 32,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w900,
                        fontSize: 20,
                        height: 1.25)),
                const SizedBox(height: 2),
                Text(subtitle,
                    style: const TextStyle(color: Colors.white70, fontSize: 11.5)),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: CaptainBrand.gold,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text('#${m['request_number']}',
                    style: const TextStyle(
                        fontWeight: FontWeight.w900,
                        fontSize: 13,
                        color: CaptainBrand.ink)),
              ),
              if (when.isNotEmpty) ...[
                const SizedBox(height: 6),
                Row(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.schedule_rounded, color: Colors.white70, size: 14),
                  const SizedBox(width: 4),
                  Text(when,
                      style: const TextStyle(color: Colors.white70, fontSize: 11.5)),
                ]),
              ],
            ],
          ),
        ],
      ),
    );
  }

  // 2) Status timeline ----------------------------------------------------
  Widget _timelineCard() {
    // 0 accepted, 1 on the way to loading, 2 loading, 3 delivery.
    final current = switch (_status) {
      'driver_on_the_way' => 1,
      'loading' => 2,
      'in_transit' => 3,
      _ => 0,
    };
    const steps = [
      (Icons.check_rounded, 'تم القبول'),
      (Icons.local_shipping_rounded, 'في الطريق للتحميل'),
      (Icons.inventory_2_rounded, 'التحميل'),
      (Icons.location_on_rounded, 'التوصيل'),
    ];
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 14, 10, 12),
      decoration: _card(),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var i = 0; i < steps.length; i++) ...[
            if (i > 0)
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 17),
                  child: _DashedLine(done: i <= current),
                ),
              ),
            SizedBox(
              width: 72,
              child: Column(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: i < current || (i == 0 && current == 0)
                          ? CaptainBrand.crimson
                          : i == current
                              ? CaptainBrand.goldSoft
                              : CaptainBrand.surfaceMuted,
                      shape: BoxShape.circle,
                      border: i == current && current > 0
                          ? Border.all(color: CaptainBrand.gold, width: 2)
                          : null,
                    ),
                    child: Icon(steps[i].$1,
                        size: 19,
                        color: i < current || (i == 0 && current == 0)
                            ? Colors.white
                            : i == current
                                ? CaptainBrand.goldDark
                                : CaptainBrand.muted),
                  ),
                  const SizedBox(height: 5),
                  Text(steps[i].$2,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                          fontSize: 11,
                          height: 1.25,
                          fontWeight:
                              i == current ? FontWeight.w900 : FontWeight.w700,
                          color: i == current
                              ? CaptainBrand.crimson
                              : CaptainBrand.muted)),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  // 3) Customer card -------------------------------------------------------
  Widget _customerCard() {
    final name = (m['customer_name'] ?? 'العميل').toString();
    final phone = (m['customer_phone'] ?? '').toString().trim();
    final initials = name
        .trim()
        .split(RegExp(r'\s+'))
        .where((w) => w.isNotEmpty)
        .take(2)
        .map((w) => w.characters.first)
        .join(' ');
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: _card(),
      child: Row(
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                  colors: [CaptainBrand.gold, CaptainBrand.crimsonBright]),
              shape: BoxShape.circle,
            ),
            alignment: Alignment.center,
            child: Text(initials.isEmpty ? 'ع' : initials,
                style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w900,
                    fontSize: 19)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontWeight: FontWeight.w900,
                        fontSize: 17,
                        color: CaptainBrand.ink)),
                const SizedBox(height: 3),
                Text('العميل • أوردر رقم ${m['request_number']}',
                    style:
                        const TextStyle(color: CaptainBrand.muted, fontSize: 12)),
              ],
            ),
          ),
          if (phone.isNotEmpty) ...[
            _roundAction(
              icon: Icons.chat_rounded,
              label: 'واتساب',
              color: const Color(0xFF25D366),
              onTap: () {
                final digits = phone.replaceAll(RegExp(r'[^0-9]'), '');
                final intl = digits.startsWith('20')
                    ? digits
                    : digits.startsWith('0')
                        ? '20${digits.substring(1)}'
                        : digits;
                launchUrl(Uri.parse('https://wa.me/$intl'),
                    mode: LaunchMode.externalApplication);
              },
            ),
            const SizedBox(width: 14),
            _roundAction(
              icon: Icons.call_rounded,
              label: 'اتصال',
              color: CaptainBrand.crimson,
              onTap: () => launchUrl(Uri(scheme: 'tel', path: phone)),
            ),
          ],
        ],
      ),
    );
  }

  Widget _roundAction({
    required IconData icon,
    required String label,
    required Color color,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            child: Icon(icon, color: Colors.white, size: 24),
          ),
          const SizedBox(height: 4),
          Text(label,
              style: TextStyle(
                  color: color, fontWeight: FontWeight.w800, fontSize: 11.5)),
        ],
      ),
    );
  }

  // 4) Locations card ------------------------------------------------------
  Widget _locationsCard() {
    final floorNotes = (m['floor_notes'] ?? '').toString().trim();
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      decoration: _card(),
      child: Column(
        children: [
          _locationRow(
            badge: 'مكان التحميل',
            badgeFilled: true,
            icon: Icons.home_rounded,
            iconColor: CaptainBrand.onlineGreen,
            address: (m['pickup_address'] ?? '').toString(),
            detail: floorNotes,
            onDirections: () => widget.onDirections(
                m['pickup_lat'], m['pickup_lng'], 'مكان التحميل'),
          ),
          Padding(
            padding: const EdgeInsets.only(right: 23),
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              child: Column(
                children: List.generate(
                  3,
                  (_) => Container(
                    width: 3,
                    height: 3,
                    margin: const EdgeInsets.symmetric(vertical: 2),
                    decoration: const BoxDecoration(
                        color: CaptainBrand.crimson, shape: BoxShape.circle),
                  ),
                ),
              ),
            ),
          ),
          _locationRow(
            badge: 'مكان الوصول',
            badgeFilled: false,
            icon: Icons.location_on_rounded,
            iconColor: CaptainBrand.crimson,
            address: (m['dropoff_address'] ?? '').toString(),
            detail: '',
            onDirections: () => widget.onDirections(
                m['dropoff_lat'], m['dropoff_lng'], 'مكان الوصول'),
          ),
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 10),
            child: Divider(height: 1, color: CaptainBrand.hairline),
          ),
          Row(
            children: [
              _metaCol(Icons.route_rounded, '${_fmtNum(m['distance_km'])} كم',
                  'المسافة'),
              _metaCol(
                Icons.event_rounded,
                m['scheduled_at'] != null ? _fmtWhen() : 'دلوقتي',
                'موعد التحميل',
              ),
              _metaCol(Icons.local_shipping_rounded,
                  (m['vehicle_label_ar'] ?? '').toString(), 'المركبة'),
            ],
          ),
        ],
      ),
    );
  }

  Widget _locationRow({
    required String badge,
    required bool badgeFilled,
    required IconData icon,
    required Color iconColor,
    required String address,
    required String detail,
    required VoidCallback onDirections,
  }) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 48,
          height: 48,
          decoration: BoxDecoration(color: iconColor, shape: BoxShape.circle),
          child: Icon(icon, color: Colors.white, size: 26),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                decoration: BoxDecoration(
                  color: badgeFilled ? CaptainBrand.crimson : Colors.white,
                  border: badgeFilled
                      ? null
                      : Border.all(color: CaptainBrand.crimson),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(badge,
                    style: TextStyle(
                        color:
                            badgeFilled ? Colors.white : CaptainBrand.crimson,
                        fontWeight: FontWeight.w900,
                        fontSize: 11.5)),
              ),
              const SizedBox(height: 6),
              Text(address,
                  style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 14.5,
                      height: 1.4,
                      color: CaptainBrand.ink)),
              if (detail.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(detail,
                    style: const TextStyle(
                        color: CaptainBrand.muted, fontSize: 12, height: 1.35)),
              ],
            ],
          ),
        ),
        const SizedBox(width: 8),
        OutlinedButton.icon(
          onPressed: onDirections,
          style: OutlinedButton.styleFrom(
            foregroundColor: const Color(0xFF2563EB),
            side: const BorderSide(color: CaptainBrand.hairline),
            backgroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            shape:
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
          ),
          icon: const Icon(Icons.navigation_rounded, size: 15),
          label: const Text('الاتجاهات',
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12)),
        ),
      ],
    );
  }

  Widget _metaCol(IconData icon, String value, String label) {
    return Expanded(
      child: Column(
        children: [
          Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 16, color: CaptainBrand.muted),
            const SizedBox(width: 5),
            Flexible(
              child: Text(value,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      fontWeight: FontWeight.w900,
                      fontSize: 13,
                      color: CaptainBrand.ink)),
            ),
          ]),
          const SizedBox(height: 3),
          Text(label,
              style: const TextStyle(color: CaptainBrand.muted, fontSize: 11.5)),
        ],
      ),
    );
  }

  // 5a) Items card ---------------------------------------------------------
  IconData _itemIcon(String name) {
    if (name.contains('كنب') || name.contains('صالون') || name.contains('كرسي')) {
      return Icons.chair_rounded;
    }
    if (name.contains('تلاجة') || name.contains('ثلاجة')) {
      return Icons.kitchen_rounded;
    }
    if (name.contains('غسالة')) return Icons.local_laundry_service_rounded;
    if (name.contains('سرير') || name.contains('مرتبة')) return Icons.bed_rounded;
    if (name.contains('دولاب') || name.contains('تسريحة')) {
      return Icons.door_sliding_rounded;
    }
    if (name.contains('تلفزيون') || name.contains('شاشة')) return Icons.tv_rounded;
    if (name.contains('كرتون') || name.contains('شنط')) {
      return Icons.inventory_2_rounded;
    }
    return Icons.widgets_rounded;
  }

  Widget _itemsCard() {
    final items = _items;
    final desc = (m['items_description'] ?? '').toString().trim();
    final totalPieces =
        items.fold<int>(0, (s, i) => s + ((i['quantity'] as num?)?.toInt() ?? 1));
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
      decoration: _card(),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('الأغراض',
              style: TextStyle(
                  fontWeight: FontWeight.w900,
                  fontSize: 16,
                  color: CaptainBrand.ink)),
          const SizedBox(height: 10),
          if (items.isNotEmpty)
            Wrap(
              spacing: 8,
              runSpacing: 10,
              children: items.map((i) {
                final name = (i['name_ar'] ?? i['name']).toString();
                final qty = (i['quantity'] as num?)?.toInt() ?? 1;
                return SizedBox(
                  width: 62,
                  child: Column(
                    children: [
                      Icon(_itemIcon(name),
                          size: 34, color: const Color(0xFF8A6D3B)),
                      const SizedBox(height: 4),
                      Text(name,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 11.5,
                              height: 1.25)),
                      Text('$qty',
                          style: const TextStyle(
                              color: CaptainBrand.muted, fontSize: 11.5)),
                    ],
                  ),
                );
              }).toList(),
            )
          else if (desc.isEmpty)
            const Text('مفيش وصف مكتوب للأغراض',
                style: TextStyle(color: CaptainBrand.muted, fontSize: 12.5)),
          if (desc.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(desc, style: const TextStyle(fontSize: 12.5, height: 1.45)),
          ],
          if (_photos.isNotEmpty) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: _photos.take(6).map((p) {
                return InkWell(
                  onTap: () => _openPhoto(p),
                  borderRadius: BorderRadius.circular(10),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: _photoImage(p),
                  ),
                );
              }).toList(),
            ),
            const SizedBox(height: 6),
            Text('${_photos.length} صور مرفقة من العميل',
                style:
                    const TextStyle(color: CaptainBrand.muted, fontSize: 11.5)),
          ],
          if (totalPieces > 0) ...[
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: CaptainBrand.goldSoft,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(children: [
                const Icon(Icons.inventory_2_outlined,
                    size: 17, color: CaptainBrand.goldDark),
                const SizedBox(width: 6),
                Text('إجمالي القطع: $totalPieces قطعة',
                    style: const TextStyle(
                        fontWeight: FontWeight.w800, fontSize: 12)),
              ]),
            ),
          ],
        ],
      ),
    );
  }

  Widget _photoPlaceholder() => Container(
        width: 52,
        height: 52,
        color: CaptainBrand.surfaceMuted,
        child: const Icon(Icons.image_rounded, color: CaptainBrand.muted),
      );

  // 5b) Workers card -------------------------------------------------------
  Widget _workersCard() {
    final workers = _workers;
    final missing = (_needed - workers.length).clamp(0, 10);
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
      decoration: _card(),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            const Flexible(
                child: Text('العمال',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontWeight: FontWeight.w900,
                    fontSize: 16,
                    color: CaptainBrand.ink))),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
              decoration: BoxDecoration(
                color: CaptainBrand.crimson,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text('$_accepted/$_needed عمال',
                  style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w900,
                      fontSize: 11)),
            ),
          ]),
          const SizedBox(height: 10),
          if (_needed == 0)
            const Text('الأوردر ده من غير عمال',
                style: TextStyle(color: CaptainBrand.muted, fontSize: 12.5)),
          ...workers.map(_workerTile),
          for (var i = 0; i < missing; i++) _pendingWorkerTile(),
        ],
      ),
    );
  }

  Widget _workerTile(Map<String, dynamic> w) {
    final name = (w['name'] ?? 'عامل تحميل وتنزيل').toString();
    final phone = (w['phone'] ?? '').toString().trim();
    final avatar = (w['avatar_url'] ?? '').toString().trim();
    final rating = (w['rating_avg'] as num?)?.toDouble() ?? 0;
    final ratingCount = (w['rating_count'] as num?)?.toInt() ?? 0;
    final statusAr = switch ((w['status'] ?? '').toString()) {
      'arrived' => 'وصل مكان التحميل',
      'accepted' => 'قبل المهمة',
      _ => 'مستني قبوله',
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        children: [
          CircleAvatar(
            radius: 24,
            backgroundColor: CaptainBrand.goldSoft,
            backgroundImage:
                avatar.startsWith('http') ? NetworkImage(avatar) : null,
            child: avatar.startsWith('http')
                ? null
                : Text(
                    name.trim().isEmpty
                        ? 'ع'
                        : name.trim().characters.first,
                    style: const TextStyle(
                        fontWeight: FontWeight.w900,
                        color: CaptainBrand.goldDark,
                        fontSize: 17)),
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontWeight: FontWeight.w900, fontSize: 13.5)),
                const SizedBox(height: 2),
                Row(children: [
                  if (rating > 0 && ratingCount > 0) ...[
                    const Icon(Icons.star_rounded,
                        size: 14, color: CaptainBrand.gold),
                    Text(' ${rating.toStringAsFixed(1)} • ',
                        style: const TextStyle(
                            fontSize: 11.5, fontWeight: FontWeight.w800)),
                  ],
                  Flexible(
                    child: Text('مساعد تحميل • $statusAr',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                            color: CaptainBrand.muted, fontSize: 11.5)),
                  ),
                ]),
              ],
            ),
          ),
          if (phone.isNotEmpty)
            InkWell(
              onTap: () => launchUrl(Uri(scheme: 'tel', path: phone)),
              borderRadius: BorderRadius.circular(999),
              child: Container(
                width: 38,
                height: 38,
                decoration: const BoxDecoration(
                    color: CaptainBrand.crimsonSoft, shape: BoxShape.circle),
                child: const Icon(Icons.call_rounded,
                    color: CaptainBrand.crimson, size: 19),
              ),
            ),
        ],
      ),
    );
  }

  Widget _pendingWorkerTile() {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: const Row(
        children: [
          CircleAvatar(
            radius: 24,
            backgroundColor: CaptainBrand.surfaceMuted,
            child: Icon(Icons.person_search_rounded,
                color: CaptainBrand.muted, size: 24),
          ),
          SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('عامل تحميل وتنزيل',
                    style:
                        TextStyle(fontWeight: FontWeight.w900, fontSize: 13.5)),
                SizedBox(height: 2),
                Text('مساعد تحميل • مستني عامل يقبل',
                    style:
                        TextStyle(color: CaptainBrand.muted, fontSize: 11.5)),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // 6) Payment / notes / details ------------------------------------------
  Widget _paymentCard() {
    final total = _fmtNum(m['final_total'] ?? m['estimated_total']);
    final floorNotes = (m['floor_notes'] ?? '').toString().trim();
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
      decoration: _card(),
      child: Column(
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Row(children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: const BoxDecoration(
                        color: CaptainBrand.goldSoft, shape: BoxShape.circle),
                    child: const Icon(Icons.account_balance_wallet_rounded,
                        color: CaptainBrand.goldDark, size: 23),
                  ),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('$total ج',
                            style: const TextStyle(
                                fontWeight: FontWeight.w900, fontSize: 18)),
                        const Text('الإجمالي المستحق',
                            style: TextStyle(
                                color: CaptainBrand.muted, fontSize: 11.5)),
                      ],
                    ),
                  ),
                ]),
              ),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('أجرة النقل ${_fmtNum((m['base_fare'] as num? ?? 0) + (m['distance_fare'] as num? ?? 0))} ج',
                        style: const TextStyle(
                            fontWeight: FontWeight.w800, fontSize: 12.5)),
                    const SizedBox(height: 3),
                    Text('أجرة العمال ${_fmtNum(m['workers_fare'])} ج',
                        style: const TextStyle(
                            color: CaptainBrand.muted, fontSize: 12)),
                  ],
                ),
              ),
              Expanded(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(Icons.info_outline_rounded,
                        size: 19, color: CaptainBrand.muted),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('ملاحظات العميل:',
                              style: TextStyle(
                                  fontWeight: FontWeight.w800, fontSize: 12.5)),
                          const SizedBox(height: 2),
                          Text(
                              floorNotes.isEmpty
                                  ? 'مفيش ملاحظات'
                                  : floorNotes,
                              style: const TextStyle(
                                  color: CaptainBrand.muted,
                                  fontSize: 12,
                                  height: 1.35)),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const Padding(
            padding: EdgeInsets.only(top: 10),
            child: Divider(height: 1, color: CaptainBrand.hairline),
          ),
          InkWell(
            onTap: () => setState(() => _showDetails = !_showDetails),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Row(children: [
                const Icon(Icons.receipt_long_rounded,
                    size: 20, color: CaptainBrand.ink),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text('تفاصيل الأوردر',
                      style: TextStyle(
                          fontWeight: FontWeight.w900, fontSize: 14)),
                ),
                Icon(
                    _showDetails
                        ? Icons.keyboard_arrow_up_rounded
                        : Icons.keyboard_arrow_down_rounded,
                    color: CaptainBrand.muted),
              ]),
            ),
          ),
          if (_showDetails) ..._detailRows(total),
        ],
      ),
    );
  }

  List<Widget> _detailRows(String total) => [
        _detailRow('رقم الأوردر', '${m['request_number']}'),
        _detailRow('المركبة', (m['vehicle_label_ar'] ?? '').toString()),
        _detailRow('المسافة', '${_fmtNum(m['distance_km'])} كم'),
        _detailRow('أجرة أساسية', '${_fmtNum(m['base_fare'])} ج'),
        _detailRow('أجرة المسافة', '${_fmtNum(m['distance_fare'])} ج'),
        _detailRow('أجرة العمال ($_needed)', '${_fmtNum(m['workers_fare'])} ج'),
        _detailRow('الإجمالي', '$total ج', bold: true),
        const SizedBox(height: 8),
      ];

  Widget _detailRow(String label, String value, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(children: [
        Expanded(
            child: Text(label,
                style: const TextStyle(
                    color: CaptainBrand.muted, fontSize: 12.5))),
        Text(value,
            style: TextStyle(
                fontWeight: bold ? FontWeight.w900 : FontWeight.w700,
                fontSize: 12.5)),
      ]),
    );
  }

  // 7) Big red gradient action button --------------------------------------
  Widget _actionArea() {
    if (_offered) {
      return Row(children: [
        Expanded(
          child: OutlinedButton(
            onPressed: _busy ? null : () => _run(() => widget.onRespondOffer(false)),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size.fromHeight(64),
              foregroundColor: CaptainBrand.crimson,
              side: const BorderSide(color: CaptainBrand.crimson, width: 1.5),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(18)),
            ),
            child: const Text('رفض',
                style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          flex: 2,
          child: _bigButton(
            title: 'قبول الأوردر',
            subtitle: 'أنا السائق المسؤول عن هذا النقل',
            enabled: !_busy,
            onTap: () => _run(() => widget.onRespondOffer(true)),
          ),
        ),
      ]);
    }

    final workersReady = _needed == 0 || _accepted >= _needed;
    final arrivedReady = _needed == 0 || _arrived >= _needed;

    final (title, subtitle, enabled, next) = switch (_status) {
      'captain_assigned' => (
          'في الطريق للتحميل',
          workersReady
              ? 'أنا في الطريق إلى مكان التحميل'
              : 'مستني العمال: قبل $_accepted من $_needed',
          workersReady,
          'driver_on_the_way'
        ),
      'driver_on_the_way' => (
          'بدء التحميل',
          arrivedReady
              ? 'وصلت مكان التحميل وهنبدأ'
              : 'التحميل يستنى وصول العمال: وصل $_arrived من $_needed',
          arrivedReady,
          'loading'
        ),
      'loading' => (
          'انطلقت لمكان الوصول',
          'الأغراض اتحملت وهننطلق',
          true,
          'in_transit'
        ),
      _ => ('', '', false, ''),
    };

    if (_status == 'in_transit') {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            controller: _otpCtrl,
            keyboardType: TextInputType.number,
            decoration: InputDecoration(
              isDense: true,
              hintText: 'رمز OTP من العميل',
              border:
                  OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
            ),
          ),
          const SizedBox(height: 10),
          _bigButton(
            title: 'تأكيد التسليم',
            subtitle: 'سلّمت الأغراض للعميل',
            enabled: !_busy,
            onTap: () => _run(() =>
                widget.onAdvance('delivered', otp: _otpCtrl.text.trim())),
          ),
        ],
      );
    }

    if (title.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _bigButton(
          title: title,
          subtitle: subtitle,
          enabled: enabled && !_busy,
          onTap: () => _run(() => widget.onAdvance(next)),
        ),
        const SizedBox(height: 10),
        const Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(Icons.shield_outlined, size: 17, color: CaptainBrand.muted),
          SizedBox(width: 6),
          Flexible(
              child: Text('اضغط عند بدء التحرك لتصل إلى العميل',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style:
                      TextStyle(color: CaptainBrand.muted, fontSize: 12.5))),
        ]),
      ],
    );
  }

  Widget _bigButton({
    required String title,
    required String subtitle,
    required bool enabled,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: enabled ? onTap : null,
      borderRadius: BorderRadius.circular(20),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.centerRight,
            end: Alignment.centerLeft,
            colors: enabled
                ? const [
                    CaptainBrand.crimsonDark,
                    CaptainBrand.crimson,
                    CaptainBrand.crimsonBright
                  ]
                : const [Color(0xFFB08A8A), Color(0xFFC4A3A3)],
          ),
          borderRadius: BorderRadius.circular(20),
          boxShadow: enabled
              ? const [
                  BoxShadow(
                      color: Color(0x40A92224),
                      blurRadius: 14,
                      offset: Offset(0, 6))
                ]
              : null,
        ),
        child: Row(
          children: [
            Container(
              width: 52,
              height: 52,
              decoration:
                  const BoxDecoration(color: Colors.white, shape: BoxShape.circle),
              child: Icon(Icons.local_shipping_rounded,
                  color: enabled ? CaptainBrand.crimson : CaptainBrand.muted,
                  size: 28),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w900,
                          fontSize: 19,
                          height: 1.25)),
                  const SizedBox(height: 2),
                  Text(subtitle,
                      style:
                          const TextStyle(color: Colors.white70, fontSize: 12.5)),
                ],
              ),
            ),
            const Icon(Icons.keyboard_double_arrow_left_rounded,
                color: Colors.white, size: 30),
          ],
        ),
      ),
    );
  }
}

class _DashedLine extends StatelessWidget {
  final bool done;
  const _DashedLine({required this.done});

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, c) {
      final count = (c.maxWidth / 9).floor().clamp(1, 20);
      return Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: List.generate(
          count,
          (_) => Container(
            width: 5,
            height: 2.5,
            decoration: BoxDecoration(
              color: done ? CaptainBrand.gold : CaptainBrand.hairline,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
        ),
      );
    });
  }
}
