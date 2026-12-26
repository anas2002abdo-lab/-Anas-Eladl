import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:share_plus/share_plus.dart';

import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/cached_catalog_image.dart';

/// سوق اطلبها (بيع المستعمل C2C) — التصميم المعتمد بالصور:
/// الصفحة تفتح على المنشورات الأول، زر «إعلاناتي» فوق جنب العنوان،
/// وزر «انشر إعلانك» ثابت تحت يفتح استمارة النشر.
/// التواصل محادثة داخل التطبيق فقط — مفيش اتصال ولا واتساب ولا رقم بائع.
const _kRed = Color(0xFFD92323);
const _kOrange = Color(0xFFF97316);
const _kGradient = LinearGradient(colors: [_kRed, _kOrange]);
const _kCategories = ['الكل', 'موبايلات', 'أجهزة', 'أثاث', 'أخرى'];
const _kConditions = <String, String>{
  'used': 'مستعمل',
  'good': 'حالة جيدة',
  'like_new': 'كسر زيرو',
  'new': 'جديد',
};

String _conditionLabel(dynamic raw) => _kConditions[(raw ?? '').toString()] ?? 'مستعمل';

String _priceText(dynamic raw) {
  final v = raw is num ? raw : num.tryParse((raw ?? '').toString()) ?? 0;
  final s = v == v.roundToDouble() ? v.toInt().toString() : v.toString();
  final buf = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0 && !s.contains('.')) buf.write(',');
    buf.write(s[i]);
  }
  return buf.toString();
}

String _relativeTime(dynamic raw) {
  final s = (raw ?? '').toString().trim();
  if (s.isEmpty) return 'منذ قليل';
  final dt = DateTime.tryParse(s.contains('T') ? s : '${s.replaceFirst(' ', 'T')}Z');
  if (dt == null) return 'منذ قليل';
  final diff = DateTime.now().toUtc().difference(dt.toUtc());
  if (diff.inMinutes < 2) return 'الآن';
  if (diff.inMinutes < 60) return 'منذ ${diff.inMinutes} دقيقة';
  if (diff.inHours < 24) return 'منذ ${diff.inHours} ساعة';
  if (diff.inDays < 7) return 'منذ ${diff.inDays} يوم';
  return '${dt.day}/${dt.month}/${dt.year}';
}

List<String> _listingImages(Map<String, dynamic> m) {
  final imgs = m['images'];
  if (imgs is List) {
    final urls = imgs.map((e) => e.toString().trim()).where((e) => e.isNotEmpty).toList();
    if (urls.isNotEmpty) return urls;
  }
  final single = (m['image_url'] ?? '').toString().trim();
  return single.isEmpty ? const [] : [single];
}

Widget _marketImage(String url, {double? height, BoxFit fit = BoxFit.cover}) {
  if (url.startsWith('data:image') && url.contains(',')) {
    try {
      return Image.memory(base64Decode(url.split(',').last),
          width: double.infinity, height: height, fit: fit);
    } catch (_) {}
  }
  final resolved = OtlobhaCustomerApi.resolveMediaUrl(url);
  if (resolved.startsWith('http://') || resolved.startsWith('https://')) {
    return CachedCatalogImage(resolved,
        width: double.infinity,
        height: height,
        fit: fit,
        cacheWidth: 900,
        errorBuilder: (_, __, ___) => _imagePlaceholder(height));
  }
  return _imagePlaceholder(height);
}

Widget _imagePlaceholder(double? height) => Container(
      width: double.infinity,
      height: height,
      color: const Color(0xFFFFF7ED),
      child: const Icon(Icons.image_outlined, size: 44, color: Color(0xFFFDBA74)),
    );

void _snack(BuildContext context, String msg) {
  if (!context.mounted) return;
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
}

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
  List<Map<String, dynamic>> _listings = [];
  bool _loading = true;
  String? _error;
  String _category = 'الكل';
  final _searchCtrl = TextEditingController();
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    final boot = widget.bootstrap['market'];
    if (boot is List) {
      _listings = boot.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final items = await widget.api.getMarketListings(
        q: _searchCtrl.text,
        category: _category == 'الكل' ? '' : _category,
      );
      if (!mounted) return;
      setState(() {
        _listings = items;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        if (_listings.isEmpty) _error = e.toString();
      });
    }
  }

  Future<void> _toggleLike(Map<String, dynamic> m) async {
    final id = (m['id'] ?? '').toString();
    if (id.isEmpty) return;
    final wasLiked = m['liked_by_me'] == true;
    final wasCount = (m['likes_count'] as num?)?.toInt() ?? 0;
    setState(() {
      m['liked_by_me'] = !wasLiked;
      m['likes_count'] = wasCount + (wasLiked ? -1 : 1);
    });
    try {
      final res = await widget.api.toggleMarketLike(id);
      if (!mounted) return;
      setState(() {
        m['liked_by_me'] = res['liked'] == true;
        m['likes_count'] = (res['likes_count'] as num?)?.toInt() ?? m['likes_count'];
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        m['liked_by_me'] = wasLiked;
        m['likes_count'] = wasCount;
      });
      _snack(context, e.toString());
    }
  }

  Future<void> _openChat(Map<String, dynamic> m) async {
    if (m['is_mine'] == true) {
      _snack(context, 'ده إعلانك أنت — هتلاقيه في «إعلاناتي»');
      return;
    }
    try {
      final res = await widget.api.openMarketChat((m['id'] ?? '').toString());
      final chatId = (res['chat_id'] ?? res['id'] ?? '').toString();
      if (chatId.isEmpty || !mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => _MarketChatScreen(
          api: widget.api,
          chatId: chatId,
          title: (m['seller_name'] ?? 'البائع').toString(),
          subtitle: (m['title'] ?? '').toString(),
          myName: widget.customerName,
        ),
      ));
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    }
  }

  Future<void> _share(Map<String, dynamic> m) async {
    final text = '${m['title']} — ${_priceText(m['price'])} ج.م'
        '${m['is_negotiable'] == true ? ' (قابل للتفاوض)' : ''}\n'
        '${m['zone_name'] ?? ''} · ${_conditionLabel(m['condition'])}\n'
        'شوفه على سوق اطلبها، والتواصل بالمحادثة جوه التطبيق.';
    try {
      await SharePlus.instance.share(ShareParams(text: text, subject: 'سوق اطلبها'));
    } catch (_) {
      if (mounted) _snack(context, 'تعذر فتح المشاركة على هذا الجهاز');
    }
  }

  Future<void> _report(Map<String, dynamic> m) async {
    const reasons = ['إعلان نصب أو احتيال', 'بيطلب التواصل بره التطبيق', 'صور أو وصف مضلل', 'سلعة ممنوعة', 'سبب تاني'];
    final reason = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Padding(
            padding: EdgeInsets.all(16),
            child: Text('بلاغ عن الإعلان', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
          ),
          for (final r in reasons)
            ListTile(title: Text(r), onTap: () => Navigator.pop(ctx, r)),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (reason == null || !mounted) return;
    try {
      await widget.api.reportMarketListing((m['id'] ?? '').toString(), reason);
      if (mounted) _snack(context, 'وصل بلاغك لإدارة السوق، شكرًا ليك');
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    }
  }

  Future<void> _openDetail(Map<String, dynamic> m) async {
    var listing = m;
    try {
      // List carries one thumbnail; detail fetches all images.
      listing = {...m, ...await widget.api.getMarketListing((m['id'] ?? '').toString())};
    } catch (_) {}
    if (!mounted) return;
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => _ListingDetailScreen(
        listing: listing,
        onLike: () => _toggleLike(m),
        onChat: () => _openChat(m),
        onShare: () => _share(m),
        onReport: () => _report(m),
      ),
    ));
    if (mounted) setState(() {});
  }

  Future<void> _openPostForm([Map<String, dynamic>? editing]) async {
    final done = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => _MarketPostFormScreen(
        api: widget.api,
        bootstrap: widget.bootstrap,
        selectedZoneId: widget.selectedZoneId,
        editing: editing,
      ),
    ));
    if (done == true) {
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFFFBF7),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 110),
          children: [
            Row(children: [
              const Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('سوق اطلبها',
                      style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900, color: Color(0xFF1F2937))),
                  SizedBox(height: 2),
                  Text('بيع واشتري الحاجات المستعملة بسهولة وأمان',
                      style: TextStyle(fontSize: 12.5, color: Color(0xFF6B7280))),
                ]),
              ),
              IconButton(
                tooltip: 'محادثاتي',
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                  builder: (_) => _MarketChatsScreen(api: widget.api, myName: widget.customerName),
                )),
                icon: const Icon(Icons.chat_bubble_outline_rounded, color: _kRed),
              ),
              const SizedBox(width: 4),
              DecoratedBox(
                decoration: BoxDecoration(gradient: _kGradient, borderRadius: BorderRadius.circular(999)),
                child: TextButton.icon(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                    builder: (_) => _MyListingsScreen(
                      api: widget.api,
                      bootstrap: widget.bootstrap,
                      selectedZoneId: widget.selectedZoneId,
                      customerName: widget.customerName,
                      onChanged: _load,
                    ),
                  )),
                  style: TextButton.styleFrom(foregroundColor: Colors.white),
                  icon: const Icon(Icons.list_alt_rounded, size: 18),
                  label: const Text('إعلاناتي', style: TextStyle(fontWeight: FontWeight.w800)),
                ),
              ),
            ]),
            const SizedBox(height: 14),
            TextField(
              controller: _searchCtrl,
              onChanged: (_) {
                _debounce?.cancel();
                _debounce = Timer(const Duration(milliseconds: 400), _load);
              },
              decoration: InputDecoration(
                hintText: 'دوّر على حاجة مستعملة...',
                prefixIcon: const Icon(Icons.search_rounded, color: _kOrange),
                filled: true,
                fillColor: Colors.white,
                border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: Color(0xFFF1E4D8))),
                enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(16), borderSide: const BorderSide(color: Color(0xFFF1E4D8))),
              ),
            ),
            const SizedBox(height: 12),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                for (final c in _kCategories) ...[
                  _CategoryChip(
                    label: c,
                    selected: _category == c,
                    onTap: () {
                      setState(() => _category = c);
                      _load();
                    },
                  ),
                  const SizedBox(width: 8),
                ],
              ]),
            ),
            const SizedBox(height: 16),
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              const Text('أحدث الإعلانات',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900, color: Color(0xFF1F2937))),
              Text('${_listings.length} إعلان قريب منك',
                  style: const TextStyle(fontSize: 12, color: Color(0xFF6B7280))),
            ]),
            const SizedBox(height: 10),
            if (_loading && _listings.isEmpty)
              const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: _kOrange)))
            else if (_error != null)
              _EmptyBox(text: _error!, actionLabel: 'حاول تاني', onAction: _load)
            else if (_listings.isEmpty)
              const _EmptyBox(text: 'مفيش إعلانات هنا لسه — كن أول من ينشر إعلانًا!')
            else
              for (final m in _listings)
                _ListingCard(
                  listing: m,
                  onLike: () => _toggleLike(m),
                  onChat: () => _openChat(m),
                  onShare: () => _share(m),
                  onReport: () => _report(m),
                  onOpen: () => _openDetail(m),
                ),
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: _kGradient,
              borderRadius: BorderRadius.circular(999),
              boxShadow: [BoxShadow(color: _kOrange.withValues(alpha: 0.35), blurRadius: 16, offset: const Offset(0, 6))],
            ),
            child: ElevatedButton.icon(
              onPressed: () => _openPostForm(),
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.transparent,
                shadowColor: Colors.transparent,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(54),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
              ),
              icon: const Icon(Icons.add_circle_rounded),
              label: const Text('انشر إعلانك', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
            ),
          ),
        ),
      ),
    );
  }
}

