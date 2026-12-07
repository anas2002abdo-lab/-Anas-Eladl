import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';

class PharmacyScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final String selectedZoneId;
  final String addressLandmark;
  final double? customerLat;
  final double? customerLng;
  final void Function(double lat, double lng)? onLocationUpdated;
  final Future<void> Function() onRefresh;

  const PharmacyScreen({
    super.key,
    required this.api,
    required this.bootstrap,
    this.selectedZoneId = 'zn_city_center',
    this.addressLandmark = '',
    this.customerLat,
    this.customerLng,
    this.onLocationUpdated,
    required this.onRefresh,
  });

  @override
  State<PharmacyScreen> createState() => _PharmacyScreenState();
}

class _PharmacyScreenState extends State<PharmacyScreen> {
  String _selectedPharmacyId = '';
  final TextEditingController _rxCtrl = TextEditingController();
  Uint8List? _rxPhotoBytes;
  String? _rxImageDataUrl;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _recoverLostPhoto();
  }

  Future<void> _recoverLostPhoto() async {
    final lost = await SafeCameraPicker.recoverLostImage(expectedTargetKey: 'pharmacy_rx');
    if (lost != null && mounted) {
      setState(() {
        _rxPhotoBytes = lost.bytes;
        _rxImageDataUrl = lost.dataUrl;
      });
    }
  }

  Future<void> _pickRxPhoto(ImageSource source) async {
    try {
      final result = await SafeCameraPicker.pickImage(
        source: source,
        targetKey: 'pharmacy_rx',
        maxWidth: 1000,
        maxHeight: 1000,
        imageQuality: 76,
      );
      if (result != null && mounted) {
        setState(() {
          _rxPhotoBytes = result.bytes;
          _rxImageDataUrl = result.dataUrl;
        });
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر فتح الكاميرا أو قراءة الصورة، تأكد من منح صلاحية الكاميرا وحاول مرة أخرى')),
        );
      }
    }
  }

  bool _isPharmacyOpen(Map? p) {
    if (p == null) return true;
    final raw = p.containsKey('is_open_now') ? p['is_open_now'] : p['is_open'];
    return raw == true || raw == 1 || raw == '1' || raw == 'true';
  }

  @override
  Widget build(BuildContext context) {
    final pharmacies = ((widget.bootstrap['merchants'] as List?) ?? [])
        .where((m) => m['merchant_type'] == 'pharmacy')
        .toList();
    if (_selectedPharmacyId.isEmpty && pharmacies.isNotEmpty) {
      _selectedPharmacyId = pharmacies.first['id'];
    }
    final selectedPharmacy = pharmacies.cast<Map?>().firstWhere(
          (p) => p?['id'] == _selectedPharmacyId,
          orElse: () => null,
        );
    final isSelectedClosed = selectedPharmacy != null && !_isPharmacyOpen(selectedPharmacy);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: const Color(0xFFF0FDFA),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xFF99F6E4)),
          ),
          child: const Text(
            'المنصة وسيط تقني فقط: تتم مراجعة الروشتة وصرف الدواء بواسطة صيدلي مرخص وفق قانون الصيدلة المصري.',
            style: TextStyle(fontSize: 12, color: Color(0xFF115E59)),
          ),
        ),
        const SizedBox(height: 16),
        DropdownButtonFormField<String>(
          value: pharmacies.any((p) => p['id'] == _selectedPharmacyId) ? _selectedPharmacyId : null,
          decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'اختر الصيدلية المعتمدة'),
          items: pharmacies
              .map((p) {
                final open = _isPharmacyOpen(p is Map ? p : null);
                final lic = (p['pharmacy_license_no'] ?? '').toString();
                return DropdownMenuItem<String>(
                  value: p['id'],
                  child: Text('${p['business_name_ar']}${lic.isNotEmpty ? ' ($lic)' : ''}${open ? '' : ' — مغلقة حاليًا'}'),
                );
              })
              .toList(),
          onChanged: (v) => setState(() => _selectedPharmacyId = v ?? ''),
        ),
        if (isSelectedClosed) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF1F2),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFFECDD3)),
            ),
            child: const Row(
              children: [
                Icon(Icons.lock_clock_rounded, size: 18, color: Color(0xFFBE123C)),
                SizedBox(width: 8),
                Expanded(
                  child: Text(
                    '⛔ هذه الصيدلية مغلقة حاليًا ولا تستقبل روشتات جديدة. يرجى اختيار صيدلية أخرى مفتوحة.',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF9F1239)),
                  ),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 14),
        Row(
          children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => _pickRxPhoto(ImageSource.camera),
                icon: const Icon(Icons.camera_alt_outlined),
                label: const Text('تصوير الروشتة'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => _pickRxPhoto(ImageSource.gallery),
                icon: const Icon(Icons.photo_library_outlined),
                label: const Text('من الاستوديو'),
              ),
            ),
          ],
        ),
        if (_rxPhotoBytes != null) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: Colors.teal.shade200),
            ),
            child: Row(
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: Image.memory(_rxPhotoBytes!, width: 72, height: 72, fit: BoxFit.cover),
                ),
                const SizedBox(width: 12),
                const Expanded(
                  child: Text(
                    'تم إرفاق صورة الروشتة بنجاح وجاهزة للإرسال للصيدلي',
                    style: TextStyle(color: Color(0xFF0F766E), fontSize: 12, fontWeight: FontWeight.bold),
                  ),
                ),
                IconButton(
                  onPressed: () => setState(() {
                    _rxPhotoBytes = null;
                    _rxImageDataUrl = null;
                  }),
                  icon: const Icon(Icons.delete_outline, color: Colors.red),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 14),
        TextField(
          controller: _rxCtrl,
          maxLines: 5,
          decoration: const InputDecoration(
            border: OutlineInputBorder(),
            labelText: 'اكتب اسم الدواء أو ملاحظات الصيدلي (اختياري مع الصورة)',
          ),
        ),
        const SizedBox(height: 16),
        ElevatedButton.icon(
          style: ElevatedButton.styleFrom(
            backgroundColor: isSelectedClosed ? const Color(0xFFCBD5E1) : const Color(0xFF0D9488),
            foregroundColor: isSelectedClosed ? const Color(0xFF475569) : Colors.white,
            minimumSize: const Size.fromHeight(48),
          ),
          onPressed: (_sending || isSelectedClosed) ? null : () => _submitRx(isSelectedClosed: isSelectedClosed),
          icon: Icon(isSelectedClosed ? Icons.lock_clock_rounded : Icons.local_pharmacy),
          label: Text(
            _sending
                ? 'جاري إرسال الروشتة...'
                : (isSelectedClosed ? 'الصيدلية مغلقة حاليًا' : 'إرسال الروشتة للصيدلي للمراجعة'),
          ),
        ),
      ],
    );
  }

  Future<void> _submitRx({bool isSelectedClosed = false}) async {
    if (isSelectedClosed) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: Color(0xFFBE123C),
          content: Text('⛔ هذه الصيدلية مغلقة حاليًا ولا تستقبل روشتات جديدة'),
        ),
      );
      return;
    }
    if (_selectedPharmacyId.isEmpty || (_rxCtrl.text.trim().isEmpty && _rxImageDataUrl == null)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اكتب تفاصيل الدواء أو أرفق صورة للروشتة أولًا')),
      );
      return;
    }
    setState(() => _sending = true);
    try {
      final note = _rxCtrl.text.trim().isNotEmpty
          ? (_rxImageDataUrl != null ? '${_rxCtrl.text.trim()} (مرفق صورة روشتة)' : _rxCtrl.text.trim())
          : 'روشتة طبية مرفقة بالصورة';
      final zones = (widget.bootstrap['zones'] as List?) ?? [];
      final zoneObj = zones.cast<Map<String, dynamic>?>().firstWhere(
            (z) => z?['id']?.toString() == widget.selectedZoneId,
            orElse: () => zones.isNotEmpty && zones.first is Map ? Map<String, dynamic>.from(zones.first as Map) : null,
          );
      final resolvedZoneId = zoneObj?['id']?.toString() ?? widget.selectedZoneId;
      final resolvedZoneName = zoneObj?['name_ar']?.toString() ?? 'وسط مدينة المنزلة';
      double? resolvedLat = widget.customerLat;
      double? resolvedLng = widget.customerLng;
      if ((resolvedLat == null || resolvedLng == null) && !Platform.environment.containsKey('FLUTTER_TEST')) {
        try {
          final enabled = await Geolocator.isLocationServiceEnabled();
          if (enabled) {
            var perm = await Geolocator.checkPermission();
            if (perm == LocationPermission.denied) {
              perm = await Geolocator.requestPermission();
            }
            if (perm == LocationPermission.whileInUse || perm == LocationPermission.always) {
              Position? pos;
              try {
                pos = await Geolocator.getCurrentPosition(
                  locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 6)),
                );
              } catch (_) {
                pos = await Geolocator.getLastKnownPosition();
              }
              if (pos != null) {
                resolvedLat = pos.latitude;
                resolvedLng = pos.longitude;
                widget.onLocationUpdated?.call(pos.latitude, pos.longitude);
              }
            }
          }
        } catch (_) {}
      }
      final res = await widget.api.createOrder({
        'merchant_id': _selectedPharmacyId,
        'zone_id': resolvedZoneId,
        'zone_name': resolvedZoneName,
        'address_landmark': widget.addressLandmark,
        if (resolvedLat != null) 'customer_lat': resolvedLat,
        if (resolvedLng != null) 'customer_lng': resolvedLng,
        if (resolvedLat != null && resolvedLng != null) 'gps_source': 'explicit',
        'order_channel': 'prescription',
        'free_order_text': note,
        'prescription_image_url': _rxImageDataUrl,
        'is_express': true,
        'subtotal': 0,
        'payment_method': 'cash',
      });
      _rxCtrl.clear();
      setState(() {
        _rxPhotoBytes = null;
        _rxImageDataUrl = null;
      });
      await widget.onRefresh();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('تم إرسال الروشتة #${res['order_number']} للصيدلي')),
        );
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }
}
