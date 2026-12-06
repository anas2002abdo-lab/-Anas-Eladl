import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';

class MarketWalletScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final String customerName;
  final String customerPhone;
  final String selectedZoneId;
  final Future<void> Function() onRefresh;

  const MarketWalletScreen({
    super.key,
    required this.api,
    required this.bootstrap,
    this.customerName = '',
    this.customerPhone = '',
    this.selectedZoneId = 'zn_city_center',
    required this.onRefresh,
  });

  @override
  State<MarketWalletScreen> createState() => _MarketWalletScreenState();
}

class _MarketWalletScreenState extends State<MarketWalletScreen> {
  final TextEditingController _titleCtrl = TextEditingController();
  final TextEditingController _priceCtrl = TextEditingController(text: '350');
  final TextEditingController _descCtrl = TextEditingController();
  Uint8List? _mktPhotoBytes;
  String? _mktImageDataUrl;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _recoverLostPhoto();
  }

  Future<void> _recoverLostPhoto() async {
    final lost = await SafeCameraPicker.recoverLostImage(expectedTargetKey: 'market_photo');
    if (lost != null && mounted) {
      setState(() {
        _mktPhotoBytes = lost.bytes;
        _mktImageDataUrl = lost.dataUrl;
      });
    }
  }

  Future<void> _pickMarketPhoto(ImageSource source) async {
    try {
      final result = await SafeCameraPicker.pickImage(
        source: source,
        targetKey: 'market_photo',
        maxWidth: 1000,
        maxHeight: 1000,
        imageQuality: 76,
      );
      if (result == null || !mounted) return;
      setState(() {
        _mktPhotoBytes = result.bytes;
        _mktImageDataUrl = result.dataUrl;
      });
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر فتح الكاميرا أو قراءة الصورة، تأكد من منح صلاحية الكاميرا وحاول مرة أخرى')),
        );
      }
    }
  }

  String _formatRelativeTime(dynamic createdAtRaw) {
    final raw = (createdAtRaw ?? '').toString().trim();
    if (raw.isEmpty) return 'منشور حديث';
    final normalized = raw.contains('T') ? raw : '${raw.replaceFirst(' ', 'T')}Z';
    final dt = DateTime.tryParse(normalized);
    if (dt == null) return 'منشور حديث';
    final diff = DateTime.now().toUtc().difference(dt.toUtc());
    if (diff.inMinutes < 2) return 'الآن';
    if (diff.inMinutes < 60) return 'منذ ${diff.inMinutes} دقيقة';
    if (diff.inHours < 24) return 'منذ ${diff.inHours} ساعة';
    if (diff.inDays < 7) return 'منذ ${diff.inDays} يوم';
    return '${dt.day}/${dt.month}/${dt.year}';
  }

  Widget _buildSocialPostImage(dynamic imageUrlRaw, String title, String category, dynamic price) {
    final imageUrl = (imageUrlRaw ?? '').toString().trim();
    if (imageUrl.startsWith('data:image') && imageUrl.contains(',')) {
      try {
        final b64 = imageUrl.split(',').last;
        final bytes = base64Decode(b64);
        return Image.memory(bytes, width: double.infinity, height: 230, fit: BoxFit.cover);
      } catch (_) {}
    }
    if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
      return Image.network(
        imageUrl,
        width: double.infinity,
        height: 230,
        fit: BoxFit.cover,
        errorBuilder: (_, __, ___) => const SizedBox.shrink(),
      );
    }
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.symmetric(horizontal: 14),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
      decoration: BoxDecoration(
        gradient: const LinearGradient(colors: [Color(0xFFFFF7ED), Color(0xFFFFEDD5)]),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFFED7AA)),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(category, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Color(0xFF9A3412))),
                const SizedBox(height: 2),
                Text(title, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: Color(0xFF0F172A))),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Text('$price ج.م', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900, color: Color(0xFFEA580C))),
        ],
      ),
    );
  }

  Future<void> _launchExternal(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) return;
    try {
      final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!ok && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('تعذر فتح الرابط الخارجي على هذا الجهاز')));
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('تعذر فتح التطبيق المطلوب')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final listings = (widget.bootstrap['market'] as List?) ?? [];
    final parcels = (widget.bootstrap['parcels'] as List?) ?? [];

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('نشر إعلان في سوق اطلبها (C2C)', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                const SizedBox(height: 10),
                TextField(controller: _titleCtrl, decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'اسم السلعة')),
                const SizedBox(height: 10),
                TextField(controller: _priceCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'السعر بالجنيه')),
                const SizedBox(height: 10),
                TextField(controller: _descCtrl, maxLines: 2, decoration: const InputDecoration(border: OutlineInputBorder(), labelText: 'وصف المنتج وحالته')),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFEA580C), foregroundColor: Colors.white),
                        onPressed: () => _pickMarketPhoto(ImageSource.camera),
                        icon: const Icon(Icons.camera_alt_outlined, size: 18),
                        label: const Text('تصوير المنتج', style: TextStyle(fontSize: 12)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _pickMarketPhoto(ImageSource.gallery),
                        icon: const Icon(Icons.photo_library_outlined, size: 18),
                        label: const Text('من المعرض', style: TextStyle(fontSize: 12)),
                      ),
                    ),
                  ],
                ),
                if (_mktPhotoBytes != null) ...[
                  const SizedBox(height: 10),
                  Stack(
                    children: [
                      ClipRRect(
                        borderRadius: BorderRadius.circular(10),
                        child: Image.memory(_mktPhotoBytes!, height: 150, width: double.infinity, fit: BoxFit.cover),
                      ),
                      Positioned(
                        top: 6,
                        left: 6,
                        child: InkWell(
                          onTap: () => setState(() {
                            _mktPhotoBytes = null;
                            _mktImageDataUrl = null;
                          }),
                          child: Container(
                            padding: const EdgeInsets.all(6),
                            decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
                            child: const Icon(Icons.close, color: Colors.white, size: 16),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 10),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFEA580C), foregroundColor: Colors.white, minimumSize: const Size.fromHeight(44)),
                  onPressed: _submitting
                      ? null
                      : () async {
                          if (_titleCtrl.text.trim().isEmpty) return;
                          setState(() => _submitting = true);
                          try {
                            final zones = (widget.bootstrap['zones'] as List?) ?? [];
                            final zoneObj = zones.cast<Map<String, dynamic>?>().firstWhere(
                                  (z) => z?['id']?.toString() == widget.selectedZoneId,
                                  orElse: () => zones.isNotEmpty && zones.first is Map ? Map<String, dynamic>.from(zones.first as Map) : null,
                                );
                            await widget.api.createMarketListing({
                              if (widget.customerName.isNotEmpty) 'seller_name': widget.customerName,
                              if (widget.customerPhone.isNotEmpty) 'seller_phone': widget.customerPhone,
                              'category_ar': 'منتجات يدوية ومنزلية',
                              'title': _titleCtrl.text.trim(),
                              'description': _descCtrl.text.trim().isNotEmpty ? _descCtrl.text.trim() : 'حالة ممتازة — المعاينة في المنزلة',
                              'price': double.tryParse(_priceCtrl.text) ?? 350,
                              'zone_name': zoneObj?['name_ar']?.toString() ?? 'وسط مدينة المنزلة',
                              'image_url': _mktImageDataUrl ?? '',
                            });
                            _titleCtrl.clear();
                            _descCtrl.clear();
                            setState(() {
                              _mktPhotoBytes = null;
                              _mktImageDataUrl = null;
                            });
                            await widget.onRefresh();
                          } finally {
                            if (mounted) setState(() => _submitting = false);
                          }
                        },
                  child: const Text('نشر الإعلان الآن'),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        const Text('منشورات سوق اطلبها', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
        const SizedBox(height: 8),
        if (listings.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(20),
              child: Center(
                child: Text('لا توجد منشورات في سوق اطلبها حاليًا — كن أول من ينشر إعلانًا!', style: TextStyle(color: Colors.black54)),
              ),
            ),
          )
        else
          ...listings.map((raw) {
            final m = Map<String, dynamic>.from(raw as Map);
            final sellerName = (m['seller_name'] ?? 'مستخدم اطلبها').toString().trim();
            final sellerInitial = sellerName.isNotEmpty ? String.fromCharCode(sellerName.runes.first) : 'ع';
            final rawPhone = (m['seller_phone'] ?? '').toString().replaceAll(RegExp(r'\D'), '');
            final waPhone = rawPhone.startsWith('01') ? '2$rawPhone' : rawPhone;
            final title = (m['title'] ?? '').toString();
            final desc = (m['description'] ?? '').toString();
            final price = m['price'] ?? 0;
            final zoneName = (m['zone_name'] ?? '').toString();
            final categoryAr = (m['category_ar'] ?? '').toString();
            final conditionLabel = m['condition'] == 'new' ? 'جديد' : 'مستعمل';
            final isNegotiable = m['is_negotiable'] == true || m['is_negotiable'] == 1;
            final timeText = _formatRelativeTime(m['created_at']);

            return Card(
              margin: const EdgeInsets.only(bottom: 14),
              clipBehavior: Clip.antiAlias,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: BorderSide(color: Colors.grey.shade200),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Post Header
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 14, 14, 10),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        CircleAvatar(
                          radius: 21,
                          backgroundColor: const Color(0xFFEA580C),
                          child: Text(sellerInitial, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16)),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '$sellerName · $conditionLabel',
                                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: Color(0xFF0F172A)),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                '$timeText · $zoneName · $categoryAr',
                                style: TextStyle(fontSize: 11.5, color: Colors.grey.shade600),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              '$price ج.م',
                              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: Color(0xFFEA580C)),
                            ),
                            if (isNegotiable)
                              const Text(
                                'قابل للتفاوض',
                                style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: Color(0xFF0D9488)),
                              ),
                          ],
                        ),
                      ],
                    ),
                  ),

                  // Post Caption
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 0, 14, 10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(title, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: Color(0xFF0F172A))),
                        if (desc.trim().isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(desc, style: TextStyle(fontSize: 13, height: 1.45, color: Colors.grey.shade800)),
                        ],
                      ],
                    ),
                  ),

                  // Post Media
                  _buildSocialPostImage(m['image_url'], title, categoryAr, price),
                  const SizedBox(height: 8),

                  // Social Action Footer
                  const Divider(height: 1),
                  Row(
                    children: [
                      Expanded(
                        child: TextButton.icon(
                          onPressed: rawPhone.length >= 8 ? () => _launchExternal('tel:${m['seller_phone']}') : null,
                          icon: const Icon(Icons.phone_outlined, size: 18, color: Color(0xFFEA580C)),
                          label: const Text('اتصال', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
                        ),
                      ),
                      Expanded(
                        child: TextButton.icon(
                          onPressed: waPhone.length >= 10
                              ? () {
                                  final msg = Uri.encodeComponent('مرحبًا، استفسار بخصوص إعلانك على سوق اطلبها: $title');
                                  _launchExternal('https://wa.me/$waPhone?text=$msg');
                                }
                              : null,
                          icon: const Icon(Icons.chat_outlined, size: 18, color: Color(0xFF059669)),
                          label: const Text('واتساب', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
                        ),
                      ),
                      Expanded(
                        child: TextButton.icon(
                          onPressed: () {
                            final shareText = '$title — $price ج.م\n$desc\nالمنطقة: $zoneName${rawPhone.isNotEmpty ? '\nللتواصل: ${m['seller_phone']}' : ''}';
                            Clipboard.setData(ClipboardData(text: shareText));
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(content: Text('تم نسخ تفاصيل المنشور للمشاركة')),
                            );
                          },
                          icon: const Icon(Icons.share_outlined, size: 18, color: Color(0xFF475569)),
                          label: const Text('مشاركة', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            );
          }),
        const SizedBox(height: 14),
        const Text('طرودي النشطة', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
        ...parcels.take(5).map((p) => Card(
              child: ListTile(
                title: Text('${p['delivery_number']} · ${p['item_category']}'),
                subtitle: Text('OTP: ${p['delivery_otp']} · الحالة: ${p['status']}'),
                trailing: Text('${p['delivery_fee']} ج.م'),
              ),
            )),
      ],
    );
  }
}
