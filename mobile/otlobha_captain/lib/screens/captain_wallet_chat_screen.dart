import 'dart:async';
import 'dart:convert';
import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../core/api_client.dart';
import '../core/ws_backoff.dart';
import '../core/safe_camera_picker.dart';

/// Standalone game-style Captain Wallet screen:
/// - Prominent arcade balance HUD at top (with zero-balance auto-stop warning)
/// - Completed orders / rides / parcels listed with RED negative commission (-XX.XX ج.م)
/// - Admin top-ups listed with GREEN positive credit (+XXX.XX ج.م)
/// - Top button opens dedicated Captain <-> Admin Chat with in-chat "اشحن المحفظة" button
///   displaying the exact same Vodafone Cash & InstaPay details shown to customers + receipt upload.
class CaptainWalletChatScreen extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final String captainId;
  final String captainName;
  final bool openChatDirectly;
  final bool embedded;

  const CaptainWalletChatScreen({
    super.key,
    required this.api,
    required this.captainId,
    required this.captainName,
    this.openChatDirectly = false,
    this.embedded = false,
  });

  @override
  State<CaptainWalletChatScreen> createState() => _CaptainWalletChatScreenState();
}

class _CaptainWalletChatScreenState extends State<CaptainWalletChatScreen> {
  static const Color _bgDark = Color(0xFF090D16);
  static const Color _cardDark = Color(0xFF111827);
  static const Color _borderDark = Color(0xFF1F2937);
  static const Color _emerald = Color(0xFF10B981);
  static const Color _rose = Color(0xFFF43F5E);
  static const Color _amber = Color(0xFFF59E0B);

  bool _loading = true;
  bool _disposed = false;
  String _filter = 'all'; // 'all' | 'debit' | 'credit'

  double _balance = 0;
  bool _zeroBlocked = false;
  int _unreadChat = 0;
  int _pendingTopups = 0;
  Map<String, dynamic> _paymentSettings = {};
  List<Map<String, dynamic>> _transactions = [];

  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSub;
  final WsBackoffController _wsBackoff = WsBackoffController();