class _CategoryChip extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onTap;
  const _CategoryChip({required this.label, required this.selected, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final icons = {
      'الكل': Icons.grid_view_rounded,
      'موبايلات': Icons.smartphone_rounded,
      'أجهزة': Icons.tv_rounded,
      'أثاث': Icons.chair_rounded,
      'أخرى': Icons.more_horiz_rounded,
    };
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        decoration: BoxDecoration(
          gradient: selected ? _kGradient : null,
          color: selected ? null : Colors.white,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: selected ? Colors.transparent : const Color(0xFFE7DDD3)),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(icons[label], size: 17, color: selected ? Colors.white : const Color(0xFF6B7280)),
          const SizedBox(width: 6),
          Text(label,
              style: TextStyle(
                  fontWeight: FontWeight.w800, color: selected ? Colors.white : const Color(0xFF374151))),
        ]),
      ),
    );
  }
}

class _EmptyBox extends StatelessWidget {
  final String text;
  final String? actionLabel;
  final VoidCallback? onAction;
  const _EmptyBox({required this.text, this.actionLabel, this.onAction});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(28),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(18)),
        child: Column(children: [
          const Icon(Icons.storefront_outlined, size: 44, color: Color(0xFFFDBA74)),
          const SizedBox(height: 10),
          Text(text, textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFF6B7280))),
          if (actionLabel != null) ...[
            const SizedBox(height: 12),
            OutlinedButton(onPressed: onAction, child: Text(actionLabel!)),
          ],
        ]),
      );
}

class _Badge extends StatelessWidget {
  final String text;
  final IconData? icon;
  final Color color;
  const _Badge({required this.text, this.icon, this.color = const Color(0xFF374151)});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
        decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.92), borderRadius: BorderRadius.circular(999)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          if (icon != null) ...[Icon(icon, size: 13, color: color), const SizedBox(width: 4)],
          Text(text, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: color)),
        ]),
      );
}

class _ListingCard extends StatelessWidget {
  final Map<String, dynamic> listing;
  final VoidCallback onLike;
  final VoidCallback onChat;
  final VoidCallback onShare;
  final VoidCallback onReport;
  final VoidCallback onOpen;
  const _ListingCard({
    required this.listing,
    required this.onLike,
    required this.onChat,
    required this.onShare,
    required this.onReport,
    required this.onOpen,
  });

  @override
  Widget build(BuildContext context) {
    final m = listing;
    final images = _listingImages(m);
    final liked = m['liked_by_me'] == true;
    final likes = (m['likes_count'] as num?)?.toInt() ?? 0;
    final negotiable = m['is_negotiable'] == true || m['is_negotiable'] == 1;
    return Card(
      margin: const EdgeInsets.only(bottom: 16),
      clipBehavior: Clip.antiAlias,
      elevation: 1,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Stack(children: [
          InkWell(
            onTap: onOpen,
            child: images.isEmpty ? _imagePlaceholder(210) : _marketImage(images.first, height: 210),
          ),
          PositionedDirectional(
            top: 10,
            start: 10,
            child: _Badge(
                text: _conditionLabel(m['condition']),
                icon: Icons.verified_rounded,
                color: const Color(0xFF0D9488)),
          ),
          PositionedDirectional(
            top: 10,
            end: 10,
            child: _Badge(text: _relativeTime(m['approved_at'] ?? m['created_at']), icon: Icons.schedule_rounded),
          ),
          if (((m['image_count'] as num?)?.toInt() ?? images.length) > 1)
            PositionedDirectional(
              bottom: 10,
              end: 10,
              child: _Badge(text: '${(m['image_count'] as num?)?.toInt() ?? images.length} صور', icon: Icons.photo_library_rounded),
            ),
        ]),
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 4),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                InkWell(
                  onTap: onOpen,
                  child: Text((m['title'] ?? '').toString(),
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: Color(0xFF1F2937))),
                ),
                const SizedBox(height: 4),
                Row(children: [
                  const Icon(Icons.place_outlined, size: 14, color: Color(0xFF9CA3AF)),
                  const SizedBox(width: 3),
                  Expanded(
                    child: Text('${m['zone_name'] ?? ''} · ${m['category_ar'] ?? ''}',
                        style: const TextStyle(fontSize: 12, color: Color(0xFF6B7280))),
                  ),
                ]),
                if ((m['description'] ?? '').toString().trim().isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text((m['description'] ?? '').toString(),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12.5, height: 1.45, color: Color(0xFF4B5563))),
                ],
              ]),
            ),
            const SizedBox(width: 10),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text('${_priceText(m['price'])} ج.م',
                  style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900, color: Color(0xFFEA580C))),
              Text(negotiable ? 'قابل للتفاوض' : 'نهائي',
                  style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: negotiable ? const Color(0xFF0D9488) : const Color(0xFF6B7280))),
            ]),
          ]),
        ),
        Container(
          margin: const EdgeInsets.fromLTRB(10, 8, 10, 10),
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(color: const Color(0xFFFFF1F2), borderRadius: BorderRadius.circular(16)),
          child: Row(children: [
            DecoratedBox(
              decoration: BoxDecoration(gradient: _kGradient, borderRadius: BorderRadius.circular(999)),
              child: TextButton.icon(
                onPressed: onChat,
                style: TextButton.styleFrom(
                    foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8)),
                icon: const Icon(Icons.chat_bubble_rounded, size: 17),
                label: const Text('محادثة', style: TextStyle(fontWeight: FontWeight.w900)),
              ),
            ),
            const Spacer(),
            TextButton.icon(
              onPressed: onLike,
              icon: Icon(liked ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                  size: 20, color: liked ? _kRed : const Color(0xFF9CA3AF)),
              label: Text('$likes',
                  style: TextStyle(fontWeight: FontWeight.w800, color: liked ? _kRed : const Color(0xFF4B5563))),
            ),
            TextButton.icon(
              onPressed: onShare,
              icon: const Icon(Icons.share_outlined, size: 19, color: Color(0xFF9F1239)),
              label: const Text('مشاركة',
                  style: TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF9F1239))),
            ),
            IconButton(
              tooltip: 'بلاغ',
              onPressed: onReport,
              icon: const Icon(Icons.flag_outlined, size: 19, color: Color(0xFF9CA3AF)),
            ),
          ]),
        ),
      ]),
    );
  }
}

