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

class RidesParcelsScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final String customerName;
  final String customerPhone;
  final String selectedZoneId;
  final Future<void> Function() onRefresh;
  final void Function(String tripId) onOpenTripChat;

  const RidesParcelsScreen({
    super.key,
    required this.api,
    required this.bootstrap,
    required this.customerName,
    required this.customerPhone,
    this.selectedZoneId = 'zn_city_center',
    required this.onRefresh,
    required this.onOpenTripChat,
  });

  @override
  State<RidesParcelsScreen> createState() => _RidesParcelsScreenState();
}

class _RidesParcelsScreenState extends State<RidesParcelsScreen> {
  static const Color _primaryRed = Color(0xFFA92224);
  static const Color _darkRed = Color(0xFF86191B);
  static const Color _gold = Color(0xFFF5A623);

  String _step = 'map'; // map | vehicle
  String _tileUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  String _attribution = '© OpenStreetMap contributors';
  bool _onlinePaymentEnabled = false;

  LatLng _pickupPoint = const LatLng(31.1583, 31.9369);
  LatLng? _dropoffPoint;
  // محطات وسيطة متعددة بترتيبها + تثبيت الانطلاق (أنس 2026-12-24)
  final List<({LatLng point, TextEditingController ctrl})> _stops = [];
  bool _pickupLocked = false;
  String _mapPickTarget = 'dropoff'; // 'pickup' | 'dropoff' | 'stop:<index>'
  bool _locatingGps = false;
  bool _estimating = false;
  bool _requestingRide = false;

  String _selectedVehicle = 'tuktuk';
  bool _locationDenied = false;
  bool _sheetExpanded = false;
  Timer? _centerDebounce;
  Timer? _labelDebounce;
  String _paymentMethod = 'cash';
  List<Map<String, dynamic>> _vehicleEstimates = [];
  List<LatLng> _routePoints = [];
  List<Map<String, dynamic>> _searchSuggestions = [];
  List<Map<String, dynamic>> _landmarks = [];
  double _mapZoom = 14.5;
  LatLng _mapCenter = const LatLng(31.1583, 31.9369);
  bool _searchingPlaces = false;
  bool _usingManualDropoff = false;
  Timer? _searchDebounce;

  Map<String, dynamic>? _activeTrip;
  List<Map<String, dynamic>> _rideHistory = [];
  LatLng? _liveDriverPoint;
  num? _liveEtaMin;
  num? _liveRemainingKm;

  final TextEditingController _pickupCtrl = TextEditingController(text: 'موقعي الحالي (GPS)');
  final TextEditingController _dropoffCtrl = TextEditingController();

