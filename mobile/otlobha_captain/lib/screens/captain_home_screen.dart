import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../core/api_client.dart';
import '../core/captain_theme.dart';
import '../core/ws_backoff.dart';
import '../widgets/captain_order_details_block.dart';
import '../widgets/captain_order_offer_actions.dart';
import 'captain_order_chat_screen.dart';
import 'captain_trip_chat_screen.dart';

class CaptainHomeScreen extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final Map<String, dynamic> captain;
  final List<dynamic> orders;
  final List<dynamic> parcels;
  final List<dynamic> trips;
  final Future<void> Function() onRefresh;
  final void Function(String filter) onOpenOrdersTab;
  final VoidCallback onOpenSettlementTab;
  final VoidCallback? onOpenTravelTab;
  final VoidCallback? onOpenWalletChat;

  const CaptainHomeScreen({
    super.key,
    required this.api,
    required this.captain,
    required this.orders,
    required this.parcels,
    required this.trips,
    required this.onRefresh,
    required this.onOpenOrdersTab,
    required this.onOpenSettlementTab,
    this.onOpenTravelTab,
    this.onOpenWalletChat,
  });

  @override
  State<CaptainHomeScreen> createState() => _CaptainHomeScreenState();
}

class _CaptainHomeScreenState extends State<CaptainHomeScreen> {
  static const Color _primaryRed = CaptainBrand.crimson;
  static const Color _darkRed = CaptainBrand.crimsonDark;
  static const Color _gold = CaptainBrand.gold;

  final Map<String, TextEditingController> _otpCtrls = {};
  final TextEditingController _rideOtpCtrl = TextEditingController();
  bool _updatingGps = false;
  bool _busyRideAction = false;
  bool _busyAvailability = false;
  bool _showMap = false;
  String? _expandedOrderId;