/// استمارة نشر/تعديل إعلان — صور متعددة (حتى 5) تصوير/معرض مع معاينة وحذف.
class _MarketPostFormScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final String selectedZoneId;
  final Map<String, dynamic>? editing;
  const _MarketPostFormScreen({
    required this.api,
    required this.bootstrap,
    required this.selectedZoneId,
    this.editing,
  });

  @override
  State<_MarketPostFormScreen> createState() => _MarketPostFormScreenState();
}

class _MarketPostFormScreenState extends State<_MarketPostFormScreen> {
  final _titleCtrl = TextEditingController();
  final _priceCtrl = TextEditingController();
  final _descCtrl = TextEditingController();
  final _zoneCtrl = TextEditingController();
  final List<String> _images = []; // data URLs أو روابط موجودة عند التعديل
  String _category = 'موبايلات';
  String _condition = 'used';
  bool _negotiable = true;
  bool _submitting = false;

  bool get _isEdit => widget.editing != null;

  @override
  void initState() {
    super.initState();
    final e = widget.editing;
    if (e != null) {
      _titleCtrl.text = (e['title'] ?? '').toString();
      _priceCtrl.text = _priceText(e['price']).replaceAll(',', '');
      _descCtrl.text = (e['description'] ?? '').toString();
      _zoneCtrl.text = (e['zone_name'] ?? '').toString();
      _images.addAll(_listingImages(e));
      final cat = (e['category_ar'] ?? '').toString();
      if (_kCategories.contains(cat)) _category = cat;
      final cond = (e['condition'] ?? '').toString();
      if (_kConditions.containsKey(cond)) _condition = cond;
      _negotiable = e['is_negotiable'] == true || e['is_negotiable'] == 1;
    } else {
      final zones = (widget.bootstrap['zones'] as List?) ?? [];
      final zone = zones.whereType<Map>().firstWhere(
            (z) => z['id']?.toString() == widget.selectedZoneId,
            orElse: () => zones.isNotEmpty && zones.first is Map ? zones.first as Map : const {},
          );
      _zoneCtrl.text = (zone['name_ar'] ?? 'المنزلة').toString();
    }
  }

  @override
  void dispose() {
    _titleCtrl.dispose();
    _priceCtrl.dispose();
    _descCtrl.dispose();
    _zoneCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickCamera() async {
    if (_images.length >= 5) return _snack(context, 'أقصى حاجة 5 صور للإعلان');
    try {
      final r = await SafeCameraPicker.pickImage(
          source: ImageSource.camera, targetKey: 'market_photo', maxWidth: 1200, maxHeight: 1200, imageQuality: 76);
      if (r != null && mounted) setState(() => _images.add(r.dataUrl));
    } catch (_) {
      if (mounted) _snack(context, 'تعذر فتح الكاميرا، تأكد من منح صلاحية الكاميرا');
    }
  }

  Future<void> _pickGallery() async {
    if (_images.length >= 5) return _snack(context, 'أقصى حاجة 5 صور للإعلان');
    try {
      final files = await ImagePicker().pickMultiImage(maxWidth: 1200, maxHeight: 1200, imageQuality: 76);
      for (final f in files) {
        if (_images.length >= 5) break;
        final bytes = await f.readAsBytes();
        if (bytes.isNotEmpty) _images.add('data:image/jpeg;base64,${base64Encode(bytes)}');
      }
      if (mounted) setState(() {});
    } catch (_) {
      if (mounted) _snack(context, 'تعذر فتح المعرض');
    }
  }

  Future<void> _submit() async {
    if (_images.isEmpty) return _snack(context, 'ضيف صورة واحدة على الأقل للمنتج');
    if (_titleCtrl.text.trim().isEmpty) return _snack(context, 'اكتب اسم السلعة');
    final price = double.tryParse(_priceCtrl.text.replaceAll(',', '').trim());
    if (price == null || price <= 0) return _snack(context, 'اكتب السعر بالجنيه');
    if (_zoneCtrl.text.trim().isEmpty) return _snack(context, 'اكتب المكان');
    setState(() => _submitting = true);
    try {
      final payload = {
        'title': _titleCtrl.text.trim(),
        'description': _descCtrl.text.trim(),
        'category_ar': _category,
        'condition': _condition,
        'price': price,
        'zone_name': _zoneCtrl.text.trim(),
        'is_negotiable': _negotiable,
        'images': _images,
      };
      if (_isEdit) {
        await widget.api.updateMarketListing((widget.editing!['id'] ?? '').toString(), payload);
      } else {
        await widget.api.createMarketListing(payload);
      }
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          icon: const Icon(Icons.hourglass_top_rounded, color: _kOrange, size: 40),
          title: const Text('إعلانك بانتظار موافقة إدارة السوق'),
          content: const Text(
              'وصل إعلانك لإدارة سوق اطلبها، وهيظهر للناس في السوق أول ما تتم الموافقة عليه. تقدر تتابع حالته من «إعلاناتي».'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('تمام')),
          ],
        ),
      );
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  InputDecoration _dec(String label, {String? hint, IconData? icon}) => InputDecoration(
        labelText: label,
        hintText: hint,
        prefixIcon: icon == null ? null : Icon(icon, color: _kOrange, size: 20),
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
        enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Color(0xFFE7DDD3))),
      );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFFFBF7),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: const Color(0xFF1F2937),
        title: Text(_isEdit ? 'تعديل إعلانك' : 'انشر إعلانك في سوق اطلبها',
            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 110),
        children: [
          const Text('بيع الحاجات المستعملة بسهولة وأمان',
              style: TextStyle(fontSize: 12.5, color: Color(0xFF6B7280))),
          const SizedBox(height: 14),
          Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            const Text('صور المنتج *', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
            Text('أضف صور واضحة لمنتجك (حتى 5 صور) — ${_images.length}/5',
                style: const TextStyle(fontSize: 11.5, color: Color(0xFF6B7280))),
          ]),
          const SizedBox(height: 10),
          if (_images.isNotEmpty) ...[
            SizedBox(
              height: 96,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: _images.length,
                separatorBuilder: (_, __) => const SizedBox(width: 10),
                itemBuilder: (_, i) => Stack(children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: SizedBox(width: 96, height: 96, child: _marketImage(_images[i], height: 96)),
                  ),
                  PositionedDirectional(
                    top: 4,
                    end: 4,
                    child: InkWell(
                      onTap: () => setState(() => _images.removeAt(i)),
                      child: Container(
                        padding: const EdgeInsets.all(4),
                        decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
                        child: const Icon(Icons.close_rounded, color: Colors.white, size: 15),
                      ),
                    ),
                  ),
                ]),
              ),
            ),
            const SizedBox(height: 10),
          ],
          Row(children: [
            Expanded(
              child: DecoratedBox(
                decoration: BoxDecoration(gradient: _kGradient, borderRadius: BorderRadius.circular(999)),
                child: ElevatedButton.icon(
                  onPressed: _pickCamera,
                  style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.transparent,
                      shadowColor: Colors.transparent,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(48),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999))),
                  icon: const Icon(Icons.camera_alt_outlined, size: 19),
                  label: const Text('تصوير المنتج', style: TextStyle(fontWeight: FontWeight.w800)),
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: _pickGallery,
                style: OutlinedButton.styleFrom(
                    foregroundColor: const Color(0xFF9F1239),
                    minimumSize: const Size.fromHeight(48),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999))),
                icon: const Icon(Icons.photo_library_outlined, size: 19),
                label: const Text('من المعرض', style: TextStyle(fontWeight: FontWeight.w800)),
              ),
            ),
          ]),
          const SizedBox(height: 18),
          TextField(
              controller: _titleCtrl,
              decoration: _dec('اسم السلعة *', hint: 'مثال: موبايل سامسونج A14 - 128 جيجا', icon: Icons.inventory_2_outlined)),
          const SizedBox(height: 16),
          const Text('القسم *', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final c in _kCategories.skip(1))
              _CategoryChip(label: c, selected: _category == c, onTap: () => setState(() => _category = c)),
          ]),
          const SizedBox(height: 16),
          TextField(
            controller: _priceCtrl,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: _dec('السعر بالجنيه *', hint: '350', icon: Icons.payments_outlined)
                .copyWith(suffixText: 'ج.م'),
          ),
          const SizedBox(height: 16),
          const Text('نوع السعر', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14)),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              child: _TogglePill(
                label: 'قابل للتفاوض',
                icon: Icons.handshake_outlined,
                selected: _negotiable,
                selectedColor: const Color(0xFF059669),
                onTap: () => setState(() => _negotiable = true),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _TogglePill(
                label: 'نهائي',
                icon: Icons.lock_outline_rounded,
                selected: !_negotiable,
                selectedColor: const Color(0xFF374151),
                onTap: () => setState(() => _negotiable = false),
              ),
            ),
          ]),
          const SizedBox(height: 16),
          const Text('حالة المنتج *', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final e in _kConditions.entries)
              _TogglePill(
                label: e.value,
                selected: _condition == e.key,
                selectedColor: _kOrange,
                onTap: () => setState(() => _condition = e.key),
              ),
          ]),
          const SizedBox(height: 16),
          TextField(
            controller: _descCtrl,
            maxLines: 4,
            maxLength: 500,
            decoration: _dec('وصف المنتج وحالته',
                hint: 'اكتب وصف تفصيلي للمنتج وحالته، وأي تفاصيل مهمة للمشتري...', icon: Icons.description_outlined),
          ),
          const SizedBox(height: 8),
          TextField(
              controller: _zoneCtrl,
              decoration: _dec('المكان *', hint: 'مثال: قرية العزيزية', icon: Icons.place_outlined)),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: const Color(0xFFECFDF5), borderRadius: BorderRadius.circular(16)),
            child: const Row(children: [
              Icon(Icons.chat_bubble_outline_rounded, color: Color(0xFF059669)),
              SizedBox(width: 10),
              Expanded(
                child: Text(
                  'التواصل يتم عبر المحادثة داخل التطبيق فقط، بدون الحاجة لرقم تليفون أو واتساب، حافظ على خصوصيتك وأمانك.',
                  style: TextStyle(fontSize: 12.5, height: 1.5, color: Color(0xFF065F46)),
                ),
              ),
            ]),
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: _kGradient, borderRadius: BorderRadius.circular(999)),
            child: ElevatedButton.icon(
              onPressed: _submitting ? null : _submit,
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.transparent,
                shadowColor: Colors.transparent,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(54),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
              ),
              icon: _submitting
                  ? const SizedBox(
                      width: 20, height: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5))
                  : const Icon(Icons.send_rounded),
              label: Text(_isEdit ? 'حفظ التعديل وإرساله للمراجعة' : 'نشر الإعلان الآن',
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900)),
            ),
          ),
        ),
      ),
    );
  }
}

