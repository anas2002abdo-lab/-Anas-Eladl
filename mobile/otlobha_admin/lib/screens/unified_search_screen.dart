import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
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
    final orders = ((_results?['orders'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final customers = ((_results?['customers'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final captains = ((_results?['captains'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final merchants = ((_results?['merchants'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: AdminColors.canvas,
        appBar: AppBar(
          backgroundColor: Colors.white,
          foregroundColor: AdminColors.ink,
          elevation: 0.5,
          title: TextField(
            controller: _ctrl,
            autofocus: true,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _search(),
            decoration: const InputDecoration(
              hintText: 'ابحث برقم الطلب، اسم العميل، الهاتف، الكابتن أو المتجر...',
              border: InputBorder.none,
            ),
          ),
          actions: [
            IconButton(
              icon: const Icon(Icons.search),
              onPressed: _search,
            ),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? Center(child: Text(_error!, style: const TextStyle(color: AdminColors.danger)))
                : _results == null
                    ? const AdminEmptyState(
                        icon: Icons.manage_search,
                        title: 'البحث المركزي',
                        subtitle: 'ابحث فورياً في الطلبات والعملاء والكباتن والمتاجر المصرح لك بها',
                      )
                    : (orders.isEmpty && customers.isEmpty && captains.isEmpty && merchants.isEmpty)
                        ? const AdminEmptyState(
                            icon: Icons.search_off,
                            title: 'لا توجد نتائج مطابقة',
                            subtitle: 'جرّب رقم الطلب أو جزء من الاسم أو رقم الهاتف',
                          )
                        : ListView(
                            padding: const EdgeInsets.all(16),
                            children: [
                              if (orders.isNotEmpty) ...[
                                _sectionHeader('الطلبات (${orders.length})'),
                                ...orders.map((o) => Card(
                                      margin: const EdgeInsets.only(bottom: 8),
                                      child: ListTile(
                                        leading: const CircleAvatar(
                                          backgroundColor: AdminColors.canvas,
                                          child: Icon(Icons.receipt_long, color: AdminColors.primary),
                                        ),
                                        title: Text(
                                          'طلب #${o['order_number'] ?? o['id']} • ${formatMoney(o['total_amount'])}',
                                          style: const TextStyle(fontWeight: FontWeight.w700),
                                        ),
                                        subtitle: Text('${o['customer_name'] ?? ''} • ${o['merchant_name'] ?? ''}'),
                                        trailing: StatusPill(
                                          text: orderStatusLabelAr((o['status'] ?? '').toString()),
                                          color: orderStatusColor((o['status'] ?? '').toString()),
                                        ),
                                        onTap: () => Navigator.of(context).push(
                                          MaterialPageRoute(
                                            builder: (_) => OrderDetailScreen(
                                              api: widget.api,
                                              user: widget.user,
                                              orderId: o['id'].toString(),
                                            ),
                                          ),
                                        ),
                                      ),
                                    )),
                                const SizedBox(height: 12),
                              ],
                              if (customers.isNotEmpty) ...[
                                _sectionHeader('العملاء (${customers.length})'),
                                ...customers.map((c) => Card(
                                      margin: const EdgeInsets.only(bottom: 8),
                                      child: ListTile(
                                        leading: const CircleAvatar(
                                          backgroundColor: AdminColors.canvas,
                                          child: Icon(Icons.person_outline, color: AdminColors.info),
                                        ),
                                        title: Text((c['full_name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                                        subtitle: Text('${c['phone'] ?? ''} • ${c['email'] ?? ''}'),
                                      ),
                                    )),
                                const SizedBox(height: 12),
                              ],
                              if (captains.isNotEmpty) ...[
                                _sectionHeader('الكباتن (${captains.length})'),
                                ...captains.map((c) {
                                  final avail = (c['availability_status'] ?? 'offline').toString();
                                  final isAvailable = avail == 'available';
                                  final isBusy = avail == 'busy';
                                  return Card(
                                    margin: const EdgeInsets.only(bottom: 8),
                                    child: ListTile(
                                      leading: const CircleAvatar(
                                        backgroundColor: AdminColors.canvas,
                                        child: Icon(Icons.delivery_dining, color: AdminColors.success),
                                      ),
                                      title: Text((c['full_name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                                      subtitle: Text('${c['phone'] ?? ''} • ${c['vehicle_type'] ?? ''} • ${c['zone_name'] ?? ''}'),
                                      trailing: StatusPill(
                                        text: isAvailable ? 'متاح' : (isBusy ? 'مشغول' : 'غير متصل'),
                                        color: isAvailable ? AdminColors.success : (isBusy ? AdminColors.warning : AdminColors.muted),
                                      ),
                                    ),
                                  );
                                }),
                                const SizedBox(height: 12),
                              ],
                              if (merchants.isNotEmpty) ...[
                                _sectionHeader('المتاجر (${merchants.length})'),
                                ...merchants.map((m) {
                                  final isOpen = m['is_open_now'] == 1 || m['is_open_now'] == true;
                                  return Card(
                                    margin: const EdgeInsets.only(bottom: 8),
                                    child: ListTile(
                                      leading: const CircleAvatar(
                                        backgroundColor: AdminColors.canvas,
                                        child: Icon(Icons.storefront, color: AdminColors.warning),
                                      ),
                                      title: Text((m['business_name_ar'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700)),
                                      subtitle: Text('${m['phone'] ?? ''} • ${m['zone_name'] ?? ''}'),
                                      trailing: StatusPill(
                                        text: isOpen ? 'مفتوح' : 'مغلق',
                                        color: isOpen ? AdminColors.success : AdminColors.danger,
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

  Widget _sectionHeader(String title) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        title,
        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: AdminColors.ink),
      ),
    );
  }
}
