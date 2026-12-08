import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';
import 'order_detail_screen.dart';

class UnifiedSearchScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;

  const UnifiedSearchScreen({
    super.key,
    required this.api,
    required this.user,
  });

  @override
  State<UnifiedSearchScreen> createState() => _UnifiedSearchScreenState();
}

class _UnifiedSearchScreenState extends State<UnifiedSearchScreen> {
  final _ctrl = TextEditingController();
  bool _loading = false;
  String? _error;
  Map<String, dynamic>? _results;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Future<void> _search() async {
    final q = _ctrl.text.trim();
    if (q.isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.unifiedSearch(q);
      if (!mounted) return;
      setState(() => _results = res);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final orders = ((_results?['orders'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final customers = ((_results?['customers'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final captains = ((_results?['captains'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final merchants = ((_results?['merchants'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: p.bg,
        appBar: AppBar(
          backgroundColor: p.surface,
          foregroundColor: p.ink,
          elevation: 0,
          title: TextField(
            controller: _ctrl,
            autofocus: true,
            style: TextStyle(color: p.ink),
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _search(),
            decoration: const InputDecoration(
              hintText: 'ابحث برقم الطلب، العميل، الهاتف، الكابتن أو المتجر...',
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
              filled: false,
            ),
          ),
          actions: [
            IconButton(
              icon: const Icon(Icons.search_rounded),
              onPressed: _search,
            ),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? Center(child: Text(_error!, style: const TextStyle(color: AdminPalette.danger)))
                : _results == null
                    ? const AdminEmptyState(
                        icon: Icons.manage_search_rounded,
                        title: 'البحث المركزي',
                        subtitle: 'ابحث فورياً في الطلبات والعملاء والكباتن والمتاجر المصرح لك بها',
                      )
                    : (orders.isEmpty && customers.isEmpty && captains.isEmpty && merchants.isEmpty)
                        ? const AdminEmptyState(
                            icon: Icons.search_off_rounded,
                            title: 'لا توجد نتائج مطابقة',
                            subtitle: 'جرّب رقم الطلب أو جزء من الاسم أو رقم الهاتف',
                          )
                        : ListView(
                            padding: const EdgeInsets.all(14),
                            children: [
                              if (orders.isNotEmpty) ...[
                                _sectionHeader(p, 'الطلبات (${orders.length})'),
                                ...orders.map((o) => Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: AdminSurfaceCard(
                                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                        onTap: () => Navigator.of(context).push(
                                          MaterialPageRoute(
                                            builder: (_) => OrderDetailScreen(
                                              api: widget.api,
                                              user: widget.user,
                                              orderId: o['id'].toString(),
                                            ),
                                          ),
                                        ),
                                        child: ListTile(
                                          contentPadding: EdgeInsets.zero,
                                          leading: CircleAvatar(
                                            backgroundColor: AdminPalette.purple.withValues(alpha: 0.2),
                                            child: const Icon(Icons.receipt_long_rounded, color: AdminPalette.purpleGlow),
                                          ),
                                          title: Text(
                                            'طلب #${o['order_number'] ?? o['id']} • ${formatMoney(o['total_amount'])}',
                                            style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                                          ),
                                          subtitle: Text(
                                            '${o['customer_name'] ?? ''} • ${o['merchant_name'] ?? ''}',
                                            style: TextStyle(color: p.muted),
                                          ),
                                          trailing: StatusPill(
                                            text: orderStatusLabelAr((o['status'] ?? '').toString()),
                                            color: orderStatusColor((o['status'] ?? '').toString()),
                                          ),
                                        ),
                                      ),
                                    )),
                                const SizedBox(height: 12),
                              ],
                              if (customers.isNotEmpty) ...[
                                _sectionHeader(p, 'العملاء (${customers.length})'),
                                ...customers.map((c) => Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: AdminSurfaceCard(
                                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                        child: ListTile(
                                          contentPadding: EdgeInsets.zero,
                                          leading: CircleAvatar(
                                            backgroundColor: AdminPalette.blue.withValues(alpha: 0.2),
                                            child: const Icon(Icons.person_outline_rounded, color: AdminPalette.blueSky),
                                          ),
                                          title: Text(
                                            (c['full_name'] ?? '').toString(),
                                            style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                                          ),
                                          subtitle: Text(
                                            '${c['phone'] ?? ''} • ${c['email'] ?? ''}',
                                            style: TextStyle(color: p.muted),
                                          ),
                                        ),
                                      ),
                                    )),
                                const SizedBox(height: 12),
                              ],
                              if (captains.isNotEmpty) ...[
                                _sectionHeader(p, 'الكباتن (${captains.length})'),
                                ...captains.map((c) {
                                  final avail = (c['availability_status'] ?? 'offline').toString();
                                  final isAvailable = avail == 'available';
                                  final isBusy = avail == 'busy';
                                  return Padding(
                                    padding: const EdgeInsets.only(bottom: 8),
                                    child: AdminSurfaceCard(
                                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                      child: ListTile(
                                        contentPadding: EdgeInsets.zero,
                                        leading: CircleAvatar(
                                          backgroundColor: AdminPalette.emerald.withValues(alpha: 0.2),
                                          child: const Icon(Icons.delivery_dining_rounded, color: AdminPalette.emerald),
                                        ),
                                        title: Text(
                                          (c['full_name'] ?? '').toString(),
                                          style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                                        ),
                                        subtitle: Text(
                                          '${c['phone'] ?? ''} • ${c['vehicle_type'] ?? ''} • ${c['zone_name'] ?? ''}',
                                          style: TextStyle(color: p.muted),
                                        ),
                                        trailing: StatusPill(
                                          text: isAvailable ? 'متاح' : (isBusy ? 'مشغول' : 'غير متصل'),
                                          color: isAvailable ? AdminPalette.emerald : (isBusy ? AdminPalette.orange : AdminColors.muted),
                                        ),
                                      ),
                                    ),
                                  );
                                }),
                                const SizedBox(height: 12),
                              ],
                              if (merchants.isNotEmpty) ...[
                                _sectionHeader(p, 'المتاجر (${merchants.length})'),
                                ...merchants.map((m) {
                                  final isOpen = m['is_open_now'] == 1 || m['is_open_now'] == true;
                                  return Padding(
                                    padding: const EdgeInsets.only(bottom: 8),
                                    child: AdminSurfaceCard(
                                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                      child: ListTile(
                                        contentPadding: EdgeInsets.zero,
                                        leading: CircleAvatar(
                                          backgroundColor: AdminPalette.orange.withValues(alpha: 0.2),
                                          child: const Icon(Icons.storefront_rounded, color: AdminPalette.orange),
                                        ),
                                        title: Text(
                                          (m['business_name_ar'] ?? '').toString(),
                                          style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                                        ),
                                        subtitle: Text(
                                          '${m['phone'] ?? ''} • ${m['zone_name'] ?? ''}',
                                          style: TextStyle(color: p.muted),
                                        ),
                                        trailing: StatusPill(
                                          text: isOpen ? 'مفتوح' : 'مغلق',
                                          color: isOpen ? AdminPalette.emerald : AdminPalette.danger,
                                        ),
                                      ),
                                    ),
                                  );
                                }),
                              ],
                            ],
                          ),
      ),
    );
  }

  Widget _sectionHeader(AdminPalette p, String title) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        title,
        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: p.ink),
      ),
    );
  }
}
