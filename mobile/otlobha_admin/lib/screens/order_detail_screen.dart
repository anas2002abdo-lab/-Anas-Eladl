import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class OrderDetailScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String orderId;

  const OrderDetailScreen({
    super.key,
    required this.api,
    required this.user,
    required this.orderId,
  });

  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends State<OrderDetailScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;
  bool _loading = true;
  bool _submitting = false;
  String? _error;
  Map<String, dynamic>? _details;
  List<Map<String, dynamic>> _chatMessages = [];
  final _chatCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    final hasChat = widget.user.hasAnyPermission(['chat.view', 'orders.view', 'complaints.resolve']);
    _tabCtrl = TabController(length: hasChat ? 2 : 1, vsync: this);
    _loadAll();
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    _chatCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final d = await widget.api.fetchOrderDetails(widget.orderId);
      List<Map<String, dynamic>> msgs = [];
      if (widget.user.hasAnyPermission(['chat.view', 'orders.view', 'complaints.resolve'])) {
        try {
          final chatRes = await widget.api.fetchOrderChat(widget.orderId);
          final list = chatRes['messages'] as List? ?? [];
          msgs = list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
        } catch (_) {}
      }
      if (!mounted) return;
      setState(() {
        _details = d;
        _chatMessages = msgs;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openAssignCaptainSheet() async {
    final order = Map<String, dynamic>.from(_details?['order'] as Map);
    final currentCapId = (order['captain_id'] ?? '').toString();
    final currentStatus = (order['status'] ?? '').toString();
    List<Map<String, dynamic>> captains = [];

    try {
      final capRes = await widget.api.fetchCaptainsOverview();
      captains = ((capRes['captains'] as List?) ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .where((c) => c['verification_status'] == 'approved')
          .toList();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
      return;
    }

    if (!mounted) return;
    final reasonCtrl = TextEditingController();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 16),
            child: SizedBox(
              height: MediaQuery.of(ctx).size.height * 0.65,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    currentCapId.isEmpty ? 'إسناد الطلب لكابتن' : 'إعادة إسناد الطلب لكابتن آخر',
                    style: TextStyle(fontSize: 16.5, fontWeight: FontWeight.w800, color: p.ink),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: reasonCtrl,
                    decoration: const InputDecoration(
                      labelText: 'سبب الإسناد / إعادة الإسناد (اختياري)',
                    ),
                  ),
                  const SizedBox(height: 10),
                  FilledButton.icon(
                    onPressed: () async {
                      Navigator.pop(ctx);
                      await _performAssign(
                        assignBest: true,
                        expectedCapId: currentCapId,
                        expectedStatus: currentStatus,
                        reason: reasonCtrl.text.trim(),
                      );
                    },
                    style: FilledButton.styleFrom(backgroundColor: AdminPalette.purple),
                    icon: const Icon(Icons.auto_awesome),
                    label: const Text('إسناد ذكي تلقائي لأقرب كابتن متاح'),
                  ),
                  const SizedBox(height: 10),
                  const Divider(),
                  Text('أو اختر كابتن محدد:', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: p.ink)),
                  const SizedBox(height: 6),
                  Expanded(
                    child: captains.isEmpty
                        ? Center(child: Text('لا يوجد كباتن معتمدون حالياً', style: TextStyle(color: p.muted)))
                        : ListView.separated(
                            itemCount: captains.length,
                            separatorBuilder: (_, __) => const Divider(height: 1),
                            itemBuilder: (_, idx) {
                              final cap = captains[idx];
                              final avail = (cap['availability_status'] ?? '').toString();
                              return ListTile(
                                leading: CircleAvatar(
                                  backgroundColor: avail == 'available'
                                      ? AdminPalette.emerald.withValues(alpha: 0.18)
                                      : AdminPalette.orange.withValues(alpha: 0.18),
                                  child: Icon(
                                    Icons.delivery_dining_rounded,
                                    color: avail == 'available' ? AdminPalette.emerald : AdminPalette.orange,
                                  ),
                                ),
                                title: Text(
                                  (cap['full_name'] ?? '').toString(),
                                  style: TextStyle(fontWeight: FontWeight.w700, color: p.ink),
                                ),
                                subtitle: Text(
                                  '${cap['zone_name'] ?? '—'} • ${cap['vehicle_type'] ?? ''} • طلبات نشطة: ${cap['active_orders_count'] ?? 0}',
                                  style: TextStyle(color: p.muted),
                                ),
                                trailing: StatusPill(
                                  text: avail == 'available' ? 'متاح' : (avail == 'busy' ? 'مشغول' : 'أوفلاين'),
                                  color: avail == 'available' ? AdminPalette.emerald : AdminColors.muted,
                                ),
                                onTap: () async {
                                  Navigator.pop(ctx);
                                  await _performAssign(
                                    captainId: cap['id'].toString(),
                                    expectedCapId: currentCapId,
                                    expectedStatus: currentStatus,
                                    reason: reasonCtrl.text.trim(),
                                  );
                                },
                              );
                            },
                          ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
    reasonCtrl.dispose();
  }

  Future<void> _performAssign({
    String? captainId,
    bool assignBest = false,
    required String expectedCapId,
    required String expectedStatus,
    String? reason,
  }) async {
    setState(() => _submitting = true);
    try {
      if (assignBest) {
        await widget.api.updateAdminOrder(widget.orderId, {
          'assign_best_captain': true,
          if (reason != null && reason.isNotEmpty) 'reason': reason,
        });
      } else {
        await widget.api.assignCaptainToOrder(
          widget.orderId,
          captainId: captainId,
          expectedCaptainId: expectedCapId,
          expectedStatus: expectedStatus,
          reason: reason,
        );
      }
      if (!mounted) return;
      showAdminSnack(context, 'تم إسناد الطلب بنجاح وتحديث التنبيهات');
      await _loadAll();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _sendChatMessage() async {
    final text = _chatCtrl.text.trim();
    if (text.isEmpty) return;
    setState(() => _submitting = true);
    try {
      await widget.api.postOrderChat(widget.orderId, text);
      _chatCtrl.clear();
      await _loadAll();
      if (mounted) showAdminSnack(context, 'تم إرسال الرسالة وتسجيلها في سجل المراجعة');
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final order = (_details?['order'] as Map?)?.cast<String, dynamic>();
    final metrics = (_details?['operational_metrics'] as Map?)?.cast<String, dynamic>();
    final timestamps = (metrics?['timestamps'] as Map?)?.cast<String, dynamic>();
    final attempts = (_details?['dispatch_attempts'] as List?) ?? [];
    final alerts = (_details?['alerts'] as List?) ?? [];
    final hasChat = _tabCtrl.length == 2;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: p.bg,
        appBar: AppBar(
          title: Text(order != null ? 'طلب #${order['order_number'] ?? widget.orderId}' : 'تفاصيل الطلب'),
          actions: [
            IconButton(onPressed: _loadAll, icon: const Icon(Icons.refresh_rounded)),
          ],
          bottom: hasChat
              ? TabBar(
                  controller: _tabCtrl,
                  indicatorColor: AdminPalette.orange,
                  labelColor: p.ink,
                  unselectedLabelColor: p.muted,
                  tabs: const [
                    Tab(text: 'البيانات والمراحل'),
                    Tab(text: 'محادثة الطلب'),
                  ],
                )
              : null,
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null || order == null
                ? Center(child: Text(_error ?? 'تعذر تحميل الطلب', style: const TextStyle(color: AdminPalette.danger)))
                : TabBarView(
                    controller: _tabCtrl,
                    children: [
                      ListView(
                        padding: const EdgeInsets.all(14),
                        children: [
                          AdminSurfaceCard(
                            padding: const EdgeInsets.all(16),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    StatusPill(
                                      text: orderStatusLabelAr((order['status'] ?? '').toString()),
                                      color: orderStatusColor((order['status'] ?? '').toString()),
                                      solid: true,
                                    ),
                                    const Spacer(),
                                    Text(
                                      formatMoney(order['total_amount']),
                                      style: const TextStyle(
                                        fontSize: 17,
                                        fontWeight: FontWeight.w900,
                                        color: AdminPalette.orange,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                _InfoLine('العميل', '${order['customer_name'] ?? '—'} (${order['customer_phone'] ?? '—'})'),
                                _InfoLine('المتجر', '${order['merchant_name'] ?? '—'}'),
                                _InfoLine('العنوان', '${order['address_landmark'] ?? order['zone_name'] ?? '—'}'),
                                _InfoLine(
                                  'الكابتن المعيّن',
                                  (order['captain_name'] ?? '').toString().isEmpty ? 'غير مسند بعد' : order['captain_name'].toString(),
                                ),
                                if (metrics != null) ...[
                                  const Divider(height: 20),
                                  _InfoLine('توقيت الإنشاء', formatShortTimestamp(timestamps?['created_at'] ?? order['created_at'])),
                                  _InfoLine('جاهز للاستلام', formatShortTimestamp(timestamps?['ready_at'] ?? order['ready_at'])),
                                  _InfoLine('الاستلام من المتجر', formatShortTimestamp(timestamps?['picked_up_at'] ?? order['picked_up_at'])),
                                  _InfoLine('مدة الانتظار', '${metrics['waiting_minutes'] ?? 0} دقيقة'),
                                  if ((metrics['stall_reason'] ?? '').toString().isNotEmpty)
                                    Container(
                                      margin: const EdgeInsets.only(top: 8),
                                      padding: const EdgeInsets.all(10),
                                      decoration: BoxDecoration(
                                        color: AdminPalette.danger.withValues(alpha: 0.14),
                                        borderRadius: BorderRadius.circular(10),
                                      ),
                                      child: Row(
                                        children: [
                                          const Icon(Icons.warning_amber_rounded, color: AdminPalette.danger, size: 18),
                                          const SizedBox(width: 8),
                                          Expanded(
                                            child: Text(
                                              'سبب التعثر: ${metrics['stall_reason']}',
                                              style: const TextStyle(
                                                color: AdminPalette.danger,
                                                fontWeight: FontWeight.w700,
                                                fontSize: 12.5,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                ],
                              ],
                            ),
                          ),
                          if (widget.user.canAssignOrders &&
                              !['delivered', 'cancelled', 'refunded'].contains((order['status'] ?? '').toString())) ...[
                            const SizedBox(height: 12),
                            Row(
                              children: [
                                Expanded(
                                  child: FilledButton.icon(
                                    onPressed: _submitting ? null : _openAssignCaptainSheet,
                                    style: FilledButton.styleFrom(
                                      backgroundColor: AdminPalette.purple,
                                      padding: const EdgeInsets.symmetric(vertical: 12),
                                    ),
                                    icon: const Icon(Icons.delivery_dining_rounded),
                                    label: Text((order['captain_id'] ?? '').toString().isEmpty ? 'إسناد كابتن الآن' : 'إعادة إسناد كابتن'),
                                  ),
                                ),
                                if (['pending_merchant', 'awaiting_quote', 'preparing'].contains((order['status'] ?? '').toString())) ...[
                                  const SizedBox(width: 10),
                                  OutlinedButton.icon(
                                    onPressed: _submitting
                                        ? null
                                        : () async {
                                            setState(() => _submitting = true);
                                            try {
                                              await widget.api.updateAdminOrder(widget.orderId, {'mark_all_ready': true});
                                              await _loadAll();
                                            } catch (e) {
                                              if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                            } finally {
                                              if (mounted) setState(() => _submitting = false);
                                            }
                                          },
                                    icon: const Icon(Icons.check_circle_outline),
                                    label: const Text('تأكيد الجاهزية'),
                                  ),
                                ],
                              ],
                            ),
                          ],
                          const SizedBox(height: 16),
                          Text(
                            'محاولات الإسناد (${attempts.length})',
                            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: p.ink),
                          ),
                          const SizedBox(height: 8),
                          if (attempts.isEmpty)
                            Text('لا توجد محاولات مسجلة بعد.', style: TextStyle(color: p.muted))
                          else
                            ...attempts.map((a) {
                              final m = Map<String, dynamic>.from(a as Map);
                              return Padding(
                                padding: const EdgeInsets.only(bottom: 8),
                                child: AdminSurfaceCard(
                                  padding: const EdgeInsets.all(12),
                                  child: Row(
                                    children: [
                                      CircleAvatar(
                                        radius: 14,
                                        backgroundColor: AdminPalette.purple.withValues(alpha: 0.2),
                                        child: Text(
                                          '${m['attempt_number'] ?? 1}',
                                          style: const TextStyle(
                                            fontSize: 12,
                                            fontWeight: FontWeight.w800,
                                            color: AdminPalette.purpleGlow,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              '${m['captain_name'] ?? 'بحث تلقائي'} • ${m['status'] ?? ''}',
                                              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: p.ink),
                                            ),
                                            if ((m['reason'] ?? '').toString().isNotEmpty)
                                              Text(m['reason'].toString(), style: TextStyle(fontSize: 12, color: p.muted)),
                                          ],
                                        ),
                                      ),
                                      Text(formatShortTimestamp(m['created_at']), style: TextStyle(fontSize: 11, color: p.muted)),
                                    ],
                                  ),
                                ),
                              );
                            }),
                          if (alerts.isNotEmpty) ...[
                            const SizedBox(height: 14),
                            Text(
                              'تنبيهات مرتبطة بالطلب (${alerts.length})',
                              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: p.ink),
                            ),
                            const SizedBox(height: 8),
                            ...alerts.map((al) {
                              final am = Map<String, dynamic>.from(al as Map);
                              return Padding(
                                padding: const EdgeInsets.only(bottom: 8),
                                child: AdminSurfaceCard(
                                  padding: const EdgeInsets.all(12),
                                  child: Row(
                                    children: [
                                      Icon(
                                        Icons.notifications_active_rounded,
                                        color: severityColor((am['severity'] ?? 'normal').toString()),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              (am['title_ar'] ?? '').toString(),
                                              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5, color: p.ink),
                                            ),
                                            Text(
                                              '${am['body_ar'] ?? ''}\nالحالة: ${alertStatusLabelAr((am['status'] ?? '').toString())}',
                                              style: TextStyle(fontSize: 12, color: p.muted),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            }),
                          ],
                        ],
                      ),
                      if (hasChat)
                        Column(
                          children: [
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                              color: AdminPalette.orange.withValues(alpha: 0.14),
                              child: const Text(
                                'ملاحظة أمنية: يتم تسجيل الاطلاع والتدخل في محادثات الطلبات الحساسة ضمن سجل الرقابة.',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  color: AdminPalette.orange,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            Expanded(
                              child: _chatMessages.isEmpty
                                  ? const AdminEmptyState(
                                      icon: Icons.chat_bubble_outline_rounded,
                                      title: 'لا توجد رسائل بعد',
                                      subtitle: 'ستظهر رسائل العميل والكابتن والمتجر والإدارة هنا',
                                    )
                                  : ListView.builder(
                                      padding: const EdgeInsets.all(14),
                                      itemCount: _chatMessages.length,
                                      itemBuilder: (_, idx) {
                                        final m = _chatMessages[idx];
                                        final role = (m['sender_role'] ?? '').toString();
                                        final isAdminMsg = role == 'system' || role == 'admin';
                                        return Padding(
                                          padding: const EdgeInsets.only(bottom: 10),
                                          child: AdminSurfaceCard(
                                            padding: const EdgeInsets.all(12),
                                            borderColor: isAdminMsg
                                                ? AdminPalette.purpleGlow.withValues(alpha: 0.6)
                                                : null,
                                            child: Column(
                                              crossAxisAlignment: CrossAxisAlignment.start,
                                              children: [
                                                Row(
                                                  children: [
                                                    Text(
                                                      '${m['sender_name'] ?? role}',
                                                      style: TextStyle(
                                                        fontWeight: FontWeight.w800,
                                                        fontSize: 12,
                                                        color: isAdminMsg ? AdminPalette.orange : p.ink,
                                                      ),
                                                    ),
                                                    const Spacer(),
                                                    Text(
                                                      formatShortTimestamp(m['created_at']),
                                                      style: TextStyle(fontSize: 11, color: p.muted),
                                                    ),
                                                  ],
                                                ),
                                                const SizedBox(height: 4),
                                                Text(
                                                  (m['message_text'] ?? '').toString(),
                                                  style: TextStyle(fontSize: 13.5, color: p.ink),
                                                ),
                                              ],
                                            ),
                                          ),
                                        );
                                      },
                                    ),
                            ),
                            if (widget.user.canInterveneSupport || widget.user.canAssignOrders)
                              SafeArea(
                                child: Padding(
                                  padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: TextField(
                                          controller: _chatCtrl,
                                          style: TextStyle(color: p.ink),
                                          decoration: const InputDecoration(
                                            hintText: 'اكتب تدخل الإدارة في الشات...',
                                            contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      IconButton.filled(
                                        onPressed: _submitting ? null : _sendChatMessage,
                                        style: IconButton.styleFrom(backgroundColor: AdminPalette.purple),
                                        icon: const Icon(Icons.send_rounded, color: Colors.white),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                          ],
                        ),
                    ],
                  ),
      ),
    );
  }
}

class _InfoLine extends StatelessWidget {
  final String label;
  final String value;
  const _InfoLine(this.label, this.value);

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 115,
            child: Text(
              '$label:',
              style: TextStyle(color: p.muted, fontSize: 12.5, fontWeight: FontWeight.w600),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: TextStyle(color: p.ink, fontSize: 13, fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
  }
}
