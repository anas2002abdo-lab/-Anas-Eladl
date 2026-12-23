import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../core/api_client.dart';
import '../core/num_utils.dart';
import '../core/ws_backoff.dart';
import '../core/safe_camera_picker.dart';

class _AttachedPhoto {
  final Uint8List bytes;
  final String dataUrl;
  final String name;

  const _AttachedPhoto({
    required this.bytes,
    required this.dataUrl,
    required this.name,
  });
}

class ParcelsHubScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final String customerName;
  final String customerPhone;
  final String selectedZoneId;
  final Future<void> Function() onRefresh;
  final int initialTab; // 0 = طرود, 1 = انقل أشيائك

  const ParcelsHubScreen({
    super.key,
    required this.api,
    required this.bootstrap,
    required this.customerName,
    required this.customerPhone,
    this.selectedZoneId = 'zn_city_center',
    required this.onRefresh,
    this.initialTab = 0,
  });

  @override
  State<ParcelsHubScreen> createState() => _ParcelsHubScreenState();
}

class _ParcelsHubScreenState extends State<ParcelsHubScreen> {
  static const Color _primaryRed = Color(0xFFA92224);
  static const Color _darkSlate = Color(0xFF0F172A);
  static const Color _teal = Color(0xFF0D9488);
  static const Color _amber = Color(0xFFD97706);

  late int _activeTab; // 0 = طرود | 1 = انقل أشيائك

  // Map config
  String _tileUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  String _attribution = '© OpenStreetMap contributors';

  // ==================== TAB 0: PARCELS (طرود) ====================
  final TextEditingController _parcelPickupCtrl = TextEditingController(text: 'موقعي الحالي بالمنزلة');
  final TextEditingController _parcelDropoffCtrl = TextEditingController();
  final TextEditingController _receiverPhoneCtrl = TextEditingController();
  final TextEditingController _itemCatCtrl = TextEditingController(text: 'مستندات وأوراق');
  final TextEditingController _parcelFeeCtrl = TextEditingController();
  bool _prohibitedConfirmed = true;
  bool _submittingParcel = false;
  String? _lastOtp;
  List<Map<String, dynamic>> _myParcels = [];

  // ==================== TAB 1: CARGO MOVING (انقل أشيائك) ====================
  String _vehicleChoice = 'tricycle'; // 'tricycle' | 'quarter_truck' | 'help_me_choose'
  String? _recommendedVehicle; // 'tricycle' | 'quarter_truck'
  Map<String, dynamic>? _aiRecommendation;
  bool _analyzingVehicle = false;
  String? _aiErrorText;

  LatLng _cargoPickupPoint = const LatLng(31.1583, 31.9369);
  LatLng? _cargoDropoffPoint;
  String _cargoMapPickTarget = 'pickup'; // 'pickup' | 'dropoff'
  bool _locatingGps = false;
  final MapController _cargoMapController = MapController();

  final TextEditingController _cargoPickupCtrl = TextEditingController(text: 'موقعي الحالي (المنزلة)');
  final TextEditingController _cargoDropoffCtrl = TextEditingController();
  final TextEditingController _cargoItemsCtrl = TextEditingController();
  final TextEditingController _cargoFloorNotesCtrl = TextEditingController();

  List<Map<String, dynamic>> _placeSuggestions = [];
  bool _searchingPlaces = false;
  Timer? _searchDebounce;

  final ImagePicker _imagePicker = ImagePicker();
  final List<_AttachedPhoto> _attachedPhotos = [];

  bool _needsWorkers = false;
  int _workersCount = 1;

  String _scheduleType = 'immediate'; // 'immediate' | 'scheduled'
  DateTime? _scheduledDateTime;

  Map<String, dynamic>? _estimateData;
  bool _estimating = false;
  bool _submittingCargo = false;