class _TogglePill extends StatelessWidget {
  final String label;
  final IconData? icon;
  final bool selected;
  final Color selectedColor;
  final VoidCallback onTap;
  const _TogglePill({
    required this.label,
    this.icon,
    required this.selected,
    required this.selectedColor,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) => InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
          decoration: BoxDecoration(
            color: selected ? selectedColor.withValues(alpha: 0.12) : Colors.white,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: selected ? selectedColor : const Color(0xFFE7DDD3), width: selected ? 1.6 : 1),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, mainAxisAlignment: MainAxisAlignment.center, children: [
            if (selected) ...[
              Icon(Icons.check_circle_rounded, size: 17, color: selectedColor),
              const SizedBox(width: 6),
            ] else if (icon != null) ...[
              Icon(icon, size: 17, color: const Color(0xFF6B7280)),
              const SizedBox(width: 6),
            ],
            Text(label,
                style: TextStyle(
                    fontWeight: FontWeight.w800,
                    color: selected ? selectedColor : const Color(0xFF374151))),
          ]),
        ),
      );
}

/// إعلاناتي — حالات الإعلان وأزرار تم البيع/تعديل/حذف،
/// ورمز دعم صغير (أيقونة بس) يفتح محادثة دعم السوق مع أحمد.
class _MyListingsScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final String selectedZoneId;
  final String customerName;
  final Future<void> Function() onChanged;
  const _MyListingsScreen({
    required this.api,
    required this.bootstrap,
    required this.selectedZoneId,
    required this.customerName,
    required this.onChanged,
  });

  @override
  State<_MyListingsScreen> createState() => _MyListingsScreenState();
}

class _MyListingsScreenState extends State<_MyListingsScreen> {
  List<Map<String, dynamic>> _mine = [];
  bool _loading = true;
  String? _error;
  String _filter = 'الكل'; // الكل | قيد المراجعة | نشطة | تم البيع

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final items = await widget.api.getMyMarketListings();
      if (!mounted) return;
      setState(() {
        _mine = items;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  bool _matches(Map<String, dynamic> m) {
    final s = (m['moderation_status'] ?? '').toString();
    switch (_filter) {
      case 'قيد المراجعة':
        return s == 'pending';
      case 'نشطة':
        return s == 'approved';
      case 'تم البيع':
        return s == 'sold';
      default:
        return true;
    }
  }

  (String, Color) _statusOf(Map<String, dynamic> m) {
    switch ((m['moderation_status'] ?? '').toString()) {
      case 'pending':
        return ('بانتظار الموافقة', const Color(0xFFD97706));
      case 'approved':
        return ('منشور', const Color(0xFF059669));
      case 'rejected':
        return ('مرفوض', _kRed);
      case 'sold':
        return ('تم البيع', const Color(0xFF374151));
      case 'expired':
        return ('انتهى', const Color(0xFF6B7280));
      case 'hidden':
        return ('موقوف', const Color(0xFF6B7280));
      default:
        return ((m['moderation_status'] ?? '').toString(), const Color(0xFF6B7280));
    }
  }

  Future<void> _confirm(String title, String body, Future<void> Function() action, String doneMsg) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('لأ، استنى')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('أيوه، متأكد')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await action();
      if (!mounted) return;
      _snack(context, doneMsg);
      await _load();
      await widget.onChanged();
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    }
  }

