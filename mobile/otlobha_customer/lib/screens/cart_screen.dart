import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api_client.dart';
import '../core/cart_addons_helper.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/cached_catalog_image.dart';

class CartScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final Map<String, int> cart;
  final Map<String, Map<String, dynamic>> cartProductsCache;
  final String selectedMerchantId;
  final String selectedZoneId;
  final String customerName;
  final String customerPhone;
  final String addressLandmark;
  final double? customerLat;
  final double? customerLng;
  final void Function(double lat, double lng)? onLocationUpdated;
  final String orderChannel; // 'catalog' | 'free_text'
  final String couponCode;
  final double appliedDiscount;
  final void Function(Map<String, dynamic> product, int delta) onAddProduct;
  final void Function(String merchantId) onSelectMerchant;
  final void Function(String zoneId) onSelectZone;
  final void Function(String channel) onSelectChannel;
  final void Function(String code, double discount) onApplyCouponState;
  final VoidCallback onClearCart;
  final Future<void> Function() onOrderPlaced;
  final VoidCallback onBrowseHome;
  final bool isGuest;
  final VoidCallback? onRequireAuth;
  final bool rewardsEnabled;
  final String selectedRewardId;
  final void Function(String rewardId)? onSelectRewardId;
  final VoidCallback? onOpenRewards;
  final Map<String, dynamic>? prescriptionCart;
  final VoidCallback? onClearPrescription;

  const CartScreen({
    super.key,
    required this.api,
    required this.bootstrap,
    required this.cart,
    this.cartProductsCache = const {},
    required this.selectedMerchantId,
    required this.selectedZoneId,
    required this.customerName,
    required this.customerPhone,
    required this.addressLandmark,
    this.customerLat,
    this.customerLng,
    this.onLocationUpdated,
    required this.orderChannel,
    required this.couponCode,
    required this.appliedDiscount,
    required this.onAddProduct,
    required this.onSelectMerchant,
    required this.onSelectZone,
    required this.onSelectChannel,
    required this.onApplyCouponState,
    required this.onClearCart,
    required this.onOrderPlaced,
    required this.onBrowseHome,
    this.isGuest = false,
    this.onRequireAuth,
    this.rewardsEnabled = false,
    this.selectedRewardId = '',
    this.onSelectRewardId,
    this.onOpenRewards,
    this.prescriptionCart,
    this.onClearPrescription,
  });

  @override
  State<CartScreen> createState() => _CartScreenState();
}

class _CartScreenState extends State<CartScreen> {
  final TextEditingController _freeTextCtrl = TextEditingController();
  final TextEditingController _orderNotesCtrl = TextEditingController();
  late final TextEditingController _deliveryLandmarkCtrl = TextEditingController(text: widget.addressLandmark);
  late final TextEditingController _couponCtrl = TextEditingController(text: widget.couponCode);
  final ImagePicker _imagePicker = ImagePicker();
  bool _isExpress = false;
  bool _submitting = false;
  String _paymentMethod = 'cash'; // cash | instapay | vodafone_cash
  Map<String, dynamic> _paymentSettings = const {};
  String? _paymentProofDataUrl;
  Uint8List? _paymentProofBytes;
  Map<String, bool> _liveOpenStates = const {};
  double? _deliveryLat;
  double? _deliveryLng;
  bool _locatingGps = false;
  List<Map<String, dynamic>> _evaluatedRewards = const [];
  bool _loadingRewards = false;
  String _lastRewardsEvalSig = '';