  @override
  void initState() {
    super.initState();
    _loadWallet();
    _connectWs();
    if (widget.openChatDirectly) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _openAdminChat();
      });
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _wsBackoff.dispose();
    _wsSub?.cancel();
    try {
      _wsChannel?.sink.close();
    } catch (_) {}
    super.dispose();
  }

  Future<void> _loadWallet({bool silent = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final walletData = await widget.api.getCaptainWallet(widget.captainId);
      if (!mounted) return;
      final bal = (walletData['balance'] as num?)?.toDouble() ?? 0.0;
      setState(() {
        _balance = bal;
        _zeroBlocked = walletData['is_blocked_zero_balance'] == true || bal <= 0;
        _unreadChat = (walletData['unread_chat_count'] as num?)?.toInt() ?? 0;
        _pendingTopups = (walletData['pending_topups_count'] as num?)?.toInt() ?? 0;
        if (walletData['payment_settings'] is Map) {
          _paymentSettings = Map<String, dynamic>.from(walletData['payment_settings'] as Map);
        }
        _transactions = ((walletData['transactions'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _loading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() => _loading = false);
        if (!silent) {
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
        }
      }
    }
  }

  Future<void> _connectWs() async {
    if (_disposed || !widget.api.hasTokens) return;
    if (!_wsBackoff.beginConnect()) return;
    _wsSub?.cancel();
    try {
      _wsChannel?.sink.close();
    } catch (_) {}
    try {
      final ok = await widget.api.ensureFreshAccessToken();
      if (_disposed || !ok) {
        _wsBackoff.scheduleReconnect(_connectWs);
        return;
      }
      final uri = widget.api.captainChannelWsUri(widget.captainId);
      _wsChannel = IOWebSocketChannel.connect(uri, headers: widget.api.wsHeaders);
      _wsSub = _wsChannel!.stream.listen(
        (raw) {
          _wsBackoff.onConnected();
          try {
            final payload = jsonDecode(raw.toString()) as Map<String, dynamic>;
            final type = payload['type']?.toString() ?? '';
            if (type == 'captain:wallet_updated' || type == 'captain:wallet_chat_message') {
              _loadWallet(silent: true);
            }
          } catch (_) {}
        },
        onError: (_) => _wsBackoff.scheduleReconnect(_connectWs),
        onDone: () => _wsBackoff.scheduleReconnect(_connectWs),
        cancelOnError: true,
      );
    } catch (_) {
      _wsBackoff.scheduleReconnect(_connectWs);
    }
  }

  void _openAdminChat({bool openRechargeImmediately = false}) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => _CaptainAdminTopupChatScreen(
          api: widget.api,
          captainId: widget.captainId,
          captainName: widget.captainName,
          initialPaymentSettings: _paymentSettings,
          openRechargeImmediately: openRechargeImmediately,
        ),
      ),
    ).then((_) => _loadWallet(silent: true));
  }

  IconData _iconForTx(Map<String, dynamic> t) {
    if (t['direction'] == 'credit') return Icons.south_west_rounded;
    final refType = (t['reference_type'] ?? '').toString();
    if (refType == 'ride') return Icons.directions_car_rounded;
    if (refType == 'parcel' || refType == 'cargo_move') return Icons.inventory_2_rounded;
    return Icons.shopping_bag_rounded;
  }

  String _subtitleForTx(Map<String, dynamic> t) {
    if (t['direction'] == 'credit') return 'إضافة رصيد من الإدارة';
    final refType = (t['reference_type'] ?? '').toString();
    if (refType == 'ride') return 'مشوار مكتمل';
    if (refType == 'parcel' || refType == 'cargo_move') return 'طرد / نقل مكتمل';
    return 'أوردر مكتمل';
  }

  @override
  Widget build(BuildContext context) {
    double totalCredited = 0;
    double totalDeducted = 0;
    int creditCount = 0;
    int debitCount = 0;
    for (final tx in _transactions) {
      final amt = ((tx['amount'] as num?)?.toDouble() ?? 0.0).abs();
      if (tx['direction'] == 'credit') {
        totalCredited += amt;
        creditCount++;
      } else {
        totalDeducted += amt;
        debitCount++;
      }
    }

    final filtered = _filter == 'all'
        ? _transactions
        : _transactions.where((t) => _filter == 'credit' ? t['direction'] == 'credit' : t['direction'] != 'credit').toList();

    final double energyPct = (_balance / 200.0).clamp(0.0, 1.0).toDouble();

    final content = Container(
      color: _bgDark,
      child: _loading
          ? const Center(child: CircularProgressIndicator(color: _amber))
          : RefreshIndicator(
              onRefresh: () => _loadWallet(),
              child: ListView(
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
                children: [
                  // Top Bar inside Standalone Page: Title + "شات الإدارة والشحن" Button
                  Row(
                    children: [
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'محفظة الطيار',
                              style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w900),
                            ),
                            Text(
                              'الرصيد والعمولات المخصومة والشحن',
                              style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5),
                            ),
                          ],
                        ),
                      ),
                      Badge(
                        isLabelVisible: _unreadChat > 0 || _pendingTopups > 0,
                        backgroundColor: _amber,
                        textColor: Colors.black,
                        label: Text('${_unreadChat > 0 ? _unreadChat : _pendingTopups}'),
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: _emerald,
                            foregroundColor: const Color(0xFF052E16),
                            minimumSize: const Size(0, 44),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                          ),
                          onPressed: () => _openAdminChat(),
                          icon: const Icon(Icons.chat_rounded, size: 18),
                          label: const Text('شات الإدارة', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 13)),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),

                  // Game-Style Scoreboard HUD Card
                  Container(
                    padding: const EdgeInsets.all(18),
                    decoration: BoxDecoration(
                      color: _zeroBlocked ? const Color(0xFF2A0F16) : _cardDark,
                      borderRadius: BorderRadius.circular(22),
                      border: Border.all(
                        color: _zeroBlocked ? _rose.withOpacity(0.55) : _borderDark,
                        width: 1.4,
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            const Text(
                              'الرصيد المتاح الآن',
                              style: TextStyle(color: Color(0xFF94A3B8), fontSize: 12.5, fontWeight: FontWeight.w700),
                            ),
                            Text(
                              _zeroBlocked ? 'متوقف عن الطلبات (0 ج.م)' : 'مفعّل للعمل',
                              style: TextStyle(
                                color: _zeroBlocked ? _rose : _emerald,
                                fontSize: 12,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.baseline,
                          textBaseline: TextBaseline.alphabetic,
                          children: [
                            Text(
                              _balance.toStringAsFixed(2),
                              style: TextStyle(
                                color: _zeroBlocked ? _rose : _emerald,
                                fontSize: 38,
                                fontWeight: FontWeight.w900,
                                fontFeatures: const [FontFeature.tabularFigures()],
                              ),
                            ),
                            const SizedBox(width: 6),
                            const Text(
                              'ج.م',
                              style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 16, fontWeight: FontWeight.w800),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        // Arcade Energy Bar
                        ClipRRect(
                          borderRadius: BorderRadius.circular(999),
                          child: LinearProgressIndicator(
                            value: _balance > 0 ? energyPct.clamp(0.06, 1.0).toDouble() : 0.0,
                            minHeight: 10,
                            backgroundColor: _bgDark,
                            color: _zeroBlocked ? _rose : (energyPct < 0.25 ? _amber : _emerald),
                          ),
                        ),
                        const SizedBox(height: 14),
                        Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Text('رصيد أضافته الإدارة (+)', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11)),
                                  const SizedBox(height: 2),
                                  Text(
                                    '+${totalCredited.toStringAsFixed(2)} ج.م',
                                    style: const TextStyle(color: _emerald, fontWeight: FontWeight.w900, fontSize: 14.5),
                                  ),
                                ],
                              ),
                            ),
                            Container(width: 1, height: 30, color: _borderDark),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Text('عمولات مخصومة (-)', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11)),
                                  const SizedBox(height: 2),
                                  Text(
                                    '-${totalDeducted.toStringAsFixed(2)} ج.م',
                                    style: const TextStyle(color: _rose, fontWeight: FontWeight.w900, fontSize: 14.5),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (_zeroBlocked) ...[
                          const SizedBox(height: 14),
                          Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: _rose.withOpacity(0.14),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: _rose.withOpacity(0.45)),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                const Text(
                                  'وصل رصيدك إلى 0 ج.م وتم إيقاف استقبال الطلبات تلقائياً. افتح شات الإدارة واضغط «اشحن المحفظة» للتحويل وإرسال صورة الإيصال.',
                                  style: TextStyle(color: Color(0xFFFECDD3), fontSize: 11.5, height: 1.45, fontWeight: FontWeight.w700),
                                ),
                                const SizedBox(height: 8),
                                ElevatedButton.icon(
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor: _amber,
                                    foregroundColor: Colors.black,
                                    minimumSize: const Size.fromHeight(42),
                                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                  ),
                                  onPressed: () => _openAdminChat(openRechargeImmediately: true),
                                  icon: const Icon(Icons.bolt_rounded, size: 18),
                                  label: const Text('اشحن المحفظة الآن', style: TextStyle(fontWeight: FontWeight.w900)),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),

                  // Filter Row
                  Row(
                    children: [
                      const Expanded(
                        child: Text(
                          'الأوردرات والمشاوير والشحنات',
                          style: TextStyle(color: Colors.white, fontSize: 14.5, fontWeight: FontWeight.w900),
                        ),
                      ),
                      _buildFilterBtn('الكل', 'all', _transactions.length),
                      const SizedBox(width: 6),
                      _buildFilterBtn('عمولات', 'debit', debitCount),
                      const SizedBox(width: 6),
                      _buildFilterBtn('شحن', 'credit', creditCount),
                    ],
                  ),
                  const SizedBox(height: 10),

                  if (filtered.isEmpty)
                    Container(
                      padding: const EdgeInsets.all(26),
                      decoration: BoxDecoration(
                        color: _cardDark,
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(color: _borderDark),
                      ),
                      child: const Column(
                        children: [
                          Icon(Icons.receipt_long_rounded, color: Color(0xFF475569), size: 36),
                          SizedBox(height: 8),
                          Text(
                            'لا توجد حركات مسجلة بعد',
                            style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 14),
                          ),
                          SizedBox(height: 4),
                          Text(
                            'كل أوردر أو مشوار يكتمل ستظهر عمولته بالسالب باللون الأحمر، وأي رصيد تضيفه الإدارة يظهر بالموجب باللون الأخضر.',
                            textAlign: TextAlign.center,
                            style: TextStyle(color: Color(0xFF94A3B8), fontSize: 11.5, height: 1.45),
                          ),
                        ],
                      ),
                    )
                  else
                    ...filtered.map((t) {
                      final isCredit = t['direction'] == 'credit';
                      final amt = ((t['amount'] as num?)?.toDouble() ?? 0.0).abs();
                      final after = (t['balance_after'] as num?)?.toDouble() ?? 0.0;
                      final title = ((t['note_ar'] ?? t['reason'] ?? '').toString().trim().isNotEmpty)
                          ? (t['note_ar'] ?? t['reason']).toString()
                          : (isCredit ? 'شحن رصيد من الإدارة' : 'عمولة طلب #${t['reference_number'] ?? ''}');
                      final accent = isCredit ? _emerald : _rose;

                      return Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                        decoration: BoxDecoration(
                          color: _cardDark,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: _borderDark),
                        ),
                        child: Row(
                          children: [
                            Container(
                              width: 42,
                              height: 42,
                              decoration: BoxDecoration(
                                color: accent.withOpacity(0.14),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(color: accent.withOpacity(0.35)),
                              ),
                              child: Icon(_iconForTx(t), color: accent, size: 20),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    title,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    '${_subtitleForTx(t)} · الرصيد بعدها: ${after.toStringAsFixed(2)} ج.م',
                                    style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 11),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 8),
                            Directionality(
                              textDirection: TextDirection.ltr,
                              child: Text(
                                '${isCredit ? '+' : '-'}${amt.toStringAsFixed(2)} ج.م',
                                style: TextStyle(
                                  color: accent,
                                  fontWeight: FontWeight.w900,
                                  fontSize: 15,
                                  fontFeatures: const [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                    }),
                ],
              ),
            ),
    );

    if (widget.embedded) {
      return Directionality(textDirection: TextDirection.rtl, child: content);
    }

    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _bgDark,
        appBar: AppBar(
          backgroundColor: _cardDark,
          foregroundColor: Colors.white,
          title: const Text('محفظة الطيار', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          actions: [
            IconButton(
              onPressed: () => _openAdminChat(),
              icon: const Icon(Icons.chat_rounded, color: _emerald),
              tooltip: 'شات الإدارة والشحن',
            ),
          ],
        ),
        body: content,
      ),
    );
  }

  Widget _buildFilterBtn(String label, String value, int count) {
    final active = _filter == value;
    Color activeBg = Colors.white;
    Color activeFg = Colors.black;
    if (value == 'debit') {
      activeBg = _rose;
      activeFg = Colors.white;
    } else if (value == 'credit') {
      activeBg = _emerald;
      activeFg = Colors.black;
    }
    return InkWell(
      onTap: () => setState(() => _filter = value),
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: active ? activeBg : _cardDark,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: active ? activeBg : _borderDark),
        ),
        child: Text(
          '$label ($count)',
          style: TextStyle(
            color: active ? activeFg : const Color(0xFF94A3B8),
            fontSize: 11,
            fontWeight: FontWeight.w800,
          ),
        ),
      ),
    );
  }
}