  List<Map<String, dynamic>> _cargoMoves = [];
  int _cargoStep = 0;
  final Map<String, int> _cargoItemCounts = {};
  final Map<String, LatLng> _liveCaptainCoords = {};

  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();
  Timer? _pollTimer;
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    _activeTab = widget.initialTab == 1 ? 1 : 0;
    _initData();
    _connectWs();
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      _loadCargoMoves(silent: true);
      _loadParcels(silent: true);
    });
  }

  @override
  void didUpdateWidget(covariant ParcelsHubScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialTab != widget.initialTab) {
      setState(() => _activeTab = widget.initialTab == 1 ? 1 : 0);
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _searchDebounce?.cancel();
    _wsBackoff.dispose();
    _pollTimer?.cancel();
    _wsSub?.cancel();
    _wsChannel?.sink.close();
    _parcelPickupCtrl.dispose();
    _parcelDropoffCtrl.dispose();
    _receiverPhoneCtrl.dispose();
    _itemCatCtrl.dispose();
    _parcelFeeCtrl.dispose();
    _cargoPickupCtrl.dispose();
    _cargoDropoffCtrl.dispose();
    _cargoItemsCtrl.dispose();
    _cargoFloorNotesCtrl.dispose();
    super.dispose();
  }

  Future<void> _initData() async {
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
        });
      }
    } catch (_) {}
    await Future.wait([
      _loadParcels(silent: true),
      _loadCargoMoves(silent: true),
      _refreshEstimate(),
    ]);
    _detectGps(silent: true);
  }

  void _connectWs() {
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
            if (type.startsWith('cargo:')) {
              _loadCargoMoves(silent: true);
            } else if (type.startsWith('parcel:') || type.startsWith('delivery:')) {
              _loadParcels(silent: true);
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
    _wsBackoff.scheduleReconnect(_connectWs);
  }

  Future<void> _loadParcels({bool silent = false}) async {
    if (!widget.api.hasTokens) return;
    try {
      final list = await widget.api.getMyParcels();
      if (!mounted) return;
      setState(() {
        _myParcels = list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      });
    } catch (_) {}
  }

  Future<void> _loadCargoMoves({bool silent = false}) async {
    if (!widget.api.hasTokens) return;
    try {
      final list = await widget.api.getMyCargoMoves();
      if (!mounted) return;
      setState(() {
        _cargoMoves = list;
        for (final m in list) {
          final id = m['id']?.toString() ?? '';
          final lat = (m['captain_lat'] as num?)?.toDouble();
          final lng = (m['captain_lng'] as num?)?.toDouble();
          if (id.isNotEmpty && lat != null && lng != null) {
            _liveCaptainCoords[id] = LatLng(lat, lng);
          }
        }
      });
    } catch (_) {}
  }

  Future<void> _detectGps({bool silent = false}) async {
    if (!silent) setState(() => _locatingGps = true);
    try {
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied && !silent) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) {
        if (!silent && mounted) {
          setState(() => _locatingGps = false);
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('اضغط على الخريطة لتحديد مكان التحميل أو الوصول يدوياً')),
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
        _cargoPickupPoint = pt;
        _locatingGps = false;
      });
      try {
        _cargoMapController.move(pt, 14.2);
      } catch (_) {}
      try {
        final rev = await widget.api.reverseGeocodeRide(pt.latitude, pt.longitude);
        final addr = rev['display_name']?.toString() ?? rev['address']?.toString() ?? '';
        if (addr.isNotEmpty && mounted) {
          setState(() {
            _cargoPickupCtrl.text = addr;
            if (_parcelPickupCtrl.text.trim().isEmpty || _parcelPickupCtrl.text.contains('موقعي الحالي')) {
              _parcelPickupCtrl.text = addr;
            }
          });
        }
      } catch (_) {}
      await _refreshEstimate();
    } catch (_) {
      if (mounted && !silent) setState(() => _locatingGps = false);
    }
  }

  void _onCargoPlaceSearch(String value, String target) {
    _cargoMapPickTarget = target;
    _searchDebounce?.cancel();
    if (value.trim().length < 2) {
      setState(() => _placeSuggestions = []);
      return;
    }
    _searchDebounce = Timer(const Duration(milliseconds: 420), () async {
      setState(() => _searchingPlaces = true);
      try {
        final res = await widget.api.searchRidePlaces(
          value.trim(),
          nearLat: _cargoPickupPoint.latitude,
          nearLng: _cargoPickupPoint.longitude,
        );
        final list = (res['items'] as List?) ?? (res['results'] as List?) ?? [];
        if (mounted) {
          setState(() {
            _placeSuggestions = list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
          });
        }
      } catch (_) {
        if (mounted) setState(() => _placeSuggestions = []);
      } finally {
        if (mounted) setState(() => _searchingPlaces = false);
      }
    });
  }

  Future<void> _selectPlaceSuggestion(Map<String, dynamic> place) async {
    final lat = (place['lat'] as num?)?.toDouble();
    final lng = (place['lng'] as num?)?.toDouble();
    final label = place['display_name']?.toString() ?? place['name']?.toString() ?? '';
    if (lat == null || lng == null) return;
    final pt = LatLng(lat, lng);
    setState(() {
      _placeSuggestions = [];
      if (_cargoMapPickTarget == 'pickup') {
        _cargoPickupPoint = pt;
        _cargoPickupCtrl.text = label;
      } else {
        _cargoDropoffPoint = pt;
        _cargoDropoffCtrl.text = label;
      }
    });
    try {
      _cargoMapController.move(pt, 14.0);
    } catch (_) {}
    await _refreshEstimate();
  }

  Future<void> _refreshEstimate() async {
    setState(() => _estimating = true);
    try {
      final res = await widget.api.estimateCargoMove({
        'vehicle_choice': _vehicleChoice,
        if (_recommendedVehicle != null) 'recommended_vehicle': _recommendedVehicle,
        'pickup_lat': _cargoPickupPoint.latitude,
        'pickup_lng': _cargoPickupPoint.longitude,
        if (_cargoDropoffPoint != null) ...{
          'dropoff_lat': _cargoDropoffPoint!.latitude,
          'dropoff_lng': _cargoDropoffPoint!.longitude,
        },
        'zone_id': widget.selectedZoneId,
        'needs_workers': _needsWorkers,
        'workers_count': _needsWorkers ? _workersCount : 0,
        'schedule_type': _scheduleType,
      });
      if (mounted) {
        setState(() => _estimateData = res);
      }
    } catch (_) {
      // keep previous estimate if transient
    } finally {
      if (mounted) setState(() => _estimating = false);
    }
  }

  Future<void> _pickPhoto(ImageSource source) async {
    if (_attachedPhotos.length >= 5) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('الحد الأقصى 5 صور لكل طلب نقل')),
      );
      return;
    }
    try {
      final picked = await SafeCameraPicker.pickImage(
        source: source,
        maxWidth: 1280,
        maxHeight: 1280,
        imageQuality: 80,
      );
      if (picked == null) return;
      final bytes = picked.bytes;
      if (bytes.length > 5 * 1024 * 1024) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('حجم الصورة كبير جدًا (الحد الأقصى 5 ميجابايت)')),
          );
        }
        return;
      }
      final lower = picked.name.toLowerCase();
      final mime = lower.endsWith('.png')
          ? 'image/png'
          : lower.endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
      final dataUrl = 'data:$mime;base64,${base64Encode(bytes)}';
      if (!mounted) return;
      setState(() {
        _attachedPhotos.add(_AttachedPhoto(bytes: bytes, dataUrl: dataUrl, name: picked.name));
        _aiErrorText = null;
      });
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('تعذر إضافة الصورة: $e')),
        );
      }
    }
  }

  Future<void> _runAiVehicleRecommendation() async {
    final desc = _cargoItemsCtrl.text.trim();
    if (desc.length < 3 && _attachedPhotos.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اكتب وصف الأغراض أو أرفق صورة واحدة على الأقل أولًا')),
      );
      return;
    }
    setState(() {
      _analyzingVehicle = true;
      _aiErrorText = null;
    });
    try {
      final res = await widget.api.recommendCargoVehicle({
        'items_description': desc,
        'floor_notes': _cargoFloorNotesCtrl.text.trim(),
        'photos': _attachedPhotos.map((p) => p.dataUrl).toList(),
        'pickup_lat': _cargoPickupPoint.latitude,
        'pickup_lng': _cargoPickupPoint.longitude,
        if (_cargoDropoffPoint != null) ...{
          'dropoff_lat': _cargoDropoffPoint!.latitude,
          'dropoff_lng': _cargoDropoffPoint!.longitude,
        },
        'zone_id': widget.selectedZoneId,
        'needs_workers': _needsWorkers,
        'workers_count': _needsWorkers ? _workersCount : 0,
        'schedule_type': _scheduleType,
      });
      if (!mounted) return;
      final rec = res['recommendation'] is Map ? Map<String, dynamic>.from(res['recommendation'] as Map) : null;
      final pricing = res['pricing'] is Map ? Map<String, dynamic>.from(res['pricing'] as Map) : null;
      setState(() {
        _aiRecommendation = rec;
        _recommendedVehicle = rec?['recommended_vehicle']?.toString();
        if (pricing != null) _estimateData = pricing;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _aiErrorText =
              'تعذر التحليل التلقائي الآن ($e). يمكنك تأكيد الطلب مباشرة بخيار «ساعدني أختار» وسيتواصل معك فريق اطلبها لتحديد الأنسب بعد مراجعة صورك.';
        });
      }
    } finally {
      if (mounted) setState(() => _analyzingVehicle = false);
    }
  }

  Future<void> _pickScheduledDateTime() async {
    final now = DateTime.now();
    final pickedDate = await showDatePicker(
      context: context,
      initialDate: _scheduledDateTime ?? now.add(const Duration(hours: 2)),
      firstDate: now,
      lastDate: now.add(const Duration(days: 30)),
      helpText: 'اختر يوم النقل',
      confirmText: 'التالي',
      cancelText: 'إلغاء',
    );
    if (pickedDate == null || !mounted) return;
    final pickedTime = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_scheduledDateTime ?? now.add(const Duration(hours: 2))),
      helpText: 'اختر ساعة التحميل',
      confirmText: 'تأكيد الموعد',
      cancelText: 'إلغاء',
    );
    if (pickedTime == null || !mounted) return;
    setState(() {
      _scheduleType = 'scheduled';
      _scheduledDateTime = DateTime(
        pickedDate.year,
        pickedDate.month,
        pickedDate.day,
        pickedTime.hour,
        pickedTime.minute,
      );
    });
  }

  String _formatDateTimeAr(DateTime dt) {
    final h = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
    final m = dt.minute.toString().padLeft(2, '0');
    final period = dt.hour >= 12 ? 'م' : 'ص';
    return '${dt.year}/${dt.month.toString().padLeft(2, '0')}/${dt.day.toString().padLeft(2, '0')} · $h:$m $period';
  }

  Future<void> _showCargoConfirmSheet() async {
    final pickup = _cargoPickupCtrl.text.trim();
    final dropoff = _cargoDropoffCtrl.text.trim();
    final items = _cargoItemsCtrl.text.trim();
    if (pickup.length < 3) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('يرجى تحديد مكان التحميل أولًا')));
      return;
    }
    if (dropoff.length < 3) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('يرجى تحديد مكان الوصول أولًا')));
      return;
    }
    if (items.length < 3 && _attachedPhotos.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اكتب وصف الأغراض أو أرفق صورًا للأغراض المراد نقلها')),
      );
      return;
    }
    if (_scheduleType == 'scheduled' && _scheduledDateTime == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('يرجى اختيار التاريخ والوقت للموعد اللاحق')));
      return;
    }

    await _refreshEstimate();
    if (!mounted) return;

    final est = _estimateData;
    final selected = est?['selected'] is Map ? Map<String, dynamic>.from(est!['selected'] as Map) : null;
    final minTotal = est?['estimated_min_total'];
    final maxTotal = est?['estimated_max_total'];

    final vehicleTitle = _vehicleChoice == 'quarter_truck'
        ? 'ربع نقل'
        : _vehicleChoice == 'tricycle'
            ? 'تروسيكل'
            : _recommendedVehicle == 'quarter_truck'
                ? 'ساعدني أختار (مقترح: ربع نقل)'
                : _recommendedVehicle == 'tricycle'
                    ? 'ساعدني أختار (مقترح: تروسيكل)'
                    : 'ساعدني أختار (تحديد العربية حسب الأغراض والصور)';

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.only(
            left: 16,
            right: 16,
            top: 18,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.local_shipping_rounded, color: _primaryRed),
                    SizedBox(width: 8),
                    Text('مراجعة وتأكيد طلب «انقل أشيائك»', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                  ],
                ),
                const SizedBox(height: 12),
                _summaryRow('نوع العربية', vehicleTitle),
                _summaryRow('مكان التحميل', pickup),
                _summaryRow('مكان الوصول', dropoff),
                _summaryRow('المسافة التقديرية', '${est?['distance_km'] ?? 3.5} كم'),
                _summaryRow('الأغراض', items.isEmpty ? 'موضحة في الصور المرفقة' : items),
                _summaryRow('الصور المرفقة', _attachedPhotos.isEmpty ? 'بدون صور' : '${_attachedPhotos.length} صورة'),
                _summaryRow('عمال التحميل والتنزيل', _needsWorkers ? 'نعم ($_workersCount عامل)' : 'لا (بدون عمال)'),
                if (_cargoFloorNotesCtrl.text.trim().isNotEmpty)
                  _summaryRow('الدور والسلالم', _cargoFloorNotesCtrl.text.trim()),
                _summaryRow(
                  'موعد النقل',
                  _scheduleType == 'scheduled' && _scheduledDateTime != null
                      ? 'لاحق: ${_formatDateTimeAr(_scheduledDateTime!)}'
                      : 'فوري الآن',
                ),
                const Divider(height: 20),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFFBEB),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xFFFDE68A)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('تفاصيل التكلفة قبل التأكيد', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                      const SizedBox(height: 6),
                      if (selected != null) ...[
                        _priceRow('فتح العداد / الأجرة الأساسية', '${selected['base_fare']} ج.م'),
                        _priceRow('تكلفة المسافة (${selected['distance_km']} كم)', '${selected['distance_fare']} ج.م'),
                        if (_needsWorkers)
                          _priceRow('عمال التحميل والتنزيل ($_workersCount × ${selected['worker_unit_fee']} ج.م)', '${selected['workers_fare']} ج.م'),
                        const Divider(height: 12),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            const Text('الإجمالي التقديري', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                            Text(
                              '${selected['total_fare']} ج.م',
                              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17, color: _primaryRed),
                            ),
                          ],
                        ),
                      ] else ...[
                        const Text(
                          'بما أنك اخترت «ساعدني أختار»، التكلفة ستكون ضمن النطاق التالي حسب العربية الأنسب لأغراضك:',
                          style: TextStyle(fontSize: 11.5, color: Colors.black87),
                        ),
                        const SizedBox(height: 6),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            const Text('النطاق التقديري (تروسيكل ← ربع نقل)', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12.5)),
                            Text(
                              '$minTotal - $maxTotal ج.م',
                              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: _primaryRed),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _primaryRed,
                    foregroundColor: Colors.white,
                    minimumSize: const Size.fromHeight(48),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: _submittingCargo
                      ? null
                      : () async {
                          Navigator.pop(ctx);
                          await _submitCargoMove();
                        },
                  icon: const Icon(Icons.check_circle_outline),
                  label: Text(
                    _submittingCargo ? 'جاري إرسال طلب النقل...' : 'تأكيد طلب «انقل أشيائك» الآن',
                    style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _submitCargoMove() async {
    setState(() => _submittingCargo = true);
    try {
      final res = await widget.api.createCargoMove({
        'vehicle_choice': _vehicleChoice,
        if (_recommendedVehicle != null) 'recommended_vehicle': _recommendedVehicle,
        if (_aiRecommendation != null) 'ai_recommendation': _aiRecommendation,
        'pickup_address': _cargoPickupCtrl.text.trim(),
        'pickup_lat': _cargoPickupPoint.latitude,
        'pickup_lng': _cargoPickupPoint.longitude,
        'dropoff_address': _cargoDropoffCtrl.text.trim(),
        if (_cargoDropoffPoint != null) ...{
          'dropoff_lat': _cargoDropoffPoint!.latitude,
          'dropoff_lng': _cargoDropoffPoint!.longitude,
        },
        'zone_id': widget.selectedZoneId,
        'items_description': [_cargoItemCounts.entries.where((e) => e.value > 0).map((e) => '${e.key} × ${e.value}').join('، '), _cargoItemsCtrl.text.trim()].where((e) => e.isNotEmpty).join(' — '),
        'items': _cargoItemCounts.entries.where((e) => e.value > 0).map((e) => {'name_ar': e.key, 'quantity': e.value}).toList(),
        'photos': _attachedPhotos.map((p) => p.dataUrl).toList(),
        'needs_workers': _needsWorkers,
        'workers_count': _needsWorkers ? _workersCount : 0,
        'floor_notes': _cargoFloorNotesCtrl.text.trim(),
        'schedule_type': _scheduleType,
        if (_scheduleType == 'scheduled' && _scheduledDateTime != null)
          'scheduled_at': _scheduledDateTime!.toIso8601String(),
        if (widget.customerPhone.isNotEmpty) 'customer_phone': widget.customerPhone,
      });

      final created = res['cargo_move'] is Map ? Map<String, dynamic>.from(res['cargo_move'] as Map) : null;
      await _loadCargoMoves(silent: true);
      await widget.onRefresh();
      if (!mounted) return;
      setState(() {
        _cargoItemsCtrl.clear();
        _cargoFloorNotesCtrl.clear();
        _attachedPhotos.clear();
        _cargoItemCounts.clear();
        _aiRecommendation = null;
        _recommendedVehicle = null;
        _aiErrorText = null;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: _teal,
          content: Text(
            'تم تأكيد طلب النقل ${created?['request_number'] ?? ''} بنجاح! رمز التسليم OTP: ${created?['delivery_otp'] ?? ''}',
          ),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => _submittingCargo = false);
    }
  }

  Future<void> _submitParcel() async {
    if (_parcelDropoffCtrl.text.trim().length < 3) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('يرجى إدخال عنوان التسليم')));
      return;
    }
    if (_receiverPhoneCtrl.text.trim().length < 8) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('يرجى إدخال رقم هاتف المستلم بشكل صحيح')));
      return;
    }
    setState(() => _submittingParcel = true);
    try {
      final parsedFee = parseLocalizedNumber(_parcelFeeCtrl.text);
      final res = await widget.api.requestParcel({
        'sender_name': widget.customerName,
        if (widget.customerPhone.isNotEmpty) 'sender_phone': widget.customerPhone,
        'receiver_phone': _receiverPhoneCtrl.text.trim(),
        'pickup_address': _parcelPickupCtrl.text.trim().isEmpty ? 'المنزلة' : _parcelPickupCtrl.text.trim(),
        'dropoff_address': _parcelDropoffCtrl.text.trim(),
        'zone_id': widget.selectedZoneId,
        'item_category': _itemCatCtrl.text.trim().isEmpty ? 'طرد شخصي' : _itemCatCtrl.text.trim(),
        'size_tier': 'small',
        'required_vehicle_type': 'moto',
        'prohibited_confirmed': _prohibitedConfirmed,
        if (parsedFee != null && parsedFee > 0) 'customer_proposed_fee': parsedFee,
      });
      if (!mounted) return;
      setState(() => _lastOtp = '${res['delivery_otp']} (${res['delivery_number']})');
      await _loadParcels(silent: true);
      await widget.onRefresh();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _submittingParcel = false);
    }
  }

  Widget _mapBadge(String label, Color bg, {Color borderColor = Colors.white}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: borderColor, width: 2),
      ),
      child: Center(
        child: Text(label, style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.bold)),
      ),
    );
  }

  Widget _summaryRow(String k, String v) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 122, child: Text('$k:', style: const TextStyle(fontSize: 12, color: Colors.black54))),
          Expanded(child: Text(v, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700))),
        ],
      ),
    );
  }

  Widget _priceRow(String k, String v) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(k, style: const TextStyle(fontSize: 12, color: Colors.black87)),
          Text(v, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
        ],
      ),
    );
  }

  String _cargoStatusAr(String status) {
    switch (status) {
      case 'pending':
        return 'بانتظار مراجعة وتعيين سائق';
      case 'captain_assigned':
        return 'تم تعيين السائق لطلبك';
      case 'driver_on_the_way':
        return 'السائق في طريقه لمكان التحميل';
      case 'loading':
        return 'جاري تحميل الأغراض الآن';
      case 'in_transit':
        return 'الأغراض في الطريق لمكان الوصول';
      case 'delivered':
        return 'تم التسليم بنجاح';
      case 'cancelled':
        return 'تم إلغاء الطلب';
      default:
        return status;
    }
  }

  int _cargoStepIndex(String status) {
    switch (status) {
      case 'pending':
        return 0;
      case 'captain_assigned':
        return 1;
      case 'driver_on_the_way':
        return 2;
      case 'loading':
        return 3;
      case 'in_transit':
        return 4;
      case 'delivered':
        return 5;
      default:
        return 0;
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Standalone "اطلبها طرود" Header Banner
        Container(
          padding: const EdgeInsets.all(15),
          decoration: BoxDecoration(
            gradient: const LinearGradient(colors: [_darkSlate, Color(0xFF1E293B)]),
            borderRadius: BorderRadius.circular(18),
          ),
          child: Row(
            children: [
              Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  color: const Color(0xFFEA580C),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(
                  _activeTab == 0 ? Icons.inventory_2_rounded : Icons.local_shipping_rounded,
                  color: Colors.white,
                  size: 26,
                ),
              ),
              const SizedBox(width: 12),
              const Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'اطلبها طرود',
                      style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800),
                    ),
                    SizedBox(height: 2),
                    Text(
                      'اختر بين توصيل الطرود السريع أو نقل أغراضك وعفشك',
                      style: TextStyle(color: Colors.white70, fontSize: 11.5),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // 2-Section Segmented Switcher: "طرود" | "انقل أشيائك"
        Container(
          padding: const EdgeInsets.all(5),
          decoration: BoxDecoration(
            color: const Color(0xFFE2E8F0),
            borderRadius: BorderRadius.circular(14),
          ),
          child: Row(
            children: [
              Expanded(
                child: InkWell(
                  borderRadius: BorderRadius.circular(10),
                  onTap: () => setState(() => _activeTab = 0),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    decoration: BoxDecoration(
                      color: _activeTab == 0 ? Colors.white : Colors.transparent,
                      borderRadius: BorderRadius.circular(10),
                      boxShadow: _activeTab == 0
                          ? [BoxShadow(color: Colors.black.withOpacity(0.08), blurRadius: 6, offset: const Offset(0, 2))]
                          : null,
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          Icons.inventory_2_rounded,
                          size: 18,
                          color: _activeTab == 0 ? const Color(0xFFEA580C) : Colors.black54,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          'طرود',
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 13.5,
                            color: _activeTab == 0 ? _darkSlate : Colors.black54,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: InkWell(
                  borderRadius: BorderRadius.circular(10),
                  onTap: () {
                    setState(() => _activeTab = 1);
                    if (_estimateData == null) _refreshEstimate();
                  },
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    decoration: BoxDecoration(
                      color: _activeTab == 1 ? _primaryRed : Colors.transparent,
                      borderRadius: BorderRadius.circular(10),
                      boxShadow: _activeTab == 1
                          ? [BoxShadow(color: _primaryRed.withOpacity(0.25), blurRadius: 8, offset: const Offset(0, 2))]
                          : null,
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          Icons.local_shipping_rounded,
                          size: 18,
                          color: _activeTab == 1 ? Colors.white : Colors.black54,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          'انقل أشيائك',
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 13.5,
                            color: _activeTab == 1 ? Colors.white : Colors.black54,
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
        const SizedBox(height: 14),

        if (_activeTab == 0) _buildParcelsTab() else _buildCargoMovingTab(),
      ],
    );
  }

  // ==================== TAB 0 UI: طرود ====================
  Widget _buildParcelsTab() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.inventory_2, color: Color(0xFFEA580C), size: 20),
                    SizedBox(width: 6),
                    Text('إرسال طرد سريع (بـ OTP آمن)', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                  ],
                ),
                const SizedBox(height: 4),
                const Text(
                  'أرسل مستندات أو أغراض خفيفة داخل المنزلة والقرى المجاورة برمز استلام آمن.',
                  style: TextStyle(fontSize: 12, color: Colors.black54),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _parcelPickupCtrl,
                  decoration: InputDecoration(
                    border: const OutlineInputBorder(),
                    isDense: true,
                    labelText: 'عنوان الاستلام منك',
                    prefixIcon: const Icon(Icons.trip_origin, color: Color(0xFF059669), size: 18),
                    suffixIcon: IconButton(
                      icon: const Icon(Icons.my_location, size: 18),
                      onPressed: () => _detectGps(),
                      tooltip: 'موقعي الحالي',
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _parcelDropoffCtrl,
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    isDense: true,
                    labelText: 'عنوان التسليم للمستلم',
                    hintText: 'مثال: البصراط - بجوار الوحدة الصحية',
                    prefixIcon: Icon(Icons.location_on, color: _primaryRed, size: 18),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _receiverPhoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    isDense: true,
                    labelText: 'رقم هاتف المستلم',
                    hintText: '010xxxxxxxx',
                    prefixIcon: Icon(Icons.phone, size: 18),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _itemCatCtrl,
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    isDense: true,
                    labelText: 'نوع الطرد / الغرض',
                    prefixIcon: Icon(Icons.category_outlined, size: 18),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _parcelFeeCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    isDense: true,
                    labelText: 'رسوم التوصيل المقترحة (اختياري - ج.م)',
                    prefixIcon: Icon(Icons.payments_outlined, size: 18),
                  ),
                ),
                CheckboxListTile(
                  value: _prohibitedConfirmed,
                  onChanged: (v) => setState(() => _prohibitedConfirmed = v ?? false),
                  title: const Text('أقر بعدم احتواء الطرد على مواد محظورة قانونًا', style: TextStyle(fontSize: 12)),
                  contentPadding: EdgeInsets.zero,
                ),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFFEA580C),
                    foregroundColor: Colors.white,
                    minimumSize: const Size.fromHeight(46),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: _submittingParcel ? null : _submitParcel,
                  icon: const Icon(Icons.send_rounded, size: 18),
                  label: Text(_submittingParcel ? 'جاري إرسال الطرد...' : 'إرسال الطرد وتوليد رمز OTP'),
                ),
                if (_lastOtp != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF0FDFA),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: _teal),
                    ),
                    child: Text(
                      'رمز التسليم OTP الخاص بالمستلم: $_lastOtp',
                      style: const TextStyle(fontWeight: FontWeight.bold, color: _teal),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        if (_myParcels.isNotEmpty) ...[
          const SizedBox(height: 14),
          const Text('طرودك الأخيرة', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14.5)),
          const SizedBox(height: 6),
          ..._myParcels.take(6).map((p) {
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: const CircleAvatar(
                  backgroundColor: Color(0xFFFFF7ED),
                  child: Icon(Icons.inventory_2, color: Color(0xFFEA580C), size: 20),
                ),
                title: Text(
                  '${p['delivery_number'] ?? ''} · ${p['item_category'] ?? 'طرد'}',
                  style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                ),
                subtitle: Text(
                  'إلى: ${p['dropoff_address'] ?? ''}\nالحالة: ${p['status'] ?? ''} · OTP: ${p['delivery_otp'] ?? '-'}',
                  style: const TextStyle(fontSize: 11.5),
                ),
                isThreeLine: true,
              ),
            );
          }),
        ],
      ],
    );
  }

  // ==================== TAB 1 UI: انقل أشيائك ====================
  Widget _buildCargoMovingTab() {
    final activeMoves = _cargoMoves.where((m) => m['status'] != 'delivered' && m['status'] != 'cancelled').toList();
    final pastMoves = _cargoMoves.where((m) => m['status'] == 'delivered' || m['status'] == 'cancelled').toList();
    final est = _estimateData;
    final vehicles = ((est?['vehicles'] as List?) ?? const [])
        .whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    final options = est?['options'] is Map ? Map<String, dynamic>.from(est!['options'] as Map) : null;
    const titles = ['العربية', 'المكانين', 'الأغراض', 'العمال', 'الموعد', 'السعر', 'تأكيد'];
    const questions = ['عايز تنقل بإيه؟', 'منين .. لفين؟', 'هتنقل إيه؟', 'محتاج كام عامل؟', 'إمتى تحب تنقل؟', 'ملخص السعر', 'راجع طلبك وأكد'];
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (activeMoves.isNotEmpty) ...[
        const Text('متابعة طلب النقل', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
        const SizedBox(height: 8),
        ...activeMoves.map(_buildCargoTrackingCard),
        const SizedBox(height: 14),
      ],
      Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(18),
          border: Border.all(color: const Color(0xFFF1D6A8))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(titles[_cargoStep], style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900))),
            Text('${_cargoStep + 1} من 7', style: const TextStyle(color: Colors.black54, fontWeight: FontWeight.bold)),
          ]),
          const SizedBox(height: 8),
          Row(children: List.generate(7, (i) => Expanded(child: Container(
            height: 6, margin: const EdgeInsets.symmetric(horizontal: 2),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(4),
              color: i <= _cargoStep ? _primaryRed : const Color(0xFFF5C542)))))),
          const SizedBox(height: 14),
          Text(questions[_cargoStep], style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
          const SizedBox(height: 12),
          if (_cargoStep == 0) _cargoStepVehicle(vehicles, options),
          if (_cargoStep == 1) _cargoStepPlaces(),
          if (_cargoStep == 2) _cargoStepItems(),
          if (_cargoStep == 3) _cargoStepWorkers(),
          if (_cargoStep == 4) _cargoStepSchedule(),
          if (_cargoStep == 5) _cargoStepPrice(est, options),
          if (_cargoStep == 6) _cargoStepConfirm(est),
          const SizedBox(height: 14),
          Row(children: [
            if (_cargoStep > 0) Expanded(child: OutlinedButton(
              onPressed: () => setState(() => _cargoStep--),
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
              child: const Text('السابق', style: TextStyle(fontWeight: FontWeight.bold)))),
            if (_cargoStep > 0) const SizedBox(width: 10),
            Expanded(flex: 2, child: ElevatedButton(
              onPressed: _submittingCargo ? null : () async {
                if (!_validateCargoStep()) return;
                if (_cargoStep < 6) {
                  if (_cargoStep == 4 || _cargoStep == 5) await _refreshEstimate();
                  setState(() => _cargoStep++);
                } else {
                  await _submitCargoMove();
                  if (mounted) setState(() => _cargoStep = 0);
                }
              },
              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(48),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
              child: Text(_cargoStep == 6 ? (_submittingCargo ? 'جاري إرسال الطلب...' : 'تأكيد الطلب ✓') : 'التالي',
                style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)))),
          ]),
        ]),
      ),
      if (pastMoves.isNotEmpty) ...[
        const SizedBox(height: 16),
        const Text('سجل طلبات النقل السابقة', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
        const SizedBox(height: 6),
        ...pastMoves.take(6).map((m) => Card(child: ListTile(
          leading: Icon(m['status'] == 'delivered' ? Icons.check_circle : Icons.cancel,
            color: m['status'] == 'delivered' ? const Color(0xFF059669) : Colors.red),
          title: Text('${m['request_number']} · ${m['vehicle_label_ar']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
          subtitle: Text('${m['pickup_address']} ← ${m['dropoff_address']}\n${_cargoStatusAr(m['status'].toString())} · ${m['final_total'] ?? m['estimated_total']} ج.م'),
          isThreeLine: true))),
      ],
      const SizedBox(height: 24),
    ]);
  }

  bool _validateCargoStep() {
    String? error;
    if (_cargoStep == 1 && _cargoDropoffCtrl.text.trim().length < 3) error = 'حدد مكان الوصول بالبحث أو على الخريطة';
    if (_cargoStep == 2 && _cargoItemsCtrl.text.trim().length < 3 && _attachedPhotos.isEmpty && _cargoItemCounts.values.every((v) => v == 0)) {
      error = 'صوّر الأغراض أو اكتب هي إيه';
    }
    if (_cargoStep == 4 && _scheduleType == 'scheduled' && _scheduledDateTime == null) error = 'اختر تاريخ ووقت النقل';
    if (error != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
      return false;
    }
    return true;
  }

  Widget _cargoStepVehicle(List<Map<String, dynamic>> vehicles, Map<String, dynamic>? options) {
    final list = vehicles.isEmpty
        ? [{'id': 'tricycle', 'name_ar': 'تروسيكل', 'subtitle_ar': 'أغراض متوسطة وكراتين', 'capacity_ar': ''},
           {'id': 'quarter_truck', 'name_ar': 'ربع نقل', 'subtitle_ar': 'أثاث كبير ونقل عفش', 'capacity_ar': ''}]
        : vehicles;
    return Column(children: [
      ...list.map((v) {
        final id = v['id'].toString();
        final opt = options?[id] is Map ? Map<String, dynamic>.from(options![id] as Map) : null;
        final selected = _vehicleChoice == id;
        return Padding(padding: const EdgeInsets.only(bottom: 10), child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: () { setState(() => _vehicleChoice = id); _refreshEstimate(); },
          child: Container(padding: const EdgeInsets.all(14), decoration: BoxDecoration(
            color: selected ? const Color(0xFFFFF1F1) : Colors.white, borderRadius: BorderRadius.circular(16),
            border: Border.all(color: selected ? _primaryRed : Colors.grey.shade300, width: selected ? 2 : 1)),
            child: Row(children: [
              Icon(id.contains('tricycle') ? Icons.electric_rickshaw_rounded : Icons.local_shipping_rounded,
                size: 44, color: _primaryRed),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(v['name_ar'].toString(), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900)),
                Text('${v['subtitle_ar'] ?? ''}\n${v['capacity_ar'] ?? ''}', style: const TextStyle(fontSize: 11.5, color: Colors.black54)),
                if (opt != null) Text('${opt['total_fare']} ج.م', style: const TextStyle(fontWeight: FontWeight.w900, color: _primaryRed)),
              ])),
              Icon(selected ? Icons.check_circle : Icons.radio_button_unchecked, color: selected ? _primaryRed : Colors.grey),
            ]))));
      }),
      InkWell(borderRadius: BorderRadius.circular(16), onTap: () { setState(() => _vehicleChoice = 'help_me_choose'); _refreshEstimate(); },
        child: Container(padding: const EdgeInsets.all(14), decoration: BoxDecoration(
          color: _vehicleChoice == 'help_me_choose' ? const Color(0xFFFFFBEB) : Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: _vehicleChoice == 'help_me_choose' ? _amber : Colors.grey.shade300, width: 2)),
          child: const Row(children: [
            Icon(Icons.help_outline_rounded, size: 34, color: _amber), SizedBox(width: 10),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('مش عارف تختار؟', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
              Text('هنقترح لك الأنسب بعد ما تصوّر أغراضك وتكتبها', style: TextStyle(fontSize: 11.5, color: Colors.black54)),
            ])),
          ]))),
    ]);
  }

  Widget _cargoStepPlaces() {
    final markers = <Marker>[
      Marker(point: _cargoPickupPoint, width: 84, height: 32, child: _mapBadge('التحميل', const Color(0xFF059669))),
      if (_cargoDropoffPoint != null)
        Marker(point: _cargoDropoffPoint!, width: 84, height: 32, child: _mapBadge('الوصول', _primaryRed)),
    ];
    return Column(children: [
      TextField(controller: _cargoPickupCtrl, onTap: () => setState(() => _cargoMapPickTarget = 'pickup'),
        onChanged: (v) => _onCargoPlaceSearch(v, 'pickup'),
        decoration: InputDecoration(border: const OutlineInputBorder(), isDense: true,
          labelText: 'مكان الاستلام (من)', prefixIcon: const Icon(Icons.trip_origin, color: Color(0xFF059669)),
          suffixIcon: IconButton(icon: const Icon(Icons.my_location), onPressed: () => _detectGps(), tooltip: 'استخدم موقعي الحالي'))),
      const SizedBox(height: 8),
      TextField(controller: _cargoDropoffCtrl, onTap: () => setState(() => _cargoMapPickTarget = 'dropoff'),
        onChanged: (v) => _onCargoPlaceSearch(v, 'dropoff'),
        decoration: InputDecoration(border: const OutlineInputBorder(), isDense: true,
          labelText: 'مكان التسليم (إلى)', hintText: 'ابحث بالاسم أو اضغط على الخريطة',
          prefixIcon: const Icon(Icons.location_on, color: _primaryRed),
          suffixIcon: _searchingPlaces ? const Padding(padding: EdgeInsets.all(10),
            child: SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))) : null)),
      if (_placeSuggestions.isNotEmpty) Container(
        margin: const EdgeInsets.only(top: 6),
        decoration: BoxDecoration(border: Border.all(color: Colors.grey.shade300), borderRadius: BorderRadius.circular(10)),
        child: Column(children: _placeSuggestions.take(5).map((s) => ListTile(dense: true,
          leading: const Icon(Icons.place_outlined, color: _primaryRed),
          title: Text(s['short_name']?.toString() ?? s['display_name']?.toString() ?? '',
            maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
          subtitle: Text(s['display_name']?.toString() ?? '', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5)),
          onTap: () => _selectPlaceSuggestion(s))).toList())),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(child: ChoiceChip(label: const Center(child: Text('تحديد التحميل')), selected: _cargoMapPickTarget == 'pickup',
          onSelected: (_) => setState(() => _cargoMapPickTarget = 'pickup'))),
        const SizedBox(width: 8),
        Expanded(child: ChoiceChip(label: const Center(child: Text('تحديد الوصول')), selected: _cargoMapPickTarget == 'dropoff',
          onSelected: (_) => setState(() => _cargoMapPickTarget = 'dropoff'))),
      ]),
      const SizedBox(height: 8),
      ClipRRect(borderRadius: BorderRadius.circular(14), child: SizedBox(height: 230, child: FlutterMap(
        mapController: _cargoMapController,
        options: MapOptions(initialCenter: _cargoPickupPoint, initialZoom: 13.5, onTap: (_, latLng) async {
          setState(() {
            if (_cargoMapPickTarget == 'pickup') { _cargoPickupPoint = latLng; _cargoPickupCtrl.text = 'مكان التحميل على الخريطة'; }
            else { _cargoDropoffPoint = latLng; _cargoDropoffCtrl.text = 'مكان الوصول على الخريطة'; }
          });
          try {
            final rev = await widget.api.reverseGeocodeRide(latLng.latitude, latLng.longitude);
            final addr = rev['display_name']?.toString() ?? rev['address']?.toString() ?? '';
            if (addr.isNotEmpty && mounted) setState(() {
              if (_cargoMapPickTarget == 'pickup') _cargoPickupCtrl.text = addr; else _cargoDropoffCtrl.text = addr;
            });
          } catch (_) {}
          await _refreshEstimate();
        }),
        children: [
          TileLayer(urlTemplate: _tileUrl, userAgentPackageName: 'com.otlobha.customer'),
          if (_cargoDropoffPoint != null) PolylineLayer(polylines: [
            Polyline(points: [_cargoPickupPoint, _cargoDropoffPoint!], color: _primaryRed, strokeWidth: 3.5)]),
          MarkerLayer(markers: markers),
        ]))),
    ]);
  }

  Widget _cargoStepItems() {
    const items = [('كنبة', Icons.weekend_rounded), ('سرير', Icons.bed_rounded), ('دولاب', Icons.door_sliding_rounded),
      ('سفرة', Icons.table_restaurant_rounded), ('ثلاجة', Icons.kitchen_rounded), ('غسالة', Icons.local_laundry_service_rounded),
      ('مكتب', Icons.desk_rounded), ('كرتون', Icons.inventory_2_rounded), ('أجهزة', Icons.tv_rounded)];
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      GridView.count(crossAxisCount: 3, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 8, crossAxisSpacing: 8, childAspectRatio: 0.92,
        children: items.map((item) {
          final count = _cargoItemCounts[item.$1] ?? 0;
          return Container(decoration: BoxDecoration(color: count > 0 ? const Color(0xFFFFFBEB) : Colors.white,
            borderRadius: BorderRadius.circular(14), border: Border.all(color: count > 0 ? _amber : Colors.grey.shade300)),
            child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(item.$2, size: 30, color: _primaryRed),
              Text(item.$1, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
              Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                IconButton(visualDensity: VisualDensity.compact, onPressed: count > 0 ? () => setState(() => _cargoItemCounts[item.$1] = count - 1) : null, icon: const Icon(Icons.remove, size: 17)),
                Text('$count', style: const TextStyle(fontWeight: FontWeight.w900)),
                IconButton(visualDensity: VisualDensity.compact, onPressed: () => setState(() => _cargoItemCounts[item.$1] = count + 1), icon: const Icon(Icons.add, size: 17)),
              ]),
            ]));
        }).toList()),
      const SizedBox(height: 12),
      TextField(controller: _cargoItemsCtrl, maxLines: 3, decoration: const InputDecoration(
        border: OutlineInputBorder(), labelText: 'اكتب الأغراض هي إيه',
        hintText: 'مثال: ثلاجة 14 قدم، غسالة، 5 كراتين ملابس...')),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(child: OutlinedButton.icon(onPressed: () => _pickPhoto(ImageSource.camera),
          icon: const Icon(Icons.camera_alt_outlined), label: const Text('صوّر الأغراض'))),
        const SizedBox(width: 8),
        Expanded(child: OutlinedButton.icon(onPressed: () => _pickPhoto(ImageSource.gallery),
          icon: const Icon(Icons.photo_library_outlined), label: const Text('من الهاتف'))),
      ]),
      if (_attachedPhotos.isNotEmpty) ...[
        const SizedBox(height: 10),
        SizedBox(height: 84, child: ListView.separated(scrollDirection: Axis.horizontal,
          itemCount: _attachedPhotos.length, separatorBuilder: (_, __) => const SizedBox(width: 8),
          itemBuilder: (ctx, i) => Stack(children: [
            ClipRRect(borderRadius: BorderRadius.circular(10),
              child: Image.memory(_attachedPhotos[i].bytes, width: 84, height: 84, fit: BoxFit.cover)),
            Positioned(top: 2, left: 2, child: InkWell(onTap: () => setState(() => _attachedPhotos.removeAt(i)),
              child: Container(padding: const EdgeInsets.all(3), decoration: const BoxDecoration(color: Colors.black87, shape: BoxShape.circle),
                child: const Icon(Icons.close, color: Colors.white, size: 14)))),
          ]))),
      ],
      if (_vehicleChoice == 'help_me_choose') ...[
        const SizedBox(height: 12),
        ElevatedButton.icon(onPressed: _analyzingVehicle ? null : _runAiVehicleRecommendation,
          style: ElevatedButton.styleFrom(backgroundColor: _amber, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(46)),
          icon: _analyzingVehicle ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Icon(Icons.auto_awesome_rounded),
          label: Text(_analyzingVehicle ? 'جاري تحليل الأغراض...' : 'اقترح العربية المناسبة')),
        if (_aiRecommendation != null) Padding(padding: const EdgeInsets.only(top: 8),
          child: Text('الترشيح: ${_aiRecommendation!['recommended_vehicle_ar']} — ${_aiRecommendation!['reason_ar'] ?? ''}',
            style: const TextStyle(fontWeight: FontWeight.bold, color: Color(0xFF065F46)))),
        if (_aiErrorText != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_aiErrorText!, style: const TextStyle(fontSize: 11.5))),
      ],
    ]);
  }

  Widget _cargoStepWorkers() {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Container(height: 110, width: double.infinity, decoration: BoxDecoration(
        color: const Color(0xFFFFF1F1), borderRadius: BorderRadius.circular(16)),
        child: const Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(Icons.groups_rounded, size: 48, color: _primaryRed),
          Text('عمال تحميل وتنزيل', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          Text('هيوصل إشعار لعدد العمال اللي تختاره', style: TextStyle(fontSize: 11.5, color: Colors.black54)),
        ])),
      const SizedBox(height: 14),
      const Text('عدد العمال', style: TextStyle(fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      Row(children: [0, 1, 2, 3, 4].map((n) {
        final selected = (_needsWorkers ? _workersCount : 0) == n;
        return Expanded(child: Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: InkWell(
          onTap: () { setState(() { _needsWorkers = n > 0; if (n > 0) _workersCount = n; }); _refreshEstimate(); },
          child: Container(padding: const EdgeInsets.symmetric(vertical: 12), decoration: BoxDecoration(
            color: selected ? _primaryRed : Colors.white, borderRadius: BorderRadius.circular(12),
            border: Border.all(color: selected ? _primaryRed : Colors.grey.shade300)),
            child: Column(children: [
              Text('$n', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900, color: selected ? Colors.white : Colors.black)),
              Text(n == 0 ? 'بدون' : 'عامل', style: TextStyle(fontSize: 10.5, color: selected ? Colors.white : Colors.black54)),
            ])))));
      }).toList()),
      if (_needsWorkers) ...[
        const SizedBox(height: 10),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          IconButton(onPressed: _workersCount > 1 ? () { setState(() => _workersCount--); _refreshEstimate(); } : null, icon: const Icon(Icons.remove_circle_outline)),
          Text('$_workersCount عامل', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          IconButton(onPressed: _workersCount < 10 ? () { setState(() => _workersCount++); _refreshEstimate(); } : null, icon: const Icon(Icons.add_circle_outline)),
        ]),
      ],
      const SizedBox(height: 10),
      TextField(controller: _cargoFloorNotesCtrl, decoration: const InputDecoration(
        border: OutlineInputBorder(), isDense: true, labelText: 'الدور والأسانسير وملاحظات',
        hintText: 'مثال: الدور الثالث بدون أسانسير')),
    ]);
  }

  Widget _cargoStepSchedule() {
    return Column(children: [
      Row(children: [
        Expanded(child: InkWell(onTap: () { setState(() => _scheduleType = 'immediate'); _refreshEstimate(); },
          child: Container(padding: const EdgeInsets.all(16), decoration: BoxDecoration(
            color: _scheduleType == 'immediate' ? _primaryRed : Colors.white, borderRadius: BorderRadius.circular(14),
            border: Border.all(color: _primaryRed)),
            child: Column(children: [
              Icon(Icons.bolt_rounded, size: 34, color: _scheduleType == 'immediate' ? Colors.white : _primaryRed),
              Text('فوري', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 17, color: _scheduleType == 'immediate' ? Colors.white : Colors.black)),
              Text('دلوقتي', style: TextStyle(color: _scheduleType == 'immediate' ? Colors.white70 : Colors.black54)),
            ])))),
        const SizedBox(width: 10),
        Expanded(child: InkWell(onTap: _pickScheduledDateTime,
          child: Container(padding: const EdgeInsets.all(16), decoration: BoxDecoration(
            color: _scheduleType == 'scheduled' ? _primaryRed : Colors.white, borderRadius: BorderRadius.circular(14),
            border: Border.all(color: _primaryRed)),
            child: Column(children: [
              Icon(Icons.calendar_month_rounded, size: 34, color: _scheduleType == 'scheduled' ? Colors.white : _primaryRed),
              Text('بوقت', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 17, color: _scheduleType == 'scheduled' ? Colors.white : Colors.black)),
              Text(_scheduledDateTime != null ? _formatDateTimeAr(_scheduledDateTime!) : 'اختر اليوم والساعة',
                textAlign: TextAlign.center, style: TextStyle(fontSize: 11, color: _scheduleType == 'scheduled' ? Colors.white70 : Colors.black54)),
            ])))),
      ]),
      if (_scheduleType == 'scheduled') const Padding(padding: EdgeInsets.only(top: 12),
        child: Text('السواق هيجيله الأوردر في الحال، والعمال هيتبلغوا قبل الموعد بساعة إن لسه على المهمة ساعة.',
          textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.bold, color: _primaryRed))),
    ]);
  }

  Widget _cargoStepPrice(Map<String, dynamic>? est, Map<String, dynamic>? options) {
    final selected = est?['selected'] is Map ? Map<String, dynamic>.from(est!['selected'] as Map) : null;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Text('سعر واضح من غير مفاجآت', style: TextStyle(color: Colors.black54)),
      const SizedBox(height: 12),
      if (selected != null) ...[
        _priceRow('نوع العربية', '${selected['name_ar']}'),
        _priceRow('المسافة (${selected['distance_km']} كم)', '${selected['distance_fare']} جنيه'),
        _priceRow('الأجرة الأساسية', '${selected['base_fare']} جنيه'),
        if (_needsWorkers) _priceRow('$_workersCount عمال تحميل وتنزيل', '${selected['workers_fare']} جنيه'),
        const Divider(height: 24),
        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          const Text('الإجمالي', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
          Text('${selected['total_fare']} جنيه', style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900, color: _primaryRed)),
        ]),
      ] else if (options != null) ...options.entries.map((e) {
        final o = Map<String, dynamic>.from(e.value as Map);
        return _priceRow('${o['name_ar']}', '${o['total_fare']} جنيه');
      }),
      const SizedBox(height: 12),
      const Row(children: [
        Icon(Icons.payments_outlined, color: _primaryRed), SizedBox(width: 8),
        Text('الدفع كاش عند الاستلام', style: TextStyle(fontWeight: FontWeight.bold)),
      ]),
    ]);
  }

  Widget _cargoStepConfirm(Map<String, dynamic>? est) {
    final selected = est?['selected'] is Map ? Map<String, dynamic>.from(est!['selected'] as Map) : null;
    final items = _cargoItemCounts.entries.where((e) => e.value > 0).map((e) => '${e.key} × ${e.value}').join('، ');
    return Column(children: [
      const Icon(Icons.check_circle_rounded, size: 54, color: _primaryRed),
      const Text('راجع بياناتك وأكد الحجز', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
      const SizedBox(height: 14),
      _summaryRow('العربية', selected?['name_ar']?.toString() ?? 'ساعدني أختار'),
      _summaryRow('من', _cargoPickupCtrl.text.trim()),
      _summaryRow('إلى', _cargoDropoffCtrl.text.trim()),
      _summaryRow('الأغراض', [items, _cargoItemsCtrl.text.trim()].where((e) => e.isNotEmpty).join(' — ')),
      _summaryRow('الصور', '${_attachedPhotos.length} صورة'),
      _summaryRow('العمال', _needsWorkers ? '$_workersCount عامل تحميل وتنزيل' : 'بدون عمال'),
      _summaryRow('الموعد', _scheduleType == 'scheduled' && _scheduledDateTime != null ? _formatDateTimeAr(_scheduledDateTime!) : 'فوري دلوقتي'),
      const Divider(height: 22),
      Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        const Text('الإجمالي المستحق', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
        Text(selected != null ? '${selected['total_fare']} جنيه' : '${est?['estimated_min_total']} - ${est?['estimated_max_total']} جنيه',
          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 20, color: _primaryRed)),
      ]),
    ]);
  }

  Widget _vehicleChoiceCard({
    required String value,
    required String title,
    required String subtitle,
    required String priceHint,
    required IconData icon,
    required Color accentColor,
  }) {
    final selected = _vehicleChoice == value;
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () {
        setState(() => _vehicleChoice = value);
        _refreshEstimate();
      },
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: selected ? accentColor.withOpacity(0.08) : Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected ? accentColor : Colors.grey.shade300,
            width: selected ? 2 : 1,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Icon(icon, color: selected ? accentColor : Colors.black54, size: 28),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                  decoration: BoxDecoration(
                    color: accentColor.withOpacity(0.14),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(priceHint, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: accentColor)),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
            const SizedBox(height: 2),
            Text(subtitle, style: const TextStyle(fontSize: 11, color: Colors.black54)),
          ],
        ),
      ),
    );
  }

  Widget _buildCargoTrackingCard(Map<String, dynamic> move) {
    final id = move['id'].toString();
    final status = (move['status'] ?? 'pending').toString();
    final step = _cargoStepIndex(status);
    final capName = move['captain_name']?.toString() ?? '';
    final capPhone = move['captain_phone']?.toString() ?? '';
    final otp = move['delivery_otp']?.toString() ?? '';
    final total = move['final_total'] ?? move['estimated_total'];
    final workers = ((move['workers'] as List?) ?? const []).whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e)).where((w) => w['status'] != 'declined').toList();
    const timeline = [
      ('تم استلام الطلب', 'تم تأكيد طلبك بنجاح'),
      ('تم تعيين السواق والعمال', 'فريق النقل جاهز للتحرك'),
      ('السواق في الطريق إليك', 'الطاقم في طريقه إلى عنوانك الحالي'),
      ('تحميل الأغراض', 'رفع وتحميل العفش والأغراض'),
      ('في الطريق إلى الوجهة', 'التوجه إلى مكان الوصول'),
      ('اكتمال النقل', 'تسليم الأغراض في العنوان الجديد'),
    ];
    Future<void> call(String phone) async {
      final uri = Uri(scheme: 'tel', path: phone);
      if (await canLaunchUrl(uri)) await launchUrl(uri);
    }
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20),
        border: Border.all(color: const Color(0xFFF1D6A8)),
        boxShadow: [BoxShadow(color: Colors.black.withOpacity(0.06), blurRadius: 10, offset: const Offset(0, 3))]),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(width: double.infinity, padding: const EdgeInsets.all(16),
          decoration: const BoxDecoration(borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
            gradient: LinearGradient(colors: [Color(0xFFB91C1C), Color(0xFF7F1D1D)])),
          child: Row(children: [
            Container(width: 54, height: 54, decoration: BoxDecoration(color: Colors.white, shape: BoxShape.circle,
              border: Border.all(color: const Color(0xFFF5C542), width: 4)),
              child: const Icon(Icons.local_shipping_rounded, color: _primaryRed, size: 28)),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_cargoStatusAr(status), style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w900)),
              Text('طلب رقم ${move['request_number']} · ${move['vehicle_label_ar']}',
                style: const TextStyle(color: Colors.white70, fontSize: 11.5)),
              Container(margin: const EdgeInsets.only(top: 5), padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20)),
                child: const Text('● قيد التنفيذ', style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.bold))),
            ])),
            Column(children: [
              const Text('الإجمالي', style: TextStyle(color: Colors.white70, fontSize: 10.5)),
              Text('$total', style: const TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.w900)),
              const Text('جنيه', style: TextStyle(color: Color(0xFFF5C542), fontWeight: FontWeight.bold)),
            ]),
          ])),
        Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            const Text('حالة الطلب', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
            Chip(label: Text(move['vehicle_label_ar'].toString()), backgroundColor: const Color(0xFFFFF1F1)),
          ]),
          ...List.generate(timeline.length, (i) {
            final done = i < step || status == 'delivered';
            final current = i == step && status != 'delivered';
            return Container(
              margin: const EdgeInsets.only(bottom: 4),
              padding: current ? const EdgeInsets.all(10) : const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: current ? BoxDecoration(color: const Color(0xFFFFFBEB), borderRadius: BorderRadius.circular(14),
                border: Border.all(color: const Color(0xFFF5C542))) : null,
              child: Row(children: [
                CircleAvatar(radius: current ? 22 : 16,
                  backgroundColor: done || current ? _primaryRed : Colors.grey.shade200,
                  child: Icon(done ? Icons.check : [Icons.receipt_long, Icons.groups, Icons.local_shipping, Icons.inventory_2, Icons.location_on, Icons.flag][i],
                    color: done || current ? Colors.white : Colors.grey, size: current ? 22 : 16)),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(timeline[i].$1, style: TextStyle(fontWeight: FontWeight.w900, color: current ? _primaryRed : Colors.black)),
                  Text(timeline[i].$2, style: const TextStyle(fontSize: 11, color: Colors.black54)),
                ])),
                if (current) Chip(label: const Text('الآن'), backgroundColor: _primaryRed,
                  labelStyle: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
              ]));
          }),
          const Divider(height: 26),
          Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            const Text('السواق والعمال', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
            Chip(label: Text('فريق من ${1 + workers.length} أشخاص')),
          ]),
          if (capName.isNotEmpty) ListTile(contentPadding: EdgeInsets.zero,
            leading: const CircleAvatar(radius: 27, backgroundColor: _primaryRed, child: Icon(Icons.person, color: Colors.white, size: 28)),
            title: Text(capName, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
            subtitle: Text('السواق${(move['captain_vehicle_plate']?.toString() ?? '').isNotEmpty ? ' · ${move['captain_vehicle_plate']}' : ''}'),
            trailing: capPhone.isEmpty ? null : CircleAvatar(backgroundColor: _primaryRed,
              child: IconButton(onPressed: () => call(capPhone), icon: const Icon(Icons.call, color: Colors.white))))
          else const ListTile(contentPadding: EdgeInsets.zero,
            leading: CircleAvatar(child: Icon(Icons.hourglass_top_rounded)),
            title: Text('جاري عرض الأوردر على سواق', style: TextStyle(fontWeight: FontWeight.bold))),
          if (workers.isNotEmpty) ...[
            const Text('العمال المساعدون', style: TextStyle(fontWeight: FontWeight.w900)),
            ...workers.map((w) => ListTile(contentPadding: EdgeInsets.zero,
              leading: CircleAvatar(backgroundColor: const Color(0xFFFFFBEB), child: const Icon(Icons.person, color: _amber)),
              title: Text(w['name'].toString(), style: const TextStyle(fontWeight: FontWeight.bold)),
              subtitle: Text(w['status'] == 'arrived' ? 'وصل مكان التحميل' : w['status'] == 'accepted' ? 'قبل المهمة' : 'مستني قبوله'),
              trailing: (w['phone']?.toString() ?? '').isEmpty ? null : IconButton(
                onPressed: () => call(w['phone'].toString()), icon: const Icon(Icons.call_outlined)))),
          ] else if (move['needs_workers'] == true)
            Text('مطلوب ${move['workers_count']} عمال تحميل وتنزيل — هيتبلغوا ${move['schedule_type'] == 'scheduled' ? 'قبل الموعد بساعة' : 'دلوقتي'}',
              style: const TextStyle(fontWeight: FontWeight.bold, color: _amber)),
          const Divider(height: 26),
          const Text('تفاصيل الوصول والمكان', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
          ListTile(contentPadding: EdgeInsets.zero,
            leading: const CircleAvatar(backgroundColor: _primaryRed, child: Icon(Icons.home, color: Colors.white)),
            title: const Text('الاستلام من', style: TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text(move['pickup_address'].toString())),
          ListTile(contentPadding: EdgeInsets.zero,
            leading: const CircleAvatar(backgroundColor: Color(0xFFF5C542), child: Icon(Icons.location_on, color: Colors.black)),
            title: const Text('التوصيل إلى', style: TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text(move['dropoff_address'].toString())),
          if ((move['items_description']?.toString() ?? '').isNotEmpty) ...[
            const Text('ملخص الأغراض', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900)),
            const SizedBox(height: 6),
            Container(width: double.infinity, padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: const Color(0xFFFFFBEB), borderRadius: BorderRadius.circular(12)),
              child: Text(move['items_description'].toString())),
          ],
          if (otp.isNotEmpty) Container(width: double.infinity, margin: const EdgeInsets.only(top: 12),
            padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: _darkSlate, borderRadius: BorderRadius.circular(12)),
            child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              const Text('رمز تأكيد التسليم:', style: TextStyle(color: Colors.white70)),
              Text(otp, style: const TextStyle(color: Color(0xFFF5C542), fontSize: 20, fontWeight: FontWeight.w900, letterSpacing: 4)),
            ])),
          const SizedBox(height: 14),
          Row(children: [
            if (capPhone.isNotEmpty) Expanded(child: ElevatedButton.icon(onPressed: () => call(capPhone),
              style: ElevatedButton.styleFrom(backgroundColor: _primaryRed, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(48)),
              icon: const Icon(Icons.call), label: const Text('اتصال بالسواق', style: TextStyle(fontWeight: FontWeight.bold)))),
            if (capPhone.isNotEmpty) const SizedBox(width: 10),
            if (status == 'pending' || status == 'captain_assigned') Expanded(child: OutlinedButton.icon(
              onPressed: () async {
                try { await widget.api.cancelCargoMove(id); await _loadCargoMoves(silent: true); }
                catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
              },
              style: OutlinedButton.styleFrom(foregroundColor: _primaryRed, minimumSize: const Size.fromHeight(48)),
              icon: const Icon(Icons.close), label: const Text('إلغاء الطلب', style: TextStyle(fontWeight: FontWeight.bold)))),
          ]),
          if (status == 'in_transit') Padding(padding: const EdgeInsets.only(top: 10), child: ElevatedButton.icon(
            onPressed: () async {
              try { await widget.api.confirmCargoMoveDelivery(id); await _loadCargoMoves(silent: true); }
              catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
            },
            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF059669), foregroundColor: Colors.white, minimumSize: const Size.fromHeight(48)),
            icon: const Icon(Icons.check_circle), label: const Text('تأكيد استلام الأغراض'))),
        ])),
      ]),
    );
  }
}