  Future<void> _edit(Map<String, dynamic> m) async {
    var editing = m;
    try {
      editing = {...m, ...await widget.api.getMarketListing((m['id'] ?? '').toString())};
    } catch (_) {}
    if (!mounted) return;
    final done = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => _MarketPostFormScreen(
        api: widget.api,
        bootstrap: widget.bootstrap,
        selectedZoneId: widget.selectedZoneId,
        editing: editing,
      ),
    ));
    if (done == true) {
      await _load();
      await widget.onChanged();
    }
  }

  @override
  Widget build(BuildContext context) {
    final visible = _mine.where(_matches).toList();
    return Scaffold(
      backgroundColor: const Color(0xFFFFFBF7),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: const Color(0xFF1F2937),
        title: const Text('إعلاناتي', style: TextStyle(fontWeight: FontWeight.w900)),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 6, 16, 110),
          children: [
            Row(children: [
              const Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('إدارة إعلاناتك بسهولة',
                      style: TextStyle(fontSize: 13, color: Color(0xFF6B7280))),
                ]),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(color: const Color(0xFFFFEDD5), borderRadius: BorderRadius.circular(999)),
                child: Text('${_mine.length} إعلانات',
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF9A3412))),
              ),
            ]),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(children: [
                    for (final f in ['الكل', 'قيد المراجعة', 'نشطة', 'تم البيع']) ...[
                      _CategoryChip(
                          label: f, selected: _filter == f, onTap: () => setState(() => _filter = f)),
                      const SizedBox(width: 8),
                    ],
                  ]),
                ),
              ),
              // رمز دعم صغير بس — يفتح محادثة دعم السوق مع أحمد
              IconButton(
                tooltip: 'دعم السوق',
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                  builder: (_) => _MarketSupportScreen(api: widget.api, myName: widget.customerName),
                )),
                icon: const Icon(Icons.headset_mic_outlined, color: _kRed),
              ),
            ]),
            const SizedBox(height: 14),
            if (_loading)
              const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: _kOrange)))
            else if (_error != null)
              _EmptyBox(text: _error!, actionLabel: 'حاول تاني', onAction: _load)
            else if (visible.isEmpty)
              const _EmptyBox(text: 'مفيش إعلانات في القسم ده لسه')
            else
              for (final m in visible) _myCard(m),
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: _kGradient, borderRadius: BorderRadius.circular(999)),
            child: ElevatedButton.icon(
              onPressed: () async {
                final done = await Navigator.of(context).push<bool>(MaterialPageRoute(
                  builder: (_) => _MarketPostFormScreen(
                    api: widget.api,
                    bootstrap: widget.bootstrap,
                    selectedZoneId: widget.selectedZoneId,
                  ),
                ));
                if (done == true) {
                  await _load();
                  await widget.onChanged();
                }
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.transparent,
                shadowColor: Colors.transparent,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(54),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
              ),
              icon: const Icon(Icons.add_circle_rounded),
              label: const Text('انشر إعلانك', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _openDetail(Map<String, dynamic> m) async {
    var listing = m;
    try {
      // List carries one thumbnail; detail fetches all images.
      listing = {...m, ...await widget.api.getMarketListing((m['id'] ?? '').toString())};
    } catch (_) {}
    if (!mounted) return;
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => _ListingDetailScreen(
        listing: listing,
        onLike: () async {
          final id = (m['id'] ?? '').toString();
          if (id.isEmpty) return;
          try {
            final res = await widget.api.toggleMarketLike(id);
            m['liked_by_me'] = res['liked'] == true;
            m['likes_count'] = (res['likes_count'] as num?)?.toInt() ?? m['likes_count'];
          } catch (e) {
            if (mounted) _snack(context, e.toString());
          }
        },
        onChat: () async => _snack(context, 'ده إعلانك أنت — محادثات المشترين هتلاقيها في «محادثاتي»'),
        onShare: () async {
          final text = '${m['title']} — ${_priceText(m['price'])} ج.م\n'
              '${m['zone_name'] ?? ''} · ${_conditionLabel(m['condition'])}\n'
              'شوفه على سوق اطلبها، والتواصل بالمحادثة جوه التطبيق.';
          try {
            await SharePlus.instance.share(ShareParams(text: text, subject: 'سوق اطلبها'));
          } catch (_) {
            if (mounted) _snack(context, 'تعذر فتح المشاركة على هذا الجهاز');
          }
        },
        onReport: () async => _snack(context, 'ده إعلانك أنت، تقدر تعدّله أو تحذفه من «إعلاناتي»'),
      ),
    ));
    if (mounted) setState(() {});
  }

  Widget _myCard(Map<String, dynamic> m) {
    final images = _listingImages(m);
    final (statusText, statusColor) = _statusOf(m);
    final status = (m['moderation_status'] ?? '').toString();
    final negotiable = m['is_negotiable'] == true || m['is_negotiable'] == 1;
    final rejection = (m['rejection_reason'] ?? '').toString().trim();
    return Card(
      margin: const EdgeInsets.only(bottom: 16),
      clipBehavior: Clip.antiAlias,
      elevation: 1,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Stack(children: [
          InkWell(
            onTap: () => _openDetail(m),
            child: images.isEmpty ? _imagePlaceholder(190) : _marketImage(images.first, height: 190),
          ),
          PositionedDirectional(
            top: 10,
            start: 10,
            child: _Badge(text: statusText, icon: Icons.circle, color: statusColor),
          ),
          PositionedDirectional(
            top: 10,
            end: 10,
            child: _Badge(text: _relativeTime(m['created_at']), icon: Icons.schedule_rounded),
          ),
          if (status == 'sold')
            Positioned.fill(
              child: Container(
                color: Colors.black.withValues(alpha: 0.35),
                child: const Center(
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Icon(Icons.check_circle_rounded, color: Colors.white, size: 44),
                    SizedBox(height: 6),
                    Text('تم البيع — متوقف عن العرض في السوق',
                        style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900)),
                  ]),
                ),
              ),
            ),
        ]),
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 4),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text((m['title'] ?? '').toString(),
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: Color(0xFF1F2937))),
                const SizedBox(height: 4),
                Text('${m['zone_name'] ?? ''} · ${m['category_ar'] ?? ''} · ${_conditionLabel(m['condition'])}',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF6B7280))),
              ]),
            ),
            const SizedBox(width: 10),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text('${_priceText(m['price'])} ج.م',
                  style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900, color: Color(0xFFEA580C))),
              Text(negotiable ? 'قابل للتفاوض' : 'نهائي',
                  style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: negotiable ? const Color(0xFF0D9488) : const Color(0xFF6B7280))),
            ]),
          ]),
        ),
        if (status == 'rejected' && rejection.isNotEmpty)
          Container(
            margin: const EdgeInsets.fromLTRB(14, 8, 14, 0),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: const Color(0xFFFFF1F2), borderRadius: BorderRadius.circular(14)),
            child: Row(children: [
              const Icon(Icons.info_outline_rounded, color: _kRed, size: 19),
              const SizedBox(width: 8),
              Expanded(child: Text('سبب الرفض: $rejection', style: const TextStyle(fontSize: 12.5, color: Color(0xFF9F1239)))),
            ]),
          ),
        if (status == 'pending')
          Container(
            margin: const EdgeInsets.fromLTRB(14, 8, 14, 0),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: const Color(0xFFFFFBEB), borderRadius: BorderRadius.circular(14)),
            child: const Row(children: [
              Icon(Icons.hourglass_top_rounded, color: Color(0xFFD97706), size: 19),
              SizedBox(width: 8),
              Expanded(
                  child: Text('إعلانك بانتظار موافقة إدارة السوق، وهيظهر للناس أول ما يتم اعتماده.',
                      style: TextStyle(fontSize: 12.5, color: Color(0xFF92400E)))),
            ]),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
          child: Row(children: [
            if (status == 'approved' || status == 'pending')
              Expanded(
                child: DecoratedBox(
                  decoration: BoxDecoration(gradient: _kGradient, borderRadius: BorderRadius.circular(999)),
                  child: TextButton.icon(
                    onPressed: () => _confirm(
                      'تم البيع؟',
                      'هيتشال الإعلان من السوق فورًا ومش هيظهر للناس تاني.',
                      () async => widget.api.markMarketListingSold((m['id'] ?? '').toString()),
                      'مبروك! اتعلّم الإعلان إنه اتباع واتشال من السوق',
                    ),
                    style: TextButton.styleFrom(foregroundColor: Colors.white),
                    icon: const Icon(Icons.check_circle_outline_rounded, size: 18),
                    label: const Text('تم البيع', style: TextStyle(fontWeight: FontWeight.w900)),
                  ),
                ),
              )
            else
              const Expanded(child: SizedBox()),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => _edit(m),
                style: OutlinedButton.styleFrom(
                    foregroundColor: const Color(0xFF9A3412),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999))),
                icon: const Icon(Icons.edit_outlined, size: 17),
                label: const Text('تعديل', style: TextStyle(fontWeight: FontWeight.w800)),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: TextButton.icon(
                onPressed: () => _confirm(
                  'حذف الإعلان؟',
                  'هيتمسح الإعلان نهائيًا ومش هينفع ترجّعه.',
                  () => widget.api.deleteMarketListing((m['id'] ?? '').toString()),
                  'اتحذف الإعلان',
                ),
                style: TextButton.styleFrom(
                    foregroundColor: _kRed, backgroundColor: const Color(0xFFFFF1F2),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999))),
                icon: const Icon(Icons.delete_outline_rounded, size: 17),
                label: const Text('حذف', style: TextStyle(fontWeight: FontWeight.w800)),
              ),
            ),
          ]),
        ),
      ]),
    );
  }
}

