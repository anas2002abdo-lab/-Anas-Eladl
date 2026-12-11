import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../core/report_file_saver.dart';
import '../widgets/admin_ui.dart';
import 'captain_wallets_admin_screen.dart';

class FinanceHubScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;

  const FinanceHubScreen({super.key, required this.api, required this.user});

  @override
  State<FinanceHubScreen> createState() => _FinanceHubScreenState();
}

class _FinanceHubScreenState extends State<FinanceHubScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;
  bool _loading = true;
  bool _exporting = false;
  Map<String, dynamic>? _ledger;
  List<Map<String, dynamic>> _coupons = [];
  Map<String, dynamic>? _reports;

  @override
  void initState() {
    super.initState();
    _tabCtrl = TabController(length: 5, vsync: this);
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
      final results = await Future.wait([
        widget.api.fetchFinanceLedger(),
        widget.api.fetchCoupons(),
        widget.api.fetchReportsSummary(),
      ]);
      if (!mounted) return;
      setState(() {
        _ledger = results[0] as Map<String, dynamic>;
        _coupons = results[1] as List<Map<String, dynamic>>;
        _reports = results[2] as Map<String, dynamic>;
      });
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _exportExcel(String reportType) async {
    setState(() => _exporting = true);
    try {
      final bytes = await widget.api.downloadExcelReportBytes(reportType);
      final fallbackUri = await widget.api.createExcelReportDownloadUri(reportType);
      if (!mounted) return;
      final isOps = reportType == 'operations';
      final fileName = ReportFileSaver.buildDatedFileName(
        isOps ? 'otlobha_operations_report' : 'otlobha_finance_report',
      );
      await ReportFileSaver.saveAndPresentExcel(
        context: context,
        bytes: bytes,
        fileName: fileName,
        reportTitleAr: isOps ? 'تقرير التشغيل' : 'التقرير المالي',
        fallbackBrowserUri: fallbackUri,
      );
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Future<void> _openWalletAdjustDialog(Map<String, dynamic> w) async {
    String direction = 'credit';
    final amountCtrl = TextEditingController();
    final reasonCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: Text('تسوية محفظة ${w['owner_name'] ?? ''}'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  value: direction,
                  items: const [
                    DropdownMenuItem(value: 'credit', child: Text('إضافة رصيد (+)')),
                    DropdownMenuItem(value: 'debit', child: Text('خصم رصيد (-)')),
                  ],
                  onChanged: (v) => setDlg(() => direction = v ?? 'credit'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: amountCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'المبلغ (ج.م)'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: reasonCtrl,
                  decoration: const InputDecoration(labelText: 'السبب الإلزامي للتدقيق (5 أحرف فأكثر)'),
                ),
              ],
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                style: FilledButton.styleFrom(backgroundColor: AdminPalette.purple),
                child: const Text('تنفيذ التسوية'),
              ),
            ],
          ),
        ),
      ),
    );
    final amount = double.tryParse(amountCtrl.text.trim()) ?? 0;
    final reason = reasonCtrl.text.trim();
    amountCtrl.dispose();
    reasonCtrl.dispose();
    if (ok != true) return;
    try {
      await widget.api.adjustWallet(
        walletId: w['id'].toString(),
        direction: direction,
        amount: amount,
        reason: reason,
      );
      if (mounted) showAdminSnack(context, 'تم قيد التسوية في الدفتر المزدوج بنجاح');
      await _load();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final settlements = ((_ledger?['settlements'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final wallets = ((_ledger?['wallets'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final entries = ((_ledger?['entries'] as List?) ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
    final recon = (_ledger?['reconciliation'] as Map?)?.cast<String, dynamic>();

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
            isScrollable: true,
            tabAlignment: TabAlignment.start,
            indicatorSize: TabBarIndicatorSize.tab,
            dividerColor: Colors.transparent,
            indicator: BoxDecoration(
              gradient: const LinearGradient(colors: [AdminPalette.purpleBright, AdminPalette.purple]),
              borderRadius: BorderRadius.circular(12),
            ),
            labelColor: Colors.white,
            unselectedLabelColor: p.muted,
            labelStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12),
            tabs: [
              const Tab(text: 'محافظ الطيارين وشات الشحن'),
              Tab(text: 'التسويات (${settlements.length})'),
              Tab(text: 'الدفتر (${entries.length})'),
              Tab(text: 'المحافظ (${wallets.length})'),
              const Tab(text: 'التقارير وExcel'),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabCtrl,
                  children: [
                    CaptainWalletsAdminTab(api: widget.api, user: widget.user),
                    _buildSettlementsTab(p, settlements),
                    _buildLedgerTab(p, entries, recon),
                    _buildWalletsTab(p, wallets),
                    _buildReportsTab(p),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _buildSettlementsTab(AdminPalette p, List<Map<String, dynamic>> settlements) {
    if (settlements.isEmpty) {
      return const AdminEmptyState(
        icon: Icons.payments_outlined,
        title: 'لا توجد طلبات تسوية',
        subtitle: 'ستظهر طلبات صرف المستحقات للكباتن والمتاجر هنا',
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.all(14),
        itemCount: settlements.length,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, idx) {
          final s = settlements[idx];
          final st = (s['status'] ?? 'requested').toString();
          return AdminSurfaceCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        (s['beneficiary_name'] ?? '').toString(),
                        style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                      ),
                    ),
                    StatusPill(
                      text: st == 'paid' ? 'مصروف' : (st == 'approved' ? 'معتمد' : 'قيد المراجعة'),
                      color: st == 'paid' ? AdminPalette.emerald : (st == 'approved' ? AdminPalette.blue : AdminPalette.orange),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'الصافي: ${formatMoney(s['net_payout'])}  •  الطريقة: ${s['payout_method'] ?? ''}',
                  style: const TextStyle(fontWeight: FontWeight.w800, color: AdminPalette.orange),
                ),
                if (st != 'paid' && widget.user.canMutateFinance) ...[
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      if (st == 'requested')
                        OutlinedButton(
                          onPressed: () async {
                            await widget.api.updateSettlement(s['id'].toString(), 'approved');
                            _load();
                          },
                          child: const Text('اعتماد التسوية'),
                        ),
                      if (st != 'paid') ...[
                        const SizedBox(width: 8),
                        FilledButton(
                          onPressed: () async {
                            await widget.api.updateSettlement(s['id'].toString(), 'paid');
                            _load();
                          },
                          style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                          child: const Text('تأكيد الصرف والقيد'),
                        ),
                      ],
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

  Widget _buildLedgerTab(AdminPalette p, List<Map<String, dynamic>> entries, Map<String, dynamic>? recon) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          if (recon != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: AdminSurfaceCard(
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text('مدين: ${formatMoney(recon['total_debit'])}', style: TextStyle(fontWeight: FontWeight.w800, color: p.ink)),
                    Text('دائن: ${formatMoney(recon['total_credit'])}', style: TextStyle(fontWeight: FontWeight.w800, color: p.ink)),
                    StatusPill(
                      text: recon['is_balanced'] == true ? 'متوازن' : 'يوجد فرق',
                      color: recon['is_balanced'] == true ? AdminPalette.emerald : AdminPalette.danger,
                    ),
                  ],
                ),
              ),
            ),
          ...entries.map((e) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: AdminSurfaceCard(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              (e['description_ar'] ?? e['account_code'] ?? '').toString(),
                              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: p.ink),
                            ),
                            Text(
                              '${e['account_code']} • ${formatShortTimestamp(e['created_at'])}',
                              style: TextStyle(fontSize: 11.5, color: p.muted),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        (num.tryParse('${e['debit'] ?? 0}') ?? 0) > 0
                            ? '+ ${formatMoney(e['debit'])} (مدين)'
                            : '${formatMoney(e['credit'])} (دائن)',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 12,
                          color: (num.tryParse('${e['debit'] ?? 0}') ?? 0) > 0
                              ? AdminPalette.emerald
                              : AdminPalette.orange,
                        ),
                      ),
                    ],
                  ),
                ),
              )),
        ],
      ),
    );
  }

  Widget _buildWalletsTab(AdminPalette p, List<Map<String, dynamic>> wallets) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.all(14),
        itemCount: wallets.length,
        separatorBuilder: (_, __) => const SizedBox(height: 8),
        itemBuilder: (_, idx) {
          final w = wallets[idx];
          return AdminSurfaceCard(
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text((w['owner_name'] ?? '').toString(), style: TextStyle(fontWeight: FontWeight.w800, color: p.ink)),
                      const SizedBox(height: 4),
                      Text(
                        'متاح: ${formatMoney(w['available_balance'])}  •  معلق: ${formatMoney(w['pending_balance'])}',
                        style: TextStyle(fontSize: 12.5, color: p.muted),
                      ),
                    ],
                  ),
                ),
                if (widget.user.hasPermission('wallet.adjust_with_reason'))
                  OutlinedButton(
                    onPressed: () => _openWalletAdjustDialog(w),
                    child: const Text('تسوية يدوية'),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildReportsTab(AdminPalette p) {
    final byStatus = (_reports?['orders_by_status'] as List?) ?? [];
    final financeBreakdown = (_reports?['finance_breakdown'] as List?) ?? [];
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        AdminSurfaceCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('تصدير التقارير المعتمدة (Excel .xlsx)', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: p.ink)),
              const SizedBox(height: 6),
              Text(
                'توليد وحفظ ملف Excel مباشرة في مجلد التنزيلات (Downloads/Otlobha) مع إمكانية الفتح والمشاركة فوراً.',
                style: TextStyle(fontSize: 12.5, color: p.muted),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: _exporting ? null : () => _exportExcel('finance'),
                      style: FilledButton.styleFrom(backgroundColor: AdminPalette.emerald),
                      icon: const Icon(Icons.download_rounded),
                      label: const Text('التقرير المالي'),
                    ),
                  ),
                  if (widget.user.hasPermission('orders.view') || widget.user.isSuperAdmin) ...[
                    const SizedBox(width: 10),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _exporting ? null : () => _exportExcel('operations'),
                        icon: const Icon(Icons.table_chart_outlined),
                        label: const Text('تقرير التشغيل'),
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        Text('ملخص الطلبات حسب الحالة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: p.ink)),
        const SizedBox(height: 8),
        AdminSurfaceCard(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(
            children: byStatus.map((row) {
              final m = Map<String, dynamic>.from(row as Map);
              return ListTile(
                dense: true,
                title: Text(orderStatusLabelAr((m['status'] ?? '').toString()), style: TextStyle(fontWeight: FontWeight.w700, color: p.ink)),
                trailing: Text(
                  '${m['count'] ?? 0} طلب${m['gmv'] != null ? ' • ${formatMoney(m['gmv'])}' : ''}',
                  style: const TextStyle(color: AdminPalette.orange, fontWeight: FontWeight.w700),
                ),
              );
            }).toList(),
          ),
        ),
        if (financeBreakdown.isNotEmpty) ...[
          const SizedBox(height: 14),
          Text('ملخص الحسابات المحاسبية', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: p.ink)),
          const SizedBox(height: 8),
          AdminSurfaceCard(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Column(
              children: financeBreakdown.map((row) {
                final m = Map<String, dynamic>.from(row as Map);
                return ListTile(
                  dense: true,
                  title: Text((m['account_type'] ?? '').toString(), style: TextStyle(fontWeight: FontWeight.w700, color: p.ink)),
                  trailing: Text(
                    'مدين ${formatMoney(m['total_debit'])} | دائن ${formatMoney(m['total_credit'])}',
                    style: TextStyle(color: p.muted, fontSize: 12),
                  ),
                );
              }).toList(),
            ),
          ),
        ],
        if (_coupons.isNotEmpty) ...[
          const SizedBox(height: 14),
          Text('الكوبونات والخصومات', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: p.ink)),
          const SizedBox(height: 8),
          AdminSurfaceCard(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Column(
              children: _coupons.map((c) => SwitchListTile(
                    title: Text('${c['code']} (${c['discount_value']})', style: TextStyle(color: p.ink, fontWeight: FontWeight.w700)),
                    value: c['is_active'] == true || c['is_active'] == 1,
                    onChanged: widget.user.hasPermission('coupons.manage')
                        ? (v) async {
                            await widget.api.toggleCoupon(c['id'].toString(), v);
                            _load();
                          }
                        : null,
                  )).toList(),
            ),
          ),
        ],
      ],
    );
  }
}