/// Dedicated Chat Screen between Captain and Admin/Accountant
/// with a top "اشحن المحفظة" button that opens the exact same Vodafone Cash & InstaPay
/// payment details shown to Customers + transfer receipt photo upload.
class _CaptainAdminTopupChatScreen extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final String captainId;
  final String captainName;
  final Map<String, dynamic> initialPaymentSettings;
  final bool openRechargeImmediately;

  const _CaptainAdminTopupChatScreen({
    required this.api,
    required this.captainId,
    required this.captainName,
    required this.initialPaymentSettings,
    this.openRechargeImmediately = false,
  });

  @override
  State<_CaptainAdminTopupChatScreen> createState() => _CaptainAdminTopupChatScreenState();
}

class _CaptainAdminTopupChatScreenState extends State<_CaptainAdminTopupChatScreen> {
  static const Color _bgDark = Color(0xFF090D16);
  static const Color _cardDark = Color(0xFF111827);
  static const Color _borderDark = Color(0xFF1F2937);
  static const Color _emerald = Color(0xFF10B981);
  static const Color _amber = Color(0xFFF59E0B);

  final TextEditingController _msgCtrl = TextEditingController();
  final ScrollController _scrollCtrl = ScrollController();
  final ImagePicker _picker = ImagePicker();