  String _tileUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  String _attribution = '© OpenStreetMap contributors';
  List<Map<String, dynamic>> _rideOffers = [];
  Map<String, dynamic>? _activeRide;
  List<Map<String, dynamic>> _cargoMoves = [];
  LatLng _driverPoint = const LatLng(31.1583, 31.9369);
  DateTime _now = DateTime.now();

  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();
  Timer? _tickTimer;
  Timer? _pollTimer;
  Timer? _gpsTimer;
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    final lat = (widget.captain['last_lat'] ?? widget.captain['lat'] as num?)?.toDouble();
    final lng = (widget.captain['last_lng'] ?? widget.captain['lng'] as num?)?.toDouble();
    if (lat != null && lng != null) {
      _driverPoint = LatLng(lat, lng);
    }
    _loadRideState();
    _connectCaptainWs();
    unawaited(_sendFreshLocationFix());
    // Keep the captain position fresh while available or delivering so the
    // customer's expected arrival time counts down as the captain approaches.
    _gpsTimer = Timer.periodic(
      const Duration(seconds: 25),
      (_) => unawaited(_sendFreshLocationFix()),
    );
    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _now = DateTime.now());
    });
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) => _loadRideState());
  }

  @override
  void dispose() {
    _disposed = true;
    _tickTimer?.cancel();
    _pollTimer?.cancel();
    _gpsTimer?.cancel();
    _wsBackoff.dispose();
    _wsSub?.cancel();
    _wsChannel?.sink.close();
    _rideOtpCtrl.dispose();
    for (final c in _otpCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _loadRideState() async {
    try {
      final cfg = await widget.api.getRidesMapConfig();
      if (mounted && cfg['tile_url'] != null) {
        setState(() {
          _tileUrl = cfg['tile_url'].toString();
          if (cfg['attribution'] != null) _attribution = cfg['attribution'].toString();
        });
      }
    } catch (_) {}
    try {
      final res = await widget.api.getCaptainRideOffers();
      if (!mounted) return;
      final rawOffers = (res['offers'] as List?) ?? [];
      setState(() {
        _rideOffers = rawOffers.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        _activeRide = res['active_trip'] is Map ? Map<String, dynamic>.from(res['active_trip'] as Map) : null;
      });
    } catch (_) {}
    try {
      final cargo = await widget.api.getAssignedCargoMoves();
      if (mounted) {
        setState(() => _cargoMoves = cargo);
      }
    } catch (_) {}
  }

  Future<void> _connectCaptainWs() async {
    if (_disposed || !widget.api.hasTokens) return;
    if (!_wsBackoff.beginConnect()) return;
    _wsSub?.cancel();
    _wsSub = null;
    try {
      _wsChannel?.sink.close();
    } catch (_) {}
    _wsChannel = null;
    final capId = widget.captain['id'].toString();
    try {
      final hasFresh = await widget.api.ensureFreshAccessToken();
      if (_disposed || !hasFresh) {
        _scheduleReconnect();
        return;
      }
      _wsChannel = IOWebSocketChannel.connect(
        widget.api.captainChannelWsUri(capId),
        headers: widget.api.wsHeaders,
      );
      _wsSub = _wsChannel!.stream.listen(
        (raw) {
          _wsBackoff.onConnected();
          try {
            final msg = jsonDecode(raw.toString()) as Map<String, dynamic>;
            final type = msg['type']?.toString() ?? '';
            if (type == 'captain:location_refresh_requested') {
              unawaited(_sendFreshLocationFix(force: true));
              return;
            }
            if (type == 'captain:wallet_updated' ||
                type == 'captain:wallet_chat_message' ||
                type == 'captains:updated' ||
                type == 'ride:offer' ||
                type == 'ride:offer_expired' ||
                type == 'ride:offer_cancelled' ||
                type == 'notification:new' ||
                type == 'order:created' ||
                type == 'order:status' ||
                type == 'order:assigned' ||
                type == 'parcel:created' ||
                type == 'ORDER_AUTO_DISPATCHED' ||
                type == 'ORDER_READY_FOR_DISPATCH' ||
                type.startsWith('trip:') ||
                type.startsWith('cargo:')) {
              if (type == 'ride:offer' ||
                  type == 'order:created' ||
                  type == 'order:assigned' ||
                  type == 'parcel:created' ||
                  type == 'ORDER_AUTO_DISPATCHED' ||
                  type == 'trip:created' ||
                  type == 'cargo:created') {
                HapticFeedback.heavyImpact();
              }
              _loadRideState();
              widget.onRefresh();
            }
          } catch (_) {}
        },
        onDone: _scheduleReconnect,
        onError: (_) => _scheduleReconnect(),
      );
    } catch (_) {
      _scheduleReconnect();
    }
  }

  void _scheduleReconnect() {
    if (_disposed) return;
    _wsBackoff.scheduleReconnect(_connectCaptainWs);
  }

  Future<void> _sendFreshLocationFix({bool force = false}) async {
    if (_disposed || !widget.api.hasTokens) return;
    final active = _activeRide;
    final hasActiveRide = active != null &&
        const ['accepted', 'arrived', 'in_progress'].contains(active['status']?.toString());
    final hasActiveCargo = _cargoMoves.any((m) {
      final st = m['status']?.toString() ?? '';
      return st == 'captain_assigned' || st == 'driver_on_the_way' || st == 'loading' || st == 'in_transit';
    });
    final isAvailable = widget.captain['availability_status'] == 'available';
    final hasActiveOrder = widget.orders.any((o) {
      if (o is! Map) return false;
      final st = o['status']?.toString() ?? '';
      return st == 'ready_for_pickup' || st == 'picked_up' || st == 'on_the_way';
    });
    if (!force && !isAvailable && !hasActiveRide && !hasActiveCargo && !hasActiveOrder) return;

    try {
      final perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) return;
      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.medium),
      ).timeout(const Duration(seconds: 10));
      if (!mounted) return;
      setState(() => _driverPoint = LatLng(pos.latitude, pos.longitude));
      final capId = widget.captain['id'].toString();
      if (hasActiveRide) {
        await widget.api
            .updateRideLocation(
              active['id'].toString(),
              lat: pos.latitude,
              lng: pos.longitude,
              heading: pos.heading,
              speedKmh: (pos.speed * 3.6).clamp(0.0, 220.0).toDouble(),
              force: force,
            )
            .catchError((_) => <String, dynamic>{});
      } else {
        await widget.api
            .updateCaptainLocation(capId, pos.latitude, pos.longitude, force: force)
            .catchError((_) => <String, dynamic>{});
      }
      for (final m in _cargoMoves) {
        final st = m['status']?.toString() ?? '';
        if (st == 'captain_assigned' || st == 'driver_on_the_way' || st == 'loading' || st == 'in_transit') {
          await widget.api
              .updateCargoMoveLocation(m['id'].toString(), pos.latitude, pos.longitude)
              .catchError((_) {});
        }
      }
    } catch (_) {}
  }

  Future<void> _openOrderChat(Map<String, dynamic> order) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => CaptainOrderChatScreen(
          api: widget.api,
          orderId: order['id'].toString(),
          captainId: widget.captain['id'].toString(),
          captainName: widget.captain['full_name']?.toString() ?? 'الكابتن',
        ),
      ),
    );
    await widget.onRefresh();
  }

  Future<void> _openTripChat(String tripId) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => CaptainTripChatScreen(
          api: widget.api,
          tripId: tripId,
          captainId: widget.captain['id'].toString(),
          captainName: widget.captain['full_name']?.toString() ?? 'الكابتن',
        ),
      ),
    );
    await _loadRideState();
    await widget.onRefresh();
  }

  Future<void> _syncGpsNow() async {
    final capId = widget.captain['id'].toString();
    setState(() => _updatingGps = true);
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) {
        perm = await Geolocator.requestPermission();
      }
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('يرجى السماح بصلاحية الموقع GPS للكابتن')),
          );
        }
        return;
      }
      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.medium),
      ).timeout(const Duration(seconds: 12));
      setState(() => _driverPoint = LatLng(pos.latitude, pos.longitude));
      await widget.api.updateCaptainLocation(capId, pos.latitude, pos.longitude, force: true);
      if (_activeRide != null &&
          const ['accepted', 'arrived', 'in_progress'].contains(_activeRide!['status']?.toString())) {
        await widget.api.updateRideLocation(
          _activeRide!['id'].toString(),
          lat: pos.latitude,
          lng: pos.longitude,
          force: true,
        );
      }
      await widget.onRefresh();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تم تحديث موقعك التشغيلي ✓')),
        );
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _updatingGps = false);
    }
  }

  Future<void> _showDisputeDialog(String tripId) async {
    String cat = 'safety';
    final descCtrl = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Text('إبلاغ / طوارئ للرحلة'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                value: cat,
                decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'التصنيف'),
                items: const [
                  DropdownMenuItem(value: 'safety', child: Text('طارئ سلامة')),
                  DropdownMenuItem(value: 'payment', child: Text('مشكلة دفع')),
                  DropdownMenuItem(value: 'behavior', child: Text('سلوك العميل')),
                  DropdownMenuItem(value: 'other', child: Text('أخرى')),
                ],
                onChanged: (v) => setDlg(() => cat = v ?? 'safety'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: descCtrl,
                maxLines: 3,
                decoration: const InputDecoration(border: OutlineInputBorder(), hintText: 'اشرح الحالة للإدارة...'),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white),
              onPressed: () async {
                if (descCtrl.text.trim().isEmpty) return;
                Navigator.pop(ctx);
                try {
                  await widget.api.reportRideDispute(tripId, category: cat, description: descCtrl.text.trim());
                  if (mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('تم إرسال البلاغ للإدارة')));
                  }
                } catch (e) {
                  if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                }
              },
              child: const Text('إرسال'),
            ),
          ],
        ),
      ),
    );
    descCtrl.dispose();
  }

  List<LatLng> _parseRoutePoints(dynamic rawGeom) {
    if (rawGeom == null) return [];
    try {
      final decoded = rawGeom is String ? jsonDecode(rawGeom) : rawGeom;
      if (decoded is List) {
        final pts = <LatLng>[];
        for (final p in decoded) {
          if (p is List && p.length >= 2) {
            pts.add(LatLng((p[0] as num).toDouble(), (p[1] as num).toDouble()));
          } else if (p is Map && p['lat'] != null && p['lng'] != null) {
            pts.add(LatLng((p['lat'] as num).toDouble(), (p['lng'] as num).toDouble()));
          }
        }
        return pts;
      }
    } catch (_) {}
    return [];
  }

  ({double lat, double lng, String label})? _parseCoords(dynamic latRaw, dynamic lngRaw) {
    final lat = latRaw is num ? latRaw.toDouble() : double.tryParse((latRaw ?? '').toString());
    final lng = lngRaw is num ? lngRaw.toDouble() : double.tryParse((lngRaw ?? '').toString());
    if (lat == null || lng == null || !lat.isFinite || !lng.isFinite || (lat == 0 && lng == 0)) {
      return null;
    }
    return (lat: lat, lng: lng, label: '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}');
  }

  Future<void> _openGoogleMapsCoords(dynamic latRaw, dynamic lngRaw, {required String pointName}) async {
    final coords = _parseCoords(latRaw, lngRaw);
    if (coords == null) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('لا توجد إحداثيات مسجلة لـ$pointName في هذا الطلب')),
        );
      }
      return;
    }
    final latStr = coords.lat.toStringAsFixed(6);
    final lngStr = coords.lng.toStringAsFixed(6);
    final webMapsUri = Uri.parse('https://www.google.com/maps/search/?api=1&query=$latStr,$lngStr');
    final geoUri = Uri.parse('geo:$latStr,$lngStr?q=$latStr,$lngStr');
    try {
      final launched = await launchUrl(webMapsUri, mode: LaunchMode.externalApplication);
      if (launched) return;
      final geoLaunched = await launchUrl(geoUri, mode: LaunchMode.externalApplication);
      if (geoLaunched) return;
    } catch (_) {
      try {
        final geoLaunched = await launchUrl(geoUri, mode: LaunchMode.externalApplication);
        if (geoLaunched) return;
      } catch (_) {}
    }
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('تعذر فتح تطبيق جوجل ماب على الإحداثيات: ${coords.label}')),
      );
    }
  }

  Widget _buildRideMapsCoordButtons(Map<String, dynamic> rideData) {
    final pickupCoords = _parseCoords(rideData['pickup_lat'], rideData['pickup_lng']);
    final dropoffCoords = _parseCoords(rideData['dropoff_lat'], rideData['dropoff_lng']);
    return Row(
      children: [
        Expanded(
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: pickupCoords != null ? const Color(0xFF059669) : Colors.grey.shade300,
              foregroundColor: pickupCoords != null ? Colors.white : Colors.grey.shade700,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
              minimumSize: const Size.fromHeight(48),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            ),
            onPressed: () => _openGoogleMapsCoords(
              rideData['pickup_lat'],
              rideData['pickup_lng'],
              pointName: 'مكان الانطلاق',
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.my_location, size: 15),
                    SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        'الانطلاق (جوجل ماب)',
                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  pickupCoords?.label ?? 'بدون إحداثيات',
                  style: const TextStyle(fontSize: 9.5, fontWeight: FontWeight.w600),
                  textDirection: TextDirection.ltr,
                ),
              ],
            ),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: dropoffCoords != null ? const Color(0xFFEA580C) : Colors.grey.shade300,
              foregroundColor: dropoffCoords != null ? Colors.white : Colors.grey.shade700,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
              minimumSize: const Size.fromHeight(48),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            ),
            onPressed: () => _openGoogleMapsCoords(
              rideData['dropoff_lat'],
              rideData['dropoff_lng'],
              pointName: 'مكان الوجهة',
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.flag_outlined, size: 15),
                    SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        'الوجهة (جوجل ماب)',
                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  dropoffCoords?.label ?? 'بدون إحداثيات',
                  style: const TextStyle(fontSize: 9.5, fontWeight: FontWeight.w600),
                  textDirection: TextDirection.ltr,
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  String _formatOrderElapsed(dynamic rawCreatedAt) {
    final created = DateTime.tryParse((rawCreatedAt ?? '').toString());
    if (created == null) return 'جاهز للتنفيذ';
    final mins = _now.difference(created.toLocal()).inMinutes;
    if (mins < 1) return 'الآن';
    if (mins < 60) return 'منذ $mins دقيقة';
    final hrs = mins ~/ 60;
    return 'منذ $hrs ساعة';
  }

  String _orderStatusAr(String status) {
    switch (status) {
      case 'ready_for_pickup':
        return 'جاهز للاستلام';
      case 'assigned':
      case 'captain_assigned':
        return 'تم التعيين لك';
      case 'on_the_way':
        return 'في الطريق للعميل';
      case 'preparing':
        return 'قيد التجهيز';
      default:
        return 'طلب مفتوح';
    }
  }

  Future<void> _setAvailability(bool nextOnline) async {
    if (_busyAvailability) return;
    setState(() => _busyAvailability = true);
    try {
      await widget.api.setCaptainRideAvailability(
        online: nextOnline,
        lat: _driverPoint.latitude,
        lng: _driverPoint.longitude,
      );
      if (nextOnline) {
        unawaited(_syncGpsNow());
      }
      await widget.onRefresh();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => _busyAvailability = false);
    }
  }

  double _numVal(dynamic raw, [double fallback = 0.0]) {
    if (raw is num) return raw.toDouble();
    return double.tryParse((raw ?? '').toString()) ?? fallback;
  }

  int _intVal(dynamic raw, [int fallback = 0]) {
    if (raw is num) return raw.toInt();
    return int.tryParse((raw ?? '').toString()) ?? fallback;
  }

  @override
  Widget build(BuildContext context) {
    final cap = widget.captain;
    final capId = cap['id'].toString();
    final isApproved = cap['verification_status'] == 'approved' || cap['status'] == 'approved';
    final isOnline = cap['availability_status'] == 'available' || cap['availability_status'] == 'busy';
    final walletBalance = _numVal(cap['wallet_balance']);
    final isWalletBlocked = walletBalance <= 0 || cap['wallet_zero_blocked'] == true;

    final ratingAvg = _numVal(cap['rating_avg'], 5.0);
    final ratingCount = _intVal(cap['rating_count'], _intVal(cap['completed_count']));
    final avatarUrl = (cap['avatar_url'] ?? cap['selfie_url'] ?? '').toString().trim();

    final capOrders = widget.orders.where((o) => o['captain_id'] == capId).toList();
    final openOrders = capOrders.where((o) => o['status'] != 'delivered' && o['status'] != 'cancelled').toList();
    final activeParcels = widget.parcels.where((p) => p['status'] != 'delivered').toList();
    final activeCargo = _cargoMoves.where((m) => m['status'] != 'delivered' && m['status'] != 'cancelled').toList();

    final liveOffers = _rideOffers.where((o) {
      final exp = DateTime.tryParse(o['expires_at']?.toString() ?? '');
      return exp == null || exp.isAfter(_now);
    }).toList();

    // Daily stats computed strictly on Cairo calendar day (resets automatically at 12:00 AM)
    final openTotalCount = openOrders.length +
        activeParcels.length +
        activeCargo.length +
        (_activeRide != null ? 1 : 0);
    final todayOrdersCount = _intVal(cap['today_orders_count']);
    final todayEarnings = _numVal(cap['today_earnings']);
    final cashDue = _numVal(cap['cash_due_to_platform'] ?? cap['cash_on_hand']);

    final activeRoute = _activeRide != null ? _parseRoutePoints(_activeRide!['route_geometry_json']) : <LatLng>[];
    final mapMarkers = <Marker>[
      Marker(
        point: _driverPoint,
        width: 90,
        height: 34,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
          decoration: BoxDecoration(
            color: _primaryRed,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: Colors.white, width: 2),
          ),
          child: const Center(
            child: Text('موقعي', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
          ),
        ),
      ),
      if (_activeRide != null && _activeRide!['pickup_lat'] != null && _activeRide!['pickup_lng'] != null)
        Marker(
          point: LatLng((_activeRide!['pickup_lat'] as num).toDouble(), (_activeRide!['pickup_lng'] as num).toDouble()),
          width: 84,
          height: 34,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
            decoration: BoxDecoration(
              color: CaptainBrand.onlineGreen,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Colors.white, width: 2),
            ),
            child: const Center(
              child: Text('العميل', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
            ),
          ),
        ),
      if (_activeRide != null && _activeRide!['dropoff_lat'] != null && _activeRide!['dropoff_lng'] != null)
        Marker(
          point: LatLng((_activeRide!['dropoff_lat'] as num).toDouble(), (_activeRide!['dropoff_lng'] as num).toDouble()),
          width: 84,
          height: 34,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
            decoration: BoxDecoration(
              color: CaptainBrand.goldDark,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Colors.white, width: 2),
            ),
            child: const Center(
              child: Text('الوجهة', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
            ),
          ),
        ),
    ];

    final showMapNow = _showMap || _activeRide != null;

    return RefreshIndicator(
      color: CaptainBrand.crimson,
      onRefresh: () async {
        await Future.wait([widget.onRefresh(), _loadRideState()]);
      },
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
        children: [
          // 1) HERO PROFILE & SHIFT CONTROL CARD (Reference Layout + Otlobha Identity)
          Container(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
            decoration: CaptainBrand.elevatedCard(radius: 24),
            child: Column(
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    // Right (RTL start): Captain Name, Gold Rating, Live Status
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            (cap['full_name'] ?? 'كابتن اطلبها').toString(),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 19,
                              fontWeight: FontWeight.w900,
                              color: CaptainBrand.ink,
                              height: 1.2,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              const Icon(Icons.star_rounded, color: CaptainBrand.gold, size: 20),
                              const SizedBox(width: 4),
                              Text(
                                ratingAvg.toStringAsFixed(2),
                                style: const TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w900,
                                  color: CaptainBrand.ink,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Flexible(
                                child: Text(
                                  '($ratingCount تقييم)',
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w600,
                                    color: CaptainBrand.muted,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              Icon(
                                Icons.location_on_rounded,
                                size: 17,
                                color: isOnline && !isWalletBlocked && isApproved
                                    ? CaptainBrand.onlineGreen
                                    : CaptainBrand.muted,
                              ),
                              const SizedBox(width: 4),
                              Expanded(
                                child: RichText(
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  text: TextSpan(
                                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                                    children: isOnline && !isWalletBlocked && isApproved
                                        ? const [
                                            TextSpan(
                                              text: 'متصل الآن',
                                              style: TextStyle(color: CaptainBrand.onlineGreen, fontWeight: FontWeight.w800),
                                            ),
                                            TextSpan(
                                              text: ' • جاهز لاستقبال الطلبات',
                                              style: TextStyle(color: CaptainBrand.ink, fontWeight: FontWeight.w600),
                                            ),
                                          ]
                                        : [
                                            TextSpan(
                                              text: !isApproved
                                                  ? 'بانتظار اعتماد الإدارة'
                                                  : isWalletBlocked
                                                      ? 'المحفظة تحتاج شحن'
                                                      : 'غير متصل',
                                              style: const TextStyle(color: CaptainBrand.crimson, fontWeight: FontWeight.w800),
                                            ),
                                            const TextSpan(
                                              text: ' • متوقف حالياً',
                                              style: TextStyle(color: CaptainBrand.muted, fontWeight: FontWeight.w600),
                                            ),
                                          ],
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 12),
                    // Left (RTL end): Circular Avatar with Crimson Ring + Gold Star Badge
                    SizedBox(
                      width: 78,
                      height: 78,
                      child: Stack(
                        clipBehavior: Clip.none,
                        children: [
                          Container(
                            width: 74,
                            height: 74,
                            padding: const EdgeInsets.all(2.5),
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              border: Border.all(color: CaptainBrand.crimson, width: 2.5),
                              color: CaptainBrand.crimsonSoft,
                              boxShadow: const [
                                BoxShadow(
                                  color: Color(0x1FA92224),
                                  blurRadius: 12,
                                  offset: Offset(0, 4),
                                ),
                              ],
                            ),
                            child: ClipOval(
                              child: avatarUrl.isNotEmpty
                                  ? Image.network(
                                      avatarUrl,
                                      fit: BoxFit.cover,
                                      errorBuilder: (_, __, ___) => Image.asset(
                                        'assets/images/otlobha_logo.jpg',
                                        fit: BoxFit.cover,
                                      ),
                                    )
                                  : Container(
                                      color: Colors.white,
                                      padding: const EdgeInsets.all(4),
                                      child: Image.asset(
                                        'assets/images/otlobha_logo.jpg',
                                        fit: BoxFit.contain,
                                      ),
                                    ),
                            ),
                          ),
                          Positioned(
                            bottom: 2,
                            right: -2,
                            child: Container(
                              width: 26,
                              height: 26,
                              decoration: BoxDecoration(
                                color: CaptainBrand.gold,
                                shape: BoxShape.circle,
                                border: Border.all(color: Colors.white, width: 2),
                                boxShadow: const [
                                  BoxShadow(color: Color(0x33000000), blurRadius: 4, offset: Offset(0, 2)),
                                ],
                              ),
                              child: const Icon(Icons.star_rounded, color: Colors.white, size: 15),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),

                // Status Banners or Tactile Shift Switch + GPS Pill
                if (!isApproved)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    decoration: BoxDecoration(
                      color: CaptainBrand.goldSoft,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: CaptainBrand.gold),
                    ),
                    child: Text(
                      'حسابك بانتظار اعتماد الإدارة (${cap['status']}) — لا يمكنك استقبال الطلبات قبل الموافقة.',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF92400E)),
                    ),
                  )
                else if (isWalletBlocked)
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: CaptainBrand.crimsonSoft,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: CaptainBrand.crimsonBorder),
                        ),
                        child: const Text(
                          'رصيد محفظتك وصل إلى 0 ج.م — تم إيقاف استقبال الطلبات تلقائياً. اشحن محفظتك لبدء العمل فوراً.',
                          style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: CaptainBrand.crimsonDark),
                        ),
                      ),
                      if (widget.onOpenWalletChat != null) ...[
                        const SizedBox(height: 8),
                        ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: CaptainBrand.crimson,
                            foregroundColor: Colors.white,
                            minimumSize: const Size.fromHeight(44),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                          ),
                          onPressed: widget.onOpenWalletChat,
                          icon: const Icon(Icons.account_balance_wallet_rounded, size: 18),
                          label: const Text('فتح شات شحن المحفظة الآن', style: TextStyle(fontWeight: FontWeight.w900)),
                        ),
                      ],
                    ],
                  )
                else
                  Row(
                    children: [
                      // Segmented التشغيل ▶ / إيقاف ⏻ pill control
                      Expanded(
                        child: Container(
                          height: 48,
                          padding: const EdgeInsets.all(3),
                          decoration: BoxDecoration(
                            color: CaptainBrand.surfaceMuted,
                            borderRadius: BorderRadius.circular(30),
                            border: Border.all(color: CaptainBrand.hairline),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: GestureDetector(
                                  onTap: _busyAvailability || isOnline ? null : () => _setAvailability(true),
                                  child: AnimatedContainer(
                                    duration: const Duration(milliseconds: 220),
                                    decoration: BoxDecoration(
                                      gradient: isOnline
                                          ? const LinearGradient(
                                              colors: [CaptainBrand.onlineGreen, CaptainBrand.onlineGreenDark],
                                            )
                                          : null,
                                      borderRadius: BorderRadius.circular(26),
                                      boxShadow: isOnline
                                          ? const [
                                              BoxShadow(
                                                color: Color(0x4016A34A),
                                                blurRadius: 8,
                                                offset: Offset(0, 3),
                                              ),
                                            ]
                                          : null,
                                    ),
                                    child: Center(
                                      child: Row(
                                        mainAxisAlignment: MainAxisAlignment.center,
                                        children: [
                                          Icon(
                                            Icons.play_arrow_rounded,
                                            size: 20,
                                            color: isOnline ? Colors.white : CaptainBrand.muted,
                                          ),
                                          const SizedBox(width: 4),
                                          Text(
                                            'تشغيل',
                                            style: TextStyle(
                                              fontSize: 13.5,
                                              fontWeight: FontWeight.w900,
                                              color: isOnline ? Colors.white : CaptainBrand.muted,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                              Expanded(
                                child: GestureDetector(
                                  onTap: _busyAvailability || !isOnline ? null : () => _setAvailability(false),
                                  child: AnimatedContainer(
                                    duration: const Duration(milliseconds: 220),
                                    decoration: BoxDecoration(
                                      color: !isOnline ? CaptainBrand.crimson : Colors.transparent,
                                      borderRadius: BorderRadius.circular(26),
                                      boxShadow: !isOnline
                                          ? const [
                                              BoxShadow(
                                                color: Color(0x33A92224),
                                                blurRadius: 8,
                                                offset: Offset(0, 3),
                                              ),
                                            ]
                                          : null,
                                    ),
                                    child: Center(
                                      child: Row(
                                        mainAxisAlignment: MainAxisAlignment.center,
                                        children: [
                                          Icon(
                                            Icons.power_settings_new_rounded,
                                            size: 18,
                                            color: !isOnline ? Colors.white : CaptainBrand.ink,
                                          ),
                                          const SizedBox(width: 4),
                                          Text(
                                            'إيقاف',
                                            style: TextStyle(
                                              fontSize: 13.5,
                                              fontWeight: FontWeight.w800,
                                              color: !isOnline ? Colors.white : CaptainBrand.ink,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      // GPS ✓ Pill Button
                      InkWell(
                        onTap: _updatingGps ? null : _syncGpsNow,
                        borderRadius: BorderRadius.circular(30),
                        child: Container(
                          height: 48,
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          decoration: BoxDecoration(
                            color: CaptainBrand.surfaceMuted,
                            borderRadius: BorderRadius.circular(30),
                            border: Border.all(color: CaptainBrand.hairline),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (_updatingGps)
                                const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2, color: CaptainBrand.crimson),
                                )
                              else
                                const Icon(Icons.check_circle_rounded, color: CaptainBrand.onlineGreen, size: 19),
                              const SizedBox(width: 6),
                              const Text(
                                'GPS',
                                style: TextStyle(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w900,
                                  color: CaptainBrand.ink,
                                  letterSpacing: 0.3,
                                ),
                              ),
                              const SizedBox(width: 4),
                              const Icon(Icons.near_me_rounded, color: CaptainBrand.crimson, size: 18),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
              ],
            ),
          ),

          const SizedBox(height: 14),

          // 2) 4-COLUMN KPI METRICS STRIP CARD (Matching Reference Exact Order)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 6),
            decoration: CaptainBrand.elevatedCard(radius: 22),
            child: IntrinsicHeight(
              child: Row(
                children: [
                  _buildKpiColumn(
                    icon: Icons.assignment_rounded,
                    iconColor: CaptainBrand.crimson,
                    label: 'الأوردرات\nالمفتوحة',
                    value: '$openTotalCount',
                    valueColor: CaptainBrand.crimson,
                    onTap: () => widget.onOpenOrdersTab('open'),
                  ),
                  _verticalHairline(),
                  _buildKpiColumn(
                    icon: Icons.event_note_rounded,
                    iconColor: CaptainBrand.crimson,
                    label: 'أوردرات\nاليوم',
                    value: '$todayOrdersCount',
                    valueColor: CaptainBrand.ink,
                    onTap: () => widget.onOpenOrdersTab('completed'),
                  ),
                  _verticalHairline(),
                  _buildKpiColumn(
                    icon: Icons.monetization_on_rounded,
                    iconColor: CaptainBrand.gold,
                    label: 'أرباح\nاليوم',
                    value: todayEarnings.toStringAsFixed(todayEarnings == todayEarnings.roundToDouble() ? 0 : 2),
                    unit: 'ج.م',
                    valueColor: CaptainBrand.ink,
                    onTap: widget.onOpenSettlementTab,
                  ),
                  _verticalHairline(),
                  _buildKpiColumn(
                    icon: Icons.savings_rounded,
                    iconColor: CaptainBrand.onlineGreen,
                    label: 'كاش مستحق\nللمنصة',
                    value: cashDue.toStringAsFixed(cashDue == cashDue.roundToDouble() ? 0 : 2),
                    unit: 'ج.م',
                    valueColor: cashDue > 0 ? CaptainBrand.crimsonDark : CaptainBrand.onlineGreenDark,
                    onTap: widget.onOpenSettlementTab,
                  ),
                ],
              ),
            ),
          ),

          const SizedBox(height: 14),

          // 3) INCOMING TIMED RIDE OFFERS (Auto-Dispatch)
          if (liveOffers.isNotEmpty) ...[
            _buildSectionHeader(
              title: 'طلبات المشاوير الواردة الآن',
              count: liveOffers.length,
              accentColor: CaptainBrand.crimson,
            ),
            const SizedBox(height: 8),
            ...liveOffers.map((offer) {
              final exp = DateTime.tryParse(offer['expires_at']?.toString() ?? '');
              final remain = exp != null ? exp.difference(_now).inSeconds.clamp(0, 999).toInt() : 30;
              final offerId = offer['id'].toString();
              return Container(
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.all(14),
                decoration: CaptainBrand.elevatedCard(
                  color: CaptainBrand.crimsonSoft,
                  radius: 20,
                  borderColor: CaptainBrand.crimson,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'طلب رحلة · ${offer['vehicle_type']}',
                          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14.5, color: CaptainBrand.ink),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: CaptainBrand.gold,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Text(
                            '$remain ثانية',
                            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 12, color: Colors.white),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text('من: ${offer['pickup_address']}', style: const TextStyle(fontSize: 12.5, color: CaptainBrand.ink)),
                    Text('إلى: ${offer['dropoff_address']}', style: const TextStyle(fontSize: 12.5, color: CaptainBrand.ink)),
                    const SizedBox(height: 4),
                    Text(
                      'المسافة: ${offer['distance_km']} كم · الأجرة: ${offer['estimated_fare']} ج.م',
                      style: const TextStyle(fontWeight: FontWeight.w900, color: CaptainBrand.crimson, fontSize: 13.5),
                    ),
                    const SizedBox(height: 10),
                    _buildRideMapsCoordButtons(offer),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          flex: 2,
                          child: ElevatedButton.icon(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: CaptainBrand.onlineGreen,
                              foregroundColor: Colors.white,
                              minimumSize: const Size.fromHeight(44),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                            ),
                            onPressed: _busyRideAction
                                ? null
                                : () async {
                                    setState(() => _busyRideAction = true);
                                    try {
                                      await widget.api.acceptRideOffer(offerId);
                                      unawaited(_sendFreshLocationFix(force: true));
                                      await _loadRideState();
                                      await widget.onRefresh();
                                    } catch (e) {
                                      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                                    } finally {
                                      if (mounted) setState(() => _busyRideAction = false);
                                    }
                                  },
                            icon: const Icon(Icons.check_circle_rounded, size: 18),
                            label: const Text('قبول الرحلة', style: TextStyle(fontWeight: FontWeight.w900)),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: CaptainBrand.crimson,
                              side: const BorderSide(color: CaptainBrand.crimson),
                              minimumSize: const Size.fromHeight(44),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                            ),
                            onPressed: _busyRideAction
                                ? null
                                : () async {
                                    setState(() => _busyRideAction = true);
                                    try {
                                      await widget.api.rejectRideOffer(offerId);
                                      await _loadRideState();
                                    } catch (e) {
                                      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                                    } finally {
                                      if (mounted) setState(() => _busyRideAction = false);
                                    }
                                  },
                            child: const Text('رفض', style: TextStyle(fontWeight: FontWeight.w800)),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              );
            }),
            const SizedBox(height: 6),
          ],

          // 4) ACTIVE RIDE STEPPER CARD
          if (_activeRide != null) ...[
            _buildActiveRideStepper(_activeRide!),
            const SizedBox(height: 14),
          ],

          // 5) OPEN ORDERS SECTION CARD (Reference Layout with Soft Crimson Sub-Cards & "اذهب للعمل")
          Container(
            padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
            decoration: CaptainBrand.elevatedCard(radius: 22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Row(
                      children: [
                        const Text(
                          'الأوردرات المفتوحة',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w900,
                            color: CaptainBrand.crimson,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Container(
                          width: 26,
                          height: 26,
                          decoration: const BoxDecoration(
                            color: CaptainBrand.crimson,
                            shape: BoxShape.circle,
                          ),
                          child: Center(
                            child: Text(
                              '${openOrders.length}',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 13,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    InkWell(
                      onTap: () => widget.onOpenOrdersTab('all'),
                      borderRadius: BorderRadius.circular(10),
                      child: const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              'عرض الكل',
                              style: TextStyle(
                                fontSize: 13.5,
                                fontWeight: FontWeight.w800,
                                color: CaptainBrand.ink,
                              ),
                            ),
                            SizedBox(width: 2),
                            Icon(Icons.chevron_left_rounded, size: 20, color: CaptainBrand.crimson),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),

                if (openOrders.isEmpty)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 20),
                    decoration: BoxDecoration(
                      color: CaptainBrand.canvas,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: CaptainBrand.hairline),
                    ),
                    child: Column(
                      children: [
                        Container(
                          width: 52,
                          height: 52,
                          decoration: const BoxDecoration(
                            color: CaptainBrand.crimsonSoft,
                            shape: BoxShape.circle,
                          ),
                          child: const Icon(Icons.delivery_dining_rounded, color: CaptainBrand.crimson, size: 28),
                        ),
                        const SizedBox(height: 8),
                        const Text(
                          'لا توجد أوردرات مفتوحة حالياً',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: CaptainBrand.ink),
                        ),
                        const SizedBox(height: 3),
                        const Text(
                          'ابقِ زر التشغيل مفعلاً لاستقبال الطلبات فور تجهيزها',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 11.5, color: CaptainBrand.muted),
                        ),
                      ],
                    ),
                  )
                else
                  ...openOrders.map((raw) {
                    final o = Map<String, dynamic>.from(raw as Map);
                    final orderId = o['id'].toString();
                    final orderNum = (o['order_number'] ?? orderId).toString();
                    final zoneOrAddress = (o['zone_name'] ?? o['address_landmark'] ?? o['merchant_name'] ?? 'المنزلة').toString();
                    final elapsedLabel = _formatOrderElapsed(o['created_at']);
                    final statusLabel = _orderStatusAr((o['status'] ?? '').toString());
                    final hasProof = o['delivery_proof_image_url'] != null && o['delivery_proof_image_url'].toString().isNotEmpty;
                    final isExpanded = _expandedOrderId == orderId;

                    return Container(
                      margin: const EdgeInsets.only(bottom: 10),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: CaptainBrand.crimsonSoft,
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(color: CaptainBrand.crimsonBorder, width: 1.2),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.center,
                            children: [
                              // Right (RTL start): Order Number, Location Pin, Time
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'طلب رقم #$orderNum',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        fontSize: 15,
                                        fontWeight: FontWeight.w900,
                                        color: CaptainBrand.ink,
                                      ),
                                    ),
                                    const SizedBox(height: 5),
                                    Row(
                                      children: [
                                        const Icon(Icons.location_on_rounded, size: 16, color: CaptainBrand.crimson),
                                        const SizedBox(width: 4),
                                        Expanded(
                                          child: Text(
                                            zoneOrAddress,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(
                                              fontSize: 12.5,
                                              fontWeight: FontWeight.w700,
                                              color: CaptainBrand.ink,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 4),
                                    Row(
                                      children: [
                                        const Icon(Icons.access_time_rounded, size: 15, color: CaptainBrand.muted),
                                        const SizedBox(width: 4),
                                        Flexible(
                                          child: Text(
                                            '$elapsedLabel · $statusLabel',
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(
                                              fontSize: 11.5,
                                              fontWeight: FontWeight.w600,
                                              color: CaptainBrand.muted,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              // Center: Official Otlobha Delivery Scooter Badge
                              Container(
                                width: 56,
                                height: 56,
                                padding: const EdgeInsets.all(4),
                                decoration: BoxDecoration(
                                  color: Colors.white,
                                  shape: BoxShape.circle,
                                  border: Border.all(color: CaptainBrand.crimsonBorder, width: 1.5),
                                ),
                                child: ClipOval(
                                  child: Image.asset(
                                    'assets/images/otlobha_logo.jpg',
                                    fit: BoxFit.contain,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 10),
                              // Left (RTL end): Crimson "اذهب للعمل" Action Button
                              InkWell(
                                onTap: () {
                                  setState(() {
                                    _expandedOrderId = isExpanded ? null : orderId;
                                  });
                                },
                                borderRadius: BorderRadius.circular(16),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
                                  decoration: BoxDecoration(
                                    gradient: const LinearGradient(
                                      begin: Alignment.topCenter,
                                      end: Alignment.bottomCenter,
                                      colors: [CaptainBrand.crimsonBright, CaptainBrand.crimson],
                                    ),
                                    borderRadius: BorderRadius.circular(16),
                                    boxShadow: const [
                                      BoxShadow(
                                        color: Color(0x38A92224),
                                        blurRadius: 10,
                                        offset: Offset(0, 4),
                                      ),
                                    ],
                                  ),
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(
                                        isExpanded ? Icons.keyboard_arrow_up_rounded : Icons.near_me_rounded,
                                        color: Colors.white,
                                        size: 20,
                                      ),
                                      const SizedBox(height: 3),
                                      Text(
                                        isExpanded ? 'إخفاء' : 'اذهب للعمل',
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontSize: 12,
                                          fontWeight: FontWeight.w900,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ),

                          // Expanded Operational Details & Actions
                          if (isExpanded) ...[
                            const Padding(
                              padding: EdgeInsets.symmetric(vertical: 10),
                              child: Divider(color: CaptainBrand.crimsonBorder, height: 1),
                            ),
                            Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(color: CaptainBrand.hairline),
                              ),
                              child: CaptainOrderDetailsBlock(order: o),
                            ),
                            const SizedBox(height: 10),
                            if (CaptainOrderOfferActions.isOffered(o)) ...[
                              CaptainOrderOfferActions(api: widget.api, order: o, onRefresh: widget.onRefresh),
                              const SizedBox(height: 10),
                            ],
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                OutlinedButton.icon(
                                  style: OutlinedButton.styleFrom(
                                    foregroundColor: CaptainBrand.crimson,
                                    side: const BorderSide(color: CaptainBrand.crimsonBorder),
                                    backgroundColor: Colors.white,
                                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                  ),
                                  onPressed: () => _openOrderChat(o),
                                  icon: const Icon(Icons.chat_bubble_outline_rounded, size: 15),
                                  label: Text('الشات (${o['chat_count'] ?? 0})', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                                ),
                                if (o['status'] != 'on_the_way' && !CaptainOrderOfferActions.isOffered(o))
                                  ElevatedButton.icon(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: CaptainBrand.ink,
                                      foregroundColor: Colors.white,
                                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                    ),
                                    onPressed: () async {
                                      try {
                                        await widget.api.updateOrderStatus(capId, orderId, 'on_the_way');
                                        unawaited(_sendFreshLocationFix(force: true));
                                        await widget.onRefresh();
                                        if (mounted) await _openOrderChat(o);
                                      } catch (e) {
                                        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                                      }
                                    },
                                    icon: const Icon(Icons.inventory_2_outlined, size: 15),
                                    label: const Text('تم الاستلام', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                                  ),
                                ElevatedButton.icon(
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor: CaptainBrand.onlineGreen,
                                    foregroundColor: Colors.white,
                                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                  ),
                                  onPressed: () async {
                                    if (!hasProof) {
                                      ScaffoldMessenger.of(context).showSnackBar(
                                        const SnackBar(content: Text('شرط إلزامي: صوّر الأوردر عند منزل العميل وأرسله في الشات أولاً')),
                                      );
                                      await _openOrderChat(o);
                                      return;
                                    }
                                    try {
                                      await widget.api.updateOrderStatus(capId, orderId, 'delivered');
                                      await widget.onRefresh();
                                    } catch (e) {
                                      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                                    }
                                  },
                                  icon: const Icon(Icons.check_circle_outline_rounded, size: 15),
                                  label: const Text('تم التسليم', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                                ),
                              ],
                            ),
                          ],
                        ],
                      ),
                    );
                  }),
              ],
            ),
          ),

          // 6) INTERCITY TRAVEL BANNER (Only when enabled by Admin)
          if ((cap['can_publish_private_travel'] == true ||
                  cap['can_publish_private_travel'] == 1 ||
                  cap['can_publish_public_travel'] == true ||
                  cap['can_publish_public_travel'] == 1) &&
              widget.onOpenTravelTab != null) ...[
            const SizedBox(height: 14),
            InkWell(
              onTap: widget.onOpenTravelTab,
              borderRadius: BorderRadius.circular(20),
              child: Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [CaptainBrand.crimsonDark, CaptainBrand.crimson],
                  ),
                  borderRadius: BorderRadius.circular(20),
                  boxShadow: const [
                    BoxShadow(color: Color(0x28A92224), blurRadius: 12, offset: Offset(0, 5)),
                  ],
                ),
                child: Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: Colors.white.withOpacity(0.18),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: const Icon(Icons.commute_rounded, color: CaptainBrand.gold, size: 25),
                    ),
                    const SizedBox(width: 12),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'نشر إعلان رحلة سفر (خاص / عام)',
                            style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 14),
                          ),
                          SizedBox(height: 2),
                          Text(
                            'انشر رحلة بمدة زمنية وحدد مكان التواجد والأجرة وعدد الركاب',
                            style: TextStyle(color: Colors.white70, fontSize: 11.5),
                          ),
                        ],
                      ),
                    ),
                    const Icon(Icons.chevron_left_rounded, color: Colors.white),
                  ],
                ),
              ),
            ),
          ],

          // 7) ASSIGNED CARGO MOVING JOBS ("انقل أشيائك")
          if (activeCargo.isNotEmpty) ...[
            const SizedBox(height: 14),
            _buildSectionHeader(
              title: 'مهام «انقل أشيائك» (نقل أغراض)',
              count: activeCargo.length,
              accentColor: CaptainBrand.goldDark,
            ),
            const SizedBox(height: 8),
            ...activeCargo.map((m) {
              final mid = m['id'].toString();
              final st = (m['status'] ?? '').toString();
              final offered = m['offered_captain_id'] != null && m['captain_id'] == null;
              final otpCtrl = _otpCtrls.putIfAbsent('cargo_$mid', () => TextEditingController());
              final photos = (m['photos'] as List?) ?? [];
              final workers = ((m['workers'] as List?) ?? const []).whereType<Map>()
                  .map((e) => Map<String, dynamic>.from(e)).where((w) => w['status'] != 'declined').toList();
              final needed = (m['workers_count'] as num?)?.toInt() ?? 0;
              final accepted = (m['workers_accepted_count'] as num?)?.toInt() ?? 0;
              final arrived = (m['workers_arrived_count'] as num?)?.toInt() ?? 0;
              final workersReady = needed == 0 || accepted >= needed;
              final statusAr = switch (st) {
                'pending' => offered ? 'أوردر نقل جديد' : 'في انتظار القبول',
                'captain_assigned' => 'تم قبول الأوردر',
                'driver_on_the_way' => 'في الطريق للتحميل',
                'loading' => 'جاري التحميل',
                'in_transit' => 'في الطريق للوصول',
                _ => st,
              };
              Future<void> act(Future<void> Function() fn) async {
                try { await fn(); await _loadRideState(); }
                catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
              }
              return Container(
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: CaptainBrand.gold)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Container(width: double.infinity, padding: const EdgeInsets.all(14),
                    decoration: const BoxDecoration(borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
                      gradient: LinearGradient(colors: [CaptainBrand.crimsonDark, CaptainBrand.crimson])),
                    child: Row(children: [
                      const CircleAvatar(backgroundColor: Colors.white, child: Icon(Icons.local_shipping_rounded, color: CaptainBrand.crimson)),
                      const SizedBox(width: 10),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(statusAr, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 16)),
                        Text('${m['request_number']} · ${m['vehicle_label_ar']} · ${m['distance_km']} كم',
                          style: const TextStyle(color: Colors.white70, fontSize: 11.5)),
                      ])),
                      Text('${m['final_total'] ?? m['estimated_total']} ج', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 18)),
                    ])),
                  Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    ListTile(contentPadding: EdgeInsets.zero,
                      leading: const CircleAvatar(backgroundColor: CaptainBrand.goldSoft, child: Icon(Icons.person, color: CaptainBrand.goldDark)),
                      title: Text(m['customer_name'].toString(), style: const TextStyle(fontWeight: FontWeight.w900)),
                      subtitle: const Text('العميل'),
                      trailing: (m['customer_phone']?.toString() ?? '').isEmpty ? null : IconButton(
                        icon: const Icon(Icons.call, color: CaptainBrand.crimson),
                        onPressed: () => launchUrl(Uri(scheme: 'tel', path: m['customer_phone'].toString())))),
                    ListTile(contentPadding: EdgeInsets.zero,
                      leading: const CircleAvatar(backgroundColor: CaptainBrand.onlineGreen, child: Icon(Icons.trip_origin, color: Colors.white)),
                      title: const Text('نقطة التحميل', style: TextStyle(fontWeight: FontWeight.bold)),
                      subtitle: Text(m['pickup_address'].toString()),
                      trailing: TextButton(onPressed: () => _openGoogleMapsCoords(m['pickup_lat'], m['pickup_lng'], pointName: 'نقطة التحميل'), child: const Text('الاتجاهات'))),
                    ListTile(contentPadding: EdgeInsets.zero,
                      leading: const CircleAvatar(backgroundColor: CaptainBrand.crimson, child: Icon(Icons.location_on, color: Colors.white)),
                      title: const Text('نقطة الوصول', style: TextStyle(fontWeight: FontWeight.bold)),
                      subtitle: Text(m['dropoff_address'].toString()),
                      trailing: TextButton(onPressed: () => _openGoogleMapsCoords(m['dropoff_lat'], m['dropoff_lng'], pointName: 'نقطة الوصول'), child: const Text('الاتجاهات'))),
                    const Divider(),
                    Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('العمال ($accepted/$needed)', style: const TextStyle(fontWeight: FontWeight.w900)),
                        if (needed == 0) const Text('بدون عمال', style: TextStyle(color: CaptainBrand.muted)),
                        ...workers.map((w) => Card(child: ListTile(dense: true,
                          leading: const CircleAvatar(child: Icon(Icons.person)),
                          title: Text(w['name'].toString(), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12.5)),
                          subtitle: Text(w['status'] == 'arrived' ? 'وصل' : w['status'] == 'accepted' ? 'قبل المهمة' : 'مستني قبوله', style: const TextStyle(fontSize: 11)),
                          trailing: (w['phone']?.toString() ?? '').isEmpty ? null : IconButton(
                            icon: const Icon(Icons.call, size: 19),
                            onPressed: () => launchUrl(Uri(scheme: 'tel', path: w['phone'].toString())))))),
                      ])),
                      const SizedBox(width: 10),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Text('الأغراض', style: TextStyle(fontWeight: FontWeight.w900)),
                        Text(m['items_description']?.toString() ?? '', style: const TextStyle(fontSize: 12)),
                        if (photos.isNotEmpty) Text('${photos.length} صور مرفقة', style: const TextStyle(fontSize: 11.5, color: CaptainBrand.muted)),
                        if ((m['floor_notes']?.toString() ?? '').isNotEmpty)
                          Text(m['floor_notes'].toString(), style: const TextStyle(fontSize: 11.5)),
                      ])),
                    ]),
                    const SizedBox(height: 10),
                    if (offered) Row(children: [
                      Expanded(child: OutlinedButton(onPressed: () => act(() => widget.api.respondCargoOffer(mid, false)),
                        style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(50), foregroundColor: CaptainBrand.crimson),
                        child: const Text('رفض', style: TextStyle(fontWeight: FontWeight.w900)))),
                      const SizedBox(width: 10),
                      Expanded(flex: 2, child: ElevatedButton(onPressed: () => act(() => widget.api.respondCargoOffer(mid, true)),
                        style: ElevatedButton.styleFrom(backgroundColor: CaptainBrand.onlineGreen, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(50)),
                        child: const Text('قبول الأوردر', style: TextStyle(fontWeight: FontWeight.w900)))),
                    ]),
                    if (st == 'captain_assigned') ...[
                      if (!workersReady) Padding(padding: const EdgeInsets.only(bottom: 8),
                        child: Text('مش هتتحرك إلا بوجود العمال: قبل $accepted من $needed',
                          style: const TextStyle(fontWeight: FontWeight.bold, color: CaptainBrand.crimson))),
                      ElevatedButton(onPressed: workersReady ? () => act(() => widget.api.updateCargoMoveStatus(mid, 'driver_on_the_way', lat: _driverPoint.latitude, lng: _driverPoint.longitude)) : null,
                        style: ElevatedButton.styleFrom(backgroundColor: CaptainBrand.crimson, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(52)),
                        child: const Text('في الطريق للتحميل', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16))),
                    ],
                    if (st == 'driver_on_the_way') ...[
                      if (needed > 0 && arrived < needed) Padding(padding: const EdgeInsets.only(bottom: 8),
                        child: Text('التحميل يستنى وصول العمال: وصل $arrived من $needed',
                          style: const TextStyle(fontWeight: FontWeight.bold, color: CaptainBrand.crimson))),
                      ElevatedButton(onPressed: (needed == 0 || arrived >= needed) ? () => act(() => widget.api.updateCargoMoveStatus(mid, 'loading', lat: _driverPoint.latitude, lng: _driverPoint.longitude)) : null,
                        style: ElevatedButton.styleFrom(backgroundColor: CaptainBrand.goldDark, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(52)),
                        child: const Text('بدء التحميل')),
                    ],
                    if (st == 'loading') ElevatedButton(
                      onPressed: () => act(() => widget.api.updateCargoMoveStatus(mid, 'in_transit', lat: _driverPoint.latitude, lng: _driverPoint.longitude)),
                      style: ElevatedButton.styleFrom(backgroundColor: CaptainBrand.crimson, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(52)),
                      child: const Text('انطلقت لمكان الوصول')),
                    if (st == 'in_transit') Row(children: [
                      Expanded(child: TextField(controller: otpCtrl, keyboardType: TextInputType.number,
                        decoration: const InputDecoration(isDense: true, hintText: 'رمز OTP من العميل'))),
                      const SizedBox(width: 8),
                      ElevatedButton(onPressed: () => act(() async {
                          await widget.api.updateCargoMoveStatus(mid, 'delivered', deliveryOtp: otpCtrl.text.trim(), lat: _driverPoint.latitude, lng: _driverPoint.longitude);
                          await widget.onRefresh();
                        }),
                        style: ElevatedButton.styleFrom(backgroundColor: CaptainBrand.onlineGreen, foregroundColor: Colors.white),
                        child: const Text('تأكيد التسليم')),
                    ]),
                  ])),
                ]),
              );
            }),
          ],

          // 8) ACTIVE PARCELS (OTP)
          if (activeParcels.isNotEmpty) ...[
            const SizedBox(height: 14),
            _buildSectionHeader(
              title: 'مهام الطرود (تأكيد بـ OTP)',
              count: activeParcels.length,
              accentColor: CaptainBrand.crimson,
            ),
            const SizedBox(height: 8),
            ...activeParcels.map((p) {
              final ctrl = _otpCtrls.putIfAbsent(p['id'].toString(), () => TextEditingController());
              return Container(
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.all(14),
                decoration: CaptainBrand.elevatedCard(radius: 18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${p['delivery_number']} · ${p['item_category']}',
                        style: const TextStyle(fontWeight: FontWeight.w900, color: CaptainBrand.ink)),
                    const SizedBox(height: 3),
                    Text('${p['pickup_address']} ← ${p['dropoff_address']}',
                        style: const TextStyle(fontSize: 12, color: CaptainBrand.muted)),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: ctrl,
                            keyboardType: TextInputType.number,
                            decoration: const InputDecoration(isDense: true, hintText: 'OTP المستلم'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(backgroundColor: CaptainBrand.onlineGreen, foregroundColor: Colors.white),
                          onPressed: () async {
                            try {
                              await widget.api.completeParcelWithOtp(capId, p['id'].toString(), ctrl.text);
                              await widget.onRefresh();
                            } catch (e) {
                              if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                            }
                          },
                          child: const Text('تأكيد التسليم'),
                        ),
                      ],
                    ),
                  ],
                ),
              );
            }),
          ],

          // 9) COLLAPSIBLE LIVE OPENSTREETMAP (Auto-shown on active ride, toggleable anytime)
          const SizedBox(height: 14),
          Container(
            decoration: CaptainBrand.elevatedCard(radius: 20),
            child: Column(
              children: [
                InkWell(
                  onTap: () => setState(() => _showMap = !_showMap),
                  borderRadius: BorderRadius.circular(20),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                    child: Row(
                      children: [
                        Container(
                          width: 36,
                          height: 36,
                          decoration: BoxDecoration(
                            color: CaptainBrand.crimsonSoft,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Icon(Icons.map_rounded, color: CaptainBrand.crimson, size: 20),
                        ),
                        const SizedBox(width: 10),
                        const Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'خريطة الموقع والمسار المباشر',
                                style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: CaptainBrand.ink),
                              ),
                              Text(
                                'اضغط لعرض أو إخفاء موقعك الحي ومسار الرحلة',
                                style: TextStyle(fontSize: 11, color: CaptainBrand.muted),
                              ),
                            ],
                          ),
                        ),
                        Icon(
                          showMapNow ? Icons.keyboard_arrow_up_rounded : Icons.keyboard_arrow_down_rounded,
                          color: CaptainBrand.crimson,
                        ),
                      ],
                    ),
                  ),
                ),
                if (showMapNow)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(14),
                      child: SizedBox(
                        height: 210,
                        child: Stack(
                          children: [
                            FlutterMap(
                              options: MapOptions(initialCenter: _driverPoint, initialZoom: 13.8),
                              children: [
                                TileLayer(urlTemplate: _tileUrl, userAgentPackageName: 'com.otlobha.captain'),
                                if (activeRoute.length > 1)
                                  PolylineLayer(
                                    polylines: [Polyline(points: activeRoute, color: _primaryRed, strokeWidth: 4)],
                                  ),
                                MarkerLayer(markers: mapMarkers),
                              ],
                            ),
                            Positioned(
                              left: 8,
                              bottom: 6,
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                decoration: BoxDecoration(
                                  color: Colors.white.withOpacity(0.9),
                                  borderRadius: BorderRadius.circular(6),
                                ),
                                child: Text(_attribution, style: const TextStyle(fontSize: 9.5, color: Colors.black87)),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _verticalHairline() {
    return Container(
      width: 1,
      margin: const EdgeInsets.symmetric(vertical: 8),
      color: CaptainBrand.hairline,
    );
  }

  Widget _buildKpiColumn({
    required IconData icon,
    required Color iconColor,
    required String label,
    required String value,
    String? unit,
    required Color valueColor,
    required VoidCallback onTap,
  }) {
    return Expanded(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, color: iconColor, size: 28),
              const SizedBox(height: 6),
              Text(
                label,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w700,
                  color: CaptainBrand.ink,
                  height: 1.25,
                ),
              ),
              const SizedBox(height: 6),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  value,
                  style: TextStyle(
                    fontSize: 17.5,
                    fontWeight: FontWeight.w900,
                    color: valueColor,
                  ),
                ),
              ),
              if (unit != null)
                Text(
                  unit,
                  style: const TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w800,
                    color: CaptainBrand.muted,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildSectionHeader({
    required String title,
    required int count,
    required Color accentColor,
  }) {
    return Row(
      children: [
        Text(
          title,
          style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w900, color: accentColor),
        ),
        const SizedBox(width: 8),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
          decoration: BoxDecoration(
            color: accentColor,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Text(
            '$count',
            style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w900),
          ),
        ),
      ],
    );
  }

  Widget _buildActiveRideStepper(Map<String, dynamic> trip) {
    final st = (trip['status'] ?? '').toString();
    final tid = trip['id'].toString();
    final phone = trip['customer_phone']?.toString() ?? '';
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: CaptainBrand.elevatedCard(
        color: CaptainBrand.onlineGreenSoft,
        radius: 22,
        borderColor: CaptainBrand.onlineGreen,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text('رحلة نشطة · ${trip['trip_number']}',
                  style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14.5, color: CaptainBrand.ink)),
              Text('${trip['final_fare'] ?? trip['estimated_fare']} ج.م',
                  style: const TextStyle(fontWeight: FontWeight.w900, color: CaptainBrand.crimson, fontSize: 15)),
            ],
          ),
          const SizedBox(height: 5),
          Text('العميل: ${trip['customer_name']} ${phone.isNotEmpty ? '($phone)' : ''}',
              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: CaptainBrand.ink)),
          Text('الانطلاق: ${trip['pickup_address']}', style: const TextStyle(fontSize: 12)),
          Text('الوجهة: ${trip['dropoff_address']}', style: const TextStyle(fontSize: 12)),
          const SizedBox(height: 8),
          _buildRideMapsCoordButtons(trip),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              if (phone.isNotEmpty)
                OutlinedButton.icon(
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: phone));
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('تم نسخ رقم العميل: $phone')));
                  },
                  icon: const Icon(Icons.phone_rounded, size: 15),
                  label: const Text('نسخ الرقم', style: TextStyle(fontSize: 11.5)),
                ),
              OutlinedButton.icon(
                onPressed: () => _openTripChat(tid),
                icon: const Icon(Icons.chat_rounded, size: 15),
                label: const Text('محادثة العميل', style: TextStyle(fontSize: 11.5)),
              ),
              OutlinedButton.icon(
                onPressed: () => _showDisputeDialog(tid),
                icon: const Icon(Icons.warning_amber_rounded, size: 15, color: CaptainBrand.goldDark),
                label: const Text('طوارئ', style: TextStyle(fontSize: 11.5)),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (st == 'accepted')
            Row(
              children: [
                Expanded(
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: CaptainBrand.crimson,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(44),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                    onPressed: _busyRideAction
                        ? null
                        : () async {
                            setState(() => _busyRideAction = true);
                            try {
                              await widget.api.markRideArrived(tid);
                              await _loadRideState();
                            } catch (e) {
                              if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                            } finally {
                              if (mounted) setState(() => _busyRideAction = false);
                            }
                          },
                    child: const Text('وصلت إلى العميل', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: CaptainBrand.crimson,
                    side: const BorderSide(color: CaptainBrand.crimson),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  ),
                  onPressed: _busyRideAction
                      ? null
                      : () async {
                          setState(() => _busyRideAction = true);
                          try {
                            await widget.api.cancelRideV2(tid);
                            await _loadRideState();
                            await widget.onRefresh();
                          } catch (e) {
                            if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                          } finally {
                            if (mounted) setState(() => _busyRideAction = false);
                          }
                        },
                  child: const Text('إلغاء'),
                ),
              ],
            ),
          if (st == 'arrived') ...[
            const Text('أدخل رمز بدء الرحلة (4 أرقام) من تطبيق العميل:', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
            const SizedBox(height: 6),
            Row(
              children: [
                SizedBox(
                  width: 110,
                  child: TextField(
                    controller: _rideOtpCtrl,
                    keyboardType: TextInputType.number,
                    maxLength: 4,
                    textAlign: TextAlign.center,
                    decoration: const InputDecoration(
                      counterText: '',
                      isDense: true,
                      hintText: '0000',
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: CaptainBrand.ink,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(44),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                    onPressed: _busyRideAction
                        ? null
                        : () async {
                            final code = _rideOtpCtrl.text.trim();
                            if (code.length != 4) {
                              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('أدخل رمزاً من 4 أرقام')));
                              return;
                            }
                            setState(() => _busyRideAction = true);
                            try {
                              await widget.api.startRideWithOtp(tid, code);
                              _rideOtpCtrl.clear();
                              await _loadRideState();
                            } catch (e) {
                              if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                            } finally {
                              if (mounted) setState(() => _busyRideAction = false);
                            }
                          },
                    child: const Text('تحقق وبدء الرحلة', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ),
              ],
            ),
          ],
          if (st == 'in_progress')
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: CaptainBrand.onlineGreen,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(46),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
              ),
              onPressed: _busyRideAction
                  ? null
                  : () async {
                      setState(() => _busyRideAction = true);
                      try {
                        final res = await widget.api.completeRideV2(tid);
                        await _loadRideState();
                        await widget.onRefresh();
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                'اكتملت الرحلة! الأجرة: ${res['final_fare']} ج.م · صافي ربحك: ${res['driver_net_earnings']} ج.م',
                              ),
                            ),
                          );
                        }
                      } catch (e) {
                        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                      } finally {
                        if (mounted) setState(() => _busyRideAction = false);
                      }
                    },
              child: const Text('إنهاء الرحلة وتحصيل الأجرة', style: TextStyle(fontWeight: FontWeight.w900)),
            ),
        ],
      ),
    );
  }
}
