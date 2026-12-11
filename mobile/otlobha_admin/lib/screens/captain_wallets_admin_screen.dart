import 'dart:convert';
import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class CaptainWalletsAdminTab extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;

  const CaptainWalletsAdminTab({
    super.key,
    required this.api,
    required this.user,
  });

  @override
  State<CaptainWalletsAdminTab> createState() => _CaptainWalletsAdminTabState();
}

class _CaptainWalletsAdminTabState extends State<CaptainWalletsAdminTab> {
  bool _loading = true;
  String _search = '';
  List<Map<String, dynamic>> _captains = [];
  Map<String, dynamic> _paymentSettings = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final data = await widget.api.fetchCaptainWallets();
      if (!mounted) return;
      setState(() {
        _captains = ((data['captains'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        if (data['payment_settings'] is Map) {
          _paymentSettings = Map<String, dynamic>.from(data['payment_settings'] as Map);
        }
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final q = _search.trim().toLowerCase();
    final filtered = q.isEmpty
        ? _captains
        : _captains.where((c) {
            final name = (c['full_name'] ?? '').toString().toLowerCase();
            final phone = (c['phone'] ?? '').toString().toLowerCase();
            return name.contains(q) || phone.contains(q);
          }).toList();

    final zeroCount = _captains.where((c) => ((c['wallet_balance'] as num?)?.toDouble() ?? 0) <= 0).length;
    final pendingCount = _captains.fold<int>(0, (acc, c) => acc + ((c['pending_topups'] as num?)?.toInt() ?? 0));

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
        children: [
          AdminSurfaceCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.account_balance_wallet_rounded, color: AdminPalette.emerald),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'محافظ الطيارين وشات الشحن (فودافون كاش / إنستاباي)',
                        style: TextStyle(color: p.ink, fontWeight: FontWeight.w900, fontSize: 13.5),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'فودافون كاش: ${_paymentSettings['vodafone_cash_number'] ?? '01098490595'} • متوقفون (رصيد 0): $zeroCount • إيصالات بانتظار الشحن: $pendingCount',
                  style: TextStyle(color: p.muted, fontSize: 11.5),
                ),
                const SizedBox(height: 10),
                TextField(
                  onChanged: (v) => setState(() => _search = v),
                  decoration: InputDecoration(
                    isDense: true,
                    prefixIcon: const Icon(Icons.search_rounded, size: 19),
                    hintText: 'بحث باسم الطيار أو رقم الموبايل...',
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 10),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (filtered.isEmpty)
            const AdminEmptyState(
              icon: Icons.two_wheeler_outlined,
              title: 'لا يوجد طيارون مطابقون',
              subtitle: 'ستظهر جميع محافظ الطيارين وطلبات الشحن هنا',
            )
          else
            ...filtered.map((c) {
              final bal = (c['wallet_balance'] as num?)?.toDouble() ?? 0.0;
              final isZero = bal <= 0;
              final pending = (c['pending_topups'] as num?)?.toInt() ?? 0;
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: InkWell(
                  borderRadius: BorderRadius.circular(16),
                  onTap: () {
                    Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => _CaptainWalletChatAdminScreen(
                          api: widget.api,
                          user: widget.user,
                          captainId: c['id'].toString(),
                          captainName: (c['full_name'] ?? 'طيار').toString(),
                        ),
                      ),
                    ).then((_) => _load());
                  },
                  child: StatusAccentCard(
                    accentColor: isZero ? AdminPalette.danger : AdminPalette.emerald,
                    padding: const EdgeInsets.all(12),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      (c['full_name'] ?? 'طيار').toString(),
                                      style: TextStyle(color: p.ink, fontWeight: FontWeight.w900, fontSize: 14),
                                    ),
                                  ),
                                  if (pending > 0)
                                    StatusPill(text: '$pending إيصال جديد', color: AdminPalette.orange),
                                ],
                              ),
                              const SizedBox(height: 3),
                              Text(
                                '${c['phone'] ?? ''} • ${c['vehicle_type'] ?? ''}',
                                style: TextStyle(color: p.muted, fontSize: 11.5),
                              ),
                              const SizedBox(height: 6),
                              Row(
                                children: [
                                  StatusPill(
                                    text: 'الرصيد: ${bal.toStringAsFixed(2)} ج.م',
                                    color: isZero ? AdminPalette.danger : AdminPalette.emerald,
                                  ),
                                  const SizedBox(width: 6),
                                  if (isZero)
                                    const StatusPill(text: 'متوقف عن الطلبات', color: AdminPalette.danger),
                                ],
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        const Icon(Icons.chat_rounded, color: AdminPalette.purpleBright),
                      ],
                    ),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }
}

class _CaptainWalletChatAdminScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String captainId;
  final String captainName;