/// محادثاتي في السوق (بائع أو مشتري).
class _MarketChatsScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String myName;
  const _MarketChatsScreen({required this.api, required this.myName});

  @override
  State<_MarketChatsScreen> createState() => _MarketChatsScreenState();
}

class _MarketChatsScreenState extends State<_MarketChatsScreen> {
  List<Map<String, dynamic>> _chats = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final items = await widget.api.getMarketChats();
      if (!mounted) return;
      setState(() {
        _chats = items;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFFFBF7),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: const Color(0xFF1F2937),
        title: const Text('محادثاتي', style: TextStyle(fontWeight: FontWeight.w900)),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator(color: _kOrange))
            : _error != null
                ? ListView(padding: const EdgeInsets.all(16), children: [
                    _EmptyBox(text: _error!, actionLabel: 'حاول تاني', onAction: _load)
                  ])
                : _chats.isEmpty
                    ? ListView(padding: const EdgeInsets.all(16), children: const [
                        _EmptyBox(text: 'مفيش محادثات لسه — اضغط «محادثة» على أي إعلان عشان تكلم البائع جوه التطبيق')
                      ])
                    : ListView.separated(
                        padding: const EdgeInsets.all(16),
                        itemCount: _chats.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 10),
                        itemBuilder: (_, i) {
                          final c = _chats[i];
                          final unread = (c['unread'] as num?)?.toInt() ?? 0;
                          final other = (c['other_name'] ?? 'مستخدم اطلبها').toString();
                          return Card(
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
                            child: ListTile(
                              leading: CircleAvatar(
                                backgroundColor: _kOrange,
                                child: Text(other.isNotEmpty ? String.fromCharCode(other.runes.first) : 'ع',
                                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900)),
                              ),
                              title: Text(other, style: const TextStyle(fontWeight: FontWeight.w900)),
                              subtitle: Text(
                                '${c['listing_title'] ?? ''}${(c['last_message'] ?? '').toString().isNotEmpty ? '\n${c['last_message']}' : ''}',
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                              trailing: unread > 0
                                  ? Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                      decoration:
                                          BoxDecoration(gradient: _kGradient, borderRadius: BorderRadius.circular(999)),
                                      child: Text('$unread',
                                          style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 12)),
                                    )
                                  : Text(_relativeTime(c['last_message_at'] ?? c['updated_at']),
                                      style: const TextStyle(fontSize: 11, color: Color(0xFF9CA3AF))),
                              onTap: () async {
                                await Navigator.of(context).push(MaterialPageRoute(
                                  builder: (_) => _MarketChatScreen(
                                    api: widget.api,
                                    chatId: (c['chat_id'] ?? c['id'] ?? '').toString(),
                                    title: other,
                                    subtitle: (c['listing_title'] ?? '').toString(),
                                    myName: widget.myName,
                                  ),
                                ));
                                _load();
                              },
                            ),
                          );
                        },
                      ),
      ),
    );
  }
}

/// محادثة بائع/مشتري جوه التطبيق — الأرقام والروابط الخارجية مرفوضة من السيرفر.
class _MarketChatScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String chatId;
  final String title;
  final String subtitle;
  final String myName;
  const _MarketChatScreen({
    required this.api,
    required this.chatId,
    required this.title,
    this.subtitle = '',
    required this.myName,
  });

  @override
  State<_MarketChatScreen> createState() => _MarketChatScreenState();
}

class _MarketChatScreenState extends State<_MarketChatScreen> {
  final _ctrl = TextEditingController();
  final _scroll = ScrollController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 6), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _poll?.cancel();
    _ctrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final items = await widget.api.getMarketChatMessages(widget.chatId);
      if (!mounted) return;
      final grew = items.length != _messages.length;
      setState(() {
        _messages = items;
        _loading = false;
      });
      if (grew) _jumpToEnd();
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      if (!silent) _snack(context, e.toString());
    }
  }

  void _jumpToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  bool _isMine(Map<String, dynamic> m) {
    if (m['is_mine'] == true) return true;
    final role = (m['sender_role'] ?? '').toString();
    if (role == 'me' || role == 'customer') return true;
    final name = (m['sender_name'] ?? '').toString();
    return widget.myName.isNotEmpty && name == widget.myName;
  }

  Future<void> _send() async {
    final body = _ctrl.text.trim();
    if (body.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendMarketChatMessage(widget.chatId, body);
      _ctrl.clear();
      await _load(silent: true);
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFFFBF7),
      appBar: AppBar(
        backgroundColor: Colors.white,
        foregroundColor: const Color(0xFF1F2937),
        elevation: 0.5,
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(widget.title, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          if (widget.subtitle.isNotEmpty)
            Text(widget.subtitle,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 11.5, color: Color(0xFF6B7280))),
        ]),
      ),
      body: Column(children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          color: const Color(0xFFECFDF5),
          child: const Text('المحادثة جوه التطبيق بس — ما تبعتش رقمك ولا تتواصل بره اطلبها حفاظًا على أمانك.',
              style: TextStyle(fontSize: 11.5, color: Color(0xFF065F46))),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator(color: _kOrange))
              : _messages.isEmpty
                  ? const Center(
                      child: Text('ابدأ المحادثة واسأل البائع عن السلعة',
                          style: TextStyle(color: Color(0xFF6B7280))))
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.all(14),
                      itemCount: _messages.length,
                      itemBuilder: (_, i) => _Bubble(
                        text: (_messages[i]['body'] ?? '').toString(),
                        mine: _isMine(_messages[i]),
                        time: _relativeTime(_messages[i]['created_at']),
                      ),
                    ),
        ),
        _Composer(controller: _ctrl, sending: _sending, onSend: _send, hint: 'اكتب رسالتك...'),
      ]),
    );
  }
}

/// محادثة دعم السوق مع أحمد.
class _MarketSupportScreen extends StatefulWidget {
  final OtlobhaCustomerApi api;
  final String myName;
  const _MarketSupportScreen({required this.api, required this.myName});

  @override
  State<_MarketSupportScreen> createState() => _MarketSupportScreenState();
}

class _MarketSupportScreenState extends State<_MarketSupportScreen> {
  final _ctrl = TextEditingController();
  final _scroll = ScrollController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 6), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _poll?.cancel();
    _ctrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final items = await widget.api.getMarketSupportMessages();
      if (!mounted) return;
      final grew = items.length != _messages.length;
      setState(() {
        _messages = items;
        _loading = false;
      });
      if (grew) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      if (!silent) _snack(context, e.toString());
    }
  }

  Future<void> _send() async {
    final body = _ctrl.text.trim();
    if (body.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendMarketSupportMessage(body);
      _ctrl.clear();
      await _load(silent: true);
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFFFFBF7),
      appBar: AppBar(
        backgroundColor: Colors.white,
        foregroundColor: const Color(0xFF1F2937),
        elevation: 0.5,
        title: const Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('دعم سوق اطلبها', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          Text('أحمد — مسؤول سوق اطلبها', style: TextStyle(fontSize: 11.5, color: Color(0xFF6B7280))),
        ]),
      ),
      body: Column(children: [
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator(color: _kOrange))
              : _messages.isEmpty
                  ? const Center(
                      child: Padding(
                        padding: EdgeInsets.all(24),
                        child: Text('أهلًا بيك في دعم سوق اطلبها، اكتبلنا أي مشكلة أو استفسار عن إعلانك وأحمد هيرد عليك هنا.',
                            textAlign: TextAlign.center, style: TextStyle(color: Color(0xFF6B7280), height: 1.6)),
                      ),
                    )
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.all(14),
                      itemCount: _messages.length,
                      itemBuilder: (_, i) {
                        final m = _messages[i];
                        final mine = (m['sender_role'] ?? '').toString() == 'customer';
                        return _Bubble(
                          text: (m['body'] ?? '').toString(),
                          mine: mine,
                          time: _relativeTime(m['created_at']),
                          senderName: mine ? null : (m['sender_name'] ?? 'أحمد').toString(),
                        );
                      },
                    ),
        ),
        _Composer(controller: _ctrl, sending: _sending, onSend: _send, hint: 'اكتب رسالتك لدعم السوق...'),
      ]),
    );
  }
}

