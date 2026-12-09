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
import '../core/ws_backoff.dart';
import '../widgets/captain_order_details_block.dart';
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
  static const Color _primaryRed = Color(0xFFA92224);
  static const Color _darkRed = Color(0xFF86191B);
  static const Color _gold = Color(0xFFF5A623);

  final Map<String, TextEditingController> _otpCtrls = {};
  final TextEditingController _rideOtpCtrl = TextEditingController();
  bool _updatingGps = false;
  bool _busyRideAction = false;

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
    // Single on-demand location check on open (no continuous high-frequency GPS stream).
    unawaited(_sendFreshLocationFix());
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
    if (!force && !isAvailable && !hasActiveRide && !hasActiveCargo) return;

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

  @override
  Widget build(BuildContext context) {
    final cap = widget.captain;
    final capId = cap['id'].toString();
    final isApproved = cap['verification_status'] == 'approved' || cap['status'] == 'approved';
    final isOnline = cap['availability_status'] == 'available' || cap['availability_status'] == 'busy';

    final capOrders = widget.orders
        .where((o) => o['captain_id'] == capId)
        .toList();
    final openOrders = capOrders.where((o) => o['status'] != 'delivered' && o['status'] != 'cancelled').toList();
    final completedOrders = capOrders.where((o) => o['status'] == 'delivered').toList();
    final activeParcels = widget.parcels.where((p) => p['status'] != 'delivered').toList();

    final liveOffers = _rideOffers.where((o) {
      final exp = DateTime.tryParse(o['expires_at']?.toString() ?? '');
      return exp == null || exp.isAfter(_now);
    }).toList();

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
              color: const Color(0xFF059669),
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
              color: const Color(0xFFEA580C),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Colors.white, width: 2),
            ),
            child: const Center(
              child: Text('الوجهة', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
            ),
          ),
        ),
    ];

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Captain Status + Online/Offline Control Card
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            gradient: const LinearGradient(colors: [_primaryRed, _darkRed]),
            borderRadius: BorderRadius.circular(16),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text(
                      '${cap['full_name']}',
                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16, color: Colors.white),
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(color: Colors.white.withOpacity(0.18), borderRadius: BorderRadius.circular(8)),
                    child: Text('★ ${cap['rating_avg'] ?? 5.0}',
                        style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold, color: _gold)),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                '${cap['vehicle_type']} · ${cap['vehicle_model']} · ${cap['plate_number']}',
                style: const TextStyle(fontSize: 12, color: Colors.white70),
              ),
              const SizedBox(height: 10),
              if (!isApproved)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Colors.amber.shade100,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    'حسابك بانتظار اعتماد الإدارة (${cap['status']}) — لا يمكنك استقبال الرحلات قبل الموافقة.',
                    style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold, color: Color(0xFF92400E)),
                  ),
                )
              else if (((cap['wallet_balance'] as num?)?.toDouble() ?? 0.0) <= 0 || cap['wallet_zero_blocked'] == true)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF2F2),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: const Color(0xFFFCA5A5)),
                      ),
                      child: const Text(
                        'رصيد محفظتك وصل إلى 0 ج.م — تم إيقاف استقبال الطلبات تلقائياً. اشحن محفظتك عبر فودافون كاش أو إنستاباي من شات الشحن.',
                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold, color: Color(0xFF991B1B)),
                      ),
                    ),
                    const SizedBox(height: 8),
                    ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFF5A623),
                        foregroundColor: Colors.black,
                        minimumSize: const Size.fromHeight(44),
                      ),
                      onPressed: widget.onOpenWalletChat,
                      icon: const Icon(Icons.account_balance_wallet_rounded, size: 18),
                      label: const Text('فتح شات شحن المحفظة الآن', style: TextStyle(fontWeight: FontWeight.w900)),
                    ),
                  ],
                )
              else
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: isOnline ? const Color(0xFF059669) : Colors.white,
                          foregroundColor: isOnline ? Colors.white : const Color(0xFF0F172A),
                          minimumSize: const Size.fromHeight(44),
                        ),
                        onPressed: () async {
                          final nextOnline = !isOnline;
                          try {
                            await widget.api.setCaptainRideAvailability(
                              online: nextOnline,
                              lat: _driverPoint.latitude,
                              lng: _driverPoint.longitude,
                            );
                            if (nextOnline) _syncGpsNow();
                            await widget.onRefresh();
                          } catch (e) {
                            if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                          }
                        },
                        icon: const Icon(Icons.power_settings_new, size: 18),
                        label: Text(isOnline ? 'متصل — يستقبل رحلات' : 'غير متصل — اضغط للاتصال'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton(
                      style: IconButton.styleFrom(backgroundColor: Colors.white.withOpacity(0.18)),
                      onPressed: _updatingGps ? null : _syncGpsNow,
                      icon: const Icon(Icons.my_location, color: Colors.white),
                      tooltip: 'تحديث موقعي GPS',
                    ),
                  ],
                ),
            ],
          ),
        ),
        const SizedBox(height: 10),

        // Captain Prepaid Wallet Card + Top-Up Chat Shortcut
        if (widget.onOpenWalletChat != null) ...[
          InkWell(
            onTap: widget.onOpenWalletChat,
            borderRadius: BorderRadius.circular(14),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              decoration: BoxDecoration(
                color: (((cap['wallet_balance'] as num?)?.toDouble() ?? 0.0) <= 0)
                    ? const Color(0xFFFEF2F2)
                    : const Color(0xFFECFDF5),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: (((cap['wallet_balance'] as num?)?.toDouble() ?? 0.0) <= 0)
                      ? const Color(0xFFFCA5A5)
                      : const Color(0xFF6EE7B7),
                ),
              ),
              child: Row(
                children: [
                  CircleAvatar(
                    backgroundColor: (((cap['wallet_balance'] as num?)?.toDouble() ?? 0.0) <= 0)
                        ? const Color(0xFFDC2626)
                        : const Color(0xFF059669),
                    child: const Icon(Icons.account_balance_wallet_rounded, color: Colors.white, size: 20),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'محفظة الطيار: ${(((cap['wallet_balance'] as num?)?.toDouble() ?? 0.0)).toStringAsFixed(2)} ج.م',
                          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 13.5, color: Color(0xFF0F172A)),
                        ),
                        const Text(
                          'شات شحن فودافون كاش / إنستاباي + كشف خصومات الأوردرات',
                          style: TextStyle(fontSize: 11, color: Color(0xFF475569)),
                        ),
                      ],
                    ),
                  ),
                  const Icon(Icons.chat_bubble_outline_rounded, color: Color(0xFF0F172A), size: 20),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
        ],

        // Live OpenStreetMap for Captain
        ClipRRect(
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
                    decoration: BoxDecoration(color: Colors.white.withOpacity(0.88), borderRadius: BorderRadius.circular(6)),
                    child: Text(_attribution, style: const TextStyle(fontSize: 9.5, color: Colors.black87)),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),

        // Intercity Travel Publishing Entry (Shown ONLY when admin enables travel publishing for this captain)
        if ((cap['can_publish_private_travel'] == true ||
                cap['can_publish_private_travel'] == 1 ||
                cap['can_publish_public_travel'] == true ||
                cap['can_publish_public_travel'] == 1) &&
            widget.onOpenTravelTab != null) ...[
          InkWell(
            onTap: widget.onOpenTravelTab,
            borderRadius: BorderRadius.circular(16),
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                gradient: const LinearGradient(colors: [Color(0xFF4F46E5), Color(0xFF312E81)]),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: Colors.white.withOpacity(0.18),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: const Icon(Icons.commute_rounded, color: Colors.white, size: 26),
                  ),
                  const SizedBox(width: 12),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'نشر إعلان رحلة سفر (خاص / عام)',
                          style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 14),
                        ),
                        SizedBox(height: 2),
                        Text(
                          'انشر رحلة بمدة زمنية وحدد مكان التواجد والأجرة وعدد الركاب',
                          style: TextStyle(color: Colors.white70, fontSize: 11.5),
                        ),
                      ],
                    ),
                  ),
                  const Icon(Icons.chevron_left, color: Colors.white),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
        ],

        // Incoming Timed Ride Offers (Auto-Dispatch)
        if (liveOffers.isNotEmpty) ...[
          const Text('طلبات المشاوير الواردة إليك الآن', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: _primaryRed)),
          const SizedBox(height: 6),
          ...liveOffers.map((offer) {
            final exp = DateTime.tryParse(offer['expires_at']?.toString() ?? '');
            final remain = exp != null ? exp.difference(_now).inSeconds.clamp(0, 999).toInt() : 30;
            final offerId = offer['id'].toString();
            return Card(
              color: const Color(0xFFFEF2F2),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
                side: const BorderSide(color: _primaryRed, width: 2),
              ),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text('طلب رحلة · ${offer['vehicle_type']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                          decoration: BoxDecoration(color: Colors.amber.shade100, borderRadius: BorderRadius.circular(8)),
                          child: Text('$remain ثانية', style: const TextStyle(fontWeight: FontWeight.bold, color: Color(0xFF92400E))),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text('من: ${offer['pickup_address']}', style: const TextStyle(fontSize: 12.5)),
                    Text('إلى: ${offer['dropoff_address']}', style: const TextStyle(fontSize: 12.5)),
                    const SizedBox(height: 4),
                    Text(
                      'المسافة: ${offer['distance_km']} كم · الأجرة: ${offer['estimated_fare']} ج.م',
                      style: const TextStyle(fontWeight: FontWeight.bold, color: _primaryRed, fontSize: 13.5),
                    ),
                    const SizedBox(height: 8),
                    _buildRideMapsCoordButtons(offer),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          flex: 2,
                          child: ElevatedButton.icon(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFF059669),
                              foregroundColor: Colors.white,
                              minimumSize: const Size.fromHeight(44),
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
                            icon: const Icon(Icons.check_circle, size: 17),
                            label: const Text('قبول الرحلة'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton(
                            style: OutlinedButton.styleFrom(foregroundColor: Colors.red, minimumSize: const Size.fromHeight(44)),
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
                            child: const Text('رفض'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),
          const SizedBox(height: 10),
        ],

        // Active Ride Stepper Card
        if (_activeRide != null) ...[
          _buildActiveRideStepper(_activeRide!),
          const SizedBox(height: 10),
        ],

        // Quick Stats Row (Orders + Cash)
        Row(
          children: [
            Expanded(
              child: InkWell(
                onTap: () => widget.onOpenOrdersTab('open'),
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('أوردرات مفتوحة', style: TextStyle(fontSize: 11, color: Colors.black54)),
                        const SizedBox(height: 4),
                        Text('${openOrders.length}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.bold, color: Color(0xFFEA580C))),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: InkWell(
                onTap: () => widget.onOpenOrdersTab('completed'),
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('تمت اليوم', style: TextStyle(fontSize: 11, color: Colors.black54)),
                        const SizedBox(height: 4),
                        Text('${completedOrders.length}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.bold, color: Color(0xFF0D9488))),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: InkWell(
                onTap: widget.onOpenSettlementTab,
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('الأرباح والكاش', style: TextStyle(fontSize: 11, color: Colors.black54)),
                        const SizedBox(height: 4),
                        Text('${cap['cash_on_hand']}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.bold)),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),

        // Preserved Open Store Orders Section
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            const Text('الأوردرات المفتوحة الآن', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
            TextButton(onPressed: () => widget.onOpenOrdersTab('all'), child: const Text('سجل أوردرات اليوم')),
          ],
        ),
        if (openOrders.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: Text('لا توجد أوردرات متاجر مفتوحة حاليًا.', style: TextStyle(color: Colors.black54)),
            ),
          )
        else
          ...openOrders.map((raw) {
            final o = Map<String, dynamic>.from(raw as Map);
            final hasProof = o['delivery_proof_image_url'] != null && o['delivery_proof_image_url'].toString().isNotEmpty;
            return Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    CaptainOrderDetailsBlock(order: o),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: [
                        OutlinedButton.icon(
                          onPressed: () => _openOrderChat(o),
                          icon: const Icon(Icons.chat_bubble_outline, size: 15),
                          label: Text('الشات (${o['chat_count'] ?? 0})', style: const TextStyle(fontSize: 12)),
                        ),
                        if (o['status'] != 'on_the_way')
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0F172A), foregroundColor: Colors.white),
                            onPressed: () async {
                              try {
                                await widget.api.updateOrderStatus(capId, o['id'].toString(), 'on_the_way');
                                unawaited(_sendFreshLocationFix(force: true));
                                await widget.onRefresh();
                                if (mounted) await _openOrderChat(o);
                              } catch (e) {
                                if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                              }
                            },
                            child: const Text('تم الاستلام', style: TextStyle(fontSize: 12)),
                          ),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0D9488), foregroundColor: Colors.white),
                          onPressed: () async {
                            if (!hasProof) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(content: Text('شرط إلزامي: صوّر الأوردر عند منزل العميل وأرسله في الشات أولًا')),
                              );
                              await _openOrderChat(o);
                              return;
                            }
                            try {
                              await widget.api.updateOrderStatus(capId, o['id'].toString(), 'delivered');
                              await widget.onRefresh();
                            } catch (e) {
                              if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                            }
                          },
                          child: const Text('تم التسليم', style: TextStyle(fontSize: 12)),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),

        // Assigned "انقل أشيائك" Cargo Moving Jobs
        if (_cargoMoves.any((m) => m['status'] != 'delivered' && m['status'] != 'cancelled')) ...[
          const SizedBox(height: 14),
          const Text('مهام «انقل أشيائك» (نقل أغراض)', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
          const SizedBox(height: 6),
          ..._cargoMoves
              .where((m) => m['status'] != 'delivered' && m['status'] != 'cancelled')
              .map((m) {
            final mid = m['id'].toString();
            final st = (m['status'] ?? '').toString();
            final otpCtrl = _otpCtrls.putIfAbsent('cargo_$mid', () => TextEditingController());
            final photos = (m['photos'] as List?) ?? [];
            return Card(
              color: const Color(0xFFFFFBEB),
              margin: const EdgeInsets.only(bottom: 10),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text('${m['request_number']} · ${m['vehicle_label_ar']}', style: const TextStyle(fontWeight: FontWeight.bold)),
                        Text('${m['final_total'] ?? m['estimated_total']} ج.م', style: const TextStyle(fontWeight: FontWeight.w800, color: _primaryRed)),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text('العميل: ${m['customer_name']} ${m['customer_phone'] ?? ''}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                    Text('التحميل: ${m['pickup_address']}', style: const TextStyle(fontSize: 12)),
                    Text('الوصول: ${m['dropoff_address']}', style: const TextStyle(fontSize: 12)),
                    Text(
                      'الأغراض: ${m['items_description'] ?? ''} ${photos.isNotEmpty ? '(${photos.length} صور)' : ''}',
                      style: const TextStyle(fontSize: 11.5, color: Colors.black87),
                    ),
                    if (m['needs_workers'] == true)
                      Text('عمال تحميل وتنزيل مطلوبين: ${m['workers_count']} عامل', style: const TextStyle(fontSize: 11.5, color: Color(0xFFB45309), fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        if (st == 'captain_assigned')
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0F172A), foregroundColor: Colors.white),
                            onPressed: () async {
                              try {
                                await widget.api.updateCargoMoveStatus(mid, 'driver_on_the_way', lat: _driverPoint.latitude, lng: _driverPoint.longitude);
                                await _loadRideState();
                              } catch (e) {
                                if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                              }
                            },
                            child: const Text('في الطريق للتحميل', style: TextStyle(fontSize: 12)),
                          ),
                        if (st == 'driver_on_the_way')
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFD97706), foregroundColor: Colors.white),
                            onPressed: () async {
                              try {
                                await widget.api.updateCargoMoveStatus(mid, 'loading', lat: _driverPoint.latitude, lng: _driverPoint.longitude);
                                await _loadRideState();
                              } catch (e) {
                                if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                              }
                            },
                            child: const Text('بدء التحميل', style: TextStyle(fontSize: 12)),
                          ),
                        if (st == 'loading')
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF4F46E5), foregroundColor: Colors.white),
                            onPressed: () async {
                              try {
                                await widget.api.updateCargoMoveStatus(mid, 'in_transit', lat: _driverPoint.latitude, lng: _driverPoint.longitude);
                                await _loadRideState();
                              } catch (e) {
                                if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                              }
                            },
                            child: const Text('انطلقت لمكان الوصول', style: TextStyle(fontSize: 12)),
                          ),
                      ],
                    ),
                    if (st == 'in_transit' || st == 'loading') ...[
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: otpCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true, hintText: 'رمز OTP من العميل'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF059669), foregroundColor: Colors.white),
                            onPressed: () async {
                              try {
                                await widget.api.updateCargoMoveStatus(
                                  mid,
                                  'delivered',
                                  deliveryOtp: otpCtrl.text.trim(),
                                  lat: _driverPoint.latitude,
                                  lng: _driverPoint.longitude,
                                );
                                await _loadRideState();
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
                  ],
                ),
              ),
            );
          }),
        ],

        // Preserved Active Parcels (OTP)
        if (activeParcels.isNotEmpty) ...[
          const SizedBox(height: 14),
          const Text('مهام الطرود (تأكيد بـ OTP)', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
          ...activeParcels.map((p) {
            final ctrl = _otpCtrls.putIfAbsent(p['id'].toString(), () => TextEditingController());
            return Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${p['delivery_number']} · ${p['item_category']}', style: const TextStyle(fontWeight: FontWeight.bold)),
                    Text('${p['pickup_address']} ← ${p['dropoff_address']}', style: const TextStyle(fontSize: 12)),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: ctrl,
                            keyboardType: TextInputType.number,
                            decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true, hintText: 'OTP المستلم'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0D9488), foregroundColor: Colors.white),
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
              ),
            );
          }),
        ],
      ],
    );
  }

  Widget _buildActiveRideStepper(Map<String, dynamic> trip) {
    final st = (trip['status'] ?? '').toString();
    final tid = trip['id'].toString();
    final phone = trip['customer_phone']?.toString() ?? '';
    return Card(
      color: const Color(0xFFECFDF5),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: const BorderSide(color: Color(0xFF059669), width: 2),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('رحلة نشطة · ${trip['trip_number']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                Text('${trip['final_fare'] ?? trip['estimated_fare']} ج.م',
                    style: const TextStyle(fontWeight: FontWeight.w800, color: _primaryRed, fontSize: 15)),
              ],
            ),
            const SizedBox(height: 4),
            Text('العميل: ${trip['customer_name']} ${phone.isNotEmpty ? '($phone)' : ''}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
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
                    icon: const Icon(Icons.phone, size: 15),
                    label: const Text('نسخ الرقم', style: TextStyle(fontSize: 11.5)),
                  ),
                OutlinedButton.icon(
                  onPressed: () => _openTripChat(tid),
                  icon: const Icon(Icons.chat, size: 15),
                  label: const Text('محادثة العميل', style: TextStyle(fontSize: 11.5)),
                ),
                OutlinedButton.icon(
                  onPressed: () => _showDisputeDialog(tid),
                  icon: const Icon(Icons.warning_amber, size: 15, color: Colors.orange),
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
                      style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(44)),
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
                      child: const Text('وصلت إلى العميل'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  OutlinedButton(
                    style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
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
                        border: OutlineInputBorder(),
                        counterText: '',
                        isDense: true,
                        hintText: '0000',
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: ElevatedButton(
                      style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF6D28D9), foregroundColor: Colors.white, minimumSize: const Size.fromHeight(44)),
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
                      child: const Text('تحقق وبدء الرحلة'),
                    ),
                  ),
                ],
              ),
            ],
            if (st == 'in_progress')
              ElevatedButton(
                style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF059669), foregroundColor: Colors.white, minimumSize: const Size.fromHeight(46)),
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
                child: const Text('إنهاء الرحلة وتحصيل الأجرة'),
              ),
          ],
        ),
      ),
    );
  }
}
