import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';
import 'order_detail_screen.dart';

class OrdersMonitorScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String initialFilter;

  const OrdersMonitorScreen({
    super.key,
    required this.api,
    required this.user,
    this.initialFilter = 'all',
  });

  @override
  State<OrdersMonitorScreen> createState() => _OrdersMonitorScreenState();
}

class _OrdersMonitorScreenState extends State<OrdersMonitorScreen> {
  final _searchCtrl = TextEditingController();
  late String _filter;
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _orders = [];

  static const _filters = [
    ('all', 'الكل'),
    ('unassigned', 'غير مسند'),
    ('preparing', 'قيد التجهيز'),
    ('ready_for_pickup', 'جاهز للاستلام'),
    ('on_the_way', 'في الطريق'),
    ('delivered', 'تم التسليم'),
    ('cancelled', 'ملغي'),
  ];

  @override
  void initState() {
    super.initState();
    _filter = widget.initialFilter;
    _load();
  }

  @override
  void didUpdateWidget(covariant OrdersMonitorScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialFilter != widget.initialFilter) {
      _filter = widget.initialFilter;
      _load();
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final apiStatus = (_filter == 'all' || _filter == 'unassigned') ? 'all' : _filter;
      final list = await widget.api.fetchOrders(status: apiStatus, q: _searchCtrl.text.trim(), limit: 120);
      final filtered = _filter == 'unassigned'
          ? list.where((o) {
              final st = (o['status'] ?? '').toString();
              final cap = (o['captain_id'] ?? '').toString();
              return cap.isEmpty && !['delivered', 'cancelled', 'refunded'].contains(st);
            }).toList()
          : list;
      if (!mounted) return;
      setState(() => _orders = filtered);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  int _waitMinutes(Map<String, dynamic> order) {
    final created = DateTime.tryParse((order['created_at'] ?? '').toString().replaceFirst(' ', 'T'));
    if (created == null) return 0;
    final st = (order['status'] ?? '').toString();
    if (['delivered', 'cancelled', 'refunded'].contains(st)) return 0;
    return DateTime.now().difference(created.toLocal()).inMinutes.clamp(0, 9999);
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
          child: TextField(
            controller: _searchCtrl,
            style: TextStyle(color: p.ink),
            onSubmitted: (_) => _load(),
            decoration: InputDecoration(
              hintText: 'ابحث برقم الطلب، العميل، الهاتف، أو المتجر...',
              prefixIcon: const Icon(Icons.search_rounded),
              suffixIcon: IconButton(
                icon: const Icon(Icons.clear_rounded),
                onPressed: () {
                  _searchCtrl.clear();
                  _load();
                },
              ),
              contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            ),
          ),
        ),
        SizedBox(
          height: 44,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            itemCount: _filters.length,
            separatorBuilder: (_, __) => const SizedBox(width: 8),
            itemBuilder: (_, idx) {
              final (key, label) = _filters[idx];
              final selected = _filter == key;
              return ChoiceChip(
                selected: selected,
                label: Text(label),
                selectedColor: AdminPalette.purple,
                labelStyle: TextStyle(
                  color: selected ? Colors.white : p.ink,
                  fontWeight: FontWeight.w700,
                  fontSize: 12,
                ),
                onSelected: (_) {
                  setState(() => _filter = key);
                  _load();
                },
              );
            },
          ),
        ),
        const SizedBox(height: 6),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(_error!, style: const TextStyle(color: AdminPalette.danger)),
                            const SizedBox(height: 12),
                            OutlinedButton(onPressed: _load, child: const Text('إعادة المحاولة')),
                          ],
                        ),
                      ),
                    )
                  : _orders.isEmpty
                      ? const AdminEmptyState(
                          icon: Icons.inbox_outlined,
                          title: 'لا توجد طلبات مطابقة',
                          subtitle: 'غيّر الفلتر أو اسحب للأسفل للتحديث',
                        )
                      : RefreshIndicator(
                          onRefresh: _load,
                          child: ListView.separated(
                            padding: const EdgeInsets.all(14),
                            itemCount: _orders.length,
                            separatorBuilder: (_, __) => const SizedBox(height: 10),
                            itemBuilder: (_, idx) {
                              final o = _orders[idx];
                              final st = (o['status'] ?? '').toString();
                              final waitMin = _waitMinutes(o);
                              final unassigned = (o['captain_id'] ?? '').toString().isEmpty &&
                                  !['delivered', 'cancelled', 'refunded'].contains(st);
                              return AdminSurfaceCard(
                                borderColor: unassigned && waitMin >= 5
                                    ? AdminPalette.danger.withValues(alpha: 0.65)
                                    : null,
                                onTap: () async {
                                  await Navigator.of(context).push(
                                    MaterialPageRoute(
                                      builder: (_) => OrderDetailScreen(
                                        api: widget.api,
                                        user: widget.user,
                                        orderId: o['id'].toString(),
                                      ),
                                    ),
                                  );
                                  _load();
                                },
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Text(
                                          '#${o['order_number'] ?? o['id']}',
                                          style: TextStyle(
                                            fontWeight: FontWeight.w800,
                                            fontSize: 15,
                                            color: p.ink,
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        StatusPill(
                                          text: orderStatusLabelAr(st),
                                          color: orderStatusColor(st),
                                          solid: st == 'delivered',
                                        ),
                                        const Spacer(),
                                        Text(
                                          formatMoney(o['total_amount']),
                                          style: const TextStyle(
                                            fontWeight: FontWeight.w900,
                                            color: AdminPalette.orange,
                                          ),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 8),
                                    Text(
                                      'المتجر: ${o['merchant_name'] ?? '—'}  •  العميل: ${o['customer_name'] ?? '—'}',
                                      style: TextStyle(
                                        fontSize: 13,
                                        color: p.ink,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                    const SizedBox(height: 6),
                                    Row(
                                      children: [
                                        Icon(
                                          unassigned ? Icons.person_off_outlined : Icons.delivery_dining_rounded,
                                          size: 15,
                                          color: unassigned ? AdminPalette.danger : AdminPalette.emerald,
                                        ),
                                        const SizedBox(width: 6),
                                        Expanded(
                                          child: Text(
                                            unassigned
                                                ? 'غير مسند لكابتن'
                                                : 'الكابتن: ${o['captain_name'] ?? o['captain_id']}',
                                            style: TextStyle(
                                              fontSize: 12.5,
                                              fontWeight: FontWeight.w700,
                                              color: unassigned ? AdminPalette.danger : p.muted,
                                            ),
                                          ),
                                        ),
                                        if (waitMin > 0)
                                          Text(
                                            'منذ $waitMin د',
                                            style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.w800,
                                              color: waitMin >= 10
                                                  ? AdminPalette.danger
                                                  : (waitMin >= 5 ? AdminPalette.orange : p.muted),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ],
                                ),
                              );
                            },
                          ),
                        ),
        ),
      ],
    );
  }
}