class _Bubble extends StatelessWidget {
  final String text;
  final bool mine;
  final String time;
  final String? senderName;
  const _Bubble({required this.text, required this.mine, required this.time, this.senderName});

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: mine ? AlignmentDirectional.centerStart : AlignmentDirectional.centerEnd,
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
        decoration: BoxDecoration(
          gradient: mine ? _kGradient : null,
          color: mine ? null : Colors.white,
          borderRadius: BorderRadius.circular(18),
          border: mine ? null : Border.all(color: const Color(0xFFF1E4D8)),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (senderName != null && senderName!.isNotEmpty)
            Text(senderName!,
                style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w900, color: _kRed)),
          Text(text,
              style: TextStyle(
                  fontSize: 14, height: 1.5, color: mine ? Colors.white : const Color(0xFF1F2937))),
          const SizedBox(height: 3),
          Text(time,
              style: TextStyle(
                  fontSize: 10, color: mine ? Colors.white70 : const Color(0xFF9CA3AF))),
        ]),
      ),
    );
  }
}

class _Composer extends StatelessWidget {
  final TextEditingController controller;
  final bool sending;
  final VoidCallback onSend;
  final String hint;
  const _Composer({required this.controller, required this.sending, required this.onSend, required this.hint});

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
        child: Row(children: [
          Expanded(
            child: TextField(
              controller: controller,
              minLines: 1,
              maxLines: 4,
              textInputAction: TextInputAction.send,
              onSubmitted: (_) => onSend(),
              decoration: InputDecoration(
                hintText: hint,
                filled: true,
                fillColor: Colors.white,
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(999)),
                enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(999),
                    borderSide: const BorderSide(color: Color(0xFFE7DDD3))),
                contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
              ),
            ),
          ),
          const SizedBox(width: 8),
          DecoratedBox(
            decoration: const BoxDecoration(gradient: _kGradient, shape: BoxShape.circle),
            child: IconButton(
              onPressed: sending ? null : onSend,
              icon: sending
                  ? const SizedBox(
                      width: 20, height: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5))
                  : const Icon(Icons.send_rounded, color: Colors.white),
            ),
          ),
        ]),
      ),
    );
  }
}

/// صفحة المنتج لوحده — زي الصورة المعتمدة بالظبط:
/// صورة كبيرة بعدّاد وأسهم ونقط ومصغرات، تتقلب وتتكبر بصابعين،
/// عنوان وسعر وحالة ومكان ووصف، وشريط تحت: محادثة + مشاركة + لايك.
/// مفيش رقم ولا اتصال ولا واتساب.
class _ListingDetailScreen extends StatefulWidget {
  final Map<String, dynamic> listing;
  final Future<void> Function() onLike;
  final Future<void> Function() onChat;
  final Future<void> Function() onShare;
  final Future<void> Function() onReport;
  const _ListingDetailScreen({
    required this.listing,
    required this.onLike,
    required this.onChat,
    required this.onShare,
    required this.onReport,
  });

  @override
  State<_ListingDetailScreen> createState() => _ListingDetailScreenState();
}

class _ListingDetailScreenState extends State<_ListingDetailScreen> {
  final _pageCtrl = PageController();
  int _index = 0;

  @override
  void dispose() {
    _pageCtrl.dispose();
    super.dispose();
  }

  void _go(int dir, int count) {
    if (count == 0) return;
    final next = (_index + dir) % count;
    _pageCtrl.animateToPage(next < 0 ? next + count : next,
        duration: const Duration(milliseconds: 300), curve: Curves.easeOut);
  }

  Widget _roundBtn(IconData icon, VoidCallback onTap, {String? tooltip}) => Material(
        color: Colors.black.withValues(alpha: 0.55),
        shape: const CircleBorder(),
        child: IconButton(
          tooltip: tooltip,
          onPressed: onTap,
          icon: Icon(icon, color: Colors.white, size: 24),
        ),
      );