  const _CaptainWalletChatAdminScreen({
    required this.api,
    required this.user,
    required this.captainId,
    required this.captainName,
  });

  @override
  State<_CaptainWalletChatAdminScreen> createState() => _CaptainWalletChatAdminScreenState();
}

class _CaptainWalletChatAdminScreenState extends State<_CaptainWalletChatAdminScreen> {
  final TextEditingController _msgCtrl = TextEditingController();
  bool _loading = true;
  bool _busy = false;
  double _balance = 0;
  double _cashOnHand = 0;
  List<Map<String, dynamic>> _messages = [];
  List<Map<String, dynamic>> _transactions = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _msgCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final data = await widget.api.fetchCaptainWalletDetail(widget.captainId);
      if (!mounted) return;
      final capMap = data['captain'] is Map ? Map<String, dynamic>.from(data['captain'] as Map) : <String, dynamic>{};
      setState(() {
        _balance = (data['balance'] as num?)?.toDouble() ?? 0.0;
        _cashOnHand = (capMap['cash_on_hand'] as num?)?.toDouble() ?? 0.0;
        _messages = ((data['messages'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _transactions = ((data['transactions'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _confirmResetCashDue() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('تصفير الكاش المستحق للمنصة', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          content: Text(
            'هل تريد تصفير خانة الكاش المستحق للمنصة للطيار ${widget.captainName} من ${_cashOnHand.toStringAsFixed(2)} ج.م إلى 0.00 ج.م؟',
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('تأكيد التصفير'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      await widget.api.resetCaptainCashDue(widget.captainId);
      if (mounted) showAdminSnack(context, 'تم تصفير الكاش المستحق للمنصة بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _openCreditDialog({double? presetAmount, String? method, String? chatMessageId}) async {
    final amtCtrl = TextEditingController(text: presetAmount != null ? presetAmount.toStringAsFixed(0) : '');
    final reasonCtrl = TextEditingController();
    String payMethod = (method == 'instapay') ? 'instapay' : 'vodafone_cash';
    String direction = 'credit';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: Text('تعديل / شحن محفظة ${widget.captainName}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    value: direction,
                    decoration: const InputDecoration(labelText: 'نوع العملية'),
                    items: const [
                      DropdownMenuItem(value: 'credit', child: Text('إضافة رصيد شحن (+)')),
                      DropdownMenuItem(value: 'debit', child: Text('خصم يدوي (-)')),
                    ],
                    onChanged: (v) => setDlg(() => direction = v ?? 'credit'),
                  ),
                  const SizedBox(height: 8),
                  DropdownButtonFormField<String>(
                    value: payMethod,
                    decoration: const InputDecoration(labelText: 'طريقة التحويل'),
                    items: const [
                      DropdownMenuItem(value: 'vodafone_cash', child: Text('فودافون كاش')),
                      DropdownMenuItem(value: 'instapay', child: Text('إنستاباي')),
                      DropdownMenuItem(value: 'manual', child: Text('تسوية يدوية')),
                    ],
                    onChanged: (v) => setDlg(() => payMethod = v ?? 'vodafone_cash'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: amtCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'المبلغ (ج.م)'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: reasonCtrl,
                    decoration: const InputDecoration(labelText: 'ملاحظة المحاسب (اختياري)'),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('تأكيد وإضافة الرصيد'),
              ),
            ],
          ),
        ),
      ),
    );
    final amount = double.tryParse(amtCtrl.text.trim()) ?? 0;
    final reason = reasonCtrl.text.trim();
    amtCtrl.dispose();
    reasonCtrl.dispose();
    if (ok != true || amount <= 0) return;

    setState(() => _busy = true);
    try {
      await widget.api.creditCaptainWallet(
        widget.captainId,
        amount: amount,
        direction: direction,
        paymentMethod: payMethod,
        reason: reason.isNotEmpty ? reason : null,
        chatMessageId: chatMessageId,
      );
      if (mounted) showAdminSnack(context, 'تم تحديث محفظة الطيار وإشعاره بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendReply() async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty) return;
    setState(() => _busy = true);
    try {
      await widget.api.sendCaptainWalletChat(widget.captainId, text);
      _msgCtrl.clear();
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _buildReceiptPreview(String url) {
    if (url.startsWith('data:image')) {
      final idx = url.indexOf(',');
      if (idx != -1) {
        try {
          return ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: Image.memory(base64Decode(url.substring(idx + 1)), height: 170, fit: BoxFit.cover),
          );
        } catch (_) {
          return const SizedBox.shrink();
        }
      }
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: Image.network(url, height: 170, fit: BoxFit.cover),
      );
    }
    return const SizedBox.shrink();
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final isZero = _balance <= 0;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: p.bg,
        appBar: AppBar(
          title: Text('محفظة ${widget.captainName}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
          actions: [
            IconButton(onPressed: _load, icon: const Icon(Icons.refresh_rounded)),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
                    child: StatusAccentCard(
                      accentColor: isZero ? AdminPalette.danger : AdminPalette.emerald,
                      padding: const EdgeInsets.all(12),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('الرصيد الحالي', style: TextStyle(color: p.muted, fontSize: 11.5)),
                                Text(
                                  '${_balance.toStringAsFixed(2)} ج.م',
                                  style: TextStyle(
                                    color: isZero ? AdminPalette.danger : AdminPalette.emerald,
                                    fontWeight: FontWeight.w900,
                                    fontSize: 20,
                                  ),
                                ),
                                if (isZero)
                                  const Text(
                                    'الطيار متوقف تلقائياً عن استقبال الطلبات حتى شحن المحفظة',
                                    style: TextStyle(color: AdminPalette.danger, fontSize: 11, fontWeight: FontWeight.bold),
                                  ),
                                const SizedBox(height: 6),
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        'كاش مستحق للمنصة: ${_cashOnHand.toStringAsFixed(2)} ج.م',
                                        style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w800),
                                      ),
                                    ),
                                    if (widget.user.hasAnyPermission(['captains.monitor', 'captains.review', 'settlements.approve', 'wallet.adjust_with_reason']))
                                      TextButton.icon(
                                        onPressed: _cashOnHand > 0 ? _confirmResetCashDue : null,
                                        icon: const Icon(Icons.restart_alt_rounded, size: 15),
                                        label: const Text('تصفير', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                                      ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          if (widget.user.canMutateFinance)
                            FilledButton.icon(
                              style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                              onPressed: _busy ? null : () => _openCreditDialog(),
                              icon: const Icon(Icons.add_card_rounded, size: 18),
                              label: const Text('شحن يدوي'),
                            ),
                        ],
                      ),
                    ),
                  ),
                  Expanded(
                    child: ListView(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                      children: [
                        ..._messages.map((m) {
                          final role = (m['sender_role'] ?? 'captain').toString();
                          final isCaptain = role == 'captain';
                          final receipt = (m['receipt_image_url'] ?? '').toString();
                          final claimed = (m['claimed_amount'] as num?)?.toDouble();
                          final status = (m['topup_status'] ?? 'chat').toString();
                          final method = (m['payment_method'] ?? '').toString();
                          final text = (m['message_text'] ?? '').toString();
                          return Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: isCaptain ? p.surface : p.surfaceAlt,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(color: p.border),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        (m['sender_name'] ?? (isCaptain ? widget.captainName : 'المحاسب')).toString(),
                                        style: TextStyle(
                                          color: isCaptain ? AdminPalette.orange : AdminPalette.emerald,
                                          fontWeight: FontWeight.w800,
                                          fontSize: 12,
                                        ),
                                      ),
                                    ),
                                    if (status == 'pending')
                                      const StatusPill(text: 'إيصال بانتظار المراجعة', color: AdminPalette.orange)
                                    else if (status == 'approved')
                                      const StatusPill(text: 'تمت الإضافة', color: AdminPalette.emerald)
                                    else if (status == 'rejected')
                                      const StatusPill(text: 'مرفوض', color: AdminPalette.danger),
                                  ],
                                ),
                                if (claimed != null && claimed > 0) ...[
                                  const SizedBox(height: 5),
                                  Text(
                                    'مبلغ التحويل المرسل: ${claimed.toStringAsFixed(2)} ج.م (${method == 'instapay' ? 'إنستاباي' : 'فودافون كاش'})',
                                    style: TextStyle(color: p.ink, fontWeight: FontWeight.w900, fontSize: 12.5),
                                  ),
                                ],
                                if (receipt.isNotEmpty) ...[
                                  const SizedBox(height: 8),
                                  _buildReceiptPreview(receipt),
                                ],
                                if (text.isNotEmpty) ...[
                                  const SizedBox(height: 6),
                                  Text(text, style: TextStyle(color: p.ink, fontSize: 13)),
                                ],
                                if (status == 'pending' && widget.user.canMutateFinance) ...[
                                  const SizedBox(height: 8),
                                  Row(
                                    children: [
                                      FilledButton.icon(
                                        style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                                        onPressed: _busy
                                            ? null
                                            : () => _openCreditDialog(
                                                  presetAmount: claimed,
                                                  method: method,
                                                  chatMessageId: m['id'].toString(),
                                                ),
                                        icon: const Icon(Icons.check_circle_outline, size: 16),
                                        label: const Text('اعتماد وشحن المحفظة'),
                                      ),
                                      const SizedBox(width: 8),
                                      OutlinedButton(
                                        style: OutlinedButton.styleFrom(foregroundColor: AdminPalette.danger),
                                        onPressed: _busy
                                            ? null
                                            : () async {
                                                setState(() => _busy = true);
                                                try {
                                                  await widget.api.rejectCaptainWalletTopup(
                                                    widget.captainId,
                                                    m['id'].toString(),
                                                  );
                                                  await _load();
                                                } catch (e) {
                                                  if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                                } finally {
                                                  if (mounted) setState(() => _busy = false);
                                                }
                                              },
                                        child: const Text('رفض'),
                                      ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          );
                        }),
                        if (_transactions.isNotEmpty) ...[
                          const SizedBox(height: 12),
                          Text('آخر حركات المحفظة (${_transactions.length})',
                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w900, fontSize: 13.5)),
                          const SizedBox(height: 6),
                          ..._transactions.take(15).map((t) {
                            final isCredit = t['direction'] == 'credit';
                            return Padding(
                              padding: const EdgeInsets.only(bottom: 6),
                              child: AdminSurfaceCard(
                                child: Row(
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text((t['reason'] ?? '').toString(),
                                              style: TextStyle(color: p.ink, fontWeight: FontWeight.w700, fontSize: 12.5)),
                                          Text(
                                            'الرصيد بعده: ${((t['balance_after'] as num?)?.toDouble() ?? 0).toStringAsFixed(2)} ج.م',
                                            style: TextStyle(color: p.muted, fontSize: 11),
                                          ),
                                        ],
                                      ),
                                    ),
                                    Text(
                                      '${isCredit ? '+' : '-'}${((t['amount'] as num?)?.toDouble() ?? 0).toStringAsFixed(2)} ج.م',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w900,
                                        color: isCredit ? AdminPalette.emerald : AdminPalette.danger,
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
                  ),
                  Container(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
                    decoration: BoxDecoration(
                      color: p.surface,
                      border: Border(top: BorderSide(color: p.border)),
                    ),
                    child: SafeArea(
                      top: false,
                      child: Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _msgCtrl,
                              decoration: InputDecoration(
                                isDense: true,
                                hintText: 'رد المحاسب / الإدارة على الطيار...',
                                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          FilledButton(
                            style: FilledButton.styleFrom(backgroundColor: AdminPalette.purple),
                            onPressed: _busy ? null : _sendReply,
                            child: const Icon(Icons.send_rounded, size: 18),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
      ),
    );
  }
}