  final MapController _mapController = MapController();
  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();
  Timer? _pollTimer;
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    _initRidesData();
    _loadLandmarks();
    _connectRidesWs();
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) => _loadMyRides(silent: true));
  }

  @override
  void dispose() {
    _disposed = true;
    _searchDebounce?.cancel();
    _centerDebounce?.cancel();
    _wsBackoff.dispose();
    _pollTimer?.cancel();
    _wsSub?.cancel();
    _wsChannel?.sink.close();
    _pickupCtrl.dispose();
    _dropoffCtrl.dispose();
    for (final st in _stops) { st.ctrl.dispose(); }
    super.dispose();
  }

  static const Set<String> _removedLandmarkLabels = {
    'شارع الجمهورية - المنزلة','شارع التحرير - المنزلة','نادي المنزلة الرياضي','سوق المنزلة العمومي',
    'كوبري المنزلة','التأمين الصحي - المنزلة','القباب الكبرى - المنزلة','ميدان الساعة - المنزلة',
    'شارع البحر - المنزلة','مسجد الغريب','حي الأعجام','جديدة المنزلة','شارع عرابي',
    'العزيزة - مركز المنزلة','الفروسات - مركز المنزلة','الشبول - مركز المنزلة','البصراط - مركز المنزلة',
    'النسايمة - مركز المنزلة','الحوتة - مركز المنزلة','العامرة - مركز المنزلة','أولاد صبور - مركز المنزلة',
    'المواجد - مركز المنزلة','الخلايفة - مركز المنزلة','أولاد ناصر - مركز المنزلة',
  };

  String _normalizePlaceText(Object? value) => '$value'
      .replaceAll(RegExp(r'[\u064B-\u065F\u0670]'), '')
      .replaceAll(RegExp(r'[إأآ]'), 'ا')
      .replaceAll('ى', 'ي')
      .replaceAll('ة', 'ه')
      .replaceAll(RegExp(r'[^\p{L}\p{N}]+', unicode: true), ' ')
      .trim()
      .toLowerCase();

  List<Map<String, dynamic>> _searchAuditedLandmarks(String query) {
    final q = _normalizePlaceText(query);
    if (q.isEmpty) return [];
    final scored = <({int score, double dist, Map<String, dynamic> item})>[];
    for (final lm in _landmarks) {
      final aliases = lm['aliases'] is List ? lm['aliases'] as List : const [];
      final names = [lm['name'], ...aliases].map(_normalizePlaceText).toList();
      var score = -1;
      if (names.contains(q)) {
        score = 0;
      } else if (names.any((n) => n.startsWith(q))) {
        score = 1;
      } else if (names.any((n) => n.contains(q))) {
        score = 2;
      } else if (q.split(' ').every((part) => names.any((n) => n.contains(part)))) {
        score = 3;
      }
      if (score < 0) continue;
      final lat = (lm['lat'] as num?)?.toDouble() ?? 0;
      final lng = (lm['lng'] as num?)?.toDouble() ?? 0;
      final dLat = lat - _pickupPoint.latitude;
      final dLng = lng - _pickupPoint.longitude;
      scored.add((score: score, dist: dLat * dLat + dLng * dLng, item: {
        ...lm,
        'short_name': lm['name'],
        'display_name': lm['name'],
        'source': 'audited_landmark',
      }));
    }
    scored.sort((a, b) => a.score != b.score ? a.score.compareTo(b.score) : a.dist.compareTo(b.dist));
    return scored.take(10).map((x) => x.item).toList();
  }

  Future<void> _loadLandmarks() async {
    // النسخة المدققة المدمجة هي المرجع حتى لا ترجع نقاط قديمة من سيرفر لم يُنشر بعد.
    try {
      final raw = await rootBundle.loadString('assets/landmarks.json');
      final res = jsonDecode(raw) as Map<String, dynamic>;
      final items = (res['items'] as List? ?? []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      if (items.isNotEmpty) {
        if (mounted) setState(() => _landmarks = items);
        return;
      }
    } catch (_) {}
    try {
      final res = await widget.api.rideLandmarks();
      final items = (res['items'] as List? ?? []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      if (mounted) setState(() => _landmarks = items);
    } catch (_) {}
  }

  // أسماء الأماكن المدققة على الخريطة حسب الزوم والقرب، والضغط يختار المكان
  List<Marker> _landmarkLabelMarkers() {
    int rank(String c) => {'city':0,'village':1,'neighbourhood':2,'landmark':3,'station':3,'hospital':4,'market':4,'mosque':5,'school':5,'government':5,'pharmacy':6,'road':7}[c] ?? 6;
    double minZoom(String c) => c=='city'?10 : c=='village'?12 : c=='neighbourhood'?14 : c=='road'?16 : 15;
    final span = _mapZoom >= 16 ? 0.012 : _mapZoom >= 15 ? 0.02 : _mapZoom >= 14 ? 0.035 : 0.08;
    final cell = _mapZoom >= 16 ? 0.0012 : 0.0022;
    final used = <String>{};
    final items = _landmarks.where((lm) {
      final lat = (lm['lat'] as num?)?.toDouble(); final lng = (lm['lng'] as num?)?.toDouble();
      if (lat == null || lng == null || _mapZoom < minZoom('${lm['category']}')) return false;
      return (lat - _mapCenter.latitude).abs() < span && (lng - _mapCenter.longitude).abs() < span;
    }).toList()..sort((a,b) => rank('${a['category']}').compareTo(rank('${b['category']}')));
    final markers = <Marker>[];
    for (final lm in items) {
      if (markers.length >= 60) break;
      final lat = (lm['lat'] as num).toDouble(); final lng = (lm['lng'] as num).toDouble();
      final key = '${(lat/cell).floor()}:${(lng/cell).floor()}';
      if (used.contains(key)) continue;
      used.add(key);
      final name = '${lm['name']}';
      markers.add(Marker(point: LatLng(lat, lng), width: 130, height: 26,
        child: GestureDetector(
          onTap: () {
            setState(() {
              if (_mapPickTarget == 'pickup') { _pickupPoint = LatLng(lat, lng); _pickupCtrl.text = name; _mapPickTarget = 'dropoff'; }
              else if (_mapPickTarget.startsWith('stop:')) { final i = int.parse(_mapPickTarget.substring(5)); if (i < _stops.length) { _stops[i] = (point: LatLng(lat, lng), ctrl: _stops[i].ctrl..text = name); } }
              else { _dropoffPoint = LatLng(lat, lng); _dropoffCtrl.text = name; _usingManualDropoff = false; }
            });
            _mapController.move(LatLng(lat, lng), _mapZoom);
            if (_dropoffPoint != null) _estimateRide();
          },
          child: Center(child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
            decoration: BoxDecoration(color: Colors.white.withOpacity(0.92), borderRadius: BorderRadius.circular(999), border: Border.all(color: _gold)),
            child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: Color(0xFF7F1D1D))),
          )),
        )));
    }
    return markers;
  }

  Future<void> _initRidesData() async {
    try {
      final cfg = await widget.api.getRidesMapConfig();
      if (mounted) {
        setState(() {
          if (cfg['tile_url'] != null && cfg['tile_url'].toString().isNotEmpty) {
            _tileUrl = cfg['tile_url'].toString();
          }
          if (cfg['attribution'] != null && cfg['attribution'].toString().isNotEmpty) {
            _attribution = cfg['attribution'].toString();
          }
          _onlinePaymentEnabled = cfg['online_payment_enabled'] == true;
        });
      }
    } catch (_) {}
    await _loadMyRides(silent: true);
    _detectGps(silent: true);
  }

  Future<void> _loadMyRides({bool silent = false}) async {
    if (!widget.api.hasTokens) return;
    try {
      final res = await widget.api.getMyRides();
      final rawTrips = (res['trips'] as List?) ?? [];
      final trips = rawTrips.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      Map<String, dynamic>? active;
      for (final t in trips) {
        final st = (t['status'] ?? '').toString();
        if (st != 'completed' && st != 'cancelled') { // المتابعة تفضل لحد التوصيل واكتمال المشوار
          active = t;
          break;
        }
      }
      if (!mounted) return;
      setState(() {
        _activeTrip = active;
        _rideHistory = trips.take(10).toList();
        if (active != null) {
          final dLat = (active['captain_lat'] as num?)?.toDouble();
          final dLng = (active['captain_lng'] as num?)?.toDouble();
          if (dLat != null && dLng != null) {
            _liveDriverPoint = LatLng(dLat, dLng);
          }
          _applyRouteGeometry(active['route_geometry_json']);
        } else {
          _liveDriverPoint = null;
        }
      });
    } catch (_) {}
  }

  void _applyRouteGeometry(dynamic geom) {
    if (geom == null) return;
    try {
      final decoded = geom is String ? jsonDecode(geom) : geom;
      if (decoded is List) {
        final pts = <LatLng>[];
        for (final item in decoded) {
          if (item is List && item.length >= 2) {
            pts.add(LatLng((item[0] as num).toDouble(), (item[1] as num).toDouble()));
          } else if (item is Map && item['lat'] != null && item['lng'] != null) {
            pts.add(LatLng((item['lat'] as num).toDouble(), (item['lng'] as num).toDouble()));
          }
        }
        if (pts.length > 1) {
          _routePoints = pts;
        }
      }
    } catch (_) {}
  }

  void _connectRidesWs() {
    if (_disposed || !widget.api.hasTokens) return;
    if (!_wsBackoff.beginConnect()) return;
    try {
      _wsSub?.cancel();
      _wsChannel?.sink.close();
      _wsChannel = IOWebSocketChannel.connect(widget.api.customerChannelWsUri(), headers: widget.api.wsHeaders);
      _wsBackoff.onConnected();
      _wsSub = _wsChannel!.stream.listen(
        (raw) {
          try {
            final payload = jsonDecode(raw.toString()) as Map<String, dynamic>;
            final type = payload['type']?.toString() ?? '';
            if (type == 'ride:eta_updated' || type.startsWith('trip:') || type.startsWith('ride:')) {
              _loadMyRides(silent: true);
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
    _wsBackoff.scheduleReconnect(_connectRidesWs);
  }

  Future<void> _detectGps({bool silent = false}) async {
    if (!silent) setState(() => _locatingGps = true);
    try {
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied && !silent) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) {
        if (mounted) {
          setState(() {
            _locatingGps = false;
            _locationDenied = true;
            _mapPickTarget = 'pickup';
          });
        }
        if (!silent && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('اضغط على الخريطة لتحديد نقطة الانطلاق يدوياً')),
          );
        }
        return;
      }
      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
      );
      if (!mounted) return;
      final pt = LatLng(pos.latitude, pos.longitude);
      setState(() {
        _pickupPoint = pt;
        _locatingGps = false;
        _locationDenied = false;
      });
      try {
        _mapController.move(pt, 14.5);
      } catch (_) {}
      try {
        final rev = await widget.api.reverseGeocodeRide(pt.latitude, pt.longitude);
        final addr = rev['display_name']?.toString() ?? rev['address']?.toString() ?? '';
        if (addr.isNotEmpty && mounted) {
          setState(() => _pickupCtrl.text = addr);
        }
      } catch (_) {
        if (mounted) {
          _pickupCtrl.text = 'جاري تحديد اسم المكان…';
        }
      }
      if (_dropoffPoint != null) {
        await _estimateRide();
      }
    } catch (_) {
      if (mounted && !silent) {
        setState(() => _locatingGps = false);
      }
    }
  }

  void _onSearchQueryChanged(String value) {
    _searchDebounce?.cancel();
    if (value.trim().length < 2) {
      setState(() => _searchSuggestions = []);
      return;
    }
    _searchDebounce = Timer(const Duration(milliseconds: 450), () async {
      setState(() => _searchingPlaces = true);
      try {
        final local = _searchAuditedLandmarks(value.trim());
        var remote = <Map<String, dynamic>>[];
        try {
          final res = await widget.api.searchRidePlaces(
            value.trim(),
            nearLat: _pickupPoint.latitude,
            nearLng: _pickupPoint.longitude,
          );
          final list = (res['items'] as List?) ?? (res['results'] as List?) ?? [];
          remote = list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        } catch (_) {
          // النتائج المدققة المحلية تكفي عند تعذر السيرفر
        }
        final seen = local.map((x) => _normalizePlaceText(x['short_name'] ?? x['name'])).toSet();
        final extra = remote.where((x) {
          final label = '${x['short_name'] ?? x['name'] ?? ''}';
          return !_removedLandmarkLabels.contains(label) && !seen.contains(_normalizePlaceText(label));
        });
        if (mounted) {
          setState(() => _searchSuggestions = [...local, ...extra].take(10).toList());
        }
      } catch (_) {
        if (mounted) setState(() => _searchSuggestions = []);
      } finally {
        if (mounted) setState(() => _searchingPlaces = false);
      }
    });
  }

  Future<void> _selectSuggestion(Map<String, dynamic> place) async {
    final lat = (place['lat'] as num?)?.toDouble();
    final lng = (place['lng'] as num?)?.toDouble();
    final label = place['display_name']?.toString() ?? place['name']?.toString() ?? '';
    if (lat == null || lng == null) return;
    final pt = LatLng(lat, lng);
    setState(() {
      _searchSuggestions = [];
      if (_mapPickTarget == 'pickup') {
        _pickupPoint = pt;
        _pickupCtrl.text = label;
      } else if (_mapPickTarget.startsWith('stop:')) {
        final i = int.parse(_mapPickTarget.substring(5));
        if (i < _stops.length) _stops[i] = (point: pt, ctrl: _stops[i].ctrl..text = label);
      } else {
        _dropoffPoint = pt;
        _usingManualDropoff = false;
        _dropoffCtrl.text = label;
      }
    });
    try {
      _mapController.move(pt, 14.0);
    } catch (_) {}
    if (_dropoffPoint != null || _usingManualDropoff) {
      await _estimateRide();
    }
  }

  Future<void> _useTypedDropoffAddress() async {
    final text = _dropoffCtrl.text.trim();
    if (text.length < 2) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اكتب اسم الوجهة أولاً (حرفين على الأقل)')),
      );
      return;
    }
    setState(() {
      _dropoffPoint = null;
      _usingManualDropoff = true;
      _searchSuggestions = [];
      _routePoints = [];
    });
    await _estimateRide();
  }

  Future<void> _estimateRide() async {
    final typedAddr = _dropoffCtrl.text.trim();
    if (_dropoffPoint == null && (!_usingManualDropoff || typedAddr.length < 2)) return;
    setState(() => _estimating = true);
    try {
      final res = await widget.api.estimateRide(
        pickupLat: _pickupPoint.latitude,
        pickupLng: _pickupPoint.longitude,
        dropoffLat: _dropoffPoint?.latitude,
        dropoffLng: _dropoffPoint?.longitude,
        dropoffAddress: typedAddr.isNotEmpty ? typedAddr : null,
        stops: _stops.map((st) => {'address': st.ctrl.text.trim(), 'lat': st.point.latitude, 'lng': st.point.longitude}).toList(),
        zoneId: widget.selectedZoneId,
      );
      // أنس 2026-12-24: توك توك وموتوسيكل فقط، لا سيارة
      final vehicles = ((res['options'] as List?) ?? (res['vehicles'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .where((v) => v['code'].toString() != 'car')
          .toList();
      if (!mounted) return;
      setState(() {
        _vehicleEstimates = vehicles;
        if (vehicles.isNotEmpty && !vehicles.any((v) => v['code'] == _selectedVehicle)) {
          _selectedVehicle = vehicles.first['code'].toString();
        }
        final activeVeh = vehicles.firstWhere(
          (v) => v['code'] == _selectedVehicle,
          orElse: () => vehicles.isNotEmpty ? vehicles.first : <String, dynamic>{},
        );
        final pts = activeVeh['route_points'] ?? activeVeh['route_geometry'] ?? res['route_geometry'];
        if (pts != null && pts is List && pts.isNotEmpty) {
          _applyRouteGeometry(pts);
        } else {
          _routePoints = [];
        }
      });
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => _estimating = false);
    }
  }

  Map<String, dynamic>? get _selectedVehicleData {
    for (final v in _vehicleEstimates) {
      if (v['code'] == _selectedVehicle) return v;
    }
    return _vehicleEstimates.isNotEmpty ? _vehicleEstimates.first : null;
  }

  Future<void> _showConfirmSheet() async {
    final veh = _selectedVehicleData;
    final hasValidDropoff = _dropoffPoint != null || (_usingManualDropoff && _dropoffCtrl.text.trim().length >= 2);
    if (veh == null || !hasValidDropoff) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اكتب اسم الوجهة أو حددها على الخريطة أولاً')),
      );
      return;
    }

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            return Padding(
              padding: EdgeInsets.only(
                left: 16,
                right: 16,
                top: 18,
                bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('مراجعة وتأكيد طلب الرحلة', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 12),
                  _confirmRow('الانطلاق', _pickupCtrl.text.trim().isEmpty ? 'موقعك الحالي' : _pickupCtrl.text.trim()),
                  for (var i = 0; i < _stops.length; i++)
                    _confirmRow('محطة ${i + 1}', _stops[i].ctrl.text.trim().isEmpty ? 'محطة وسيطة' : _stops[i].ctrl.text.trim()),
                  _confirmRow('الوجهة', _dropoffCtrl.text.trim().isEmpty ? 'الوجهة المحددة' : _dropoffCtrl.text.trim()),
                  _confirmRow('نوع المركبة', '${veh['name_ar']} (${veh['max_passengers'] ?? 1} ركاب)'),
                  _confirmRow(
                    'مسافة الطريق والوقت',
                    veh['unmapped_destination'] == true
                        ? 'وجهة مكتوبة يدوياً بدون نقطة على الخريطة'
                        : '${veh['distance_km']} كم · ~${veh['duration_min']} دقيقة',
                  ),
                  _confirmRow('الأجرة المعتمدة (ثابتة)', '${(veh['fare'] is Map ? (veh['fare']['total_fare'] ?? veh['fare']['estimated_fare']) : veh['estimated_fare'])} ج.م'),
                  const SizedBox(height: 10),
                  const Text('وسيلة الدفع', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      Expanded(
                        child: ChoiceChip(
                          label: const Center(child: Text('نقداً للسائق')),
                          selected: _paymentMethod == 'cash',
                          onSelected: (_) {
                            setModalState(() => _paymentMethod = 'cash');
                            setState(() => _paymentMethod = 'cash');
                          },
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: ChoiceChip(
                          label: Center(
                            child: Text(_onlinePaymentEnabled ? 'دفع إلكتروني' : 'إلكتروني (غير مفعل)'),
                          ),
                          selected: _paymentMethod == 'online',
                          onSelected: _onlinePaymentEnabled
                              ? (_) {
                                  setModalState(() => _paymentMethod = 'online');
                                  setState(() => _paymentMethod = 'online');
                                }
                              : null,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  ElevatedButton(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _primaryRed,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(48),
                    ),
                    onPressed: _requestingRide
                        ? null
                        : () async {
                            Navigator.pop(ctx);
                            await _confirmAndCreateRide();
                          },
                    child: Text(_requestingRide ? 'جاري إنشاء الرحلة...' : 'تأكيد الرحلة والبحث عن سائق'),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  Widget _confirmRow(String k, String v) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 118,
            child: Text('$k:', style: const TextStyle(fontSize: 12, color: Colors.black54)),
          ),
          Expanded(
            child: Text(v, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmAndCreateRide() async {
    final dropText = _dropoffCtrl.text.trim();
    if (_dropoffPoint == null && (!_usingManualDropoff || dropText.length < 2)) return;
    setState(() => _requestingRide = true);
    try {
      final res = await widget.api.requestRideV2({
        'vehicle_type': _selectedVehicle,
        'pickup_address': _pickupCtrl.text.trim().isEmpty ? 'موقعي الحالي' : _pickupCtrl.text.trim(),
        'pickup_lat': _pickupPoint.latitude,
        'pickup_lng': _pickupPoint.longitude,
        'dropoff_address': dropText.isEmpty ? 'الوجهة المحددة' : dropText,
        if (_dropoffPoint != null) ...{
          'dropoff_lat': _dropoffPoint!.latitude,
          'dropoff_lng': _dropoffPoint!.longitude,
        },
        if (_stops.isNotEmpty)
          'stops': _stops.map((st) => {'address': st.ctrl.text.trim(), 'lat': st.point.latitude, 'lng': st.point.longitude}).toList(),
        'zone_id': widget.selectedZoneId,
        'payment_method': _paymentMethod,
      });
      await _loadMyRides(silent: true);
      await widget.onRefresh();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('تم إنشاء الرحلة ${res['trip']?['trip_number'] ?? ''} وجاري البحث عن أقرب سائق')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => _requestingRide = false);
    }
  }

  Future<void> _showRatingDialog(Map<String, dynamic> trip) async {
    int stars = 5;
    final commentCtrl = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Text('تقييم السائق والرحلة'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(5, (i) {
                  final idx = i + 1;
                  return IconButton(
                    icon: Icon(
                      idx <= stars ? Icons.star : Icons.star_border,
                      color: _gold,
                      size: 30,
                    ),
                    onPressed: () => setDlg(() => stars = idx),
                  );
                }),
              ),
              TextField(
                controller: commentCtrl,
                maxLines: 2,
                decoration: const InputDecoration(
                  border: OutlineInputBorder(),
                  hintText: 'اكتب ملاحظتك عن السائق والرحلة (اختياري)',
                ),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('لاحقاً')),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white),
              onPressed: () async {
                Navigator.pop(ctx);
                try {
                  await widget.api.rateRideV2(
                    trip['id'].toString(),
                    stars: stars,
                    comment: commentCtrl.text.trim(),
                  );
                  await _loadMyRides(silent: true);
                  if (mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('شكراً لتقييمك!')));
                  }
                } catch (e) {
                  if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                }
              },
              child: const Text('إرسال التقييم'),
            ),
          ],
        ),
      ),
    );
    commentCtrl.dispose();
  }

  Future<void> _showDisputeDialog(String tripId) async {
    String cat = 'fare';
    final descCtrl = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Text('الإبلاغ عن مشكلة أو شكوى'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                value: cat,
                decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'نوع الشكوى'),
                items: const [
                  DropdownMenuItem(value: 'fare', child: Text('اختلاف في الأجرة')),
                  DropdownMenuItem(value: 'safety', child: Text('سلامة أو طوارئ')),
                  DropdownMenuItem(value: 'behavior', child: Text('سلوك السائق')),
                  DropdownMenuItem(value: 'route', child: Text('مشكلة في المسار')),
                  DropdownMenuItem(value: 'other', child: Text('أخرى')),
                ],
                onChanged: (v) => setDlg(() => cat = v ?? 'fare'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: descCtrl,
                maxLines: 3,
                decoration: const InputDecoration(border: OutlineInputBorder(), hintText: 'اشرح المشكلة بالتفصيل...'),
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
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('تم تسجيل البلاغ وإرساله لإدارة المشاوير')),
                    );
                  }
                } catch (e) {
                  if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                }
              },
              child: const Text('إرسال البلاغ'),
            ),
          ],
        ),
      ),
    );
    descCtrl.dispose();
  }

  String _statusAr(String st) {
    switch (st) {
      case 'searching':
        return 'جاري البحث عن أقرب سائق معتمد...';
      case 'offered':
        return 'تم عرض رحلتك على أقرب سائق...';
      case 'accepted':
        return 'قبل السائق طلبك وهو في طريقه إليك';
      case 'arrived':
        return 'وصل السائق — أعطه رمز بدء الرحلة';
      case 'in_progress':
        return 'الرحلة جارية نحو وجهتك';
      case 'completed':
        return 'اكتملت الرحلة';
      case 'cancelled':
        return 'تم إلغاء الرحلة';
      case 'no_driver':
        return 'لم يتم العثور على سائق متاح حالياً';
      default:
        return st;
    }
  }

  @override
  Widget build(BuildContext context) {
    final mapMarkers = <Marker>[
      Marker(
        point: _pickupPoint,
        width: 90,
        height: 34,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
          decoration: BoxDecoration(
            color: const Color(0xFF059669),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: Colors.white, width: 2),
          ),
          child: const Center(
            child: Text('الانطلاق', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
          ),
        ),
      ),
      for (var i = 0; i < _stops.length; i++)
        Marker(
          point: _stops[i].point,
          width: 84,
          height: 34,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
            decoration: BoxDecoration(
              color: const Color(0xFF2563EB),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Colors.white, width: 2),
            ),
            child: Center(
              child: Text('محطة ${i + 1}', style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
            ),
          ),
        ),
      if (_activeTrip != null && _activeTrip!['stops'] is List)
        for (var i = 0; i < (_activeTrip!['stops'] as List).length; i++)
          if ((_activeTrip!['stops'] as List)[i] is Map)
            Marker(
              point: LatLng(((_activeTrip!['stops'] as List)[i]['lat'] as num).toDouble(), ((_activeTrip!['stops'] as List)[i]['lng'] as num).toDouble()),
              width: 84, height: 34,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                decoration: BoxDecoration(color: const Color(0xFF2563EB), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.white, width: 2)),
                child: Center(child: Text('محطة ${i + 1}', style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold))),
              ),
            ),
      if (_dropoffPoint != null)
        Marker(
          point: _dropoffPoint!,
          width: 84,
          height: 34,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
            decoration: BoxDecoration(
              color: _primaryRed,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Colors.white, width: 2),
            ),
            child: const Center(
              child: Text('الوجهة', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
            ),
          ),
        ),
      if (_liveDriverPoint != null)
        Marker(
          point: _liveDriverPoint!,
          width: 96,
          height: 36,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
            decoration: BoxDecoration(
              color: const Color(0xFF0F172A),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: _gold, width: 2),
            ),
            child: const Center(
              child: Text('الكابتن الآن', style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
            ),
          ),
        ),
    ];

    if (_activeTrip == null && _step == 'vehicle') {
      return ListView(padding: const EdgeInsets.all(14), children: [_buildBookingCard()]);
    }
    return Padding(
      padding: const EdgeInsets.all(10),
      child: Column(children: [
        // Interactive OpenStreetMap
        Expanded(child: ClipRRect(
          borderRadius: BorderRadius.circular(16),
          child: SizedBox.expand(
            child: Stack(
              children: [
                FlutterMap(
                  mapController: _mapController,
                  options: MapOptions(
                    initialCenter: _pickupPoint,
                    initialZoom: 14.5,
                    // الدبوس ثابت في النص: تحريك الخريطة يحدّث النقطة واسم المكان
                    onPositionChanged: (camera, hasGesture) {
                      _mapZoom = camera.zoom; _mapCenter = camera.center;
                      _labelDebounce?.cancel();
                      _labelDebounce = Timer(const Duration(milliseconds: 300), () { if (mounted) setState(() {}); });
                      if (!hasGesture || _activeTrip != null) return;
                      if (_mapPickTarget == 'pickup' && _pickupLocked) return; // الانطلاق مثبّت
                      final center = camera.center;
                      _centerDebounce?.cancel();
                      _centerDebounce = Timer(const Duration(milliseconds: 350), () async {
                        if (!mounted) return;
                        setState(() {
                          if (_mapPickTarget == 'pickup') {
                            _pickupPoint = center;
                            _pickupCtrl.text = 'جاري تحديد اسم المكان…';
                          } else if (_mapPickTarget.startsWith('stop:')) {
                            final i = int.parse(_mapPickTarget.substring(5));
                            if (i < _stops.length) _stops[i] = (point: center, ctrl: _stops[i].ctrl..text = 'جاري تحديد اسم المكان…');
                          } else {
                            _dropoffPoint = center;
                            _usingManualDropoff = false;
                            _dropoffCtrl.text = 'جاري تحديد اسم المكان…';
                          }
                        });
                        try {
                          final rev = await widget.api.reverseGeocodeRide(center.latitude, center.longitude);
                          final addr = rev['short_name']?.toString() ?? rev['display_name']?.toString() ?? '';
                          if (addr.isNotEmpty && mounted) {
                            setState(() {
                              if (_mapPickTarget == 'pickup') {
                                _pickupCtrl.text = addr;
                              } else {
                                _dropoffCtrl.text = addr;
                              }
                            });
                          }
                        } catch (_) {}
                        if (_dropoffPoint != null) await _estimateRide();
                      });
                    },
                    onTap: (_, latLng) async {
                      setState(() {
                        if (_mapPickTarget == 'pickup') {
                          _pickupPoint = latLng;
                          _pickupCtrl.text = 'جاري تحديد اسم المكان…';
                        } else if (_mapPickTarget.startsWith('stop:')) {
                          final i = int.parse(_mapPickTarget.substring(5));
                          if (i < _stops.length) _stops[i] = (point: latLng, ctrl: _stops[i].ctrl..text = 'جاري تحديد اسم المكان…');
                        } else {
                          _dropoffPoint = latLng;
                          _dropoffCtrl.text = 'جاري تحديد اسم المكان…';
                        }
                      });
                      try {
                        final rev = await widget.api.reverseGeocodeRide(latLng.latitude, latLng.longitude);
                        final addr = rev['display_name']?.toString() ?? rev['address']?.toString() ?? '';
                        if (addr.isNotEmpty && mounted) {
                          setState(() {
                            if (_mapPickTarget == 'pickup') {
                              _pickupCtrl.text = addr;
                            } else if (_mapPickTarget.startsWith('stop:')) {
                              final i = int.parse(_mapPickTarget.substring(5));
                              if (i < _stops.length) _stops[i].ctrl.text = addr;
                            } else {
                              _dropoffCtrl.text = addr;
                            }
                          });
                        }
                      } catch (_) {}
                      if (_dropoffPoint != null) {
                        await _estimateRide();
                      }
                    },
                  ),
                  children: [
                    TileLayer(
                      urlTemplate: _tileUrl,
                      userAgentPackageName: 'com.otlobha.customer',
                    ),
                    if (_routePoints.length > 1)
                      PolylineLayer(
                        polylines: [
                          Polyline(points: _routePoints, color: _primaryRed, strokeWidth: 4.5),
                        ],
                      )
                    else if (_dropoffPoint != null)
                      PolylineLayer(
                        polylines: [
                          Polyline(points: [_pickupPoint, _dropoffPoint!], color: _primaryRed, strokeWidth: 3.5),
                        ],
                      ),
                    MarkerLayer(markers: _landmarkLabelMarkers()),
                    MarkerLayer(markers: mapMarkers),
                  ],
                ),
                if (_activeTrip == null) ...[
                  Positioned(
                    top: 10, left: 10, right: 10,
                    child: Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(color: Colors.white.withOpacity(0.96), borderRadius: BorderRadius.circular(16)),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        InkWell(
                          onTap: () => setState(() => _mapPickTarget = 'pickup'),
                          child: Text('مكان الانطلاق: ${_pickupCtrl.text}', maxLines: 1, overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 12.5, color: _primaryRed)),
                        ),
                        const SizedBox(height: 6),
                        TextField(
                          controller: _dropoffCtrl,
                          onTap: () => setState(() => _mapPickTarget = 'dropoff'),
                          onChanged: (v) { _mapPickTarget = 'dropoff'; _usingManualDropoff = false; _onSearchQueryChanged(v); },
                          onSubmitted: (_) => _useTypedDropoffAddress(),
                          decoration: InputDecoration(
                            hintText: 'رايح فين؟', isDense: true,
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _gold, width: 2)),
                          ),
                        ),
                        for (var i = 0; i < _stops.length; i++) ...[
                          const SizedBox(height: 6),
                          Row(children: [
                            Container(width: 10, height: 10, decoration: const BoxDecoration(color: Color(0xFF2563EB), shape: BoxShape.circle)),
                            const SizedBox(width: 6),
                            Expanded(child: TextField(
                              controller: _stops[i].ctrl,
                              onTap: () => setState(() => _mapPickTarget = 'stop:$i'),
                              onChanged: (v) { _mapPickTarget = 'stop:$i'; _onSearchQueryChanged(v); },
                              decoration: InputDecoration(
                                hintText: 'محطة ${i + 1}: ابحث أو حرّك الخريطة', isDense: true,
                                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                              ),
                            )),
                            IconButton(
                              icon: const Icon(Icons.delete_outline, color: Colors.red, size: 20),
                              tooltip: 'حذف محطة ${i + 1}',
                              onPressed: () => setState(() { _stops[i].ctrl.dispose(); _stops.removeAt(i); _mapPickTarget = 'dropoff'; }),
                            ),
                          ]),
                        ],
                        const SizedBox(height: 6),
                        Row(children: [
                          Expanded(child: ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF2563EB), foregroundColor: Colors.white),
                            onPressed: _stops.length >= 5 ? null : () => setState(() {
                              _stops.add((point: _mapCenter, ctrl: TextEditingController()));
                              _mapPickTarget = 'stop:${_stops.length - 1}';
                            }),
                            child: const Text('+ ضيف محطة في الطريق', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w900)),
                          )),
                          const SizedBox(width: 8),
                          Expanded(child: ElevatedButton(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: _pickupLocked ? const Color(0xFF059669) : Colors.grey.shade200,
                              foregroundColor: _pickupLocked ? Colors.white : Colors.black87),
                            onPressed: () => setState(() {
                              _pickupLocked = !_pickupLocked;
                              if (_pickupLocked) _mapPickTarget = 'dropoff';
                            }),
                            child: Text(_pickupLocked ? 'الانطلاق مثبّت' : 'ثبّت نقطة الانطلاق',
                                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w900)),
                          )),
                        ]),
                        const SizedBox(height: 4),
                        const Text('مش لاقي المكان؟ اكتب اسم الشارع أو القرية، أو حرّك الخريطة وحط الدبوس على المكان وكمّل.',
                            style: TextStyle(fontSize: 10.5, color: Colors.black54, fontWeight: FontWeight.w700)),
                        if (_locationDenied) ...[
                          const SizedBox(height: 8),
                          const Text('محتاجين إذن الموقع عشان نحط نقطة الانطلاق لوحدها على مكانك.',
                              style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                          const SizedBox(height: 6),
                          Row(children: [
                            Expanded(child: ElevatedButton(
                              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white),
                              onPressed: () => _detectGps(), child: const Text('اسمح بالموقع'))),
                            const SizedBox(width: 8),
                            Expanded(child: OutlinedButton(
                              onPressed: () => setState(() { _locationDenied = false; _mapPickTarget = 'pickup'; }),
                              child: const Text('اكتب الشارع'))),
                          ]),
                        ],
                      ]),
                    ),
                  ),
                  // الدبوس الثابت في النص
                  Center(child: IgnorePointer(child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                      decoration: BoxDecoration(
                        color: _mapPickTarget == 'pickup' ? const Color(0xFF059669) : _primaryRed,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: Colors.white, width: 2),
                      ),
                      child: Text(_mapPickTarget == 'pickup' ? 'مكان الانطلاق' : _mapPickTarget.startsWith('stop:') ? 'محطة ${int.parse(_mapPickTarget.substring(5)) + 1}' : 'الوجهة',
                          style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w900)),
                    ),
                    Container(width: 4, height: 28, color: _mapPickTarget == 'pickup' ? const Color(0xFF059669) : _primaryRed),
                    Container(width: 14, height: 14, decoration: BoxDecoration(color: _gold, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2))),
                    const SizedBox(height: 42),
                  ]))),
                  Positioned(
                    left: 0, right: 0, bottom: 0,
                    child: Container(
                      color: const Color(0xE60F172A), padding: const EdgeInsets.symmetric(vertical: 8),
                      child: const Text('حرّك الخريطة لو نقطة الانطلاق مش مكانك', textAlign: TextAlign.center,
                          style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w900)),
                    ),
                  ),
                ],
                if (_activeTrip == null && _searchSuggestions.isNotEmpty)
                  Positioned(left: 10, right: 10, bottom: 96, child: Material(
                    elevation: 8, borderRadius: BorderRadius.circular(14),
                    child: ConstrainedBox(constraints: const BoxConstraints(maxHeight: 220),
                      child: ListView(shrinkWrap: true, children: _searchSuggestions.take(7).map((sg) => ListTile(
                        dense: true, leading: const Icon(Icons.place_outlined, size: 18, color: _primaryRed),
                        title: Text(sg['short_name']?.toString() ?? '', maxLines: 1, overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                        subtitle: Text(sg['address_line']?.toString() ?? '', maxLines: 1, overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 10.5, color: Colors.black54)),
                        onTap: () => _selectSuggestion(sg),
                      )).toList()),
                    ),
                  )),
                if (_activeTrip == null)
                  Positioned(left: 12, bottom: 104, child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(backgroundColor: Colors.white, foregroundColor: _primaryRed,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14))),
                    onPressed: _locatingGps ? null : () => _detectGps(),
                    icon: _locatingGps
                        ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: _primaryRed))
                        : const Icon(Icons.my_location, size: 18),
                    label: const Text('موقعي الحالي', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 12)),
                  )),
                if (_activeTrip == null)
                  Positioned(left: 12, right: 12, bottom: 40, child: ElevatedButton(
                    style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white,
                        minimumSize: const Size.fromHeight(50), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14))),
                    onPressed: (_dropoffPoint == null && !_usingManualDropoff) || _estimating ? null : () => setState(() => _step = 'vehicle'),
                    child: Text(_estimating ? 'جاري حساب الأجرة…' : (_dropoffPoint == null && !_usingManualDropoff) ? 'حدد رايح فين الأول' : 'كمّل: اختيار الوسيلة',
                        style: const TextStyle(fontWeight: FontWeight.w900)),
                  )),
                Positioned(
                  left: 8,
                  bottom: 38,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                      color: Colors.white.withOpacity(0.88),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(_attribution, style: const TextStyle(fontSize: 9.5, color: Colors.black87)),
                  ),
                ),
              ],
            ),
          ),
        )),
        if (_activeTrip != null) ...[
          const SizedBox(height: 8),
          Flexible(child: SingleChildScrollView(child: _buildActiveTripCard(_activeTrip!))),
        ],
      ]),
    );
  }

  Widget _buildBookingCard() {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              const Expanded(child: Text('اختيار الوسيلة والأجرة', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15))),
              TextButton(onPressed: () => setState(() => _step = 'map'), child: const Text('رجوع للخريطة')),
            ]),
            Text('من: ${_pickupCtrl.text}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
            Text('إلى: ${_dropoffCtrl.text}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            if (_estimating)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 12),
                child: Center(child: CircularProgressIndicator(color: _primaryRed)),
              )
            else if (_vehicleEstimates.isNotEmpty) ...[
              const Text('اختر الوسيلة اللي هتوصلك', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              ..._vehicleEstimates.map((v) {
                final code = v['code'].toString();
                final selected = code == _selectedVehicle;
                return InkWell(
                  onTap: () {
                    setState(() {
                      _selectedVehicle = code;
                      final pts = v['route_points'] ?? v['route_geometry'];
                      if (pts != null) {
                        _applyRouteGeometry(pts);
                      }
                    });
                  },
                  child: Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: selected ? const Color(0xFFFEF2F2) : Colors.grey.shade50,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: selected ? _primaryRed : Colors.grey.shade300, width: selected ? 2 : 1),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          code == 'moto'
                                  ? Icons.two_wheeler
                                  : Icons.electric_rickshaw,
                          color: selected ? _primaryRed : Colors.black87,
                          size: 28,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('${v['name_ar']} · ${v['max_passengers'] ?? 1} ركاب', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5)),
                              Text(
                                v['unmapped_destination'] == true
                                    ? 'وصول السائق ~${v['driver_eta_min'] ?? 4} د · وجهة مكتوبة يدوياً'
                                    : 'وصول السائق ~${v['driver_eta_min'] ?? 4} د · الرحلة ${v['duration_min']} د · ${v['distance_km']} كم',
                                style: const TextStyle(fontSize: 11, color: Colors.black54),
                              ),
                              if (v['warnings'] is List && (v['warnings'] as List).isNotEmpty)
                                Text((v['warnings'] as List).first.toString(), style: const TextStyle(fontSize: 10.5, color: Color(0xFFB45309))),
                            ],
                          ),
                        ),
                        Text(
                          '${(v['fare'] is Map ? (v['fare']['total_fare'] ?? v['fare']['estimated_fare']) : v['estimated_fare'])} ج.م',
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: _primaryRed),
                        ),
                      ],
                    ),
                  ),
                );
              }),
              const SizedBox(height: 6),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: _primaryRed,
                  foregroundColor: Colors.white,
                  minimumSize: const Size.fromHeight(48),
                ),
                onPressed: _showConfirmSheet,
                child: const Text('كمّل: تأكيد المشوار', style: TextStyle(fontWeight: FontWeight.bold)),
              ),
            ] else
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: Colors.grey.shade100, borderRadius: BorderRadius.circular(10)),
                child: const Text(
                  'اختر وجهتك من البحث أو بالضغط على الخريطة لعرض أنواع المركبات المتاحة والأجرة التقديرية.',
                  style: TextStyle(fontSize: 12, color: Colors.black54),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildActiveTripCard(Map<String, dynamic> trip) {
    final st = (trip['status'] ?? '').toString();
    final otp = (trip['start_otp'] ?? trip['start_otp_display'])?.toString();
    final capPhone = trip['captain_phone']?.toString() ?? '';
    final shareToken = trip['share_token']?.toString() ?? '';
    final stepIndex = st == 'in_progress' ? 4 : st == 'arrived' ? 3 : st == 'accepted' ? 2 : st == 'offered' ? 1 : 0;
    return Card(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: _primaryRed, width: 1.5),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // نافذة متابعة طالعة من تحت الخريطة المرفوعة
            GestureDetector(
              onTap: () => setState(() => _sheetExpanded = !_sheetExpanded),
              onVerticalDragEnd: (d) => setState(() => _sheetExpanded = (d.primaryVelocity ?? 0) < 0),
              child: Column(children: [
                Center(child: Container(width: 48, height: 5, decoration: BoxDecoration(color: Colors.grey.shade300, borderRadius: BorderRadius.circular(99)))),
                const SizedBox(height: 6),
                const Center(child: Text('مشوارك الحالي — اسحب لفوق للتفاصيل', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w900, color: _primaryRed))),
                const SizedBox(height: 10),
                Row(children: [
                  for (var i = 0; i < 6; i++)
                    Expanded(child: Column(children: [
                      Container(width: 12, height: 12, decoration: BoxDecoration(
                        color: i <= stepIndex ? _primaryRed : Colors.white, shape: BoxShape.circle,
                        border: Border.all(color: i <= stepIndex ? _gold : Colors.grey.shade300, width: 2))),
                      const SizedBox(height: 3),
                      Text(const ['بندور على كابتن','قبل','في الطريق ليك','وصل','المشوار بدأ','وصلت'][i],
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 9, fontWeight: FontWeight.w800, color: i <= stepIndex ? _primaryRed : Colors.black38)),
                    ])),
                ]),
                const SizedBox(height: 10),
              ]),
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('${trip['trip_number']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                Text('${trip['final_fare'] ?? trip['estimated_fare']} ج.م',
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: _primaryRed)),
              ],
            ),
            const SizedBox(height: 6),
            Text(_statusAr(st), style: const TextStyle(fontWeight: FontWeight.bold, color: _darkRed, fontSize: 13)),
            const SizedBox(height: 8),
            Container(
              width: double.infinity, padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: Colors.grey.shade50, borderRadius: BorderRadius.circular(12)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('الانطلاق: ${trip['pickup_address'] ?? ''}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                if (trip['stops'] is List)
                  for (var i = 0; i < (trip['stops'] as List).length; i++)
                    Text('محطة ${i + 1}: ${(trip['stops'] as List)[i]['address'] ?? ''} — ${st == 'in_progress' ? 'في الطريق لها/بعدها' : 'لسه'}',
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF2563EB))),
                Text('الوجهة: ${trip['dropoff_address'] ?? ''}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                if (_liveEtaMin != null)
                  Text('الكابتن يوصل في ~$_liveEtaMin دقيقة${_liveRemainingKm != null ? ' · باقي $_liveRemainingKm كم' : ''}',
                      style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900, color: _primaryRed)),
                Text('المسافة: ${trip['distance_km'] ?? ''} كم · المدة: ${trip['duration_min'] ?? ''} د · الأجرة ثابتة: ${trip['final_fare'] ?? trip['estimated_fare']} ج.م',
                    style: const TextStyle(fontSize: 11.5, color: Colors.black54, fontWeight: FontWeight.w700)),
              ]),
            ),
            const SizedBox(height: 8),
            if (trip['captain_name'] != null) ...[
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)),
                child: Row(
                  children: [
                    CircleAvatar(backgroundColor: _primaryRed, backgroundImage: (trip['captain_avatar_url']?.toString().isNotEmpty ?? false) ? NetworkImage(trip['captain_avatar_url'].toString()) : null, child: (trip['captain_avatar_url']?.toString().isNotEmpty ?? false) ? null : const Icon(Icons.person, color: Colors.white)),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('${trip['captain_name']} · ★ ${trip['captain_rating'] ?? 5.0}',
                              style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                          Text(
                            '${trip['vehicle_model'] ?? ''} · ${trip['vehicle_color'] ?? ''} · لوحة: ${trip['plate_number'] ?? ''}',
                            style: const TextStyle(fontSize: 11.5, color: Colors.black54),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
            ],
            if (otp != null && otp.isNotEmpty && (st == 'accepted' || st == 'arrived')) ...[
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xFF0F172A),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  children: [
                    const Text('رمز بدء الرحلة (أعطه للسائق عند الركوب فقط)', style: TextStyle(color: Colors.white70, fontSize: 11)),
                    const SizedBox(height: 4),
                    Text(otp, style: const TextStyle(color: _gold, fontSize: 24, fontWeight: FontWeight.bold, letterSpacing: 8)),
                  ],
                ),
              ),
              const SizedBox(height: 8),
            ],
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                if (capPhone.isNotEmpty)
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF059669), foregroundColor: Colors.white),
                    onPressed: () async {
                      final uri = Uri(scheme: 'tel', path: capPhone);
                      if (await canLaunchUrl(uri)) await launchUrl(uri);
                    },
                    icon: const Icon(Icons.call, size: 15),
                    label: const Text('اتصال', style: TextStyle(fontSize: 12)),
                  ),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0F172A), foregroundColor: Colors.white),
                  onPressed: () => widget.onOpenTripChat(trip['id'].toString()),
                  icon: const Icon(Icons.chat, size: 15),
                  label: const Text('محادثة', style: TextStyle(fontSize: 12)),
                ),
                if (shareToken.isNotEmpty)
                  OutlinedButton.icon(
                    onPressed: () {
                      final url = '${OtlobhaCustomerApi.normalizeBaseUrl(OtlobhaCustomerApi.baseUrl)}/api/rides/share/$shareToken';
                      Clipboard.setData(ClipboardData(text: url));
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('تم نسخ رابط مشاركة الرحلة المباشرة')),
                      );
                    },
                    icon: const Icon(Icons.share, size: 15),
                    label: const Text('مشاركة', style: TextStyle(fontSize: 12)),
                  ),
                OutlinedButton.icon(
                  onPressed: () => _showDisputeDialog(trip['id'].toString()),
                  icon: const Icon(Icons.warning_amber, size: 15, color: Colors.orange),
                  label: const Text('إبلاغ', style: TextStyle(fontSize: 12)),
                ),
                if (st == 'searching' || st == 'offered' || st == 'accepted' || st == 'arrived')
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
                    onPressed: () async {
                      final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
                        title: const Text('إلغاء المشوار'),
                        content: const Text('متأكد إنك عايز تلغي المشوار؟'),
                        actions: [
                          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('لا')),
                          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('أيوه، إلغاء')),
                        ],
                      ));
                      if (ok != true) return;
                      try {
                        await widget.api.cancelRideV2(trip['id'].toString());
                        await _loadMyRides(silent: true);
                        await widget.onRefresh();
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('تم إلغاء الرحلة')));
                        }
                      } catch (e) {
                        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                      }
                    },
                    icon: const Icon(Icons.close, size: 15),
                    label: const Text('إلغاء الرحلة', style: TextStyle(fontSize: 12)),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
