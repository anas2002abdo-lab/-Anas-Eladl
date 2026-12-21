import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api_client.dart';
import '../core/config.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/service_catalog_picker.dart';

class ServiceProviderJoinScreen extends StatefulWidget {
  final MerchantApiClient api;

  const ServiceProviderJoinScreen({super.key, required this.api});

  @override
  State<ServiceProviderJoinScreen> createState() => _ServiceProviderJoinScreenState();
}

class _ServiceProviderJoinScreenState extends State<ServiceProviderJoinScreen> {
  final _fullNameCtrl = TextEditingController();
  final _displayNameCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _nationalIdCtrl = TextEditingController();
  final _zoneNameCtrl = TextEditingController(text: 'وسط مدينة المنزلة');
  final _addressCtrl = TextEditingController();
  final _specialtiesCtrl = TextEditingController();
  final _inspectionFeeCtrl = TextEditingController(text: '50');
  final _pricingNotesCtrl = TextEditingController();
  final _workingHoursCtrl = TextEditingController(text: '9:00 ص - 9:00 م');
  final _bioCtrl = TextEditingController();
  final _warrantyDaysCtrl = TextEditingController(text: '0');
  final _signatureCtrl = TextEditingController();

  List<Map<String, dynamic>> _sections = [];
  List<Map<String, dynamic>> _services = [];
  Set<String> _selectedServiceIds = {};
  String _providerMode = 'mobile'; // mobile | fixed
  double? _lat;
  double? _lng;
  bool _capturingLocation = false;
  String _contractVersion = '';
  String _contractText = '';
  bool _contractAccepted = false;
  bool _loadingCategories = true;
  bool _submitting = false;
  String? _error;
  String? _trackingCodeResult;

  String _avatarDataUrl = '';
  Uint8List? _avatarBytes;
  String _idPhotoDataUrl = '';
  Uint8List? _idPhotoBytes;
  final List<String> _portfolioDataUrls = [];
  final List<Uint8List> _portfolioBytes = [];

  @override
  void initState() {
    super.initState();
    _loadCategories();
  }