  void _scheduleRewardsEvaluation({
    required double subtotal,
    required double deliveryFee,
    required List<String> merchantIds,
    required List<String> categoryIds,
    required List<String> productIds,
  }) {
    if (!widget.rewardsEnabled || widget.isGuest) return;
    final sig =
        '${subtotal.toStringAsFixed(2)}|${deliveryFee.toStringAsFixed(2)}|${merchantIds.join(',')}|${productIds.join(',')}|${widget.couponCode.trim()}|${widget.orderChannel}';
    if (sig == _lastRewardsEvalSig) return;
    _lastRewardsEvalSig = sig;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      setState(() => _loadingRewards = true);
      try {
        final res = await widget.api.evaluateCartRewards(
          subtotal: subtotal,
          deliveryFee: deliveryFee,
          merchantIds: merchantIds,
          categoryIds: categoryIds,
          productIds: productIds,
          couponCode: widget.couponCode,
        );
        if (!mounted) return;
        final list = ((res['rewards'] as List?) ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        setState(() {
          _evaluatedRewards = list;
          _loadingRewards = false;
        });
        if (widget.selectedRewardId.isNotEmpty &&
            !list.any((r) => '${r['id']}' == widget.selectedRewardId && r['eligible'] == true)) {
          widget.onSelectRewardId?.call('');
        } else if (widget.selectedRewardId.isEmpty) {
          final auto = list.where((r) => r['auto_apply'] == true && r['eligible'] == true).toList();
          if (auto.isNotEmpty) {
            widget.onSelectRewardId?.call('${auto.first['id']}');
          }
        }
      } catch (_) {
        if (mounted) {
          setState(() {
            _evaluatedRewards = const [];
            _loadingRewards = false;
          });
        }
      }
    });
  }

  @override
  void initState() {
    super.initState();
    _deliveryLat = widget.customerLat;
    _deliveryLng = widget.customerLng;
    final bootPay = widget.bootstrap['payment_settings'];
    if (bootPay is Map) {
      _paymentSettings = Map<String, dynamic>.from(bootPay);
    }
    if (!Platform.environment.containsKey('FLUTTER_TEST')) {
      _refreshPaymentSettings();
      _refreshLiveOpenStates();
      _trySilentGpsFetch();
    }
  }

  Future<void> _trySilentGpsFetch() async {
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) return;
      final perm = await Geolocator.checkPermission();
      if (perm != LocationPermission.whileInUse && perm != LocationPermission.always) return;
      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 6)),
      );
      if (!mounted) return;
      setState(() {
        _deliveryLat = pos.latitude;
        _deliveryLng = pos.longitude;
      });
      widget.onLocationUpdated?.call(pos.latitude, pos.longitude);
    } catch (_) {
      try {
        final last = await Geolocator.getLastKnownPosition();
        if (last != null && mounted && _deliveryLat == null) {
          setState(() {
            _deliveryLat = last.latitude;
            _deliveryLng = last.longitude;
          });
          widget.onLocationUpdated?.call(last.latitude, last.longitude);
        }
      } catch (_) {}
    }
  }

  Future<({double? lat, double? lng})> _detectDeliveryGps({bool showFeedback = false}) async {
    if (Platform.environment.containsKey('FLUTTER_TEST')) {
      return (lat: _deliveryLat, lng: _deliveryLng);
    }
    if (mounted) setState(() => _locatingGps = true);
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) {
        if (showFeedback && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('يرجى تفعيل خدمة الموقع (GPS) على الهاتف أولاً')),
          );
        }
        return (lat: _deliveryLat, lng: _deliveryLng);
      }
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) {
        perm = await Geolocator.requestPermission();
      }
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        if (showFeedback && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('لم يتم منح صلاحية الموقع لتحديد الإحداثيات')),
          );
        }
        return (lat: _deliveryLat, lng: _deliveryLng);
      }
      Position? pos;
      try {
        pos = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 7)),
        );
      } catch (_) {
        pos = await Geolocator.getLastKnownPosition();
      }
      if (pos != null) {
        if (mounted) {
          setState(() {
            _deliveryLat = pos!.latitude;
            _deliveryLng = pos.longitude;
          });
        }
        widget.onLocationUpdated?.call(pos.latitude, pos.longitude);
        if (showFeedback && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                'تم تحديد موقع التوصيل بدقة (${pos.latitude.toStringAsFixed(5)}, ${pos.longitude.toStringAsFixed(5)}) ✓',
              ),
            ),
          );
        }
        return (lat: pos.latitude, lng: pos.longitude);
      }
    } catch (_) {
      if (showFeedback && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر التقاط موقع GPS حاليًا')),
        );
      }
    } finally {
      if (mounted) setState(() => _locatingGps = false);
    }
    return (lat: _deliveryLat, lng: _deliveryLng);
  }

  Future<void> _refreshLiveOpenStates() async {
    try {
      final live = await widget.api.fetchMerchantOpenStates();
      if (!mounted || live.isEmpty) return;
      setState(() {
        _liveOpenStates = live;
      });
    } catch (_) {}
  }

  Future<void> _refreshPaymentSettings() async {
    try {
      final live = await widget.api.getPaymentSettings();
      if (!mounted) return;
      setState(() {
        _paymentSettings = live;
      });
    } catch (_) {
      // Fall back silently to bootstrap payment_settings
    }
  }

  @override
  void dispose() {
    _freeTextCtrl.dispose();
    _orderNotesCtrl.dispose();
    _deliveryLandmarkCtrl.dispose();
    _couponCtrl.dispose();
    super.dispose();
  }

  String _paymentMethodLabel(String method) {
    switch (method) {
      case 'instapay':
        return 'إنستا باي';
      case 'vodafone_cash':
        return 'فودافون كاش';
      default:
        return 'كاش عند الاستلام';
    }
  }

  Future<void> _copyText(String value, String label) async {
    final clean = value.trim();
    if (clean.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: clean));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('تم نسخ $label: $clean'),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  Future<void> _pickTransferReceipt(ImageSource source) async {
    try {
      final picked = await SafeCameraPicker.pickImage(
        source: source,
        maxWidth: 1200,
        imageQuality: 78,
      );
      if (picked == null) return;
      final bytes = picked.bytes;
      final dataUrl = 'data:image/jpeg;base64,${base64Encode(bytes)}';
      if (!mounted) return;
      setState(() {
        _paymentProofBytes = bytes;
        _paymentProofDataUrl = dataUrl;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('تم إرفاق صورة إيصال التحويل بنجاح'),
          duration: Duration(seconds: 2),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('تعذّر اختيار الصورة: $e')),
      );
    }
  }

  void _showReceiptSourceSheet() {
    showModalBottomSheet<void>(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'إضافة صورة إيصال التحويل',
                textAlign: TextAlign.center,
                style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15),
              ),
              const SizedBox(height: 12),
              ListTile(
                leading: const CircleAvatar(
                  backgroundColor: Color(0xFFFEF2F2),
                  child: Icon(Icons.photo_library_rounded, color: Color(0xFFA92224)),
                ),
                title: const Text('اختيار من معرض الصور', style: TextStyle(fontWeight: FontWeight.bold)),
                onTap: () {
                  Navigator.pop(ctx);
                  _pickTransferReceipt(ImageSource.gallery);
                },
              ),
              ListTile(
                leading: const CircleAvatar(
                  backgroundColor: Color(0xFFEEF2FF),
                  child: Icon(Icons.camera_alt_rounded, color: Color(0xFF4F46E5)),
                ),
                title: const Text('التقاط صورة بالكاميرا', style: TextStyle(fontWeight: FontWeight.bold)),
                onTap: () {
                  Navigator.pop(ctx);
                  _pickTransferReceipt(ImageSource.camera);
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  Uint8List? _tryDecodeDataUrl(String raw) {
    final trimmed = raw.trim();
    if (!trimmed.startsWith('data:image/')) return null;
    final comma = trimmed.indexOf(',');
    if (comma < 0 || comma + 1 >= trimmed.length) return null;
    try {
      return base64Decode(trimmed.substring(comma + 1).replaceAll(RegExp(r'\s+'), ''));
    } catch (_) {
      return null;
    }
  }

  Widget _buildQrPreview(String rawUrl) {
    final bytes = _tryDecodeDataUrl(rawUrl);
    if (bytes != null) {
      return Image.memory(
        bytes,
        width: 176,
        height: 176,
        fit: BoxFit.contain,
      );
    }
    return Image.network(
      rawUrl,
      width: 176,
      height: 176,
      fit: BoxFit.contain,
      errorBuilder: (_, __, ___) => const SizedBox(
        width: 176,
        height: 120,
        child: Center(
          child: Text(
            'تعذّر عرض صورة الباركود',
            style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
          ),
        ),
      ),
    );
  }

  Widget _buildTransferProofUploader(Color accentColor) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: accentColor.withOpacity(0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_paymentProofBytes != null) ...[
            ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: Image.memory(
                _paymentProofBytes!,
                height: 150,
                width: double.infinity,
                fit: BoxFit.cover,
              ),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _showReceiptSourceSheet,
                    icon: const Icon(Icons.photo_camera_rounded, size: 17),
                    label: const Text('تغيير صورة التحويل', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: accentColor,
                      side: BorderSide(color: accentColor),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton(
                  onPressed: () => setState(() {
                    _paymentProofBytes = null;
                    _paymentProofDataUrl = null;
                  }),
                  icon: const Icon(Icons.delete_outline_rounded, color: Colors.red),
                  tooltip: 'حذف الصورة',
                ),
              ],
            ),
          ] else ...[
            const Padding(
              padding: EdgeInsets.only(bottom: 8),
              child: Text(
                'إرفاق صورة التحويل إلزامي قبل إرسال الطلب حتى يتحقق التاجر من الدفع قبل التجهيز',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w800,
                  color: Color(0xFFBE123C),
                ),
              ),
            ),
            ElevatedButton.icon(
              onPressed: _showReceiptSourceSheet,
              icon: const Icon(Icons.add_photo_alternate_rounded, size: 20),
              label: const Text(
                'إضافة صورة التحويل (إلزامي)',
                style: TextStyle(fontWeight: FontWeight.w900, fontSize: 13),
              ),
              style: ElevatedButton.styleFrom(
                backgroundColor: accentColor,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(44),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(11)),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildActivePaymentDetails() {
    if (_paymentMethod == 'vodafone_cash') {
      final vfNumber = (_paymentSettings['vodafone_cash_number'] ?? '').toString().trim();
      final vfNote = (_paymentSettings['vodafone_cash_instructions_ar'] ?? '').toString().trim();
      return Container(
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: const Color(0xFFFEF2F2),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFFECACA)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Row(
              children: [
                Icon(Icons.phone_android_rounded, size: 18, color: Color(0xFFDC2626)),
                SizedBox(width: 6),
                Text(
                  'بيانات التحويل — فودافون كاش',
                  style: TextStyle(fontWeight: FontWeight.w900, fontSize: 13, color: Color(0xFF991B1B)),
                ),
              ],
            ),
            if (vfNote.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                vfNote,
                style: const TextStyle(fontSize: 11.5, color: Color(0xFF7F1D1D)),
              ),
            ],
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFFCA5A5)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'رقم التحويل (فودافون كاش):',
                          style: TextStyle(fontSize: 11, color: Color(0xFF64748B), fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 2),
                        SelectableText(
                          vfNumber.isNotEmpty ? vfNumber : 'لم يتم إضافة الرقم بعد من لوحة التحكم',
                          textDirection: TextDirection.ltr,
                          style: TextStyle(
                            fontSize: vfNumber.isNotEmpty ? 17 : 12,
                            fontWeight: FontWeight.w900,
                            letterSpacing: vfNumber.isNotEmpty ? 1.1 : 0,
                            color: vfNumber.isNotEmpty ? const Color(0xFF0F172A) : const Color(0xFF94A3B8),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (vfNumber.isNotEmpty)
                    ElevatedButton.icon(
                      onPressed: () => _copyText(vfNumber, 'رقم فودافون كاش'),
                      icon: const Icon(Icons.copy_rounded, size: 16),
                      label: const Text('نسخ', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFDC2626),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 10),
            _buildTransferProofUploader(const Color(0xFFDC2626)),
          ],
        ),
      );
    }

    if (_paymentMethod == 'instapay') {
      final ipQr = (_paymentSettings['instapay_qr_image_url'] ?? '').toString().trim();
      final ipLink = (_paymentSettings['instapay_link'] ?? '').toString().trim();
      final ipNote = (_paymentSettings['instapay_instructions_ar'] ?? '').toString().trim();
      return Container(
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: const Color(0xFFF5F3FF),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFDDD6FE)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Row(
              children: [
                Icon(Icons.qr_code_2_rounded, size: 19, color: Color(0xFF7C3AED)),
                SizedBox(width: 6),
                Text(
                  'بيانات التحويل — إنستا باي (InstaPay)',
                  style: TextStyle(fontWeight: FontWeight.w900, fontSize: 13, color: Color(0xFF5B21B6)),
                ),
              ],
            ),
            if (ipNote.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                ipNote,
                style: const TextStyle(fontSize: 11.5, color: Color(0xFF4C1D95)),
              ),
            ],
            const SizedBox(height: 10),
            Center(
              child: Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: const Color(0xFFC4B5FD)),
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x127C3AED),
                      blurRadius: 8,
                      offset: Offset(0, 3),
                    ),
                  ],
                ),
                child: ipQr.isNotEmpty
                    ? _buildQrPreview(ipQr)
                    : const SizedBox(
                        width: 170,
                        height: 120,
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(Icons.qr_code_2_rounded, size: 44, color: Color(0xFFA78BFA)),
                            SizedBox(height: 6),
                            Text(
                              'باركود إنستا باي غير مضاف بعد',
                              textAlign: TextAlign.center,
                              style: TextStyle(fontSize: 11, color: Color(0xFF64748B)),
                            ),
                          ],
                        ),
                      ),
              ),
            ),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFC4B5FD)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'رابط / عنوان إنستا باي:',
                          style: TextStyle(fontSize: 11, color: Color(0xFF64748B), fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 2),
                        SelectableText(
                          ipLink.isNotEmpty ? ipLink : 'لم يتم إضافة الرابط بعد من لوحة التحكم',
                          textDirection: TextDirection.ltr,
                          style: TextStyle(
                            fontSize: ipLink.isNotEmpty ? 13 : 11.5,
                            fontWeight: FontWeight.w800,
                            color: ipLink.isNotEmpty ? const Color(0xFF4C1D95) : const Color(0xFF94A3B8),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (ipLink.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    ElevatedButton.icon(
                      onPressed: () => _copyText(ipLink, 'رابط إنستا باي'),
                      icon: const Icon(Icons.copy_rounded, size: 16),
                      label: const Text('نسخ الرابط', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 11.5)),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFF7C3AED),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 10),
            _buildTransferProofUploader(const Color(0xFF7C3AED)),
          ],
        ),
      );
    }

    return const SizedBox.shrink();
  }

  @override
  void didUpdateWidget(covariant CartScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.couponCode != widget.couponCode && _couponCtrl.text != widget.couponCode) {
      _couponCtrl.text = widget.couponCode;
    }
    if (oldWidget.bootstrap['payment_settings'] != widget.bootstrap['payment_settings'] &&
        widget.bootstrap['payment_settings'] is Map) {
      _paymentSettings = Map<String, dynamic>.from(widget.bootstrap['payment_settings'] as Map);
    }
    if (_deliveryLat == null && widget.customerLat != null) {
      _deliveryLat = widget.customerLat;
    }
    if (_deliveryLng == null && widget.customerLng != null) {
      _deliveryLng = widget.customerLng;
    }
  }

  bool _isMerchantOpen(
    String merchantId,
    List merchants, {
    List<Map<String, dynamic>>? items,
  }) {
    if (merchantId.isNotEmpty && _liveOpenStates.containsKey(merchantId)) {
      return _liveOpenStates[merchantId]!;
    }
    for (final raw in merchants) {
      if (raw is Map && (raw['id'] ?? '').toString() == merchantId) {
        final v = raw.containsKey('is_open_now') ? raw['is_open_now'] : raw['is_open'];
        return v == true || v == 1 || v == '1' || v == 'true';
      }
    }
    if (items != null) {
      for (final item in items) {
        final p = item['product'];
        if (p is Map && p.containsKey('merchant_is_open')) {
          final v = p['merchant_is_open'];
          if (v == false || v == 0 || v == '0' || v == 'false') {
            return false;
          }
        }
      }
    }
    return true;
  }

  String _formatQty(double v) {
    final rounded = double.parse(v.toStringAsFixed(3));
    if (rounded == rounded.roundToDouble()) return rounded.toInt().toString();
    return rounded.toString().replaceFirst(RegExp(r'\.?0+$'), '');
  }

  Widget _cartItemThumb(dynamic rawUrl) {
    final resolved = OtlobhaCustomerApi.resolveMediaUrl(rawUrl);
    Widget fallback() => Container(
          width: 48,
          height: 48,
          decoration: BoxDecoration(
            color: const Color(0xFFF1F5F9),
            borderRadius: BorderRadius.circular(10),
          ),
          child: const Icon(Icons.shopping_bag_outlined, size: 22, color: Color(0xFF94A3B8)),
        );
    if (resolved.isEmpty) return fallback();
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: CachedCatalogImage(
        resolved,
        width: 48,
        height: 48,
        fit: BoxFit.cover,
        cacheWidth: 140,
        errorBuilder: (_, __, ___) => fallback(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final allProducts = (widget.bootstrap['products'] as List?) ?? [];
    final allMerchants = ((widget.bootstrap['merchants'] as List?) ?? []).toList();
    final merchants = allMerchants.where((m) => m['merchant_type'] != 'pharmacy').toList();
    final prescriptionCart = widget.prescriptionCart;
    final hasPrescription = prescriptionCart != null &&
        (prescriptionCart['merchant_id'] ?? '').toString().isNotEmpty;
    final zones = (widget.bootstrap['zones'] as List?) ?? [];

    final effectiveMerchantId = merchants.any((m) => m['id'] == widget.selectedMerchantId)
        ? widget.selectedMerchantId
        : (merchants.isNotEmpty ? merchants.first['id'] as String : '');

    final effectiveZoneId = zones.any((z) => z['id'] == widget.selectedZoneId)
        ? widget.selectedZoneId
        : (zones.isNotEmpty ? zones.first['id'] as String : 'zn_city_center');

    final selectedZone = zones.firstWhere((z) => z['id'] == effectiveZoneId, orElse: () => {'name_ar': 'وسط مدينة المنزلة', 'remote_area_fee': 0});

    final bootstrapProductById = <String, Map<String, dynamic>>{};
    for (final p in allProducts) {
      if (p is Map && p['id'] != null) {
        bootstrapProductById[p['id'].toString()] = Map<String, dynamic>.from(p);
      }
    }

    final cartItems = <Map<String, dynamic>>[];
    final merchantGroups = <String, Map<String, dynamic>>{};
    double subtotal = 0;
    for (final entry in widget.cart.entries) {
      final qty = entry.value;
      if (qty <= 0) continue;
      final basePid = baseProductIdFromCartKey(entry.key);
      final p = widget.cartProductsCache[entry.key] ??
          widget.cartProductsCache[basePid] ??
          bootstrapProductById[basePid];
      if (p == null) continue;
      final selectedAddons = extractSelectedAddons(p);
      final addonsTotal = computeAddonsTotal(selectedAddons);
      final baseUnit = ((p['effective_price'] ?? p['sale_price'] ?? p['base_price'] ?? 0) as num).toDouble();
      final unit = double.parse((baseUnit + addonsTotal).toStringAsFixed(2));
      final isWeighted = p['is_weighted'] == true || p['is_weighted'] == 1;
      final rawStep = (p['weight_step'] is num)
          ? (p['weight_step'] as num).toDouble()
          : (double.tryParse((p['weight_step'] ?? '').toString()) ?? 0.25);
      final weightStep = isWeighted ? (rawStep > 0 && rawStep <= 10 ? rawStep : 0.25) : 1.0;
      final weightUnit = (p['weight_unit'] ?? 'كجم').toString().trim().isNotEmpty
          ? (p['weight_unit'] ?? 'كجم').toString().trim()
          : 'كجم';
      final effectiveQty = isWeighted
          ? double.parse((qty * weightStep).toStringAsFixed(3))
          : qty.toDouble();
      final lineTotal = double.parse((unit * effectiveQty).toStringAsFixed(2));
      subtotal += lineTotal;
      final itemMap = {
        'cart_key': entry.key,
        'product': p,
        'selected_addons': selectedAddons,
        'addons_total': addonsTotal,
        'base_unit': baseUnit,
        'qty': qty,
        'effective_qty': effectiveQty,
        'is_weighted': isWeighted,
        'weight_step': weightStep,
        'weight_unit': weightUnit,
        'unit': unit,
        'line_total': lineTotal,
      };
      cartItems.add(itemMap);
      final mId = (p['merchant_id'] ?? effectiveMerchantId).toString();
      merchantGroups.putIfAbsent(mId, () => {
        'merchant_id': mId,
        'merchant_name': (p['merchant_name'] ?? 'متجر في اطلبها').toString(),
        'items': <Map<String, dynamic>>[],
        'subtotal': 0.0,
      });
      (merchantGroups[mId]!['items'] as List<Map<String, dynamic>>).add(itemMap);
      merchantGroups[mId]!['subtotal'] = (merchantGroups[mId]!['subtotal'] as double) + lineTotal;
    }

    final remoteFee = ((selectedZone['remote_area_fee'] ?? 0) as num).toDouble();
    final singleDelivery = 15 + remoteFee + (_isExpress ? 10 : 0);
    final distinctStoreCount = merchantGroups.length +
        (hasPrescription && !merchantGroups.containsKey('${prescriptionCart!['merchant_id']}') ? 1 : 0);
    final extraStoreCount =
        widget.orderChannel == 'catalog' && distinctStoreCount > 1 ? distinctStoreCount - 1 : 0;
    final deliveryEstimate = singleDelivery + extraStoreCount * 5.0;
    final effectiveSubtotal = widget.orderChannel == 'catalog' ? subtotal : 150.0;
    final evalMerchantIds = widget.orderChannel == 'catalog'
        ? merchantGroups.keys.toList()
        : (effectiveMerchantId.isNotEmpty ? [effectiveMerchantId] : <String>[]);
    final evalProductIds = widget.orderChannel == 'catalog'
        ? cartItems.map((c) => '${c['product']['id'] ?? ''}').where((s) => s.isNotEmpty).toList()
        : <String>[];
    final evalCategoryIds = widget.orderChannel == 'catalog'
        ? cartItems.map((c) => '${c['product']['category_id'] ?? ''}').where((s) => s.isNotEmpty).toSet().toList()
        : <String>[];
    _scheduleRewardsEvaluation(
      subtotal: effectiveSubtotal,
      deliveryFee: deliveryEstimate,
      merchantIds: evalMerchantIds,
      categoryIds: evalCategoryIds,
      productIds: evalProductIds,
    );
    Map<String, dynamic>? activeSelectedReward;
    if (widget.rewardsEnabled && widget.selectedRewardId.isNotEmpty) {
      for (final r in _evaluatedRewards) {
        if ('${r['id']}' == widget.selectedRewardId && r['eligible'] == true) {
          activeSelectedReward = r;
          break;
        }
      }
    }
    final rewardDiscount = (activeSelectedReward?['preview_discount'] is num)
        ? (activeSelectedReward!['preview_discount'] as num).toDouble()
        : 0.0;
    final rewardFreeDelivery = activeSelectedReward?['preview_free_delivery'] == true;
    final totalEstimate = (effectiveSubtotal + deliveryEstimate - widget.appliedDiscount - rewardDiscount)
        .clamp(0.0, 999999.0)
        .toDouble();
    final showCheckoutBar = widget.orderChannel != 'catalog' || cartItems.isNotEmpty || hasPrescription;
    final closedCatalogMerchants = merchantGroups.values
        .where((grp) => !_isMerchantOpen(
              '${grp['merchant_id']}',
              merchants,
              items: grp['items'] as List<Map<String, dynamic>>?,
            ))
        .toList();
    final freeTextStoreClosed = widget.orderChannel != 'catalog' &&
        effectiveMerchantId.isNotEmpty &&
        !_isMerchantOpen(effectiveMerchantId, merchants);
    final prescriptionClosed = hasPrescription &&
        !_isMerchantOpen('${prescriptionCart!['merchant_id']}', allMerchants);
    final hasClosedStore = (widget.orderChannel == 'catalog' &&
            (closedCatalogMerchants.isNotEmpty || prescriptionClosed)) ||
        freeTextStoreClosed;

    return Column(
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(14, 14, 14, 18),
            children: [
        Row(
          children: [
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('سلة المنتجات')),
                selected: widget.orderChannel == 'catalog',
                onSelected: (_) => widget.onSelectChannel('catalog'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('طلب نصي حر')),
                selected: widget.orderChannel != 'catalog',
                onSelected: (_) => widget.onSelectChannel('free_text'),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (widget.orderChannel != 'catalog' && merchants.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: effectiveMerchantId,
            decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'المتجر المستلم للطلب الحر'),
            items: merchants
                .map((m) {
                  final open = _isMerchantOpen('${m['id']}', merchants);
                  return DropdownMenuItem<String>(
                    value: m['id'] as String,
                    child: Text('${m['business_name_ar']}${open ? '' : ' — مغلق حاليًا'}'),
                  );
                })
                .toList(),
            onChanged: (v) {
              if (v != null) widget.onSelectMerchant(v);
            },
          ),
          if (freeTextStoreClosed) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                color: const Color(0xFFFFF1F2),
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: const Color(0xFFFECDD3)),
              ),
              child: const Row(
                children: [
                  Icon(Icons.lock_clock_rounded, size: 17, color: Color(0xFFBE123C)),
                  SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '⛔ هذا المتجر مغلق حاليًا ولا يستقبل طلبات جديدة حتى يفتح.',
                      style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: Color(0xFF9F1239)),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 10),
        ],
        if (zones.isNotEmpty)
          DropdownButtonFormField<String>(
            value: effectiveZoneId,
            isExpanded: true,
            isDense: true,
            itemHeight: null,
            menuMaxHeight: 380,
            decoration: InputDecoration(
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: Color(0xFFCBD5E1)),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: Color(0xFFA92224), width: 1.4),
              ),
              labelText: 'منطقة التوصيل',
              labelStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
              prefixIcon: const Icon(Icons.map_outlined, size: 18, color: Color(0xFFA92224)),
              contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              filled: true,
              fillColor: Colors.white,
            ),
            selectedItemBuilder: (context) => zones.map((z) {
              final fee = (z['remote_area_fee'] as num?)?.toDouble() ?? 0.0;
              final feeLabel = fee > 0 ? '+${fee.toStringAsFixed(0)} ج.م' : 'توصيل أساسي';
              return Align(
                alignment: Alignment.centerRight,
                child: Text(
                  '${z['name_ar']} ($feeLabel)',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: Color(0xFF0F172A)),
                ),
              );
            }).toList(),
            items: zones.map((z) {
              final fee = (z['remote_area_fee'] as num?)?.toDouble() ?? 0.0;
              final feeLabel = fee > 0 ? '+${fee.toStringAsFixed(0)} ج.م' : 'توصيل أساسي';
              return DropdownMenuItem<String>(
                value: z['id'] as String,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Expanded(
                        child: Text(
                          '${z['name_ar']}',
                          softWrap: true,
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF0F172A),
                            height: 1.35,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: fee > 0 ? const Color(0xFFFFF7ED) : const Color(0xFFECFDF5),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: fee > 0 ? const Color(0xFFFED7AA) : const Color(0xFFA7F3D0),
                          ),
                        ),
                        child: Text(
                          feeLabel,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                            color: fee > 0 ? const Color(0xFFC2410C) : const Color(0xFF047857),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              );
            }).toList(),
            onChanged: (v) {
              if (v != null) widget.onSelectZone(v);
            },
          ),
        const SizedBox(height: 12),
        if (widget.orderChannel == 'catalog') ...[
          if (hasPrescription) ...[
            Card(
              child: ListTile(
                leading: const CircleAvatar(
                  backgroundColor: Color(0xFFF0FDFA),
                  child: Icon(Icons.local_pharmacy_rounded, color: Color(0xFF0D9488)),
                ),
                title: Text(
                  'روشتة — ${prescriptionCart!['merchant_name'] ?? 'الصيدلية'}',
                  style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                ),
                subtitle: Text(
                  '${prescriptionCart['free_order_text'] ?? ''}\nالسعر تحدده الصيدلية وتوافق عليه قبل التجهيز. تقدر تضيف حاجة من محل تاني في نفس الطلب.',
                  style: const TextStyle(fontSize: 11.5),
                ),
                isThreeLine: true,
                trailing: IconButton(
                  onPressed: widget.onClearPrescription,
                  icon: const Icon(Icons.delete_outline, color: Colors.red),
                  tooltip: 'حذف الروشتة من السلة',
                ),
              ),
            ),
            const SizedBox(height: 10),
          ],
          if (cartItems.isEmpty && !hasPrescription)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  children: [
                    const Icon(Icons.shopping_cart_outlined, size: 42, color: Colors.grey),
                    const SizedBox(height: 8),
                    const Text('السلة فارغة حاليًا', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    ElevatedButton(
                      style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFEA580C), foregroundColor: Colors.white),
                      onPressed: widget.onBrowseHome,
                      child: const Text('تصفح المنتجات الآن'),
                    ),
                  ],
                ),
              ),
            )
          else if (cartItems.isNotEmpty)
            Card(
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 10, 14, 4),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('محتويات السلة (${cartItems.length})', style: const TextStyle(fontWeight: FontWeight.bold)),
                            if (distinctStoreCount > 1)
                              Text(
                                'تضم $distinctStoreCount متاجر / أقسام مختلفة',
                                style: const TextStyle(fontSize: 11, color: Color(0xFF0D9488), fontWeight: FontWeight.w600),
                              ),
                          ],
                        ),
                        TextButton(onPressed: widget.onClearCart, child: const Text('إفراغ السلة', style: TextStyle(color: Colors.red))),
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                  ...merchantGroups.values.expand((grp) {
                    final grpItems = grp['items'] as List<Map<String, dynamic>>;
                    final grpSubtotal = grp['subtotal'] as double;
                    final grpMerchantId = '${grp['merchant_id']}';
                    final grpClosed = !_isMerchantOpen(grpMerchantId, merchants, items: grpItems);
                    return [
                      Container(
                        width: double.infinity,
                        color: grpClosed ? const Color(0xFFFFF1F2) : const Color(0xFFF8FAFC),
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Expanded(
                              child: Row(
                                children: [
                                  Flexible(
                                    child: Text(
                                      '${grp['merchant_name']}',
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 12,
                                        color: grpClosed ? const Color(0xFF9F1239) : const Color(0xFF0F172A),
                                      ),
                                    ),
                                  ),
                                  if (grpClosed) ...[
                                    const SizedBox(width: 6),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFE11D48),
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                      child: const Text(
                                        'مغلق حاليًا',
                                        style: TextStyle(color: Colors.white, fontSize: 9.5, fontWeight: FontWeight.w900),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                            Text('${grpSubtotal.toStringAsFixed(0)} ج.م', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                          ],
                        ),
                      ),
                      ...grpItems.map((item) {
                        final cartKey = (item['cart_key'] ?? '').toString();
                        final p = item['product'] as Map<String, dynamic>;
                        final pWithKey = <String, dynamic>{...p, '_cart_key': cartKey};
                        final selectedAddons = (item['selected_addons'] as List<Map<String, dynamic>>?) ?? const [];
                        final addonsTotal = (item['addons_total'] as num?)?.toDouble() ?? 0.0;
                        final baseUnit = (item['base_unit'] as num?)?.toDouble() ?? 0.0;
                        final qty = item['qty'] as int;
                        final isWeighted = item['is_weighted'] == true;
                        final effectiveQty = (item['effective_qty'] as num).toDouble();
                        final weightStep = (item['weight_step'] as num).toDouble();
                        final weightUnit = (item['weight_unit'] ?? 'كجم').toString();
                        final unit = item['unit'] as double;
                        final unitStr = unit == unit.roundToDouble() ? unit.toInt().toString() : unit.toStringAsFixed(2);
                        return ListTile(
                          leading: _cartItemThumb(p['image_url']),
                          title: Text('${p['name_ar']}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                          subtitle: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                isWeighted
                                    ? '${p['category_name'] ?? ''} · $unitStr ج.م / $weightUnit (الزيادة ${_formatQty(weightStep)} $weightUnit)'
                                    : (addonsTotal > 0
                                        ? '${p['category_name'] ?? ''} · ${baseUnit.toStringAsFixed(0)} + ${addonsTotal.toStringAsFixed(0)} إضافات = $unitStr ج.م للقطعة'
                                        : '${p['category_name'] ?? ''} · $unitStr ج.م للقطعة'),
                              ),
                              if (selectedAddons.isNotEmpty) ...[
                                const SizedBox(height: 5),
                                Wrap(
                                  spacing: 4,
                                  runSpacing: 4,
                                  children: selectedAddons.map((a) {
                                    final label = (a['label'] ?? a['name_ar'] ?? '').toString();
                                    final ap = a['price'] is num ? (a['price'] as num).toDouble() : 0.0;
                                    return Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: ap > 0 ? const Color(0xFFFFFBEB) : const Color(0xFFECFDF5),
                                        borderRadius: BorderRadius.circular(6),
                                        border: Border.all(
                                          color: ap > 0 ? const Color(0xFFFDE68A) : const Color(0xFFA7F3D0),
                                        ),
                                      ),
                                      child: Text(
                                        '$label (${formatAddonPriceTag(ap)})',
                                        style: TextStyle(
                                          fontSize: 10,
                                          fontWeight: FontWeight.w800,
                                          color: ap > 0 ? const Color(0xFF92400E) : const Color(0xFF047857),
                                        ),
                                      ),
                                    );
                                  }).toList(),
                                ),
                              ],
                            ],
                          ),
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              IconButton(
                                onPressed: () => widget.onAddProduct(pWithKey, -1),
                                icon: const Icon(Icons.remove_circle_outline),
                              ),
                              Text(
                                isWeighted ? '${_formatQty(effectiveQty)} $weightUnit' : '$qty',
                                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12),
                              ),
                              IconButton(
                                onPressed: grpClosed
                                    ? null
                                    : () => widget.onAddProduct(pWithKey, 1),
                                icon: Icon(
                                  Icons.add_circle,
                                  color: grpClosed ? const Color(0xFFCBD5E1) : const Color(0xFFEA580C),
                                ),
                              ),
                            ],
                          ),
                        );
                      }),
                    ];
                  }),
                ],
              ),
            ),
          const SizedBox(height: 10),
          TextField(
            controller: _orderNotesCtrl,
            maxLines: 3,
            minLines: 2,
            decoration: InputDecoration(
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
              labelText: 'ملاحظات أو طلب إضافي مع المنتجات (اختياري)',
              hintText: 'مثال: أضف مع الطلب عيش بلدي أو أي ملاحظة للمتجر والطيار...',
              prefixIcon: const Icon(Icons.edit_note_rounded),
              filled: true,
              fillColor: Colors.white,
            ),
          ),
        ] else
          TextField(
            controller: _freeTextCtrl,
            maxLines: 4,
            decoration: const InputDecoration(
              border: OutlineInputBorder(),
              labelText: 'اكتب طلبك الحر',
              hintText: 'مثال: 2 كيلو طماطم + كيلو خيار + عيش بلدي...',
            ),
          ),
        const SizedBox(height: 10),
        SwitchListTile(
          value: _isExpress,
          onChanged: (v) => setState(() => _isExpress = v),
          title: const Text('توصيل مستعجل Express (+10 ج.م)', style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold)),
        ),
        Row(
          children: [
            Expanded(
              child: TextField(
                controller: _couponCtrl,
                decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'كود الخصم (مثال: MANZALA20)'),
              ),
            ),
            const SizedBox(width: 8),
            ElevatedButton(
              style: ElevatedButton.styleFrom(minimumSize: const Size(84, 54)),
              onPressed: () async {
                try {
                  final res = await widget.api.validateCoupon(_couponCtrl.text.trim(), effectiveSubtotal > 0 ? effectiveSubtotal : 150, 'stores');
                  widget.onApplyCouponState('${res['code']}', (res['discount_amount'] as num).toDouble());
                  if (mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('تم تطبيق كوبون ${res['code']} بخصم ${res['discount_amount']} ج.م')),
                    );
                  }
                } catch (e) {
                  widget.onApplyCouponState('', 0);
                  if (mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                  }
                }
              },
              child: const Text('تطبيق'),
            ),
          ],
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _deliveryLandmarkCtrl,
          maxLines: 2,
          minLines: 1,
          decoration: InputDecoration(
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
            labelText: 'اكتب مكان توصيلك أو علامة مميزة (اختياري)',
            hintText: 'مثال: شارع بورسعيد أمام مسجد الأنصار - الدور الثاني (اختياري)',
            prefixIcon: const Icon(Icons.place_outlined, color: Color(0xFFA92224)),
            filled: true,
            fillColor: Colors.white,
            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          ),
        ),
        const SizedBox(height: 10),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: _deliveryLat != null && _deliveryLng != null
                ? const Color(0xFFECFDF5)
                : const Color(0xFFFFFBEB),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: _deliveryLat != null && _deliveryLng != null
                  ? const Color(0xFF6EE7B7)
                  : const Color(0xFFFCD34D),
              width: 1.2,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: _deliveryLat != null && _deliveryLng != null
                          ? const Color(0xFF047857)
                          : const Color(0xFFD97706),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Icon(
                      _deliveryLat != null && _deliveryLng != null
                          ? Icons.gps_fixed_rounded
                          : Icons.my_location_rounded,
                      size: 20,
                      color: Colors.white,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _deliveryLat != null && _deliveryLng != null
                              ? 'تم التقاط موقعك بالـ GPS وسيصل الطلب إليه ✓'
                              : 'تحديد موقع التوصيل بالـ GPS',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w900,
                            color: _deliveryLat != null && _deliveryLng != null
                                ? const Color(0xFF065F46)
                                : const Color(0xFF92400E),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          _deliveryLat != null && _deliveryLng != null
                              ? 'الإحداثيات: ${_deliveryLat!.toStringAsFixed(5)}, ${_deliveryLng!.toStringAsFixed(5)}'
                              : 'اضغط بالأسفل لإرسال موقعك الحالي بدقة للطيار',
                          textDirection: TextDirection.ltr,
                          textAlign: TextAlign.right,
                          style: const TextStyle(fontSize: 11, color: Color(0xFF475569), fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: _deliveryLat != null && _deliveryLng != null
                      ? const Color(0xFF047857)
                      : const Color(0xFF0F766E),
                  foregroundColor: Colors.white,
                  minimumSize: const Size.fromHeight(40),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  elevation: 0,
                ),
                onPressed: _locatingGps ? null : () => _detectDeliveryGps(showFeedback: true),
                icon: _locatingGps
                    ? const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.my_location_rounded, size: 17),
                label: Text(
                  _locatingGps
                      ? 'جاري تحديد موقعك بالـ GPS...'
                      : (_deliveryLat != null && _deliveryLng != null
                          ? 'تحديث وإرسال موقعي الحالي (GPS)'
                          : 'إرسال موقعي الحالي بالـ GPS الآن'),
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.account_balance_wallet_rounded, size: 18, color: Color(0xFFA92224)),
                    SizedBox(width: 6),
                    Text(
                      'طريقة الدفع',
                      style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    for (final opt in [
                      if (_paymentSettings['cod_enabled'] != false)
                        ('cash', 'كاش', Icons.payments_rounded),
                      if (_paymentSettings['instapay_enabled'] != false)
                        ('instapay', 'إنستا باي', Icons.qr_code_2_rounded),
                      if (_paymentSettings['vodafone_cash_enabled'] != false)
                        ('vodafone_cash', 'فودافون كاش', Icons.phone_android_rounded),
                    ]) ...[
                      Expanded(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 3),
                          child: InkWell(
                            onTap: () => setState(() => _paymentMethod = opt.$1),
                            borderRadius: BorderRadius.circular(12),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
                              decoration: BoxDecoration(
                                color: _paymentMethod == opt.$1
                                    ? const Color(0xFFFEF2F2)
                                    : const Color(0xFFF8FAFC),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: _paymentMethod == opt.$1
                                      ? const Color(0xFFA92224)
                                      : const Color(0xFFE2E8F0),
                                  width: _paymentMethod == opt.$1 ? 1.8 : 1.0,
                                ),
                              ),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    opt.$3,
                                    size: 20,
                                    color: _paymentMethod == opt.$1
                                        ? const Color(0xFFA92224)
                                        : const Color(0xFF64748B),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    opt.$2,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    textAlign: TextAlign.center,
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      fontWeight: _paymentMethod == opt.$1 ? FontWeight.w900 : FontWeight.w700,
                                      color: _paymentMethod == opt.$1
                                          ? const Color(0xFFA92224)
                                          : const Color(0xFF334155),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
                _buildActivePaymentDetails(),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        if (widget.rewardsEnabled && !widget.isGuest) ...[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.confirmation_number_rounded, size: 18, color: Color(0xFFA92224)),
                      const SizedBox(width: 6),
                      const Text('مكافآتي', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 13.5)),
                      const Spacer(),
                      if (widget.onOpenRewards != null)
                        TextButton.icon(
                          onPressed: widget.onOpenRewards,
                          icon: const Icon(Icons.card_giftcard_rounded, size: 15, color: Color(0xFFA92224)),
                          label: const Text(
                            'افتحها من اطلبها',
                            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: Color(0xFFA92224)),
                          ),
                        ),
                    ],
                  ),
                  if (_loadingRewards)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 8),
                      child: Text('جارٍ فحص مكافآتك المتاحة لهذا الطلب...', style: TextStyle(fontSize: 11.5, color: Color(0xFF64748B))),
                    )
                  else if (_evaluatedRewards.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 4),
                      child: Text('لا توجد مكافآت متاحة لهذا الطلب حاليًا', style: TextStyle(fontSize: 11.5, color: Color(0xFF64748B))),
                    )
                  else
                    ..._evaluatedRewards.map((rw) {
                      final rid = '${rw['id'] ?? ''}';
                      final eligible = rw['eligible'] == true;
                      final picked = activeSelectedReward != null && '${activeSelectedReward['id']}' == rid;
                      final previewDisc = (rw['preview_discount'] is num) ? (rw['preview_discount'] as num).toDouble() : 0.0;
                      final giftItem = rw['preview_gift_item'] is Map
                          ? Map<String, dynamic>.from(rw['preview_gift_item'] as Map)
                          : null;
                      final subtitle = eligible
                          ? (rw['preview_free_delivery'] == true
                              ? 'توصيل مجاني (توفر ${previewDisc.toStringAsFixed(0)} ج.م)'
                              : giftItem != null
                                  ? 'هدية مجانية بسعر 0 ج.م: ${giftItem['name_ar'] ?? ''}'
                                  : '${rw['preview_upgrade_note'] ?? ''}'.isNotEmpty
                                      ? '${rw['preview_upgrade_note']}'
                                      : 'خصم فوري ${previewDisc.toStringAsFixed(0)} ج.م')
                          : '${rw['ineligible_reason'] ?? 'غير صالحة لهذا الطلب'}';
                      return Container(
                        margin: const EdgeInsets.only(top: 8),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: picked
                              ? const Color(0xFFFFF5F5)
                              : eligible
                                  ? const Color(0xFFF8FAFC)
                                  : const Color(0xFFF1F5F9),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: picked ? const Color(0xFFA92224) : const Color(0xFFE2E8F0),
                          ),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '${rw['reward_name_ar'] ?? ''}',
                                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    subtitle,
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: eligible ? const Color(0xFF047857) : const Color(0xFF64748B),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 8),
                            if (eligible)
                              ElevatedButton(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: picked ? const Color(0xFF0F172A) : const Color(0xFFA92224),
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                                  minimumSize: const Size(0, 32),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                                ),
                                onPressed: () => widget.onSelectRewardId?.call(picked ? '' : rid),
                                child: Text(picked ? 'إلغاء' : 'استخدام', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800)),
                              )
                            else
                              const Text('غير مؤهلة', style: TextStyle(fontSize: 10.5, color: Color(0xFF64748B), fontWeight: FontWeight.w700)),
                          ],
                        ),
                      );
                    }),
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
        ],
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(widget.orderChannel == 'catalog' ? 'إجمالي المنتجات' : 'تقدير الطلب الحر'),
                    Text('${effectiveSubtotal.toStringAsFixed(0)} ج.م'),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Text(
                        extraStoreCount > 0
                            ? 'رسوم التوصيل (+5 ج.م × $extraStoreCount متجر إضافي)'
                            : 'رسوم التوصيل التقديرية',
                      ),
                    ),
                    Text(
                      '${deliveryEstimate.toStringAsFixed(0)} ج.م',
                      style: rewardFreeDelivery
                          ? const TextStyle(decoration: TextDecoration.lineThrough, color: Colors.grey)
                          : null,
                    ),
                  ],
                ),
                if (widget.appliedDiscount > 0) ...[
                  const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('خصم الكوبون', style: TextStyle(color: Color(0xFF0D9488))),
                      Text('-${widget.appliedDiscount.toStringAsFixed(0)} ج.م', style: const TextStyle(color: Color(0xFF0D9488))),
                    ],
                  ),
                ],
                if (activeSelectedReward != null) ...[
                  const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Text(
                          '🎁 مكافأة: ${activeSelectedReward['reward_name_ar']}',
                          style: const TextStyle(color: Color(0xFF047857), fontWeight: FontWeight.w800),
                        ),
                      ),
                      Text(
                        rewardFreeDelivery
                            ? 'توصيل مجاني (-${rewardDiscount.toStringAsFixed(0)} ج.م)'
                            : rewardDiscount > 0
                                ? '-${rewardDiscount.toStringAsFixed(0)} ج.م'
                                : 'مطبقة ✓',
                        style: const TextStyle(color: Color(0xFF047857), fontWeight: FontWeight.w800),
                      ),
                    ],
                  ),
                ],
                const Divider(height: 18),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'الإجمالي المتوقع (${_paymentMethodLabel(_paymentMethod)})',
                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                    ),
                    Text('${totalEstimate.toStringAsFixed(0)} ج.م', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16, color: Color(0xFFEA580C))),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 8),
      ],
    ),
        ),
        if (showCheckoutBar)
          Builder(
            builder: (context) {
              final requiresTransferProof =
                  _paymentMethod == 'vodafone_cash' || _paymentMethod == 'instapay';
              final missingTransferProof = requiresTransferProof &&
                  (_paymentProofDataUrl == null || _paymentProofDataUrl!.trim().isEmpty);
              return Container(
                width: double.infinity,
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
                decoration: const BoxDecoration(
                  color: Colors.white,
                  border: Border(top: BorderSide(color: Color(0xFFE2E8F0))),
                  boxShadow: [
                    BoxShadow(
                      color: Color(0x140F172A),
                      blurRadius: 10,
                      offset: Offset(0, -3),
                    ),
                  ],
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (hasClosedStore)
                      Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFF1F2),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: const Color(0xFFFECDD3)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.lock_clock_rounded, size: 18, color: Color(0xFFBE123C)),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                widget.orderChannel == 'catalog'
                                    ? '⛔ سلتك تحتوي على منتجات من متجر مغلق حاليًا. أزل منتجات المتجر المغلق أولاً لإتمام الطلب.'
                                    : '⛔ المتجر المختار مغلق حاليًا ولا يستقبل طلبات جديدة حتى يفتح.',
                                style: const TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w800,
                                  color: Color(0xFF9F1239),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    if (missingTransferProof && !widget.isGuest && !hasClosedStore)
                      Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFF1F2),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: const Color(0xFFFECDD3)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.warning_amber_rounded, size: 18, color: Color(0xFFBE123C)),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'يجب إضافة صورة إيصال تحويل ${_paymentMethod == 'vodafone_cash' ? 'فودافون كاش' : 'إنستا باي'} أولاً قبل إرسال الطلب للتاجر',
                                style: const TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w800,
                                  color: Color(0xFF9F1239),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    InkWell(
                      onTap: _locatingGps ? null : () => _detectDeliveryGps(showFeedback: true),
                      borderRadius: BorderRadius.circular(10),
                      child: Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                        decoration: BoxDecoration(
                          color: _deliveryLat != null && _deliveryLng != null
                              ? const Color(0xFFECFDF5)
                              : const Color(0xFFF0FDFA),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: _deliveryLat != null && _deliveryLng != null
                                ? const Color(0xFFA7F3D0)
                                : const Color(0xFF99F6E4),
                          ),
                        ),
                        child: Row(
                          children: [
                            Icon(
                              _deliveryLat != null && _deliveryLng != null
                                  ? Icons.gps_fixed_rounded
                                  : Icons.my_location_rounded,
                              size: 16,
                              color: const Color(0xFF047857),
                            ),
                            const SizedBox(width: 7),
                            Expanded(
                              child: Text(
                                _locatingGps
                                    ? 'جاري التقاط موقعك الحالي بالـ GPS...'
                                    : (_deliveryLat != null && _deliveryLng != null
                                        ? 'موقع التوصيل بالـ GPS جاهز (${_deliveryLat!.toStringAsFixed(4)}, ${_deliveryLng!.toStringAsFixed(4)}) · تحديث'
                                        : 'اضغط لتحديد وإرسال موقعك الحالي (GPS) لتوصيل الطلب عليه'),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w800,
                                  color: Color(0xFF065F46),
                                ),
                              ),
                            ),
                            const Icon(Icons.chevron_left_rounded, size: 17, color: Color(0xFF047857)),
                          ],
                        ),
                      ),
                    ),
                    ElevatedButton(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFEA580C),
                        disabledBackgroundColor: const Color(0xFFCBD5E1),
                        foregroundColor: Colors.white,
                        disabledForegroundColor: const Color(0xFF475569),
                        minimumSize: const Size.fromHeight(48),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: (_submitting || hasClosedStore || (!widget.isGuest && missingTransferProof))
                          ? null
                          : () async {
                              if (hasClosedStore) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                    backgroundColor: Color(0xFFBE123C),
                                    content: Text('⛔ لا يمكن إرسال الطلب لأن المتجر مغلق حاليًا'),
                                  ),
                                );
                                return;
                              }
                              if (widget.orderChannel == 'catalog' && cartItems.isEmpty && !hasPrescription) {
                                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('أضف منتجًا واحدًا على الأقل للسلة')));
                                return;
                              }
                              if (widget.isGuest) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(content: Text('يرجى تسجيل الدخول أو إنشاء حساب لإتمام الطلب (سلتك محفوظة)')),
                                );
                                widget.onRequireAuth?.call();
                                return;
                              }
                              if (widget.orderChannel != 'catalog' && _freeTextCtrl.text.trim().isEmpty) {
                                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('اكتب تفاصيل الطلب الحر')));
                                return;
                              }
                              if (missingTransferProof) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    backgroundColor: const Color(0xFFBE123C),
                                    content: Text(
                                      _paymentMethod == 'vodafone_cash'
                                          ? 'يجب إضافة صورة إيصال تحويل فودافون كاش أولاً قبل إرسال الطلب'
                                          : 'يجب إضافة صورة إيصال تحويل إنستا باي أولاً قبل إرسال الطلب',
                                    ),
                                  ),
                                );
                                return;
                              }
                              setState(() => _submitting = true);
                      try {
                        double? resolvedOrderLat = _deliveryLat;
                        double? resolvedOrderLng = _deliveryLng;
                        if (resolvedOrderLat == null || resolvedOrderLng == null) {
                          final detected = await _detectDeliveryGps(showFeedback: false);
                          resolvedOrderLat = detected.lat;
                          resolvedOrderLng = detected.lng;
                        }
                        String createdOrderNumber = '';
                        int storeCount = 1;
                        if (widget.orderChannel == 'catalog') {
                          final extraNote = _orderNotesCtrl.text.trim();
                          final storesPayload = <Map<String, dynamic>>[];
                          if (hasPrescription) {
                            storesPayload.add({
                              'merchant_id': prescriptionCart!['merchant_id'],
                              'order_channel': 'prescription',
                              'free_order_text': prescriptionCart['free_order_text'],
                              'prescription_image_url': prescriptionCart['prescription_image_url'],
                              'subtotal': 0,
                              'items': <Map<String, dynamic>>[],
                            });
                          }
                          for (final grp in merchantGroups.values) {
                            final grpItems = grp['items'] as List<Map<String, dynamic>>;
                            final grpSub = (grp['subtotal'] as num).toDouble();
                            final summary = grpItems.map((c) {
                              final baseStr = c['is_weighted'] == true
                                  ? "${c['product']['name_ar']} × ${_formatQty((c['effective_qty'] as num).toDouble())} ${c['weight_unit']}"
                                  : "${c['product']['name_ar']} × ${c['qty']}";
                              final cAddons = (c['selected_addons'] as List<Map<String, dynamic>>?) ?? const [];
                              final addonsTxt = formatSelectedAddonsSummary(cAddons);
                              return addonsTxt.isNotEmpty ? '$baseStr [إضافات: $addonsTxt]' : baseStr;
                            }).join(' + ');
                            final storeFreeText = extraNote.isNotEmpty
                                ? '$summary | طلب نصي / ملاحظة: $extraNote'
                                : summary;
                            storesPayload.add({
                              'merchant_id': grp['merchant_id'],
                              'order_channel': 'catalog',
                              'free_order_text': storeFreeText,
                              'subtotal': double.parse(grpSub.toStringAsFixed(2)),
                              'items': grpItems.map((c) {
                                final cAddons = (c['selected_addons'] as List<Map<String, dynamic>>?) ?? const [];
                                return {
                                  'product_id': c['product']['id'],
                                  'name_ar': c['product']['name_ar'],
                                  'quantity': c['is_weighted'] == true ? c['effective_qty'] : c['qty'],
                                  'unit_price': c['unit'],
                                  if (cAddons.isNotEmpty) 'addons': cAddons,
                                };
                              }).toList(),
                            });
                          }
                          storeCount = storesPayload.length;
                          final landmarkText = _deliveryLandmarkCtrl.text.trim();
                          final res = await widget.api.createBundleOrder({
                            'customer_name': widget.customerName,
                            'customer_phone': widget.customerPhone,
                            'zone_id': effectiveZoneId,
                            if (landmarkText.isNotEmpty) 'address_landmark': landmarkText,
                            if (resolvedOrderLat != null) 'customer_lat': resolvedOrderLat,
                            if (resolvedOrderLng != null) 'customer_lng': resolvedOrderLng,
                            if (resolvedOrderLat != null && resolvedOrderLng != null) 'gps_source': 'explicit',
                            'is_express': _isExpress,
                            if (widget.couponCode.trim().isNotEmpty) 'coupon_code': widget.couponCode.trim(),
                            if (activeSelectedReward != null) 'reward_id': '${activeSelectedReward['id']}',
                            if (extraNote.isNotEmpty) 'customer_notes': extraNote,
                            'payment_method': _paymentMethod,
                            if ((_paymentMethod == 'vodafone_cash' || _paymentMethod == 'instapay') &&
                                _paymentProofDataUrl != null &&
                                _paymentProofDataUrl!.isNotEmpty)
                              'payment_proof_image_url': _paymentProofDataUrl,
                            'stores': storesPayload,
                          });
                          createdOrderNumber = '${res['order_number'] ?? res['id']}';
                        } else {
                          final landmarkText = _deliveryLandmarkCtrl.text.trim();
                          final res = await widget.api.createOrder({
                            'customer_name': widget.customerName,
                            'customer_phone': widget.customerPhone,
                            'merchant_id': effectiveMerchantId,
                            'zone_id': effectiveZoneId,
                            'zone_name': selectedZone['name_ar'],
                            if (landmarkText.isNotEmpty) 'address_landmark': landmarkText,
                            if (resolvedOrderLat != null) 'customer_lat': resolvedOrderLat,
                            if (resolvedOrderLng != null) 'customer_lng': resolvedOrderLng,
                            if (resolvedOrderLat != null && resolvedOrderLng != null) 'gps_source': 'explicit',
                            'order_channel': widget.orderChannel,
                            'free_order_text': _freeTextCtrl.text.trim(),
                            'is_express': _isExpress,
                            'subtotal': 150,
                            if (widget.couponCode.trim().isNotEmpty) 'coupon_code': widget.couponCode.trim(),
                            if (activeSelectedReward != null) 'reward_id': '${activeSelectedReward['id']}',
                            'discount_amount': widget.appliedDiscount,
                            'payment_method': _paymentMethod,
                            if ((_paymentMethod == 'vodafone_cash' || _paymentMethod == 'instapay') &&
                                _paymentProofDataUrl != null &&
                                _paymentProofDataUrl!.isNotEmpty)
                              'payment_proof_image_url': _paymentProofDataUrl,
                          });
                          createdOrderNumber = '${res['order_number'] ?? res['id']}';
                        }
                        _freeTextCtrl.clear();
                        _orderNotesCtrl.clear();
                        setState(() {
                          _paymentProofBytes = null;
                          _paymentProofDataUrl = null;
                          _lastRewardsEvalSig = '';
                        });
                        widget.onClearCart();
                        widget.onApplyCouponState('', 0);
                        widget.onSelectRewardId?.call('');
                        await widget.onOrderPlaced();
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                storeCount > 1
                                    ? 'تم إرسال الطلب الموحد #$createdOrderNumber بنجاح من $storeCount متاجر'
                                    : 'تم إرسال الطلب #$createdOrderNumber بنجاح',
                              ),
                            ),
                          );
                        }
                      } catch (e) {
                        _refreshLiveOpenStates();
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              backgroundColor: const Color(0xFFBE123C),
                              content: Text(e.toString().replaceFirst('Exception: ', '')),
                            ),
                          );
                        }
                      } finally {
                        if (mounted) setState(() => _submitting = false);
                      }
                    },
                      child: Text(
                        _submitting
                            ? 'جاري الإرسال...'
                            : (hasClosedStore
                                ? (widget.orderChannel == 'catalog' ? 'يوجد متجر مغلق في السلة' : 'المتجر مغلق حاليًا')
                                : (widget.isGuest
                                    ? 'سجّل الدخول لإتمام الطلب'
                                    : (missingTransferProof
                                        ? 'أرفق صورة التحويل أولاً لتأكيد الطلب'
                                        : 'تأكيد وإرسال الطلب الآن · ${totalEstimate.toStringAsFixed(0)} ج.م'))),
                        style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14.5),
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
      ],
    );
  }
}
