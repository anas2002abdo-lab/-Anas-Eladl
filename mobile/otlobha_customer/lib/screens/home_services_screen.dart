import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';

import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/service_voice.dart';
import 'home_service_chat_screen.dart';

/// قسم خدمات «اطلبها» (135 خدمة): بحث + أقسام + مربعات خدمات،
/// والخدمة بلا فني متاح لا تظهر أصلًا (السيرفر بيخفيها من الكتالوج).
/// ضغط الخدمة يفتح مقدميها مرتبين بالأقرب، والطلب بشرح نصي وريكورد وصور وموقع.
class HomeServicesScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String customerName;
  final String customerPhone;
  final String selectedZoneId;
  final String addressLandmark;
  final Future<void> Function() onRefresh;

  const HomeServicesScreen({
    super.key,
    required this.api,
    required this.customerName,
    required this.customerPhone,
    this.selectedZoneId = 'zn_city_center',
    this.addressLandmark = '',
    required this.onRefresh,
  });

  @override
  State<HomeServicesScreen> createState() => _HomeServicesScreenState();
}

class _HomeServicesScreenState extends State<HomeServicesScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final _searchCtrl = TextEditingController();
  Timer? _searchDebounce;

  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _sections = [];
  List<Map<String, dynamic>> _myRequests = [];
  String _selectedSectionId = 'all';
  double? _lat;
  double? _lng;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
    _loadData();
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _tabController.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  // ---------- تحميل البيانات والموقع ----------

  Future<Position?> _fetchGps({bool requestPermission = true}) async {
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) return null;
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied && requestPermission) {
        perm = await Geolocator.requestPermission();
      }
      if (perm != LocationPermission.whileInUse &&
          perm != LocationPermission.always) {
        return null;
      }
      try {
        return await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(
            accuracy: LocationAccuracy.high,
            timeLimit: Duration(seconds: 8),
          ),
        );
      } catch (_) {
        return await Geolocator.getLastKnownPosition();
      }
    } catch (_) {
      return null;
    }
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final pos = await _fetchGps();
    if (pos != null) {
      _lat = pos.latitude;
      _lng = pos.longitude;
    }
    try {
      final results = await Future.wait([
        widget.api.getHomeServicesCatalog(
          lat: _lat,
          lng: _lng,
          query:
              _searchCtrl.text.trim().isEmpty ? null : _searchCtrl.text.trim(),
        ),
        widget.api
            .getMyHomeServiceRequests()
            .catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _sections = results[0];
        _myRequests = results[1];
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  Future<void> _reloadCatalogOnly() async {
    try {
      final sections = await widget.api.getHomeServicesCatalog(
        lat: _lat,
        lng: _lng,
        query: _searchCtrl.text.trim().isEmpty ? null : _searchCtrl.text.trim(),
      );
      if (!mounted) return;
      setState(() => _sections = sections);
    } catch (_) {}
  }

  Future<void> _reloadRequestsOnly() async {
    try {
      final list = await widget.api.getMyHomeServiceRequests();
      if (!mounted) return;
      setState(() => _myRequests = list);
    } catch (_) {}
  }

  // ---------- أدوات عرض ----------

  IconData _serviceIcon(String key) {
    switch (key.trim().toLowerCase()) {
      case 'plumbing':
      case 'plumber':
      case 'water':
      case 'filter':
      case 'filters':
        return Icons.plumbing_rounded;
      case 'electrical':
      case 'electrical_services':
      case 'electrician':
      case 'lighting':
      case 'energy':
      case 'solar':
        return Icons.electrical_services_rounded;
      case 'ac':
      case 'ac_unit':
      case 'air_conditioning':
      case 'cooling':
        return Icons.ac_unit_rounded;
      case 'fridge':
      case 'refrigerator':
      case 'kitchen':
      case 'appliance':
      case 'appliances':
      case 'washing_machine':
      case 'oven':
        return Icons.kitchen_rounded;
      case 'carpentry':
      case 'carpenter':
      case 'furniture':
      case 'wood':
        return Icons.carpenter_rounded;
      case 'painting':
      case 'format_paint':
      case 'paint':
      case 'decor':
        return Icons.format_paint_rounded;
      case 'cleaning':
      case 'cleaning_services':
      case 'pest':
      case 'pest_control':
        return Icons.cleaning_services_rounded;
      case 'car':
      case 'cars':
      case 'auto':
      case 'mechanic':
        return Icons.directions_car_rounded;
      case 'motorcycle':
      case 'bike':
        return Icons.two_wheeler_rounded;
      case 'tuk_tuk':
      case 'tuktuk':
      case 'rickshaw':
        return Icons.electric_rickshaw_rounded;
      case 'electronics':
      case 'tv':
      case 'mobile':
      case 'phone':
      case 'computer':
      case 'laptop':
        return Icons.devices_rounded;
      case 'security':
      case 'camera':
      case 'cctv':
      case 'alarm':
        return Icons.security_rounded;
      case 'welding':
      case 'blacksmith':
      case 'metal':
      case 'aluminum':
      case 'aluminium':
        return Icons.precision_manufacturing_rounded;
      case 'glass':
      case 'doors':
      case 'windows':
      case 'door':
      case 'window':
        return Icons.door_front_door_rounded;
      case 'construction':
      case 'building':
      case 'tiles':
      case 'finishing':
      case 'cement':
        return Icons.construction_rounded;
      case 'agriculture':
      case 'garden':
      case 'gardening':
      case 'irrigation':
      case 'plants':
        return Icons.yard_rounded;
      case 'tailor':
      case 'sewing':
        return Icons.content_cut_rounded;
      case 'barber':
      case 'salon':
        return Icons.face_retouching_natural_rounded;
      case 'lock':
      case 'locksmith':
      case 'key':
        return Icons.key_rounded;
      case 'satellite':
      case 'dish':
      case 'internet':
      case 'network':
        return Icons.satellite_alt_rounded;
      case 'heater':
      case 'water_heater':
        return Icons.water_drop_rounded;
      case 'elevator':
      case 'lift':
        return Icons.elevator_rounded;
      default:
        return Icons.handyman_rounded;
    }
  }

  String _resolveMediaUrl(String raw) {
    final s = raw.trim();
    if (s.isEmpty || s.startsWith('data:')) return s;
    if (s.startsWith('http://') || s.startsWith('https://')) return s;
    final base =
        OtlobhaCustomerApi.normalizeBaseUrl(OtlobhaCustomerApi.baseUrl);
    return '$base${s.startsWith('/') ? s : '/$s'}';
  }

  String _formatDistance(dynamic raw) {
    final km = (raw as num?)?.toDouble();
    if (km == null) return '';
    if (km < 1) return '${(km * 1000).round()} م';
    return '${km.toStringAsFixed(1)} كم';
  }

  List<Map<String, dynamic>> _servicesOf(Map<String, dynamic> section) {
    return (section['services'] as List?)
            ?.whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList() ??
        [];
  }

  Map<String, dynamic> _statusBadge(String status) {
    switch (status) {
      case 'pending':
      case 'pending_provider':
        return {
          'label': 'بانتظار قبول الفني',
          'color': const Color(0xFFD97706)
        };
      case 'assigned':
        return {'label': 'تم إسناد فني', 'color': const Color(0xFF0284C7)};
      case 'accepted':
        return {'label': 'وافق الفني', 'color': const Color(0xFF4F46E5)};
      case 'on_the_way':
        return {'label': 'الفني في الطريق', 'color': const Color(0xFF7C3AED)};
      case 'in_progress':
        return {'label': 'جاري التنفيذ', 'color': const Color(0xFF0D9488)};
      case 'completed':
        return {'label': 'تمت الخدمة', 'color': const Color(0xFF16A34A)};
      case 'cancelled':
        return {'label': 'ملغي', 'color': kOtlobhaRed};
      case 'rejected':
        return {'label': 'رفض الفني', 'color': kOtlobhaRed};
      case 'expired':
        return {'label': 'انتهت مهلة القبول', 'color': Colors.blueGrey};
      default:
        return {'label': status, 'color': Colors.blueGrey};
    }
  }

  void _openPhotoViewer(List<String> photos, int start) {
    final ctrl = PageController(initialPage: start);
    showDialog(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.black,
        insetPadding: EdgeInsets.zero,
        child: Stack(
          children: [
            PageView.builder(
              controller: ctrl,
              itemCount: photos.length,
              itemBuilder: (_, i) => InteractiveViewer(
                child: Center(
                  child: Image.network(_resolveMediaUrl(photos[i]),
                      fit: BoxFit.contain),
                ),
              ),
            ),
            Positioned(
              top: 36,
              left: 12,
              child: IconButton(
                onPressed: () => Navigator.pop(ctx),
                icon: const Icon(Icons.close, color: Colors.white, size: 30),
              ),
            ),
          ],
        ),
      ),
    );
  }

  // ---------- مقدمو الخدمة ----------

  Future<void> _openProvidersSheet(
    Map<String, dynamic> service,
    Map<String, dynamic> section,
  ) async {
    final serviceId = (service['id'] ?? '').toString();
    Future<List<Map<String, dynamic>>> fetch() =>
        widget.api.getHomeServiceProviders(
          serviceId: serviceId,
          lat: _lat,
          lng: _lng,
        );
    var future = fetch();

    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) => DraggableScrollableSheet(
          expand: false,
          initialChildSize: 0.82,
          maxChildSize: 0.95,
          builder: (_, ctrl) => Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 16, 18, 8),
                child: Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          colors: [kOtlobhaRed, kOtlobhaYellow],
                        ),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Icon(
                        _serviceIcon((service['icon_key'] ?? '').toString()),
                        color: Colors.white,
                        size: 26,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            (service['name_ar'] ?? '').toString(),
                            style: const TextStyle(
                                fontSize: 17, fontWeight: FontWeight.w900),
                          ),
                          Text(
                            '${section['name_ar'] ?? ''} · الفنيون مرتبون بالأقرب إليك',
                            style: TextStyle(
                                fontSize: 12, color: Colors.grey.shade600),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: FutureBuilder<List<Map<String, dynamic>>>(
                  future: future,
                  builder: (_, snap) {
                    if (snap.connectionState == ConnectionState.waiting) {
                      return const Center(child: CircularProgressIndicator());
                    }
                    if (snap.hasError) {
                      return Center(
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                snap.error
                                    .toString()
                                    .replaceFirst('Exception: ', ''),
                                textAlign: TextAlign.center,
                              ),
                              const SizedBox(height: 10),
                              ElevatedButton(
                                onPressed: () =>
                                    setSheetState(() => future = fetch()),
                                child: const Text('إعادة المحاولة'),
                              ),
                            ],
                          ),
                        ),
                      );
                    }
                    final providers = snap.data ?? [];
                    if (providers.isEmpty) {
                      return const Center(
                        child: Padding(
                          padding: EdgeInsets.all(24),
                          child: Text(
                            'لا يوجد فني متاح لهذه الخدمة حاليًا، جرّب بعد شوية.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontWeight: FontWeight.w700),
                          ),
                        ),
                      );
                    }
                    return ListView.builder(
                      controller: ctrl,
                      padding: const EdgeInsets.fromLTRB(14, 6, 14, 18),
                      itemCount: providers.length,
                      itemBuilder: (_, i) => _buildProviderCard(
                        providers[i],
                        onOrder: () async {
                          Navigator.pop(ctx);
                          if (!mounted) return;
                          await _openBookingSheet(
                            service: service,
                            section: section,
                            provider: providers[i],
                          );
                        },
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildProviderCard(
    Map<String, dynamic> p, {
    required VoidCallback onOrder,
  }) {
    final name =
        (p['display_name_ar'] ?? p['name_ar'] ?? p['name'] ?? '').toString();
    final avatar =
        _resolveMediaUrl((p['avatar'] ?? p['avatar_url'] ?? '').toString());
    final rating = p['rating'] ?? p['rating_avg'];
    final distance = _formatDistance(p['distance_km']);
    final mode = (p['provider_mode'] ?? '').toString();
    final warrantyDays = (p['warranty_days'] as num?)?.toInt() ?? 0;
    final portfolio = ((p['portfolio'] ?? p['portfolio_photos']) as List?)
            ?.map((e) {
              if (e is Map) {
                return (e['url'] ?? e['image_url'] ?? e['photo_url'] ?? '')
                    .toString();
              }
              return e.toString();
            })
            .where((e) => e.trim().isNotEmpty)
            .toList() ??
        [];

    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(
                  radius: 26,
                  backgroundColor: kOtlobhaRed.withValues(alpha: 0.1),
                  backgroundImage:
                      avatar.isNotEmpty ? NetworkImage(avatar) : null,
                  child: avatar.isEmpty
                      ? const Icon(Icons.engineering_rounded,
                          color: kOtlobhaRed, size: 28)
                      : null,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name,
                          style: const TextStyle(
                              fontWeight: FontWeight.w800, fontSize: 15)),
                      if (distance.isNotEmpty)
                        Text('على بعد $distance منك',
                            style: TextStyle(
                                fontSize: 12, color: Colors.grey.shade600)),
                    ],
                  ),
                ),
                if (rating != null)
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFF7E0),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.star_rounded,
                            color: kOtlobhaYellow, size: 17),
                        const SizedBox(width: 3),
                        Text('$rating',
                            style:
                                const TextStyle(fontWeight: FontWeight.bold)),
                      ],
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (mode == 'mobile')
                  _infoChip(Icons.directions_bike_rounded,
                      'فني متنقل — ييجي لحد عندك'),
                if (mode == 'fixed')
                  _infoChip(Icons.storefront_rounded, 'ثابت — في محله'),
                if (warrantyDays > 0)
                  _infoChip(
                      Icons.verified_user_rounded, 'ضمان $warrantyDays يوم'),
                if (p['completed_jobs_count'] != null)
                  _infoChip(Icons.check_circle_outline,
                      '${p['completed_jobs_count']} خدمة مكتملة'),
                if (p['inspection_fee'] != null)
                  _infoChip(Icons.payments_outlined,
                      'المعاينة: ${p['inspection_fee']} ج.م'),
              ],
            ),
            if (portfolio.isNotEmpty) ...[
              const SizedBox(height: 10),
              SizedBox(
                height: 84,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: portfolio.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 8),
                  itemBuilder: (_, idx) => GestureDetector(
                    onTap: () => _openPhotoViewer(portfolio, idx),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: Image.network(
                        _resolveMediaUrl(portfolio[idx]),
                        width: 104,
                        height: 84,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => Container(
                          width: 104,
                          color: Colors.grey.shade200,
                          child: const Icon(Icons.broken_image_outlined),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                onPressed: onOrder,
                icon: const Icon(Icons.handyman_rounded, size: 19),
                label: const Text('اطلب هذا الفني'),
                style: ElevatedButton.styleFrom(
                  backgroundColor: kOtlobhaRed,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14)),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _infoChip(IconData icon, String text) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFBEB),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: kOtlobhaYellow.withValues(alpha: 0.6)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 15, color: kOtlobhaRed),
          const SizedBox(width: 5),
          Text(text,
              style:
                  const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }

  // ---------- طلب الخدمة ----------

  Future<void> _openBookingSheet({
    required Map<String, dynamic> service,
    required Map<String, dynamic> section,
    required Map<String, dynamic> provider,
  }) async {
    final descCtrl = TextEditingController();
    final problemAddressCtrl = TextEditingController();
    final List<String> photoDataUrls = [];
    String? voiceDataUrl;
    bool showVoiceBar = false;
    bool atCurrentLocation = true;
    double? gpsLat = _lat;
    double? gpsLng = _lng;
    bool gpsLoading = false;
    String? gpsError;
    bool submitting = false;

    final providerName = (provider['display_name_ar'] ??
            provider['name_ar'] ??
            provider['name'] ??
            '')
        .toString();

    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          Future<void> pickPhoto(ImageSource src) async {
            if (photoDataUrls.length >= 4) return;
            final picked = await SafeCameraPicker.pickImage(
              source: src,
              maxWidth: 1200,
              imageQuality: 78,
            );
            if (picked == null) return;
            final ext = picked.filePath.toLowerCase().endsWith('.png')
                ? 'image/png'
                : 'image/jpeg';
            setSheetState(() => photoDataUrls
                .add('data:$ext;base64,${base64Encode(picked.bytes)}'));
          }

          Future<void> captureGps() async {
            setSheetState(() {
              gpsLoading = true;
              gpsError = null;
            });
            final pos = await _fetchGps();
            if (!ctx.mounted) return;
            setSheetState(() {
              gpsLoading = false;
              if (pos != null) {
                gpsLat = pos.latitude;
                gpsLng = pos.longitude;
                _lat = pos.latitude;
                _lng = pos.longitude;
              } else {
                gpsError =
                    'تعذر تحديد موقعك الحالي، فعّل GPS واسمح بالموقع أو اختر «لا» واكتب مكان المشكلة.';
              }
            });
          }

          return Padding(
            padding: EdgeInsets.only(
              left: 16,
              right: 16,
              top: 16,
              bottom: MediaQuery.of(ctx).viewInsets.bottom + 18,
            ),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${service['name_ar'] ?? ''} — مع $providerName',
                    style: const TextStyle(
                        fontSize: 16, fontWeight: FontWeight.w900),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'اشرح المشكلة وسيحدد الفني السعر، ومفيش تحرك قبل موافقتك عليه.',
                    style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: TextField(
                          controller: descCtrl,
                          maxLines: 3,
                          decoration: const InputDecoration(
                            labelText: 'اشرح المشكلة',
                            hintText: 'مثال: تسريب مياه تحت حوض المطبخ…',
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Column(
                        children: [
                          CircleAvatar(
                            radius: 26,
                            backgroundColor:
                                showVoiceBar ? kOtlobhaYellow : kOtlobhaRed,
                            child: IconButton(
                              tooltip: 'شرح بالصوت',
                              onPressed: () =>
                                  setSheetState(() => showVoiceBar = true),
                              icon: const Icon(Icons.mic_rounded,
                                  color: Colors.white),
                            ),
                          ),
                          const SizedBox(height: 3),
                          const Text('ريكورد',
                              style: TextStyle(
                                  fontSize: 11, fontWeight: FontWeight.w700)),
                        ],
                      ),
                    ],
                  ),
                  if (showVoiceBar) ...[
                    const SizedBox(height: 10),
                    VoiceRecorderBar(
                      autoStart: voiceDataUrl == null,
                      onChanged: (v) => setSheetState(() => voiceDataUrl = v),
                    ),
                  ],
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      OutlinedButton.icon(
                        onPressed: photoDataUrls.length >= 4
                            ? null
                            : () => pickPhoto(ImageSource.gallery),
                        icon:
                            const Icon(Icons.photo_library_outlined, size: 18),
                        label: Text('صور المشكلة (${photoDataUrls.length}/4)'),
                      ),
                      const SizedBox(width: 8),
                      OutlinedButton.icon(
                        onPressed: photoDataUrls.length >= 4
                            ? null
                            : () => pickPhoto(ImageSource.camera),
                        icon: const Icon(Icons.camera_alt_outlined, size: 18),
                        label: const Text('تصوير'),
                      ),
                    ],
                  ),
                  if (photoDataUrls.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    SizedBox(
                      height: 76,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        itemCount: photoDataUrls.length,
                        separatorBuilder: (_, __) => const SizedBox(width: 8),
                        itemBuilder: (_, idx) => Stack(
                          children: [
                            ClipRRect(
                              borderRadius: BorderRadius.circular(12),
                              child: Image.memory(
                                base64Decode(photoDataUrls[idx].substring(
                                    photoDataUrls[idx].indexOf(',') + 1)),
                                width: 76,
                                height: 76,
                                fit: BoxFit.cover,
                              ),
                            ),
                            Positioned(
                              top: 2,
                              left: 2,
                              child: GestureDetector(
                                onTap: () => setSheetState(
                                    () => photoDataUrls.removeAt(idx)),
                                child: Container(
                                  padding: const EdgeInsets.all(3),
                                  decoration: const BoxDecoration(
                                    color: Colors.black54,
                                    shape: BoxShape.circle,
                                  ),
                                  child: const Icon(Icons.close,
                                      color: Colors.white, size: 15),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  const Text(
                    'هل الخدمة في مكانك الحالي؟',
                    style: TextStyle(fontSize: 14, fontWeight: FontWeight.w900),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: ChoiceChip(
                          label: const Center(child: Text('نعم، مكاني الحالي')),
                          selected: atCurrentLocation,
                          selectedColor: kOtlobhaRed,
                          labelStyle: TextStyle(
                            color: atCurrentLocation
                                ? Colors.white
                                : Colors.black87,
                            fontWeight: FontWeight.w800,
                          ),
                          onSelected: (_) {
                            setSheetState(() => atCurrentLocation = true);
                            if (gpsLat == null || gpsLng == null) captureGps();
                          },
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: ChoiceChip(
                          label: const Center(child: Text('لا، مكان تاني')),
                          selected: !atCurrentLocation,
                          selectedColor: kOtlobhaRed,
                          labelStyle: TextStyle(
                            color: !atCurrentLocation
                                ? Colors.white
                                : Colors.black87,
                            fontWeight: FontWeight.w800,
                          ),
                          onSelected: (_) =>
                              setSheetState(() => atCurrentLocation = false),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  if (atCurrentLocation) ...[
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFFBEB),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                            color: kOtlobhaYellow.withValues(alpha: 0.6)),
                      ),
                      child: gpsLoading
                          ? const Row(
                              children: [
                                SizedBox(
                                  width: 18,
                                  height: 18,
                                  child:
                                      CircularProgressIndicator(strokeWidth: 2),
                                ),
                                SizedBox(width: 10),
                                Text('جاري تحديد موقعك الحالي (GPS)…'),
                              ],
                            )
                          : gpsLat != null && gpsLng != null
                              ? Row(
                                  children: [
                                    const Icon(Icons.my_location_rounded,
                                        color: kOtlobhaRed, size: 19),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        'هنبعت للفني موقعك الحالي (${gpsLat!.toStringAsFixed(5)}, ${gpsLng!.toStringAsFixed(5)})',
                                        style: const TextStyle(
                                            fontSize: 12,
                                            fontWeight: FontWeight.w700),
                                      ),
                                    ),
                                    TextButton(
                                      onPressed: captureGps,
                                      child: const Text('تحديث'),
                                    ),
                                  ],
                                )
                              : Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      gpsError ?? 'لسه ما حددناش موقعك الحالي.',
                                      style: const TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700),
                                    ),
                                    const SizedBox(height: 6),
                                    OutlinedButton.icon(
                                      onPressed: captureGps,
                                      icon: const Icon(
                                          Icons.my_location_rounded,
                                          size: 17),
                                      label: const Text('حدد موقعي الحالي'),
                                    ),
                                  ],
                                ),
                    ),
                  ] else
                    TextField(
                      controller: problemAddressCtrl,
                      maxLines: 2,
                      decoration: const InputDecoration(
                        labelText: 'مكان المشكلة بالظبط',
                        hintText: 'الحي / الشارع / علامة مميزة / رقم البيت…',
                        border: OutlineInputBorder(),
                      ),
                    ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      icon: submitting
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                  strokeWidth: 2, color: Colors.white),
                            )
                          : const Icon(Icons.send_rounded),
                      label: Text(
                          submitting ? 'جاري إرسال الطلب…' : 'اطلب الخدمة'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: kOtlobhaRed,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: submitting
                          ? null
                          : () async {
                              final description = descCtrl.text.trim();
                              if (description.length < 3 &&
                                  voiceDataUrl == null) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                      content: Text(
                                          'اشرح المشكلة كتابة أو سجّل ريكورد صوتي')),
                                );
                                return;
                              }
                              if (atCurrentLocation &&
                                  (gpsLat == null || gpsLng == null)) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                      content: Text(
                                          'حدد موقعك الحالي الأول، أو اختر «لا» واكتب مكان المشكلة')),
                                );
                                return;
                              }
                              if (!atCurrentLocation &&
                                  problemAddressCtrl.text.trim().length < 4) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                      content:
                                          Text('اكتب مكان المشكلة بالظبط')),
                                );
                                return;
                              }
                              setSheetState(() => submitting = true);
                              try {
                                await widget.api.createHomeServiceRequest({
                                  'service_id': service['id'],
                                  'provider_id':
                                      provider['id'] ?? provider['provider_id'],
                                  if (service['category_id'] != null)
                                    'category_id': service['category_id'],
                                  if (section['id'] != null)
                                    'section_id': section['id'],
                                  'description': description,
                                  'photos': photoDataUrls,
                                  if (voiceDataUrl != null)
                                    'voice_data_url': voiceDataUrl,
                                  'location_type':
                                      atCurrentLocation ? 'current' : 'custom',
                                  'address': atCurrentLocation
                                      ? (widget.addressLandmark.trim().isEmpty
                                          ? 'موقع العميل الحالي'
                                          : widget.addressLandmark.trim())
                                      : problemAddressCtrl.text.trim(),
                                  'problem_address': atCurrentLocation
                                      ? ''
                                      : problemAddressCtrl.text.trim(),
                                  if (atCurrentLocation && gpsLat != null)
                                    'lat': gpsLat,
                                  if (atCurrentLocation && gpsLng != null)
                                    'lng': gpsLng,
                                  'customer_name': widget.customerName,
                                  'customer_phone': widget.customerPhone,
                                  'zone_id': widget.selectedZoneId,
                                });
                                if (!ctx.mounted) return;
                                Navigator.pop(ctx);
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                      content: Text(
                                          'تم إرسال طلب الخدمة! تابع السعر والمحادثة من تبويب «طلباتي»')),
                                );
                                _tabController.animateTo(1);
                                await _reloadRequestsOnly();
                              } catch (e) {
                                setSheetState(() => submitting = false);
                                if (!context.mounted) return;
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                      content: Text(e
                                          .toString()
                                          .replaceFirst('Exception: ', ''))),
                                );
                              }
                            },
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
    descCtrl.dispose();
    problemAddressCtrl.dispose();
  }

  // ---------- تأكيد وتقييم ----------

  Future<void> _openConfirmAndRateDialog(Map<String, dynamic> req) async {
    int rating = 5;
    final reviewCtrl = TextEditingController();
    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Text('تأكيد إتمام الخدمة وتقييم الفني'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(5, (i) {
                  final star = i + 1;
                  return IconButton(
                    icon: Icon(
                      star <= rating
                          ? Icons.star_rounded
                          : Icons.star_border_rounded,
                      color: kOtlobhaYellow,
                      size: 32,
                    ),
                    onPressed: () => setDlg(() => rating = star),
                  );
                }),
              ),
              TextField(
                controller: reviewCtrl,
                maxLines: 2,
                decoration: const InputDecoration(
                  labelText: 'رأيك في الخدمة (اختياري)',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('إلغاء')),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: kOtlobhaRed,
                foregroundColor: Colors.white,
              ),
              onPressed: () async {
                Navigator.pop(ctx);
                try {
                  await widget.api.confirmHomeServiceComplete(
                    req['id'].toString(),
                    rating: rating,
                    review: reviewCtrl.text.trim(),
                  );
                  if (!mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                        content: Text('تم تأكيد إتمام الخدمة وحفظ تقييمك')),
                  );
                  await _reloadRequestsOnly();
                } catch (e) {
                  if (!mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                        content:
                            Text(e.toString().replaceFirst('Exception: ', ''))),
                  );
                }
              },
              child: const Text('تأكيد وإرسال'),
            ),
          ],
        ),
      ),
    );
    reviewCtrl.dispose();
  }

  // ---------- البناء ----------

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Container(
          color: Colors.white,
          child: TabBar(
            controller: _tabController,
            labelColor: kOtlobhaRed,
            unselectedLabelColor: Colors.grey.shade600,
            indicatorColor: kOtlobhaYellow,
            indicatorWeight: 3,
            tabs: [
              const Tab(
                  icon: Icon(Icons.handyman_rounded, size: 18),
                  text: 'اطلبها خدمات'),
              Tab(
                  icon: const Icon(Icons.assignment_outlined, size: 18),
                  text: 'طلباتي (${_myRequests.length})'),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(20),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(_error!, textAlign: TextAlign.center),
                            const SizedBox(height: 10),
                            ElevatedButton(
                                onPressed: _loadData,
                                child: const Text('إعادة المحاولة')),
                          ],
                        ),
                      ),
                    )
                  : TabBarView(
                      controller: _tabController,
                      children: [
                        _buildExploreTab(),
                        _buildMyRequestsTab(),
                      ],
                    ),
        ),
      ],
    );
  }

  Widget _buildExploreTab() {
    final visibleSections = _selectedSectionId == 'all'
        ? _sections
        : _sections
            .where((s) => s['id'].toString() == _selectedSectionId)
            .toList();
    final hasAnyService = visibleSections.any((s) => _servicesOf(s).isNotEmpty);

    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                colors: [kOtlobhaRed, Color(0xFFD84315), kOtlobhaYellow],
                begin: Alignment.topRight,
                end: Alignment.bottomLeft,
              ),
              borderRadius: BorderRadius.circular(18),
            ),
            child: const Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'اطلبها خدمات',
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 19,
                      fontWeight: FontWeight.w900),
                ),
                SizedBox(height: 4),
                Text(
                  'صنايعية وفنيون في المنزلة لكل شغل البيت والمحل والعربية — اختر الخدمة وشوف الأقرب ليك',
                  style: TextStyle(
                      color: Colors.white, fontSize: 12, height: 1.35),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _searchCtrl,
            decoration: InputDecoration(
              hintText: 'ابحث عن خدمة (سباكة، تكييف، كهربائي سيارات…)',
              prefixIcon: const Icon(Icons.search, color: kOtlobhaRed),
              suffixIcon: _searchCtrl.text.isEmpty
                  ? null
                  : IconButton(
                      icon: const Icon(Icons.clear),
                      onPressed: () {
                        _searchCtrl.clear();
                        setState(() {});
                        _reloadCatalogOnly();
                      },
                    ),
              filled: true,
              fillColor: Colors.white,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: BorderSide(color: Colors.grey.shade300),
              ),
              contentPadding:
                  const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            ),
            onChanged: (_) {
              setState(() {});
              _searchDebounce?.cancel();
              _searchDebounce = Timer(
                const Duration(milliseconds: 450),
                _reloadCatalogOnly,
              );
            },
            onSubmitted: (_) => _reloadCatalogOnly(),
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                _buildSectionChip('all', 'الكل', Icons.apps_rounded),
                ..._sections.map((section) => _buildSectionChip(
                      section['id'].toString(),
                      (section['name_ar'] ?? '').toString(),
                      _serviceIcon((section['icon_key'] ?? '').toString()),
                    )),
              ],
            ),
          ),
          const SizedBox(height: 8),
          if (!hasAnyService)
            Container(
              padding: const EdgeInsets.all(22),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: Colors.grey.shade200),
              ),
              child: Column(
                children: [
                  const Icon(Icons.engineering_outlined,
                      size: 44, color: Colors.grey),
                  const SizedBox(height: 8),
                  Text(
                    _searchCtrl.text.trim().isEmpty
                        ? 'لا توجد خدمات متاحة حاليًا'
                        : 'لا توجد خدمة متاحة مطابقة لبحثك',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'الخدمات بتظهر هنا أول ما يتوفر فني متاح لها. جرّب بعد شوية أو ابحث عن خدمة تانية.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                  ),
                ],
              ),
            )
          else
            ...visibleSections
                .where((s) => _servicesOf(s).isNotEmpty)
                .map(_buildSectionBlock),
        ],
      ),
    );
  }

  Widget _buildSectionChip(String id, String label, IconData icon) {
    final selected = _selectedSectionId == id;
    return Padding(
      padding: const EdgeInsets.only(left: 8),
      child: ChoiceChip(
        avatar:
            Icon(icon, size: 17, color: selected ? Colors.white : kOtlobhaRed),
        label: Text(label),
        selected: selected,
        selectedColor: kOtlobhaRed,
        backgroundColor: Colors.white,
        labelStyle: TextStyle(
          color: selected ? Colors.white : Colors.black87,
          fontWeight: FontWeight.w800,
          fontSize: 12,
        ),
        onSelected: (_) => setState(() => _selectedSectionId = id),
      ),
    );
  }

  Widget _buildSectionBlock(Map<String, dynamic> section) {
    final services = _servicesOf(section);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 14, bottom: 8),
          child: Row(
            children: [
              Icon(_serviceIcon((section['icon_key'] ?? '').toString()),
                  color: kOtlobhaRed, size: 20),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  (section['name_ar'] ?? '').toString(),
                  style: const TextStyle(
                      fontSize: 15, fontWeight: FontWeight.w900),
                ),
              ),
              Text('${services.length} خدمة',
                  style: TextStyle(fontSize: 11, color: Colors.grey.shade600)),
            ],
          ),
        ),
        GridView.builder(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          itemCount: services.length,
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 3,
            crossAxisSpacing: 10,
            mainAxisSpacing: 10,
            childAspectRatio: 0.8,
          ),
          itemBuilder: (_, i) => _buildServiceTile(services[i], section, i),
        ),
      ],
    );
  }

  Widget _buildServiceTile(
    Map<String, dynamic> service,
    Map<String, dynamic> section,
    int index,
  ) {
    final providersCount = (service['providers_count'] as num?)?.toInt() ?? 0;
    final nearest = _formatDistance(service['nearest_distance_km']);
    final warrantyAllowed = service['warranty_allowed'] == true;
    final redFirst = index.isEven;
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => _openProvidersSheet(service, section),
        child: Container(
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: Colors.grey.shade200),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Stack(
                clipBehavior: Clip.none,
                children: [
                  Container(
                    width: 54,
                    height: 54,
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        colors: redFirst
                            ? const [kOtlobhaRed, Color(0xFFD84315)]
                            : const [kOtlobhaYellow, Color(0xFFFFC94D)],
                        begin: Alignment.topRight,
                        end: Alignment.bottomLeft,
                      ),
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Icon(
                      _serviceIcon((service['icon_key'] ?? '').toString()),
                      color: redFirst ? Colors.white : kOtlobhaRed,
                      size: 30,
                    ),
                  ),
                  if (warrantyAllowed)
                    const Positioned(
                      top: -6,
                      left: -6,
                      child: CircleAvatar(
                        radius: 10,
                        backgroundColor: kOtlobhaYellow,
                        child: Icon(Icons.verified_user_rounded,
                            size: 12, color: kOtlobhaRed),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 7),
              Text(
                (service['name_ar'] ?? '').toString(),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: const TextStyle(
                    fontSize: 12, fontWeight: FontWeight.w800, height: 1.25),
              ),
              const SizedBox(height: 3),
              Text(
                nearest.isEmpty
                    ? '$providersCount فني متاح'
                    : '$providersCount فني · الأقرب $nearest',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 10, color: Colors.grey.shade600),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ---------- طلباتي ----------

  Widget _buildMyRequestsTab() {
    if (_myRequests.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.assignment_outlined,
                  size: 48, color: Colors.grey),
              const SizedBox(height: 10),
              const Text('لا توجد طلبات خدمات سابقة بعد',
                  style: TextStyle(fontWeight: FontWeight.bold)),
              const SizedBox(height: 10),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: kOtlobhaRed,
                  foregroundColor: Colors.white,
                ),
                onPressed: () => _tabController.animateTo(0),
                child: const Text('اطلب خدمة الآن'),
              ),
            ],
          ),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView.builder(
        padding: const EdgeInsets.all(14),
        itemCount: _myRequests.length,
        itemBuilder: (_, idx) {
          final r = _myRequests[idx];
          final st = (r['status'] ?? 'pending').toString();
          final badge = _statusBadge(st);
          final canCancel = ['pending', 'assigned', 'accepted'].contains(st);
          final canConfirm =
              ['accepted', 'on_the_way', 'in_progress'].contains(st) ||
                  (st == 'completed' && r['customer_rating'] == null);
          final priceStatus = (r['price_status'] ?? '').toString();
          final awaitingPriceDecision =
              priceStatus == 'pending_approval' || priceStatus == 'pending';
          final voiceSource = _resolveMediaUrl(
              (r['voice_url'] ?? r['voice_data_url'] ?? '').toString());
          final title =
              (r['service_name_ar'] ?? r['category_name_ar'] ?? '').toString();

          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            shape:
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${r['request_number'] ?? ''} · $title',
                          style: const TextStyle(
                              fontWeight: FontWeight.w800, fontSize: 14),
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color:
                              (badge['color'] as Color).withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                          badge['label'].toString(),
                          style: TextStyle(
                              color: badge['color'] as Color,
                              fontWeight: FontWeight.bold,
                              fontSize: 11),
                        ),
                      ),
                    ],
                  ),
                  if ((r['description'] ?? '')
                      .toString()
                      .trim()
                      .isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text((r['description'] ?? '').toString(),
                        style: const TextStyle(fontSize: 13)),
                  ],
                  if (voiceSource.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    VoicePlaybackButton(
                        source: voiceSource, label: 'شرحك الصوتي'),
                  ],
                  const SizedBox(height: 4),
                  Text(
                    'العنوان: ${r['problem_address'] ?? r['address'] ?? ''}'
                    '${(r['preferred_time'] ?? '').toString().isEmpty ? '' : ' · الموعد: ${r['preferred_time']}'}',
                    style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                  ),
                  if (r['provider_name'] != null) ...[
                    const SizedBox(height: 6),
                    Text(
                      'الفني: ${r['provider_name']}'
                      '${(r['provider_phone'] ?? '').toString().isEmpty ? '' : ' (${r['provider_phone']})'}',
                      style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.bold,
                          color: kOtlobhaRed),
                    ),
                  ],
                  if (r['quoted_price'] != null ||
                      r['final_price'] != null) ...[
                    const SizedBox(height: 4),
                    Text(
                      'التكلفة: ${r['final_price'] ?? r['quoted_price']} ج.م',
                      style: const TextStyle(
                          fontSize: 12, fontWeight: FontWeight.bold),
                    ),
                  ],
                  if (awaitingPriceDecision) ...[
                    const SizedBox(height: 8),
                    Text(
                      'الصنايعي حدد سعر الخدمة ${r['quoted_price'] ?? ''} ج.م — توافق؟',
                      style: const TextStyle(
                          fontWeight: FontWeight.w800, fontSize: 13),
                    ),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        Expanded(
                          child: ElevatedButton(
                            style: ElevatedButton.styleFrom(
                                backgroundColor: const Color(0xFF16A34A),
                                foregroundColor: Colors.white),
                            onPressed: () async {
                              try {
                                await widget.api.decideHomeServicePrice(
                                    r['id'].toString(),
                                    approve: true);
                                await _reloadRequestsOnly();
                              } catch (_) {}
                            },
                            child: const Text('موافق على السعر'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () async {
                              try {
                                await widget.api.decideHomeServicePrice(
                                    r['id'].toString(),
                                    approve: false);
                                await _reloadRequestsOnly();
                              } catch (_) {}
                            },
                            child: const Text('رفض السعر',
                                style: TextStyle(color: kOtlobhaRed)),
                          ),
                        ),
                      ],
                    ),
                  ],
                  if ((r['completion_otp'] ?? '').toString().isNotEmpty &&
                      st != 'completed' &&
                      st != 'cancelled') ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 6),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF3C7),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        'كود تأكيد انتهاء الخدمة للفني (OTP): ${r['completion_otp']}',
                        style: const TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 12,
                            color: Color(0xFF92400E)),
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: kOtlobhaRed,
                            foregroundColor: Colors.white,
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(12)),
                          ),
                          onPressed: () async {
                            await Navigator.push(
                              context,
                              MaterialPageRoute(
                                builder: (_) => HomeServiceChatScreen(
                                  api: widget.api,
                                  request: r,
                                ),
                              ),
                            );
                            await _reloadRequestsOnly();
                          },
                          icon: const Icon(Icons.chat_bubble_outline_rounded,
                              size: 18),
                          label: const Text('المحادثة مع الفني'),
                        ),
                      ),
                      if (canConfirm) ...[
                        const SizedBox(width: 8),
                        Expanded(
                          child: ElevatedButton(
                            style: ElevatedButton.styleFrom(
                                backgroundColor: const Color(0xFF16A34A),
                                foregroundColor: Colors.white),
                            onPressed: () => _openConfirmAndRateDialog(r),
                            child: Text(st == 'completed'
                                ? 'تقييم الفني'
                                : 'تأكيد إتمام الخدمة'),
                          ),
                        ),
                      ],
                      if (canCancel) ...[
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: () async {
                            try {
                              await widget.api
                                  .cancelHomeServiceRequest(r['id'].toString());
                              await _reloadRequestsOnly();
                            } catch (_) {}
                          },
                          child: const Text('إلغاء',
                              style: TextStyle(color: kOtlobhaRed)),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
