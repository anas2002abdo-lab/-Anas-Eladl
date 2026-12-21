import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api_client.dart';
import '../core/config.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/safe_camera_picker.dart';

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

class _ServiceProviderHomeScreenState extends State<ServiceProviderHomeScreen> with SingleTickerProviderStateMixin {
  late TabController _tabs;
  final _picker = ImagePicker();
  late Map<String, dynamic> _profile;
  List<Map<String, dynamic>> _requests = [];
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
  List<String> _portfolioUrls = [];

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 2, vsync: this);
    _profile = Map<String, dynamic>.from(widget.provider);
    _initControllers();
    _loadAll();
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
  }

  @override
  void dispose() {
    _tabs.dispose();
    _displayNameCtrl.dispose();
    _zoneCtrl.dispose();
    _addressCtrl.dispose();
    _hoursCtrl.dispose();
    _feeCtrl.dispose();
    _pricingNotesCtrl.dispose();
    _specialtiesCtrl.dispose();
    _bioCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() => _loading = true);
    try {
      final results = await Future.wait([
        widget.api.fetchMyServiceProviderProfile(),
        widget.api.fetchMyServiceProviderRequests(),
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
        }
        _requests = freshReqs;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _saveProfile() async {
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

  Widget _buildRequestsTab() {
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
                      Text('${r['request_number'] ?? ''} · ${r['category_name_ar'] ?? ''}',
                          style: const TextStyle(fontWeight: FontWeight.w800)),
                      Chip(label: Text(_statusAr(st), style: const TextStyle(fontSize: 11))),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text((r['description'] ?? '').toString()),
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
                      if (st == 'assigned' || st == 'pending')
                        ElevatedButton(
                          onPressed: () => _advanceStatus(r, 'accepted'),
                          child: const Text('قبول الطلب'),
                        ),
                      if (st == 'accepted')
                        ElevatedButton(
                          onPressed: () => _advanceStatus(r, 'on_the_way'),
                          child: const Text('أنا في الطريق'),
                        ),
                      if (st == 'on_the_way')
                        ElevatedButton(
                          onPressed: () => _advanceStatus(r, 'in_progress'),
                          child: const Text('بدء التنفيذ'),
                        ),
                      if (st == 'in_progress' || st == 'on_the_way' || st == 'accepted')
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
          onChanged: (v) => setState(() => _isAvailable = v),
          title: const Text('متاح لاستقبال طلبات جديدة الآن', style: TextStyle(fontWeight: FontWeight.bold)),
          subtitle: Text(_isAvailable ? 'حسابك ظاهر للعملاء كفني متاح' : 'حسابك في وضع مشغول مؤقتًا'),
        ),
        const SizedBox(height: 10),
        TextField(controller: _displayNameCtrl, decoration: const InputDecoration(labelText: 'الاسم الظاهر للعملاء', border: OutlineInputBorder())),
        const SizedBox(height: 10),
        TextField(controller: _specialtiesCtrl, decoration: const InputDecoration(labelText: 'التخصصات (مفصولة بفاصلة)', border: OutlineInputBorder())),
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