  @override
  void dispose() {
    _fullNameCtrl.dispose();
    _displayNameCtrl.dispose();
    _phoneCtrl.dispose();
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _nationalIdCtrl.dispose();
    _zoneNameCtrl.dispose();
    _addressCtrl.dispose();
    _specialtiesCtrl.dispose();
    _inspectionFeeCtrl.dispose();
    _pricingNotesCtrl.dispose();
    _workingHoursCtrl.dispose();
    _bioCtrl.dispose();
    _warrantyDaysCtrl.dispose();
    _signatureCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadCategories() async {
    setState(() => _loadingCategories = true);
    try {
      final results = await Future.wait([
        widget.api.fetchHomeServicesCatalogAll(),
        widget.api.fetchHomeServicesContract(),
      ]);
      if (!mounted) return;
      final catalog = results[0];
      final contract = results[1];
      setState(() {
        _sections = (catalog['sections'] as List).cast<Map<String, dynamic>>();
        _services = (catalog['services'] as List).cast<Map<String, dynamic>>();
        _contractVersion = (contract['version'] ?? '').toString();
        _contractText = (contract['text'] ?? '').toString();
        _loadingCategories = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'تعذر تحميل الخدمات والعقد: ${e.toString().replaceFirst('Exception: ', '')}';
        _loadingCategories = false;
      });
    }
  }

  List<Map<String, dynamic>> get _selectedServices =>
      _services.where((s) => _selectedServiceIds.contains(s['id'].toString())).toList();

  bool get _anyWarrantyAllowed => _selectedServices.any(catalogWarrantyAllowed);

  Future<void> _captureLocation() async {
    setState(() => _capturingLocation = true);
    final pos = await captureCurrentLocation(context, onError: (m) {
      if (mounted) setState(() => _error = m);
    });
    if (!mounted) return;
    setState(() {
      _capturingLocation = false;
      if (pos != null) {
        _lat = pos.lat;
        _lng = pos.lng;
        _error = null;
      }
    });
  }

  Future<void> _pickSingleImage({required bool isAvatar, required ImageSource source}) async {
    final picked = await SafeCameraPicker.pickImage(source: source, maxWidth: 1200, imageQuality: 80);
    if (picked == null) return;
    final bytes = picked.bytes;
    final ext = picked.filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    final dataUrl = 'data:$ext;base64,${base64Encode(bytes)}';
    if (!mounted) return;
    setState(() {
      if (isAvatar) {
        _avatarDataUrl = dataUrl;
        _avatarBytes = bytes;
      } else {
        _idPhotoDataUrl = dataUrl;
        _idPhotoBytes = bytes;
      }
    });
  }

  Future<void> _pickPortfolioPhoto(ImageSource source) async {
    if (_portfolioDataUrls.length >= 8) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('الحد الأقصى لصور الأعمال هو 8 صور')),
      );
      return;
    }
    final picked = await SafeCameraPicker.pickImage(source: source, maxWidth: 1200, imageQuality: 78);
    if (picked == null) return;
    final bytes = picked.bytes;
    final ext = picked.filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    if (!mounted) return;
    setState(() {
      _portfolioDataUrls.add('data:$ext;base64,${base64Encode(bytes)}');
      _portfolioBytes.add(bytes);
    });
  }

  Future<void> _submit() async {
    final warrantyDays = int.tryParse(_warrantyDaysCtrl.text.trim()) ?? -1;
    String? problem;
    if (_fullNameCtrl.text.trim().length < 3 ||
        _phoneCtrl.text.trim().isEmpty ||
        _passwordCtrl.text.trim().length < 6) {
      problem = 'يرجى استكمال الاسم ورقم الهاتف وكلمة المرور (6 أحرف على الأقل).';
    } else if (_selectedServiceIds.isEmpty) {
      problem = 'اختار وظيفة واحدة على الأقل من قائمة الخدمات (تقدر تختار كذا وظيفة).';
    } else if (_providerMode == 'fixed' && (_lat == null || _lng == null)) {
      problem = 'أنت مقدم ثابت: حدد موقع الورشة/المحل بزرار «تحديد موقعي» قبل التسجيل.';
    } else if (warrantyDays < 0) {
      problem = 'اكتب مدة الضمان بالأيام (ممكن صفر لو مش هتقدم ضمان).';
    } else if (warrantyDays > 0 && !_anyWarrantyAllowed) {
      problem = 'الوظائف اللي اخترتها مش متاح عليها ضمان، فخلي الضمان صفر أو اختار وظيفة متاح عليها ضمان.';
    } else if (_contractText.trim().isEmpty) {
      problem = 'العقد لسه ما اتحملش، استنى التحميل أو دوس إعادة المحاولة قبل التسجيل.';
    } else if (!_contractAccepted || _signatureCtrl.text.trim().length < 3) {
      problem = 'لازم تقرأ العقد وتوافق عليه وتكتب اسمك كإمضاء إلكتروني قبل التسجيل.';
    }
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final res = await widget.api.registerServiceProvider({
        'full_name': _fullNameCtrl.text.trim(),
        'display_name_ar': _displayNameCtrl.text.trim().isEmpty ? _fullNameCtrl.text.trim() : _displayNameCtrl.text.trim(),
        'phone': _phoneCtrl.text.trim(),
        if (_emailCtrl.text.trim().isNotEmpty) 'email': _emailCtrl.text.trim(),
        'password': _passwordCtrl.text,
        'category_id': _selectedServices.isNotEmpty ? catalogSectionIdOf(_selectedServices.first) : '',
        'service_ids': _selectedServiceIds.toList(),
        'provider_mode': _providerMode,
        if (_lat != null) 'lat': _lat,
        if (_lng != null) 'lng': _lng,
        'warranty_days': warrantyDays,
        'contract_accepted': true,
        'contract_version': _contractVersion,
        'contract_signature_name': _signatureCtrl.text.trim(),
        'specialties': _specialtiesCtrl.text.trim(),
        'zone_name': _zoneNameCtrl.text.trim(),
        'address': _addressCtrl.text.trim(),
        'inspection_fee': double.tryParse(_inspectionFeeCtrl.text.trim()) ?? 50,
        'pricing_notes': _pricingNotesCtrl.text.trim(),
        'working_hours': _workingHoursCtrl.text.trim(),
        'bio': _bioCtrl.text.trim(),
        'national_id': _nationalIdCtrl.text.trim(),
        if (_avatarDataUrl.isNotEmpty) 'avatar_data_url': _avatarDataUrl,
        if (_idPhotoDataUrl.isNotEmpty) 'national_id_photo_data_url': _idPhotoDataUrl,
        'portfolio_photos': _portfolioDataUrls,
      });
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _trackingCodeResult = (res['tracking_code'] ?? '').toString();
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _showTrackDialog() async {
    final queryCtrl = TextEditingController();
    String? statusMsg;
    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Text('متابعة حالة طلب الصنايعي'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: queryCtrl,
                decoration: const InputDecoration(
                  labelText: 'رقم الهاتف أو كود المتابعة (PRV-...)',
                  border: OutlineInputBorder(),
                ),
              ),
              if (statusMsg != null) ...[
                const SizedBox(height: 10),
                Text(statusMsg!, style: const TextStyle(fontWeight: FontWeight.bold)),
              ],
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إغلاق')),
            ElevatedButton(
              onPressed: () async {
                try {
                  final res = await widget.api.trackServiceProvider(queryCtrl.text);
                  final p = res['provider'] as Map? ?? {};
                  final st = (p['approval_status'] ?? '').toString();
                  final arStatus = st == 'approved'
                      ? 'تم الاعتماد! يمكنك تسجيل الدخول الآن من شاشة الدخول برقم الهاتف وكلمة المرور.'
                      : st == 'rejected'
                          ? 'مرفوض: ${p['rejection_reason'] ?? 'يرجى التواصل مع الإدارة'}'
                          : 'قيد مراجعة الإدارة — سيتم تفعيل حسابك فور الموافقة.';
                  setDlg(() => statusMsg = '${p['display_name_ar'] ?? ''}\nالحالة: $arStatus');
                } catch (e) {
                  setDlg(() => statusMsg = e.toString().replaceFirst('Exception: ', ''));
                }
              },
              child: const Text('استعلام'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('تسجيل صنايعي / مقدم خدمة'),
        backgroundColor: const Color(0xFF0F766E),
        foregroundColor: Colors.white,
        actions: [
          TextButton.icon(
            onPressed: _showTrackDialog,
            icon: const Icon(Icons.search, color: Colors.white, size: 18),
            label: const Text('متابعة طلب', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
      body: _trackingCodeResult != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Card(
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.verified_outlined, size: 64, color: Color(0xFF0F766E)),
                        const SizedBox(height: 12),
                        const Text(
                          'تم استلام طلب تسجيلك بنجاح!',
                          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'كود المتابعة: $_trackingCodeResult',
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFF0F766E)),
                        ),
                        const SizedBox(height: 10),
                        const Text(
                          'حسابك الآن قيد مراجعة إدارة «اطلبها» ولن يظهر للعملاء إلا بعد الموافقة الرسمية. فور الاعتماد يمكنك تسجيل الدخول مباشرة برقم هاتفك وكلمة المرور.',
                          textAlign: TextAlign.center,
                          style: TextStyle(height: 1.5, color: Color(0xFF475569)),
                        ),
                        const SizedBox(height: 16),
                        SizedBox(
                          width: double.infinity,
                          child: FilledButton(
                            style: FilledButton.styleFrom(backgroundColor: const Color(0xFF0F766E)),
                            onPressed: () => Navigator.pop(context),
                            child: const Text('العودة لشاشة الدخول'),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFCCFBF1),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: const Color(0xFF14B8A6)),
                  ),
                  child: const Row(
                    children: [
                      Icon(Icons.handyman_rounded, color: Color(0xFF0F766E)),
                      SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'انضم لقسم «اطلبها خدمات» كصنايعي أو فني معتمد. يخضع حسابك لمراجعة الإدارة قبل ظهوره للعملاء.',
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: Color(0xFF134E4A)),
                        ),
                      ),
                    ],
                  ),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFEF2F2),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: const Color(0xFFFECACA)),
                    ),
                    child: Text(_error!, style: const TextStyle(color: Color(0xFFB91C1C), fontSize: 12.5)),
                  ),
                ],
                const SizedBox(height: 14),
                const Text('1. البيانات الشخصية وحساب الدخول', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                const SizedBox(height: 8),
                TextField(
                  controller: _fullNameCtrl,
                  decoration: const InputDecoration(labelText: 'الاسم الكامل *', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _displayNameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'الاسم التجاري / اسم الشهرة (مثال: الأسطى أحمد للسباكة)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _phoneCtrl,
                        keyboardType: TextInputType.phone,
                        decoration: const InputDecoration(labelText: 'رقم الهاتف *', border: OutlineInputBorder()),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: _passwordCtrl,
                        obscureText: true,
                        decoration: const InputDecoration(labelText: 'كلمة المرور *', border: OutlineInputBorder()),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _emailCtrl,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(labelText: 'البريد الإلكتروني (اختياري)', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 16),
                const Text('2. وظائفك وطريقة شغلك والضمان', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                const SizedBox(height: 8),
                if (_loadingCategories)
                  const Center(child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator()))
                else if (_services.isEmpty)
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('قائمة الخدمات مش متاحة دلوقتي، جرّب تحملها تاني.',
                          style: TextStyle(color: Color(0xFFB91C1C), fontWeight: FontWeight.w700)),
                      const SizedBox(height: 6),
                      OutlinedButton.icon(
                        onPressed: _loadCategories,
                        icon: const Icon(Icons.refresh, size: 17),
                        label: const Text('إعادة تحميل الخدمات والعقد'),
                      ),
                    ],
                  )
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
                    ButtonSegment(
                      value: 'mobile',
                      icon: Icon(Icons.directions_walk_rounded, size: 18),
                      label: Text('متنقل (أروح للعميل)'),
                    ),
                    ButtonSegment(
                      value: 'fixed',
                      icon: Icon(Icons.storefront_outlined, size: 18),
                      label: Text('ثابت (ورشة/محل)'),
                    ),
                  ],
                  selected: {_providerMode},
                  onSelectionChanged: (sel) => setState(() => _providerMode = sel.first),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _capturingLocation ? null : _captureLocation,
                        icon: _capturingLocation
                            ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                            : const Icon(Icons.my_location_rounded, size: 18),
                        label: Text(_lat != null ? 'تم تحديد موقعك ✓ (غيّره)' : 'تحديد موقعي الحالي'),
                      ),
                    ),
                  ],
                ),
                if (_lat != null && _lng != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text('إحداثياتك: ${_lat!.toStringAsFixed(6)} , ${_lng!.toStringAsFixed(6)}',
                        style: const TextStyle(fontSize: 11.5, color: Color(0xFF475569))),
                  )
                else if (_providerMode == 'fixed')
                  const Padding(
                    padding: EdgeInsets.only(top: 4),
                    child: Text('المقدم الثابت لازم يحدد موقع ورشته عشان العميل يعرف يوصله.',
                        style: TextStyle(fontSize: 11.5, color: Color(0xFFB45309), fontWeight: FontWeight.w700)),
                  ),
                const SizedBox(height: 10),
                TextField(
                  controller: _warrantyDaysCtrl,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: 'مدة الضمان على شغلك (بالأيام) — اكتبها بإيدك، وممكن صفر',
                    helperText: _selectedServiceIds.isEmpty
                        ? 'الضمان بيظهر للعميل على الوظائف المتاح عليها ضمان بس.'
                        : _anyWarrantyAllowed
                            ? 'فيه وظائف اخترتها متاح عليها ضمان، والمدة دي هتظهر للعميل.'
                            : 'الوظائف اللي اخترتها مش متاح عليها ضمان، فخليها صفر.',
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _specialtiesCtrl,
                  decoration: const InputDecoration(
                    labelText: 'تخصصات إضافية (اختياري، افصل بينها بفاصلة)',
                    hintText: 'مثال: كشف تسريبات، تركيب سخانات، تأسيس شقق',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _zoneNameCtrl,
                        decoration: const InputDecoration(labelText: 'المنطقة / نطاق العمل', border: OutlineInputBorder()),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: _workingHoursCtrl,
                        decoration: const InputDecoration(labelText: 'أوقات العمل', border: OutlineInputBorder()),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _addressCtrl,
                  decoration: const InputDecoration(labelText: 'العنوان التفصيلي / الورشة', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 16),
                const Text('3. الأسعار والخبرة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                const SizedBox(height: 8),
                TextField(
                  controller: _inspectionFeeCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'سعر المعاينة أو الكشف (ج.م)', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _pricingNotesCtrl,
                  maxLines: 2,
                  decoration: const InputDecoration(
                    labelText: 'أسعار استرشادية للخدمات',
                    hintText: 'مثال: تركيب خلاط 100 ج.م · صيانة موتور 150 ج.م',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _bioCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(labelText: 'نبذة عن خبرتك ومهارتك', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 16),
                const Text('4. الصور والمستندات ومعرض الأعمال', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                const SizedBox(height: 8),
                TextField(
                  controller: _nationalIdCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'الرقم القومي', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pickSingleImage(isAvatar: true, source: ImageSource.gallery),
                        icon: const Icon(Icons.person_outline, size: 18),
                        label: Text(_avatarBytes != null ? 'تم اختيار الصورة ✓' : 'صورة شخصية'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pickSingleImage(isAvatar: false, source: ImageSource.gallery),
                        icon: const Icon(Icons.badge_outlined, size: 18),
                        label: Text(_idPhotoBytes != null ? 'تم إرفاق البطاقة ✓' : 'صورة البطاقة'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pickPortfolioPhoto(ImageSource.gallery),
                        icon: const Icon(Icons.photo_library_outlined, size: 18),
                        label: Text('إضافة صور أعمال (${_portfolioBytes.length}/8)'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    OutlinedButton.icon(
                      onPressed: () => _pickPortfolioPhoto(ImageSource.camera),
                      icon: const Icon(Icons.camera_alt_outlined, size: 18),
                      label: const Text('تصوير'),
                    ),
                  ],
                ),
                if (_portfolioBytes.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 84,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: _portfolioBytes.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 8),
                      itemBuilder: (_, idx) => Stack(
                        children: [
                          ClipRRect(
                            borderRadius: BorderRadius.circular(10),
                            child: Image.memory(_portfolioBytes[idx], width: 84, height: 84, fit: BoxFit.cover),
                          ),
                          Positioned(
                            top: 2,
                            left: 2,
                            child: GestureDetector(
                              onTap: () => setState(() {
                                _portfolioBytes.removeAt(idx);
                                _portfolioDataUrls.removeAt(idx);
                              }),
                              child: const CircleAvatar(
                                radius: 11,
                                backgroundColor: Colors.black54,
                                child: Icon(Icons.close, size: 14, color: Colors.white),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
                const SizedBox(height: 20),
                const Text('5. عقد مقدم الخدمة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  constraints: const BoxConstraints(maxHeight: 260),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFFBEB),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xFFFDE68A)),
                  ),
                  child: _loadingCategories
                      ? const Center(child: CircularProgressIndicator())
                      : _contractText.trim().isEmpty
                          ? Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text('تعذر تحميل نص العقد، والتسجيل مش هيتم من غير قراءته والموافقة عليه.',
                                    style: TextStyle(color: Color(0xFFB91C1C), fontWeight: FontWeight.w700)),
                                const SizedBox(height: 6),
                                OutlinedButton.icon(
                                  onPressed: _loadCategories,
                                  icon: const Icon(Icons.refresh, size: 17),
                                  label: const Text('إعادة تحميل العقد'),
                                ),
                              ],
                            )
                          : SingleChildScrollView(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  if (_contractVersion.isNotEmpty)
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 6),
                                      child: Text('نسخة العقد: $_contractVersion',
                                          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Color(0xFF92400E))),
                                    ),
                                  Text(_contractText, style: const TextStyle(fontSize: 12.5, height: 1.6)),
                                ],
                              ),
                            ),
                ),
                CheckboxListTile(
                  value: _contractAccepted,
                  onChanged: _contractText.trim().isEmpty
                      ? null
                      : (v) => setState(() => _contractAccepted = v == true),
                  controlAffinity: ListTileControlAffinity.leading,
                  contentPadding: EdgeInsets.zero,
                  title: const Text(
                    'قرأت العقد وفهمته وأوافق عليه، وموافقتي دي إمضاء إلكتروني ملزم ليا.',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
                  ),
                ),
                TextField(
                  controller: _signatureCtrl,
                  decoration: const InputDecoration(
                    labelText: 'اكتب اسمك الكامل كإمضاء إلكتروني *',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: MerchantAppConfig.brandTeal,
                      padding: const EdgeInsets.symmetric(vertical: 15),
                    ),
                    onPressed: _submitting ? null : _submit,
                    icon: _submitting
                        ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                        : const Icon(Icons.send_rounded),
                    label: Text(_submitting ? 'جاري إرسال الطلب...' : 'إرسال طلب التسجيل للمراجعة'),
                  ),
                ),
              ],
            ),
    );
  }
}
