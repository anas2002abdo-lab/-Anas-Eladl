import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';

class OrderDetailScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String orderId;
  final bool openChatOnStart;

  const OrderDetailScreen({
    super.key,
    required this.api,
    required this.user,
    required this.orderId,
    this.openChatOnStart = false,
  });

  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends State<OrderDetailScreen> {
  bool _loading = true;
  bool _submitting = false;
  String? _error;
  Map<String, dynamic>? _details;
  List<Map<String, dynamic>> _chatMessages = [];
  String _dispatchMode = 'auto'; // auto | manual
  bool _openedChatOnce = false;
  Timer? _liveTicker;

  @override
  void initState() {
    super.initState();
    _loadAll();
    _liveTicker = Timer.periodic(const Duration(seconds: 30), (_) {
      final st = ((_details?['order'] as Map?)?['status'] ?? '').toString();
      if (mounted && !['delivered', 'cancelled', 'refunded'].contains(st)) {
        _loadAll(silent: true);
      }
    });
  }

  @override
  void dispose() {
    _liveTicker?.cancel();
    super.dispose();
  }

  Future<void> _loadAll({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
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
      if (widget.openChatOnStart && !_openedChatOnce && mounted) {
        _openedChatOnce = true;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _openOrderChatSheet();
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  int _stepIndexForStatus(String st) {
    switch (st) {
      case 'pending_merchant':
      case 'awaiting_quote':
        return 0;
      case 'preparing':
      case 'ready_for_pickup':
        return 1;
      case 'pickup_store':
      case 'on_the_way':
        return 2;
      case 'delivered':
        return 3;
      default:
        return 0;
    }
  }

  DateTime? _parseTs(dynamic raw) {
    if (raw == null) return null;
    final s = raw.toString().trim();
    if (s.isEmpty) return null;
    final normalized = s.contains('T') ? s : '${s.replaceFirst(' ', 'T')}Z';
    return DateTime.tryParse(normalized)?.toLocal();
  }

  String _formatDurCompact(Duration d, {String prefix = ''}) {
    final secs = d.inSeconds < 0 ? 0 : d.inSeconds;
    String body;
    if (secs < 60) {
      body = '$secs ث';
    } else {
      final mins = secs ~/ 60;
      if (mins < 60) {
        body = '$mins د';
      } else {
        final hrs = mins ~/ 60;
        final rem = mins % 60;
        body = rem > 0 ? '$hrs س $rem د' : '$hrs س';
      }
    }
    return prefix.isEmpty ? body : '$prefix $body';
  }

  String _formatEgyptWhatsappPhone(String raw) {
    final digits = raw.replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.isEmpty) return '';
    if (digits.startsWith('0020') && digits.length >= 14) {
      return digits.substring(2);
    }
    if (digits.startsWith('20') && digits.length >= 12) {
      return digits;
    }
    if (digits.startsWith('0') && digits.length == 11) {
      return '2$digits';
    }
    if (digits.startsWith('1') && digits.length == 10) {
      return '20$digits';
    }
    return digits;
  }

  int _resolveElapsedMinutes(
    Map<String, dynamic> order,
    Map<String, dynamic>? metrics,
  ) {
    final metricMin = int.tryParse('${metrics?['waiting_minutes'] ?? 0}') ?? 0;
    final createdTs = _parseTs(
      (metrics?['timestamps'] as Map?)?['created_at'] ?? order['created_at'],
    );
    final diffMin = createdTs != null
        ? DateTime.now().difference(createdTs).inMinutes
        : 0;
    final best = diffMin > metricMin ? diffMin : metricMin;
    return best < 0 ? 0 : best;
  }

  String _formatElapsedArabic(int totalMinutes) {
    if (totalMinutes <= 0) return 'أقل من دقيقة';
    if (totalMinutes == 1) return 'دقيقة واحدة';
    if (totalMinutes == 2) return 'دقيقتين';
    if (totalMinutes <= 10) return '$totalMinutes دقائق';
    if (totalMinutes < 60) return '$totalMinutes دقيقة';
    final hrs = totalMinutes ~/ 60;
    final rem = totalMinutes % 60;
    final hrText = hrs == 1
        ? 'ساعة'
        : hrs == 2
            ? 'ساعتين'
            : hrs <= 10
                ? '$hrs ساعات'
                : '$hrs ساعة';
    if (rem == 0) return hrText;
    final remText = rem == 1
        ? 'دقيقة'
        : rem == 2
            ? 'دقيقتين'
            : rem <= 10
                ? '$rem دقائق'
                : '$rem دقيقة';
    return '$hrText و$remText';
  }

  String _buildMerchantWhatsappMessage({
    required Map<String, dynamic> order,
    required String merchantName,
    required String prepStatus,
    required int elapsedMin,
  }) {
    final orderNum = (order['order_number'] ?? widget.orderId)
        .toString()
        .replaceFirst('#', '');
    final customerName = (order['customer_name'] ?? 'العميل').toString().trim();
    final elapsedAr = _formatElapsedArabic(elapsedMin);
    final isAlreadyReady =
        prepStatus == 'ready_for_pickup' || prepStatus == 'on_the_way';

    final statusLine = isAlreadyReady
        ? 'الطلب مطلوب من بدري وبقاله $elapsedAr حتى الآن، برجاء التأكد من تسليم الطلب للطيار فورًا وموافاتنا بحالة التجهيز.'
        : 'الطلب مطلوب من بدري وبقاله $elapsedAr حتى الآن ولسه متحضّرش.\nبرجاء سرعة تجهيز الطلب وتأكيد جاهزيته على التطبيق فورًا حتى لا يتأخر على العميل.';

    return 'السلام عليكم ورحمة الله وبركاته 👋\n'
        'مع حضرتك إدارة عمليات منصة اطلبها.\n\n'
        'بخصوص الطلب رقم #$orderNum\n'
        'المتجر: $merchantName\n'
        'العميل: $customerName\n\n'
        '$statusLine\n\n'
        'شكرًا لتعاونكم المستمر مع منصة اطلبها 🙏';
  }

  String _buildCaptainWhatsappMessage({
    required Map<String, dynamic> order,
    required String captainName,
    required int elapsedMin,
  }) {
    final orderNum = (order['order_number'] ?? widget.orderId)
        .toString()
        .replaceFirst('#', '');
    final merchantName = (order['merchant_name'] ?? 'المتجر').toString().trim();
    final customerName = (order['customer_name'] ?? 'العميل').toString().trim();
    final zoneName = (order['zone_name'] ?? '').toString().trim();
    final st = (order['status'] ?? '').toString();
    final elapsedAr = _formatElapsedArabic(elapsedMin);
    final greetingName = captainName.isNotEmpty ? ' يا كابتن $captainName' : ' يا كابتن';
    final isOnWay = st == 'on_the_way' || st == 'picked_up';

    final statusLine = isOnWay
        ? 'الطلب مطلوب من بدري وبقاله $elapsedAr حتى الآن ولسه ما وصلش للعميل.\nبرجاء سرعة توصيل الطلب للعميل فورًا وموافاتنا بالوقت المتبقي للوصول الآن.'
        : 'الطلب مطلوب من بدري وبقاله $elapsedAr حتى الآن ولسه ما تمش استلامه وتوصيله للعميل.\nبرجاء سرعة التوجه للمتجر واستلام الطلب وتوصيله للعميل فورًا وموافاتنا بحالة الطلب الآن.';

    return 'السلام عليكم$greetingName 👋\n'
        'معاك إدارة عمليات منصة اطلبها.\n\n'
        'بخصوص الطلب رقم #$orderNum\n'
        'المتجر: $merchantName\n'
        'العميل: $customerName${zoneName.isNotEmpty ? ' ($zoneName)' : ''}\n\n'
        '$statusLine\n\n'
        'بالتوفيق وشكرًا لمجهودك 🙏';
  }

  Future<void> _launchWhatsappWithText({
    required String rawPhone,
    required String message,
    required String targetLabel,
  }) async {
    final formatted = _formatEgyptWhatsappPhone(rawPhone);
    if (formatted.isEmpty) {
      if (mounted) {
        showAdminSnack(
          context,
          'لا يوجد رقم واتساب أو هاتف مسجل لـ $targetLabel',
          isError: true,
        );
      }
      return;
    }
    final uri = Uri.parse(
      'https://wa.me/$formatted?text=${Uri.encodeComponent(message)}',
    );
    try {
      final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!opened && mounted) {
        showAdminSnack(
          context,
          'تعذر فتح تطبيق واتساب تلقائيًا — تأكد من تثبيت واتساب على الجهاز',
          isError: true,
        );
      }
    } catch (_) {
      if (mounted) {
        showAdminSnack(
          context,
          'تعذر فتح واتساب لـ $targetLabel',
          isError: true,
        );
      }
    }
  }

  Future<void> _handleMerchantWhatsappTap({
    required Map<String, dynamic> order,
    required List<Map<String, dynamic>> merchantContacts,
    required int elapsedMin,
  }) async {
    if (merchantContacts.isEmpty) {
      showAdminSnack(context, 'لا يوجد رقم واتساب مسجل للتاجر في هذا الطلب', isError: true);
      return;
    }
    if (merchantContacts.length == 1) {
      final m = merchantContacts.first;
      final phone = (m['whatsapp_phone'] ?? m['phone'] ?? '').toString().trim();
      final name = (m['merchant_name'] ?? order['merchant_name'] ?? 'التاجر').toString().trim();
      final prepStatus = (m['prep_status'] ?? order['status'] ?? '').toString();
      final msg = _buildMerchantWhatsappMessage(
        order: order,
        merchantName: name,
        prepStatus: prepStatus,
        elapsedMin: elapsedMin,
      );
      await _launchWhatsappWithText(
        rawPhone: phone,
        message: msg,
        targetLabel: 'التاجر ($name)',
      );
      return;
    }

    await showModalBottomSheet<void>(
      context: context,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'اختر التاجر لمراسلته على واتساب',
                  style: TextStyle(color: p.ink, fontSize: 15.5, fontWeight: FontWeight.w900),
                ),
                const SizedBox(height: 10),
                ...merchantContacts.map((m) {
                  final name = (m['merchant_name'] ?? 'المتجر').toString().trim();
                  final phone = (m['whatsapp_phone'] ?? m['phone'] ?? '').toString().trim();
                  final prepStatus = (m['prep_status'] ?? order['status'] ?? '').toString();
                  return ListTile(
                    contentPadding: const EdgeInsets.symmetric(horizontal: 6),
                    leading: CircleAvatar(
                      backgroundColor: const Color(0xFF25D366).withValues(alpha: 0.16),
                      child: const Icon(Icons.storefront_rounded, color: Color(0xFF128C7E)),
                    ),
                    title: Text(name, style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
                    subtitle: Text(
                      '${orderStatusLabelAr(prepStatus)}${phone.isNotEmpty ? ' • $phone' : ' • بدون رقم'}',
                      style: TextStyle(color: p.muted, fontSize: 12),
                    ),
                    trailing: const Icon(Icons.chat_rounded, color: Color(0xFF25D366)),
                    onTap: () {
                      Navigator.pop(ctx);
                      final msg = _buildMerchantWhatsappMessage(
                        order: order,
                        merchantName: name,
                        prepStatus: prepStatus,
                        elapsedMin: elapsedMin,
                      );
                      _launchWhatsappWithText(
                        rawPhone: phone,
                        message: msg,
                        targetLabel: 'التاجر ($name)',
                      );
                    },
                  );
                }),
              ],
            ),
          ),
        );
      },
    );
  }

  ({List<String?> labels, List<bool> delayed, List<bool> ongoing}) _resolveStageMetrics(
    Map<String, dynamic> order,
    Map<String, dynamic>? metrics,
  ) {
    final rawStages = metrics?['stage_durations'];
    if (rawStages is List && rawStages.length >= 4) {
      final labels = <String?>[];
      final delayed = <bool>[];
      final ongoing = <bool>[];
      for (var i = 0; i < 4; i++) {
        final item = rawStages[i] is Map
            ? Map<String, dynamic>.from(rawStages[i] as Map)
            : <String, dynamic>{};
        labels.add((item['duration_label_ar'] ?? '—').toString());
        delayed.add(item['is_delayed'] == true);
        ongoing.add(item['is_ongoing'] == true);
      }
      return (labels: labels, delayed: delayed, ongoing: ongoing);
    }

    // Fallback local computation from timestamps
    final ts = (metrics?['timestamps'] as Map?)?.cast<String, dynamic>();
    final st = (order['status'] ?? '').toString();
    final isCancelled = st == 'cancelled' || st == 'refunded';
    final isDelivered = st == 'delivered';
    final stepIdx = _stepIndexForStatus(st);
    final now = DateTime.now();

    final tNew = _parseTs(ts?['created_at'] ?? order['created_at']);
    final tPrep = _parseTs(ts?['preparing_at'] ?? order['preparing_at'] ?? ts?['ready_at'] ?? order['ready_at']);
    final tCap = _parseTs(
      ts?['captain_picked_up_at'] ??
          ts?['picked_up_at'] ??
          order['captain_picked_up_at'] ??
          ts?['captain_assigned_at'],
    );
    final tDone = _parseTs(ts?['delivered_at'] ?? order['delivered_at']);

    String durBetween(DateTime? start, DateTime? end, bool current, bool done) {
      if (start == null) return '—';
      if (done && end != null) return _formatDurCompact(end.difference(start));
      if (current && !isCancelled && !isDelivered) {
        return _formatDurCompact(now.difference(start), prefix: 'منذ');
      }
      return '—';
    }

    final labels = <String?>[
      durBetween(tNew, tPrep, stepIdx == 0, stepIdx > 0),
      durBetween(tPrep ?? tNew, tCap, stepIdx == 1, stepIdx > 1),
      durBetween(tCap ?? tPrep, tDone, stepIdx == 2, stepIdx > 2),
      isDelivered && tNew != null && tDone != null
          ? _formatDurCompact(tDone.difference(tNew), prefix: 'إجمالي')
          : (isCancelled ? 'ملغي' : '—'),
    ];
    final ongoing = <bool>[
      !isCancelled && stepIdx == 0,
      !isCancelled && stepIdx == 1,
      !isCancelled && stepIdx == 2,
      false,
    ];
    final delayed = <bool>[false, false, false, false];
    return (labels: labels, delayed: delayed, ongoing: ongoing);
  }

  Future<void> _performAssign({
    String? captainId,
    bool assignBest = false,
    String? reason,
  }) async {
    final order = (_details?['order'] as Map?)?.cast<String, dynamic>();
    if (order == null) return;
    final currentCapId = (order['captain_id'] ?? '').toString();
    final currentStatus = (order['status'] ?? '').toString();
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
          expectedCaptainId: currentCapId,
          expectedStatus: currentStatus,
          reason: reason,
        );
      }
      if (!mounted) return;
      showAdminSnack(context, 'تم إسناد الكابتن وتحديث حالة الطلب بنجاح');
      await _loadAll();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _openManualCaptainSheet() async {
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
                    'إسناد كابتن يدوي — اختر من المتاحين',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: p.ink),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: reasonCtrl,
                    decoration: const InputDecoration(
                      labelText: 'سبب الإسناد أو الملاحظة (اختياري)',
                    ),
                  ),
                  const SizedBox(height: 10),
                  Expanded(
                    child: captains.isEmpty
                        ? Center(child: Text('لا يوجد كباتن معتمدون حالياً', style: TextStyle(color: p.muted)))
                        : ListView.separated(
                            itemCount: captains.length,
                            separatorBuilder: (_, __) => const Divider(height: 1),
                            itemBuilder: (_, idx) {
                              final cap = captains[idx];
                              final avail = (cap['availability_status'] ?? '').toString();
                              final isAvail = avail == 'available';
                              return ListTile(
                                leading: CircleAvatar(
                                  backgroundColor: (isAvail ? AdminPalette.emerald : AdminPalette.orange)
                                      .withValues(alpha: 0.18),
                                  child: Icon(
                                    Icons.two_wheeler_rounded,
                                    color: isAvail ? AdminPalette.emerald : AdminPalette.orange,
                                  ),
                                ),
                                title: Text(
                                  (cap['full_name'] ?? '').toString(),
                                  style: TextStyle(fontWeight: FontWeight.w800, color: p.ink),
                                ),
                                subtitle: Text(
                                  '${cap['zone_name'] ?? 'المنزلة'} • ${cap['vehicle_type'] ?? 'دراجة'} • نشط: ${cap['active_orders_count'] ?? 0}',
                                  style: TextStyle(color: p.muted, fontSize: 12),
                                ),
                                trailing: StatusPill(
                                  text: isAvail ? 'متاح الآن' : (avail == 'busy' ? 'في الطريق' : 'غير متاح'),
                                  color: isAvail ? AdminPalette.emerald : AdminPalette.orange,
                                ),
                                onTap: () async {
                                  Navigator.pop(ctx);
                                  await _performAssign(
                                    captainId: cap['id'].toString(),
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

  Future<void> _openCancelOrderDialog() async {
    final reasonCtrl = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: const Text('إلغاء الطلب مع إبداء السبب', style: TextStyle(fontWeight: FontWeight.w900)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('سيتم إلغاء الطلب وإخطار العميل والمتجر والكابتن وتوثيق السبب في سجل الرقابة.'),
              const SizedBox(height: 12),
              TextField(
                controller: reasonCtrl,
                maxLines: 2,
                decoration: const InputDecoration(
                  labelText: 'سبب الإلغاء (مطلوب)',
                  hintText: 'مثال: العميل طلب الإلغاء أو الصنف غير متوفر',
                ),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AdminPalette.danger),
              onPressed: () {
                if (reasonCtrl.text.trim().isEmpty) {
                  showAdminSnack(ctx, 'يرجى كتابة سبب الإلغاء أولاً', isError: true);
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('تأكيد الإلغاء'),
            ),
          ],
        ),
      ),
    );
    if (confirmed == true) {
      setState(() => _submitting = true);
      try {
        await widget.api.updateAdminOrder(widget.orderId, {
          'status': 'cancelled',
          'reason': reasonCtrl.text.trim(),
        });
        if (!mounted) return;
        showAdminSnack(context, 'تم إلغاء الطلب وتوثيق السبب بنجاح');
        await _loadAll();
      } catch (e) {
        if (mounted) showAdminSnack(context, e.toString(), isError: true);
      } finally {
        if (mounted) setState(() => _submitting = false);
      }
    }
    reasonCtrl.dispose();
  }

  Future<void> _openOrderChatSheet() async {
    final chatCtrl = TextEditingController();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setSheetState) {
            final p = AdminPalette.of(ctx);
            return Directionality(
              textDirection: TextDirection.rtl,
              child: Padding(
                padding: EdgeInsets.fromLTRB(16, 14, 16, MediaQuery.of(ctx).viewInsets.bottom + 14),
                child: SizedBox(
                  height: MediaQuery.of(ctx).size.height * 0.72,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          const Icon(Icons.chat_rounded, color: AdminPalette.blueSky),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'التواصل ومحادثة الطلب',
                              style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900),
                            ),
                          ),
                          IconButton(
                            icon: const Icon(Icons.close_rounded),
                            onPressed: () => Navigator.pop(ctx),
                          ),
                        ],
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        decoration: BoxDecoration(
                          color: AdminPalette.orange.withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: const Text(
                          'يتم تسجيل رسائل التدخل الإداري ضمن سجل الرقابة تلقائياً.',
                          style: TextStyle(color: AdminPalette.orange, fontSize: 11, fontWeight: FontWeight.w700),
                        ),
                      ),
                      const SizedBox(height: 10),
                      Expanded(
                        child: _chatMessages.isEmpty
                            ? const AdminEmptyState(
                                icon: Icons.forum_outlined,
                                title: 'لا توجد رسائل بعد',
                                subtitle: 'ابدأ رسالة للعميل أو الكابتن أو المتجر من الأسفل',
                              )
                            : ListView.separated(
                                itemCount: _chatMessages.length,
                                separatorBuilder: (_, __) => const SizedBox(height: 8),
                                itemBuilder: (_, idx) {
                                  final m = _chatMessages[idx];
                                  final role = (m['sender_role'] ?? '').toString();
                                  final isAdmin = role == 'admin' || role == 'system';
                                  return AdminSurfaceCard(
                                    padding: const EdgeInsets.all(11),
                                    borderColor: isAdmin ? AdminPalette.purpleGlow : null,
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Text(
                                              '${m['sender_name'] ?? role}',
                                              style: TextStyle(
                                                color: isAdmin ? AdminPalette.orange : p.ink,
                                                fontWeight: FontWeight.w800,
                                                fontSize: 12,
                                              ),
                                            ),
                                            const Spacer(),
                                            Text(
                                              formatShortTimestamp(m['created_at']),
                                              style: TextStyle(color: p.muted, fontSize: 10.5),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          (m['message_text'] ?? '').toString(),
                                          style: TextStyle(color: p.ink, fontSize: 13),
                                        ),
                                      ],
                                    ),
                                  );
                                },
                              ),
                      ),
                      if (widget.user.canInterveneSupport || widget.user.canAssignOrders) ...[
                        const SizedBox(height: 8),
                        Row(
                          children: [
                            Expanded(
                              child: TextField(
                                controller: chatCtrl,
                                style: TextStyle(color: p.ink),
                                decoration: const InputDecoration(
                                  hintText: 'اكتب رسالة للعميل أو الكابتن...',
                                  contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            IconButton.filled(
                              style: IconButton.styleFrom(backgroundColor: AdminPalette.purple),
                              icon: const Icon(Icons.send_rounded, color: Colors.white),
                              onPressed: () async {
                                final text = chatCtrl.text.trim();
                                if (text.isEmpty) return;
                                try {
                                  await widget.api.postOrderChat(widget.orderId, text);
                                  chatCtrl.clear();
                                  final chatRes = await widget.api.fetchOrderChat(widget.orderId);
                                  final list = chatRes['messages'] as List? ?? [];
                                  setState(() {
                                    _chatMessages = list.map((e) => Map<String, dynamic>.from(e as Map)).toList();
                                  });
                                  setSheetState(() {});
                                } catch (e) {
                                  if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                }
                              },
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
    chatCtrl.dispose();
  }

  void _showLocationInfoSheet(Map<String, dynamic> order) {
    showModalBottomSheet<void>(
      context: context,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Icon(Icons.map_rounded, color: AdminPalette.purpleGlow),
                    const SizedBox(width: 8),
                    Text('بيانات المسار والموقع المباشر',
                        style: TextStyle(color: p.ink, fontSize: 15.5, fontWeight: FontWeight.w900)),
                  ],
                ),
                const SizedBox(height: 12),
                _DetailRow(label: 'نقطة الاستلام (المتجر)', value: '${order['merchant_name'] ?? '—'}'),
                _DetailRow(label: 'منطقة التوصيل', value: '${order['zone_name'] ?? 'المنزلة'}'),
                _DetailRow(label: 'عنوان العميل', value: '${order['address_landmark'] ?? '—'}'),
                _DetailRow(
                  label: 'الكابتن المعيّن',
                  value: (order['captain_name'] ?? '').toString().isEmpty
                      ? 'لم يتم الإسناد بعد'
                      : '${order['captain_name']}',
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: () {
                    final addr = '${order['address_landmark'] ?? order['zone_name'] ?? ''}';
                    Clipboard.setData(ClipboardData(text: addr));
                    Navigator.pop(ctx);
                    showAdminSnack(context, 'تم نسخ عنوان التوصيل');
                  },
                  icon: const Icon(Icons.copy_rounded),
                  label: const Text('نسخ العنوان'),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final order = (_details?['order'] as Map?)?.cast<String, dynamic>();
    final metrics = (_details?['operational_metrics'] as Map?)?.cast<String, dynamic>();
    final timestamps = (metrics?['timestamps'] as Map?)?.cast<String, dynamic>();
    final attempts = (_details?['dispatch_attempts'] as List?) ?? [];
    final alerts = (_details?['alerts'] as List?) ?? [];

    final status = (order?['status'] ?? '').toString();
    final isTerminal = ['delivered', 'cancelled', 'refunded'].contains(status);
    final orderNum = (order?['order_number'] ?? widget.orderId).toString();
    final customerPhone = (order?['customer_phone'] ?? '').toString();
    final captainName = (order?['captain_name'] ?? '').toString();
    final contactInfo = (_details?['contact_info'] as Map?)?.cast<String, dynamic>();
    final rawMerchantContacts = (contactInfo?['merchants'] as List?) ?? [];
    final merchantContacts = rawMerchantContacts
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    if (merchantContacts.isEmpty && order != null) {
      final fallbackWa = (order['merchant_whatsapp_phone'] ?? order['merchant_phone'] ?? '').toString().trim();
      if (fallbackWa.isNotEmpty || (order['merchant_name'] ?? '').toString().isNotEmpty) {
        merchantContacts.add({
          'merchant_id': order['merchant_id'] ?? '',
          'merchant_name': order['merchant_name'] ?? 'المتجر',
          'prep_status': status,
          'phone': order['merchant_phone'] ?? fallbackWa,
          'whatsapp_phone': fallbackWa,
        });
      }
    }
    final captainContact = (contactInfo?['captain'] as Map?)?.cast<String, dynamic>();
    final captainPhone = (captainContact?['phone'] ?? order?['captain_phone'] ?? '').toString().trim();
    final primaryMerchantPhone = merchantContacts.isNotEmpty
        ? (merchantContacts.first['whatsapp_phone'] ?? merchantContacts.first['phone'] ?? '').toString().trim()
        : '';
    final waitMin = order != null
        ? _resolveElapsedMinutes(order, metrics)
        : (int.tryParse('${metrics?['waiting_minutes'] ?? 0}') ?? 0);

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: p.bg,
        appBar: AppBar(
          leading: IconButton(
            icon: const Icon(Icons.chevron_right_rounded, size: 28),
            onPressed: () => Navigator.of(context).pop(),
          ),
          title: Column(
            children: [
              const Text('تفاصيل الطلب', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900)),
              Text(
                '#$orderNum',
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w900,
                  color: AdminPalette.purpleGlow,
                ),
              ),
            ],
          ),
          actions: [
            TextButton.icon(
              onPressed: () => Navigator.of(context).pop(),
              icon: const Icon(Icons.list_alt_rounded, size: 16),
              label: const Text('القائمة', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
            ),
            IconButton(onPressed: _loadAll, icon: const Icon(Icons.refresh_rounded)),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null || order == null
                ? Center(
                    child: Text(
                      _error ?? 'تعذر تحميل تفاصيل الطلب',
                      style: const TextStyle(color: AdminPalette.danger),
                    ),
                  )
                : Column(
                    children: [
                      Expanded(
                        child: RefreshIndicator(
                          onRefresh: _loadAll,
                          child: ListView(
                            padding: const EdgeInsets.fromLTRB(14, 10, 14, 18),
                            children: [
                              // 1. Horizontal 4-Step Glowing Status Bar + Current Status Badge (Mockup 1)
                              AdminSurfaceCard(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  children: [
                                    Row(
                                      children: [
                                        Container(
                                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                                          decoration: BoxDecoration(
                                            gradient: LinearGradient(
                                              colors: status == 'cancelled'
                                                  ? [AdminPalette.danger, const Color(0xFFB91C1C)]
                                                  : [const Color(0xFF16A34A), const Color(0xFF047857)],
                                            ),
                                            borderRadius: BorderRadius.circular(14),
                                            boxShadow: [
                                              BoxShadow(
                                                color: orderStatusColor(status).withValues(alpha: 0.35),
                                                blurRadius: 10,
                                              ),
                                            ],
                                          ),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              const Icon(Icons.check_circle_rounded, color: Colors.white, size: 17),
                                              const SizedBox(width: 6),
                                              Column(
                                                crossAxisAlignment: CrossAxisAlignment.start,
                                                children: [
                                                  Text(
                                                    orderStatusLabelAr(status),
                                                    style: const TextStyle(
                                                      color: Colors.white,
                                                      fontSize: 13,
                                                      fontWeight: FontWeight.w900,
                                                    ),
                                                  ),
                                                  Text(
                                                    waitMin > 0 ? 'منذ $waitMin دقيقة' : 'تحديث مباشر',
                                                    style: TextStyle(
                                                      color: Colors.white.withValues(alpha: 0.85),
                                                      fontSize: 10,
                                                      fontWeight: FontWeight.w600,
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ],
                                          ),
                                        ),
                                        const Spacer(),
                                        if (['pending_merchant', 'awaiting_quote', 'preparing'].contains(status) &&
                                            widget.user.canAssignOrders)
                                          OutlinedButton.icon(
                                            onPressed: _submitting
                                                ? null
                                                : () async {
                                                    setState(() => _submitting = true);
                                                    try {
                                                      await widget.api.updateAdminOrder(
                                                          widget.orderId, {'mark_all_ready': true});
                                                      await _loadAll();
                                                    } catch (e) {
                                                      if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                                    } finally {
                                                      if (mounted) setState(() => _submitting = false);
                                                    }
                                                  },
                                            icon: const Icon(Icons.check_rounded, size: 16),
                                            label: const Text('تأكيد الجاهزية', style: TextStyle(fontSize: 11.5)),
                                          ),
                                      ],
                                    ),
                                    const SizedBox(height: 14),
                                    () {
                                      final stageInfo = _resolveStageMetrics(order, metrics);
                                      return HorizontalOrderStepper(
                                        activeIndex: _stepIndexForStatus(status),
                                        isCancelled: status == 'cancelled' || status == 'refunded',
                                        stepDurations: stageInfo.labels,
                                        stepDelayed: stageInfo.delayed,
                                        stepOngoing: stageInfo.ongoing,
                                      );
                                    }(),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 10),

                              // 2. Three Compact Info Cards: Customer, Merchant, Total Amount (Mockup 1)
                              Row(
                                children: [
                                  Expanded(
                                    child: _CompactOrderInfoCard(
                                      icon: Icons.person_rounded,
                                      iconColor: AdminPalette.purpleGlow,
                                      label: 'العميل',
                                      title: (order['customer_name'] ?? '—').toString(),
                                      pillText: customerPhone.isEmpty ? 'بدون رقم' : customerPhone,
                                      pillIcon: Icons.phone_rounded,
                                      onTap: customerPhone.isEmpty
                                          ? null
                                          : () {
                                              Clipboard.setData(ClipboardData(text: customerPhone));
                                              showAdminSnack(context, 'تم نسخ رقم العميل: $customerPhone');
                                            },
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: _CompactOrderInfoCard(
                                      icon: Icons.storefront_rounded,
                                      iconColor: AdminPalette.blueSky,
                                      label: 'المتجر',
                                      title: (order['merchant_name'] ?? '—').toString(),
                                      pillText: (order['zone_name'] ?? 'المنزلة').toString(),
                                      pillIcon: Icons.location_on_rounded,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              AdminSurfaceCard(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                                child: Row(
                                  children: [
                                    Container(
                                      padding: const EdgeInsets.all(9),
                                      decoration: BoxDecoration(
                                        color: AdminPalette.purple.withValues(alpha: 0.2),
                                        borderRadius: BorderRadius.circular(12),
                                      ),
                                      child: const Icon(Icons.account_balance_wallet_rounded,
                                          color: AdminPalette.purpleGlow, size: 20),
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text('المبلغ الإجمالي',
                                              style: TextStyle(color: p.muted, fontSize: 11.5, fontWeight: FontWeight.w700)),
                                          Text(
                                            '${order['total_amount'] ?? 0} EGP',
                                            style: TextStyle(color: p.ink, fontSize: 18, fontWeight: FontWeight.w900),
                                          ),
                                        ],
                                      ),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                                      decoration: BoxDecoration(
                                        color: AdminPalette.purple.withValues(alpha: 0.22),
                                        borderRadius: BorderRadius.circular(20),
                                        border: Border.all(color: AdminPalette.purpleGlow.withValues(alpha: 0.5)),
                                      ),
                                      child: Text(
                                        'شامل التوصيل (${order['delivery_fee'] ?? 0} ج.م)',
                                        style: const TextStyle(
                                          color: AdminPalette.purpleGlow,
                                          fontSize: 11,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 10),

                              // 2.5 Quick WhatsApp Follow-Up Card (Merchant + Captain)
                              AdminSurfaceCard(
                                padding: const EdgeInsets.all(13),
                                borderColor: const Color(0xFF25D366).withValues(alpha: 0.45),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: [
                                    Row(
                                      children: [
                                        Container(
                                          padding: const EdgeInsets.all(7),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFF25D366).withValues(alpha: 0.16),
                                            borderRadius: BorderRadius.circular(10),
                                          ),
                                          child: const Icon(
                                            Icons.chat_rounded,
                                            color: Color(0xFF25D366),
                                            size: 18,
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                'متابعة فورية عبر واتساب',
                                                style: TextStyle(
                                                  color: p.ink,
                                                  fontSize: 13.5,
                                                  fontWeight: FontWeight.w900,
                                                ),
                                              ),
                                              Text(
                                                'رسالة جاهزة تلقائيًا برقم الطلب ومدة التأخير (${_formatElapsedArabic(waitMin)})',
                                                style: TextStyle(
                                                  color: p.muted,
                                                  fontSize: 11,
                                                  fontWeight: FontWeight.w600,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 10),
                                    Row(
                                      children: [
                                        Expanded(
                                          child: GlowingActionPillButton(
                                            label: 'واتساب التاجر',
                                            subtitle: merchantContacts.length > 1
                                                ? '${merchantContacts.length} متاجر'
                                                : (primaryMerchantPhone.isNotEmpty
                                                    ? primaryMerchantPhone
                                                    : 'بدون رقم'),
                                            icon: Icons.storefront_rounded,
                                            gradient: const [
                                              Color(0xFF25D366),
                                              Color(0xFF128C7E),
                                            ],
                                            onTap: primaryMerchantPhone.isEmpty &&
                                                    merchantContacts.length <= 1
                                                ? null
                                                : () => _handleMerchantWhatsappTap(
                                                      order: order,
                                                      merchantContacts: merchantContacts,
                                                      elapsedMin: waitMin,
                                                    ),
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        Expanded(
                                          child: GlowingActionPillButton(
                                            label: 'واتساب الطيار',
                                            subtitle: captainPhone.isNotEmpty
                                                ? (captainName.isNotEmpty
                                                    ? captainName
                                                    : captainPhone)
                                                : (captainName.isEmpty
                                                    ? 'لم يُسند طيار'
                                                    : 'بدون رقم'),
                                            icon: Icons.two_wheeler_rounded,
                                            gradient: const [
                                              Color(0xFF16A34A),
                                              Color(0xFF065F46),
                                            ],
                                            onTap: captainPhone.isEmpty
                                                ? null
                                                : () {
                                                    final msg = _buildCaptainWhatsappMessage(
                                                      order: order,
                                                      captainName: captainName,
                                                      elapsedMin: waitMin,
                                                    );
                                                    _launchWhatsappWithText(
                                                      rawPhone: captainPhone,
                                                      message: msg,
                                                      targetLabel: captainName.isNotEmpty
                                                          ? 'الطيار ($captainName)'
                                                          : 'الطيار',
                                                    );
                                                  },
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 10),

                              // 3. Route Map Preview + Delivery Address (Mockup 1)
                              AdminSurfaceCard(
                                padding: const EdgeInsets.all(10),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: [
                                    LiveGeoMapPreviewCard(
                                      height: 132,
                                      showRouteLine: true,
                                      badgeText: (order['zone_name'] ?? 'مسار التوصيل').toString(),
                                      calloutTitle: (order['merchant_name'] ?? 'المتجر').toString(),
                                      calloutSubtitle: 'إلى: ${order['customer_name'] ?? 'العميل'}',
                                      calloutColor: AdminPalette.purpleGlow,
                                      buttonLabel: 'عرض على الخريطة',
                                      onOpenMap: () => _showLocationInfoSheet(order),
                                      pins: [
                                        GeoMapPinData(
                                          label: 'المتجر',
                                          subtitle: '${order['merchant_name'] ?? ''}',
                                          color: AdminPalette.purpleBright,
                                          icon: Icons.storefront_rounded,
                                        ),
                                        GeoMapPinData(
                                          label: 'العميل',
                                          subtitle: '${order['customer_name'] ?? ''}',
                                          color: AdminPalette.blue,
                                          icon: Icons.home_rounded,
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 10),
                                    Row(
                                      children: [
                                        const Icon(Icons.location_on_rounded, color: AdminPalette.purpleGlow, size: 18),
                                        const SizedBox(width: 8),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Text('عنوان التوصيل',
                                                  style: TextStyle(color: p.muted, fontSize: 11, fontWeight: FontWeight.w700)),
                                              Text(
                                                (order['address_landmark'] ?? order['zone_name'] ?? 'غير محدد').toString(),
                                                style: TextStyle(color: p.ink, fontSize: 13, fontWeight: FontWeight.w800),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 10),

                              // 4. Captain & Dispatch Method Card (Mockup 1)
                              AdminSurfaceCard(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: [
                                    Row(
                                      children: [
                                        CircleAvatar(
                                          radius: 22,
                                          backgroundColor: AdminPalette.purple.withValues(alpha: 0.22),
                                          child: Icon(
                                            captainName.isEmpty
                                                ? Icons.person_search_rounded
                                                : Icons.two_wheeler_rounded,
                                            color: AdminPalette.purpleGlow,
                                          ),
                                        ),
                                        const SizedBox(width: 10),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Text('بيانات الكابتن',
                                                  style: TextStyle(color: p.muted, fontSize: 11, fontWeight: FontWeight.w700)),
                                              Text(
                                                captainName.isEmpty ? 'غير مسند لكابتن بعد' : captainName,
                                                style: TextStyle(
                                                  color: captainName.isEmpty ? AdminPalette.danger : p.ink,
                                                  fontSize: 14.5,
                                                  fontWeight: FontWeight.w900,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                        OutlinedButton.icon(
                                          onPressed: () => _showLocationInfoSheet(order),
                                          icon: const Icon(Icons.location_on_rounded, size: 15),
                                          label: const Text('عرض الموقع', style: TextStyle(fontSize: 11.5)),
                                        ),
                                      ],
                                    ),
                                    if (widget.user.canAssignOrders && !isTerminal) ...[
                                      const SizedBox(height: 12),
                                      Text(
                                        'طريقة الإسناد',
                                        style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w800),
                                      ),
                                      const SizedBox(height: 8),
                                      Row(
                                        children: [
                                          Expanded(
                                            child: _DispatchModeTile(
                                              title: 'إسناد تلقائي',
                                              subtitle: 'توزيع ذكي لأقرب كابتن',
                                              icon: Icons.bolt_rounded,
                                              selected: _dispatchMode == 'auto',
                                              onTap: () {
                                                setState(() => _dispatchMode = 'auto');
                                                _performAssign(assignBest: true, reason: 'إسناد تلقائي من تفاصيل الطلب');
                                              },
                                            ),
                                          ),
                                          const SizedBox(width: 8),
                                          Expanded(
                                            child: _DispatchModeTile(
                                              title: 'إسناد يدوي',
                                              subtitle: 'اختيار كابتن محدد',
                                              icon: Icons.touch_app_rounded,
                                              selected: _dispatchMode == 'manual',
                                              onTap: () {
                                                setState(() => _dispatchMode = 'manual');
                                                _openManualCaptainSheet();
                                              },
                                            ),
                                          ),
                                        ],
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              const SizedBox(height: 10),

                              // 5. Horizontal Order Timeline (Mockup 1)
                              AdminSurfaceCard(
                                padding: const EdgeInsets.all(14),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        const Icon(Icons.schedule_rounded, color: AdminPalette.purpleGlow, size: 18),
                                        const SizedBox(width: 6),
                                        Text('الجدول الزمني للطلب',
                                            style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w800)),
                                      ],
                                    ),
                                    const SizedBox(height: 12),
                                    () {
                                      final stageInfo = _resolveStageMetrics(order, metrics);
                                      return Row(
                                        children: [
                                          _TimelineNode(
                                            icon: Icons.shopping_bag_rounded,
                                            label: 'جديد',
                                            time: formatShortTimestamp(timestamps?['created_at'] ?? order['created_at']),
                                            durationLabel: stageInfo.labels[0],
                                            isDelayed: stageInfo.delayed[0],
                                            active: true,
                                            color: AdminPalette.purpleGlow,
                                          ),
                                          _TimelineNode(
                                            icon: Icons.storefront_rounded,
                                            label: 'التجهيز',
                                            time: formatShortTimestamp(
                                              timestamps?['preparing_at'] ??
                                                  timestamps?['ready_at'] ??
                                                  order['preparing_at'] ??
                                                  order['ready_at'],
                                            ),
                                            durationLabel: stageInfo.labels[1],
                                            isDelayed: stageInfo.delayed[1],
                                            active: _stepIndexForStatus(status) >= 1 && status != 'cancelled',
                                            color: AdminPalette.orange,
                                          ),
                                          _TimelineNode(
                                            icon: Icons.two_wheeler_rounded,
                                            label: 'مع الكابتن',
                                            time: formatShortTimestamp(
                                              timestamps?['captain_picked_up_at'] ??
                                                  timestamps?['picked_up_at'] ??
                                                  order['captain_picked_up_at'],
                                            ),
                                            durationLabel: stageInfo.labels[2],
                                            isDelayed: stageInfo.delayed[2],
                                            active: _stepIndexForStatus(status) >= 2 && status != 'cancelled',
                                            color: AdminPalette.blueSky,
                                          ),
                                          _TimelineNode(
                                            icon: Icons.check_circle_rounded,
                                            label: 'مكتمل',
                                            time: formatShortTimestamp(timestamps?['delivered_at'] ?? order['delivered_at']),
                                            durationLabel: stageInfo.labels[3],
                                            isDelayed: stageInfo.delayed[3],
                                            active: status == 'delivered',
                                            color: AdminPalette.emerald,
                                          ),
                                        ],
                                      );
                                    }(),
                                    if ((metrics?['stall_reason'] ?? '').toString().isNotEmpty) ...[
                                      const SizedBox(height: 10),
                                      Container(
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
                                                'تنبيه تعثر: ${metrics!['stall_reason']}',
                                                style: const TextStyle(
                                                  color: AdminPalette.danger,
                                                  fontWeight: FontWeight.w700,
                                                  fontSize: 12,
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

                              if (attempts.isNotEmpty) ...[
                                const SizedBox(height: 10),
                                AdminSurfaceCard(
                                  padding: const EdgeInsets.all(12),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text('محاولات الإسناد (${attempts.length})',
                                          style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800)),
                                      const SizedBox(height: 8),
                                      ...attempts.take(6).map((a) {
                                        final m = Map<String, dynamic>.from(a as Map);
                                        return Padding(
                                          padding: const EdgeInsets.only(bottom: 6),
                                          child: Row(
                                            children: [
                                              CircleAvatar(
                                                radius: 12,
                                                backgroundColor: AdminPalette.purple.withValues(alpha: 0.2),
                                                child: Text(
                                                  '${m['attempt_number'] ?? 1}',
                                                  style: const TextStyle(
                                                      fontSize: 11,
                                                      fontWeight: FontWeight.w800,
                                                      color: AdminPalette.purpleGlow),
                                                ),
                                              ),
                                              const SizedBox(width: 8),
                                              Expanded(
                                                child: Text(
                                                  '${m['captain_name'] ?? 'بحث تلقائي'} • ${m['status'] ?? ''}',
                                                  style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w700),
                                                ),
                                              ),
                                              Text(formatShortTimestamp(m['created_at']),
                                                  style: TextStyle(color: p.muted, fontSize: 10.5)),
                                            ],
                                          ),
                                        );
                                      }),
                                    ],
                                  ),
                                ),
                              ],

                              if (alerts.isNotEmpty) ...[
                                const SizedBox(height: 10),
                                AdminSurfaceCard(
                                  padding: const EdgeInsets.all(12),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text('تنبيهات الطلب (${alerts.length})',
                                          style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800)),
                                      const SizedBox(height: 8),
                                      ...alerts.map((al) {
                                        final am = Map<String, dynamic>.from(al as Map);
                                        return Padding(
                                          padding: const EdgeInsets.only(bottom: 6),
                                          child: Row(
                                            children: [
                                              Icon(Icons.notifications_active_rounded,
                                                  size: 16,
                                                  color: severityColor((am['severity'] ?? 'normal').toString())),
                                              const SizedBox(width: 8),
                                              Expanded(
                                                child: Text(
                                                  '${am['title_ar'] ?? ''} — ${alertStatusLabelAr((am['status'] ?? '').toString())}',
                                                  style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w700),
                                                ),
                                              ),
                                            ],
                                          ),
                                        );
                                      }),
                                    ],
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),

                      // 6. Pinned Bottom 4 Glowing Gradient Action Buttons (Mockup 1)
                      SafeArea(
                        top: false,
                        child: Container(
                          padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
                          decoration: BoxDecoration(
                            color: p.navBg,
                            border: Border(top: BorderSide(color: p.border)),
                          ),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: GlowingActionPillButton(
                                      label: 'إسناد تلقائي',
                                      subtitle: 'أقرب كابتن متاح',
                                      icon: Icons.bolt_rounded,
                                      gradient: const [Color(0xFF9333EA), Color(0xFF6D28D9)],
                                      onTap: (_submitting || !widget.user.canAssignOrders || isTerminal)
                                          ? null
                                          : () => _performAssign(
                                                assignBest: true,
                                                reason: 'إسناد تلقائي من شاشة تفاصيل الطلب',
                                              ),
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: GlowingActionPillButton(
                                      label: 'إسناد يدوي',
                                      subtitle: 'اختيار من المتاحين',
                                      icon: Icons.two_wheeler_rounded,
                                      gradient: const [Color(0xFF16A34A), Color(0xFF047857)],
                                      onTap: (_submitting || !widget.user.canAssignOrders || isTerminal)
                                          ? null
                                          : _openManualCaptainSheet,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              Row(
                                children: [
                                  Expanded(
                                    child: GlowingActionPillButton(
                                      label: 'التواصل مع العميل',
                                      subtitle: 'محادثة (${_chatMessages.length})',
                                      icon: Icons.chat_rounded,
                                      gradient: const [Color(0xFF2563EB), Color(0xFF1E40AF)],
                                      onTap: _openOrderChatSheet,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: GlowingActionPillButton(
                                      label: 'إلغاء الطلب',
                                      subtitle: 'مع إبداء السبب',
                                      icon: Icons.delete_forever_rounded,
                                      gradient: const [Color(0xFFEF4444), Color(0xFFB91C1C)],
                                      onTap: (_submitting || !widget.user.canAssignOrders || isTerminal)
                                          ? null
                                          : _openCancelOrderDialog,
                                    ),
                                  ),
                                ],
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

class _CompactOrderInfoCard extends StatelessWidget {
  final IconData icon;
  final Color iconColor;
  final String label;
  final String title;
  final String pillText;
  final IconData pillIcon;
  final VoidCallback? onTap;

  const _CompactOrderInfoCard({
    required this.icon,
    required this.iconColor,
    required this.label,
    required this.title,
    required this.pillText,
    required this.pillIcon,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return AdminSurfaceCard(
      onTap: onTap,
      padding: const EdgeInsets.all(11),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, color: iconColor, size: 17),
              const SizedBox(width: 5),
              Text(label, style: TextStyle(color: p.muted, fontSize: 11, fontWeight: FontWeight.w700)),
            ],
          ),
          const SizedBox(height: 5),
          Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w900),
          ),
          const SizedBox(height: 6),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            decoration: BoxDecoration(
              color: p.surfaceAlt,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: p.border),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(pillIcon, size: 12, color: iconColor),
                const SizedBox(width: 4),
                Flexible(
                  child: Text(
                    pillText,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: p.ink, fontSize: 10.5, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _DispatchModeTile extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _DispatchModeTile({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          padding: const EdgeInsets.all(11),
          decoration: BoxDecoration(
            gradient: selected
                ? const LinearGradient(colors: [AdminPalette.purpleBright, AdminPalette.purple])
                : null,
            color: selected ? null : p.surfaceAlt,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: selected ? AdminPalette.purpleGlow : p.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(icon, size: 17, color: selected ? AdminPalette.orange : AdminPalette.purpleGlow),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: selected ? Colors.white : p.ink,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 3),
              Text(
                subtitle,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: selected ? Colors.white.withValues(alpha: 0.85) : p.muted,
                  fontSize: 10.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TimelineNode extends StatelessWidget {
  final IconData icon;
  final String label;
  final String time;
  final String? durationLabel;
  final bool isDelayed;
  final bool active;
  final Color color;

  const _TimelineNode({
    required this.icon,
    required this.label,
    required this.time,
    this.durationLabel,
    this.isDelayed = false,
    required this.active,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final dur = (durationLabel ?? '').trim();
    return Expanded(
      child: Column(
        children: [
          Container(
            width: 32,
            height: 32,
            decoration: BoxDecoration(
              color: active ? color : p.surfaceAlt,
              shape: BoxShape.circle,
              border: Border.all(color: active ? color : p.border),
            ),
            child: Icon(icon, size: 16, color: active ? Colors.white : p.muted),
          ),
          const SizedBox(height: 5),
          Text(
            label,
            textAlign: TextAlign.center,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: active ? p.ink : p.muted,
              fontSize: 10,
              fontWeight: FontWeight.w800,
            ),
          ),
          Text(
            time,
            textAlign: TextAlign.center,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(color: p.muted, fontSize: 9.5),
          ),
          if (dur.isNotEmpty && dur != '—') ...[
            const SizedBox(height: 3),
            Text(
              dur,
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: isDelayed ? AdminPalette.danger : color,
                fontSize: 9.5,
                fontWeight: FontWeight.w900,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _DetailRow extends StatelessWidget {
  final String label;
  final String value;

  const _DetailRow({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text('$label:', style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700)),
          ),
          Expanded(
            child: Text(value, style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w800)),
          ),
        ],
      ),
    );
  }
}
