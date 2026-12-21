import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';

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

class _HomeServicesScreenState extends State<HomeServicesScreen> with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final _searchCtrl = TextEditingController();
  final _picker = ImagePicker();

  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _categories = [];
  List<Map<String, dynamic>> _providers = [];
  List<Map<String, dynamic>> _myRequests = [];
  String _selectedCategoryId = 'all';

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
    _loadData();
  }

  @override
  void dispose() {
    _tabController.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        widget.api.getHomeServiceCategories(),
        widget.api.getHomeServiceProviders(
          categoryId: _selectedCategoryId == 'all' ? null : _selectedCategoryId,
          query: _searchCtrl.text.trim().isEmpty ? null : _searchCtrl.text.trim(),
        ),
        widget.api.getMyHomeServiceRequests().catchError((_) => <Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _categories = results[0];
        _providers = results[1];
        _myRequests = results[2];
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

  Future<void> _reloadProvidersOnly() async {
    try {
      final list = await widget.api.getHomeServiceProviders(
        categoryId: _selectedCategoryId == 'all' ? null : _selectedCategoryId,
        query: _searchCtrl.text.trim().isEmpty ? null : _searchCtrl.text.trim(),
      );
      if (!mounted) return;
      setState(() => _providers = list);
    } catch (_) {}
  }

  IconData _categoryIcon(String key) {
    switch (key) {
      case 'plumbing':
        return Icons.plumbing_rounded;
      case 'electrical_services':
        return Icons.electrical_services_rounded;
      case 'carpenter':
        return Icons.carpenter_rounded;
      case 'ac_unit':
        return Icons.ac_unit_rounded;
      case 'kitchen':
        return Icons.kitchen_rounded;
      case 'format_paint':
        return Icons.format_paint_rounded;
      case 'cleaning_services':
        return Icons.cleaning_services_rounded;
      default:
        return Icons.handyman_rounded;
    }
  }

  String _resolveMediaUrl(String raw) {
    final s = raw.trim();
    if (s.isEmpty) return '';
    if (s.startsWith('http://') || s.startsWith('https://')) return s;
    final base = OtlobhaCustomerApi.normalizeBaseUrl(OtlobhaCustomerApi.baseUrl);
    return '$base${s.startsWith('/') ? s : '/$s'}';
  }

  Map<String, dynamic> _statusBadge(String status) {
    switch (status) {
      case 'pending':
        return {'label': 'بانتظار تعيين فني', 'color': const Color(0xFFD97706)};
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
        return {'label': 'ملغي', 'color': const Color(0xFFDC2626)};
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
                child: Center(child: Image.network(_resolveMediaUrl(photos[i]), fit: BoxFit.contain)),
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

  Future<void> _openProviderDetails(Map<String, dynamic> provider) async {
    final photos = (provider['portfolio_photos'] as List?)?.map((e) => e.toString()).toList() ?? [];
    final specs = (provider['specialties'] as List?)?.map((e) => e.toString()).toList() ?? [];
    final priceList = (provider['price_list'] as List?)?.whereType<Map>().toList() ?? [];

    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (ctx) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.8,
        maxChildSize: 0.94,
        builder: (_, ctrl) => ListView(
          controller: ctrl,
          padding: const EdgeInsets.all(18),
          children: [
            Row(
              children: [
                CircleAvatar(
                  radius: 28,
                  backgroundColor: const Color(0xFF0D9488).withValues(alpha: 0.14),
                  backgroundImage: (provider['avatar_url'] ?? '').toString().isNotEmpty
                      ? NetworkImage(_resolveMediaUrl(provider['avatar_url'].toString()))
                      : null,
                  child: (provider['avatar_url'] ?? '').toString().isEmpty
                      ? const Icon(Icons.engineering_rounded, color: Color(0xFF0D9488), size: 30)
                      : null,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        (provider['display_name_ar'] ?? '').toString(),
                        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                      ),
                      Text(
                        '${provider['category_name_ar'] ?? ''} · ${provider['zone_name'] ?? 'المنزلة'}',
                        style: TextStyle(fontSize: 12, color: Colors.grey.shade700),
                      ),
                    ],
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: Colors.amber.shade50,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.star_rounded, color: Colors.amber, size: 18),
                      const SizedBox(width: 3),
                      Text('${provider['rating_avg'] ?? 5.0}', style: const TextStyle(fontWeight: FontWeight.bold)),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _infoChip(Icons.payments_outlined, 'المعاينة: ${provider['inspection_fee'] ?? 0} ج.م'),
                _infoChip(Icons.schedule_rounded, '${provider['working_hours'] ?? '9 ص - 9 م'}'),
                _infoChip(Icons.check_circle_outline, '${provider['completed_jobs_count'] ?? 0} خدمة مكتملة'),
              ],
            ),
            if ((provider['bio'] ?? '').toString().trim().isNotEmpty) ...[
              const SizedBox(height: 14),
              const Text('نبذة عن الفني والخبرة', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              const SizedBox(height: 4),
              Text(provider['bio'].toString(), style: TextStyle(color: Colors.grey.shade800, height: 1.45)),
            ],
            if (specs.isNotEmpty) ...[
              const SizedBox(height: 14),
              const Text('التخصصات الدقيقة', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: specs
                    .map((s) => Chip(
                          label: Text(s, style: const TextStyle(fontSize: 12)),
                          backgroundColor: const Color(0xFFF1F5F9),
                        ))
                    .toList(),
              ),
            ],
            if ((provider['pricing_notes'] ?? '').toString().trim().isNotEmpty || priceList.isNotEmpty) ...[
              const SizedBox(height: 14),
              const Text('الأسعار الاسترشادية', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              const SizedBox(height: 6),
              if ((provider['pricing_notes'] ?? '').toString().trim().isNotEmpty)
                Text(provider['pricing_notes'].toString(), style: TextStyle(fontSize: 12, color: Colors.grey.shade700)),
              ...priceList.map((item) => ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: Text((item['title'] ?? '').toString(), style: const TextStyle(fontSize: 13)),
                    trailing: Text('${item['price'] ?? 0} ج.م', style: const TextStyle(fontWeight: FontWeight.bold, color: Color(0xFF0D9488))),
                  )),
            ],
            if (photos.isNotEmpty) ...[
              const SizedBox(height: 14),
              const Text('معرض صور الأعمال السابقة', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              const SizedBox(height: 8),
              SizedBox(
                height: 120,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: photos.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 8),
                  itemBuilder: (_, idx) => GestureDetector(
                    onTap: () => _openPhotoViewer(photos, idx),
                    child: ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.network(
                      _resolveMediaUrl(photos[idx]),
                      width: 140,
                      height: 120,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => Container(
                        width: 140,
                        color: Colors.grey.shade200,
                        child: const Icon(Icons.broken_image_outlined),
                      ),
                    ),
                    ),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 20),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                icon: const Icon(Icons.handyman_rounded),
                label: const Text('اطلب هذا الفني الآن'),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF0D9488),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                ),
                onPressed: () {
                  Navigator.pop(ctx);
                  _openBookingSheet(
                    categoryId: (provider['category_id'] ?? '').toString(),
                    provider: provider,
                  );
                },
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
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 15, color: const Color(0xFF0D9488)),
          const SizedBox(width: 5),
          Text(text, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }

  Future<void> _openBookingSheet({String? categoryId, Map<String, dynamic>? provider}) async {
    String selectedCatId = categoryId ??
        (_selectedCategoryId != 'all'
            ? _selectedCategoryId
            : (_categories.isNotEmpty ? _categories.first['id'].toString() : ''));
    final descCtrl = TextEditingController();
    final addressCtrl = TextEditingController(text: widget.addressLandmark);
    final phoneCtrl = TextEditingController(text: widget.customerPhone);
    final timeCtrl = TextEditingController(text: 'في أقرب وقت ممكن');
    final List<String> photoDataUrls = [];
    bool submitting = false;

    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          Future<void> pickPhoto(ImageSource src) async {
            if (photoDataUrls.length >= 4) return;
            final picked = await SafeCameraPicker.pickImage(source: src, maxWidth: 1200, imageQuality: 78);
            if (picked == null) return;
            final bytes = picked.bytes;
            final ext = picked.filePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
            setSheetState(() => photoDataUrls.add('data:$ext;base64,${base64Encode(bytes)}'));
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
                    provider != null
                        ? 'حجز خدمة مع: ${provider['display_name_ar']}'
                        : 'طلب فني من «اطلبها خدمات»',
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 12),
                  if (provider == null && _categories.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      value: _categories.any((c) => c['id'].toString() == selectedCatId)
                          ? selectedCatId
                          : _categories.first['id'].toString(),
                      decoration: const InputDecoration(
                        labelText: 'التخصص المطلوب',
                        border: OutlineInputBorder(),
                      ),
                      items: _categories
                          .map((c) => DropdownMenuItem(
                                value: c['id'].toString(),
                                child: Text((c['name_ar'] ?? '').toString()),
                              ))
                          .toList(),
                      onChanged: (v) => setSheetState(() => selectedCatId = v ?? selectedCatId),
                    ),
                    const SizedBox(height: 10),
                  ],
                  TextField(
                    controller: descCtrl,
                    maxLines: 3,
                    decoration: const InputDecoration(
                      labelText: 'وصف المشكلة أو الخدمة المطلوبة',
                      hintText: 'مثال: تسريب مياه في المطبخ / تركيب مفتاح تكييف...',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: addressCtrl,
                    decoration: const InputDecoration(
                      labelText: 'العنوان التفصيلي',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: phoneCtrl,
                          keyboardType: TextInputType.phone,
                          decoration: const InputDecoration(
                            labelText: 'رقم الهاتف للتواصل',
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: timeCtrl,
                          decoration: const InputDecoration(
                            labelText: 'الموعد المناسب',
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      OutlinedButton.icon(
                        onPressed: () => pickPhoto(ImageSource.gallery),
                        icon: const Icon(Icons.photo_library_outlined, size: 18),
                        label: Text('إرفاق صورة (${photoDataUrls.length}/4)'),
                      ),
                      const SizedBox(width: 8),
                      OutlinedButton.icon(
                        onPressed: () => pickPhoto(ImageSource.camera),
                        icon: const Icon(Icons.camera_alt_outlined, size: 18),
                        label: const Text('تصوير'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      icon: submitting
                          ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                          : const Icon(Icons.check_circle_outline),
                      label: Text(submitting ? 'جاري إرسال الطلب...' : 'تأكيد طلب الخدمة'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFF0D9488),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: submitting
                          ? null
                          : () async {
                              if (descCtrl.text.trim().length < 5 || addressCtrl.text.trim().length < 4) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(content: Text('يرجى كتابة وصف واضح للمشكلة والعنوان التفصيلي')),
                                );
                                return;
                              }
                              setSheetState(() => submitting = true);
                              try {
                                await widget.api.createHomeServiceRequest({
                                  'category_id': selectedCatId,
                                  if (provider != null) 'provider_id': provider['id'],
                                  'description': descCtrl.text.trim(),
                                  'address': addressCtrl.text.trim(),
                                  'customer_phone': phoneCtrl.text.trim(),
                                  'customer_name': widget.customerName,
                                  'zone_id': widget.selectedZoneId,
                                  'preferred_time': timeCtrl.text.trim().isEmpty ? 'في أقرب وقت' : timeCtrl.text.trim(),
                                  'photos': photoDataUrls,
                                });
                                if (!ctx.mounted) return;
                                Navigator.pop(ctx);
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(content: Text('تم إرسال طلب الخدمة بنجاح! يمكنك متابعته في تبويب «طلباتي»')),
                                );
                                _tabController.animateTo(1);
                                await _loadData();
                              } catch (e) {
                                setSheetState(() => submitting = false);
                                if (!context.mounted) return;
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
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
  }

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
                      star <= rating ? Icons.star_rounded : Icons.star_border_rounded,
                      color: Colors.amber,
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
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
            ElevatedButton(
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
                    const SnackBar(content: Text('تم تأكيد إتمام الخدمة وحفظ تقييمك بنجاح')),
                  );
                  await _loadData();
                } catch (e) {
                  if (!mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
                  );
                }
              },
              child: const Text('تأكيد وإرسال'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Container(
          color: Colors.white,
          child: TabBar(
            controller: _tabController,
            labelColor: const Color(0xFF0D9488),
            unselectedLabelColor: Colors.grey.shade600,
            indicatorColor: const Color(0xFF0D9488),
            tabs: [
              const Tab(icon: Icon(Icons.handyman_rounded, size: 18), text: 'اطلبها خدمات'),
              Tab(icon: const Icon(Icons.assignment_outlined, size: 18), text: 'طلباتي (${_myRequests.length})'),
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
                            ElevatedButton(onPressed: _loadData, child: const Text('إعادة المحاولة')),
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
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                colors: [Color(0xFF0F766E), Color(0xFF0D9488)],
                begin: Alignment.topRight,
                end: Alignment.bottomLeft,
              ),
              borderRadius: BorderRadius.circular(18),
            ),
            child: Row(
              children: [
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'اطلبها خدمات',
                        style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w900),
                      ),
                      SizedBox(height: 4),
                      Text(
                        'سباكة، كهرباء، نجارة، تكييف، أجهزة، نقاشة، تنظيف وعمالة — فنيون معتمدون في خدمتك',
                        style: TextStyle(color: Colors.white70, fontSize: 12, height: 1.35),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.white,
                    foregroundColor: const Color(0xFF0F766E),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: () => _openBookingSheet(),
                  child: const Text('اطلب فني', style: TextStyle(fontWeight: FontWeight.bold)),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _searchCtrl,
            decoration: InputDecoration(
              hintText: 'ابحث عن صنايعي أو تخصص (سباك، كهربائي، تكييف...)',
              prefixIcon: const Icon(Icons.search),
              filled: true,
              fillColor: Colors.white,
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: Colors.grey.shade300)),
              contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            ),
            onSubmitted: (_) => _reloadProvidersOnly(),
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 92,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                _buildCategoryPill('all', 'الكل', Icons.apps_rounded, _providers.length),
                ..._categories.map((cat) => _buildCategoryPill(
                      cat['id'].toString(),
                      (cat['name_ar'] ?? '').toString(),
                      _categoryIcon((cat['icon_key'] ?? '').toString()),
                      (cat['approved_providers_count'] as num?)?.toInt() ?? 0,
                    )),
              ],
            ),
          ),
          const SizedBox(height: 14),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                'الفنيون ومقدمو الخدمات المعتمدون (${_providers.length})',
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
              ),
              TextButton.icon(
                onPressed: () => _openBookingSheet(),
                icon: const Icon(Icons.bolt_rounded, size: 18),
                label: const Text('طلب سريع'),
              ),
            ],
          ),
          if (_providers.isEmpty)
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: Colors.grey.shade200),
              ),
              child: Column(
                children: [
                  const Icon(Icons.engineering_outlined, size: 42, color: Colors.grey),
                  const SizedBox(height: 8),
                  const Text(
                    'لا يوجد فنيون معتمدون في هذا التخصص حاليًا',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'يمكنك إرسال طلب عام وسنقوم بإسناده لأقرب فني معتمد فورًا',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                  ),
                  const SizedBox(height: 10),
                  ElevatedButton.icon(
                    onPressed: () => _openBookingSheet(),
                    icon: const Icon(Icons.send_rounded, size: 18),
                    label: const Text('أرسل طلب خدمة الآن'),
                    style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0D9488), foregroundColor: Colors.white),
                  ),
                ],
              ),
            )
          else
            ..._providers.map(_buildProviderCard),
        ],
      ),
    );
  }

  Widget _buildCategoryPill(String id, String label, IconData icon, int count) {
    final selected = _selectedCategoryId == id;
    return GestureDetector(
      onTap: () {
        setState(() => _selectedCategoryId = id);
        _reloadProvidersOnly();
      },
      child: Container(
        width: 96,
        margin: const EdgeInsets.only(left: 8),
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: selected ? const Color(0xFF0D9488) : Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: selected ? const Color(0xFF0D9488) : Colors.grey.shade200),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, color: selected ? Colors.white : const Color(0xFF0D9488), size: 24),
            const SizedBox(height: 5),
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.bold,
                color: selected ? Colors.white : Colors.black87,
              ),
            ),
            if (id != 'all')
              Text(
                '$count فني',
                style: TextStyle(fontSize: 10, color: selected ? Colors.white70 : Colors.grey.shade600),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildProviderCard(Map<String, dynamic> p) {
    final specs = (p['specialties'] as List?)?.map((e) => e.toString()).take(3).toList() ?? [];
    final isAvailable = p['is_available'] == true;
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
                  radius: 24,
                  backgroundColor: const Color(0xFF0D9488).withValues(alpha: 0.12),
                  backgroundImage: (p['avatar_url'] ?? '').toString().isNotEmpty
                      ? NetworkImage(_resolveMediaUrl(p['avatar_url'].toString()))
                      : null,
                  child: (p['avatar_url'] ?? '').toString().isEmpty
                      ? const Icon(Icons.handyman_rounded, color: Color(0xFF0D9488))
                      : null,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text((p['display_name_ar'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                      Text(
                        '${p['category_name_ar'] ?? ''} · ${p['zone_name'] ?? 'المنزلة'}',
                        style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                      ),
                    ],
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: isAvailable ? Colors.green.shade50 : Colors.grey.shade100,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    isAvailable ? 'متاح الآن' : 'مشغول',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      color: isAvailable ? Colors.green.shade800 : Colors.grey.shade600,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                const Icon(Icons.star_rounded, color: Colors.amber, size: 16),
                Text(' ${p['rating_avg'] ?? 5.0}  ·  ', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
                const Icon(Icons.payments_outlined, size: 15, color: Color(0xFF0D9488)),
                Text(' المعاينة ${p['inspection_fee'] ?? 0} ج.م  ·  ', style: const TextStyle(fontSize: 12)),
                Expanded(
                  child: Text(
                    '${p['working_hours'] ?? ''}',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11, color: Colors.grey.shade600),
                  ),
                ),
              ],
            ),
            if (specs.isNotEmpty) ...[
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: specs
                    .map((s) => Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF1F5F9),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Text(s, style: const TextStyle(fontSize: 11)),
                        ))
                    .toList(),
              ),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => _openProviderDetails(p),
                    child: const Text('التفاصيل وأعماله'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF0D9488), foregroundColor: Colors.white),
                    onPressed: () => _openBookingSheet(
                      categoryId: (p['category_id'] ?? '').toString(),
                      provider: p,
                    ),
                    child: const Text('احجز الآن'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMyRequestsTab() {
    if (_myRequests.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.assignment_outlined, size: 48, color: Colors.grey),
              const SizedBox(height: 10),
              const Text('لا توجد طلبات خدمات سابقة بعد', style: TextStyle(fontWeight: FontWeight.bold)),
              const SizedBox(height: 10),
              ElevatedButton(
                onPressed: () => _openBookingSheet(),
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
          final canConfirm = ['accepted', 'on_the_way', 'in_progress'].contains(st) ||
              (st == 'completed' && r['customer_rating'] == null);

          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        '${r['request_number'] ?? ''} · ${r['category_name_ar'] ?? ''}',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: (badge['color'] as Color).withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                          badge['label'].toString(),
                          style: TextStyle(color: badge['color'] as Color, fontWeight: FontWeight.bold, fontSize: 11),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text((r['description'] ?? '').toString(), style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 4),
                  Text(
                    'العنوان: ${r['address'] ?? ''} · الموعد: ${r['preferred_time'] ?? ''}',
                    style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                  ),
                  if (r['provider_name'] != null) ...[
                    const SizedBox(height: 6),
                    Text(
                      'الفني المسند: ${r['provider_name']} (${r['provider_phone'] ?? ''})',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFF0F766E)),
                    ),
                  ],
                  if (r['quoted_price'] != null || r['final_price'] != null) ...[
                    const SizedBox(height: 4),
                    Text(
                      'التكلفة: ${r['final_price'] ?? r['quoted_price']} ج.م',
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold),
                    ),
                  ],
                  if ((r['price_status'] ?? '').toString() == 'pending_approval') ...[
                    const SizedBox(height: 8),
                    Text('الصنايعي حدد سعر الخدمة ${r['quoted_price'] ?? ''} ج.م — توافق؟',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        Expanded(
                          child: ElevatedButton(
                            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF16A34A), foregroundColor: Colors.white),
                            onPressed: () async {
                              try {
                                await widget.api.decideHomeServicePrice(r['id'].toString(), approve: true);
                                await _loadData();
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
                                await widget.api.decideHomeServicePrice(r['id'].toString(), approve: false);
                                await _loadData();
                              } catch (_) {}
                            },
                            child: const Text('رفض السعر', style: TextStyle(color: Colors.red)),
                          ),
                        ),
                      ],
                    ),
                  ],
                  if ((r['completion_otp'] ?? '').toString().isNotEmpty && st != 'completed' && st != 'cancelled') ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF3C7),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        'كود تأكيد انتهاء الخدمة للفني (OTP): ${r['completion_otp']}',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: Color(0xFF92400E)),
                      ),
                    ),
                  ],
                  if (canCancel || canConfirm) ...[
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        if (canConfirm)
                          Expanded(
                            child: ElevatedButton(
                              style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF16A34A), foregroundColor: Colors.white),
                              onPressed: () => _openConfirmAndRateDialog(r),
                              child: Text(st == 'completed' ? 'تقييم الفني' : 'تأكيد إتمام الخدمة'),
                            ),
                          ),
                        if (canConfirm && canCancel) const SizedBox(width: 8),
                        if (canCancel)
                          OutlinedButton(
                            onPressed: () async {
                              try {
                                await widget.api.cancelHomeServiceRequest(r['id'].toString());
                                await _loadData();
                              } catch (_) {}
                            },
                            child: const Text('إلغاء الطلب', style: TextStyle(color: Colors.red)),
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
