import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api_client.dart';
import '../core/config.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/push_notification_service.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/service_catalog_picker.dart';
import '../widgets/voice_message_player.dart';
import 'provider_support_screen.dart';
import 'service_request_chat_screen.dart';

class ServiceProviderHomeScreen extends StatefulWidget {
  final MerchantApiClient api;
  final Map<String, dynamic> provider;
  final Future<void> Function() onLogout;
  final Future<void> Function(Map<String, dynamic> updated) onProfileUpdated;

  const ServiceProviderHomeScreen({
    super.key,
    required this.api,
    required this.provider,
    required this.onLogout,
    required this.onProfileUpdated,
  });

  @override
  State<ServiceProviderHomeScreen> createState() => _ServiceProviderHomeScreenState();
}

class _ServiceProviderHomeScreenState extends State<ServiceProviderHomeScreen> with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late TabController _tabs;
  late Map<String, dynamic> _profile;
  List<Map<String, dynamic>> _requests = [];
  List<Map<String, dynamic>> _cargoWorkerJobs = [];
  int _unreadNotifications = 0;
  int _unreadSupport = 0;
  bool _loading = true;
  bool _savingProfile = false;

  late TextEditingController _displayNameCtrl;
  late TextEditingController _zoneCtrl;
  late TextEditingController _addressCtrl;
  late TextEditingController _hoursCtrl;
  late TextEditingController _feeCtrl;
  late TextEditingController _pricingNotesCtrl;
  late TextEditingController _specialtiesCtrl;
  late TextEditingController _bioCtrl;
  bool _isAvailable = true;
  bool _savingAvailability = false;
  List<String> _portfolioUrls = [];
  List<Map<String, dynamic>> _sections = [];
  List<Map<String, dynamic>> _services = [];
  Set<String> _selectedServiceIds = {};
  String _providerMode = 'mobile';
  double? _lat;
  double? _lng;
  bool _capturingLocation = false;
  late TextEditingController _warrantyDaysCtrl;

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 2, vsync: this);
    _profile = Map<String, dynamic>.from(widget.provider);
    _initControllers();
    WidgetsBinding.instance.addObserver(this);
    // أحمد عامل التحميل 2026-12-23: وصلته مهمة وإشعارها، ولما فتح
    // ما لقاهاش لأن الشاشة دي ما كانتش بتسمع الإشعارات ولا بتتحدث
    // غير عند الفتح الأول. أي إشعار (وصول أو ضغط) يحدّث الطلبات
    // ويرجع لتبويب الطلبات، فالمهمة تظهر قدامه على طول.
    MerchantPushNotificationService.instance.init(
      onTap: (_) {
        if (!mounted) return;
        _tabs.animateTo(0);
        _loadAll();
      },
      onForeground: (_, __, ___) {
        if (!mounted) return;
        _loadAll();
      },
    );
    _loadAll();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // الرجوع للتطبيق من إشعار بره: حدّث عشان المهمة الجديدة تبان
    // بدل الشاشة القديمة اللي اتفتحت قبل وصولها.
    if (state == AppLifecycleState.resumed && mounted) _loadAll();
  }

  void _initControllers() {
    _displayNameCtrl = TextEditingController(text: (_profile['display_name_ar'] ?? '').toString());
    _zoneCtrl = TextEditingController(text: (_profile['zone_name'] ?? '').toString());
    _addressCtrl = TextEditingController(text: (_profile['address'] ?? '').toString());
    _hoursCtrl = TextEditingController(text: (_profile['working_hours'] ?? '').toString());
    _feeCtrl = TextEditingController(text: (_profile['inspection_fee'] ?? 50).toString());
    _pricingNotesCtrl = TextEditingController(text: (_profile['pricing_notes'] ?? '').toString());
    final specs = (_profile['specialties'] as List?)?.map((e) => e.toString()).toList() ?? [];
    _specialtiesCtrl = TextEditingController(text: specs.join('، '));
    _bioCtrl = TextEditingController(text: (_profile['bio'] ?? '').toString());
    _isAvailable = _profile['is_available'] != false;
    _portfolioUrls = (_profile['portfolio_photos'] as List?)?.map((e) => e.toString()).toList() ?? [];
    _warrantyDaysCtrl = TextEditingController(text: (_profile['warranty_days'] ?? 0).toString());
    _syncServiceFieldsFromProfile();
  }

  void _syncServiceFieldsFromProfile() {
    _providerMode = (_profile['provider_mode'] ?? 'mobile').toString() == 'fixed' ? 'fixed' : 'mobile';
    _lat = double.tryParse((_profile['lat'] ?? '').toString());
    _lng = double.tryParse((_profile['lng'] ?? '').toString());
    final ids = <String>{};
    final rawIds = _profile['service_ids'];
    if (rawIds is List) ids.addAll(rawIds.map((e) => e.toString()));
    final rawServices = _profile['services'];
    if (rawServices is List) {
      for (final e in rawServices) {
        if (e is Map) {
          ids.add((e['id'] ?? e['service_id'] ?? '').toString());
        } else {
          ids.add(e.toString());
        }
      }
    }
    ids.remove('');
    if (ids.isNotEmpty) _selectedServiceIds = ids;
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tabs.dispose();
    _displayNameCtrl.dispose();
    _zoneCtrl.dispose();
    _addressCtrl.dispose();
    _hoursCtrl.dispose();
    _feeCtrl.dispose();
    _pricingNotesCtrl.dispose();
    _specialtiesCtrl.dispose();
    _bioCtrl.dispose();
    _warrantyDaysCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() => _loading = true);
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchMyServiceProviderProfile(),
        widget.api.fetchMyServiceProviderRequests(),
        widget.api.fetchHomeServicesCatalogAll().catchError((_) => <String, dynamic>{}),
        widget.api.fetchNotifications().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchProviderSupportMessages().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchMyCargoWorkerJobs().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      final freshProfile = results[0] as Map<String, dynamic>;
      final freshReqs = results[1] as List<Map<String, dynamic>>;
      setState(() {
        if (freshProfile.isNotEmpty) {
          _profile = freshProfile;
          _displayNameCtrl.text = (_profile['display_name_ar'] ?? '').toString();
          _zoneCtrl.text = (_profile['zone_name'] ?? '').toString();
          _addressCtrl.text = (_profile['address'] ?? '').toString();
          _hoursCtrl.text = (_profile['working_hours'] ?? '').toString();
          _feeCtrl.text = (_profile['inspection_fee'] ?? 50).toString();
          _pricingNotesCtrl.text = (_profile['pricing_notes'] ?? '').toString();
          _specialtiesCtrl.text = ((_profile['specialties'] as List?) ?? []).map((e) => e.toString()).join('، ');
          _bioCtrl.text = (_profile['bio'] ?? '').toString();
          _isAvailable = _profile['is_available'] != false;
          _portfolioUrls = ((_profile['portfolio_photos'] as List?) ?? []).map((e) => e.toString()).toList();
          _warrantyDaysCtrl.text = (_profile['warranty_days'] ?? 0).toString();
          _syncServiceFieldsFromProfile();
        }
        final catalog = results[2] as Map<String, dynamic>;
        if (catalog['services'] is List) {
          _sections = (catalog['sections'] as List).cast<Map<String, dynamic>>();
          _services = (catalog['services'] as List).cast<Map<String, dynamic>>();
        }
        _requests = freshReqs;
        _cargoWorkerJobs = results[5] as List<Map<String, dynamic>>;
        final notifs = results[3] as List<Map<String, dynamic>>;
        _unreadNotifications =
            notifs.where((e) => e['is_read'] != true && e['is_read'] != 1).length;
        final support = results[4] as List<Map<String, dynamic>>;
        _unreadSupport = support
            .where((e) =>
                e['sender_role'] == 'admin' &&
                e['is_read_by_provider'] != true &&
                e['is_read_by_provider'] != 1)
            .length;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _saveProfile() async {
    final warrantyDays = int.tryParse(_warrantyDaysCtrl.text.trim()) ?? -1;
    final selected = _services.where((x) => _selectedServiceIds.contains(x['id'].toString())).toList();
    String? problem;
    if (_services.isNotEmpty && _selectedServiceIds.isEmpty) {
      problem = 'اختار وظيفة واحدة على الأقل من قائمة الخدمات.';
    } else if (_providerMode == 'fixed' && (_lat == null || _lng == null)) {
      problem = 'أنت مقدم ثابت: حدد موقع الورشة/المحل بزرار «تحديد موقعي» الأول.';
    } else if (warrantyDays < 0) {
      problem = 'اكتب مدة الضمان بالأيام (ممكن صفر).';
    } else if (warrantyDays > 0 && selected.isNotEmpty && !selected.any(catalogWarrantyAllowed)) {
      problem = 'الوظائف اللي اخترتها مش متاح عليها ضمان، فخلي الضمان صفر.';
    }
    if (problem != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(problem)));
      return;
    }
    setState(() => _savingProfile = true);
    try {
      final updated = await widget.api.updateMyServiceProviderProfile({
        'display_name_ar': _displayNameCtrl.text.trim(),
        'zone_name': _zoneCtrl.text.trim(),
        'address': _addressCtrl.text.trim(),
        'working_hours': _hoursCtrl.text.trim(),
        'inspection_fee': double.tryParse(_feeCtrl.text.trim()) ?? 50,
        'pricing_notes': _pricingNotesCtrl.text.trim(),
        'specialties': _specialtiesCtrl.text.trim(),
        'bio': _bioCtrl.text.trim(),
        'is_available': _isAvailable,
        'portfolio_photos': _portfolioUrls,
        if (_selectedServiceIds.isNotEmpty) 'service_ids': _selectedServiceIds.toList(),
        'provider_mode': _providerMode,
        if (_lat != null) 'lat': _lat,
        if (_lng != null) 'lng': _lng,
        'warranty_days': warrantyDays,
      });
      if (!mounted) return;
      if (updated.isNotEmpty) {
        _profile = updated;
        await widget.onProfileUpdated(updated);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تم حفظ بيانات مقدم الخدمة بنجاح')),
      );
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _savingProfile = false);
    }
  }


  Future<void> _setAvailability(bool value) async {
    setState(() {
      _isAvailable = value;
      _savingAvailability = true;
    });
    try {
      final updated = await widget.api.updateMyServiceProviderProfile({'is_available': value});
      if (!mounted) return;
      if (updated.isNotEmpty) {
        _profile = updated;
        await widget.onProfileUpdated(updated);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(value ? 'بقيت متاح — خدمتك ظاهرة للعملاء دلوقتي' : 'بقيت غير متاح — خدمتك مش هتظهر للعملاء')),
      );
    } catch (e) {
      if (mounted) {
        setState(() => _isAvailable = !value);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _savingAvailability = false);
    }
  }

  Future<void> _captureLocation() async {
    setState(() => _capturingLocation = true);
    final pos = await captureCurrentLocation(context, onError: (m) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
    });
    if (!mounted) return;
    setState(() {
      _capturingLocation = false;
      if (pos != null) {
        _lat = pos.lat;
        _lng = pos.lng;
      }
    });
  }

  Future<void> _rejectRequest(Map<String, dynamic> req) async {
    final reasonCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('رفض الطلب'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'لو رفضت، الطلب هيروح لفني تاني من نفس الخدمة لو موجود، وهيوصل إشعار للإدارة إنك رفضت وانت متاح.',
              style: TextStyle(fontSize: 12.5, height: 1.5),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: reasonCtrl,
              decoration: const InputDecoration(labelText: 'سبب الرفض (اختياري)', border: OutlineInputBorder()),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('رجوع')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFDC2626), foregroundColor: Colors.white),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('تأكيد الرفض'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await widget.api.rejectServiceRequest(req['id'].toString(), reason: reasonCtrl.text);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('تم رفض الطلب')));
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    }
  }

  void _openChat(Map<String, dynamic> req) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ServiceRequestChatScreen(
          api: widget.api,
          requestId: req['id'].toString(),
          requestNumber: (req['request_number'] ?? '').toString(),
          providerMode: _providerMode,
          providerLat: _lat,
          providerLng: _lng,
          myProviderId: (_profile['id'] ?? '').toString(),
        ),
      ),
    );
  }

  /// Minutes left of the 10-minute accept window, when the API exposes
  /// an assignment/expiry timestamp.
  int? _acceptMinutesLeft(Map<String, dynamic> req) {
    final deadlineRaw = req['accept_deadline'] ?? req['expires_at'] ?? req['response_deadline'];
    DateTime? deadline = deadlineRaw == null ? null : DateTime.tryParse(deadlineRaw.toString());
    if (deadline == null) {
      final assignedRaw = req['assigned_at'] ?? req['created_at'];
      final assigned = assignedRaw == null ? null : DateTime.tryParse(assignedRaw.toString());
      if (assigned != null) deadline = assigned.add(const Duration(minutes: 10));
    }
    if (deadline == null) return null;
    return deadline.difference(DateTime.now()).inMinutes;
  }

  Future<void> _addPortfolioPhoto() async {
    if (_portfolioUrls.length >= 8) return;
    final picked = await SafeCameraPicker.pickImage(source: ImageSource.gallery, maxWidth: 1200, imageQuality: 78);
    if (picked == null) return;
    final bytes = picked.bytes;
    final ext = picked.filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    setState(() => _portfolioUrls.add('data:$ext;base64,${base64Encode(bytes)}'));
  }

  Future<void> _advanceStatus(Map<String, dynamic> req, String nextStatus) async {
    String? otp;
    double? quoted;
    String? completionPhoto;
    if (nextStatus == 'completed') {
      final otpCtrl = TextEditingController();
      final finalPriceCtrl = TextEditingController(
        text: (req['quoted_price'] ?? req['inspection_fee'] ?? '').toString(),
      );
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('تأكيد إتمام الخدمة (OTP)'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: otpCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'أدخل كود التأكيد من العميل (4 أرقام)', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: finalPriceCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'التكلفة النهائية (ج.م)', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              StatefulBuilder(
                builder: (ctx2, setDlg) => Column(
                  children: [
                    if (completionPhoto != null)
                      ClipRRect(
                        borderRadius: BorderRadius.circular(10),
                        child: Image.memory(base64Decode(completionPhoto!.split(',').last), height: 110, fit: BoxFit.cover),
                      ),
                    OutlinedButton.icon(
                      onPressed: () async {
                        final picked = await SafeCameraPicker.pickImage(source: ImageSource.camera, targetKey: 'service_completion_${req['id']}', maxWidth: 1200, imageQuality: 78);
                        if (picked == null) return;
                        setDlg(() => completionPhoto = picked.dataUrl);
                      },
                      icon: const Icon(Icons.photo_camera_outlined),
                      label: Text(completionPhoto == null ? 'صوّر الشغل اللي عملته (لازم)' : 'تغيير صورة الشغل'),
                    ),
                  ],
                ),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('إتمام الخدمة')),
          ],
        ),
      );
      if (confirmed != true) return;
      if (completionPhoto == null) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('صوّر الشغل اللي عملته الأول عشان تنهي الوظيفة')),
          );
        }
        return;
      }
      otp = otpCtrl.text.trim();
      quoted = double.tryParse(finalPriceCtrl.text.trim());
    } else if (nextStatus == 'accepted') {
      final qCtrl = TextEditingController(text: (req['inspection_fee'] ?? _profile['inspection_fee'] ?? 50).toString());
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('قبول الطلب وتحديد السعر المبدئي'),
          content: TextField(
            controller: qCtrl,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'السعر المبدئي / المعاينة (ج.م)', border: OutlineInputBorder()),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('قبول الطلب')),
          ],
        ),
      );
      if (ok != true) return;
      quoted = double.tryParse(qCtrl.text.trim());
    }

    try {
      await widget.api.updateServiceRequestStatus(req['id'].toString(), {
        'status': nextStatus,
        if (otp != null) 'completion_otp': otp,
        if (quoted != null && nextStatus == 'accepted') 'quoted_price': quoted,
        if (quoted != null && nextStatus == 'completed') 'final_price': quoted,
        if (completionPhoto != null) 'completion_photos': [completionPhoto],
      });
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    }
  }

  String _statusAr(String st) {
    switch (st) {
      case 'pending': return 'بانتظار الإسناد';
      case 'assigned': return 'تم إسنادك';
      case 'accepted': return 'قبلت الطلب';
      case 'on_the_way': return 'في الطريق';
      case 'arrived': return 'وصلت عند العميل';
      case 'rejected': return 'رفضت الطلب';
      case 'in_progress': return 'جاري التنفيذ';
      case 'completed': return 'تمت الخدمة';
      case 'cancelled': return 'ملغي';
      default: return st;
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
                child: Center(child: Image.network(_resolveUrl(photos[i]), fit: BoxFit.contain)),
              ),
            ),
            Positioned(
              top: 36, left: 12,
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

  Future<void> _setPrice(Map<String, dynamic> req) async {
    final ctrl = TextEditingController(text: (req['quoted_price'] ?? req['inspection_fee'] ?? '').toString());
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('تحديد سعر الخدمة'),
        content: TextField(
          controller: ctrl,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'سعر الخدمة (ج.م)', border: OutlineInputBorder()),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('حفظ وإشعار العميل')),
        ],
      ),
    );
    if (ok != true) return;
    final price = double.tryParse(ctrl.text.trim());
    if (price == null || price < 0) return;
    try {
      await widget.api.updateServiceRequestStatus(req['id'].toString(), {
        'status': (req['status'] ?? 'assigned').toString(),
        'quoted_price': price,
      });
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    }
  }

  String _resolveUrl(String u) {
    if (u.startsWith('http://') || u.startsWith('https://')) return u;
    return '${MerchantAppConfig.normalizedBaseUrl}${u.startsWith('/') ? u : '/$u'}';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text((_profile['display_name_ar'] ?? 'بوابة الصنايعي').toString()),
        backgroundColor: const Color(0xFF0F766E),
        foregroundColor: Colors.white,
        actions: [
          Stack(
            alignment: Alignment.center,
            children: [
              IconButton(
                tooltip: 'الإشعارات',
                onPressed: () async {
                  await Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => ProviderNotificationsScreen(api: widget.api),
                    ),
                  );
                  _loadAll();
                },
                icon: const Icon(Icons.notifications_outlined),
              ),
              if (_unreadNotifications > 0)
                Positioned(
                  top: 8,
                  right: 8,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                    decoration: BoxDecoration(
                      color: const Color(0xFFDC2626),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _unreadNotifications > 99 ? '99+' : '$_unreadNotifications',
                      style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800),
                    ),
                  ),
                ),
            ],
          ),
          Stack(
            alignment: Alignment.center,
            children: [
              IconButton(
                tooltip: 'دعم الإدارة',
                onPressed: () async {
                  await Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => ProviderSupportScreen(api: widget.api),
                    ),
                  );
                  _loadAll();
                },
                icon: const Icon(Icons.support_agent_rounded),
              ),
              if (_unreadSupport > 0)
                Positioned(
                  top: 8,
                  right: 8,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                    decoration: BoxDecoration(
                      color: const Color(0xFFDC2626),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _unreadSupport > 99 ? '99+' : '$_unreadSupport',
                      style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800),
                    ),
                  ),
                ),
            ],
          ),
          IconButton(onPressed: _loadAll, icon: const Icon(Icons.refresh)),
          IconButton(onPressed: widget.onLogout, icon: const Icon(Icons.logout)),
        ],
        bottom: TabBar(
          controller: _tabs,
          labelColor: Colors.white,
          unselectedLabelColor: Colors.white70,
          indicatorColor: Colors.white,
          tabs: [
            Tab(icon: const Icon(Icons.assignment_rounded), text: 'طلبات الخدمات (${_requests.length})'),
            const Tab(icon: Icon(Icons.handyman_rounded), text: 'ملفي وأعمالي'),
          ],
        ),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : TabBarView(
              controller: _tabs,
              children: [
                _buildRequestsTab(),
                _buildProfileTab(),
              ],
            ),
    );
  }

  Widget _cargoWorkerCard(Map<String, dynamic> m) {
    final mine = ((m['workers'] as List?) ?? const []).whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .where((w) => w['provider_id'].toString() == (_profile['id'] ?? '').toString()).toList();
    final myStatus = mine.isEmpty ? 'invited' : mine.first['status'].toString();
    Future<void> act(String action) async {
      try { await widget.api.respondCargoWorker(m['id'].toString(), action); await _loadAll(); }
      catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
    }
    return Card(margin: const EdgeInsets.only(bottom: 10), color: const Color(0xFFFFFBEB),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: Color(0xFFF5C542))),
      child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.groups_rounded, color: Color(0xFFB91C1C), size: 30),
          const SizedBox(width: 8),
          Expanded(child: Text('${m['request_number']} · مهمة تحميل وتنزيل', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15))),
          Chip(label: Text(myStatus == 'arrived' ? 'وصلت' : myStatus == 'accepted' ? 'قبلت المهمة' : 'دعوة جديدة')),
        ]),
        Text('التحميل: ${m['pickup_address']}'),
        Text('الوصول: ${m['dropoff_address']}'),
        Text('الأغراض: ${m['items_description'] ?? ''}'),
        Text(m['schedule_type'] == 'scheduled' ? 'الموعد: ${m['scheduled_at']}' : 'الموعد: فوري دلوقتي',
          style: const TextStyle(fontWeight: FontWeight.bold)),
        Text('مطلوب ${m['workers_count']} عمال · قبل ${m['workers_accepted_count']} · وصل ${m['workers_arrived_count']}'),
        // أنس 2026-12-23: the worker needs the driver's number to
        // coordinate the loading with him.
        if ((m['captain_phone'] ?? '').toString().trim().isNotEmpty) ...[
          const SizedBox(height: 8),
          Row(children: [
            const Icon(Icons.local_shipping_rounded, color: Color(0xFFB91C1C), size: 20),
            const SizedBox(width: 6),
            Expanded(child: Text(
              'السواق: ${(m['captain_name'] ?? '').toString().trim().isEmpty ? 'سواق النقل' : m['captain_name']} · ${m['captain_phone']}',
              style: const TextStyle(fontWeight: FontWeight.w800))),
            ElevatedButton.icon(
              onPressed: () => launchUrl(Uri.parse('tel:${m['captain_phone']}'),
                  mode: LaunchMode.externalApplication),
              style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF059669), foregroundColor: Colors.white),
              icon: const Icon(Icons.call_rounded, size: 18),
              label: const Text('اتصال بالسواق', style: TextStyle(fontWeight: FontWeight.w900)),
            ),
          ]),
        ] else
          const Padding(padding: EdgeInsets.only(top: 8),
            child: Text('السواق لسه ما قبلش الأوردر — رقمه هيظهر هنا أول ما يقبل',
                style: TextStyle(color: Colors.black54, fontSize: 12.5))),
        const SizedBox(height: 10),
        if (myStatus == 'invited') Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => act('decline'), child: const Text('مش هقدر'))),
          const SizedBox(width: 10),
          Expanded(flex: 2, child: ElevatedButton(onPressed: () => act('accept'),
            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF059669), foregroundColor: Colors.white),
            child: const Text('قبول المهمة', style: TextStyle(fontWeight: FontWeight.w900)))),
        ]),
        if (myStatus == 'accepted') ElevatedButton(onPressed: () => act('arrived'),
          style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFB91C1C), foregroundColor: Colors.white, minimumSize: const Size.fromHeight(48)),
          child: const Text('أنا وصلت مكان التحميل', style: TextStyle(fontWeight: FontWeight.w900))),
      ])));
  }

  Widget _buildRequestsTab() {
    if (_cargoWorkerJobs.isNotEmpty) {
      return RefreshIndicator(onRefresh: _loadAll, child: ListView(padding: const EdgeInsets.all(14), children: [
        const Text('مهام عمال التحميل والتنزيل', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
        const SizedBox(height: 8),
        ..._cargoWorkerJobs.map(_cargoWorkerCard),
        if (_requests.isNotEmpty) const Padding(padding: EdgeInsets.symmetric(vertical: 8),
          child: Text('طلبات الخدمات', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16))),
        ..._requests.map((r) => Card(child: ListTile(
          title: Text('${r['request_number'] ?? ''} · ${r['service_name_ar'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.bold)),
          subtitle: Text((r['description'] ?? '').toString())))),
      ]));
    }
    if (_requests.isEmpty) {
      return RefreshIndicator(
        onRefresh: _loadAll,
        child: ListView(
          children: const [
            SizedBox(height: 120),
            Center(
              child: Column(
                children: [
                  Icon(Icons.inbox_outlined, size: 54, color: Colors.grey),
                  SizedBox(height: 10),
                  Text('لا توجد طلبات مسندة إليك حاليًا', style: TextStyle(fontWeight: FontWeight.bold)),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: ListView.builder(
        padding: const EdgeInsets.all(14),
        itemCount: _requests.length,
        itemBuilder: (_, idx) {
          final r = _requests[idx];
          final st = (r['status'] ?? 'pending').toString();
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Text(
                            '${r['request_number'] ?? ''} · ${r['service_name_ar'] ?? r['category_name_ar'] ?? ''}',
                            style: const TextStyle(fontWeight: FontWeight.w800)),
                      ),
                      Chip(label: Text(_statusAr(st), style: const TextStyle(fontSize: 11))),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text((r['description'] ?? '').toString()),
                  if (voiceSourceOf(r).isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF0FDF9),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: const Color(0xFF99F6E4)),
                        ),
                        child: VoiceMessagePlayer(source: voiceSourceOf(r), label: 'ريكورد شرح المشكلة من العميل'),
                      ),
                    ),
                  if (st == 'assigned' || st == 'pending')
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFBEB),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: const Color(0xFFFDE68A)),
                        ),
                        child: Text(
                          () {
                            final left = _acceptMinutesLeft(r);
                            if (left == null) {
                              return 'قدامك 10 دقايق تقبل الطلب أو ترفضه، ولو عدّوا من غير قبول بيعتبر رفض وبيروح لفني تاني.';
                            }
                            if (left < 0) return 'عدّت الـ10 دقايق، الطلب ممكن يتحول لفني تاني في أي لحظة.';
                            return 'باقي حوالي $left دقيقة من الـ10 دقايق — اقبل أو ارفض قبل ما يتحول لفني تاني.';
                          }(),
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF92400E)),
                        ),
                      ),
                    ),
                  const SizedBox(height: 4),
                  Text(
                      (r['customer_phone'] ?? '').toString().isEmpty
                          ? 'العميل: ${r['customer_name'] ?? ''} · الرقم يظهر بعد قبول الطلب'
                          : 'العميل: ${r['customer_name'] ?? ''} · ${r['customer_phone']}',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                  Text('العنوان: ${r['address'] ?? ''} · الموعد: ${r['preferred_time'] ?? ''}',
                      style: TextStyle(fontSize: 12, color: Colors.grey.shade700)),
                  if (r['quoted_price'] != null || r['final_price'] != null)
                    Text(
                        'سعر الخدمة: ${r['final_price'] ?? r['quoted_price']} ج.م${(r['price_status'] ?? '') == 'pending_approval' ? ' · بانتظار موافقة العميل' : (r['price_status'] ?? '') == 'approved' ? ' · العميل وافق ✅' : (r['price_status'] ?? '') == 'rejected' ? ' · العميل رفض السعر' : ''}',
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: Color(0xFF0F766E))),
                  Builder(builder: (_) {
                    final photos = ((r['photos'] as List?) ?? []).map((e) => e.toString()).where((e) => e.isNotEmpty).toList();
                    if (photos.isEmpty) return const SizedBox.shrink();
                    return Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: SizedBox(
                        height: 84,
                        child: ListView.separated(
                          scrollDirection: Axis.horizontal,
                          itemCount: photos.length,
                          separatorBuilder: (_, __) => const SizedBox(width: 8),
                          itemBuilder: (_, i) => GestureDetector(
                            onTap: () => _openPhotoViewer(photos, i),
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(10),
                              child: Image.network(_resolveUrl(photos[i]), width: 84, height: 84, fit: BoxFit.cover,
                                  errorBuilder: (_, __, ___) => Container(width: 84, color: Colors.grey.shade200, child: const Icon(Icons.broken_image_outlined))),
                            ),
                          ),
                        ),
                      ),
                    );
                  }),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    children: [
                      if (st != 'completed' && st != 'cancelled')
                        OutlinedButton(
                          onPressed: () => _setPrice(r),
                          child: const Text('تحديد السعر'),
                        ),
                      if (r['lat'] != null && r['lng'] != null)
                        OutlinedButton.icon(
                          onPressed: () => launchUrl(
                            Uri.parse('https://www.google.com/maps/search/?api=1&query=${r['lat']},${r['lng']}'),
                            mode: LaunchMode.externalApplication,
                          ),
                          icon: const Icon(Icons.location_on_outlined, size: 18),
                          label: const Text('إحداثيات لوكيشن العميل'),
                        ),
                      OutlinedButton.icon(
                        onPressed: () => _openChat(r),
                        icon: const Icon(Icons.chat_bubble_outline_rounded, size: 17),
                        label: const Text('شات العميل'),
                      ),
                      if (st == 'assigned' || st == 'pending')
                        ElevatedButton(
                          onPressed: () => _advanceStatus(r, 'accepted'),
                          child: const Text('قبول الطلب'),
                        ),
                      if (st == 'assigned' || st == 'pending')
                        OutlinedButton(
                          style: OutlinedButton.styleFrom(foregroundColor: const Color(0xFFDC2626)),
                          onPressed: () => _rejectRequest(r),
                          child: const Text('رفض الطلب'),
                        ),
                      if (st == 'accepted')
                        ElevatedButton(
                          onPressed: () => _advanceStatus(r, 'on_the_way'),
                          child: const Text('أنا في الطريق'),
                        ),
                      if (st == 'on_the_way')
                        ElevatedButton.icon(
                          onPressed: () => _advanceStatus(r, 'arrived'),
                          icon: const Icon(Icons.location_on_rounded, size: 17),
                          label: const Text('وصلت'),
                        ),
                      if (st == 'arrived' || st == 'on_the_way')
                        ElevatedButton(
                          onPressed: () => _advanceStatus(r, 'in_progress'),
                          child: const Text('بدء التنفيذ'),
                        ),
                      if (st == 'in_progress' || st == 'arrived' || st == 'on_the_way' || st == 'accepted')
                        FilledButton(
                          style: FilledButton.styleFrom(backgroundColor: const Color(0xFF16A34A)),
                          onPressed: () => _advanceStatus(r, 'completed'),
                          child: const Text('إتمام الخدمة (OTP)'),
                        ),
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

  Widget _buildProfileTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        SwitchListTile(
          value: _isAvailable,
          onChanged: _savingAvailability ? null : _setAvailability,
          title: const Text('متاح لاستقبال طلبات جديدة الآن', style: TextStyle(fontWeight: FontWeight.bold)),
          subtitle: Text(_isAvailable ? 'حسابك ظاهر للعملاء كفني متاح' : 'حسابك في وضع مشغول مؤقتًا'),
        ),
        const SizedBox(height: 10),
        TextField(controller: _displayNameCtrl, decoration: const InputDecoration(labelText: 'الاسم الظاهر للعملاء', border: OutlineInputBorder())),
        const SizedBox(height: 10),
        TextField(controller: _specialtiesCtrl, decoration: const InputDecoration(labelText: 'التخصصات (مفصولة بفاصلة)', border: OutlineInputBorder())),
        const SizedBox(height: 14),
        const Text('وظائفك من قائمة الخدمات', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14)),
        const SizedBox(height: 6),
        if (_services.isEmpty)
          const Text('قائمة الخدمات لسه ما اتحملتش، دوس تحديث فوق.',
              style: TextStyle(fontSize: 12, color: Color(0xFFB45309), fontWeight: FontWeight.w700))
        else
          ServiceCatalogPicker(
            sections: _sections,
            services: _services,
            selectedIds: _selectedServiceIds,
            onChanged: (next) => setState(() => _selectedServiceIds = next),
          ),
        const SizedBox(height: 12),
        const Text('طريقة تقديم الخدمة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
        const SizedBox(height: 6),
        SegmentedButton<String>(
          segments: const [
            ButtonSegment(value: 'mobile', icon: Icon(Icons.directions_walk_rounded, size: 18), label: Text('متنقل')),
            ButtonSegment(value: 'fixed', icon: Icon(Icons.storefront_outlined, size: 18), label: Text('ثابت (ورشة/محل)')),
          ],
          selected: {_providerMode},
          onSelectionChanged: (sel) => setState(() => _providerMode = sel.first),
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: _capturingLocation ? null : _captureLocation,
          icon: _capturingLocation
              ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.my_location_rounded, size: 18),
          label: Text(_lat != null ? 'تم تحديد موقعك ✓ (غيّره)' : 'تحديد موقعي الحالي'),
        ),
        if (_lat != null && _lng != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text('إحداثياتك: ${_lat!.toStringAsFixed(6)} , ${_lng!.toStringAsFixed(6)}',
                style: const TextStyle(fontSize: 11.5, color: Color(0xFF475569))),
          ),
        const SizedBox(height: 10),
        TextField(
          controller: _warrantyDaysCtrl,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(
            labelText: 'مدة الضمان على شغلك (بالأيام) — وممكن صفر',
            helperText: 'بتظهر للعميل على الوظائف المتاح عليها ضمان بس.',
            border: OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(child: TextField(controller: _zoneCtrl, decoration: const InputDecoration(labelText: 'المنطقة', border: OutlineInputBorder()))),
            const SizedBox(width: 8),
            Expanded(child: TextField(controller: _hoursCtrl, decoration: const InputDecoration(labelText: 'أوقات العمل', border: OutlineInputBorder()))),
          ],
        ),
        const SizedBox(height: 10),
        TextField(controller: _addressCtrl, decoration: const InputDecoration(labelText: 'العنوان', border: OutlineInputBorder())),
        const SizedBox(height: 10),
        TextField(controller: _feeCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'سعر المعاينة (ج.م)', border: OutlineInputBorder())),
        const SizedBox(height: 10),
        TextField(controller: _pricingNotesCtrl, maxLines: 2, decoration: const InputDecoration(labelText: 'ملاحظات الأسعار', border: OutlineInputBorder())),
        const SizedBox(height: 10),
        TextField(controller: _bioCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'النبذة التعريفية', border: OutlineInputBorder())),
        const SizedBox(height: 12),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text('معرض صور الأعمال (${_portfolioUrls.length}/8)', style: const TextStyle(fontWeight: FontWeight.bold)),
            OutlinedButton.icon(onPressed: _addPortfolioPhoto, icon: const Icon(Icons.add_a_photo, size: 18), label: const Text('إضافة صورة')),
          ],
        ),
        if (_portfolioUrls.isNotEmpty) ...[
          const SizedBox(height: 8),
          SizedBox(
            height: 86,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: _portfolioUrls.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, idx) {
                final item = _portfolioUrls[idx];
                Widget img;
                if (item.startsWith('data:image/')) {
                  final comma = item.indexOf(',');
                  img = Image.memory(base64Decode(item.substring(comma + 1)), width: 86, height: 86, fit: BoxFit.cover);
                } else {
                  img = Image.network(_resolveUrl(item), width: 86, height: 86, fit: BoxFit.cover);
                }
                return Stack(
                  children: [
                    ClipRRect(borderRadius: BorderRadius.circular(10), child: img),
                    Positioned(
                      top: 2,
                      left: 2,
                      child: GestureDetector(
                        onTap: () => setState(() => _portfolioUrls.removeAt(idx)),
                        child: const CircleAvatar(radius: 11, backgroundColor: Colors.black54, child: Icon(Icons.close, size: 14, color: Colors.white)),
                      ),
                    ),
                  ],
                );
              },
            ),
          ),
        ],
        const SizedBox(height: 16),
        FilledButton.icon(
          style: FilledButton.styleFrom(backgroundColor: const Color(0xFF0F766E), padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: _savingProfile ? null : _saveProfile,
          icon: const Icon(Icons.save_outlined),
          label: Text(_savingProfile ? 'جاري الحفظ...' : 'حفظ التعديلات'),
        ),
      ],
    );
  }
}