  bool _loading = true;
  bool _sending = false;
  double _balance = 0;
  String? _quickReceiptDataUrl;
  Map<String, dynamic> _paymentSettings = {};
  List<Map<String, dynamic>> _messages = [];

  @override
  void initState() {
    super.initState();
    _paymentSettings = Map<String, dynamic>.from(widget.initialPaymentSettings);
    _loadChat().then((_) {
      if (widget.openRechargeImmediately && mounted) {
        _openRechargeModal();
      }
    });
  }

  @override
  void dispose() {
    _msgCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadChat({bool silent = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final data = await widget.api.getCaptainWalletChat(widget.captainId);
      if (!mounted) return;
      setState(() {
        _balance = (data['balance'] as num?)?.toDouble() ?? 0.0;
        if (data['payment_settings'] is Map) {
          _paymentSettings = Map<String, dynamic>.from(data['payment_settings'] as Map);
        }
        _messages = ((data['messages'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _loading = false;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scrollCtrl.hasClients) {
          _scrollCtrl.animateTo(
            _scrollCtrl.position.maxScrollExtent,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOut,
          );
        }
      });
    } catch (e) {
      if (mounted) {
        setState(() => _loading = false);
        if (!silent) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      }
    }
  }

  Future<String?> _pickReceiptImage(ImageSource source) async {
    try {
      final picked = await SafeCameraPicker.pickImage(
        source: source,
        maxWidth: 1200,
        maxHeight: 1600,
        imageQuality: 76,
      );
      if (picked == null) return null;
      final bytes = picked.bytes;
      if (bytes.length > 3 * 1024 * 1024) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('حجم الصورة كبير جداً، اختر صورة أصغر')),
          );
        }
        return null;
      }
      final ext = picked.filePath.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
      return 'data:image/$ext;base64,${base64Encode(bytes)}';
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('تعذر اختيار الصورة: $e')));
      }
      return null;
    }
  }

  void _copyValue(String label, String value) {
    Clipboard.setData(ClipboardData(text: value));
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('تم نسخ $label: $value')));
  }

  Widget _buildImagePreview(String url, {double height = 175}) {
    if (url.startsWith('data:image')) {
      final idx = url.indexOf(',');
      if (idx != -1) {
        try {
          return ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: Image.memory(base64Decode(url.substring(idx + 1)), height: height, fit: BoxFit.cover),
          );
        } catch (_) {
          return const SizedBox.shrink();
        }
      }
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: Image.network(url, height: height, fit: BoxFit.cover),
      );
    }
    return const SizedBox.shrink();
  }

  /// Opens the "اشحن المحفظة" sheet showing the EXACT Vodafone Cash & InstaPay details shown to Customers
  Future<void> _openRechargeModal() async {
    String selectedMethod = 'vodafone_cash';
    final amountCtrl = TextEditingController();
    final noteCtrl = TextEditingController();
    String? receiptUrl;
    bool submitting = false;

    final vfNumber = (_paymentSettings['vodafone_cash_number'] ?? '').toString();
    final vfInstructions = (_paymentSettings['vodafone_cash_instructions_ar'] ??
            'حوّل المبلغ على رقم فودافون كاش ثم أرفق صورة إيصال التحويل')
        .toString();
    final ipLink = (_paymentSettings['instapay_link'] ?? '').toString();
    final ipQr = (_paymentSettings['instapay_qr_image_url'] ?? '').toString();
    final ipInstructions = (_paymentSettings['instapay_instructions_ar'] ??
            'امسح باركود إنستا باي أو انسخ الرابط وحوّل المبلغ ثم أرفق صورة التحويل')
        .toString();

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: _cardDark,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: EdgeInsets.fromLTRB(16, 14, 16, MediaQuery.of(ctx).viewInsets.bottom + 18),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 44,
                      height: 4,
                      decoration: BoxDecoration(color: const Color(0xFF334155), borderRadius: BorderRadius.circular(4)),
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'اشحن المحفظة (فودافون كاش / إنستا باي)',
                    style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 16),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'حوّل المبلغ على حساب المنصة الرسمي ثم أرفق صورة التحويل لتصل مباشرة في الشات للإدارة.',
                    style: TextStyle(color: Color(0xFF94A3B8), fontSize: 12),
                  ),
                  const SizedBox(height: 12),

                  // Method 1: Vodafone Cash Card
                  InkWell(
                    onTap: () => setSheet(() => selectedMethod = 'vodafone_cash'),
                    borderRadius: BorderRadius.circular(16),
                    child: Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: selectedMethod == 'vodafone_cash' ? const Color(0xFF2B1117) : _bgDark,
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(
                          color: selectedMethod == 'vodafone_cash' ? const Color(0xFFEF4444) : _borderDark,
                          width: 1.5,
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Radio<String>(
                                value: 'vodafone_cash',
                                groupValue: selectedMethod,
                                activeColor: const Color(0xFFEF4444),
                                onChanged: (v) => setSheet(() => selectedMethod = v ?? 'vodafone_cash'),
                              ),
                              const Icon(Icons.phone_android_rounded, color: Color(0xFFF87171), size: 18),
                              const SizedBox(width: 6),
                              const Text('فودافون كاش (Vodafone Cash)',
                                  style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13.5)),
                            ],
                          ),
                          Text(vfInstructions, style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 11.5)),
                          const SizedBox(height: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                            decoration: BoxDecoration(
                              color: _bgDark,
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(color: const Color(0xFF7F1D1D)),
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    vfNumber.isNotEmpty ? vfNumber : 'لم يتم إضافة الرقم بعد من لوحة التحكم',
                                    textDirection: TextDirection.ltr,
                                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 14),
                                  ),
                                ),
                                if (vfNumber.isNotEmpty)
                                  TextButton.icon(
                                    onPressed: () => _copyValue('رقم فودافون كاش', vfNumber),
                                    icon: const Icon(Icons.copy, size: 15, color: Color(0xFFF87171)),
                                    label: const Text('نسخ', style: TextStyle(color: Color(0xFFF87171), fontWeight: FontWeight.bold)),
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),

                  // Method 2: InstaPay Card (with QR + Link identical to customer checkout)
                  InkWell(
                    onTap: () => setSheet(() => selectedMethod = 'instapay'),
                    borderRadius: BorderRadius.circular(16),
                    child: Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: selectedMethod == 'instapay' ? const Color(0xFF1A1636) : _bgDark,
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(
                          color: selectedMethod == 'instapay' ? const Color(0xFF818CF8) : _borderDark,
                          width: 1.5,
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Radio<String>(
                                value: 'instapay',
                                groupValue: selectedMethod,
                                activeColor: const Color(0xFF818CF8),
                                onChanged: (v) => setSheet(() => selectedMethod = v ?? 'instapay'),
                              ),
                              const Icon(Icons.qr_code_2_rounded, color: Color(0xFFA5B4FC), size: 18),
                              const SizedBox(width: 6),
                              const Text('إنستا باي (InstaPay)',
                                  style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13.5)),
                            ],
                          ),
                          Text(ipInstructions, style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 11.5)),
                          if (ipQr.isNotEmpty) ...[
                            const SizedBox(height: 8),
                            Center(
                              child: Container(
                                padding: const EdgeInsets.all(6),
                                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)),
                                child: _buildImagePreview(ipQr, height: 120),
                              ),
                            ),
                          ],
                          const SizedBox(height: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                            decoration: BoxDecoration(
                              color: _bgDark,
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(color: const Color(0xFF3730A3)),
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    ipLink.isNotEmpty ? ipLink : 'لم يتم إضافة الرابط بعد من لوحة التحكم',
                                    textDirection: TextDirection.ltr,
                                    style: const TextStyle(color: Color(0xFFE0E7FF), fontWeight: FontWeight.bold, fontSize: 12.5),
                                  ),
                                ),
                                if (ipLink.isNotEmpty)
                                  TextButton.icon(
                                    onPressed: () => _copyValue('رابط إنستا باي', ipLink),
                                    icon: const Icon(Icons.copy, size: 15, color: Color(0xFFA5B4FC)),
                                    label: const Text('نسخ', style: TextStyle(color: Color(0xFFA5B4FC), fontWeight: FontWeight.bold)),
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),

                  TextField(
                    controller: amountCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                    decoration: InputDecoration(
                      labelText: 'المبلغ المحوّل (ج.م)',
                      labelStyle: const TextStyle(color: Color(0xFF94A3B8)),
                      filled: true,
                      fillColor: _bgDark,
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: noteCtrl,
                    style: const TextStyle(color: Colors.white),
                    decoration: InputDecoration(
                      labelText: 'ملاحظة للإدارة (اختياري)',
                      labelStyle: const TextStyle(color: Color(0xFF94A3B8)),
                      filled: true,
                      fillColor: _bgDark,
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                  const SizedBox(height: 10),

                  if (receiptUrl != null) ...[
                    Row(
                      children: [
                        SizedBox(width: 64, height: 64, child: _buildImagePreview(receiptUrl!, height: 64)),
                        const SizedBox(width: 10),
                        const Expanded(
                          child: Text(
                            'تم إرفاق صورة التحويل وجاهزة للإرسال',
                            style: TextStyle(color: _emerald, fontWeight: FontWeight.bold, fontSize: 12.5),
                          ),
                        ),
                        IconButton(
                          onPressed: () => setSheet(() => receiptUrl = null),
                          icon: const Icon(Icons.delete_outline, color: Color(0xFFF43F5E)),
                        ),
                      ],
                    ),
                  ] else
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: _emerald,
                              side: const BorderSide(color: _emerald),
                              minimumSize: const Size.fromHeight(44),
                            ),
                            onPressed: () async {
                              final img = await _pickReceiptImage(ImageSource.gallery);
                              if (img != null) setSheet(() => receiptUrl = img);
                            },
                            icon: const Icon(Icons.photo_library_rounded, size: 18),
                            label: const Text('صورة التحويل من المعرض'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: _amber,
                            side: const BorderSide(color: _amber),
                            minimumSize: const Size(0, 44),
                          ),
                          onPressed: () async {
                            final img = await _pickReceiptImage(ImageSource.camera);
                            if (img != null) setSheet(() => receiptUrl = img);
                          },
                          icon: const Icon(Icons.camera_alt_rounded, size: 18),
                          label: const Text('كاميرا'),
                        ),
                      ],
                    ),
                  const SizedBox(height: 12),

                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _emerald,
                      foregroundColor: Colors.black,
                      minimumSize: const Size.fromHeight(48),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                    onPressed: submitting
                        ? null
                        : () async {
                            final amt = double.tryParse(amountCtrl.text.trim().replaceAll(',', '.'));
                            if (receiptUrl == null) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(content: Text('يرجى إرفاق صورة التحويل أولاً')),
                              );
                              return;
                            }
                            setSheet(() => submitting = true);
                            try {
                              final label = selectedMethod == 'instapay' ? 'إنستا باي' : 'فودافون كاش';
                              await widget.api.sendCaptainWalletChat(
                                widget.captainId,
                                claimedAmount: (amt != null && amt > 0) ? amt : null,
                                paymentMethod: selectedMethod,
                                receiptImageUrl: receiptUrl,
                                messageText: noteCtrl.text.trim().isNotEmpty
                                    ? noteCtrl.text.trim()
                                    : 'تم التحويل عبر $label${amt != null && amt > 0 ? ' بمبلغ ${amt.toStringAsFixed(0)} ج.م' : ''} ومرفق صورة التحويل.',
                              );
                              if (ctx.mounted) Navigator.pop(ctx);
                              await _loadChat(silent: true);
                            } catch (e) {
                              if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                              setSheet(() => submitting = false);
                            }
                          },
                    icon: const Icon(Icons.send_rounded, size: 18),
                    label: Text(
                      submitting ? 'جاري الإرسال...' : 'إرسال صورة التحويل والمبلغ في الشات',
                      style: const TextStyle(fontWeight: FontWeight.w900),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    amountCtrl.dispose();
    noteCtrl.dispose();
  }

  Future<void> _sendQuickChat() async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty && _quickReceiptDataUrl == null) return;
    setState(() => _sending = true);
    try {
      await widget.api.sendCaptainWalletChat(
        widget.captainId,
        messageText: text.isNotEmpty ? text : 'مرفق صورة إيصال التحويل',
        receiptImageUrl: _quickReceiptDataUrl,
      );
      _msgCtrl.clear();
      setState(() => _quickReceiptDataUrl = null);
      await _loadChat(silent: true);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _bgDark,
        appBar: AppBar(
          backgroundColor: _cardDark,
          foregroundColor: Colors.white,
          title: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('شات الإدارة والشحن', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15)),
              Text(
                'رصيدك: ${_balance.toStringAsFixed(2)} ج.م',
                style: TextStyle(
                  color: _balance <= 0 ? const Color(0xFFF43F5E) : _emerald,
                  fontSize: 11.5,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ],
          ),
          actions: [
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 6),
              child: ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: _emerald,
                  foregroundColor: const Color(0xFF052E16),
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                onPressed: _openRechargeModal,
                icon: const Icon(Icons.account_balance_wallet_rounded, size: 16),
                label: const Text('اشحن المحفظة', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 12)),
              ),
            ),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator(color: _amber))
            : Column(
                children: [
                  Expanded(
                    child: _messages.isEmpty
                        ? Center(
                            child: Padding(
                              padding: const EdgeInsets.all(24),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Icon(Icons.chat_bubble_outline_rounded, color: _emerald, size: 42),
                                  const SizedBox(height: 10),
                                  const Text(
                                    'اضغط على زر «اشحن المحفظة» بالأعلى لعرض بيانات فودافون كاش وإنستا باي وإرفاق صورة التحويل هنا.',
                                    textAlign: TextAlign.center,
                                    style: TextStyle(color: Color(0xFF94A3B8), fontSize: 13, height: 1.5),
                                  ),
                                  const SizedBox(height: 14),
                                  ElevatedButton.icon(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: _emerald,
                                      foregroundColor: Colors.black,
                                    ),
                                    onPressed: _openRechargeModal,
                                    icon: const Icon(Icons.account_balance_wallet_rounded, size: 18),
                                    label: const Text('اشحن المحفظة', style: TextStyle(fontWeight: FontWeight.w900)),
                                  ),
                                ],
                              ),
                            ),
                          )
                        : ListView.builder(
                            controller: _scrollCtrl,
                            padding: const EdgeInsets.all(12),
                            itemCount: _messages.length,
                            itemBuilder: (_, idx) {
                              final m = _messages[idx];
                              final role = (m['sender_role'] ?? 'captain').toString();
                              final isMe = role == 'captain';
                              final isSys = role == 'system';
                              final text = (m['message_text'] ?? '').toString();
                              final receipt = (m['receipt_image_url'] ?? '').toString();
                              final claimed = (m['claimed_amount'] as num?)?.toDouble();
                              final credited = (m['credited_amount'] as num?)?.toDouble();
                              final method = (m['payment_method'] ?? '').toString();
                              final status = (m['topup_status'] ?? 'none').toString();

                              if (isSys) {
                                return Center(
                                  child: Container(
                                    margin: const EdgeInsets.symmetric(vertical: 6),
                                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                                    decoration: BoxDecoration(
                                      color: _amber.withOpacity(0.15),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(color: _amber.withOpacity(0.4)),
                                    ),
                                    child: Text(
                                      text,
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(color: Color(0xFFFDE68A), fontSize: 11.5, fontWeight: FontWeight.w700),
                                    ),
                                  ),
                                );
                              }

                              return Align(
                                alignment: isMe ? Alignment.centerRight : Alignment.centerLeft,
                                child: Container(
                                  constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.82),
                                  margin: const EdgeInsets.symmetric(vertical: 5),
                                  padding: const EdgeInsets.all(12),
                                  decoration: BoxDecoration(
                                    color: isMe ? _cardDark : const Color(0xFF064E3B).withOpacity(0.55),
                                    borderRadius: BorderRadius.circular(16),
                                    border: Border.all(color: isMe ? _borderDark : _emerald.withOpacity(0.4)),
                                  ),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        isMe ? 'أنت' : '${m['sender_name'] ?? 'المحاسب / الإدارة'}',
                                        style: TextStyle(
                                          color: isMe ? _amber : _emerald,
                                          fontWeight: FontWeight.w800,
                                          fontSize: 11.5,
                                        ),
                                      ),
                                      if (claimed != null && claimed > 0) ...[
                                        const SizedBox(height: 5),
                                        Text(
                                          '+${claimed.toStringAsFixed(2)} ج.م · ${method == 'instapay' ? 'إنستا باي' : 'فودافون كاش'}${status == 'approved' ? ' · تمت الإضافة (+${(credited ?? claimed).toStringAsFixed(0)} ج.م)' : status == 'pending' ? ' · قيد مراجعة المحاسب' : status == 'rejected' ? ' · مرفوض' : ''}',
                                          style: const TextStyle(color: _emerald, fontWeight: FontWeight.w900, fontSize: 12),
                                        ),
                                      ],
                                      if (receipt.isNotEmpty) ...[
                                        const SizedBox(height: 6),
                                        _buildImagePreview(receipt),
                                      ],
                                      if (text.isNotEmpty) ...[
                                        const SizedBox(height: 5),
                                        Text(text, style: const TextStyle(color: Colors.white, fontSize: 13, height: 1.4)),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                  ),

                  // Bottom Composer with quick receipt attach
                  Container(
                    padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
                    decoration: const BoxDecoration(
                      color: _cardDark,
                      border: Border(top: BorderSide(color: _borderDark)),
                    ),
                    child: SafeArea(
                      top: false,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (_quickReceiptDataUrl != null)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: Row(
                                children: [
                                  SizedBox(width: 48, height: 48, child: _buildImagePreview(_quickReceiptDataUrl!, height: 48)),
                                  const SizedBox(width: 8),
                                  const Expanded(
                                    child: Text('تم إرفاق صورة التحويل',
                                        style: TextStyle(color: _emerald, fontSize: 12, fontWeight: FontWeight.bold)),
                                  ),
                                  IconButton(
                                    onPressed: () => setState(() => _quickReceiptDataUrl = null),
                                    icon: const Icon(Icons.close, color: Color(0xFFF43F5E), size: 18),
                                  ),
                                ],
                              ),
                            ),
                          Row(
                            children: [
                              IconButton(
                                onPressed: _sending
                                    ? null
                                    : () async {
                                        final img = await _pickReceiptImage(ImageSource.gallery);
                                        if (img != null && mounted) setState(() => _quickReceiptDataUrl = img);
                                      },
                                icon: const Icon(Icons.photo_library_rounded, color: _emerald),
                                tooltip: 'إرفاق صورة التحويل',
                              ),
                              Expanded(
                                child: TextField(
                                  controller: _msgCtrl,
                                  style: const TextStyle(color: Colors.white),
                                  decoration: InputDecoration(
                                    isDense: true,
                                    hintText: 'اكتب رسالة للإدارة...',
                                    hintStyle: const TextStyle(color: Color(0xFF64748B)),
                                    filled: true,
                                    fillColor: _bgDark,
                                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 6),
                              ElevatedButton(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: _amber,
                                  foregroundColor: Colors.black,
                                  minimumSize: const Size(48, 44),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                                ),
                                onPressed: _sending ? null : _sendQuickChat,
                                child: const Icon(Icons.send_rounded, size: 18),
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