  Widget _chip(IconData icon, String text, Color bg, Color fg) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 16, color: fg),
          const SizedBox(width: 6),
          Text(text, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: fg)),
        ]),
      );

  Widget _spec(IconData icon, String label, String value) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(color: const Color(0xFFF3F4F6), borderRadius: BorderRadius.circular(16)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(icon, size: 16, color: const Color(0xFF6B7280)),
            const SizedBox(width: 6),
            Text(label,
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF6B7280))),
          ]),
          const SizedBox(height: 6),
          Text(value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: Color(0xFF1F2937))),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final m = widget.listing;
    final images = _listingImages(m);
    final liked = m['liked_by_me'] == true;
    final likes = (m['likes_count'] as num?)?.toInt() ?? 0;
    final negotiable = m['is_negotiable'] == true || m['is_negotiable'] == 1;
    final description = (m['description'] ?? '').toString().trim();
    final imageHeight = MediaQuery.of(context).size.height * 0.52;
    return Scaffold(
      backgroundColor: const Color(0xFFFFFBF7),
      body: ListView(
        padding: EdgeInsets.zero,
        children: [
          // الصورة الكبيرة
          SizedBox(
            height: imageHeight.clamp(320, 560),
            child: Stack(children: [
              if (images.isEmpty)
                _imagePlaceholder(imageHeight.clamp(320, 560))
              else
                PageView.builder(
                  controller: _pageCtrl,
                  itemCount: images.length,
                  onPageChanged: (i) => setState(() => _index = i),
                  itemBuilder: (_, i) => GestureDetector(
                    onTap: () => Navigator.of(context).push(MaterialPageRoute(
                      fullscreenDialog: true,
                      builder: (_) => _ImageViewerScreen(
                          images: images, title: (m['title'] ?? '').toString(), initialIndex: i),
                    )),
                    child: InteractiveViewer(
                      minScale: 1,
                      maxScale: 5,
                      child: _marketImage(images[i], height: imageHeight.clamp(320, 560)),
                    ),
                  ),
                ),
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                  child: Row(children: [
                    _roundBtn(Icons.close_rounded, () => Navigator.pop(context), tooltip: 'رجوع للسوق'),
                    const Spacer(),
                    if (images.isNotEmpty)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 7),
                        decoration: BoxDecoration(
                            color: Colors.black.withValues(alpha: 0.6), borderRadius: BorderRadius.circular(999)),
                        child: Text('${_index + 1} من ${images.length}',
                            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)),
                      ),
                    const Spacer(),
                    _roundBtn(Icons.share_outlined, () => widget.onShare(), tooltip: 'مشاركة'),
                  ]),
                ),
              ),
              PositionedDirectional(
                top: MediaQuery.of(context).padding.top + 72,
                end: 16,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                  decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.95), borderRadius: BorderRadius.circular(999)),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Container(
                        width: 8,
                        height: 8,
                        decoration: const BoxDecoration(color: Color(0xFF10B981), shape: BoxShape.circle)),
                    const SizedBox(width: 6),
                    Text(_conditionLabel(m['condition']),
                        style: const TextStyle(
                            fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF0D9488))),
                  ]),
                ),
              ),
              if (((m['image_count'] as num?)?.toInt() ?? images.length) > 1) ...[
                PositionedDirectional(
                  start: 12,
                  top: 0,
                  bottom: 0,
                  child: Center(child: _roundBtn(Icons.chevron_right_rounded, () => _go(-1, images.length))),
                ),
                PositionedDirectional(
                  end: 12,
                  top: 0,
                  bottom: 0,
                  child: Center(child: _roundBtn(Icons.chevron_left_rounded, () => _go(1, images.length))),
                ),
                Positioned(
                  bottom: 16,
                  left: 0,
                  right: 0,
                  child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    for (var i = 0; i < images.length; i++)
                      AnimatedContainer(
                        duration: const Duration(milliseconds: 200),
                        margin: const EdgeInsets.symmetric(horizontal: 3),
                        width: i == _index ? 28 : 8,
                        height: 8,
                        decoration: BoxDecoration(
                            color: i == _index ? Colors.white : Colors.white.withValues(alpha: 0.6),
                            borderRadius: BorderRadius.circular(999)),
                      ),
                  ]),
                ),
              ],
              PositionedDirectional(
                bottom: 14,
                end: 16,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.55), borderRadius: BorderRadius.circular(999)),
                  child: const Text('اسحب أو كبّر بصوابعك',
                      style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700)),
                ),
              ),
            ]),
          ),
          // المصغرات
          if (((m['image_count'] as num?)?.toInt() ?? images.length) > 1)
            SizedBox(
              height: 92,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                itemCount: images.length,
                separatorBuilder: (_, __) => const SizedBox(width: 10),
                itemBuilder: (_, i) => InkWell(
                  onTap: () => _pageCtrl.animateToPage(i,
                      duration: const Duration(milliseconds: 300), curve: Curves.easeOut),
                  child: Container(
                    width: 80,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: i == _index ? _kOrange : Colors.transparent, width: 3),
                    ),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(13),
                      child: _marketImage(images[i], height: 80),
                    ),
                  ),
                ),
              ),
            ),
          // العنوان والسعر
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: Text((m['title'] ?? '').toString(),
                      style: const TextStyle(
                          fontSize: 22, height: 1.3, fontWeight: FontWeight.w900, color: Color(0xFF1F2937))),
                ),
                const SizedBox(width: 10),
                Material(
                  color: Colors.white,
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(999),
                      side: const BorderSide(color: Color(0xFFF1E4D8))),
                  child: IconButton(
                    tooltip: 'لايك',
                    onPressed: () async {
                      await widget.onLike();
                      if (mounted) setState(() {});
                    },
                    icon: Icon(liked ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                        color: liked ? _kRed : const Color(0xFF6B7280)),
                  ),
                ),
              ]),
              const SizedBox(height: 8),
              Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${_priceText(m['price'])} ج.م',
                      style: const TextStyle(
                          fontSize: 28, height: 1, fontWeight: FontWeight.w900, color: Color(0xFFEA580C))),
                  const SizedBox(height: 6),
                  Text(negotiable ? 'قابل للتفاوض' : 'نهائي',
                      style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: negotiable ? const Color(0xFF0D9488) : const Color(0xFF6B7280))),
                ]),
                const Spacer(),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                  decoration: BoxDecoration(color: const Color(0xFFF3F4F6), borderRadius: BorderRadius.circular(999)),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    const Icon(Icons.schedule_rounded, size: 15, color: Color(0xFF6B7280)),
                    const SizedBox(width: 5),
                    Text(_relativeTime(m['approved_at'] ?? m['created_at']),
                        style: const TextStyle(
                            fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF6B7280))),
                  ]),
                ),
              ]),
              const SizedBox(height: 16),
              Wrap(spacing: 8, runSpacing: 8, children: [
                _chip(Icons.verified_rounded, _conditionLabel(m['condition']), const Color(0xFFECFDF5),
                    const Color(0xFF0D9488)),
                _chip(Icons.place_outlined, (m['zone_name'] ?? 'المنزلة').toString(), const Color(0xFFFFF7ED),
                    const Color(0xFFC2410C)),
                _chip(Icons.grid_view_rounded, (m['category_ar'] ?? 'أخرى').toString(), const Color(0xFFF3F4F6),
                    const Color(0xFF374151)),
              ]),
              const Divider(height: 36, color: Color(0xFFF1E4D8)),
              Row(children: [
                const Expanded(
                  child: Text('وصف الإعلان',
                      style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900, color: Color(0xFF1F2937))),
                ),
                TextButton.icon(
                  onPressed: () => widget.onReport(),
                  style: TextButton.styleFrom(foregroundColor: const Color(0xFF9CA3AF)),
                  icon: const Icon(Icons.flag_outlined, size: 17),
                  label: const Text('بلاغ', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                ),
              ]),
              const SizedBox(height: 6),
              Text(description.isEmpty ? 'البائع ما كتبش وصف للإعلان ده.' : description,
                  style: const TextStyle(fontSize: 15, height: 1.9, color: Color(0xFF374151))),
              const SizedBox(height: 20),
              GridView.count(
                crossAxisCount: 2,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 10,
                crossAxisSpacing: 10,
                childAspectRatio: 2.1,
                children: [
                  _spec(Icons.person_outline_rounded, 'البائع', (m['seller_name'] ?? 'مستخدم اطلبها').toString()),
                  _spec(Icons.grid_view_rounded, 'القسم', (m['category_ar'] ?? 'أخرى').toString()),
                  _spec(Icons.verified_rounded, 'الحالة', _conditionLabel(m['condition'])),
                  _spec(Icons.place_outlined, 'المكان', (m['zone_name'] ?? 'المنزلة').toString()),
                ],
              ),
            ]),
          ),
        ],
      ),
      // شريط تحت: محادثة + مشاركة + لايك
      bottomNavigationBar: Container(
        decoration: const BoxDecoration(
            color: Colors.white, border: Border(top: BorderSide(color: Color(0xFFF1E4D8)))),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
            child: Row(children: [
              Expanded(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: _kGradient,
                    borderRadius: BorderRadius.circular(16),
                    boxShadow: [
                      BoxShadow(color: _kOrange.withValues(alpha: 0.3), blurRadius: 14, offset: const Offset(0, 5))
                    ],
                  ),
                  child: ElevatedButton.icon(
                    onPressed: () => widget.onChat(),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.transparent,
                      shadowColor: Colors.transparent,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(58),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    ),
                    icon: const Icon(Icons.chat_bubble_rounded, size: 24),
                    label: const Text('محادثة', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              OutlinedButton(
                onPressed: () => widget.onShare(),
                style: OutlinedButton.styleFrom(
                  foregroundColor: const Color(0xFF9F1239),
                  side: const BorderSide(color: Color(0xFFFED7AA)),
                  minimumSize: const Size(76, 58),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                ),
                child: const Column(mainAxisSize: MainAxisSize.min, children: [
                  Icon(Icons.share_outlined, size: 21),
                  SizedBox(height: 2),
                  Text('مشاركة', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                ]),
              ),
              const SizedBox(width: 10),
              OutlinedButton(
                onPressed: () async {
                  await widget.onLike();
                  if (mounted) setState(() {});
                },
                style: OutlinedButton.styleFrom(
                  foregroundColor: liked ? _kRed : const Color(0xFF4B5563),
                  side: BorderSide(color: liked ? const Color(0xFFFECDD3) : const Color(0xFFFED7AA)),
                  minimumSize: const Size(76, 58),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                ),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Icon(liked ? Icons.favorite_rounded : Icons.favorite_border_rounded, size: 21),
                  const SizedBox(height: 2),
                  Text('$likes', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                ]),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// تكبير الصور: تقليب + تكبير بصابعين + عداد + إغلاق + مصغرات.
class _ImageViewerScreen extends StatefulWidget {
  final List<String> images;
  final String title;
  final int initialIndex;
  const _ImageViewerScreen({required this.images, required this.title, this.initialIndex = 0});

  @override
  State<_ImageViewerScreen> createState() => _ImageViewerScreenState();
}

class _ImageViewerScreenState extends State<_ImageViewerScreen> {
  late final _pageCtrl = PageController(initialPage: widget.initialIndex);
  late int _index = widget.initialIndex;

  @override
  void dispose() {
    _pageCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: SafeArea(
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            child: Row(children: [
              IconButton(
                onPressed: () => Navigator.pop(context),
                icon: const Icon(Icons.close_rounded, color: Colors.white, size: 28),
              ),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(999)),
                child: Text('${_index + 1} من ${widget.images.length}',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)),
              ),
              const Spacer(),
              const SizedBox(width: 48),
            ]),
          ),
          Expanded(
            child: PageView.builder(
              controller: _pageCtrl,
              itemCount: widget.images.length,
              onPageChanged: (i) => setState(() => _index = i),
              itemBuilder: (_, i) => InteractiveViewer(
                minScale: 1,
                maxScale: 5,
                child: Center(child: _marketImage(widget.images[i], fit: BoxFit.contain)),
              ),
            ),
          ),
          if (widget.title.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
              child: Text(widget.title,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w900)),
            ),
          const Padding(
            padding: EdgeInsets.only(bottom: 8),
            child: Text('اسحب للتقليب وكبّر بصابعين',
                style: TextStyle(color: Colors.white54, fontSize: 11.5)),
          ),
          if (widget.images.length > 1)
            SizedBox(
              height: 74,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(14, 4, 14, 14),
                itemCount: widget.images.length,
                separatorBuilder: (_, __) => const SizedBox(width: 8),
                itemBuilder: (_, i) => InkWell(
                  onTap: () => _pageCtrl.animateToPage(i,
                      duration: const Duration(milliseconds: 300), curve: Curves.easeOut),
                  child: Container(
                    width: 58,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: i == _index ? _kOrange : Colors.transparent, width: 2.5),
                    ),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(10),
                      child: _marketImage(widget.images[i], height: 58),
                    ),
                  ),
                ),
              ),
            ),
        ]),
      ),
    );
  }
}
