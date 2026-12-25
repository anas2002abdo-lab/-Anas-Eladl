import 'dart:convert';

import 'package:flutter/material.dart';

import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_page_kit.dart';

/// صفحة «سوق اطلبها» في تطبيق الإدارة — شغل أحمد (مسؤول السوق):
/// إعلانات معلقة موافقة/رفض بسبب، منشورة إيقاف/حذف، بلاغات،
/// محادثات دعم السوق والرد عليها، وإعدادات مدة العرض ومدة المسح بعد التوقف.
class MarketAdminScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  const MarketAdminScreen({super.key, required this.api, required this.user});

  @override
  State<MarketAdminScreen> createState() => _MarketAdminScreenState();
}

class _MarketAdminScreenState extends State<MarketAdminScreen> {
  Map<String, dynamic>? _overview;
  bool _loading = true;
  String? _error;
  String _tab = 'pending'; // pending | approved | reports | support | settings
  final _displayDaysCtrl = TextEditingController();
  final _purgeDaysCtrl = TextEditingController();
  bool _savingSettings = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _displayDaysCtrl.dispose();
    _purgeDaysCtrl.dispose();
    super.dispose();
  }

  List<Map<String, dynamic>> _list(String key) {
    final v = _overview?[key];
    if (v is List) return v.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    return const [];
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await widget.api.fetchMarketAdminOverview();
      if (!mounted) return;
      final settings = data['settings'] is Map ? Map<String, dynamic>.from(data['settings'] as Map) : {};
      setState(() {
        _overview = data;
        _loading = false;
        _displayDaysCtrl.text = '${settings['display_days'] ?? ''}';
        _purgeDaysCtrl.text = '${settings['purge_after_days'] ?? ''}';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  void _snack(String msg) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> _act(Future<void> Function() action, String doneMsg) async {
    try {
      await action();
      _snack(doneMsg);
      await _load();
    } catch (e) {
      _snack(e.toString());
    }
  }

  Future<void> _reject(Map<String, dynamic> m) async {
    final ctrl = TextEditingController();
    final p = AdminPalette.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: p.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        title: Text('رفض الإعلان', style: TextStyle(color: p.ink, fontWeight: FontWeight.w900)),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('«${m['title']}» — اكتب سبب الرفض، هيوصل لصاحب الإعلان في «إعلاناتي».',
              style: TextStyle(color: p.muted, height: 1.5)),
          const SizedBox(height: 12),
          TextField(
            controller: ctrl,
            maxLines: 3,
            decoration: const InputDecoration(
              hintText: 'مثال: الصور مش واضحة، أو الوصف فيه رقم تليفون',
              border: OutlineInputBorder(),
            ),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger, foregroundColor: Colors.white),
            child: const Text('رفض الإعلان', style: TextStyle(fontWeight: FontWeight.w900)),
          ),
        ],
      ),
    );
    if (ok != true) return;
    final reason = ctrl.text.trim();
    if (reason.isEmpty) {
      _snack('اكتب سبب الرفض الأول عشان يوصل لصاحب الإعلان');
      return;
    }
    await _act(
      () => widget.api.moderateMarketListing((m['id'] ?? '').toString(), status: 'rejected', reason: reason),
      'اترفض الإعلان ووصل السبب لصاحبه',
    );
  }

  Future<void> _saveSettings() async {
    final display = int.tryParse(_displayDaysCtrl.text.trim());
    final purge = int.tryParse(_purgeDaysCtrl.text.trim());
    if (display == null || display <= 0 || purge == null || purge < 0) {
      _snack('اكتب مدة العرض ومدة المسح بالأيام أرقام صحيحة');
      return;
    }
    setState(() => _savingSettings = true);
    try {
      await widget.api.updateMarketSettings(displayDays: display, purgeAfterDays: purge);
      _snack('اتحفظت إعدادات السوق');
      await _load();
    } catch (e) {
      _snack(e.toString());
    } finally {
      if (mounted) setState(() => _savingSettings = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final pending = _list('pending');
    final approved = _list('approved');
    final reports = _list('reports');
    final support = _list('support');
    final openReports = reports.where((r) => (r['status'] ?? 'open').toString() == 'open').length;

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const AdminPageHeader(
            title: 'سوق اطلبها',
            subtitle: 'مراجعة الإعلانات والبلاغات ودعم السوق — أحمد مسؤول السوق',
            icon: Icons.storefront_rounded,
          ),
          const SizedBox(height: 14),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              _tabChip('pending', 'معلقة (${pending.length})', Icons.hourglass_top_rounded),
              _tabChip('approved', 'منشورة (${approved.length})', Icons.check_circle_outline_rounded),
              _tabChip('reports', 'بلاغات ($openReports)', Icons.flag_outlined),
              _tabChip('support', 'دعم السوق (${support.length})', Icons.headset_mic_outlined),
              _tabChip('settings', 'الإعدادات', Icons.settings_outlined),
            ]),
          ),
          const SizedBox(height: 8),
          if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 60),
              child: Center(child: CircularProgressIndicator(color: AdminPalette.brandRed)),
            )
          else if (_error != null)
            AdminEmptyNote(text: _error!)
          else if (_tab == 'pending') ...[
            const AdminSectionTitle(title: 'إعلانات بانتظار الموافقة', icon: Icons.hourglass_top_rounded),
            if (pending.isEmpty)
              const AdminEmptyNote(text: 'مفيش إعلانات معلقة — السوق نضيف')
            else
              for (final m in pending) _listingCard(m, pending: true),
          ] else if (_tab == 'approved') ...[
            const AdminSectionTitle(title: 'الإعلانات المنشورة', icon: Icons.storefront_rounded),
            if (approved.isEmpty)
              const AdminEmptyNote(text: 'مفيش إعلانات منشورة دلوقتي')
            else
              for (final m in approved) _listingCard(m, pending: false),
          ] else if (_tab == 'reports') ...[
            const AdminSectionTitle(title: 'بلاغات العملاء', icon: Icons.flag_outlined),
            if (reports.isEmpty)
              const AdminEmptyNote(text: 'مفيش بلاغات')
            else
              for (final r in reports) _reportCard(r),
          ] else if (_tab == 'support') ...[
            const AdminSectionTitle(title: 'محادثات دعم السوق', icon: Icons.headset_mic_outlined),
            if (support.isEmpty)
              const AdminEmptyNote(text: 'مفيش محادثات دعم لسه')
            else
              for (final t in support) _supportTile(t),
          ] else ...[
            const AdminSectionTitle(title: 'إعدادات السوق', icon: Icons.settings_outlined),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: p.surface,
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: p.border),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('مدة عرض الإعلان بعد الموافقة (بالأيام)',
                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w900)),
                const SizedBox(height: 4),
                Text('بعدها الإعلان ينتهي ويتوقف عرضه في السوق.',
                    style: TextStyle(color: p.muted, fontSize: 12.5)),
                const SizedBox(height: 10),
                TextField(
                  controller: _displayDaysCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(border: OutlineInputBorder(), suffixText: 'يوم'),
                ),
                const SizedBox(height: 18),
                Text('مدة المسح النهائي بعد التوقف (بالأيام)',
                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w900)),
                const SizedBox(height: 4),
                Text('الإعلان اللي اتباع أو انتهى أو اترفض أو اتوقف يتمسح خالص بصوره بعد المدة دي.',
                    style: TextStyle(color: p.muted, fontSize: 12.5)),
                const SizedBox(height: 10),
                TextField(
                  controller: _purgeDaysCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(border: OutlineInputBorder(), suffixText: 'يوم'),
                ),
                const SizedBox(height: 18),
                AdminPrimaryButton(
                  label: 'حفظ إعدادات السوق',
                  icon: Icons.save_rounded,
                  busy: _savingSettings,
                  onPressed: _saveSettings,
                ),
              ]),
            ),
          ],
        ],
      ),
    );
  }

  Widget _tabChip(String key, String label, IconData icon) {
    final p = AdminPalette.of(context);
    final selected = _tab == key;
    return Padding(
      padding: const EdgeInsetsDirectional.only(end: 8),
      child: InkWell(
        onTap: () => setState(() => _tab = key),
        borderRadius: BorderRadius.circular(999),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
          decoration: BoxDecoration(
            color: selected ? AdminPalette.brandRed : p.surface,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: selected ? AdminPalette.brandRed : p.border),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 16, color: selected ? Colors.white : p.muted),
            const SizedBox(width: 6),
            Text(label,
                style: TextStyle(
                    fontWeight: FontWeight.w900, fontSize: 12.5, color: selected ? Colors.white : p.ink)),
          ]),
        ),
      ),
    );
  }

  Widget _thumb(Map<String, dynamic> m) {
    var url = '';
    final imgs = m['images'];
    if (imgs is List && imgs.isNotEmpty) url = imgs.first.toString();
    if (url.isEmpty) url = (m['image_url'] ?? '').toString();
    Widget child;
    if (url.startsWith('data:image') && url.contains(',')) {
      try {
        child = Image.memory(base64Decode(url.split(',').last), fit: BoxFit.cover);
      } catch (_) {
        child = const Icon(Icons.image_outlined, color: AdminPalette.brandAmber);
      }
    } else if (url.startsWith('http')) {
      child = Image.network(url,
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => const Icon(Icons.image_outlined, color: AdminPalette.brandAmber));
    } else {
      child = const Icon(Icons.image_outlined, color: AdminPalette.brandAmber);
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(14),
      child: SizedBox(width: 84, height: 84, child: child),
    );
  }

  String _conditionLabel(dynamic raw) =>
      const {'used': 'مستعمل', 'good': 'حالة جيدة', 'like_new': 'كسر زيرو', 'new': 'جديد'}[
          (raw ?? '').toString()] ??
      'مستعمل';

  Widget _listingCard(Map<String, dynamic> m, {required bool pending}) {
    final p = AdminPalette.of(context);
    final id = (m['id'] ?? '').toString();
    final negotiable = m['is_negotiable'] == true || m['is_negotiable'] == 1;
    final reportsCount = (m['reports_count'] as num?)?.toInt() ?? 0;
    final likes = (m['likes_count'] as num?)?.toInt() ?? 0;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: p.border),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _thumb(m),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text((m['title'] ?? '').toString(),
                  style: TextStyle(color: p.ink, fontWeight: FontWeight.w900, fontSize: 15)),
              const SizedBox(height: 3),
              Text(
                '${m['seller_name'] ?? ''} · ${m['category_ar'] ?? ''} · ${_conditionLabel(m['condition'])} · ${m['zone_name'] ?? ''}',
                style: TextStyle(color: p.muted, fontSize: 12),
              ),
              const SizedBox(height: 4),
              Text(
                '${m['price']} ج.م ${negotiable ? '· قابل للتفاوض' : '· نهائي'} · ❤ $likes'
                '${reportsCount > 0 ? ' · بلاغات: $reportsCount' : ''}',
                style: const TextStyle(
                    color: AdminPalette.orangeDeep, fontWeight: FontWeight.w900, fontSize: 13),
              ),
              if ((m['description'] ?? '').toString().trim().isNotEmpty) ...[
                const SizedBox(height: 4),
                Text((m['description'] ?? '').toString(),
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: p.muted, fontSize: 12.5, height: 1.45)),
              ],
              if (m['expires_at'] != null)
                Text('ينتهي عرضه: ${m['expires_at']}',
                    style: TextStyle(color: p.muted, fontSize: 11.5)),
            ]),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          if (pending) ...[
            Expanded(
              child: FilledButton.icon(
                onPressed: () => _act(
                  () => widget.api.moderateMarketListing(id, status: 'approved'),
                  'اتنشر الإعلان في السوق',
                ),
                style: FilledButton.styleFrom(
                    backgroundColor: AdminPalette.emeraldDeep, foregroundColor: Colors.white),
                icon: const Icon(Icons.check_rounded, size: 18),
                label: const Text('موافقة ونشر', style: TextStyle(fontWeight: FontWeight.w900)),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => _reject(m),
                style: OutlinedButton.styleFrom(foregroundColor: AdminPalette.danger),
                icon: const Icon(Icons.close_rounded, size: 18),
                label: const Text('رفض بسبب', style: TextStyle(fontWeight: FontWeight.w900)),
              ),
            ),
          ] else ...[
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () async {
                  final ok = await confirmAdminAction(context,
                      title: 'إيقاف الإعلان؟',
                      message: 'هيتوقف عرض «${m['title']}» في السوق فورًا.',
                      confirmLabel: 'إيقاف');
                  if (ok) {
                    await _act(
                      () => widget.api.moderateMarketListing(id, status: 'hidden'),
                      'اتوقف عرض الإعلان',
                    );
                  }
                },
                icon: const Icon(Icons.visibility_off_outlined, size: 18),
                label: const Text('إيقاف', style: TextStyle(fontWeight: FontWeight.w900)),
              ),
            ),
          ],
          const SizedBox(width: 8),
          Expanded(
            child: OutlinedButton.icon(
              onPressed: () async {
                final ok = await confirmAdminAction(context,
                    title: 'حذف الإعلان نهائيًا؟',
                    message: 'هيتمسح «${m['title']}» بصوره ومحادثاته ومش هينفع يرجع.',
                    confirmLabel: 'حذف نهائي',
                    danger: true);
                if (ok) {
                  await _act(() => widget.api.deleteMarketListing(id), 'اتحذف الإعلان نهائيًا');
                }
              },
              style: OutlinedButton.styleFrom(foregroundColor: AdminPalette.danger),
              icon: const Icon(Icons.delete_outline_rounded, size: 18),
              label: const Text('حذف', style: TextStyle(fontWeight: FontWeight.w900)),
            ),
          ),
        ]),
      ]),
    );
  }

  Widget _reportCard(Map<String, dynamic> r) {
    final p = AdminPalette.of(context);
    final status = (r['status'] ?? 'open').toString();
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: p.border),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.flag_rounded, color: AdminPalette.danger, size: 19),
          const SizedBox(width: 8),
          Expanded(
            child: Text((r['listing_title'] ?? 'إعلان').toString(),
                style: TextStyle(color: p.ink, fontWeight: FontWeight.w900)),
          ),
          Text(status == 'open' ? 'مفتوح' : status == 'resolved' ? 'اتحل' : 'اترفض',
              style: TextStyle(
                  color: status == 'open' ? AdminPalette.danger : p.muted,
                  fontWeight: FontWeight.w900,
                  fontSize: 12)),
        ]),
        const SizedBox(height: 6),
        Text('السبب: ${r['reason'] ?? ''}', style: TextStyle(color: p.muted, height: 1.5)),
        Text('بلغ عنه: ${r['reporter_name'] ?? ''} · ${r['created_at'] ?? ''}',
            style: TextStyle(color: p.muted, fontSize: 12)),
        if (status == 'open') ...[
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: FilledButton(
                onPressed: () => _act(
                  () => widget.api.updateMarketReport((r['id'] ?? '').toString(), 'resolved'),
                  'اتعلّم البلاغ إنه اتحل',
                ),
                style: FilledButton.styleFrom(
                    backgroundColor: AdminPalette.emeraldDeep, foregroundColor: Colors.white),
                child: const Text('اتحل', style: TextStyle(fontWeight: FontWeight.w900)),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton(
                onPressed: () => _act(
                  () => widget.api.updateMarketReport((r['id'] ?? '').toString(), 'dismissed'),
                  'اترفض البلاغ',
                ),
                child: const Text('رفض البلاغ', style: TextStyle(fontWeight: FontWeight.w900)),
              ),
            ),
          ]),
        ],
      ]),
    );
  }

  Widget _supportTile(Map<String, dynamic> t) {
    final p = AdminPalette.of(context);
    final unread = (t['unread'] as num?)?.toInt() ?? 0;
    final name = (t['customer_name'] ?? 'عميل اطلبها').toString();
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: p.border),
      ),
      child: ListTile(
        leading: CircleAvatar(
          backgroundColor: AdminPalette.brandRed,
          child: Text(name.isNotEmpty ? String.fromCharCode(name.runes.first) : 'ع',
              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900)),
        ),
        title: Text(name, style: TextStyle(color: p.ink, fontWeight: FontWeight.w900)),
        subtitle: Text((t['last_message'] ?? '').toString(),
            maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: p.muted)),
        trailing: unread > 0
            ? Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration:
                    BoxDecoration(color: AdminPalette.brandRed, borderRadius: BorderRadius.circular(999)),
                child: Text('$unread',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 12)),
              )
            : Icon(Icons.chevron_left_rounded, color: p.muted),
        onTap: () async {
          await Navigator.of(context).push(MaterialPageRoute(
            builder: (_) => _MarketSupportThreadScreen(api: widget.api, thread: t),
          ));
          _load();
        },
      ),
    );
  }
}

