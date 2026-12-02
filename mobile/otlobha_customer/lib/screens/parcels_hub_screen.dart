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
  final Map<String, LatLng> _liveCaptainCoords = {};

  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSub;
  Timer? _reconnectTimer;
  Timer? _pollTimer;
  bool _disposed = false;

  @override
  void initState() {
    super.initState();
    _activeTab = widget.initialTab == 1 ? 1 : 0;
    _initData();
    _connectWs();
    _pollTimer = Timer.periodic(const Duration(seconds: 12), (_) {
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
    _reconnectTimer?.cancel();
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
    try {
      _wsChannel = IOWebSocketChannel.connect(widget.api.customerChannelWsUri(), headers: widget.api.wsHeaders);
      _wsSub = _wsChannel!.stream.listen(
        (raw) {
          try {
            final payload = jsonDecode(raw.toString()) as Map<String, dynamic>;
            final type = payload['type']?.toString() ?? '';
            if (type == 'cargo:location') {
              final id = payload['cargo_move_id']?.toString() ?? '';
              final lat = (payload['lat'] as num?)?.toDouble();
              final lng = (payload['lng'] as num?)?.toDouble();
              if (id.isNotEmpty && lat != null && lng != null && mounted) {
                setState(() => _liveCaptainCoords[id] = LatLng(lat, lng));
              }
            } else if (type.startsWith('cargo:')) {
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
    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(const Duration(seconds: 4), _connectWs);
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
      final picked = await _imagePicker.pickImage(
        source: source,
        maxWidth: 1280,
        maxHeight: 1280,
        imageQuality: 80,
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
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
        'items_description': _cargoItemsCtrl.text.trim(),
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

  void _openLiveDriverTrackingSheet(Map<String, dynamic> move) {
    final id = move['id']?.toString() ?? '';
    final pLat = (move['pickup_lat'] as num?)?.toDouble() ?? 31.1583;
    final pLng = (move['pickup_lng'] as num?)?.toDouble() ?? 31.9369;
    final dLat = (move['dropoff_lat'] as num?)?.toDouble();
    final dLng = (move['dropoff_lng'] as num?)?.toDouble();
    final liveCap = _liveCaptainCoords[id] ??
        ((move['captain_lat'] as num?) != null && (move['captain_lng'] as num?) != null
            ? LatLng((move['captain_lat'] as num).toDouble(), (move['captain_lng'] as num).toDouble())
            : null);

    final center = liveCap ?? LatLng(pLat, pLng);
    final markers = <Marker>[
      Marker(
        point: LatLng(pLat, pLng),
        width: 82,
        height: 32,
        child: _mapBadge('التحميل', const Color(0xFF059669)),
      ),
      if (dLat != null && dLng != null)
        Marker(
          point: LatLng(dLat, dLng),
          width: 82,
          height: 32,
          child: _mapBadge('الوصول', _primaryRed),
        ),
      if (liveCap != null)
        Marker(
          point: liveCap,
          width: 96,
          height: 36,
          child: _mapBadge('السائق الآن', _darkSlate, borderColor: const Color(0xFFF5A623)),
        ),
    ];

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('تتبع السائق · ${move['request_number']}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close)),
              ],
            ),
            Text(
              liveCap != null
                  ? 'موقع السائق المباشر ظاهر على الخريطة (${move['captain_name'] ?? 'السائق'})'
                  : 'بانتظار تحديث إشارة GPS من السائق — يظهر موقع التحميل والوصول أدناه',
              style: const TextStyle(fontSize: 12, color: Colors.black54),
            ),
            const SizedBox(height: 10),
            ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: SizedBox(
                height: 300,
                child: FlutterMap(
                  options: MapOptions(initialCenter: center, initialZoom: 13.8),
                  children: [
                    TileLayer(urlTemplate: _tileUrl, userAgentPackageName: 'com.otlobha.customer'),
                    if (dLat != null && dLng != null)
                      PolylineLayer(
                        polylines: [
                          Polyline(points: [LatLng(pLat, pLng), LatLng(dLat, dLng)], color: _primaryRed, strokeWidth: 3.5),
                        ],
                      ),
                    MarkerLayer(markers: markers),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 10),
          ],
        ),
      ),
    );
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

    final mapMarkers = <Marker>[
      Marker(
        point: _cargoPickupPoint,
        width: 84,
        height: 32,
        child: _mapBadge('التحميل', const Color(0xFF059669)),
      ),
      if (_cargoDropoffPoint != null)
        Marker(
          point: _cargoDropoffPoint!,
          width: 84,
          height: 32,
          child: _mapBadge('الوصول', _primaryRed),
        ),
    ];

    final est = _estimateData;
    final options = est?['options'] is Map ? Map<String, dynamic>.from(est!['options'] as Map) : null;
    final tricycleOpt = options?['tricycle'] is Map ? Map<String, dynamic>.from(options!['tricycle'] as Map) : null;
    final truckOpt = options?['quarter_truck'] is Map ? Map<String, dynamic>.from(options!['quarter_truck'] as Map) : null;
    final selectedBreakdown = est?['selected'] is Map ? Map<String, dynamic>.from(est!['selected'] as Map) : null;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Active Cargo Moves Live Tracking Section (if any)
        if (activeMoves.isNotEmpty) ...[
          const Row(
            children: [
              Icon(Icons.track_changes_rounded, color: _primaryRed, size: 19),
              SizedBox(width: 6),
              Text('طلبات النقل النشطة الآن (تتبع مباشر)', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
            ],
          ),
          const SizedBox(height: 8),
          ...activeMoves.map(_buildCargoTrackingCard),
          const SizedBox(height: 14),
        ],

        // 1. Vehicle Selection (ربع نقل | تروسيكل | ساعدني أختار)
        const Text('1. اختر نوع العربية', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: _vehicleChoiceCard(
                value: 'tricycle',
                title: 'تروسيكل',
                subtitle: 'أغراض متوسطة وكراتين',
                priceHint: tricycleOpt != null ? '${tricycleOpt['total_fare']} ج.م' : 'من 70 ج.م',
                icon: Icons.electric_rickshaw_rounded,
                accentColor: _amber,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _vehicleChoiceCard(
                value: 'quarter_truck',
                title: 'ربع نقل',
                subtitle: 'أثاث كبير ونقل عفش',
                priceHint: truckOpt != null ? '${truckOpt['total_fare']} ج.م' : 'من 170 ج.م',
                icon: Icons.local_shipping_rounded,
                accentColor: _primaryRed,
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        // Highlighted "ساعدني أختار" card
        InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () {
            setState(() => _vehicleChoice = 'help_me_choose');
            _refreshEstimate();
          },
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(
              color: _vehicleChoice == 'help_me_choose' ? const Color(0xFFEEF2FF) : Colors.white,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(
                color: _vehicleChoice == 'help_me_choose' ? const Color(0xFF4F46E5) : Colors.grey.shade300,
                width: _vehicleChoice == 'help_me_choose' ? 2 : 1,
              ),
            ),
            child: Row(
              children: [
                Container(
                  width: 42,
                  height: 42,
                  decoration: BoxDecoration(
                    color: const Color(0xFF4F46E5),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Icon(Icons.auto_awesome_rounded, color: Colors.white, size: 22),
                ),
                const SizedBox(width: 10),
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'ساعدني أختار (تروسيكل أم ربع نقل؟)',
                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5, color: Color(0xFF1E1B4B)),
                      ),
                      SizedBox(height: 2),
                      Text(
                        'مش متأكد أنهي عربية تناسب أغراضك؟ اكتب الأغراض وصوّرها وهنرشحلك الأنسب فورًا',
                        style: TextStyle(fontSize: 11.5, color: Colors.black54),
                      ),
                    ],
                  ),
                ),
                Radio<String>(
                  value: 'help_me_choose',
                  groupValue: _vehicleChoice,
                  activeColor: const Color(0xFF4F46E5),
                  onChanged: (v) {
                    if (v != null) {
                      setState(() => _vehicleChoice = v);
                      _refreshEstimate();
                    }
                  },
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 2. Pickup & Dropoff Locations + Map
        const Text('2. حدد مكان التحميل ومكان الوصول', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
        const SizedBox(height: 8),
        Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: ChoiceChip(
                        label: const Center(child: Text('تحديد مكان التحميل', style: TextStyle(fontSize: 11.5))),
                        selected: _cargoMapPickTarget == 'pickup',
                        onSelected: (_) => setState(() => _cargoMapPickTarget = 'pickup'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: ChoiceChip(
                        label: const Center(child: Text('تحديد مكان الوصول', style: TextStyle(fontSize: 11.5))),
                        selected: _cargoMapPickTarget == 'dropoff',
                        onSelected: (_) => setState(() => _cargoMapPickTarget = 'dropoff'),
                      ),
                    ),
                    IconButton(
                      onPressed: _locatingGps ? null : () => _detectGps(),
                      icon: Icon(Icons.my_location, color: _locatingGps ? Colors.grey : _teal),
                      tooltip: 'موقعي الحالي',
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: SizedBox(
                    height: 185,
                    child: Stack(
                      children: [
                        FlutterMap(
                          mapController: _cargoMapController,
                          options: MapOptions(
                            initialCenter: _cargoPickupPoint,
                            initialZoom: 13.5,
                            onTap: (_, latLng) async {
                              setState(() {
                                if (_cargoMapPickTarget == 'pickup') {
                                  _cargoPickupPoint = latLng;
                                  _cargoPickupCtrl.text =
                                      'التحميل (${latLng.latitude.toStringAsFixed(4)}, ${latLng.longitude.toStringAsFixed(4)})';
                                } else {
                                  _cargoDropoffPoint = latLng;
                                  _cargoDropoffCtrl.text =
                                      'الوصول (${latLng.latitude.toStringAsFixed(4)}, ${latLng.longitude.toStringAsFixed(4)})';
                                }
                              });
                              try {
                                final rev = await widget.api.reverseGeocodeRide(latLng.latitude, latLng.longitude);
                                final addr = rev['display_name']?.toString() ?? rev['address']?.toString() ?? '';
                                if (addr.isNotEmpty && mounted) {
                                  setState(() {
                                    if (_cargoMapPickTarget == 'pickup') {
                                      _cargoPickupCtrl.text = addr;
                                    } else {
                                      _cargoDropoffCtrl.text = addr;
                                    }
                                  });
                                }
                              } catch (_) {}
                              await _refreshEstimate();
                            },
                          ),
                          children: [
                            TileLayer(urlTemplate: _tileUrl, userAgentPackageName: 'com.otlobha.customer'),
                            if (_cargoDropoffPoint != null)
                              PolylineLayer(
                                polylines: [
                                  Polyline(
                                    points: [_cargoPickupPoint, _cargoDropoffPoint!],
                                    color: _primaryRed,
                                    strokeWidth: 3.5,
                                  ),
                                ],
                              ),
                            MarkerLayer(markers: mapMarkers),
                          ],
                        ),
                        Positioned(
                          left: 6,
                          bottom: 4,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                            decoration: BoxDecoration(
                              color: Colors.white.withOpacity(0.85),
                              borderRadius: BorderRadius.circular(5),
                            ),
                            child: Text(_attribution, style: const TextStyle(fontSize: 9)),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _cargoPickupCtrl,
                  onTap: () => setState(() => _cargoMapPickTarget = 'pickup'),
                  onChanged: (v) => _onCargoPlaceSearch(v, 'pickup'),
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    isDense: true,
                    labelText: 'مكان التحميل (من أين؟)',
                    prefixIcon: Icon(Icons.trip_origin, color: Color(0xFF059669), size: 18),
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _cargoDropoffCtrl,
                  onTap: () => setState(() => _cargoMapPickTarget = 'dropoff'),
                  onChanged: (v) => _onCargoPlaceSearch(v, 'dropoff'),
                  decoration: InputDecoration(
                    border: const OutlineInputBorder(),
                    isDense: true,
                    labelText: 'مكان الوصول (إلى أين؟)',
                    hintText: 'اكتب العنوان أو اضغط على الخريطة',
                    prefixIcon: const Icon(Icons.location_on, color: _primaryRed, size: 18),
                    suffixIcon: _searchingPlaces
                        ? const Padding(
                            padding: EdgeInsets.all(10),
                            child: SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
                          )
                        : null,
                  ),
                ),
                if (_placeSuggestions.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Container(
                    decoration: BoxDecoration(
                      border: Border.all(color: Colors.grey.shade300),
                      borderRadius: BorderRadius.circular(10),
                      color: Colors.white,
                    ),
                    child: Column(
                      children: _placeSuggestions.take(5).map((s) {
                        return ListTile(
                          dense: true,
                          leading: const Icon(Icons.place_outlined, size: 18, color: _primaryRed),
                          title: Text(
                            s['short_name']?.toString() ?? s['display_name']?.toString() ?? '',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                          ),
                          onTap: () => _selectPlaceSuggestion(s),
                        );
                      }).toList(),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 3. Items Description & Photos + AI "ساعدني أختار" Helper
        const Text('3. وصف الأغراض وإرفاق صورها', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
        const SizedBox(height: 8),
        Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                TextField(
                  controller: _cargoItemsCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    labelText: 'اوصف الأغراض اللي هتنقلها',
                    hintText: 'مثال: ثلاجة 14 قدم، غسالة أوتوماتيك، 5 كراتين ملابس، ترابيزة سفرة...',
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pickPhoto(ImageSource.gallery),
                        icon: const Icon(Icons.photo_library_outlined, size: 18),
                        label: const Text('إرفاق من الهاتف', style: TextStyle(fontSize: 12)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pickPhoto(ImageSource.camera),
                        icon: const Icon(Icons.camera_alt_outlined, size: 18),
                        label: const Text('تصوير بالكاميرا', style: TextStyle(fontSize: 12)),
                      ),
                    ),
                  ],
                ),
                if (_attachedPhotos.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 84,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: _attachedPhotos.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 8),
                      itemBuilder: (ctx, i) {
                        final photo = _attachedPhotos[i];
                        return Stack(
                          children: [
                            ClipRRect(
                              borderRadius: BorderRadius.circular(10),
                              child: Image.memory(photo.bytes, width: 84, height: 84, fit: BoxFit.cover),
                            ),
                            Positioned(
                              top: 2,
                              left: 2,
                              child: InkWell(
                                onTap: () => setState(() => _attachedPhotos.removeAt(i)),
                                child: Container(
                                  padding: const EdgeInsets.all(3),
                                  decoration: const BoxDecoration(color: Colors.black87, shape: BoxShape.circle),
                                  child: const Icon(Icons.close, color: Colors.white, size: 14),
                                ),
                              ),
                            ),
                          ],
                        );
                      },
                    ),
                  ),
                ],
                if (_vehicleChoice == 'help_me_choose') ...[
                  const SizedBox(height: 12),
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFF4F46E5),
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(44),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    onPressed: _analyzingVehicle ? null : _runAiVehicleRecommendation,
                    icon: _analyzingVehicle
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Icon(Icons.auto_awesome_rounded, size: 18),
                    label: Text(
                      _analyzingVehicle ? 'جاري تحليل الأغراض والصور...' : 'اقترح العربية المناسبة لأغراضي الآن',
                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                    ),
                  ),
                  if (_aiErrorText != null) ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFF7ED),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: const Color(0xFFFED7AA)),
                      ),
                      child: Text(_aiErrorText!, style: const TextStyle(fontSize: 11.5, color: Color(0xFF9A3412))),
                    ),
                  ],
                  if (_aiRecommendation != null) ...[
                    const SizedBox(height: 10),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFECFDF5),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFF10B981)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              const Icon(Icons.verified_rounded, color: Color(0xFF059669), size: 20),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'الترشيح الأنسب لك: ${_aiRecommendation!['recommended_vehicle_ar'] ?? ''}',
                                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: Color(0xFF065F46)),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            _aiRecommendation!['reason_ar']?.toString() ?? '',
                            style: const TextStyle(fontSize: 12, color: Colors.black87),
                          ),
                          if ((_aiRecommendation!['tips_ar']?.toString() ?? '').isNotEmpty) ...[
                            const SizedBox(height: 4),
                            Text(
                              'نصيحة: ${_aiRecommendation!['tips_ar']}',
                              style: const TextStyle(fontSize: 11.5, color: Color(0xFF047857)),
                            ),
                          ],
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 8,
                            children: [
                              ElevatedButton(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFF059669),
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                                ),
                                onPressed: () {
                                  final recVeh = _aiRecommendation!['recommended_vehicle']?.toString();
                                  final recWorkers = _aiRecommendation!['suggested_needs_workers'] == true;
                                  final recCount = (_aiRecommendation!['suggested_workers_count'] as num?)?.toInt() ?? 1;
                                  setState(() {
                                    if (recVeh == 'tricycle' || recVeh == 'quarter_truck') {
                                      _vehicleChoice = recVeh!;
                                    }
                                    if (recWorkers) {
                                      _needsWorkers = true;
                                      _workersCount = recCount.clamp(1, 4);
                                    }
                                  });
                                  _refreshEstimate();
                                },
                                child: Text('اعتماد ${_aiRecommendation!['recommended_vehicle_ar']}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 4. Workers & Timing (عمال التحميل + موعد النقل فوري أو لاحق)
        const Text('4. عمال التحميل وموعد النقل', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
        const SizedBox(height: 8),
        Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  activeColor: _primaryRed,
                  title: const Text('هل تحتاج عمال تحميل وتنزيل؟', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5)),
                  subtitle: Text(
                    _needsWorkers ? 'سيتم توفير عمال للمساعدة في التحميل والتنزيل' : 'النقل فقط (بدون عمال تحميل وتنزيل)',
                    style: const TextStyle(fontSize: 11.5),
                  ),
                  value: _needsWorkers,
                  onChanged: (v) {
                    setState(() => _needsWorkers = v);
                    _refreshEstimate();
                  },
                ),
                if (_needsWorkers) ...[
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('عدد العمال المطلوبين:', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                      Row(
                        children: [
                          IconButton(
                            onPressed: _workersCount > 1
                                ? () {
                                    setState(() => _workersCount--);
                                    _refreshEstimate();
                                  }
                                : null,
                            icon: const Icon(Icons.remove_circle_outline),
                          ),
                          Text('$_workersCount', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                          IconButton(
                            onPressed: _workersCount < 4
                                ? () {
                                    setState(() => _workersCount++);
                                    _refreshEstimate();
                                  }
                                : null,
                            icon: const Icon(Icons.add_circle_outline),
                          ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  TextField(
                    controller: _cargoFloorNotesCtrl,
                    decoration: const InputDecoration(
                      border: OutlineInputBorder(),
                      isDense: true,
                      labelText: 'ملاحظات الدور والسلالم (اختياري)',
                      hintText: 'مثال: الدور الثالث بدون أسانسير إلى الدور الأول',
                    ),
                  ),
                ],
                const Divider(height: 22),
                const Text('موعد النقل', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5)),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: ChoiceChip(
                        label: const Center(child: Text('فوري الآن', style: TextStyle(fontWeight: FontWeight.bold))),
                        selected: _scheduleType == 'immediate',
                        onSelected: (_) {
                          setState(() => _scheduleType = 'immediate');
                          _refreshEstimate();
                        },
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: ChoiceChip(
                        label: const Center(child: Text('موعد لاحق', style: TextStyle(fontWeight: FontWeight.bold))),
                        selected: _scheduleType == 'scheduled',
                        onSelected: (_) => _pickScheduledDateTime(),
                      ),
                    ),
                  ],
                ),
                if (_scheduleType == 'scheduled') ...[
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: _pickScheduledDateTime,
                    icon: const Icon(Icons.calendar_month_rounded, size: 18),
                    label: Text(
                      _scheduledDateTime != null
                          ? 'الموعد المختار: ${_formatDateTimeAr(_scheduledDateTime!)}'
                          : 'اضغط لاختيار التاريخ والوقت',
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // 5. Fare Breakdown Shown BEFORE Confirmation
        const Text('5. التكلفة التقديرية قبل التأكيد', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
        const SizedBox(height: 8),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: const Color(0xFFFFFBEB),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: const Color(0xFFF59E0B), width: 1.4),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('حساب تكلفة الرحلة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                  if (_estimating)
                    const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                  else
                    Text(
                      'المسافة ~${est?['distance_km'] ?? 3.5} كم',
                      style: const TextStyle(fontSize: 12, color: Colors.black54, fontWeight: FontWeight.bold),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              if (selectedBreakdown != null) ...[
                _priceRow('نوع العربية', '${selectedBreakdown['name_ar']}'),
                _priceRow('الأجرة الأساسية', '${selectedBreakdown['base_fare']} ج.م'),
                _priceRow('تكلفة المسافة', '${selectedBreakdown['distance_fare']} ج.م'),
                if (_needsWorkers)
                  _priceRow('عمال التحميل والتنزيل ($_workersCount عامل)', '${selectedBreakdown['workers_fare']} ج.م'),
                const Divider(height: 14),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('الإجمالي قبل التأكيد', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
                    Text(
                      '${selectedBreakdown['total_fare']} ج.م',
                      style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18, color: _primaryRed),
                    ),
                  ],
                ),
              ] else if (tricycleOpt != null && truckOpt != null) ...[
                const Text(
                  'مقارنة التكلفة التقديرية لمسارك (تروسيكل مقابل ربع نقل):',
                  style: TextStyle(fontSize: 12, color: Colors.black87),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
                        child: Column(
                          children: [
                            const Text('تروسيكل', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12.5)),
                            const SizedBox(height: 2),
                            Text('${tricycleOpt['total_fare']} ج.م', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: _amber)),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
                        child: Column(
                          children: [
                            const Text('ربع نقل', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12.5)),
                            const SizedBox(height: 2),
                            Text('${truckOpt['total_fare']} ج.م', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: _primaryRed)),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ],
              const SizedBox(height: 12),
              ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: _primaryRed,
                  foregroundColor: Colors.white,
                  minimumSize: const Size.fromHeight(48),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: _submittingCargo ? null : _showCargoConfirmSheet,
                icon: const Icon(Icons.local_shipping_rounded),
                label: const Text('مراجعة التكلفة وتأكيد طلب النقل', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
              ),
            ],
          ),
        ),

        // Past completed / cancelled cargo moves
        if (pastMoves.isNotEmpty) ...[
          const SizedBox(height: 16),
          const Text('سجل طلبات «انقل أشيائك» السابقة', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
          const SizedBox(height: 6),
          ...pastMoves.take(6).map((m) {
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: CircleAvatar(
                  backgroundColor: m['status'] == 'delivered' ? const Color(0xFFECFDF5) : const Color(0xFFFEF2F2),
                  child: Icon(
                    m['status'] == 'delivered' ? Icons.check_circle : Icons.cancel,
                    color: m['status'] == 'delivered' ? const Color(0xFF059669) : Colors.red,
                  ),
                ),
                title: Text('${m['request_number']} · ${m['vehicle_label_ar']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                subtitle: Text(
                  '${m['pickup_address']} ← ${m['dropoff_address']}\n${_cargoStatusAr(m['status'].toString())} · ${m['final_total'] ?? m['estimated_total']} ج.م',
                  style: const TextStyle(fontSize: 11.5),
                ),
                isThreeLine: true,
              ),
            );
          }),
        ],
        const SizedBox(height: 24),
      ],
    );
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
    final capName = move['captain_name']?.toString();
    final capPhone = move['captain_phone']?.toString() ?? '';
    final otp = move['delivery_otp']?.toString() ?? '';
    final total = move['final_total'] ?? move['estimated_total'];

    const steps = ['طلب جديد', 'تعيين سائق', 'في الطريق', 'تحميل', 'نقل', 'تسليم'];

    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      color: const Color(0xFFFFFBEB),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: _primaryRed, width: 1.4),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('${move['request_number']} · ${move['vehicle_label_ar']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                Text('$total ج.م', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: _primaryRed)),
              ],
            ),
            const SizedBox(height: 4),
            Text(_cargoStatusAr(status), style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12.5, color: _teal)),
            const SizedBox(height: 8),
            // Progress steps bar
            Row(
              children: List.generate(steps.length, (i) {
                final done = i <= step;
                return Expanded(
                  child: Column(
                    children: [
                      Container(
                        height: 5,
                        margin: const EdgeInsets.symmetric(horizontal: 2),
                        decoration: BoxDecoration(
                          color: done ? _primaryRed : Colors.grey.shade300,
                          borderRadius: BorderRadius.circular(4),
                        ),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        steps[i],
                        style: TextStyle(fontSize: 9, fontWeight: done ? FontWeight.bold : FontWeight.normal),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                );
              }),
            ),
            const SizedBox(height: 8),
            Text('من: ${move['pickup_address']}', style: const TextStyle(fontSize: 12)),
            Text('إلى: ${move['dropoff_address']}', style: const TextStyle(fontSize: 12)),
            if (move['needs_workers'] == true)
              Text('عمال تحميل وتنزيل: ${move['workers_count']} عامل', style: const TextStyle(fontSize: 11.5, color: Colors.black87)),
            if (capName != null && capName.isNotEmpty) ...[
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
                child: Row(
                  children: [
                    const CircleAvatar(backgroundColor: _darkSlate, child: Icon(Icons.person, color: Colors.white, size: 18)),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('السائق: $capName', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                          if ((move['captain_vehicle_plate']?.toString() ?? '').isNotEmpty)
                            Text('لوحة العربية: ${move['captain_vehicle_plate']}', style: const TextStyle(fontSize: 11.5, color: Colors.black54)),
                        ],
                      ),
                    ),
                    if (capPhone.isNotEmpty)
                      IconButton(
                        onPressed: () async {
                          final uri = Uri(scheme: 'tel', path: capPhone);
                          if (await canLaunchUrl(uri)) await launchUrl(uri);
                        },
                        icon: const Icon(Icons.call, color: Color(0xFF059669)),
                        tooltip: 'اتصال بالسائق',
                      ),
                  ],
                ),
              ),
            ],
            if (otp.isNotEmpty) ...[
              const SizedBox(height: 8),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                decoration: BoxDecoration(color: _darkSlate, borderRadius: BorderRadius.circular(10)),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('رمز تأكيد التسليم (أعطه للسائق عند الاستلام):', style: TextStyle(color: Colors.white70, fontSize: 11)),
                    Text(otp, style: const TextStyle(color: Color(0xFFF5A623), fontSize: 18, fontWeight: FontWeight.w900, letterSpacing: 4)),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                OutlinedButton.icon(
                  onPressed: () => _openLiveDriverTrackingSheet(move),
                  icon: const Icon(Icons.map_outlined, size: 16),
                  label: const Text('تتبع السائق على الخريطة', style: TextStyle(fontSize: 12)),
                ),
                if (status == 'in_transit' || status == 'loading' || status == 'driver_on_the_way' || status == 'captain_assigned')
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF059669), foregroundColor: Colors.white),
                    onPressed: () async {
                      try {
                        await widget.api.confirmCargoMoveDelivery(id);
                        await _loadCargoMoves(silent: true);
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(content: Text('تم تأكيد استلام الأغراض بنجاح!')),
                          );
                        }
                      } catch (e) {
                        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                      }
                    },
                    icon: const Icon(Icons.check_circle, size: 16),
                    label: const Text('تأكيد استلام الأغراض', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                  ),
                if (status == 'pending' || status == 'captain_assigned')
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
                    onPressed: () async {
                      try {
                        await widget.api.cancelCargoMove(id);
                        await _loadCargoMoves(silent: true);
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('تم إلغاء طلب النقل')));
                        }
                      } catch (e) {
                        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                      }
                    },
                    icon: const Icon(Icons.close, size: 15),
                    label: const Text('إلغاء الطلب', style: TextStyle(fontSize: 12)),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
