import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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
  String _sortBy = 'newest'; // newest | oldest | highest
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _allOrders = [];

  static const _filters = [
    ('all', 'الكل', Icons.view_list_rounded),
    ('new', 'جديدة', Icons.bolt_rounded),
    ('preparing', 'قيد التجهيز', Icons.restaurant_rounded),
    ('ready_for_pickup', 'جاهزة', Icons.check_circle_rounded),
    ('on_the_way', 'مع الكابتن', Icons.two_wheeler_rounded),
    ('delivered', 'مكتملة', Icons.verified_rounded),
    ('cancelled', 'ملغاة', Icons.block_rounded),
    ('unassigned', 'غير مسند', Icons.person_off_rounded),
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
      final list = await widget.api.fetchOrders(
        status: 'all',
        q: _searchCtrl.text.trim(),
        limit: 150,
      );
      if (!mounted) return;
      setState(() => _allOrders = list);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  int _countStatus(List<String> statuses) {
    return _allOrders.where((o) => statuses.contains((o['status'] ?? '').toString())).length;
  }

  List<Map<String, dynamic>> get _filteredOrders {
    final list = _allOrders.where((o) {
      final st = (o['status'] ?? '').toString();
      final cap = (o['captain_id'] ?? '').toString();
      switch (_filter) {
        case 'all':
          return true;
        case 'new':
          return st == 'pending_merchant' || st == 'awaiting_quote';
        case 'unassigned':
          return cap.isEmpty && !['delivered', 'cancelled', 'refunded'].contains(st);
        case 'on_the_way':
          return st == 'on_the_way' || st == 'pickup_store';
        case 'cancelled':
          return st == 'cancelled' || st == 'refunded';
        default:
          return st == _filter;
      }
    }).toList();

    list.sort((a, b) {
      if (_sortBy == 'highest') {
        final av = double.tryParse('${a['total_amount'] ?? 0}') ?? 0;
        final bv = double.tryParse('${b['total_amount'] ?? 0}') ?? 0;
        return bv.compareTo(av);
      }
      final at = (a['created_at'] ?? '').toString();
      final bt = (b['created_at'] ?? '').toString();
      return _sortBy == 'oldest' ? at.compareTo(bt) : bt.compareTo(at);
    });
    return list;
  }

  int _waitMinutes(Map<String, dynamic> order) {
    final created = DateTime.tryParse((order['created_at'] ?? '').toString().replaceFirst(' ', 'T'));
    if (created == null) return 0;
    return DateTime.now().difference(created.toLocal()).inMinutes.clamp(0, 99999);
  }

  String _elapsedLabel(Map<String, dynamic> order) {
    final mins = _waitMinutes(order);
    if (mins < 1) return 'الآن';
    if (mins < 60) return '$mins دقيقة';
    final hrs = mins ~/ 60;
    if (hrs < 24) return '$hrs ساعة';
    return '${hrs ~/ 24} يوم';
  }

  String _stageSubLabel(String st) {
    switch (st) {
      case 'pending_merchant':
      case 'awaiting_quote':
        return 'منذ الطلب';
      case 'preparing':
        return 'منذ التجهيز';
      case 'ready_for_pickup':
        return 'منذ الجاهزية';
      case 'pickup_store':
      case 'on_the_way':
        return 'في الطريق';
      case 'delivered':
        return 'تم التوصيل';
      default:
        return 'ملغي';
    }
  }

  List<Color> _ctaGradient(String st) {
    switch (st) {
      case 'preparing':
        return const [Color(0xFF16A34A), Color(0xFF059669)];
      case 'on_the_way':
      case 'pickup_store':
        return const [Color(0xFFF97316), Color(0xFFEA580C)];
      default:
        return const [Color(0xFF8B5CF6), Color(0xFF6D28D9)];
    }
  }

  Color _edgeColor(String st) {
    switch (st) {
      case 'pending_merchant':
      case 'awaiting_quote':
        return AdminPalette.danger;
      case 'preparing':
        return AdminPalette.blue;
      case 'ready_for_pickup':
      case 'delivered':
        return AdminPalette.emerald;
      case 'on_the_way':
      case 'pickup_store':
        return AdminPalette.orange;
      default:
        return AdminPalette.danger;
    }
  }

  Future<void> _quickAutoAssign(Map<String, dynamic> order) async {
    try {
      await widget.api.updateAdminOrder(order['id'].toString(), {
        'assign_best_captain': true,
        'reason': 'إسناد تلقائي سريع من شاشة إدارة الطلبات',
      });
      if (!mounted) return;
      showAdminSnack(context, 'تم إسناد الطلب #${order['order_number'] ?? order['id']} لأقرب كابتن متاح');
      _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _openOrderDetails(String orderId, {bool openChat = false}) async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => OrderDetailScreen(
          api: widget.api,
          user: widget.user,
          orderId: orderId,
          openChatOnStart: openChat,
        ),
      ),
    );
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final newCount = _countStatus(['pending_merchant', 'awaiting_quote']);
    final prepCount = _countStatus(['preparing', 'ready_for_pickup']);
    final withCapCount = _countStatus(['on_the_way', 'pickup_store']);
    final doneCount = _countStatus(['delivered']);
    final items = _filteredOrders;

    return RefreshIndicator(
      onRefresh: _load,
      color: AdminPalette.purpleGlow,
      child: CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
            sliver: SliverToBoxAdapter(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // 4 Glowing Gradient KPI Cards (Mockup 4)
                  LayoutBuilder(
                    builder: (context, c) {
                      final isWide = c.maxWidth >= 640;
                      return GridView.count(
                        crossAxisCount: isWide ? 4 : 2,
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        crossAxisSpacing: 10,
                        mainAxisSpacing: 10,
                        childAspectRatio: isWide ? 1.55 : 2.15,
                        children: [
                          MockupKpiTile(
                            title: 'طلبات جديدة',
                            value: '$newCount',
                            icon: Icons.add_circle_rounded,
                            gradient: const [Color(0xFF2563EB), Color(0xFF1D4ED8)],
                            cornerBadge: newCount,
                            onTap: () => setState(() => _filter = 'new'),
                          ),
                          MockupKpiTile(
                            title: 'قيد التجهيز',
                            value: '$prepCount',
                            icon: Icons.restaurant_menu_rounded,
                            gradient: const [Color(0xFFF97316), Color(0xFFC2410C)],
                            onTap: () => setState(() => _filter = 'preparing'),
                          ),
                          MockupKpiTile(
                            title: 'مع الكابتن',
                            value: '$withCapCount',
                            icon: Icons.two_wheeler_rounded,
                            gradient: const [Color(0xFF10B981), Color(0xFF047857)],
                            onTap: () => setState(() => _filter = 'on_the_way'),
                          ),
                          MockupKpiTile(
                            title: 'مكتملة',
                            value: '$doneCount',
                            icon: Icons.check_circle_rounded,
                            gradient: const [Color(0xFF9333EA), Color(0xFF5B21B6)],
                            onTap: () => setState(() => _filter = 'delivered'),
                          ),
                        ],
                      );
                    },
                  ),
                  const SizedBox(height: 12),

                  // Horizontal Icon Filter Pills (Mockup 4)
                  SizedBox(
                    height: 40,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: _filters.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 8),
                      itemBuilder: (_, idx) {
                        final (key, label, icon) = _filters[idx];
                        final selected = _filter == key;
                        final showBadge = key == 'new' && newCount > 0;
                        return Material(
                          color: Colors.transparent,
                          child: InkWell(
                            onTap: () => setState(() => _filter = key),
                            borderRadius: BorderRadius.circular(22),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                              decoration: BoxDecoration(
                                gradient: selected
                                    ? const LinearGradient(
                                        colors: [AdminPalette.purpleBright, AdminPalette.purple],
                                      )
                                    : null,
                                color: selected ? null : p.surface,
                                borderRadius: BorderRadius.circular(22),
                                border: Border.all(
                                  color: selected ? AdminPalette.purpleGlow : p.border,
                                ),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    icon,
                                    size: 15,
                                    color: selected ? Colors.white : AdminPalette.purpleGlow,
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    label,
                                    style: TextStyle(
                                      color: selected ? Colors.white : p.ink,
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  if (showBadge) ...[
                                    const SizedBox(width: 5),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                      decoration: BoxDecoration(
                                        color: AdminPalette.danger,
                                        borderRadius: BorderRadius.circular(10),
                                      ),
                                      child: Text(
                                        '$newCount',
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontSize: 10,
                                          fontWeight: FontWeight.w900,
                                        ),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  const SizedBox(height: 10),

                  // Search + Sort Row (Mockup 4)
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _searchCtrl,
                          style: TextStyle(color: p.ink, fontSize: 13),
                          onSubmitted: (_) => _load(),
                          decoration: InputDecoration(
                            hintText: 'البحث برقم الطلب أو اسم العميل...',
                            prefixIcon: const Icon(Icons.search_rounded, size: 20),
                            suffixIcon: _searchCtrl.text.isNotEmpty
                                ? IconButton(
                                    icon: const Icon(Icons.clear_rounded, size: 18),
                                    onPressed: () {
                                      _searchCtrl.clear();
                                      _load();
                                    },
                                  )
                                : null,
                            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        decoration: BoxDecoration(
                          color: p.surfaceAlt,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: p.border),
                        ),
                        child: DropdownButtonHideUnderline(
                          child: DropdownButton<String>(
                            value: _sortBy,
                            dropdownColor: p.surface,
                            icon: Icon(Icons.keyboard_arrow_down_rounded, color: p.muted, size: 18),
                            style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w700),
                            items: const [
                              DropdownMenuItem(value: 'newest', child: Text('الأحدث')),
                              DropdownMenuItem(value: 'oldest', child: Text('الأقدم')),
                              DropdownMenuItem(value: 'highest', child: Text('الأعلى قيمة')),
                            ],
                            onChanged: (v) {
                              if (v != null) setState(() => _sortBy = v);
                            },
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),

          if (_loading)
            const SliverFillRemaining(
              hasScrollBody: false,
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_error != null)
            SliverFillRemaining(
              hasScrollBody: false,
              child: Center(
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
              ),
            )
          else if (items.isEmpty)
            const SliverFillRemaining(
              hasScrollBody: false,
              child: AdminEmptyState(
                icon: Icons.receipt_long_rounded,
                title: 'لا توجد طلبات مطابقة',
                subtitle: 'غيّر الفلتر أو اسحب للأسفل لتحديث الطلبات المباشرة',
              ),
            )
          else
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
              sliver: SliverList.separated(
                itemCount: items.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (_, idx) => _buildOrderCard(items[idx], p),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildOrderCard(Map<String, dynamic> o, AdminPalette p) {
    final st = (o['status'] ?? '').toString();
    final edge = _edgeColor(st);
    final orderId = o['id'].toString();
    final orderNum = (o['order_number'] ?? orderId).toString();
    final capId = (o['captain_id'] ?? '').toString();
    final unassigned = capId.isEmpty && !['delivered', 'cancelled', 'refunded'].contains(st);
    final customerPhone = (o['customer_phone'] ?? '').toString();

    return StatusAccentCard(
      accentColor: edge,
      onTap: () => _openOrderDetails(orderId),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Top row: Order #, Status pill, Amount & Time
          Row(
            children: [
              Text(
                '#$orderNum',
                style: TextStyle(
                  color: p.ink,
                  fontSize: 15,
                  fontWeight: FontWeight.w900,
                ),
              ),
              const SizedBox(width: 8),
              StatusPill(
                text: orderStatusLabelAr(st),
                color: edge,
                solid: true,
              ),
              const Spacer(),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    '${o['total_amount'] ?? 0} EGP',
                    style: TextStyle(
                      color: p.ink,
                      fontSize: 14.5,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  Text(
                    formatShortTimestamp(o['created_at']),
                    style: TextStyle(color: p.muted, fontSize: 10.5, fontWeight: FontWeight.w600),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 9),

          // Middle Info: Customer, Merchant, Elapsed time
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(Icons.person_rounded, size: 14, color: p.muted),
                        const SizedBox(width: 5),
                        Expanded(
                          child: Text(
                            (o['customer_name'] ?? 'عميل اطلبها').toString(),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w700),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        Icon(Icons.storefront_rounded, size: 14, color: AdminPalette.purpleGlow),
                        const SizedBox(width: 5),
                        Expanded(
                          child: Text(
                            (o['merchant_name'] ?? 'متجر').toString(),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w600),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: p.surfaceAlt,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: p.border),
                ),
                child: Column(
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.access_time_filled_rounded, size: 13, color: AdminPalette.orange),
                        const SizedBox(width: 4),
                        Text(
                          _elapsedLabel(o),
                          style: const TextStyle(
                            color: AdminPalette.orange,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ],
                    ),
                    Text(
                      _stageSubLabel(st),
                      style: TextStyle(color: p.muted, fontSize: 9.5, fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),

          // Bottom Action Row matching Mockup 4
          Row(
            children: [
              Expanded(
                flex: 3,
                child: GlowingActionPillButton(
                  compact: true,
                  label: 'عرض التفاصيل',
                  icon: Icons.chevron_left_rounded,
                  gradient: _ctaGradient(st),
                  onTap: () => _openOrderDetails(orderId),
                ),
              ),
              const SizedBox(width: 6),
              if (unassigned && widget.user.canAssignOrders)
                Expanded(
                  flex: 2,
                  child: GlowingActionPillButton(
                    compact: true,
                    label: 'إسناد سريع',
                    icon: Icons.bolt_rounded,
                    gradient: const [Color(0xFF0284C7), Color(0xFF1D4ED8)],
                    onTap: () => _quickAutoAssign(o),
                  ),
                )
              else
                Expanded(
                  flex: 2,
                  child: _MiniOutlineAction(
                    icon: Icons.chat_bubble_outline_rounded,
                    label: 'تواصل',
                    color: AdminPalette.blueSky,
                    onTap: () => _openOrderDetails(orderId, openChat: true),
                  ),
                ),
              if (customerPhone.isNotEmpty) ...[
                const SizedBox(width: 6),
                _MiniIconCopyBtn(
                  icon: Icons.phone_rounded,
                  color: AdminPalette.emerald,
                  onTap: () {
                    Clipboard.setData(ClipboardData(text: customerPhone));
                    showAdminSnack(context, 'تم نسخ رقم العميل: $customerPhone');
                  },
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

class _MiniOutlineAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color color;
  final VoidCallback onTap;

  const _MiniOutlineAction({
    required this.icon,
    required this.label,
    required this.color,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
          decoration: BoxDecoration(
            color: p.surfaceAlt,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: color.withValues(alpha: 0.45)),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 14, color: color),
              const SizedBox(width: 4),
              Text(
                label,
                style: TextStyle(color: p.ink, fontSize: 11.5, fontWeight: FontWeight.w800),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MiniIconCopyBtn extends StatelessWidget {
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

  const _MiniIconCopyBtn({
    required this.icon,
    required this.color,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            color: color.withValues(alpha: 0.16),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: color.withValues(alpha: 0.5)),
          ),
          child: Icon(icon, size: 16, color: color),
        ),
      ),
    );
  }
}