/// محادثة دعم سوق واحدة — الرد باسم أحمد.
class _MarketSupportThreadScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final Map<String, dynamic> thread;
  const _MarketSupportThreadScreen({required this.api, required this.thread});

  @override
  State<_MarketSupportThreadScreen> createState() => _MarketSupportThreadScreenState();
}

class _MarketSupportThreadScreenState extends State<_MarketSupportThreadScreen> {
  final _ctrl = TextEditingController();
  final _scroll = ScrollController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;

  String get _customerId =>
      (widget.thread['customer_id'] ?? widget.thread['id'] ?? '').toString();

  @override
  void initState() {
    super.initState();
    final embedded = widget.thread['messages'];
    if (embedded is List && embedded.isNotEmpty) {
      _messages = embedded.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      _loading = false;
    } else {
      _load();
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final items = await widget.api.fetchMarketSupportMessages(_customerId);
      if (!mounted) return;
      setState(() {
        _messages = items;
        _loading = false;
      });
      _jump();
    } catch (_) {
      if (!mounted) return;
      // لو السيرفر ما بيرجعش رسائل المحادثة لوحدها، نعرض آخر رسالة معروفة.
      final last = (widget.thread['last_message'] ?? '').toString();
      setState(() {
        _loading = false;
        if (last.isNotEmpty && _messages.isEmpty) {
          _messages = [
            {'sender_role': 'customer', 'body': last, 'created_at': widget.thread['last_message_at']}
          ];
        }
      });
    }
  }

