import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';
import 'order_detail_screen.dart';

class SupportCenterScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;

  const SupportCenterScreen({super.key, required this.api, required this.user});

  @override
  State<SupportCenterScreen> createState() => _SupportCenterScreenState();
}

class _SupportCenterScreenState extends State<SupportCenterScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;
  bool _loading = true;
  List<Map<String, dynamic>> _complaints = [];
  List<Map<String, dynamic>> _tickets = [];
  List<Map<String, dynamic>> _orderChats = [];

  @override
  void initState() {
    super.initState();
    _tabCtrl = TabController(length: 3, vsync: this);
    _load();
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await widget.api.fetchSupportOverview();
      if (!mounted) return;
      setState(() {
        _complaints = ((res['complaints'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
        _tickets = ((res['tickets'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
        _orderChats = ((res['active_order_chats'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _resolveComplaint(Map<String, dynamic> c) async {
    final notesCtrl = TextEditingController();
    final note = await showDialog<String>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: Text('معالجة الشكوى #${c['ticket_number'] ?? c['id']}'),
          content: TextField(
            controller: notesCtrl,
            maxLines: 3,
            decoration: const InputDecoration(labelText: 'ملاحظات الحل / الإجراء المتخذ'),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, notesCtrl.text.trim()),
              style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
              child: const Text('تم الحل'),
            ),
          ],
        ),
      ),
    );
    notesCtrl.dispose();
    if (note == null) return;
    try {
      await widget.api.updateComplaint(
        c['id'].toString(),
        status: 'resolved',
        resolutionNotes: note.isEmpty ? 'تمت المعالجة بواسطة ${widget.user.fullName}' : note,
      );
      if (mounted) showAdminSnack(context, 'تم إغلاق الشكوى بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _escalateComplaintDialog(Map<String, dynamic> c) async {
    String target = 'operations_manager';
    final reasonCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: const Text('تصعيد الشكوى'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  value: target,
                  items: const [
                    DropdownMenuItem(value: 'operations_manager', child: Text('المدير التشغيلي')),
                    DropdownMenuItem(value: 'super_admin', child: Text('السوبر أدمن (مالك المنظومة)')),
                  ],
                  onChanged: (v) => setDlg(() => target = v ?? 'operations_manager'),
                  decoration: const InputDecoration(labelText: 'الجهة المصعّد إليها'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: reasonCtrl,
                  maxLines: 2,
                  decoration: const InputDecoration(labelText: 'سبب التصعيد'),
                ),
              ],
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
                child: const Text('تصعيد الآن'),
              ),
            ],
          ),
        ),
      ),
    );
    final reason = reasonCtrl.text.trim();
    reasonCtrl.dispose();
    if (ok != true) return;
    try {
      await widget.api.escalateComplaint(c['id'].toString(), targetRole: target, reason: reason);
      if (mounted) showAdminSnack(context, 'تم تصعيد الشكوى وإرسال تنبيه فوري');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _openTicketThread(Map<String, dynamic> ticket) async {
    final msgCtrl = TextEditingController();
    List<Map<String, dynamic>> messages = [];
    try {
      final res = await widget.api.fetchTicketMessages(ticket['id'].toString());
      messages = ((res['messages'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    } catch (e) {
      msgCtrl.dispose();
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
      return;
    }

    if (!mounted) {
      msgCtrl.dispose();
      return;
    }

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) {
          final p = AdminPalette.of(ctx);
          return Directionality(
            textDirection: TextDirection.rtl,
            child: SizedBox(
              height: MediaQuery.of(ctx).size.height * 0.78,
              child: Padding(
                padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(ctx).viewInsets.bottom + 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${ticket['ticket_number'] ?? ''} • ${ticket['subject'] ?? ''}',
                            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: p.ink),
                          ),
                        ),
                        TextButton(
                          onPressed: () async {
                            await widget.api.updateTicketStatus(ticket['id'].toString(), 'resolved');
                            if (ctx.mounted) Navigator.pop(ctx);
                            _load();
                          },
                          child: const Text('إغلاق التذكرة'),
                        ),
                      ],
                    ),
                    const Divider(),
                    Expanded(
                      child: ListView.builder(
                        itemCount: messages.length,
                        itemBuilder: (_, idx) {
                          final m = messages[idx];
                          final isAdmin = m['sender_role'] == 'admin';
                          return Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: isAdmin
                                  ? AdminPalette.purple.withValues(alpha: 0.16)
                                  : p.surfaceAlt,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: isAdmin ? AdminPalette.purpleGlow.withValues(alpha: 0.5) : p.border,
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${m['sender_name'] ?? m['sender_role']}',
                                  style: TextStyle(
                                    fontWeight: FontWeight.w800,
                                    fontSize: 12,
                                    color: isAdmin ? AdminPalette.orange : p.ink,
                                  ),
                                ),
                                const SizedBox(height: 3),
                                Text((m['message_text'] ?? '').toString(), style: TextStyle(fontSize: 13.5, color: p.ink)),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: msgCtrl,
                            style: TextStyle(color: p.ink),
                            decoration: const InputDecoration(
                              hintText: 'اكتب رد الدعم الفني...',
                              contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        IconButton.filled(
                          onPressed: () async {
                            final text = msgCtrl.text.trim();
                            if (text.isEmpty) return;
                            try {
                              await widget.api.postTicketMessage(ticket['id'].toString(), text);
                              msgCtrl.clear();
                              final refreshed = await widget.api.fetchTicketMessages(ticket['id'].toString());
                              setSheet(() {
                                messages = ((refreshed['messages'] as List?) ?? [])
                                    .map((e) => Map<String, dynamic>.from(e as Map))
                                    .toList();
                              });
                            } catch (e) {
                              if (mounted) showAdminSnack(context, e.toString(), isError: true);
                            }
                          },
                          style: IconButton.styleFrom(backgroundColor: AdminPalette.purple),
                          icon: const Icon(Icons.send_rounded, color: Colors.white),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
    msgCtrl.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Column(
      children: [
        Container(
          margin: const EdgeInsets.fromLTRB(14, 8, 14, 4),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: p.border),
          ),
          child: TabBar(
            controller: _tabCtrl,
            indicatorSize: TabBarIndicatorSize.tab,
            dividerColor: Colors.transparent,
            indicator: BoxDecoration(
              gradient: const LinearGradient(colors: [AdminPalette.purpleBright, AdminPalette.purple]),
              borderRadius: BorderRadius.circular(12),
            ),
            labelColor: Colors.white,
            unselectedLabelColor: p.muted,
            labelStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 11.5),
            tabs: [
              Tab(text: 'الشكاوى (${_complaints.length})'),
              Tab(text: 'التذاكر (${_tickets.length})'),
              Tab(text: 'المحادثات (${_orderChats.length})'),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabCtrl,
                  children: [
                    _buildComplaintsTab(p),
                    _buildTicketsTab(p),
                    _buildOrderChatsTab(p),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _buildComplaintsTab(AdminPalette p) {
    if (_complaints.isEmpty) {
      return const AdminEmptyState(
        icon: Icons.check_circle_outline_rounded,
        title: 'لا توجد شكاوى حالياً',
        subtitle: 'ستظهر جميع بلاغات العملاء والكباتن هنا فور تسجيلها',
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.all(14),
        itemCount: _complaints.length,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, idx) {
          final c = _complaints[idx];
          final st = (c['status'] ?? 'open').toString();
          return AdminSurfaceCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text('#${c['ticket_number'] ?? c['id']}', style: TextStyle(fontWeight: FontWeight.w800, color: p.ink)),
                    const SizedBox(width: 8),
                    StatusPill(
                      text: st == 'resolved' ? 'تم الحل' : (st == 'escalated' ? 'مُصعّدة' : 'مفتوحة'),
                      color: st == 'resolved' ? AdminPalette.emerald : (st == 'escalated' ? AdminPalette.danger : AdminPalette.orange),
                    ),
                    const Spacer(),
                    Text(formatShortTimestamp(c['created_at']), style: TextStyle(fontSize: 11, color: p.muted)),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  '${c['complainant_name'] ?? 'عميل'} • ${c['category'] ?? ''}',
                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: p.ink),
                ),
                const SizedBox(height: 4),
                Text((c['description'] ?? '').toString(), style: TextStyle(fontSize: 13, color: p.muted)),
                if (st != 'resolved' && widget.user.canInterveneSupport) ...[
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      FilledButton(
                        onPressed: () => _resolveComplaint(c),
                        style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                        child: const Text('حل وإغلاق'),
                      ),
                      const SizedBox(width: 8),
                      OutlinedButton(
                        onPressed: () => _escalateComplaintDialog(c),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: AdminPalette.danger,
                          side: const BorderSide(color: AdminPalette.danger),
                        ),
                        child: const Text('تصعيد'),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildTicketsTab(AdminPalette p) {
    if (_tickets.isEmpty) {
      return const AdminEmptyState(
        icon: Icons.support_agent_rounded,
        title: 'لا توجد تذاكر دعم',
        subtitle: 'اسحب للتحديث لعرض التذاكر الجديدة',
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.all(14),
        itemCount: _tickets.length,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, idx) {
          final t = _tickets[idx];
          return AdminSurfaceCard(
            onTap: () => _openTicketThread(t),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${t['ticket_number'] ?? ''} • ${t['subject'] ?? ''}',
                        style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        '${t['customer_name'] ?? 'عميل'}\n${t['last_message_text'] ?? ''}',
                        style: TextStyle(fontSize: 12, color: p.muted),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Column(
                  children: [
                    StatusPill(
                      text: (t['status'] ?? 'open').toString(),
                      color: t['status'] == 'resolved' ? AdminPalette.emerald : AdminPalette.blue,
                    ),
                    const SizedBox(height: 4),
                    Text('${t['messages_count'] ?? 0} رسائل', style: TextStyle(fontSize: 11, color: p.muted)),
                  ],
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildOrderChatsTab(AdminPalette p) {
    if (_orderChats.isEmpty) {
      return const AdminEmptyState(
        icon: Icons.chat_outlined,
        title: 'لا توجد محادثات طلبات نشطة',
        subtitle: 'عند بدء محادثة على أي طلب ستظهر للمراقبة هنا',
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.all(14),
        itemCount: _orderChats.length,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, idx) {
          final ch = _orderChats[idx];
          return AdminSurfaceCard(
            onTap: () async {
              await Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => OrderDetailScreen(
                    api: widget.api,
                    user: widget.user,
                    orderId: ch['id'].toString(),
                  ),
                ),
              );
              _load();
            },
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Row(
              children: [
                CircleAvatar(
                  backgroundColor: AdminPalette.purple.withValues(alpha: 0.2),
                  child: const Icon(Icons.chat_rounded, color: AdminPalette.purpleGlow),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'طلب #${ch['order_number'] ?? ch['id']} • ${ch['customer_name'] ?? ''}',
                        style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        '${ch['merchant_name'] ?? ''} / ${ch['captain_name'] ?? 'بدون كابتن'}\n${ch['last_message_text'] ?? ''}',
                        style: TextStyle(fontSize: 12, color: p.muted),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                StatusPill(text: '${ch['messages_count'] ?? 0} رسالة', color: AdminPalette.orange),
              ],
            ),
          );
        },
      ),
    );
  }
}