  void _jump() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  Future<void> _send() async {
    final body = _ctrl.text.trim();
    if (body.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendMarketSupportMessage(_customerId, body);
      _ctrl.clear();
      setState(() => _messages = [
            ..._messages,
            {'sender_role': 'ahmed', 'sender_name': 'أحمد', 'body': body}
          ]);
      _jump();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Scaffold(
      backgroundColor: p.bg,
      appBar: AppBar(
        backgroundColor: p.surface,
        foregroundColor: p.ink,
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text((widget.thread['customer_name'] ?? 'عميل اطلبها').toString(),
              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          const Text('دعم سوق اطلبها — الرد باسم أحمد',
              style: TextStyle(fontSize: 11.5, color: AdminPalette.brandAmber)),
        ]),
      ),
      body: Column(children: [
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator(color: AdminPalette.brandRed))
              : _messages.isEmpty
                  ? Center(child: Text('مفيش رسائل لسه', style: TextStyle(color: p.muted)))
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.all(14),
                      itemCount: _messages.length,
                      itemBuilder: (_, i) {
                        final m = _messages[i];
                        final fromCustomer = (m['sender_role'] ?? '').toString() == 'customer';
                        return Align(
                          alignment:
                              fromCustomer ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
                          child: Container(
                            margin: const EdgeInsets.only(bottom: 10),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            constraints:
                                BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
                            decoration: BoxDecoration(
                              color: fromCustomer ? p.surface : AdminPalette.brandRed,
                              borderRadius: BorderRadius.circular(18),
                              border: fromCustomer ? Border.all(color: p.border) : null,
                            ),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(
                                fromCustomer
                                    ? (widget.thread['customer_name'] ?? 'العميل').toString()
                                    : (m['sender_name'] ?? 'أحمد').toString(),
                                style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w900,
                                    color: fromCustomer ? AdminPalette.brandAmber : Colors.white70),
                              ),
                              Text((m['body'] ?? '').toString(),
                                  style: TextStyle(
                                      height: 1.5, color: fromCustomer ? p.ink : Colors.white)),
                            ]),
                          ),
                        );
                      },
                    ),
        ),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _ctrl,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  decoration: InputDecoration(
                    hintText: 'اكتب رد أحمد...',
                    filled: true,
                    fillColor: p.surface,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(999)),
                    contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: _sending ? null : _send,
                style: FilledButton.styleFrom(
                  backgroundColor: AdminPalette.brandRed,
                  foregroundColor: Colors.white,
                  shape: const CircleBorder(),
                  padding: const EdgeInsets.all(14),
                ),
                child: _sending
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5))
                    : const Icon(Icons.send_rounded),
              ),
            ]),
          ),
        ),
      ]),
    );
  }
}
